import { useEffect, useState } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "../whatsapp/config.server";
import { getPhoneInfo, sendMessage, WhatsAppError, type PhoneInfo } from "../whatsapp/cloudApi.server";
import { buildTemplateMessage, formatMoney, normalizePhone } from "../whatsapp/logic";
import { listTemplates } from "../whatsapp/metaTemplates";
import { getSettings } from "../whatsapp/settings.server";
import { getShopPlan } from "../whatsapp/shop.server";
import { planStatus } from "../whatsapp/plans.server";
import { openAdmin, useToast, val, useT } from "../components/admin";
import { Badge, Card, Empty, Kpi, Kpis, Mfs, MoreLink, StatList, Track, TrackLegend, type BadgeTone } from "../components/mfs";

const CONFIRM_TYPES = ["order_confirmation", "cod_order_verification"];
const REACHED: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
// Setup steps stored in ShopSettings.setupDone
const STEP_COD = 2;
const STEP_TEST = 3;
const STEP_CHECKOUT = 4;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const before = new Date(Date.now() - 60 * 86_400_000);
  const [settings, conn, plan, planInfo, ownNumber] = await Promise.all([
    getSettings(shop), getConnection(shop), getShopPlan(shop, admin), planStatus(shop), db.wabaConnection.count({ where: { shop } }),
  ]);

  const [phone, approved, confirmations, recent, recovered, previous] = await Promise.all([
    conn ? getPhoneInfo(conn) : null,
    conn
      ? listTemplates({ ...conn, version: GRAPH_VERSION })
          .then((list) => ["order_confirmation", "cod_order_verification"].every((n) => list.some((t) => t.name === n && t.status === "APPROVED")))
          .catch(() => false)
      : false,
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: since } }, select: { type: true, status: true, reply: true } }),
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES } }, orderBy: { createdAt: "desc" }, take: 8 }),
    db.checkout.findMany({ where: { shop, status: "recovered", abandonedAt: { gte: since } }, select: { total: true, currency: true } }),
    db.message.findMany({ where: { shop, type: { in: CONFIRM_TYPES }, createdAt: { gte: before, lt: since } }, select: { type: true, reply: true } }),
  ]);

  const done = new Set(JSON.parse(settings.setupDone) as number[]);
  const steps = [
    { key: "templates", title: "Get your message templates approved", desc: "Meta reviews every template before it can be sent. This usually takes a few minutes.", done: approved, href: "/app/settings/templates", cta: "Review templates" },
    { key: "cod", title: "Choose how orders are confirmed", desc: "Turn on confirmations and pick what happens when a COD customer says no.", done: done.has(STEP_COD) || recent.length > 0, href: "/app/cod", cta: "Set up" },
    { key: "test", title: "Send yourself a test message", desc: "Check that messages arrive on your phone.", done: done.has(STEP_TEST), href: "#test", cta: "Send test" },
    ...(plan.plus || plan.dev
      ? [{ key: "checkout", title: "Ask for WhatsApp opt-in at checkout", desc: "Add the opt-in checkbox block in the checkout editor, so you can send cart reminders and campaigns.", done: done.has(STEP_CHECKOUT), href: "admin:/settings/checkout/editor", cta: "Open checkout editor" }]
      : []),
    ...(planInfo.devStore || planInfo.override
      ? []
      : [{ key: "plan", title: "Choose a plan", desc: `You're on ${planInfo.plan}${planInfo.endsAt ? ` until ${planInfo.endsAt.toLocaleDateString()}` : ""}. Pick a plan for more messages and features.`, done: planInfo.plan !== "Free", href: "/app/settings/plan", cta: "View plans" }]),
  ];

  const cod = confirmations.filter((m) => m.type === "cod_order_verification");
  const sent = confirmations.filter((m) => REACHED[m.status]);
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

  const confirmedOf = (list: { type: string; reply: string | null }[]) =>
    list.filter((m) => m.type === "order_confirmation" || m.reply === "confirm").length;
  const nowConfirmed = confirmedOf(confirmations);
  const prevConfirmed = confirmedOf(previous);

  return {
    connected: !!conn,
    ownNumber: ownNumber > 0,
    usage: { plan: planInfo.plan, used: planInfo.used, limit: planInfo.limit, endsAt: planInfo.endsAt?.toISOString() ?? null },
    phone,
    steps,
    showSetup: !settings.setupDismissed,
    kpis: {
      confirmed: nowConfirmed,
      change: prevConfirmed >= 10 ? Math.round(((nowConfirmed - prevConfirmed) / prevConfirmed) * 1000) / 10 : null,
      sent: sent.length,
      rtoRisk: cod.filter((m) => m.reply === "no_reply").length,
      cancelRate: pct(cod.filter((m) => m.reply === "cancel" || m.reply === "no_reply").length, cod.length),
      replyRate: pct(cod.filter((m) => m.reply && m.reply !== "no_reply" && m.reply !== "store_cancelled").length, cod.length),
      deliveredRate: pct(sent.filter((m) => REACHED[m.status] >= 2).length, sent.length),
      recovered: formatMoney(String(recovered.reduce((a, c) => a + c.total, 0)), recovered[0]?.currency ?? ""),
    },
    orders: recent.map((m) => ({ id: m.id, order: m.orderName, customer: m.customerName, cod: m.type === "cod_order_verification", status: m.status, reply: m.reply, error: m.lastError, at: m.createdAt.toISOString() })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");
  const settings = await getSettings(session.shop);
  const mark = async (step: number) => {
    const done = new Set(JSON.parse(settings.setupDone) as number[]).add(step);
    await db.shopSettings.update({ where: { shop: session.shop }, data: { setupDone: JSON.stringify([...done]) } });
  };

  if (intent === "dismiss") {
    await db.shopSettings.update({ where: { shop: session.shop }, data: { setupDismissed: true } });
    return { ok: true, message: "Setup guide hidden" };
  }
  if (intent === "checkout-done") {
    await mark(STEP_CHECKOUT);
    return { ok: true, message: "Marked as done" };
  }

  // Send test: Meta's pre-approved hello_world template.
  const to = normalizePhone(String(form.get("phone") ?? ""));
  if (!to) return { ok: false, field: "Enter the number with country code, for example +92 300 1234567" };
  const conn = await getConnection(session.shop);
  if (!conn) return { ok: false, field: "Connect WhatsApp first." };
  try {
    await sendMessage(conn, buildTemplateMessage(to, "hello_world", "en_US", [], []));
    await mark(STEP_TEST);
    return { ok: true, message: `Test message sent to +${to}` };
  } catch (e) {
    return { ok: false, field: `Meta: ${e instanceof WhatsAppError ? e.message : String(e)}` };
  }
};

type Row = ReturnType<typeof useLoaderData<typeof loader>>["orders"][number];

function outcome(r: Row): [BadgeTone, string] {
  if (r.status === "failed") return ["no", "Not delivered"];
  if (r.reply === "confirm") return ["yes", "Confirmed"];
  if (r.reply === "cancel") return ["no", "Cancelled by customer"];
  if (r.reply === "no_reply") return ["no", "Auto-cancelled"];
  if (r.reply === "change") return ["hold", "Change requested"];
  if (r.reply === "store_cancelled") return ["", "Cancelled in Shopify"];
  if (r.cod && REACHED[r.status]) return ["hold", "Awaiting reply"];
  if (r.status === "queued" || r.status === "processing") return ["info", "Sending"];
  return ["yes", r.status === "read" ? "Read" : r.status === "delivered" ? "Delivered" : "Sent"];
}

function progress(r: Row): ("y" | "h" | "n" | "")[] {
  if (r.status === "failed") return ["n", "", "", ""];
  const lvl = REACHED[r.status] ?? 0;
  const reply = !r.cod ? (lvl >= 3 ? "y" : "") : r.reply === "confirm" ? "y" : r.reply === "change" ? "h" : r.reply ? "n" : lvl ? "h" : "";
  return [lvl >= 1 ? "y" : "", lvl >= 2 ? "y" : "", lvl >= 3 ? "y" : "", reply];
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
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

/** WhatsApp connection on the Dashboard: the number's details, or how to connect one. */
function WhatsAppCard({ connected, ownNumber, phone }: { connected: boolean; ownNumber: boolean; phone: PhoneInfo | null }) {
  if (!connected) {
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
  const quality = phone?.quality_rating ? QUALITY[phone.quality_rating] : undefined;
  return (
    <Card title="WhatsApp connection" sub="Official WhatsApp Cloud API" action={<MoreLink to="/app/settings/whatsapp">Manage connection</MoreLink>} pad>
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
        <p className="muted">Connected, but Meta didn&apos;t answer just now, so the number&apos;s details can&apos;t be shown. Check the connection on the WhatsApp settings page.</p>
      )}
    </Card>
  );
}

export default function Home() {
  const t = useT();
  const { connected, ownNumber, phone, steps, showSetup, kpis, orders, usage } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [testPhone, setTestPhone] = useState("");
  const doneCount = steps.filter((s) => s.done).length;
  const usedPct = usage.limit ? (usage.used / usage.limit) * 100 : null;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && fetcher.data.message) toast(fetcher.data.message);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Dashboard")}>
      <s-button slot="primary-action" variant="primary" href="/app/campaigns/new">New campaign</s-button>
      <s-button slot="secondary-actions" href="/app/settings/logs">Message logs</s-button>

      <Mfs>
        <p className="muted">Order confirmation, COD verification and cart recovery over WhatsApp.</p>
        <WhatsAppCard connected={connected} ownNumber={ownNumber} phone={phone} />

        {connected && showSetup && doneCount < steps.length && (
          <Card
            title="Finish setup"
            sub={`${doneCount} of ${steps.length} steps done`}
            action={<button type="button" className="link" onClick={() => fetcher.submit({ intent: "dismiss" }, { method: "post" })}>Hide</button>}>
            <div style={{ padding: "0 20px 14px" }}>
              <div className="meter" style={{ marginTop: 0 }}><span style={{ width: `${(doneCount / steps.length) * 100}%` }} /></div>
            </div>
            {steps.map((s) => (
              <div className="stp" key={s.key}>
                <span className={`dot${s.done ? " done" : ""}`}>{s.done ? "✓" : ""}</span>
                <div>
                  <div className={s.done ? "done-t" : ""} style={{ fontWeight: 500 }}>{s.title}</div>
                  {!s.done && <div className="small faint">{s.desc}</div>}
                </div>
                {!s.done ? (
                  <s-stack direction="inline" gap="small">
                    {s.key === "checkout" && (
                      <s-button variant="tertiary" onClick={() => fetcher.submit({ intent: "checkout-done" }, { method: "post" })}>Mark as done</s-button>
                    )}
                    <s-button
                      href={s.href.startsWith("/app") ? s.href : undefined}
                      onClick={s.href === "#test" ? () => document.getElementById("test-phone")?.focus() : s.href.startsWith("admin:") ? openAdmin(s.href.slice(6)) : undefined}>
                      {s.cta}
                    </s-button>
                  </s-stack>
                ) : <span />}
              </div>
            ))}
          </Card>
        )}

        <Kpis>
          <Kpi hero label="Orders confirmed · 30 days" value={kpis.confirmed.toLocaleString()}
            detail={kpis.change == null ? `${kpis.sent} confirmations sent` : (
              <><span className={kpis.change >= 0 ? "up" : "bad"}>{kpis.change >= 0 ? "▲" : "▼"} {Math.abs(kpis.change)}%</span> vs previous 30 days</>
            )} />
          <Kpi label="COD reply rate" value={`${kpis.replyRate}%`} detail="of COD customers answered" />
          <Kpi label="COD cancelled / no reply" value={`${kpis.cancelRate}%`} detail={`${kpis.rtoRisk} flagged as RTO risk`} />
          <Kpi label="Cart revenue recovered" value={kpis.recovered} detail={`${kpis.deliveredRate}% of messages delivered`} />
        </Kpis>

        <div className="grid g2">
          <Card title="Recent orders" sub="Latest WhatsApp confirmations" action={<TrackLegend />}>
            {orders.length ? (
              <>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>Order</th><th>Customer</th><th>Progress</th><th>Status</th><th className="r">Sent</th></tr></thead>
                    <tbody>
                      {orders.map((o) => {
                        const [tone, label] = outcome(o);
                        return (
                          <tr key={o.id}>
                            <td className="mono">{o.order}</td>
                            <td>{o.customer || "—"}<div className="small faint">{o.cod ? "Cash on delivery" : "Prepaid"}</div></td>
                            <td><Track steps={progress(o)} /></td>
                            <td><Badge tone={tone}>{label}</Badge></td>
                            <td className="r small faint num">{ago(o.at)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="pad" style={{ borderTop: "1px solid var(--line)", paddingBlock: 12 }}><MoreLink to="/app/settings/logs">View all messages</MoreLink></div>
              </>
            ) : (
              <Empty title="No orders yet">When a customer places an order with a phone number, their WhatsApp confirmation shows up here.</Empty>
            )}
          </Card>

          <div className="grid">
            <Card title="Plan and messages" sub={usage.endsAt ? `${usage.plan} plan · until ${new Date(usage.endsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : `${usage.plan} plan`} pad>
              <div className="kpi-v" style={{ marginTop: 0 }}>
                {usage.used.toLocaleString()}
                <span className="faint" style={{ fontSize: 14, fontWeight: 500 }}>{usage.limit ? ` / ${usage.limit.toLocaleString()}` : " sent"}</span>
              </div>
              {usedPct != null && <div className={`meter${usedPct >= 100 ? " full" : usedPct >= 80 ? " warn" : ""}`}><span style={{ width: `${Math.min(100, Math.max(2, usedPct))}%` }} /></div>}
              <div className="kpi-d">{usage.limit ? "messages used this period" : "Unlimited messages"}</div>
              <div style={{ marginTop: 12 }}><MoreLink to="/app/settings/plan">{usage.plan === "Business" ? "View plan" : "Upgrade plan"}</MoreLink></div>
            </Card>

            <Card title="Send a test message" sub="Sends Meta's “hello_world” message to check the connection." pad>
              <fetcher.Form method="post">
                <input type="hidden" name="intent" value="test" />
                <s-stack gap="base">
                  <s-text-field id="test-phone" name="phone" label="Your WhatsApp number" placeholder="+92 300 1234567" value={testPhone}
                    onInput={(e) => setTestPhone(val(e))} error={fetcher.data && !fetcher.data.ok ? fetcher.data.field : undefined} />
                  <s-button type="submit" disabled={!connected} loading={fetcher.state !== "idle"}>Send test</s-button>
                </s-stack>
              </fetcher.Form>
            </Card>
          </div>
        </div>
      </Mfs>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
