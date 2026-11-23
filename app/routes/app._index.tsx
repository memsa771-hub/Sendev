import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "../whatsapp/config.server";
import { getPhoneInfo, type PhoneInfo } from "../whatsapp/cloudApi.server";
import { formatMoney } from "../whatsapp/logic";
import { listTemplates } from "../whatsapp/metaTemplates";
import { TEMPLATES } from "../whatsapp/templates";
import { getSettings } from "../whatsapp/settings.server";
import { getShopPlan, getShopTimezone } from "../whatsapp/shop.server";
import { hasFeature, planStatus } from "../whatsapp/plans.server";
import { listConversations } from "../whatsapp/conversations.server";
import { openAdmin, useToast, useT } from "../components/admin";
import { Badge, Card, Kpi, Kpis, Mfs, MoreLink, StatList, type BadgeTone } from "../components/mfs";

// Dashboard. Layout follows Shopify's app-home guidance (status → setup → metrics → what needs attention)
// and what COD/WhatsApp apps show first: outcomes and money, a trend, what to act on, and which
// automations are live. Order and message tables live in Settings → WhatsApp → Logs.

const CONFIRM_TYPES = ["order_confirmation", "cod_order_verification"];
const REACHED = ["sent", "delivered", "read"];
const RANGES = [7, 30, 90];
// Setup steps stored in ShopSettings.setupDone
const STEP_COD = 2;
const STEP_TEST = 3;
const STEP_CHECKOUT = 4;
const DAY = 86_400_000;

const dayIn = (tz: string, d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const asked = Number(new URL(request.url).searchParams.get("days"));
  const days = RANGES.includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * DAY);
  const before = new Date(Date.now() - 2 * days * DAY);
  const [settings, conn, plan, planInfo, ownNumber, timeZone] = await Promise.all([
    getSettings(shop), getConnection(shop), getShopPlan(shop, admin), planStatus(shop), db.wabaConnection.count({ where: { shop } }), getShopTimezone(shop, admin),
  ]);

  const [phone, meta, confirmations, previous, recovered, sentByType, failed, waitingCod, conversations, features] = await Promise.all([
    conn ? getPhoneInfo(conn) : null,
    conn ? listTemplates({ ...conn, version: GRAPH_VERSION }).catch(() => null) : null,
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: since } }, select: { type: true, status: true, reply: true, createdAt: true } }),
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: before, lt: since } }, select: { type: true, reply: true } }),
    db.checkout.findMany({ where: { shop, status: "recovered", abandonedAt: { gte: since } }, select: { total: true, currency: true } }),
    db.message.groupBy({ by: ["type", "status"], where: { shop, createdAt: { gte: since } }, _count: true }),
    db.message.count({ where: { shop, status: "failed", createdAt: { gte: since } } }),
    db.message.count({ where: { shop, type: "cod_order_verification", reply: null, status: { in: REACHED } } }),
    listConversations(shop, 100),
    Promise.all([hasFeature(shop, "cart"), hasFeature(shop, "selfservice"), hasFeature(shop, "campaigns")]),
  ]);
  const [hasCart, hasReviews, hasCampaigns] = features;

  // --- Headline numbers ---
  const cod = confirmations.filter((m) => m.type === "cod_order_verification");
  const confirmedOf = (list: { type: string; reply: string | null }[]) => list.filter((m) => m.type === "order_confirmation" || m.reply === "confirm").length;
  const nowConfirmed = confirmedOf(confirmations);
  const prevConfirmed = confirmedOf(previous);
  const count = (r: string) => cod.filter((m) => m.reply === r).length;
  const decided = cod.filter((m) => m.reply && m.reply !== "store_cancelled").length;
  const stopped = count("cancel") + count("no_reply");
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

  // --- COD replies over time: per day (7/30 days) or per week (90 days), in store time ---
  const step = days > 30 ? 7 : 1;
  const buckets = Array.from({ length: Math.ceil(days / step) }, (_, i) => {
    const start = new Date(Date.now() - (days - i * step) * DAY);
    return { label: new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(start), from: dayIn(timeZone, start), confirm: 0, change: 0, cancel: 0, none: 0, waiting: 0 };
  });
  for (const m of cod) {
    const d = dayIn(timeZone, m.createdAt);
    const b = [...buckets].reverse().find((x) => x.from <= d);
    if (!b) continue;
    if (m.reply === "confirm") b.confirm++;
    else if (m.reply === "change") b.change++;
    else if (m.reply === "cancel") b.cancel++;
    else if (m.reply === "no_reply") b.none++;
    else if (REACHED.includes(m.status)) b.waiting++;
  }

  // --- Automations and their results ---
  const sent = (pred: (type: string) => boolean) => sentByType.filter((r) => pred(r.type) && REACHED.includes(r.status)).reduce((a, r) => a + r._count, 0);
  const read = (pred: (type: string) => boolean) => sentByType.filter((r) => pred(r.type) && r.status === "read").reduce((a, r) => a + r._count, 0);
  const isConfirm = (t: string) => t === "order_confirmation";
  const isCod = (t: string) => t === "cod_order_verification";
  const campaigns = new Set(sentByType.filter((r) => r.type.startsWith("campaign:")).map((r) => r.type));
  const automations = [
    { name: "Order confirmation", on: settings.confirmEnabled, href: "/app/cod", result: `${sent(isConfirm).toLocaleString()} sent · ${pct(read(isConfirm), sent(isConfirm))}% read` },
    { name: "COD verification", on: settings.confirmEnabled && settings.codVerify, href: "/app/cod", result: `${sent(isCod).toLocaleString()} sent · ${pct(decided, cod.length)}% answered` },
    { name: "Shipping updates", on: settings.confirmEnabled, href: "/app/automations", result: `${sent((t) => t === "order_shipped").toLocaleString()} shipped messages` },
    { name: "Cart recovery", on: hasCart && (settings.cartStep1 || settings.cartStep2 || settings.cartStep3), locked: !hasCart && "Basic plan", href: "/app/cod/cart", result: `${sent((t) => t.startsWith("cart_")).toLocaleString()} reminders · ${recovered.length} recovered` },
    { name: "Review requests", on: hasReviews && settings.reviewEnabled, locked: !hasReviews && "Standard plan", href: "/app/settings/reviews", result: `${sent((t) => t === "review_request").toLocaleString()} sent` },
    { name: "Campaigns", on: hasCampaigns, locked: !hasCampaigns && "Standard plan", href: "/app/campaigns", result: `${campaigns.size} campaign${campaigns.size === 1 ? "" : "s"} · ${sent((t) => t.startsWith("campaign:")).toLocaleString()} messages` },
  ];

  // --- What needs the merchant ---
  const appTemplates = [...new Set(Object.values(TEMPLATES).filter((t) => t.category !== "AUTHENTICATION").map((t) => t.name))];
  const templateState = (name: string) => meta?.find((t) => t.name === name)?.status ?? "MISSING";
  const rejected = meta ? appTemplates.filter((n) => ["REJECTED", "PAUSED", "DISABLED"].includes(templateState(n))) : [];
  const notApproved = meta ? appTemplates.filter((n) => templateState(n) !== "APPROVED") : [];
  const inboxWaiting = conversations.filter((c) => c.waiting).length;
  const attention = [
    { n: waitingCod, tone: "hold", text: `COD order${waitingCod === 1 ? "" : "s"} waiting for the customer's reply`, href: "/app/settings/logs?view=messages&type=cod", cta: "View" },
    { n: inboxWaiting, tone: "hold", text: `customer${inboxWaiting === 1 ? "" : "s"} waiting for a reply in the Inbox`, href: "/app/inbox", cta: "Open Inbox" },
    { n: count("change"), tone: "info", text: `change request${count("change") === 1 ? "" : "s"} from COD customers`, href: "/app/inbox", cta: "Handle" },
    { n: failed, tone: "no", text: `message${failed === 1 ? "" : "s"} failed to send`, href: "/app/settings/logs?view=messages&status=failed", cta: "See why" },
    { n: notApproved.length, tone: rejected.length ? "no" : "hold", text: `message template${notApproved.length === 1 ? "" : "s"} not approved by Meta yet${rejected.length ? ` (${rejected.length} rejected)` : ""}`, href: "/app/settings/templates", cta: "Review" },
  ].filter((a) => a.n > 0);

  // --- One banner, only for something serious (Shopify: one banner at a time) ---
  const usedPct = planInfo.limit ? (planInfo.used / planInfo.limit) * 100 : 0;
  const banner =
    phone?.quality_rating === "RED" ? { tone: "critical", heading: "Your WhatsApp quality rating is low", body: "Meta may limit your messages. Campaigns are paused until it recovers. Check what customers are blocking or reporting.", href: "/app/settings/whatsapp", cta: "View connection" }
    : rejected.length ? { tone: "critical", heading: `Meta rejected ${rejected.length} message template${rejected.length === 1 ? "" : "s"}`, body: "Those messages can't be sent until a new version is approved.", href: "/app/settings/templates", cta: "Review templates" }
    : usedPct >= 80 && usedPct < 100 ? { tone: "warning", heading: `You've used ${Math.round(usedPct)}% of your ${planInfo.plan} plan's messages`, body: "When they run out, new messages stop until you choose a plan.", href: "/app/settings/plan", cta: "View plans" }
    : phone?.quality_rating === "YELLOW" ? { tone: "warning", heading: "Your WhatsApp quality rating is medium", body: "Fewer customers blocking or reporting your messages keeps it up.", href: "/app/settings/whatsapp", cta: "View connection" }
    : null;

  // --- Setup guide: at most 5 steps, ticked automatically ---
  const done = new Set(JSON.parse(settings.setupDone) as number[]);
  const coreApproved = meta ? ["order_confirmation", "cod_order_verification"].every((n) => templateState(n) === "APPROVED") : false;
  const steps = [
    { key: "templates", title: "Get your message templates approved", desc: "Meta reviews every template before it can be sent. This usually takes a few minutes.", done: coreApproved, href: "/app/settings/templates", cta: "Review templates" },
    { key: "cod", title: "Choose how orders are confirmed", desc: "Turn on confirmations and pick what happens when a COD customer says no.", done: done.has(STEP_COD) || confirmations.length > 0, href: "/app/cod", cta: "Set up" },
    { key: "test", title: "Send yourself a test message", desc: "Check that messages arrive on your phone.", done: done.has(STEP_TEST), href: "/app/settings/whatsapp#test", cta: "Send test" },
    ...(plan.plus || plan.dev
      ? [{ key: "checkout", title: "Ask for WhatsApp opt-in at checkout", desc: "Add the opt-in checkbox in the checkout editor, so you can send cart reminders and campaigns.", done: done.has(STEP_CHECKOUT), href: "admin:/settings/checkout/editor", cta: "Open checkout editor" }]
      : []),
    ...(planInfo.devStore || planInfo.override
      ? []
      : [{ key: "plan", title: "Choose a plan", desc: `You're on ${planInfo.plan}${planInfo.endsAt ? ` until ${planInfo.endsAt.toLocaleDateString()}` : ""}. Pick a plan for more messages and features.`, done: planInfo.plan !== "Free", href: "/app/settings/plan", cta: "View plans" }]),
  ];

  return {
    days,
    connected: !!conn,
    ownNumber: ownNumber > 0,
    phone,
    banner,
    steps,
    showSetup: !settings.setupDismissed,
    usage: { plan: planInfo.plan, used: planInfo.used, limit: planInfo.limit, endsAt: planInfo.endsAt?.toISOString() ?? null },
    kpis: {
      confirmed: nowConfirmed,
      change: prevConfirmed >= 10 ? Math.round(((nowConfirmed - prevConfirmed) / prevConfirmed) * 1000) / 10 : null,
      confirmRate: pct(count("confirm"), decided),
      breakdown: { confirm: count("confirm"), change: count("change"), cancel: count("cancel"), none: count("no_reply") },
      stopped,
      stoppedPct: pct(stopped, decided),
      recovered: formatMoney(String(recovered.reduce((a, c) => a + c.total, 0)), recovered[0]?.currency ?? ""),
      recoveredCarts: recovered.length,
    },
    chart: buckets.map(({ label, confirm, change, cancel, none, waiting }) => ({ label, confirm, change, cancel, none, waiting })),
    attention,
    automations,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  const settings = await getSettings(session.shop);
  if (intent === "dismiss") {
    await db.shopSettings.update({ where: { shop: session.shop }, data: { setupDismissed: true } });
    return { ok: true, message: "Setup guide hidden" };
  }
  if (intent === "checkout-done") {
    const done = new Set(JSON.parse(settings.setupDone) as number[]).add(STEP_CHECKOUT);
    await db.shopSettings.update({ where: { shop: session.shop }, data: { setupDone: JSON.stringify([...done]) } });
    return { ok: true, message: "Marked as done" };
  }
  return { ok: false, message: "Unknown action" };
};

const LIMITS: Record<string, string> = {
  TIER_250: "250 customers a day", TIER_1K: "1,000 customers a day", TIER_10K: "10,000 customers a day",
  TIER_100K: "100,000 customers a day", TIER_UNLIMITED: "No daily limit",
};
const QUALITY: Record<string, [BadgeTone, string]> = { GREEN: ["yes", "High"], YELLOW: ["hold", "Medium"], RED: ["no", "Low · campaigns paused"] };

const CONNECT_STEPS: [string, string][] = [
  ["A Meta business account", "Create one or pick your existing one in Meta's sign-up window. Your Facebook login is enough to start."],
  ["A phone number for WhatsApp", "It must not be active on the WhatsApp or WhatsApp Business phone app; remove it there first. Meta sends a code to it by SMS or call."],
  ["Your store's display name", "The name customers see on your messages. Meta reviews it, usually within a day."],
  ["A payment method in Meta", "Meta bills WhatsApp conversation fees to you directly, separately from this app's plan."],
  ["Connect, then approve your messages", "Press Connect with Meta, then submit the message templates in Settings → Templates. Messages go out once Meta approves them."],
];

function ConnectCard() {
  return (
    <Card title="Connect your WhatsApp" sub="Takes about 10 minutes. Through Meta's official WhatsApp Cloud API, so your number is never at risk of a ban."
      action={<s-button variant="primary" href="/app/settings/whatsapp">Connect WhatsApp</s-button>}>
      {CONNECT_STEPS.map(([title, desc], i) => (
        <div className="stp" key={title}>
          <span className="dot num">{i + 1}</span>
          <div>
            <div style={{ fontWeight: 500 }}>{title}</div>
            <div className="small faint">{desc}</div>
          </div>
          <span />
        </div>
      ))}
    </Card>
  );
}

function ConnectionCard({ ownNumber, phone }: { ownNumber: boolean; phone: PhoneInfo | null }) {
  const quality = phone?.quality_rating ? QUALITY[phone.quality_rating] : undefined;
  return (
    <Card title="WhatsApp connection" sub="Official WhatsApp Cloud API" action={<MoreLink to="/app/settings/whatsapp">Manage</MoreLink>} pad>
      {phone ? (
        <StatList rows={[
          ["Status", phone.status && phone.status !== "CONNECTED" ? <Badge tone="hold">{phone.status.toLowerCase()}</Badge> : <Badge tone="yes">Connected</Badge>],
          ["Number", <span key="n" className="mono">{phone.display_phone_number ?? "—"}</span>],
          ["Display name", phone.verified_name ?? "—"],
          ["Quality rating", quality ? <Badge tone={quality[0]}>{quality[1]}</Badge> : "Not rated yet"],
          ["Daily limit", phone.messaging_limit_tier ? LIMITS[phone.messaging_limit_tier] ?? phone.messaging_limit_tier : "—"],
          ["Account", ownNumber ? "Your own WhatsApp number" : "The app's shared number"],
        ]} />
      ) : (
        <p className="muted">Connected, but Meta didn&apos;t answer just now, so the number&apos;s details can&apos;t be shown.</p>
      )}
    </Card>
  );
}

type Data = ReturnType<typeof useLoaderData<typeof loader>>;

/** COD replies per day (or week) as stacked columns: confirmed, change, cancelled, no reply, waiting. */
function RepliesChart({ chart }: { chart: Data["chart"] }) {
  const max = Math.max(1, ...chart.map((c) => c.confirm + c.change + c.cancel + c.none + c.waiting));
  const every = Math.ceil(chart.length / 7);
  const parts: [keyof Data["chart"][number], string][] = [["confirm", "c-yes"], ["change", "c-info"], ["cancel", "c-no"], ["none", "c-hold"], ["waiting", "c-wait"]];
  return (
    <>
      <div className="stackbars" role="img" aria-label="COD replies over time">
        {chart.map((c, i) => {
          const total = c.confirm + c.change + c.cancel + c.none + c.waiting;
          return (
            <div key={i} className="sb" title={`${c.label}: ${c.confirm} confirmed, ${c.change} change, ${c.cancel} cancelled, ${c.none} no reply, ${c.waiting} waiting`}>
              <div className="sb-col" style={{ height: `${(total / max) * 100}%` }}>
                {parts.map(([k, cls]) => (c[k] as number) > 0 && <span key={k} className={cls} style={{ flexGrow: c[k] as number }} />)}
              </div>
              <div className="sb-l">{i % every === 0 ? c.label : ""}</div>
            </div>
          );
        })}
      </div>
      <div className="legend">
        <span><i className="c-yes" />Confirmed</span><span><i className="c-info" />Change</span><span><i className="c-no" />Cancelled</span>
        <span><i className="c-hold" />No reply</span><span><i className="c-wait" />Waiting</span>
      </div>
    </>
  );
}

export default function Dashboard() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const toast = useToast();
  const doneCount = d.steps.filter((s) => s.done).length;
  const usedPct = d.usage.limit ? (d.usage.used / d.usage.limit) * 100 : null;
  const range = `${d.days} days`;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.message) toast(fetcher.data.message);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const planCard = (
    <Card title="Plan and messages" sub={d.usage.endsAt ? `${d.usage.plan} plan · until ${new Date(d.usage.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : `${d.usage.plan} plan`}
      action={<MoreLink to="/app/settings/plan">{d.usage.plan === "Business" ? "View plan" : "Upgrade"}</MoreLink>} pad>
      <div className="kpi-v" style={{ marginTop: 0 }}>
        {d.usage.used.toLocaleString()}
        <span className="faint" style={{ fontSize: 14, fontWeight: 500 }}>{d.usage.limit ? ` / ${d.usage.limit.toLocaleString()}` : " sent"}</span>
      </div>
      {usedPct != null && <div className={`meter${usedPct >= 100 ? " full" : usedPct >= 80 ? " warn" : ""}`}><span style={{ width: `${Math.min(100, Math.max(2, usedPct))}%` }} /></div>}
      <div className="kpi-d">{d.usage.limit ? "messages used this plan period" : "Unlimited messages"}</div>
    </Card>
  );

  return (
    <s-page heading={t("Dashboard")}>
      <s-button slot="primary-action" variant="primary" href="/app/campaigns/new">New campaign</s-button>
      <s-button slot="secondary-actions" href="/app/settings/logs">Message logs</s-button>

      {d.banner && (
        <s-banner tone={d.banner.tone as "critical"} heading={d.banner.heading}>
          {d.banner.body}
          <s-button slot="secondary-actions" href={d.banner.href}>{d.banner.cta}</s-button>
        </s-banner>
      )}

      <Mfs>
        {!d.connected ? (
          <div className="grid g2e">
            <ConnectCard />
            {planCard}
          </div>
        ) : (
          <>
            <div className="between">
              <p className="muted" style={{ margin: 0 }}>Order confirmation, COD verification and cart recovery over WhatsApp.</p>
              <div className="seg" role="tablist" aria-label="Date range">
                {[7, 30, 90].map((n) => <button key={n} type="button" role="tab" aria-selected={d.days === n} className={d.days === n ? "on" : ""} onClick={() => navigate(`?days=${n}`, { replace: true })}>{`${n} days`}</button>)}
              </div>
            </div>

            {d.showSetup && doneCount < d.steps.length && (
              <Card title="Finish setup" sub={`${doneCount} of ${d.steps.length} steps done`}
                action={<button type="button" className="link" onClick={() => fetcher.submit({ intent: "dismiss" }, { method: "post" })}>Hide</button>}>
                <div style={{ padding: "0 20px 14px" }}>
                  <div className="meter" style={{ marginTop: 0 }}><span style={{ width: `${(doneCount / d.steps.length) * 100}%` }} /></div>
                </div>
                {d.steps.map((s) => (
                  <div className="stp" key={s.key}>
                    <span className={`dot${s.done ? " done" : ""}`}>{s.done ? "✓" : ""}</span>
                    <div>
                      <div className={s.done ? "done-t" : ""} style={{ fontWeight: 500 }}>{s.title}</div>
                      {!s.done && <div className="small faint">{s.desc}</div>}
                    </div>
                    {!s.done ? (
                      <s-stack direction="inline" gap="small">
                        {s.key === "checkout" && <s-button variant="tertiary" onClick={() => fetcher.submit({ intent: "checkout-done" }, { method: "post" })}>Mark as done</s-button>}
                        <s-button href={s.href.startsWith("/app") ? s.href : undefined} onClick={s.href.startsWith("admin:") ? openAdmin(s.href.slice(6)) : undefined}>{s.cta}</s-button>
                      </s-stack>
                    ) : <span />}
                  </div>
                ))}
              </Card>
            )}

            <Kpis>
              <Kpi hero label={`Orders confirmed · ${range}`} value={d.kpis.confirmed.toLocaleString()}
                detail={d.kpis.change == null ? "on WhatsApp" : <><span className={d.kpis.change >= 0 ? "up" : "bad"}>{d.kpis.change >= 0 ? "▲" : "▼"} {Math.abs(d.kpis.change)}%</span> vs previous {range}</>} />
              <Kpi label="COD confirmation rate" value={`${d.kpis.confirmRate}%`}
                detail={`${d.kpis.breakdown.confirm} confirmed · ${d.kpis.breakdown.change} changed · ${d.kpis.breakdown.cancel} cancelled · ${d.kpis.breakdown.none} no reply`} />
              <Kpi label="Unwanted orders stopped" value={d.kpis.stopped.toLocaleString()} detail={`${d.kpis.stoppedPct}% of COD orders cancelled before shipping`} />
              <Kpi label="Cart revenue recovered" value={d.kpis.recovered} detail={`${d.kpis.recoveredCarts} cart${d.kpis.recoveredCarts === 1 ? "" : "s"} recovered`} />
            </Kpis>

            <div className="grid g2e">
              <Card title="COD replies" sub={d.days > 30 ? "Per week" : "Per day"} pad>
                <RepliesChart chart={d.chart} />
              </Card>
              <Card title="Needs attention" sub={d.attention.length ? `${d.attention.length} thing${d.attention.length === 1 ? "" : "s"} to look at` : "Nothing waiting on you"}>
                {d.attention.length ? d.attention.map((a) => (
                  <div className="att" key={a.text}>
                    <span className={`att-n ${a.tone}`}>{a.n.toLocaleString()}</span>
                    <span className="att-t">{a.text}</span>
                    <MoreLink to={a.href}>{a.cta}</MoreLink>
                  </div>
                )) : <div className="att"><Badge tone="yes">All clear</Badge><span className="att-t faint">No failed messages, waiting customers or template problems.</span><span /></div>}
              </Card>
            </div>

            <Card title="Automations" sub={`What ran in the last ${range}`} action={<MoreLink to="/app/automations">Manage</MoreLink>}>
              {d.automations.map((a) => (
                <div className="auto" key={a.name}>
                  <span className="auto-n">{a.name}</span>
                  {a.locked ? <Badge>{a.locked}</Badge> : a.on ? <Badge tone="yes">Live</Badge> : <Badge>Off</Badge>}
                  <span className="auto-r faint">{a.on ? a.result : a.locked ? "Not on your plan" : "Turned off"}</span>
                  <MoreLink to={a.href}>{a.on ? "Settings" : "Turn on"}</MoreLink>
                </div>
              ))}
            </Card>

            <div className="grid g2e">
              <ConnectionCard ownNumber={d.ownNumber} phone={d.phone} />
              {planCard}
            </div>
          </>
        )}
      </Mfs>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
