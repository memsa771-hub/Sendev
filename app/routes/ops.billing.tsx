import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { extendPlan, planStatus } from "../lib/billing/plans.server";
import { PLANS, usd } from "../lib/billing/plans";
import { updateSettings } from "../lib/core/settings.server";
import { Badge, PageHead, When, num } from "../components/ui";
import { billingEvent } from "../lib/billing/pricing.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { role } = await requireOps(request, false, true);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [purchases, recent, settings, ai, events] = await Promise.all([
    db.planPurchase.findMany({ where: { createdAt: { gte: since }, test: false } }),
    db.planPurchase.findMany({ orderBy: { createdAt: "desc" }, take: 30 }),
    db.shopSettings.findMany({ select: { shop: true } }),
    db.aiLog.aggregate({ where: { fundedBy: "platform_credit", createdAt: { gte: since } }, _sum: { tokens: true }, _count: true }),
    db.billingEvent.findMany({ orderBy: { createdAt: "desc" }, take: 40 }),
  ]);
  const statuses = await Promise.all(settings.map(async (s) => ({ shop: s.shop, ...(await planStatus(s.shop)) })));
  const soon = Date.now() + 7 * 86_400_000;
  return {
    role,
    revenue30: purchases.reduce((a, p) => a + p.amount, 0),
    purchases30: purchases.length,
    expired: statuses.filter((s) => !s.active).length,
    endingSoon: statuses.filter((s) => s.active && s.endsAt && s.endsAt.getTime() < soon).length,
    mix: PLANS.map((p) => [p, statuses.filter((s) => s.plan === p && s.active).length] as [string, number]),
    aiQueries: ai._count,
    aiTokens: ai._sum.tokens ?? 0,
    recent: recent.map((p) => ({ id: p.id, shop: p.shop, plan: p.plan, amount: p.amount, test: p.test, manual: p.id.startsWith("manual:"), at: p.createdAt.toISOString() })),
    events: events.map((e) => ({ id: e.id, shop: e.shop, type: e.type, detail: e.detail, amount: e.amount, actor: e.actor, at: e.createdAt.toISOString() })),
    rows: statuses
      .map((s) => ({ shop: s.shop, plan: s.plan, active: s.active, override: s.override, devStore: s.devStore, endsAt: s.endsAt?.toISOString() ?? null, used: s.used, limit: s.limit }))
      .sort((a, b) => Number(a.active) - Number(b.active) || (a.endsAt ?? "9").localeCompare(b.endsAt ?? "9")),
  };
};

/** Plan changes made here are for support and goodwill; normal upgrades go through Shopify billing. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { actor } = await requireOps(request, true, true);
  const form = await request.formData();
  const shop = String(form.get("shop") ?? "");
  if (!(await db.shopSettings.findUnique({ where: { shop }, select: { shop: true } }))) return { ok: false, message: "Unknown shop" };
  if (form.get("intent") === "plan") {
    const v = String(form.get("plan") ?? "");
    if (v && !(PLANS as string[]).includes(v)) return { ok: false, message: "Unknown plan" };
    await updateSettings(shop, { planOverride: v || null }, { type: "admin", id: actor });
    await audit(actor, "plan_override", shop, v || "removed");
    await billingEvent({ shop, type: "plan_override", plan: v || null, detail: v ? `Plan set to ${v} by support` : "Plan override removed", actor });
    return { ok: true, message: v ? `${shop} moved to ${v}.` : `${shop} is back on its Shopify plan.` };
  }
  if (form.get("intent") === "extend") {
    const days = Number(form.get("days"));
    if (!Number.isInteger(days) || days < 1 || days > 365) return { ok: false, message: "Extend by 1 to 365 days." };
    const r = await extendPlan(shop, days);
    if (r.ok) await audit(actor, "plan_extend", shop, `+${days} days: ${r.from.toISOString().slice(0, 10)} → ${r.to.toISOString().slice(0, 10)}`);
    return { ok: r.ok, message: r.ok ? `${shop}: ${r.message}` : r.message };
  }
  return { ok: false, message: "Unknown action" };
};

function ShopRow({ r, ro }: { r: Awaited<ReturnType<typeof loader>>["rows"][number]; ro: boolean }) {
  const f = useFetcher<typeof action>();
  const busy = f.state !== "idle";
  return (
    <tr>
      <td className="mono small"><Link className="link" to={`/ops/shops/${encodeURIComponent(r.shop)}/billing`}>{r.shop}</Link>{f.data && <div className="small" style={{ color: f.data.ok ? "var(--yes)" : "var(--no)" }}>{f.data.message}</div>}</td>
      <td>
        {r.plan}
        {r.override && <div className="small faint">Ops override</div>}
        {r.devStore && !r.override && <div className="small faint">Development store</div>}
        {!r.active && <div><Badge k="no">ended</Badge></div>}
      </td>
      <td className="small">{r.endsAt ? <When at={r.endsAt} date /> : "No end"}</td>
      <td className="r num">{r.limit === null ? r.used : `${r.used} / ${r.limit}`}</td>
      <td>
        <f.Form method="post" className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
          <input type="hidden" name="intent" value="plan" />
          <input type="hidden" name="shop" value={r.shop} />
          <select className="select" name="plan" defaultValue={r.override ? r.plan : ""} disabled={ro || busy} aria-label="Plan" style={{ width: 150 }}>
            <option value="">Shopify billing</option>
            {PLANS.map((p) => <option key={p}>{p}</option>)}
          </select>
          <button className="btn sm" disabled={ro || busy}>Set</button>
        </f.Form>
      </td>
      <td>
        <f.Form method="post" className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
          <input type="hidden" name="intent" value="extend" />
          <input type="hidden" name="shop" value={r.shop} />
          <input className="input num" name="days" type="number" min={1} max={365} defaultValue={7} style={{ width: 70 }} disabled={ro || busy || !r.endsAt} aria-label="Days" />
          <button className="btn sm" disabled={ro || busy || !r.endsAt}>Extend</button>
        </f.Form>
      </td>
    </tr>
  );
}

export default function OpsBilling() {
  const d = useLoaderData<typeof loader>();
  const ro = d.role === "readonly";
  return (
    <>
      <PageHead title="Billing and revenue" lede="Plan purchases through Shopify and payments recorded by Ops. Test charges are excluded from revenue. Click a shop for its full Plan & billing controls." />
      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Revenue · 30 days</div><div className="kpi-v">${num(d.revenue30)}</div><div className="kpi-d">{d.purchases30} purchases</div></div>
        <div className="kpi"><div className="kpi-l">Plans ended</div><div className="kpi-v">{d.expired}</div><div className="kpi-d">{d.endingSoon} more end within 7 days</div></div>
        <div className="kpi"><div className="kpi-l">Active plans</div><div className="kpi-v">{d.mix.map(([, n]) => n).join(" / ")}</div><div className="kpi-d">{d.mix.map(([p]) => p).join(" / ")}</div></div>
        <div className="kpi"><div className="kpi-l">AI Command · 30d</div><div className="kpi-v">{d.aiQueries}</div><div className="kpi-d">{num(d.aiTokens)} tokens · <Link className="link" to="/ops/ai">AI usage →</Link></div></div>
      </div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">Shops</div><div className="st">Ended plans first, then the ones ending soonest. Extend counts from today, or from the current end if it is later.</div></div></div>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Shop</th><th>Plan</th><th>Ends</th><th className="r">Messages</th><th>Move to plan</th><th>Extend</th></tr></thead>
          <tbody>{d.rows.map((r) => <ShopRow key={r.shop} r={r} ro={ro} />)}</tbody>
        </table></div>
        {!d.rows.length && <div className="empty">No shops yet.</div>}
      </div>
      <div className="card">
        <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Recent purchases</div></div>
        <table className="tbl"><tbody>{d.recent.map((p) => <tr key={p.id}><td className="small faint"><When at={p.at} date /></td><td className="mono small">{p.shop}</td><td>{p.plan}</td><td className="r">${p.amount}{p.test && <span className="small faint"> test</span>}{p.manual && <span className="small faint"> manual</span>}</td></tr>)}</tbody></table>
        {!d.recent.length && <div className="empty">No purchases yet.</div>}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-h" style={{ paddingBottom: 6 }}><div><div className="t">Billing events</div><div className="st">Purchases, plan changes, limits, discounts and coupons across every shop.</div></div></div>
        <div style={{ overflowX: "auto" }}><table className="tbl">
          <thead><tr><th>Time</th><th>Shop</th><th>What</th><th>Detail</th><th className="r">Amount</th><th>By</th></tr></thead>
          <tbody>{d.events.map((e) => (
            <tr key={e.id}><td className="small faint"><When at={e.at} /></td><td className="mono small"><Link className="link" to={`/ops/shops/${encodeURIComponent(e.shop)}/billing`}>{e.shop}</Link></td>
              <td className="mono small">{e.type}</td><td className="small">{e.detail}</td><td className="r num">{e.amount !== null ? usd(e.amount) : ""}</td><td className="small">{e.actor}</td></tr>
          ))}</tbody>
        </table></div>
        {!d.events.length && <div className="empty">No billing events yet.</div>}
      </div>
    </>
  );
}
