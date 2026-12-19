// "View as this shop": a read-only look at what the merchant's account shows. Every open is logged.
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import db from "../db.server";
import { audit, requireOps } from "../ops.server";
import { planOf } from "../lib/billing/plans.server";
import { cartRecovery, codOutcomes, whatsappFunnel } from "../lib/reports/analytics.server";
import { PageHead } from "../components/ui";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { actor } = await requireOps(request);
  const shop = params.shop!;
  const s = await db.shopSettings.findUnique({ where: { shop } });
  if (!s) throw new Response("Unknown shop", { status: 404 });
  await audit(actor, "view_as", shop, "Opened read-only view");
  const [plan, funnel, cod, cart, campaigns, chats] = await Promise.all([
    planOf(shop),
    whatsappFunnel(shop, 30),
    codOutcomes(shop, 30),
    cartRecovery(shop, 30),
    db.campaign.findMany({ where: { shop }, orderBy: { createdAt: "desc" }, take: 10, select: { id: true, name: true, status: true, recipients: true } }),
    db.chatMessage.count({ where: { shop } }),
  ]);
  const settings: [string, string][] = [
    ["Order confirmation", s.confirmEnabled ? "On" : "Off"],
    ["COD buttons", s.codVerify ? "On" : "Off"],
    ["Cancel on No", s.cancelOnNo ? "On" : "Off"],
    ["Auto-cancel", s.cancelAfterHours ? `${s.cancelAfterHours} hours` : "Off"],
    ["Reminders", `${s.retries}, every ${s.retryWaitHours} hours`],
    ["Cart steps", [s.cartStep1, s.cartStep2, s.cartStep3].map((x) => (x ? "On" : "Off")).join(" / ")],
    ["Message style", s.messageStyle],
    ["Delivery priority", s.deliveryPriority],
  ];
  return { shop, plan, funnel, cod, cart, campaigns, chats, settings };
};

export default function ViewAs() {
  const d = useLoaderData<typeof loader>();
  return (
    <>
      <PageHead eyebrow={<Link className="link" to={`/ops/shops/${encodeURIComponent(d.shop)}`}>← Back to shop</Link>} title={`Viewing ${d.shop}`} lede={`Read-only · ${d.plan} plan · this visit is in the audit log`} />
      <div className="card kpis" style={{ marginBottom: 16 }}>
        <div className="kpi hero"><div className="kpi-l">Messages · 30 days</div><div className="kpi-v">{d.funnel.sent}</div><div className="kpi-d">{d.funnel.deliveryRate}% delivered</div></div>
        <div className="kpi"><div className="kpi-l">COD confirmed</div><div className="kpi-v">{d.cod.confirmRate}%</div><div className="kpi-d">of {d.cod.decided} with a result · {d.cod.waiting} still waiting</div></div>
        <div className="kpi"><div className="kpi-l">Carts recovered</div><div className="kpi-v">{d.cart.recovered}</div><div className="kpi-d">{d.cart.recoveryRate}% recovery</div></div>
        <div className="kpi"><div className="kpi-l">Chat messages</div><div className="kpi-v">{d.chats}</div></div>
      </div>
      <div className="grid g2">
        <div className="card"><table className="tbl"><tbody>{d.settings.map(([k, v]) => <tr key={k}><td className="muted">{k}</td><td>{v}</td></tr>)}</tbody></table></div>
        <div className="card"><table className="tbl"><thead><tr><th>Campaign</th><th>Status</th><th className="r">Recipients</th></tr></thead>
          <tbody>{d.campaigns.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.status}</td><td className="r">{c.recipients}</td></tr>)}</tbody></table>
          {!d.campaigns.length && <div className="empty">No campaigns.</div>}
        </div>
      </div>
    </>
  );
}
