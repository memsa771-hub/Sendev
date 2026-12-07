// Ops: one shop's plan and money. Change plan (up or down, for N days or permanently), end or extend it,
// message limit and extra messages, inbox seats, extra features, a discount, AI questions, manual payments.
// Full-control and billing-only staff can change things here; read-only staff can look.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { addBonusMessages, endPlan, extendPlan, grantPlan, planStatus, recordManualPayment } from "../lib/billing/plans.server";
import { FEATURES, billingEvent, getPlanCatalog, getSale, offerFor } from "../lib/billing/pricing.server";
import { FEATURE_LABEL, PLANS, usd, type Feature, type PlanName } from "../lib/billing/plans";
import { aiAllowance } from "../lib/ai/ai.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { Badge, PageHead, ShopTabs, When, num } from "../components/ui";

const SOURCE: Record<string, string> = {
  override: "Permanent plan set by Ops", shopify: "Paid through Shopify", ops: "Given by Ops", manual: "Paid outside Shopify (recorded by Ops)", dev: "Development store (everything unlocked)", trial: "Free trial",
};

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request, false, true);
  const shop = params.shop!;
  const s = await db.shopSettings.findUnique({ where: { shop } });
  if (!s) throw new Response("Unknown shop", { status: 404 });
  const [catalog, sale] = await Promise.all([getPlanCatalog(), getSale()]);
  const [st, seats, wallet, aiLimit, events, purchases] = await Promise.all([
    planStatus(shop, catalog),
    db.inboxSeat.findMany({ where: { shop }, orderBy: { createdAt: "asc" } }),
    db.aiWallet.findUnique({ where: { shop } }),
    aiAllowance(shop),
    db.billingEvent.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.planPurchase.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 30 }),
  ]);
  const offers = await Promise.all(PLANS.filter((p) => catalog[p].price > 0).map((p) => offerFor(shop, p, { catalog, sale, settings: s })));
  return {
    role, shop, catalog,
    status: { ...st, endsAt: st.endsAt?.toISOString() ?? null, periodStart: st.periodStart.toISOString(), sourceLabel: SOURCE[st.source] },
    s: {
      msgLimitOverride: s.msgLimitOverride, seatsOverride: s.seatsOverride, featureGrants: JSON.parse(s.featureGrants) as Feature[],
      discountPct: s.discountPct, discountUntil: s.discountUntil?.toISOString().slice(0, 10) ?? "", discountNote: s.discountNote ?? "",
      aiMonthlyTokens: s.aiMonthlyTokens, coupon: s.coupon,
    },
    offers,
    seats: seats.map((x) => ({ staff: x.staff, since: x.createdAt.toISOString() })),
    ai: { used: aiLimit.used, limit: aiLimit.limit, planTokens: catalog[st.plan].aiTokens, ownKey: wallet?.provider ?? null },
    events: events.map((e) => ({ id: e.id, at: e.createdAt.toISOString(), type: e.type, plan: e.plan, amount: e.amount, detail: e.detail, actor: e.actor })),
    purchases: purchases.map((p) => ({ id: p.id, at: p.createdAt.toISOString(), plan: p.plan, amount: p.amount, test: p.test, manual: p.id.startsWith("manual:") })),
  };
};

type Result = { ok: boolean; message: string };

export const action = async ({ request, params }: ActionFunctionArgs): Promise<Result> => {
  const { actor } = await requireOps(request, true, true);
  const shop = params.shop!;
  const f = await request.formData();
  const intent = String(f.get("intent"));
  await getSettings(shop);
  const by = { type: "admin" as const, id: actor };
  const log = async (type: string, detail: string, extra: { plan?: string; amount?: number } = {}) => {
    // Same audit names as elsewhere in the console for the same actions, so the audit log filters find them all.
    await audit(actor, type === "plan_extend" || type === "plan_override" ? type : `billing_${type}`, shop, detail);
    await billingEvent({ shop, type, detail, actor, ...extra });
  };
  const int = (name: string, min: number, max: number) => {
    const raw = String(f.get(name) ?? "").trim();
    const n = Number(raw);
    return raw && Number.isInteger(n) && n >= min && n <= max ? n : null;
  };

  if (intent === "plan") {
    const plan = String(f.get("plan")) as PlanName;
    if (!PLANS.includes(plan)) return { ok: false, message: "Choose a plan." };
    const daysRaw = String(f.get("days") ?? "").trim();
    const days = daysRaw ? int("days", 1, 3650) : null;
    if (daysRaw && days === null) return { ok: false, message: "Days must be 1 to 3650, or empty for permanent." };
    const before = (await planStatus(shop)).plan;
    const message = await grantPlan(shop, plan, days);
    await log(days === null ? "plan_override" : "plan_grant", `${before} → ${plan}${days ? ` for ${days} days` : " (permanent)"}`, { plan });
    return { ok: true, message };
  }
  if (intent === "end_plan") {
    const before = await planStatus(shop);
    await endPlan(shop);
    const after = await planStatus(shop);
    await log("plan_end", `Ended ${before.plan} (${before.source})${after.active ? `; back on ${after.plan} (${after.source})` : ""}`, { plan: before.plan });
    return {
      ok: true,
      message: after.active
        ? `${before.plan} plan ended. The shop is back on its ${after.source === "trial" ? "free trial" : after.plan}${after.endsAt ? ` until ${after.endsAt.toDateString()}` : ""}.`
        : `${before.plan} plan ended. Sending stops until the shop buys a plan.`,
    };
  }
  if (intent === "extend") {
    const days = int("days", 1, 365);
    if (days === null) return { ok: false, message: "Extend by 1 to 365 days." };
    const r = await extendPlan(shop, days);
    if (r.ok) await log("plan_extend", `+${days} days: ${r.from.toISOString().slice(0, 10)} → ${r.to.toISOString().slice(0, 10)}`);
    return { ok: r.ok, message: r.message };
  }
  if (intent === "limit") {
    const mode = String(f.get("mode"));
    const value = mode === "custom" ? int("value", 0, 10_000_000) : null;
    if (mode === "custom" && value === null) return { ok: false, message: "Enter a message limit (a whole number)." };
    const v = mode === "unlimited" ? -1 : mode === "custom" ? value : null;
    await updateSettings(shop, { msgLimitOverride: v }, by);
    await log("limit", v === null ? "Message limit back to the plan's" : v === -1 ? "Unlimited messages" : `${num(v)} messages per period`);
    return { ok: true, message: "Message limit saved." };
  }
  if (intent === "bonus") {
    const n = int("n", -1_000_000, 1_000_000);
    if (!n) return { ok: false, message: "Enter how many messages to add (negative to take away)." };
    const total = await addBonusMessages(shop, n);
    await log("bonus", `${n > 0 ? "+" : ""}${num(n)} messages this period (extra now ${num(total)})`);
    return { ok: true, message: `Extra messages this period: ${num(total)}.` };
  }
  if (intent === "seats") {
    const mode = String(f.get("mode"));
    const value = mode === "custom" ? int("value", 0, 1000) : null;
    if (mode === "custom" && value === null) return { ok: false, message: "Enter a number of seats." };
    const v = mode === "unlimited" ? -1 : mode === "custom" ? value : null;
    await updateSettings(shop, { seatsOverride: v }, by);
    await log("seats", v === null ? "Seats back to the plan's" : v === -1 ? "Unlimited seats" : `${v} seats`);
    return { ok: true, message: "Seats saved." };
  }
  if (intent === "seat_free") {
    const staff = String(f.get("staff"));
    await db.inboxSeat.deleteMany({ where: { shop, staff } });
    await audit(actor, "billing_seat_free", shop, staff);
    return { ok: true, message: `Seat freed (${staff}).` };
  }
  if (intent === "features") {
    const grants = f.getAll("feature").map(String).filter((x): x is Feature => (FEATURES as string[]).includes(x));
    await updateSettings(shop, { featureGrants: JSON.stringify(grants) }, by);
    await log("features", grants.length ? `Extra features: ${grants.map((g) => FEATURE_LABEL[g]).join(", ")}` : "No extra features");
    return { ok: true, message: "Features saved." };
  }
  if (intent === "discount") {
    const raw = String(f.get("pct") ?? "").trim();
    const pct = raw ? int("pct", 1, 100) : null;
    if (raw && pct === null) return { ok: false, message: "Discount must be 1 to 100%, or empty to remove it." };
    const until = String(f.get("until") ?? "").trim();
    const untilDate = pct && until ? new Date(`${until}T23:59:59`) : null;
    if (untilDate && untilDate.getTime() < Date.now()) return { ok: false, message: "The end date is in the past." };
    const note = String(f.get("note") ?? "").trim().slice(0, 200) || null;
    await updateSettings(shop, { discountPct: pct, discountUntil: untilDate, discountNote: pct ? note : null }, by);
    await log("discount", pct ? `${pct}% off every plan${untilDate ? ` until ${until}` : ""}${note ? ` (${note})` : ""}` : "Discount removed");
    return { ok: true, message: pct ? `${pct}% discount saved. The shop sees it on its Plan page.` : "Discount removed." };
  }
  if (intent === "coupon_clear") {
    await updateSettings(shop, { coupon: null }, by);
    await log("coupon", "Removed the merchant's applied code");
    return { ok: true, message: "Applied code removed." };
  }
  if (intent === "ai_limit") {
    const raw = String(f.get("limit") ?? "").trim();
    const v = raw ? int("limit", 0, 1_000_000_000) : null;
    if (raw && v === null) return { ok: false, message: "Enter a whole number of tokens, or leave empty for the plan's allowance." };
    await updateSettings(shop, { aiMonthlyTokens: v }, by);
    await log("ai_limit", v === null ? "AI tokens back to the plan's allowance" : `${v} AI tokens a month`);
    return { ok: true, message: "Monthly AI allowance saved." };
  }
  if (intent === "manual") {
    const plan = String(f.get("plan")) as PlanName;
    const amount = Number(f.get("amount"));
    const days = int("days", 1, 3650);
    const ref = String(f.get("ref") ?? "").trim().slice(0, 100);
    if (!PLANS.includes(plan) || plan === "Free") return { ok: false, message: "Choose a paid plan." };
    if (!(amount >= 0) || amount > 100_000) return { ok: false, message: "Enter the amount received." };
    if (days === null) return { ok: false, message: "Days must be 1 to 3650." };
    const message = await recordManualPayment(shop, plan, Math.round(amount * 100) / 100, days, ref);
    await log("manual_payment", `${plan} for ${days} days${ref ? `, ref ${ref}` : ""}`, { plan, amount });
    return { ok: true, message };
  }
  return { ok: false, message: "Unknown action" };
};

const limitLabel = (n: number | null) => (n === null ? "Unlimited" : num(n));

function Mode({ name, value, onLabel }: { name: string; value: number | null; onLabel: string }) {
  const mode = value === null ? "default" : value === -1 ? "unlimited" : "custom";
  return (
    <select className="select" name="mode" defaultValue={mode} aria-label={name} style={{ width: 170 }}>
      <option value="default">{onLabel}</option>
      <option value="custom">Custom number</option>
      <option value="unlimited">Unlimited</option>
    </select>
  );
}

export default function ShopBilling() {
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const ro = d.role === "readonly";
  const busy = f.state !== "idle";
  const st = d.status;
  const planInfo = d.catalog[st.plan];
  const post = (data: Record<string, string>) => f.submit(data, { method: "post" });

  return (
    <>
      <PageHead eyebrow={d.role === "billing" ? <Link className="link" to="/ops/billing">← Billing</Link> : <Link className="link" to="/ops">← All shops</Link>} title={d.shop}
        lede={`${st.plan} plan · ${st.sourceLabel}`} actions={st.active ? <Badge k="yes" dot>Active</Badge> : <Badge k="no" dot>Ended</Badge>} />
      <ShopTabs shop={d.shop} role={d.role} />
      {f.data && <div className={f.data.ok ? "toast-ok" : "err"} style={{ marginBottom: 16 }}>{f.data.message}</div>}

      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Plan</div><div className="kpi-v">{st.plan}</div><div className="kpi-d">{st.endsAt ? <>{st.active ? "Ends" : "Ended"} <When at={st.endsAt} date /></> : "No end date"}</div></div>
        <div className="kpi"><div className="kpi-l">Messages this period</div><div className="kpi-v">{num(st.used)}{st.limit !== null && <span className="faint" style={{ fontSize: "0.55em" }}> / {num(st.limit)}</span>}</div>
          <div className="kpi-d">{st.limit === null ? "Unlimited" : `plan ${limitLabel(st.planLimit)}${st.bonus ? ` + ${num(st.bonus)} extra` : ""}${d.s.msgLimitOverride !== null ? " · custom limit" : ""}`}</div></div>
        <div className="kpi"><div className="kpi-l">Inbox seats</div><div className="kpi-v">{d.seats.length}{st.seats !== null && <span className="faint" style={{ fontSize: "0.55em" }}> / {st.seats}</span>}</div><div className="kpi-d">{st.seats === null ? "Unlimited" : d.s.seatsOverride !== null ? "custom" : `plan ${planInfo.seats ?? "unlimited"}`}</div></div>
        <div className="kpi"><div className="kpi-l">AI tokens this month</div><div className="kpi-v">{num(d.ai.used)}<span className="faint" style={{ fontSize: "0.55em" }}> / {d.ai.limit === null ? "unlimited" : num(d.ai.limit)}</span></div><div className="kpi-d">{d.ai.ownKey ? `also has its own ${d.ai.ownKey} key (not counted)` : d.s.aiMonthlyTokens !== null ? "custom allowance" : "plan allowance"}</div></div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card pad stack" style={{ gap: 12 }}>
          <div className="t">Change plan</div>
          <div className="small faint">Upgrade or downgrade without a Shopify charge. With days, the plan runs that long from today and the message count starts again. Leave days empty for a permanent plan.</div>
          <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="intent" value="plan" />
            <select className="select" name="plan" defaultValue={st.plan} disabled={ro || busy} aria-label="Plan" style={{ width: 140 }}>{PLANS.map((p) => <option key={p}>{p}</option>)}</select>
            <span className="small faint">for</span>
            <input className="input num" name="days" type="number" min={1} max={3650} placeholder="days" style={{ width: 90 }} disabled={ro || busy} aria-label="Days" />
            <span className="small faint">days</span>
            <button className="btn primary" disabled={ro || busy}>Apply</button>
          </f.Form>
          <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="intent" value="extend" />
            <span className="small faint">Extend the current plan by</span>
            <input className="input num" name="days" type="number" min={1} max={365} defaultValue={7} style={{ width: 80 }} disabled={ro || busy || !st.endsAt} aria-label="Extend days" />
            <span className="small faint">days</span>
            <button className="btn" disabled={ro || busy || !st.endsAt}>Extend</button>
          </f.Form>
          <div>
            <button className="btn" style={{ color: "var(--no)" }} disabled={ro || busy || (!st.active && !st.override)}
              onClick={() => confirm(`End the ${st.plan} plan now? The shop goes back to its free trial if any is left, otherwise sending stops until it buys a plan.`) && post({ intent: "end_plan" })}>End plan now</button>
          </div>
        </div>

        <div className="card pad stack" style={{ gap: 12 }}>
          <div className="t">Messages and seats</div>
          <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="intent" value="limit" />
            <span className="small" style={{ width: 110 }}>Message limit</span>
            <Mode name="Message limit" value={d.s.msgLimitOverride} onLabel={`Plan (${limitLabel(planInfo.messages)})`} />
            <input className="input num" name="value" type="number" min={0} defaultValue={d.s.msgLimitOverride && d.s.msgLimitOverride > 0 ? d.s.msgLimitOverride : ""} placeholder="number" style={{ width: 100 }} disabled={ro || busy} aria-label="Custom message limit" />
            <button className="btn sm" disabled={ro || busy}>Save</button>
          </f.Form>
          <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="intent" value="bonus" />
            <span className="small" style={{ width: 110 }}>Extra messages</span>
            <input className="input num" name="n" type="number" placeholder="e.g. 500" style={{ width: 110 }} disabled={ro || busy} aria-label="Extra messages" />
            <button className="btn sm" disabled={ro || busy}>Add to this period</button>
            <span className="small faint">Now: {num(st.bonus)}. Ends with the current period.</span>
          </f.Form>
          <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
            <input type="hidden" name="intent" value="seats" />
            <span className="small" style={{ width: 110 }}>Inbox seats</span>
            <Mode name="Inbox seats" value={d.s.seatsOverride} onLabel={`Plan (${planInfo.seats ?? "unlimited"})`} />
            <input className="input num" name="value" type="number" min={0} defaultValue={d.s.seatsOverride && d.s.seatsOverride > 0 ? d.s.seatsOverride : ""} placeholder="number" style={{ width: 100 }} disabled={ro || busy} aria-label="Custom seats" />
            <button className="btn sm" disabled={ro || busy}>Save</button>
          </f.Form>
          {d.seats.length > 0 && (
            <div className="stat-list">{d.seats.map((x) => (
              <div key={x.staff}><span className="muted">{x.staff} · since <When at={x.since} date /></span>
                <button className="link" style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }} disabled={ro || busy} onClick={() => post({ intent: "seat_free", staff: x.staff })}>Free seat</button></div>
            ))}</div>
          )}
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <f.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <input type="hidden" name="intent" value="features" />
          <div className="t">Features</div>
          <div className="small faint">Switch on paid features for this shop without changing its plan. Kill switches on the Overview tab still turn features off.</div>
          {(Object.keys(FEATURE_LABEL) as Feature[]).map((ft) => {
            const inPlan = planInfo.features.includes(ft);
            return (
              <label key={ft} className="row small" style={{ gap: 8 }}>
                <input type="checkbox" name="feature" value={ft} defaultChecked={inPlan || d.s.featureGrants.includes(ft)} disabled={ro || busy || inPlan} />
                <span>{FEATURE_LABEL[ft]}{inPlan && <span className="faint"> · in the {st.plan} plan</span>}</span>
              </label>
            );
          })}
          <div><button className="btn" disabled={ro || busy}>Save features</button></div>
        </f.Form>

        <div className="stack">
          <f.Form method="post" className="card pad stack" style={{ gap: 10 }}>
            <input type="hidden" name="intent" value="discount" />
            <div className="t">Discount for this shop</div>
            <div className="small faint">Percent off every paid plan, charged through Shopify at the lower price. If a sale or a coupon gives more, the bigger one wins (they don&apos;t add up).</div>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <input className="input num" name="pct" type="number" min={1} max={100} defaultValue={d.s.discountPct ?? ""} placeholder="%" style={{ width: 80 }} disabled={ro || busy} aria-label="Discount percent" />
              <span className="small faint">% until</span>
              <input className="input" name="until" type="date" defaultValue={d.s.discountUntil} style={{ width: 160 }} disabled={ro || busy} aria-label="Discount until" />
            </div>
            <input className="input" name="note" defaultValue={d.s.discountNote} placeholder="Reason (internal)" disabled={ro || busy} aria-label="Discount reason" />
            <div className="row"><button className="btn" disabled={ro || busy}>Save discount</button><span className="small faint">Empty % removes it.</span></div>
            <div className="small faint">What this shop pays now: {d.offers.map((o) => `${o.plan} ${usd(o.price)}${o.percent ? ` (was ${usd(o.base)}, ${o.source === "shop" ? "shop discount" : o.source === "sale" ? "sale" : `code ${o.coupon}`})` : ""}`).join(" · ")}</div>
            {d.s.coupon && <div className="row small">Merchant applied code <b className="mono">{d.s.coupon}</b><button type="button" className="btn sm ghost" disabled={ro || busy} onClick={() => post({ intent: "coupon_clear" })}>Remove</button></div>}
          </f.Form>

          <div className="card pad stack" style={{ gap: 10 }}>
            <div className="t">AI Command</div>
            <f.Form method="post" className="row" style={{ flexWrap: "wrap" }}>
              <input type="hidden" name="intent" value="ai_limit" />
              <span className="small">Tokens a month</span>
              <input className="input num" name="limit" type="number" min={0} defaultValue={d.s.aiMonthlyTokens ?? ""} placeholder={d.ai.planTokens === null ? "unlimited (plan)" : `${num(d.ai.planTokens)} (plan)`} style={{ width: 170 }} disabled={ro || busy} aria-label="Monthly AI tokens" />
              <button className="btn sm" disabled={ro || busy}>Save</button>
              <span className="small faint">Empty = the plan&apos;s allowance. 0 turns AI Command off unless the shop uses its own key.</span>
            </f.Form>
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <f.Form method="post" className="card pad stack" style={{ gap: 10 }}>
          <input type="hidden" name="intent" value="manual" />
          <div className="t">Record a payment made outside Shopify</div>
          <div className="small faint">For a bank transfer or cash payment. It counts as revenue and starts the plan from today.</div>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <select className="select" name="plan" defaultValue="Standard" disabled={ro || busy} aria-label="Paid plan" style={{ width: 130 }}>{PLANS.filter((p) => p !== "Free").map((p) => <option key={p}>{p}</option>)}</select>
            <span className="small faint">$</span>
            <input className="input num" name="amount" type="number" min={0} step="0.01" placeholder="amount" style={{ width: 100 }} disabled={ro || busy} aria-label="Amount" />
            <input className="input num" name="days" type="number" min={1} defaultValue={30} style={{ width: 80 }} disabled={ro || busy} aria-label="Days" />
            <span className="small faint">days</span>
          </div>
          <input className="input" name="ref" placeholder="Reference (transfer ID, receipt)" disabled={ro || busy} aria-label="Reference" />
          <div><button className="btn" disabled={ro || busy}>Record payment</button></div>
        </f.Form>

        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Payments</div></div>
          <table className="tbl"><tbody>{d.purchases.map((p) => (
            <tr key={p.id}><td className="small faint"><When at={p.at} date /></td><td>{p.plan}</td><td className="r num">${p.amount}</td><td className="small faint">{p.manual ? "manual" : p.test ? "test" : "Shopify"}</td></tr>
          ))}</tbody></table>
          {!d.purchases.length && <div className="empty">No payments yet.</div>}
        </div>
      </div>

      <div className="card">
        <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">Billing history</div><div className="st">Purchases and every plan, limit and discount change, newest first.</div></div></div>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Time</th><th>What</th><th>Detail</th><th className="r">Amount</th><th>By</th></tr></thead>
          <tbody>{d.events.map((e) => (
            <tr key={e.id}><td className="small faint"><When at={e.at} /></td><td className="mono small">{e.type}</td><td className="small">{e.detail}</td><td className="r num">{e.amount !== null ? usd(e.amount) : ""}</td><td className="small">{e.actor}</td></tr>
          ))}</tbody>
        </table></div>
        {!d.events.length && <div className="empty">Nothing yet.</div>}
      </div>
    </>
  );
}
