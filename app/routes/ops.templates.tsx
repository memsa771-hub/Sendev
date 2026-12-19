// Ops → Templates: the only place templates are made. Each one is submitted to Meta on every WhatsApp
// account the app sends from; merchants see it in Campaigns / Automations once it is approved on theirs.
import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import {
  accounts, appTemplateStatus, deleteLibraryTemplate, submitAppTemplates, submitLibraryTemplate, syncLibraryStatuses,
} from "../lib/whatsapp/library.server";
import {
  LIBRARY_LANGUAGES, VAR_SOURCES, bodyVars, riskyWord, templateName, validateLibrary, type TemplateVar, type VarSource,
} from "../lib/whatsapp/library";
import { TEMPLATES, TEMPLATE_PURPOSE, type TemplateKey } from "../lib/whatsapp/templates";
import { Badge, Bubble, PageHead, Phone, Switch, When, fill, type Tone } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const [rows, list, conns, app] = await Promise.all([
    db.libraryTemplate.findMany({ include: { statuses: true }, orderBy: { createdAt: "desc" } }),
    accounts(),
    db.wabaConnection.findMany({ select: { wabaId: true, shop: true } }),
    appTemplateStatus(),
  ]);
  const shared = process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  const label = (waba: string) =>
    waba === shared ? "Shared number" : conns.filter((c) => c.wabaId === waba).map((c) => c.shop.replace(".myshopify.com", "")).join(", ") || waba;
  const builtIn = (Object.keys(TEMPLATES) as TemplateKey[]).map((key) => {
    const t = TEMPLATES[key] as { name: string; language: string; category: string; body: string; quickReplies?: readonly string[] };
    return { key, name: t.name, language: t.language, category: t.category, body: t.body, buttons: [...(t.quickReplies ?? [])] };
  });
  return {
    role,
    accounts: list.map((c) => ({ waba: c.wabaId, label: label(c.wabaId) })),
    rows: rows.map((t) => ({
      id: t.id, title: t.title, name: t.name, category: t.category, language: t.language, body: t.body, footer: t.footer,
      buttons: JSON.parse(t.buttons) as string[], vars: JSON.parse(t.vars) as TemplateVar[], active: t.active, at: t.createdAt.toISOString(),
      statuses: Object.fromEntries(t.statuses.map((s) => [s.wabaId, { status: s.status, reason: s.reason }])),
    })),
    // The app's own messages (order confirmation, COD, cart, …): one line per account.
    app: app.map((a) => {
      const approved = builtIn.filter((b) => a.meta?.some((m) => m.name === b.name && m.language === b.language && m.status === "APPROVED")).length;
      const missing = a.meta ? builtIn.filter((b) => !a.meta!.some((m) => m.name === b.name && m.language === b.language)).map((b) => b.name) : null;
      return { waba: a.wabaId, label: label(a.wabaId), total: builtIn.length, approved, missing };
    }),
    // Every app template with its Meta status on each account.
    appRows: builtIn.map((b) => ({
      ...b,
      purpose: TEMPLATE_PURPOSE[b.key],
      statuses: Object.fromEntries(app.map((a) => {
        const m = a.meta?.find((x) => x.name === b.name && x.language === b.language);
        return [a.wabaId, a.meta ? { status: m?.status ?? "MISSING", reason: m?.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : null } : null];
      })),
    })),
  };
};

type Result = { ok: boolean; message: string; errors?: string[] };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { actor } = await requireOps(request, true);
  const b = (await request.json()) as Record<string, unknown>;
  try {
    if (b.intent === "create") {
      const input = {
        title: String(b.title ?? "").trim().slice(0, 60),
        category: String(b.category),
        language: String(b.language),
        body: String(b.body ?? "").trim(),
        vars: (Array.isArray(b.vars) ? b.vars : []).map((v: TemplateVar) => ({ source: v.source, ...(v.source === "custom" ? { label: String(v.label ?? "").trim().slice(0, 40) } : {}) })),
        example: (Array.isArray(b.example) ? b.example : []).map((e) => String(e).trim().slice(0, 200)),
        buttons: (Array.isArray(b.buttons) ? b.buttons : []).map((e) => String(e).trim()).filter(Boolean),
        footer: String(b.footer ?? "").trim() || null,
      };
      const errors = validateLibrary(input);
      if (errors.length) return { ok: false, message: "Fix the highlighted problems", errors };
      const name = templateName(input.title);
      if (await db.libraryTemplate.findUnique({ where: { name_language: { name, language: input.language } } })) {
        return { ok: false, message: "A template with this name and language already exists. Use another name." };
      }
      const t = await db.libraryTemplate.create({
        data: { ...input, name, vars: JSON.stringify(input.vars), example: JSON.stringify(input.example), buttons: JSON.stringify(input.buttons), createdBy: actor },
      });
      await audit(actor, "template_create", null, `${name} (${input.language})`);
      const r = await submitLibraryTemplate(t.id);
      return r.failed.length
        ? { ok: false, message: `Saved. Sent to ${r.sent} account(s); ${r.failed.length} failed: ${r.failed[0]}` }
        : { ok: true, message: `Sent to Meta for review on ${r.sent} account(s). Merchants see it once it is approved.` };
    }
    const id = String(b.id ?? "");
    if (b.intent === "resubmit") {
      const r = await submitLibraryTemplate(id);
      await audit(actor, "template_submit", null, id);
      return r.failed.length ? { ok: false, message: `Failed on ${r.failed.length} account(s): ${r.failed[0]}` } : { ok: true, message: `Sent again to ${r.sent} account(s).` };
    }
    if (b.intent === "active") {
      await db.libraryTemplate.update({ where: { id }, data: { active: Boolean(b.active) } });
      await audit(actor, b.active ? "template_show" : "template_hide", null, id);
      return { ok: true, message: b.active ? "Merchants can use it again." : "Hidden from merchants. Rules using it stop until it is shown again." };
    }
    if (b.intent === "delete") {
      await deleteLibraryTemplate(id);
      await audit(actor, "template_delete", null, id);
      return { ok: true, message: "Deleted from the library and from Meta." };
    }
    if (b.intent === "sync") {
      await syncLibraryStatuses();
      return { ok: true, message: "Statuses updated from Meta." };
    }
    if (b.intent === "app") {
      const lines = await submitAppTemplates();
      await audit(actor, "template_app_submit", null, lines.join("; ").slice(0, 300));
      return { ok: true, message: lines.length ? lines.join(" · ") : "All app templates are already on every account." };
    }
    return { ok: false, message: "Unknown action" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
};

const TONE: Record<string, Tone> = { APPROVED: "yes", PENDING: "hold", IN_APPEAL: "hold", REJECTED: "no", FAILED: "no", PAUSED: "no", DISABLED: "no" };
const STATUS: Record<string, string> = { APPROVED: "Approved", PENDING: "In review", IN_APPEAL: "In review", REJECTED: "Rejected", FAILED: "Not sent", PAUSED: "Paused", DISABLED: "Disabled" };

/** Offers get a one-tap way out: tapping it works exactly like replying STOP. */
const STOP_BUTTON = "Stop promotions";
const blank = { title: "", category: "MARKETING", language: "en", body: "", vars: [] as TemplateVar[], example: [] as string[], buttons: [STOP_BUTTON], footer: "" };

export default function OpsTemplates() {
  const { rows, role, accounts, app, appRows } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = role !== "full";
  const busy = f.state !== "idle";
  const [form, setForm] = useState(blank);
  const [tried, setTried] = useState(false);
  const post = (data: Record<string, unknown>) => f.submit(data as never, { method: "post", encType: "application/json" });

  // Keep one "what fills it" and one sample per {{n}} in the message.
  const count = bodyVars(form.body).length;
  const vars = Array.from({ length: count }, (_, i) => form.vars[i] ?? { source: "first_name" as VarSource });
  const example = Array.from({ length: count }, (_, i) => form.example[i] ?? "");
  const input = { ...form, vars, example, buttons: form.buttons.filter((x) => x.trim()) };
  const errors = validateLibrary(input);
  const risky = riskyWord(form.body);
  const sample = vars.map((v, i) => example[i] || (v.source === "custom" ? v.label || "…" : VAR_SOURCES[v.source].example));

  useEffect(() => {
    if (f.state === "idle" && f.data?.ok && /Sent to Meta/.test(f.data.message)) { setForm(blank); setTried(false); }
  }, [f.state, f.data]);

  const setVar = (i: number, v: TemplateVar) => setForm({ ...form, vars: vars.map((x, k) => (k === i ? v : x)), example });
  const setExample = (i: number, e: string) => setForm({ ...form, vars, example: example.map((x, k) => (k === i ? e : x)) });

  return (
    <>
      <PageHead title="Templates"
        lede="Make WhatsApp message templates here. Each one goes to Meta for review on every connected WhatsApp account; once approved, merchants can pick it in Campaigns and Automations."
        actions={<button className="btn ghost" disabled={busy} onClick={() => post({ intent: "sync" })}>Refresh statuses</button>} />
      {f.data && <div className={f.data.ok ? "toast-ok" : "err"} style={f.data.ok ? undefined : { marginBottom: 16 }}>{f.data.message}</div>}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-h rule"><div><div className="t">Template library</div>
          <div className="st">{accounts.length ? `${accounts.length} WhatsApp account(s): ${accounts.map((a) => a.label).join(" · ")}` : "No WhatsApp account yet: set the WhatsApp values in .env"}</div></div></div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl">
            <thead><tr><th>Template</th><th>Message</th><th>Meta review</th><th>Visible to merchants</th><th className="r">Actions</th></tr></thead>
            <tbody>{rows.map((t) => (
              <tr key={t.id}>
                <td><b>{t.title}</b><div className="small faint mono">{t.name} · {t.language}</div>
                  <div className="row" style={{ gap: 6, marginTop: 4 }}><Badge k={t.category === "MARKETING" ? "brand" : ""}>{t.category === "MARKETING" ? "Offer" : "Update"}</Badge><span className="small faint"><When at={t.at} date /></span></div></td>
                <td className="small" dir="auto" style={{ maxWidth: 360, whiteSpace: "pre-line" }}>{t.body}
                  {t.vars.length > 0 && <div className="faint" style={{ marginTop: 4 }}>{t.vars.map((v, i) => `{{${i + 1}}} ${v.source === "custom" ? `${v.label} (merchant types)` : VAR_SOURCES[v.source].label}`).join(" · ")}</div>}</td>
                <td>{accounts.map((a) => {
                  const s = t.statuses[a.waba];
                  return (
                    <div key={a.waba} className="small" style={{ marginBottom: 4 }}>
                      <Badge k={s ? TONE[s.status] ?? "" : ""} dot>{s ? STATUS[s.status] ?? s.status : "Not sent"}</Badge> <span className="faint">{a.label}</span>
                      {s?.reason && <div className="faint">{s.reason}</div>}
                    </div>
                  );
                })}</td>
                <td><Switch on={t.active} label={`Show ${t.title} to merchants`} onChange={(v) => !ro && post({ intent: "active", id: t.id, active: v })} /></td>
                <td className="r"><div className="row" style={{ gap: 6, justifyContent: "flex-end", flexWrap: "nowrap" }}>
                  <button className="btn sm ghost" disabled={ro || busy} onClick={() => post({ intent: "resubmit", id: t.id })}>Send again</button>
                  <button className="btn sm ghost" style={{ color: "var(--no)" }} disabled={ro || busy}
                    onClick={() => confirm(`Delete "${t.title}"? Merchants lose it and rules using it stop.`) && post({ intent: "delete", id: t.id })}>Delete</button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
          {!rows.length && <div className="empty">No templates yet. Create the first one below.</div>}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad stack">
          <div><div className="t">New template</div><div className="st">Write it once; it is sent to Meta for every account. Meta usually reviews within minutes to a few hours.</div></div>
          <label className="field"><span className="label">Name merchants see</span>
            <input className="input" value={form.title} maxLength={60} placeholder="Weekend sale" disabled={ro} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            {form.title && <span className="small faint mono">Meta name: {templateName(form.title)}</span>}</label>
          <div className="grid g2e">
            <label className="field"><span className="label">Type</span>
              <select className="select" value={form.category} disabled={ro} onChange={(e) => {
                const category = e.target.value;
                // Offers start with the Stop promotions button; updates about an order don't need it.
                const buttons = category === "MARKETING"
                  ? (form.buttons.includes(STOP_BUTTON) || form.buttons.length >= 3 ? form.buttons : [...form.buttons, STOP_BUTTON])
                  : form.buttons.filter((x) => x !== STOP_BUTTON);
                setForm({ ...form, category, buttons });
              }}>
                <option value="MARKETING">Offer (marketing: sales, new products)</option>
                <option value="UTILITY">Update (about an order)</option>
              </select></label>
            <label className="field"><span className="label">Language</span>
              <select className="select" value={form.language} disabled={ro} onChange={(e) => setForm({ ...form, language: e.target.value })}>
                {LIBRARY_LANGUAGES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}
              </select></label>
          </div>
          <label className="field"><span className="label">Message</span>
            <textarea className="input textarea" dir="auto" value={form.body} maxLength={1024} disabled={ro}
              placeholder={"Hi {{1}}, our weekend sale is on at {{2}}! Get {{3}} on everything."}
              onChange={(e) => setForm({ ...form, body: e.target.value, vars, example })} />
            <span className="small faint">Use {"{{1}}"}, {"{{2}}"} … for parts that change. Not at the very start or end. {form.body.length}/1024</span></label>
          {risky && <div className="err">“{risky}” often gets templates rejected or lowers the number&apos;s quality. Consider other wording.</div>}

          {vars.map((v, i) => (
            <div key={i} className="grid g2e" style={{ gap: 10 }}>
              <label className="field"><span className="label">{`{{${i + 1}}} is filled with`}</span>
                <select className="select" value={v.source} disabled={ro} onChange={(e) => setVar(i, { source: e.target.value as VarSource })}>
                  {(Object.keys(VAR_SOURCES) as VarSource[]).map((k) => (
                    <option key={k} value={k}>{VAR_SOURCES[k].label}{VAR_SOURCES[k].needsOrder ? " (automations only)" : ""}</option>
                  ))}
                </select></label>
              {v.source === "custom" ? (
                <label className="field"><span className="label">What the merchant types</span>
                  <input className="input" value={v.label ?? ""} placeholder="Discount" maxLength={40} disabled={ro} onChange={(e) => setVar(i, { source: "custom", label: e.target.value })} /></label>
              ) : <span />}
              <label className="field" style={{ gridColumn: "1 / -1" }}><span className="label">{`Sample for {{${i + 1}}} (Meta needs it to review)`}</span>
                <input className="input" value={example[i]} placeholder={VAR_SOURCES[v.source].example} disabled={ro} onChange={(e) => setExample(i, e.target.value)} /></label>
            </div>
          ))}

          <div className="field"><span className="label">Quick-reply buttons (optional, up to 3)</span>
            {form.category === "MARKETING" && <span className="small faint">Keep “{STOP_BUTTON}” on offers: customers who tap it are unsubscribed straight away, like replying STOP. An easy way out keeps the number&apos;s quality rating high.</span>}
            {form.buttons.map((x, i) => (
              <div key={i} className="row">
                <input className="input" value={x} maxLength={25} disabled={ro} aria-label={`Button ${i + 1}`}
                  onChange={(e) => setForm({ ...form, buttons: form.buttons.map((y, k) => (k === i ? e.target.value : y)) })} />
                <button type="button" className="btn sm ghost" disabled={ro} onClick={() => setForm({ ...form, buttons: form.buttons.filter((_, k) => k !== i) })}>Remove</button>
              </div>
            ))}
            {form.buttons.length < 3 && <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} disabled={ro} onClick={() => setForm({ ...form, buttons: [...form.buttons, ""] })}>Add button</button>}
          </div>
          <label className="field"><span className="label">Footer (optional)</span>
            <input className="input" value={form.footer} maxLength={60} placeholder="Reply STOP to unsubscribe" disabled={ro} onChange={(e) => setForm({ ...form, footer: e.target.value })} /></label>

          {tried && errors.length > 0 && <ul className="err" style={{ margin: 0, paddingInlineStart: 18 }}>{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          {f.data?.errors && <ul className="err" style={{ margin: 0, paddingInlineStart: 18 }}>{f.data.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button className="btn" disabled={ro || busy || !accounts.length}
              onClick={() => { setTried(true); if (!errors.length) post({ intent: "create", ...input }); }}>{busy ? "Sending…" : "Create and send to Meta"}</button>
          </div>
        </div>

        <div className="card pad stack">
          <div><div className="t">Preview</div><div className="st">With sample values, as the customer sees it</div></div>
          <Phone name="MFS Store">
            {form.body.trim()
              ? <Bubble buttons={input.buttons.map((x) => [x, ""] as [string, string])}>{fill(form.body, sample)}{form.footer && <div className="small faint" style={{ marginTop: 4 }}>{form.footer}</div>}</Bubble>
              : <div className="small faint" style={{ padding: 12 }}>Write a message to preview it.</div>}
          </Phone>
        </div>
      </div>

      <div className="card">
        <div className="card-h rule"><div><div className="t">App messages</div>
          <div className="st">The app&apos;s own templates (order confirmation, COD, cart reminders, reviews…). New accounts get them automatically.</div></div>
          <button className="btn sm ghost" disabled={ro || busy || !accounts.length} onClick={() => post({ intent: "app" })}>Send missing to Meta</button></div>
        <div className="st" style={{ padding: "10px 20px 0" }}>
          {app.map((a) => (a.missing === null ? `${a.label}: could not read from Meta` : `${a.label}: ${a.approved} of ${a.total} approved`)).join(" · ")}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl">
            <thead><tr><th>Template</th><th>Message</th><th>Meta review</th></tr></thead>
            <tbody>{appRows.map((t) => (
              <tr key={t.key}>
                <td><b>{t.purpose}</b><div className="small faint mono">{t.name} · {t.language}</div>
                  <div className="row" style={{ gap: 6, marginTop: 4 }}><Badge k={t.category === "MARKETING" ? "brand" : ""}>{t.category === "MARKETING" ? "Offer" : "Update"}</Badge></div></td>
                <td className="small" dir="auto" style={{ maxWidth: 420, whiteSpace: "pre-line" }}>{t.body}
                  {t.buttons.length > 0 && <div className="faint" style={{ marginTop: 4 }}>Buttons: {t.buttons.join(" · ")}</div>}</td>
                <td>{accounts.map((a) => {
                  const st = t.statuses[a.waba];
                  return (
                    <div key={a.waba} className="small" style={{ marginBottom: 4 }}>
                      {st ? <Badge k={TONE[st.status] ?? ""} dot>{st.status === "MISSING" ? "Not sent" : STATUS[st.status] ?? st.status}</Badge> : <span className="err">Could not read</span>} <span className="faint">{a.label}</span>
                      {st?.reason && <div className="faint">{st.reason}</div>}
                    </div>
                  );
                })}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {!app.length && <div className="empty">No WhatsApp account yet.</div>}
      </div>
    </>
  );
}
