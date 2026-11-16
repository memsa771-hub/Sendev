import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { flushQueue } from "../whatsapp/queue.server";
import { redactShop } from "../whatsapp/redact.server";
import { Badge, PageHead, Switch } from "../components/ui";
import { planOf } from "../whatsapp/plans.server";
import { FREE_QUESTIONS } from "../whatsapp/ai.server";
import { revokeKey, rotateKey } from "../whatsapp/apikeys.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";

const KILLS = [
  ["killConfirm", "Order confirmation & COD", "Includes shipping and delivered updates and COD reminders/auto-cancel"],
  ["killCart", "Abandoned cart recovery", ""],
  ["killCampaigns", "Broadcast campaigns", "Scheduled campaigns wait until this is back on"],
  ["killAi", "AI Command", "Also stops the weekly digest"],
] as const;
type Kill = (typeof KILLS)[number][0];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const shop = params.shop!;
  const [plan, changes, exports, ai, apiKey] = await Promise.all([
    planOf(shop),
    db.settingsAudit.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 30 }),
    db.dataExport.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, kind: true, createdAt: true } }),
    db.aiWallet.findUnique({ where: { shop } }),
    db.shopApiKey.findUnique({ where: { shop } }),
  ]);
  const [s, installed, recent, failed, auditRows, conn, consent] = await Promise.all([
    db.shopSettings.findUnique({ where: { shop } }),
    db.session.count({ where: { shop, isOnline: false } }),
    db.message.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 15 }),
    db.message.groupBy({ by: ["lastError"], where: { shop, status: "failed" }, _count: true, orderBy: { _count: { lastError: "desc" } }, take: 5 }),
    db.auditLog.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 20 }),
    db.wabaConnection.findUnique({ where: { shop }, select: { phoneNumberId: true, displayName: true } }),
    db.consentLog.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 20 }),
  ]);
  if (!s && !installed) throw new Response("Unknown shop", { status: 404 });
  return {
    role,
    shop,
    plan,
    planOverride: s?.planOverride ?? "",
    tags: (JSON.parse(s?.opsTags ?? "[]") as string[]).join(", "),
    notes: s?.opsNotes ?? "",
    aiUsed: ai?.used ?? 0,
    aiOwnKey: ai?.provider ?? null,
    aiFree: FREE_QUESTIONS,
    apiKey: apiKey ? { last4: apiKey.last4, webhookUrl: apiKey.webhookUrl ?? "" } : null,
    changes: changes.map((c) => ({ id: c.id, at: c.createdAt.toISOString(), who: c.actor ?? c.actorType, key: c.key, from: c.oldValue, to: c.newValue })),
    exports: exports.map((x) => ({ id: x.id, kind: x.kind, at: x.createdAt.toISOString() })),
    hasOwnConnection: !!conn,
    installed: installed > 0,
    s: s && { suspended: s.suspended, killConfirm: s.killConfirm, killCart: s.killCart, killCampaigns: s.killCampaigns, killAi: s.killAi, cartStep3Hours: s.cartStep3Hours, retries: s.retries, retryWaitHours: s.retryWaitHours, cancelAfterHours: s.cancelAfterHours, language: s.language, updatedAt: s.updatedAt.toISOString() },
    connection: conn ? `Own number ${conn.displayName ?? conn.phoneNumberId}` : "Shared test number from .env",
    recent: recent.map((m) => ({ id: m.id, at: m.createdAt.toISOString(), order: m.orderName, template: m.templateName, status: m.status, error: m.lastError })),
    failed: failed.map((f) => ({ reason: f.lastError ?? "Unknown", count: f._count })),
    audit: auditRows.map((a) => ({ id: a.id, at: a.createdAt.toISOString(), actor: a.actor, action: a.action, detail: a.detail })),
    consent: consent.map((c) => ({ id: c.id, at: c.createdAt.toISOString(), phone: c.phone, event: c.event, source: c.source, order: c.orderId })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true);
  const shop = params.shop!;
  const form = await request.formData();
  const intent = String(form.get("intent"));
  await getSettings(shop);

  if (KILLS.some(([k]) => k === intent)) {
    const off = form.get("value") === "true";
    await db.shopSettings.update({ where: { shop }, data: { [intent as Kill]: off } });
    await audit(actor, `${intent}_${off ? "on" : "off"}`, shop, off ? "Feature turned OFF by ops" : "Feature allowed again");
    return { message: "Saved." };
  }
  if (intent === "suspend" || intent === "reactivate") {
    await db.shopSettings.update({ where: { shop }, data: { suspended: intent === "suspend" } });
    await audit(actor, intent, shop, String(form.get("reason") ?? ""));
    return { message: intent === "suspend" ? "Shop suspended. Nothing sends and the app shows a paused page." : "Shop reactivated. Waiting messages send again." };
  }
  if (intent === "plan") {
    const v = String(form.get("plan") ?? "");
    if (v && !["Free", "Basic", "Standard", "Business"].includes(v)) return { message: "Unknown plan" };
    await updateSettings(shop, { planOverride: v || null }, { type: "admin", id: actor });
    await audit(actor, "plan_override", shop, v || "removed");
    return { message: v ? `Plan set to ${v}.` : "Plan override removed." };
  }
  if (intent === "key_rotate") {
    const key = await rotateKey(shop);
    await audit(actor, "api_key_rotate", shop);
    return { message: "New key created. The old key keeps working for 24 hours.", key };
  }
  if (intent === "key_revoke") {
    await revokeKey(shop);
    await audit(actor, "api_key_revoke", shop);
    return { message: "API key revoked." };
  }
  if (intent === "key_webhook") {
    const url = String(form.get("url") ?? "").trim();
    if (url && !/^https:\/\//.test(url)) return { message: "Webhook must start with https://" };
    await db.shopApiKey.updateMany({ where: { shop }, data: { webhookUrl: url || null } });
    await audit(actor, "api_webhook", shop, url);
    return { message: "Webhook saved." };
  }
  if (intent === "credits") {
    await db.aiWallet.updateMany({ where: { shop }, data: { used: 0 } });
    await audit(actor, "ai_credits_reset", shop);
    return { message: "AI credits reset." };
  }
  if (intent === "disconnect") {
    await db.wabaConnection.deleteMany({ where: { shop } });
    await audit(actor, "waba_disconnect", shop);
    return { message: "WhatsApp connection removed. The merchant must reconnect." };
  }
  if (intent === "tags") {
    const tags = String(form.get("tags") ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    await updateSettings(shop, { opsTags: JSON.stringify(tags), opsNotes: String(form.get("notes") ?? "").slice(0, 2000) || null }, { type: "admin", id: actor });
    await audit(actor, "tags_notes", shop, tags.join(", "));
    return { message: "Tags and notes saved." };
  }
  if (intent === "timing") {
    const retries = Number(form.get("retries"));
    const wait = Number(form.get("wait"));
    if (!Number.isInteger(retries) || retries < 0 || retries > 10 || !Number.isInteger(wait) || wait < 1 || wait > 168) return { message: "Reminders must be 0 to 10 and the wait 1 to 168 hours." };
    await updateSettings(shop, { retries, retryWaitHours: wait }, { type: "admin", id: actor });
    await audit(actor, "timing_override", shop, `${retries} reminders every ${wait}h`);
    return { message: "Timing saved for this shop." };
  }
  if (intent === "step3") {
    const h = Number(form.get("hours"));
    if (!Number.isInteger(h) || h < 25 || h > 168) return { message: "Step 3 must be between 25 and 168 hours." };
    await db.shopSettings.update({ where: { shop }, data: { cartStep3Hours: h } });
    await audit(actor, "cart_step3_hours", shop, `${h}h`);
    return { message: `Cart step 3 now sends ${h} hours after abandonment for this shop.` };
  }
  if (intent === "flush") {
    const r = await flushQueue(shop);
    await audit(actor, "clear_queue_shop", shop, `flushed ${r.flushed}, still waiting ${r.left}`);
    return { message: `Sent this shop's queue in priority order. ${r.left} still waiting.` };
  }
  if (intent === "redact") {
    if (form.get("confirm") !== shop) return { message: "Type the shop domain exactly to confirm." };
    await audit(actor, "redact", shop, "Manual data redaction from ops console");
    await redactShop(shop);
    return { message: "All data for this shop was deleted." };
  }
  return { message: "Unknown action" };
};

export default function OpsShop() {
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = d.role !== "full";
  const post = (data: Record<string, string>) => f.submit(data, { method: "post" });

  return (
    <>
      <PageHead eyebrow={<Link className="link" to="/ops">← All shops</Link>} title={d.shop}
        lede={`${d.installed ? "Installed" : "Uninstalled"} · ${d.connection}${d.s ? ` · language ${d.s.language}` : ""}`}
        actions={d.s?.suspended ? <Badge k="no" dot>Suspended</Badge> : <Badge k="yes" dot>Active</Badge>} />
      {f.data && <div className="toast-ok">{f.data.message}{"key" in f.data && <div className="mono small">{String(f.data.key)}</div>}</div>}

      {d.s && (
        <div className="grid g2" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="card-h rule"><div><div className="t">Feature kill switches</div><div className="st">Override the merchant&apos;s own settings. On = feature is OFF for this shop.</div></div></div>
            <div className="pad stack" style={{ gap: 12 }}>
              {KILLS.map(([k, label, desc]) => (
                <div key={k} className="between">
                  <div><div>{label}</div>{desc && <div className="small faint">{desc}</div>}</div>
                  <Switch on={d.s![k]} label={`Turn off ${label}`} onChange={(v) => !ro && post({ intent: k, value: String(v) })} />
                </div>
              ))}
            </div>
          </div>
          <div className="stack">
            <div className="card pad stack" style={{ gap: 10 }}>
              <div className="t">Cart recovery step 3 timing</div>
              <f.Form method="post" className="row">
                <input type="hidden" name="intent" value="step3" />
                <input className="input num" name="hours" type="number" min={25} max={168} defaultValue={d.s.cartStep3Hours} style={{ width: 110 }} disabled={ro} aria-label="Hours" />
                <span className="small faint">hours after abandonment (default 48)</span>
                <button className="btn" disabled={ro}>Save</button>
              </f.Form>
            </div>
            <div className="card pad stack" style={{ gap: 10 }}>
              <div className="t">Queue</div>
              <button className="btn" disabled={ro} onClick={() => post({ intent: "flush" })}>Clear this shop&apos;s queue now</button>
              <div className="small faint">Merchant settings: {d.s.retries} reminder(s) every {d.s.retryWaitHours}h, auto-cancel {d.s.cancelAfterHours ? `after ${d.s.cancelAfterHours}h` : "off"}. Last changed {new Date(d.s.updatedAt).toLocaleString()}.</div>
            </div>
          </div>
        </div>
      )}

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad stack" style={{ gap: 12 }}>
          <div className="t">Plan and account</div>
          <div className="small faint">Current plan: {d.plan}. AI Command: {d.aiOwnKey ? `using the shop's own ${d.aiOwnKey} key, ` : ""}{d.aiUsed} of {d.aiFree} free questions used (Reset gives them back).</div>
          <f.Form method="post" className="row">
            <input type="hidden" name="intent" value="plan" />
            <select className="select" name="plan" defaultValue={d.planOverride} disabled={ro} aria-label="Plan override">
              <option value="">No override (use Shopify billing)</option><option>Free</option><option>Basic</option><option>Standard</option><option>Business</option>
            </select>
            <button className="btn" disabled={ro}>Set plan</button>
          </f.Form>
          <div className="row">
            <button className="btn" disabled={ro} onClick={() => post({ intent: "credits" })}>Reset AI credits</button>
            <button className="btn" disabled={ro || !d.hasOwnConnection} onClick={() => confirm("Remove this shop's WhatsApp connection?") && post({ intent: "disconnect" })}>Disconnect WhatsApp</button>
            <a className="btn" href={`/ops/shops/${encodeURIComponent(d.shop)}/export`}>Export shop data</a>
            <a className="btn" href={`/ops/shops/${encodeURIComponent(d.shop)}/view`} style={{ color: "var(--no)" }}>View as this shop</a>
          </div>
          <f.Form method="post" className="row">
            <input type="hidden" name="intent" value="timing" />
            <input className="input num" name="retries" type="number" min={0} max={10} defaultValue={d.s?.retries} style={{ width: 90 }} disabled={ro} aria-label="Reminders" />
            <span className="small faint">reminders, every</span>
            <input className="input num" name="wait" type="number" min={1} max={168} defaultValue={d.s?.retryWaitHours} style={{ width: 90 }} disabled={ro} aria-label="Hours" />
            <span className="small faint">hours</span>
            <button className="btn" disabled={ro}>Save</button>
          </f.Form>
        </div>
        <div className="stack">
        <div className="card pad stack" style={{ gap: 10 }}>
          <div className="t">API key and webhook</div>
          <div className="small faint">{d.apiKey ? `Key ends in ${d.apiKey.last4}` : "No key issued"}</div>
          <div className="row">
            <button className="btn" disabled={ro} onClick={() => post({ intent: "key_rotate" })}>{d.apiKey ? "Rotate key" : "Create key"}</button>
            <button className="btn" disabled={ro || !d.apiKey} onClick={() => post({ intent: "key_revoke" })}>Revoke</button>
          </div>
          {d.apiKey && (
            <f.Form method="post" className="row">
              <input type="hidden" name="intent" value="key_webhook" />
              <input className="input" name="url" defaultValue={d.apiKey.webhookUrl} placeholder="https://partner.example/webhook" disabled={ro} aria-label="Webhook URL" />
              <button className="btn" disabled={ro}>Save</button>
            </f.Form>
          )}
        </div>
        <div className="card pad stack" style={{ gap: 12 }}>
          <div className="t">Internal tags and notes</div>
          <f.Form method="post" className="stack" style={{ gap: 8 }}>
            <input type="hidden" name="intent" value="tags" />
            <input className="input" name="tags" defaultValue={d.tags} placeholder="VIP, At-risk" disabled={ro} aria-label="Tags" />
            <textarea className="input" name="notes" rows={3} defaultValue={d.notes} placeholder="Support notes. Never shown to the merchant." disabled={ro} aria-label="Notes" />
            <button className="btn" disabled={ro}>Save</button>
          </f.Form>
        </div>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Recent setting changes</div></div>
          <table className="tbl">
            <tbody>{d.changes.map((c) => <tr key={c.id}><td className="small faint">{new Date(c.at).toLocaleString()}</td><td>{c.who}</td><td className="mono small">{c.key}</td><td className="small">{c.from} → {c.to}</td></tr>)}</tbody>
          </table>
          {!d.changes.length && <div className="empty">No setting changes yet.</div>}
        </div>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Customer data requests</div></div>
          <table className="tbl">
            <tbody>{d.exports.map((x) => <tr key={x.id}><td className="small faint">{new Date(x.at).toLocaleString()}</td><td className="mono small">{x.kind}</td><td className="r"><a className="link" href={`/ops/shops/${encodeURIComponent(d.shop)}/export?id=${x.id}`}>Download</a></td></tr>)}</tbody>
          </table>
          {!d.exports.length && <div className="empty">No requests yet.</div>}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Recent messages</div></div>
          <table className="tbl">
            <thead><tr><th>Time</th><th>Order</th><th>Template</th><th>Status</th></tr></thead>
            <tbody>{d.recent.map((m) => <tr key={m.id}><td className="small faint">{new Date(m.at).toLocaleString()}</td><td className="mono">{m.order ?? "—"}</td><td className="mono small">{m.template}</td><td className="small">{m.status}{m.error ? ` — ${m.error}` : ""}</td></tr>)}</tbody>
          </table>
          {!d.recent.length && <div className="empty">No messages.</div>}
        </div>
        <div className="stack">
          <div className="card">
            <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Top failure reasons</div></div>
            <div className="stat-list" style={{ padding: "4px 20px 16px" }}>
              {d.failed.length ? d.failed.map((x) => <div key={x.reason}><span className="muted">{x.reason}</span><b>{x.count}</b></div>) : <div><span className="muted">No failures</span></div>}
            </div>
          </div>
          <div className="card">
            <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Opt-in records</div></div>
            <table className="tbl">
              <thead><tr><th>Time</th><th>Phone</th><th>Event</th><th>Source</th></tr></thead>
              <tbody>{d.consent.map((c) => <tr key={c.id}><td className="small faint">{new Date(c.at).toLocaleString()}</td><td className="mono small">+{c.phone}</td><td>{c.event === "opt_in" ? "Opted in" : "Opted out"}</td><td className="small">{c.source}{c.order ? ` · ${c.order.split("/").pop()}` : ""}</td></tr>)}</tbody>
            </table>
            {!d.consent.length && <div className="empty">No opt-in records yet.</div>}
          </div>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Changes to this shop</div></div>
          <table className="tbl">
            <tbody>{d.audit.map((a) => <tr key={a.id}><td className="small faint">{new Date(a.at).toLocaleString()}</td><td>{a.actor}</td><td className="mono small">{a.action}</td><td className="small">{a.detail}</td></tr>)}</tbody>
          </table>
          {!d.audit.length && <div className="empty">No changes yet.</div>}
        </div>
        <div className="card pad stack" style={{ gap: 12, boxShadow: "0 0 0 1px var(--no)" }}>
          <div className="t" style={{ color: "var(--no)" }}>Danger zone</div>
          {d.s?.suspended ? (
            <button className="btn" disabled={ro} onClick={() => post({ intent: "reactivate" })}>Reactivate shop</button>
          ) : (
            <f.Form method="post" className="row" onSubmit={(e) => !confirm("Suspend this shop? All sending stops.") && e.preventDefault()}>
              <input type="hidden" name="intent" value="suspend" />
              <input className="input" name="reason" placeholder="Reason (logged)" disabled={ro} aria-label="Reason" />
              <button className="btn" disabled={ro}>Suspend</button>
            </f.Form>
          )}
          <f.Form method="post" className="stack" style={{ gap: 8 }} onSubmit={(e) => !confirm("Delete ALL data for this shop? This cannot be undone.") && e.preventDefault()}>
            <input type="hidden" name="intent" value="redact" />
            <span className="small faint">Delete all stored data for this shop (GDPR). Type the shop domain to confirm.</span>
            <div className="row">
              <input className="input mono" name="confirm" placeholder={d.shop} disabled={ro} aria-label="Confirm shop domain" />
              <button className="btn" disabled={ro} style={{ color: "var(--no)" }}>Delete data</button>
            </div>
          </f.Form>
        </div>
      </div>
    </>
  );
}
