import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, redirect, useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { flushQueue, resendMessages } from "../lib/whatsapp/queue.server";
import { redactShop } from "../lib/core/redact.server";
import { Badge, PageHead, ShopTabs, Switch, When } from "../components/ui";
import { extendPlan, planStatus } from "../lib/billing/plans.server";
import { PLANS } from "../lib/billing/plans";
import { cartHours } from "../lib/core/logic";
import { getCatalog } from "../lib/core/platform.server";
import { freeQuestions } from "../lib/ai/ai.server";
import { revokeKey, rotateKey } from "../lib/core/apikeys.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { billingEvent } from "../lib/billing/pricing.server";

const KILLS = [
  ["killConfirm", "Order confirmation & COD", "Includes shipping and delivered updates and COD reminders/auto-cancel"],
  ["killCart", "Abandoned cart recovery", ""],
  ["killCampaigns", "Broadcast campaigns", "Scheduled campaigns wait until this is back on"],
  ["killAi", "AI Command", "Also stops the weekly digest"],
  ["killSelfService", "Self-service in WhatsApp", "Address change, returns and reorder replies"],
] as const;
type Kill = (typeof KILLS)[number][0];

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request);
  const shop = params.shop!;
  const [plan, changes, exports, ai, apiKey, cartDefaults] = await Promise.all([
    planStatus(shop),
    db.settingsAudit.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 30 }),
    db.dataExport.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, kind: true, createdAt: true } }),
    db.aiWallet.findUnique({ where: { shop } }),
    db.shopApiKey.findUnique({ where: { shop } }),
    getCatalog("catalog_cart_hours"),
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
    plan: plan.plan,
    planEnds: plan.endsAt?.toISOString() ?? null,
    planOverride: s?.planOverride ?? "",
    cartHours: s ? cartHours(s, cartDefaults) : cartDefaults,
    cartDefaults,
    tags: (JSON.parse(s?.opsTags ?? "[]") as string[]).join(", "),
    notes: s?.opsNotes ?? "",
    aiUsed: ai?.used ?? 0,
    aiOwnKey: ai?.provider ?? null,
    aiFree: await freeQuestions(shop),
    failed7d: await db.message.count({ where: { shop, status: "failed", createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } } }),
    apiKey: apiKey ? { last4: apiKey.last4, webhookUrl: apiKey.webhookUrl ?? "" } : null,
    changes: changes.map((c) => ({ id: c.id, at: c.createdAt.toISOString(), who: c.actor ?? c.actorType, key: c.key, from: c.oldValue, to: c.newValue })),
    exports: exports.map((x) => ({ id: x.id, kind: x.kind, at: x.createdAt.toISOString() })),
    hasOwnConnection: !!conn,
    installed: installed > 0,
    s: s && { suspended: s.suspended, killConfirm: s.killConfirm, killCart: s.killCart, killCampaigns: s.killCampaigns, killAi: s.killAi, killSelfService: s.killSelfService, customCart: s.cartStep1Hours !== null || s.cartStep2Hours !== null || s.cartStep3Hours !== null, retries: s.retries, retryWaitHours: s.retryWaitHours, cancelAfterHours: s.cancelAfterHours, updatedAt: s.updatedAt.toISOString() },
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
    if (v && !(PLANS as string[]).includes(v)) return { message: "Unknown plan" };
    await updateSettings(shop, { planOverride: v || null }, { type: "admin", id: actor });
    await audit(actor, "plan_override", shop, v || "removed");
    await billingEvent({ shop, type: "plan_override", plan: v || null, detail: v ? `Plan set to ${v} by support` : "Plan override removed", actor });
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
    // Same as the merchant's own Disconnect: no silent fallback to the shared number.
    await updateSettings(shop, { sharedOff: true }, { type: "admin", id: actor });
    await audit(actor, "waba_disconnect", shop);
    return { message: "WhatsApp disconnected. Nothing is sent until the merchant reconnects or picks the shared number." };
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
  if (intent === "cart_hours") {
    // Values outside the platform options are allowed here: this is a per-shop override.
    const h = [1, 2, 3].map((i) => Number(form.get(`h${i}`)));
    if (h.some((x) => !Number.isInteger(x) || x < 1 || x > 720) || !(h[0] < h[1] && h[1] < h[2])) return { message: "Cart delays must be 1 to 720 hours, each later than the one before." };
    // Note: 48 on step 3 is stored as "platform default" (48 unless changed in Configuration).
    await updateSettings(shop, { cartStep1Hours: h[0], cartStep2Hours: h[1], cartStep3Hours: h[2] }, { type: "admin", id: actor });
    await audit(actor, "cart_hours_override", shop, `${h.join(" / ")} hours`);
    return { message: `Cart reminders for this shop: ${h.join(", ")} hours after abandonment.` };
  }
  if (intent === "cart_hours_reset") {
    await updateSettings(shop, { cartStep1Hours: null, cartStep2Hours: null, cartStep3Hours: null }, { type: "admin", id: actor });
    await audit(actor, "cart_hours_override", shop, "back to platform defaults");
    return { message: "Cart reminders follow the platform defaults again." };
  }
  if (intent === "extend") {
    const days = Number(form.get("days"));
    if (!Number.isInteger(days) || days < 1 || days > 365) return { message: "Extend by 1 to 365 days." };
    const r = await extendPlan(shop, days);
    if (r.ok) await audit(actor, "plan_extend", shop, `+${days} days: ${r.from.toISOString().slice(0, 10)} → ${r.to.toISOString().slice(0, 10)}`);
    return { message: r.message };
  }
  if (intent === "export_delete") {
    const { count } = await db.dataExport.deleteMany({ where: { id: String(form.get("id")), shop } });
    if (count) await audit(actor, "export_delete", shop, String(form.get("id")));
    return { message: count ? "Export deleted." : "That export was already gone." };
  }
  if (intent === "resend_failed") {
    const failed = await db.message.findMany({ where: { shop, status: "failed", createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, select: { id: true } });
    const r = await resendMessages(shop, failed.map((m) => m.id));
    await audit(actor, "resend_failed", shop, `${r.resent} resent, ${r.skipped} skipped${r.reason ? `: ${r.reason}` : ""}`);
    return { message: r.reason ? `Nothing resent: ${r.reason}` : `${r.resent} message(s) queued again${r.skipped ? `, ${r.skipped} skipped (answered, switched off or opted out)` : ""}.` };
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
    // The shop no longer exists here, so go back to the list instead of reloading an empty page.
    return redirect(`/ops?deleted=${encodeURIComponent(shop)}`);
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
        lede={`${d.installed ? "Installed" : "Uninstalled"} · ${d.connection}`}
        actions={d.s?.suspended ? <Badge k="no" dot>Suspended</Badge> : d.installed ? <Badge k="yes" dot>Active</Badge> : <Badge dot>Uninstalled</Badge>} />
      <ShopTabs shop={d.shop} role={d.role} />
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
              <div className="t">Timing · this shop only</div>
              <div className="small faint">Overrides the merchant&apos;s choice for this shop. Values outside the platform options are allowed.</div>
              <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
                <input type="hidden" name="intent" value="timing" />
                <span className="small" style={{ width: 120 }}>COD reminders</span>
                <input className="input num" name="retries" type="number" min={0} max={10} defaultValue={d.s.retries} style={{ width: 70 }} disabled={ro} aria-label="Reminders" />
                <span className="small faint">every</span>
                <input className="input num" name="wait" type="number" min={1} max={168} defaultValue={d.s.retryWaitHours} style={{ width: 70 }} disabled={ro} aria-label="Hours between reminders" />
                <span className="small faint">hours</span>
                <button className="btn sm" disabled={ro}>Save</button>
              </f.Form>
              <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
                <input type="hidden" name="intent" value="cart_hours" />
                <span className="small" style={{ width: 120 }}>Cart reminders</span>
                {d.cartHours.map((h, i) => (
                  <input key={i} className="input num" name={`h${i + 1}`} type="number" min={1} max={720} defaultValue={h} style={{ width: 62 }} disabled={ro} aria-label={`Reminder ${i + 1} hours`} />
                ))}
                <span className="small faint">hours</span>
                <button className="btn sm" disabled={ro}>Save</button>
              </f.Form>
              <div className="between small faint">
                <span>{d.s.customCart ? "Cart delays: set for this shop." : `Cart delays: platform defaults (${d.cartDefaults.join(", ")} hours).`}</span>
                {d.s.customCart && <button className="btn sm ghost" disabled={ro} onClick={() => post({ intent: "cart_hours_reset" })}>Use platform defaults</button>}
              </div>
            </div>
            <div className="card pad stack" style={{ gap: 10 }}>
              <div className="t">Queue</div>
              <button className="btn" disabled={ro} onClick={() => post({ intent: "flush" })}>Clear this shop&apos;s queue now</button>
              <div className="small faint">Merchant settings: {d.s.retries} reminder(s) every {d.s.retryWaitHours}h, auto-cancel {d.s.cancelAfterHours ? `after ${d.s.cancelAfterHours}h` : "off"}. Last changed <When at={d.s.updatedAt} />.</div>
            </div>
          </div>
        </div>
      )}

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad stack" style={{ gap: 12 }}>
          <div className="t">Plan and account</div>
          <div className="small faint">{d.plan} plan{d.planEnds ? <>, ends <When at={d.planEnds} date /></> : ", no end date"}. AI Command: {d.aiOwnKey ? `own ${d.aiOwnKey} key, ` : ""}{d.aiUsed} of {d.aiFree} free questions used.</div>
          <div><Link className="btn primary" to={`/ops/shops/${encodeURIComponent(d.shop)}/billing`}>Plan &amp; billing: change plan, limits, discount →</Link></div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <button className="btn" disabled={ro} onClick={() => post({ intent: "credits" })}>Reset AI credits</button>
            <button className="btn" disabled={ro || !d.hasOwnConnection} onClick={() => confirm("Remove this shop's WhatsApp connection?") && post({ intent: "disconnect" })}>Disconnect WhatsApp</button>
            <button className="btn" disabled={ro || !d.failed7d} onClick={() => confirm(`Send the ${d.failed7d} failed message(s) from the last 7 days again?`) && post({ intent: "resend_failed" })}>Resend failed ({d.failed7d})</button>
            {/* Exports hold customer data: full-access admins only (the server checks too). */}
            {([["", "Export shop data"], ["?format=consent", "Opt-in records (CSV)"], ["?format=audit", "Audit trail (CSV)"]] as const).map(([q, label]) =>
              ro ? <button key={label} className="btn" disabled>{label}</button>
                : <a key={label} className="btn" href={`/ops/shops/${encodeURIComponent(d.shop)}/export${q}`}>{label}</a>)}
            <a className="btn" href={`/ops/shops/${encodeURIComponent(d.shop)}/view`} style={{ color: "var(--no)" }}>View as this shop</a>
          </div>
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
            <tbody>{d.changes.map((c) => <tr key={c.id}><td className="small faint"><When at={c.at} /></td><td>{c.who}</td><td className="mono small">{c.key}</td><td className="small">{c.from} → {c.to}</td></tr>)}</tbody>
          </table>
          {!d.changes.length && <div className="empty">No setting changes yet.</div>}
        </div>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Customer data requests</div></div>
          <table className="tbl">
            <tbody>{d.exports.map((x) => (
              <tr key={x.id}><td className="small faint"><When at={x.at} /></td><td className="mono small">{x.kind}</td>
                <td className="r">{ro ? <span className="faint">Download</span> : <a className="link" href={`/ops/shops/${encodeURIComponent(d.shop)}/export?id=${x.id}`}>Download</a>}{" · "}
                  <button className="link" style={{ color: "var(--no)", background: "none", border: 0, padding: 0, cursor: "pointer" }} disabled={ro}
                    onClick={() => confirm("Delete this stored request?") && post({ intent: "export_delete", id: x.id })}>Delete</button></td></tr>
            ))}</tbody>
          </table>
          {!d.exports.length && <div className="empty">No requests yet.</div>}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Recent messages</div></div>
          <table className="tbl">
            <thead><tr><th>Time</th><th>Order</th><th>Template</th><th>Status</th></tr></thead>
            <tbody>{d.recent.map((m) => <tr key={m.id}><td className="small faint"><When at={m.at} /></td><td className="mono">{m.order ?? "—"}</td><td className="mono small">{m.template}</td><td className="small">{m.status}{m.error ? ` — ${m.error}` : ""}</td></tr>)}</tbody>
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
              <tbody>{d.consent.map((c) => <tr key={c.id}><td className="small faint"><When at={c.at} /></td><td className="mono small">+{c.phone}</td><td>{c.event === "opt_in" ? "Opted in" : "Opted out"}</td><td className="small">{c.source}{c.order ? ` · ${c.order.split("/").pop()}` : ""}</td></tr>)}</tbody>
            </table>
            {!d.consent.length && <div className="empty">No opt-in records yet.</div>}
          </div>
        </div>
      </div>

      <div className="grid g2">
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Changes to this shop</div></div>
          <table className="tbl">
            <tbody>{d.audit.map((a) => <tr key={a.id}><td className="small faint"><When at={a.at} /></td><td>{a.actor}</td><td className="mono small">{a.action}</td><td className="small">{a.detail}</td></tr>)}</tbody>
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
