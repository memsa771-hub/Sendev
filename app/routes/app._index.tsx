import { useEffect } from "react";
import { accountIssue } from "../lib/whatsapp/accountHealth.server";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData, useLocation, useNavigate, useRevalidator } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "../lib/whatsapp/config.server";
import { getPhoneInfo, type PhoneInfo } from "../lib/whatsapp/cloudApi.server";
import { formatMoney } from "../lib/core/logic";
import { listTemplatesCached } from "../lib/whatsapp/metaTemplates";
import { TEMPLATES } from "../lib/whatsapp/templates";
import { getSettings } from "../lib/core/settings.server";
import { getShopPlan, getShopTimezone } from "../lib/shopify/shop.server";
import { loadMessageLog } from "../lib/reports/messageLog.server";
import { planStatus } from "../lib/billing/plans.server";
import { PLANS } from "../lib/billing/plans";
import { openAdmin, useToast, useT } from "../components/admin";
import { Card, Icon, Mfs, MoreLink, type BadgeTone } from "../components/mfs";
import { MessageLog } from "../components/MessageLog";
import { dayLabel } from "../components/ui";

// Dashboard. Layout follows Shopify's app-home guidance (status → setup → metrics) and what COD/WhatsApp
// apps show first: outcomes and money, then the message log (Watix-style filters).

const CONFIRM_TYPES = ["order_confirmation", "cod_order_verification"];
const REACHED = ["sent", "delivered", "read"];
const RANGES = [7, 30, 90];
// Setup steps stored in ShopSettings.setupDone
const STEP_COD = 2;
const STEP_TEST = 3;
const STEP_CHECKOUT = 4;
const DAY = 86_400_000;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const query = new URL(request.url).searchParams;
  const asked = Number(query.get("days"));
  const days = RANGES.includes(asked) ? asked : 30;
  const since = new Date(Date.now() - days * DAY);
  const before = new Date(Date.now() - 2 * days * DAY);
  const [settings, conn, plan, planInfo, ownNumber] = await Promise.all([
    getSettings(shop), getConnection(shop), getShopPlan(shop, admin), planStatus(shop), db.wabaConnection.count({ where: { shop } }),
  ]);

  const [phone, meta, confirmations, previous, recovered, log, issue] = await Promise.all([
    conn ? getPhoneInfo(conn) : null,
    conn ? listTemplatesCached({ ...conn, version: GRAPH_VERSION }).catch(() => null) : null,
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: since } }, select: { type: true, status: true, reply: true } }),
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: before, lt: since } }, select: { type: true, status: true, reply: true } }),
    db.checkout.findMany({ where: { shop, status: "recovered", abandonedAt: { gte: since } }, select: { total: true, currency: true } }),
    conn ? getShopTimezone(shop, admin).then((tz) => loadMessageLog(shop, query, tz, 25)) : null,
    conn ? accountIssue(conn.phoneNumberId) : null,
  ]);

  // --- Headline numbers ---
  const cod = confirmations.filter((m) => m.type === "cod_order_verification");
  // Prepaid confirmations count once they reached the customer; COD ones once the customer tapped Confirm.
  const confirmedOf = (list: { type: string; status: string; reply: string | null }[]) =>
    list.filter((m) => (m.type === "order_confirmation" && REACHED.includes(m.status)) || m.reply === "confirm").length;
  const nowConfirmed = confirmedOf(confirmations);
  const prevConfirmed = confirmedOf(previous);
  const count = (r: string) => cod.filter((m) => m.reply === r).length;
  const decided = cod.filter((m) => m.reply && m.reply !== "store_cancelled").length;
  const stopped = count("cancel") + count("no_reply");
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

  // --- What needs the merchant ---
  const appTemplates = [...new Set(Object.values(TEMPLATES).filter((t) => t.category !== "AUTHENTICATION").map((t) => t.name))];
  const templateState = (name: string) => meta?.find((t) => t.name === name)?.status ?? "MISSING";
  const rejected = meta ? appTemplates.filter((n) => ["REJECTED", "PAUSED", "DISABLED"].includes(templateState(n))) : [];
  // --- One banner, only for something serious (Shopify: one banner at a time) ---
  const usedPct = planInfo.limit ? (planInfo.used / planInfo.limit) * 100 : 0;
  const banner =
    // WhatsApp can't send at all (e.g. Meta billing): messages wait and go out once it is fixed.
    issue ? {
      tone: "critical",
      heading: "WhatsApp messages can't be sent right now",
      body: ownNumber
        ? `${issue.message} New messages are waiting and go out automatically once it's fixed. Failed ones can be sent again from the message log.`
        : "WhatsApp reported a problem with the app's sending account. Our team has been alerted. New messages are waiting and go out automatically once it's fixed.",
      href: ownNumber ? "https://business.facebook.com/settings" : "/app/settings/whatsapp",
      cta: ownNumber ? "Open Meta Business Settings" : "View connection",
    }
    : phone?.quality_rating === "RED" ? { tone: "critical", heading: "Your WhatsApp quality rating is low", body: "Meta may limit your messages. Campaigns are paused until it recovers. Check what customers are blocking or reporting.", href: "/app/settings/whatsapp", cta: "View connection" }
    : rejected.length ? { tone: "critical", heading: `WhatsApp rejected ${rejected.length} message template${rejected.length === 1 ? "" : "s"}`, body: "Those messages can't be sent until WhatsApp approves a new version. Our team handles this; contact us if it lasts more than a day.", href: "/app/settings/templates", cta: "View templates" }
    : usedPct >= 80 && usedPct < 100 ? { tone: "warning", heading: `You've used ${Math.round(usedPct)}% of your ${planInfo.plan} plan's messages`, body: "When they run out, new messages stop until you choose a plan.", href: "/app/settings/plan", cta: "View plans" }
    : phone?.quality_rating === "YELLOW" ? { tone: "warning", heading: "Your WhatsApp quality rating is medium", body: "Fewer customers blocking or reporting your messages keeps it up.", href: "/app/settings/whatsapp", cta: "View connection" }
    : null;

  // --- Setup guide: at most 5 steps, ticked automatically ---
  const done = new Set(JSON.parse(settings.setupDone) as number[]);
  const coreApproved = meta ? [TEMPLATES.order_confirmation.name, TEMPLATES.cod_order_verification.name].every((n) => templateState(n) === "APPROVED") : false;
  const steps = [
    { key: "templates", title: "Wait for your messages to be approved", desc: "WhatsApp checks every message before it can be sent. Our team handles this; it usually takes a few minutes to a few hours.", done: coreApproved, href: "/app/settings/templates", cta: "View status" },
    { key: "cod", title: "Choose how orders are confirmed", desc: "Turn on confirmations and pick what happens when a COD customer says no.", done: done.has(STEP_COD) || confirmations.length > 0, href: "/app/cod", cta: "Set up" },
    { key: "test", title: "Send yourself a test message", desc: "Check that messages arrive on your phone.", done: done.has(STEP_TEST), href: "/app/settings/whatsapp#test", cta: "Send test" },
    ...(plan.plus || plan.dev
      ? [{ key: "checkout", title: "Ask customers at checkout if they want WhatsApp offers", desc: "Add the “Send me offers on WhatsApp” checkbox in the checkout editor, so you can send cart reminders and campaigns.", done: done.has(STEP_CHECKOUT), href: "admin:/settings/checkout/editor", cta: "Open checkout editor" }]
      : []),
    ...(planInfo.devStore || planInfo.override
      ? []
      : [{ key: "plan", title: "Choose a plan", desc: `You're on ${planInfo.plan}${planInfo.endsAt ? ` until ${dayLabel(planInfo.endsAt, true)}` : ""}. Pick a plan for more messages and features.`, done: planInfo.plan !== "Free", href: "/app/settings/plan", cta: "View plans" }]),
  ];

  return {
    days,
    connected: !!conn,
    selfSignup: Boolean(process.env.META_EMBEDDED_CONFIG_ID && process.env.META_APP_ID),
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
    log,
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
  ["Connect, then wait for approval", "Press Connect with Meta. Your messages are sent to WhatsApp for approval automatically, and go out once approved."],
];

const SHARED_STEPS: [string, string][] = [
  ["Turn on WhatsApp", "Open WhatsApp settings and press Start sending. Messages go out from the app's verified business number."],
  ["Pick your messages", "Turn on order confirmation, COD checks or cart reminders in Automations."],
  ["Send yourself a test", "Use Send a test message to see a message arrive on your phone."],
];

function ConnectCard({ selfSignup }: { selfSignup: boolean }) {
  const steps = selfSignup ? CONNECT_STEPS : SHARED_STEPS;
  return (
    <Card title="Connect your WhatsApp" sub={selfSignup ? "Takes about 10 minutes. Through Meta's official WhatsApp Cloud API, so your number is never at risk of a ban." : "Takes a minute. Through Meta's official WhatsApp Cloud API."}
      action={<s-button variant="primary" href="/app/settings/whatsapp">Connect WhatsApp</s-button>}>
      {steps.map(([title, desc], i) => (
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

type Usage = { plan: string; used: number; limit: number | null; endsAt: string | null };

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "WA";

/** WhatsApp-style header: the business chat bar (avatar, name, online, number) over the chat wallpaper,
 *  with the account facts as message bubbles. */
function Hero({ ownNumber, phone, usage, days, onDays }: { ownNumber: boolean; phone: PhoneInfo | null; usage: Usage; days: number; onDays: (n: number) => void }) {
  const quality = phone?.quality_rating ? QUALITY[phone.quality_rating] : undefined;
  const pct = usage.limit ? Math.min(100, (usage.used / usage.limit) * 100) : null;
  const live = !phone?.status || phone.status === "CONNECTED";
  const name = phone?.verified_name ?? "Your WhatsApp Business";
  return (
    <section className="wa-hero">
      <header className="wa-bar">
        <span className="wa-avatar lg" aria-hidden>{initials(name)}</span>
        <div className="wa-who">
          <div className="wa-name">{name}<span className="wa-verified" title="Official WhatsApp Cloud API"><Icon name="check" size={11} /></span></div>
          <div className="wa-sub"><span className={`dot-live${live ? "" : " off"}`} />{live ? "online" : phone?.status?.toLowerCase() ?? "offline"} · <span className="mono">{phone?.display_phone_number ?? "no number"}</span> · {ownNumber ? "your own number" : "shared number"}</div>
        </div>
        <div className="wa-actions">
          <div className="wa-seg" role="tablist" aria-label="Date range">
            {RANGES.map((n) => <button key={n} type="button" role="tab" aria-selected={days === n} className={days === n ? "on" : ""} onClick={() => onDays(n)}>{`${n} days`}</button>)}
          </div>
          <Link className="wa-cta" to="/app/campaigns/new"><Icon name="plus" size={16} />New campaign</Link>
        </div>
      </header>
      <div className="wa-wall">
        <div className="bubble in">
          <div className="bubble-l"><Icon name="star" size={14} />Quality rating</div>
          <div className="bubble-v"><span className={`qdot q-${quality?.[0] ?? "none"}`} />{quality ? quality[1] : "Not rated yet"}</div>
          <div className="bubble-d">Based on how customers react <span className="ts">✓✓</span></div>
        </div>
        <div className="bubble in">
          <div className="bubble-l"><Icon name="gauge" size={14} />Daily limit</div>
          <div className="bubble-v">{phone?.messaging_limit_tier ? LIMITS[phone.messaging_limit_tier] ?? phone.messaging_limit_tier : "—"}</div>
          <div className="bubble-d">Set by Meta <span className="ts">✓✓</span></div>
        </div>
        <div className="bubble out">
          <div className="bubble-l"><Icon name="wallet" size={14} />{`${usage.plan} plan`}</div>
          <div className="bubble-v num">{usage.used.toLocaleString()}<span>{usage.limit ? ` / ${usage.limit.toLocaleString()} messages` : " messages sent"}</span></div>
          {pct != null && <div className="bmeter" aria-label={`${Math.round(pct)}% of messages used`}><span style={{ width: `${Math.max(2, pct)}%` }} /></div>}
          <div className="bubble-d"><Link to="/app/settings/plan">{usage.plan === PLANS[PLANS.length - 1] ? "View plan" : "Upgrade plan"}</Link><span className="ts">✓✓</span></div>
        </div>
        <div className="bubble out">
          <div className="bubble-l"><Icon name="message" size={14} />Connection</div>
          <div className="bubble-v">Official Cloud API</div>
          <div className="bubble-d"><Link to="/app/settings/whatsapp">Manage connection</Link><span className="ts">✓✓</span></div>
        </div>
      </div>
    </section>
  );
}

/** One metric card with a tinted icon. */
function Metric({ icon, label, value, children, tone = "brand" }: { icon: string; label: string; value: string; children?: React.ReactNode; tone?: "brand" | "yes" | "no" | "info" }) {
  return (
    <div className={`mcard t-${tone}`}>
      <div className="mcard-h"><span className="mcard-ic"><Icon name={icon} size={18} /></span><span className="mcard-l">{label}</span></div>
      <div className="mcard-v num">{value}</div>
      {children && <div className="mcard-d">{children}</div>}
    </div>
  );
}

/** COD outcomes as one stacked bar with a legend. */
function CodBar({ b }: { b: { confirm: number; change: number; cancel: number; none: number } }) {
  const parts: [string, number, string][] = [["Confirmed", b.confirm, "yes"], ["Talk to agent", b.change, "info"], ["Cancelled", b.cancel, "no"], ["No reply", b.none, "mute"]];
  const total = parts.reduce((a, [, n]) => a + n, 0);
  return (
    <>
      <div className="stack" aria-hidden>{total ? parts.map(([l, n, c]) => n > 0 && <span key={l} className={c} style={{ flexGrow: n }} />) : <span className="mute" style={{ flexGrow: 1 }} />}</div>
      <div className="stack-l">{parts.map(([l, n, c]) => <span key={l}><i className={c} />{l} <b>{n}</b></span>)}</div>
    </>
  );
}

/** New messages, deliveries and customer replies show up without reloading (every 10 s, only while the tab is open). */
function useAutoRefresh(ms = 10_000) {
  const { revalidate, state } = useRevalidator();
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && state === "idle") revalidate();
    }, ms);
    return () => clearInterval(t);
  }, [revalidate, state, ms]);
}

export default function Dashboard() {
  useAutoRefresh();
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const navigate = useNavigate();
  const location = useLocation(); // keeps the message log filters when the date range changes
  const toast = useToast();
  const doneCount = d.steps.filter((s) => s.done).length;
  const usedPct = d.usage.limit ? (d.usage.used / d.usage.limit) * 100 : null;
  const range = `${d.days} days`;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.message) toast(fetcher.data.message);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const planCard = (
    <Card title="Plan and messages" sub={d.usage.endsAt ? `${d.usage.plan} plan · until ${dayLabel(d.usage.endsAt)}` : `${d.usage.plan} plan`}
      action={<MoreLink to="/app/settings/plan">{d.usage.plan === PLANS[PLANS.length - 1] ? "View plan" : "Upgrade"}</MoreLink>} pad>
      <div className="kpi-v" style={{ marginTop: 0 }}>
        {d.usage.used.toLocaleString()}
        <span className="faint" style={{ fontSize: 14, fontWeight: 500 }}>{d.usage.limit ? ` / ${d.usage.limit.toLocaleString()}` : " sent"}</span>
      </div>
      {usedPct != null && <div className={`meter${usedPct >= 100 ? " full" : usedPct >= 80 ? " warn" : ""}`}><span style={{ width: `${Math.min(100, Math.max(2, usedPct))}%` }} /></div>}
      <div className="kpi-d">{d.usage.limit ? "messages used this plan period" : "Unlimited messages"}</div>
    </Card>
  );

  return (
    <s-page heading={t("Dashboard")} inlineSize="large">

      {d.banner && (
        <s-banner tone={d.banner.tone as "critical"} heading={d.banner.heading}>
          {d.banner.body}
          <s-button slot="secondary-actions" href={d.banner.href}>{d.banner.cta}</s-button>
        </s-banner>
      )}

      <Mfs>
        {!d.connected ? (
          <div className="grid g2e">
            <ConnectCard selfSignup={d.selfSignup} />
            {planCard}
          </div>
        ) : (
          <>
            <Hero ownNumber={d.ownNumber} phone={d.phone} usage={d.usage} days={d.days}
              onDays={(n) => { const q = new URLSearchParams(location.search); q.set("days", String(n)); navigate(`?${q}`, { replace: true, preventScrollReset: true }); }} />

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

            <div className="mgrid">
              <Metric icon="check" label="Orders confirmed" value={d.kpis.confirmed.toLocaleString()} tone="yes">
                {d.kpis.change == null ? `on WhatsApp in the last ${range}` : <><span className={`trend ${d.kpis.change >= 0 ? "up" : "down"}`}>{d.kpis.change >= 0 ? "▲" : "▼"} {Math.abs(d.kpis.change)}%</span> vs previous {range}</>}
              </Metric>
              <Metric icon="percent" label="COD confirmation rate" value={`${d.kpis.confirmRate}%`}>
                <CodBar b={d.kpis.breakdown} />
              </Metric>
              <Metric icon="shield" label="Unwanted orders stopped" value={d.kpis.stopped.toLocaleString()} tone="no">
                {`${d.kpis.stoppedPct}% of answered COD orders, cancelled before shipping`}
              </Metric>
              <Metric icon="cart" label="Cart revenue recovered" value={d.kpis.recovered} tone="info">
                {`${d.kpis.recoveredCarts} cart${d.kpis.recoveredCarts === 1 ? "" : "s"} recovered`}
              </Metric>
            </div>

            {d.log && <MessageLog data={d.log} />}

          </>
        )}
      </Mfs>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
