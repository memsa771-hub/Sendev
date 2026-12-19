import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import { lockedPlan } from "../lib/billing/plans.server";
import { byMessageType, campaignPerformance, cartRecovery, codOutcomes, dailyMessages, healthScores, messageFunnel, optIns, whatsappFunnel } from "../lib/reports/analytics.server";
import { getShopCurrency, getShopTimezone } from "../lib/shopify/shop.server";
import { storeReports } from "../lib/shopify/storeReports.server";
import { Empty as AdminEmpty, openAdmin, useT } from "../components/admin";
import { Badge, Bars, Card, Empty, Kpi, Kpis, Mfs, MoreLink, PageHead, Section, StatList } from "../components/mfs";
import { CATEGORICAL, Donut, Funnel, RadarChart, RateBar, STATUS, TrendChart } from "../components/charts";
import { dayLabel } from "../components/ui";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const tab = new URL(request.url).searchParams.get("tab") ?? "whatsapp";
  const days = [7, 30, 60].includes(Number(new URL(request.url).searchParams.get("days"))) ? Number(new URL(request.url).searchParams.get("days")) : 30;
  const lock = await lockedPlan(shop, "analytics");
  if (lock) return { locked: true as const, plan: lock };
  const timeZone = await getShopTimezone(shop, admin);
  const [funnel, previous, cod, prevCod, cart, prevCart, opt, prevOpt, campaigns, types, prevTypes, daily, steps] = await Promise.all([
    whatsappFunnel(shop, days), whatsappFunnel(shop, days, days), codOutcomes(shop, days), codOutcomes(shop, days, days),
    cartRecovery(shop, days), cartRecovery(shop, days, days), optIns(shop, days), optIns(shop, days, days), campaignPerformance(shop, days),
    byMessageType(shop, days), byMessageType(shop, days, days), dailyMessages(shop, days, timeZone), messageFunnel(shop, days),
  ]);
  const health = healthScores({ funnel, cod, cart, opt });
  const prevHealth = healthScores({ funnel: previous, cod: prevCod, cart: prevCart, opt: prevOpt });
  const store = ["sales", "customers", "products"].includes(tab) ? await storeReports(admin, shop, days) : null;
  const revenueText = `${cart.currency || (await getShopCurrency(shop, admin))} ${cart.revenueRecovered.toLocaleString()}`;
  return { locked: false as const, tab, days, funnel, previous, cod, cart, opt, campaigns, types, prevTypes, store, revenueText, daily, steps, health, prevHealth };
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

const dayText = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? dayLabel(`${d}T00:00:00Z`) : d);
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(Math.round(n)));

/** "+12%" / "-4%" chip comparing with the previous period (higher is better unless `lowerIsBetter`). */
function Delta({ now, before, lowerIsBetter = false, points = false }: { now: number; before: number; lowerIsBetter?: boolean; points?: boolean }) {
  if (!points && !before && !now) return <span className="delta flat">no change</span>;
  if (!points && !before) return <span className="delta flat">new</span>;
  const diff = points ? Math.round((now - before) * 10) / 10 : Math.round(((now - before) / before) * 100);
  if (!diff) return <span className="delta flat">no change</span>;
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  return <span className={`delta ${good ? "up" : "down"}`}>{diff > 0 ? "▲" : "▼"} {Math.abs(diff)}{points ? " pts" : "%"}</span>;
}

const PRODUCT_AXES: [keyof Store["products"]["radar"][number]["scores"], string][] = [
  ["sales", "Sales volume"], ["response", "COD replies"], ["cod", "Paid on delivery (COD)"], ["returns", "Kept (no return)"],
];

function StoreReport({ tab, store }: { tab: string; store: Store }) {
  const money = (n: number) => `${store.currency} ${Math.round(n).toLocaleString()}`;
  const notes = [
    store.hidden.test ? `${store.hidden.test} test order${store.hidden.test > 1 ? "s" : ""} left out` : "",
    store.hidden.cancelled ? `${store.hidden.cancelled} cancelled left out` : "",
  ].filter(Boolean).join(" · ");
  const source = (
    <div className="strip">
      <Badge tone="info">From Shopify orders</Badge>
      <span>{store.measure}</span><span className="sep">·</span><span>Days in {store.timezone}</span>
      {notes && <><span className="sep">·</span><span>{notes}</span></>}
      {store.truncated && <><span className="sep">·</span><span className="bad">Newest 5,000 orders only</span></>}
      <span className="end"><MoreLink to="/app/settings/data">Report filters</MoreLink></span>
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
        <div className="an-grid even">
          <Card title="Sales by week" sub={`${store.currency} · week starting`}>
            <TrendChart width={440} label="Sales by week" labels={store.sales.weeks.map((w) => dayText(w.label))} format={short}
              series={[{ name: "Sales", values: store.sales.weeks.map((w) => w.revenue), area: true }]} />
          </Card>
          <Card title="Orders by week" sub="Week starting">
            <TrendChart width={440} label="Orders by week" labels={store.sales.weeks.map((w) => dayText(w.label))}
              series={[{ name: "Orders", values: store.sales.weeks.map((w) => w.orders), area: true }]} />
          </Card>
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
        <div className="an-grid even">
          <Card title="New and returning" sub="Customers who ordered in this period">
            <div className="viz" style={{ paddingTop: 8 }}>
              <Donut label="New and returning customers" center={all ? `${Math.round((store.customers.returning / all) * 100)}%` : "—"} centerLabel="returning"
                parts={[{ name: "New", value: store.customers.fresh, color: CATEGORICAL[0] }, { name: "Returning", value: store.customers.returning, color: CATEGORICAL[1] }]} />
            </div>
          </Card>
          <Card title="Top spenders"><Rows head={["Customer", "Orders", "Spent"]} numeric={[1, 2]} rows={store.customers.top.map((c) => [c.name, c.orders, money(c.spent)])} /></Card>
        </div>
      </>
    );
  }
  return (
    <>
      {source}
      {store.products.radar.length > 0 && (
        <Card title="Top products compared" sub="Your three best sellers in this period, each scored 0–100">
          <div className="an-grid even" style={{ alignItems: "center" }}>
            <RadarChart label="Top products compared" axes={PRODUCT_AXES.map(([, l]) => l)}
              series={store.products.radar.map((p, j) => ({ name: p.title, color: CATEGORICAL[j], values: PRODUCT_AXES.map(([k]) => p.scores[k]) }))} />
            <div className="tbl-wrap" style={{ paddingInlineEnd: 20 }}>
              <table className="tbl">
                <thead><tr><th>Score</th>{store.products.radar.map((p, j) => <th key={p.title} className="r" title={p.title}><span style={{ color: CATEGORICAL[j] }}>●</span> {j + 1}</th>)}</tr></thead>
                <tbody>{PRODUCT_AXES.map(([k, label]) => <tr key={k}><td>{label}</td>{store.products.radar.map((p) => <td key={p.title} className="r num">{p.scores[k]}</td>)}</tr>)}</tbody>
              </table>
            </div>
          </div>
          <ul className="an-notes">
            <li><b>Sales volume</b>: units sold compared with your best seller (the best seller is 100).</li>
            <li><b>COD replies</b>: share of this product&apos;s COD orders where the customer answered the WhatsApp check (confirmed, cancelled or asked for an agent).</li>
            <li><b>Paid on delivery (COD)</b>: share of this product&apos;s orders paid cash on delivery. Higher means more COD risk, not better or worse.</li>
            <li><b>Kept (no return)</b>: share of this product&apos;s orders that weren&apos;t returned.</li>
          </ul>
        </Card>
      )}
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
        <PageHead icon="chart" title={"Analytics"} sub={"WhatsApp, COD and sales reports for your store."} />
        <Section>
          <AdminEmpty heading={`Advanced Analytics is on the ${d.plan} plan`} action={<s-button slot="primary-action" variant="primary" href="/app/settings/plan">View plans</s-button>}>
            See WhatsApp delivery, COD outcomes, cart recovery and sales reports in one place.
          </AdminEmpty>
        </Section>
      </s-page>
    );
  }

  const go = (tab: string, days: number) => navigate(`?tab=${tab}&days=${days}`, { replace: true });

  return (
    <s-page heading={t("Analytics")}>
      <PageHead icon="chart" title={"Analytics"} sub={"WhatsApp, COD and sales reports for your store."} />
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
              <Kpi hero label="Messages sent" value={d.funnel.sent.toLocaleString()} detail={<><Delta now={d.funnel.sent} before={d.previous.sent} /> vs previous {d.days} days</>} />
              <Kpi label="Delivered" value={`${d.funnel.deliveryRate}%`} detail={d.previous.sent && d.funnel.sent ? <><Delta now={d.funnel.deliveryRate} before={d.previous.deliveryRate} points /> was {d.previous.deliveryRate}%</> : "of messages sent"} />
              <Kpi label="Read" value={`${d.funnel.readRate}%`} detail={d.previous.sent && d.funnel.sent ? <><Delta now={d.funnel.readRate} before={d.previous.readRate} points /> was {d.previous.readRate}%</> : "of messages sent"} />
              <Kpi label="Failed" value={d.funnel.failed.toLocaleString()} detail={<><Delta now={d.funnel.failed} before={d.previous.failed} lowerIsBetter /> {d.funnel.failed ? `${d.funnel.failedRate}% of messages` : ""}</>} />
            </Kpis>

            <div className="an-grid">
              <Card title="Messages over time" sub={`Per day, last ${d.days} days`}>
                <TrendChart label="Messages per day" labels={d.daily.map((x) => dayText(x.day))}
                  series={[
                    { name: "Reached WhatsApp", values: d.daily.map((x) => x.sent), color: CATEGORICAL[0], area: true },
                    { name: "Read", values: d.daily.map((x) => x.read), color: CATEGORICAL[1] },
                  ]} />
              </Card>
              <Card title="Delivery funnel" sub="Share that made it to each step">
                <Funnel steps={[
                  { name: "Reached WhatsApp", value: d.steps.sent },
                  { name: "Delivered", value: d.steps.delivered },
                  { name: "Read", value: d.steps.read },
                  { name: "Customer replied", value: d.steps.replied },
                ]} />
              </Card>
            </div>

            <div className="an-grid even">
              <Card title="WhatsApp health" sub="Six scores from 0 to 100, higher is better">
                <RadarChart label="WhatsApp health compared with the previous period" axes={d.health.map((h) => h.label)}
                  series={[{ name: `Last ${d.days} days`, values: d.health.map((h) => h.value) }, { name: "Previous period", values: d.prevHealth.map((h) => h.value), previous: true }]} />
                <ul className="an-notes">
                  <li><b>Delivered</b> and <b>Read</b>: share of messages WhatsApp accepted that reached the phone, and that were opened.</li>
                  <li><b>COD replies</b>: share of COD orders where the customer answered. <b>COD confirmed</b>: confirmed out of COD orders with a result (confirmed, cancelled, talk to agent, or no reply in time). Orders still waiting are left out.</li>
                  <li><b>Carts recovered</b>: abandoned carts bought after a reminder. <b>Offer sign-ups</b>: orders whose customer signed up for WhatsApp offers.</li>
                </ul>
              </Card>
              <Card title="COD outcomes" sub={`${d.cod.total.toLocaleString()} COD orders · ${d.cod.waiting} still waiting · avg reply ${d.cod.avgResponseMinutes} min`}>
                <div className="viz" style={{ paddingTop: 8 }}>
                  <Donut label="COD outcomes" centerLabel="confirmed"
                    center={(() => { const answered = d.cod.confirmed + d.cod.changeRequested + d.cod.noReplyRtoRisk + d.cod.cancelled; return answered ? `${Math.round((d.cod.confirmed / answered) * 100)}%` : "—"; })()}
                    parts={[
                      { name: "Confirmed", value: d.cod.confirmed, color: STATUS.good },
                      { name: "Talk to agent", value: d.cod.changeRequested, color: STATUS.info },
                      { name: "No reply", value: d.cod.noReplyRtoRisk, color: STATUS.warning },
                      { name: "Cancelled", value: d.cod.cancelled, color: STATUS.critical },
                    ]} />
                </div>
              </Card>
            </div>

            <Card title="By message type" sub={`Last ${d.days} days · rates are of messages that reached WhatsApp`}>
              {d.types.some((r, i) => r.sent || r.failed || d.prevTypes[i].sent) ? (
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Message type</th><th className="r">Sent</th><th className="r">vs previous</th><th className="r">Delivered</th><th className="r">Read</th><th className="r">Replied</th><th className="r">Failed</th></tr></thead>
                    <tbody>
                      {d.types.filter((r, i) => r.sent || r.failed || d.prevTypes[i].sent).map((r) => {
                        const before = d.prevTypes.find((p) => p.key === r.key)?.sent ?? 0;
                        return (
                          <tr key={r.key}>
                            <td>{r.label}</td>
                            <td className="r num">{r.sent.toLocaleString()}</td>
                            <td className="r">{before || r.sent ? <Delta now={r.sent} before={before} /> : "—"}</td>
                            <td className="r"><RateBar value={r.deliveryRate} /></td>
                            <td className="r"><RateBar value={r.readRate} /></td>
                            <td className="r">{r.replyRate === null ? <span className="faint">—</span> : <RateBar value={r.replyRate} />}</td>
                            <td className="r num">{r.failed.toLocaleString()}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : <Empty title="No messages in this period" />}
            </Card>

            <div className="an-grid even">
              <Card title="Growth" sub="Cart recovery and offer sign-ups" pad>
                <StatList rows={[
                  ["Revenue recovered", d.revenueText],
                  ["Cart recovery rate", `${d.cart.recoveryRate}% (${d.cart.recovered} of ${d.cart.messaged} carts we messaged)`],
                  ["Carts abandoned", d.cart.abandoned.toLocaleString()],
                  ["Signed up for WhatsApp offers", `${d.opt.optIns.toLocaleString()} · ${d.opt.optInRate}% of orders`],
                  ["Unsubscribed (replied STOP)", d.opt.optOuts.toLocaleString()],
                ]} />
              </Card>
              <Card title="Campaigns" sub="Read rate of each campaign">
                {d.campaigns.length ? (
                  <div className="tbl-wrap">
                    <table className="tbl">
                      <thead><tr><th>Campaign</th><th className="r">Sent</th><th className="r">Read</th></tr></thead>
                      <tbody>{d.campaigns.map((c) => <tr key={c.name}><td>{c.name}</td><td className="r num">{c.sent.toLocaleString()}</td><td className="r"><RateBar value={c.sent ? Math.round((c.read / c.sent) * 100) : 0} /></td></tr>)}</tbody>
                    </table>
                  </div>
                ) : <Empty title="No campaigns in this period" />}
              </Card>
            </div>
          </>
        )}
      </Mfs>
    </s-page>
  );
}
