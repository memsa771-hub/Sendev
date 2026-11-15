import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import db from "../db.server";
import { requireOps } from "../ops.server";
import { planStatus } from "../whatsapp/plans.server";
import { PLANS } from "../whatsapp/plans";
import { PageHead } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await requireOps(request, false, true);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [purchases, recent, settings, ai] = await Promise.all([
    db.planPurchase.findMany({ where: { createdAt: { gte: since }, test: false } }),
    db.planPurchase.findMany({ orderBy: { createdAt: "desc" }, take: 30 }),
    db.shopSettings.findMany({ select: { shop: true } }),
    db.aiLog.aggregate({ where: { fundedBy: "platform_credit", createdAt: { gte: since } }, _sum: { tokens: true }, _count: true }),
  ]);
  const statuses = await Promise.all(settings.map(async (s) => ({ shop: s.shop, ...(await planStatus(s.shop)) })));
  return {
    revenue30: purchases.reduce((a, p) => a + p.amount, 0),
    purchases30: purchases.length,
    expired: statuses.filter((s) => !s.active).length,
    mix: PLANS.map((p) => [p, statuses.filter((s) => s.plan === p && s.active).length] as [string, number]),
    aiQueries: ai._count,
    aiTokens: ai._sum.tokens ?? 0,
    recent: recent.map((p) => ({ id: p.id, shop: p.shop, plan: p.plan, amount: p.amount, test: p.test, at: p.createdAt.toISOString() })),
    rows: statuses.map((s) => ({ shop: s.shop, plan: s.plan, active: s.active, endsAt: s.endsAt?.toISOString() ?? null, used: s.used, limit: s.limit })),
  };
};

export default function OpsBilling() {
  const d = useLoaderData<typeof loader>();
  return (
    <>
      <PageHead title="Billing and revenue" lede="One-time plan purchases recorded from Shopify. Test charges are excluded from revenue." />
      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Revenue · 30 days</div><div className="kpi-v">${d.revenue30.toLocaleString()}</div><div className="kpi-d">{d.purchases30} purchases</div></div>
        <div className="kpi"><div className="kpi-l">Plans ended</div><div className="kpi-v">{d.expired}</div><div className="kpi-d">shops that need to renew</div></div>
        <div className="kpi"><div className="kpi-l">Active plans</div><div className="kpi-v">{d.mix.map(([, n]) => n).join(" / ")}</div><div className="kpi-d">{d.mix.map(([p]) => p).join(" / ")}</div></div>
        <div className="kpi"><div className="kpi-l">AI free usage · 30d</div><div className="kpi-v">{d.aiQueries}</div><div className="kpi-d">{d.aiTokens.toLocaleString()} tokens</div></div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Shops</div></div>
          <table className="tbl"><thead><tr><th>Shop</th><th>Plan</th><th>Ends</th><th className="r">Messages</th></tr></thead>
            <tbody>{d.rows.map((r) => <tr key={r.shop}><td className="mono small">{r.shop}</td><td>{r.plan}{!r.active && <div className="small" style={{ color: "var(--no)" }}>ended</div>}</td><td className="small">{r.endsAt ? new Date(r.endsAt).toLocaleDateString() : "—"}</td><td className="r num">{r.limit === null ? r.used : `${r.used} / ${r.limit}`}</td></tr>)}</tbody></table>
          {!d.rows.length && <div className="empty">No shops yet.</div>}
        </div>
        <div className="card">
          <div className="card-h" style={{ paddingBottom: 6 }}><div className="t">Recent purchases</div></div>
          <table className="tbl"><tbody>{d.recent.map((p) => <tr key={p.id}><td className="small faint">{new Date(p.at).toLocaleDateString()}</td><td className="mono small">{p.shop}</td><td>{p.plan}</td><td className="r">${p.amount}{p.test && <span className="small faint"> test</span>}</td></tr>)}</tbody></table>
          {!d.recent.length && <div className="empty">No purchases yet.</div>}
        </div>
      </div>
    </>
  );
}
