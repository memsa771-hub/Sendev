import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import { planOf } from "../whatsapp/plans.server";
import { PLAN_FEATURES } from "../whatsapp/plans";
import { byMessageType, campaignPerformance, cartRecovery, codOutcomes, optIns, topCities, whatsappFunnel } from "../whatsapp/analytics.server";
import { storeReports } from "../whatsapp/storeReports.server";
import { displayMoney } from "../whatsapp/display.server";
import { getSettings } from "../whatsapp/settings.server";
import { Empty as AdminEmpty, openAdmin, useT } from "../components/admin";
import { Badge, Bars, Card, Empty, Kpi, Kpis, Mfs, MoreLink, StatList } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const tab = new URL(request.url).searchParams.get("tab") ?? "whatsapp";
  const days = [7, 30, 60].includes(Number(new URL(request.url).searchParams.get("days"))) ? Number(new URL(request.url).searchParams.get("days")) : 30;
  if (!PLAN_FEATURES[await planOf(shop)].includes("analytics")) return { locked: true as const };
  const [funnel, previous, cod, cart, opt, campaigns, cities, types, prevTypes] = await Promise.all([
    whatsappFunnel(shop, days), whatsappFunnel(shop, days, days), codOutcomes(shop, days), cartRecovery(shop, days), optIns(shop, days), campaignPerformance(shop, days), topCities(shop, days),
    byMessageType(shop, days), byMessageType(shop, days, days),
  ]);
  const store = ["sales", "customers", "products"].includes(tab) ? await storeReports(admin, shop, days) : null;
  const s = await getSettings(shop);
  const revenueText = await displayMoney(cart.revenueRecovered, cart.currency, s.displayCurrency, `${cart.currency} ${cart.revenueRecovered.toLocaleString()}`);
  return { locked: false as const, tab, days, funnel, previous, cod, cart, opt, campaigns, cities, types, prevTypes, store, revenueText };
};

type Store = Awaited<ReturnType<typeof storeReports>>;

function Rows({ head, rows, numeric = [] }: { head: string[]; rows: (string | number)[][]; numeric?: number[] }) {
  if (!rows.length) return <Empty title="No data for this period" />;
  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead><tr>{head.map((h, i) => <th key={h} className={numeric.includes(i) ? "r" : ""}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, i) => <td key={i} className={numeric.includes(i) ? "r num" : ""}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

/** Vertical bars per week, with the value on top. */
function Columns({ items, format }: { items: { label: string; value: number }[]; format: (n: number) => string }) {
  if (!items.some((i) => i.value)) return <Empty title="No orders in this period">Test orders and cancelled orders are left out (Settings → Analytics data).</Empty>;
  const day = (l: string) => (/^\d{4}-\d{2}-\d{2}$/.test(l) ? new Date(`${l}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : l);
  const max = Math.max(1, ...items.map((i) => i.value));
  const w = 560, h = 180, gap = 14, bw = Math.min(64, (w - gap * (items.length - 1)) / items.length);
  const total = bw * items.length + gap * (items.length - 1);
  const x0 = (w - total) / 2;
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${h + 40}`} role="img" aria-label="Weekly chart">
      {[0.25, 0.5, 0.75, 1].map((g) => <line key={g} className="g" x1={0} x2={w} y1={20 + h - h * g} y2={20 + h - h * g} />)}
      {items.map((it, i) => {
        const bh = Math.max(2, (it.value / max) * h);
        const x = x0 + i * (bw + gap);
        return (
          <g key={it.label}>
            <rect x={x} y={20 + h - bh} width={bw} height={bh} rx={4} fill="var(--brand)" />
            <text x={x + bw / 2} y={14 + h - bh} textAnchor="middle" style={{ fill: "var(--ink-2)", fontWeight: 600 }}>{format(it.value)}</text>
            <text x={x + bw / 2} y={h + 36} textAnchor="middle">{day(it.label)}</text>
          </g>
        );
      })}
    </svg>
  );
}

const AXES: [keyof Store["products"]["radar"][number]["scores"], string][] = [
  ["sales", "Sales volume"], ["response", "Response rate"], ["cod", "COD share"], ["onTime", "On-time delivery"], ["returns", "Return score"],
];
const COLORS = ["var(--s1)", "var(--s2)", "var(--s3)"];

/** Five-axis comparison of the top three products, with the same numbers in a table beside it. */
function Radar({ items }: { items: Store["products"]["radar"] }) {
  const c = 130;
  const r = 92;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / AXES.length;
    return [c + Math.cos(a) * r * (v / 100), c + Math.sin(a) * r * (v / 100)];
  };
  return (
    <div className="grid g2e" style={{ alignItems: "center", padding: "0 20px 20px" }}>
      <svg className="chart" viewBox="0 0 260 260" style={{ maxWidth: 360, margin: "0 auto" }} role="img" aria-label="Product comparison chart">
        {[25, 50, 75, 100].map((g) => <polygon key={g} points={AXES.map((_, i) => pt(i, g).join(",")).join(" ")} fill="none" className="g" />)}
        {AXES.map(([, label], i) => {
          const [x, y] = pt(i, 120);
          return <text key={label} x={x} y={y} fontSize="9" textAnchor="middle" dominantBaseline="middle">{label}</text>;
        })}
        {items.map((p, j) => (
          <polygon key={p.title} points={AXES.map(([k], i) => pt(i, p.scores[k]).join(",")).join(" ")} fill={COLORS[j]} fillOpacity="0.14" stroke={COLORS[j]} strokeWidth="2" />
        ))}
      </svg>
      <div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Score</th>{items.map((p, j) => <th key={p.title} className="r"><span style={{ color: COLORS[j] }}>●</span> {p.title}</th>)}</tr></thead>
            <tbody>{AXES.map(([k, label]) => <tr key={k}><td>{label}</td>{items.map((p) => <td key={p.title} className="r num">{p.scores[k]}</td>)}</tr>)}</tbody>
          </table>
        </div>
        <p className="small faint" style={{ marginTop: 10 }}>Scores run from 0 to 100, higher is better. Sales is relative to the best seller; return score is 100 minus the share of orders with a return.</p>
      </div>
    </div>
  );
}

function StoreReport({ tab, store }: { tab: string; store: Store }) {
  const money = (n: number) => `${store.currency} ${Math.round(n).toLocaleString()}`;
  const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(Math.round(n)));
  const notes = [
    store.hidden.test ? `${store.hidden.test} test order${store.hidden.test > 1 ? "s" : ""} left out` : "",
    store.hidden.cancelled ? `${store.hidden.cancelled} cancelled left out` : "",
  ].filter(Boolean).join(" · ");
  const source = (
    <div className="strip">
      <Badge tone="info">From Shopify orders</Badge>
      <span>{store.measure}</span><span className="sep">·</span><span>Days in {store.timezone}</span>
      {notes && <><span className="sep">·</span><span>{notes}</span></>}
      {store.truncated && <><span className="sep">·</span><span className="bad">First 5,000 orders only</span></>}
      <span className="end"><MoreLink to="/app/settings/data">Analytics data filters</MoreLink></span>
    </div>
  );
  if (tab === "sales") {
    return (
      <>
        {source}
        <Kpis>
          <Kpi hero label="Total sales" value={money(store.sales.total)} />
          <Kpi label="Orders" value={store.sales.orders.toLocaleString()} />
          <Kpi label="Average order value" value={money(store.sales.aov)} />
          <Kpi label="Discount codes used" value={String(store.sales.discounts.length)} />
        </Kpis>
        <div className="grid g2e">
          <Card title="Orders by week"><div className="pad"><Columns items={store.sales.weeks.map((w) => ({ label: w.label, value: w.orders }))} format={String} /></div></Card>
          <Card title="Sales by week" sub={store.currency}><div className="pad"><Columns items={store.sales.weeks.map((w) => ({ label: w.label, value: w.revenue }))} format={short} /></div></Card>
        </div>
        <Card title="Sales by discount code"><Rows head={["Code", "Orders", "Revenue"]} numeric={[1, 2]} rows={store.sales.discounts.map((x) => [x.code, x.orders, money(x.revenue)])} /></Card>
      </>
    );
  }
  if (tab === "customers") {
    const all = store.customers.fresh + store.customers.returning;
    return (
      <>
        {source}
        <Kpis three>
          <Kpi hero label="Customers who ordered" value={all.toLocaleString()} />
          <Kpi label="New customers" value={store.customers.fresh.toLocaleString()} detail={all ? `${Math.round((store.customers.fresh / all) * 100)}% of customers` : undefined} />
          <Kpi label="Returning customers" value={store.customers.returning.toLocaleString()} detail={all ? `${Math.round((store.customers.returning / all) * 100)}% of customers` : undefined} />
        </Kpis>
        <Card title="Top spenders"><Rows head={["Customer", "Orders", "Spent"]} numeric={[1, 2]} rows={store.customers.top.map((c) => [c.name, c.orders, money(c.spent)])} /></Card>
      </>
    );
  }
  return (
    <>
      {source}
      {store.products.radar.length > 0 && <Card title="Top 3 products compared" sub="Sales, replies, payment, delivery and returns"><Radar items={store.products.radar} /></Card>}
      <div className="grid g2e">
        <Card title="Best sellers" sub="Units sold">
          <div className="pad">{store.products.best.length ? <Bars rows={store.products.best.map((p) => ({ label: p.title, value: p.quantity }))} /> : <Empty title="No sales in this period" />}</div>
        </Card>
        <Card title="Low stock" sub="Items running out"><Rows head={["Item", "In stock"]} numeric={[1]} rows={store.products.low.map((p) => [p.title, p.quantity])} /></Card>
      </div>
    </>
  );
}

const TABS: [string, string][] = [["whatsapp", "WhatsApp & COD"], ["sales", "Sales"], ["customers", "Customers"], ["products", "Products"]];

export default function Analytics() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const navigate = useNavigate();

  if (d.locked) {
    return (
      <s-page heading={t("Analytics")}>
        <s-section>
          <AdminEmpty heading="Advanced Analytics is on the Business plan" action={<s-button slot="primary-action" variant="primary" href="/app/settings/plan">View plans</s-button>}>
            See WhatsApp delivery, COD outcomes, cart recovery, top cities and sales reports in one place.
          </AdminEmpty>
        </s-section>
      </s-page>
    );
  }

  const go = (tab: string, days: number) => navigate(`?tab=${tab}&days=${days}`, { replace: true });

  return (
    <s-page heading={t("Analytics")}>
      <s-button slot="secondary-actions" onClick={openAdmin("/analytics")}>Shopify Analytics</s-button>
      <Mfs>
        <div className="between">
          <div className="seg" role="tablist">
            {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={d.tab === k} className={d.tab === k ? "on" : ""} onClick={() => go(k, d.days)}>{label}</button>)}
          </div>
          <div className="seg">
            {[7, 30, 60].map((n) => <button key={n} type="button" className={d.days === n ? "on" : ""} onClick={() => go(d.tab, n)}>{`${n} days`}</button>)}
          </div>
        </div>

        {d.store ? <StoreReport tab={d.tab} store={d.store} /> : (
          <>
            <div className="strip"><Badge tone="brand">From this app&apos;s message log</Badge><span>Counts WhatsApp messages and customer replies, not Shopify sales.</span></div>

            <Kpis>
              <Kpi hero label="Messages sent" value={d.funnel.sent.toLocaleString()} detail={`${d.previous.sent.toLocaleString()} in the previous ${d.days} days`} />
              <Kpi label="Delivered" value={`${d.funnel.deliveryRate}%`} detail={`was ${d.previous.deliveryRate}%`} />
              <Kpi label="Read" value={`${d.funnel.readRate}%`} detail={`was ${d.previous.readRate}%`} />
              <Kpi label="Failed" value={d.funnel.failed.toLocaleString()} detail={d.funnel.sent ? `${Math.round((d.funnel.failed / d.funnel.sent) * 1000) / 10}% not delivered` : "No messages"} />
            </Kpis>

            <Card title="By message type" sub={`Last ${d.days} days · rates are of messages that reached WhatsApp`}>
              <Rows head={["Message type", "Sent", `vs previous ${d.days} days`, "Delivered", "Read", "Replied", "Failed"]} numeric={[1, 2, 3, 4, 5, 6]}
                rows={d.types.filter((r, i) => r.sent || r.failed || d.prevTypes[i].sent).map((r) => {
                  const before = d.prevTypes.find((p) => p.key === r.key)?.sent ?? 0;
                  return [
                    r.label, r.sent.toLocaleString(), before ? `${r.sent >= before ? "+" : ""}${Math.round(((r.sent - before) / before) * 100)}%` : "—",
                    `${r.deliveryRate}%`, `${r.readRate}%`, r.replyRate === null ? "—" : `${r.replyRate}%`, r.failed.toLocaleString(),
                  ];
                })} />
            </Card>

            <div className="grid g2e">
              <Card title="Cash on delivery" sub={`${d.cod.total.toLocaleString()} COD orders · ${d.cod.waiting} waiting for a reply`} pad>
                <StatList rows={[
                  ["Confirmed by customer", `${d.cod.confirmRate}%`],
                  ["Cancelled or no reply", `${d.cod.rtoRiskRate}%`],
                  ["Flagged as RTO risk", d.cod.noReplyRtoRisk.toLocaleString()],
                  ["Average time to reply", `${d.cod.avgResponseMinutes} min`],
                  ["Verification codes sent", d.cod.otpVerificationsSent.toLocaleString()],
                ]} />
              </Card>
              <Card title="Growth" sub="Cart recovery and opt-ins" pad>
                <StatList rows={[
                  ["Revenue recovered", d.revenueText],
                  ["Cart recovery rate", `${d.cart.recoveryRate}% (${d.cart.recovered} of ${d.cart.messaged})`],
                  ["Carts abandoned", d.cart.abandoned.toLocaleString()],
                  ["WhatsApp opt-ins", `${d.opt.optIns.toLocaleString()} · ${d.opt.optInRate}% of orders`],
                  ["Opt-outs (replied STOP)", d.opt.optOuts.toLocaleString()],
                ]} />
              </Card>
            </div>

            <div className="grid g2">
              <Card title="Campaigns" sub="Sent, delivered and read">
                <Rows head={["Campaign", "Sent", "Delivered", "Read"]} numeric={[1, 2, 3]} rows={d.campaigns.map((c) => [c.name, c.sent, c.delivered, c.read])} />
              </Card>
              <Card title="Top cities" sub="Orders by city" pad>
                {d.cities.length ? <Bars rows={d.cities.map((c) => ({ label: c.city, value: c.orders }))} /> : <Empty title="No data yet" />}
              </Card>
            </div>
          </>
        )}
      </Mfs>
    </s-page>
  );
}
