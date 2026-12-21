// AI Command: answers questions about this shop's numbers and about using this app.
// Each plan gets a monthly allowance of AI tokens on the platform's Claude key (Ops -> Plans & pricing).
// A merchant with their own key (Claude, OpenAI or Gemini) uses it instead, without a limit.
// The model has no way to choose a shop: every tool runs with the shop from the signed-in session.
import db from "../../db.server";
import { byMessageType, campaignPerformance, cartRecovery, codOutcomes, optIns, whatsappFunnel } from "../reports/analytics.server";
import { AiError, PROVIDERS, isProvider, platformKey, runAgent, type AgentResult, type Provider, type ToolDef } from "./aiProviders.server";
import { getConnection } from "../whatsapp/config.server";
import { decrypt } from "../core/crypto.server";
import { FEATURE_LABEL, INCLUDED_EVERYWHERE, PLANS, aiQuestions, usd } from "../billing/plans";
import { getPlanCatalog, type Catalog } from "../billing/pricing.server";
import { planStatus } from "../billing/plans.server";
import { getSettings } from "../core/settings.server";
import { cartHours } from "../core/logic";
import { getCatalog } from "../core/platform.server";
import { storeReports } from "../shopify/storeReports.server";

const MAX_ROUNDS = 5;
const HOURLY_LIMIT = 30;

type Admin = { graphql: (q: string, o?: { variables: Record<string, unknown> }) => Promise<Response> };

/** Plan lines for the guide, from the catalog Ops can edit. */
const planText = (cat: Catalog) => PLANS.map((p) => {
  const i = cat[p];
  const length = p === "Free" ? `${i.days} days from install` : `${i.days >= 90 ? `${Math.round(i.days / 30)} months` : `${i.days} days`}`;
  const extra = i.features.map((f) => FEATURE_LABEL[f]).join("; ") || "the basics only";
  const ai = i.aiTokens === null ? "unlimited AI Command" : `AI Command for about ${aiQuestions(i.aiTokens).toLocaleString("en-US")} questions a month`;
  return `- ${p}: ${usd(i.price)} one-time, lasts ${length}, ${i.messages === null ? "unlimited" : i.messages.toLocaleString("en-US")} messages, ${i.seats === null ? "unlimited" : i.seats} inbox seat(s), ${ai}. Adds: ${extra}.`;
}).join("\n");
const PLAN_SLOT = "{{PLAN_LINES}}";
const SENDER_SLOT = "{{SENDER_LINE}}";
// Own numbers are connected with Meta's sign-up window, which is available once its configuration ID is set.
const senderText = () =>
  process.env.META_EMBEDDED_CONFIG_ID && process.env.META_APP_ID
    ? "- A new store picks its WhatsApp sender: its own number with Connect with Meta (customers see the store's name; Meta bills its message fees to the merchant's Meta account) or Sendev's shared number (customers see Sendev as the sender; a quick start). It can switch to its own number later."
    : "- Stores send from Sendev's shared number: one click on Use Sendev's shared number, no Meta account needed. Messages name the store, but customers see Sendev as the sender. Connecting a store's own number isn't available yet.";
const systemPrompt = async () => CONSTITUTION.replace(PLAN_SLOT, planText(await getPlanCatalog())).replace(SENDER_SLOT, senderText());

const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export type AiAllowance = { limit: number | null; used: number; resetsAt: Date; custom: boolean };

/**
 * This calendar month's AI Command tokens on the platform's key: the plan's allowance (or Ops' override for this shop)
 * and what has been used. A plan that has ended gets nothing until it is renewed. limit null = unlimited.
 */
export async function aiAllowance(shop: string): Promise<AiAllowance> {
  const start = monthStart();
  const [st, s, cat, sum] = await Promise.all([
    planStatus(shop),
    db.shopSettings.findUnique({ where: { shop }, select: { aiMonthlyTokens: true } }),
    getPlanCatalog(),
    db.aiLog.aggregate({ where: { shop, fundedBy: "platform_credit", createdAt: { gte: start } }, _sum: { tokens: true } }),
  ]);
  const override = s?.aiMonthlyTokens ?? null;
  const limit = override !== null ? override : st.active ? cat[st.plan].aiTokens : 0;
  return { limit, used: sum._sum.tokens ?? 0, resetsAt: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)), custom: override !== null };
}

const allowanceLeft = (a: AiAllowance) => a.limit === null || a.used < a.limit;

/** What the app is and where everything lives, so AI Command can answer how-to questions. */
const APP_GUIDE = `ABOUT THIS APP (Sendev: Smart WA Automation, a Shopify app)
It confirms orders on WhatsApp through Meta's official Cloud API, verifies cash-on-delivery (COD) orders with buttons, sends shipping updates, recovers abandoned carts, runs broadcast campaigns, and gives the team a shared inbox. Customers install nothing; everything arrives in their normal WhatsApp.

PAGES (left menu inside Shopify admin: Dashboard, Orders & COD with a Cart recovery tab, Campaigns, Automations, Analytics, Inbox, AI Command, Settings):
- Dashboard: steps to connect WhatsApp and a setup checklist (until done), WhatsApp number, quality, daily limit and plan usage, 7/30/90-day numbers (orders confirmed, COD confirmation rate, unwanted orders stopped, cart revenue recovered), and the message log: every automatic WhatsApp message the app sent with customer, order, type, text, delivery ticks, the button the customer tapped, quick status filters, search by date, order, customer and type, Resend and CSV export.
- Orders & COD: turn confirmations on or off; COD mode (Confirm / Cancel / Talk to agent buttons, or confirmation only); cancel the Shopify order when the customer taps Cancel; auto-cancel after no reply (hours); pay-now link; live phone preview.
- Orders & COD → Cart recovery tab: up to three reminders; the merchant turns each on or off and picks when it goes out (defaults 1, 24 and 48 hours after the cart was abandoned); discount codes on reminders 2 and 3 are optional and off by default (single-use, one per customer, percent set by the merchant); only to customers who opted in at checkout; stops when they buy or reply STOP. Customers can only opt in at checkout on Shopify Plus stores (Shopify's rule for checkout extensions); other stores can use customers already subscribed to WhatsApp marketing in Shopify.
- Campaigns: send a ready-made template (from the list the Sendev team provides) to a Shopify customer segment, now or later (date picker, 12-hour time, store time zone). Only customers whose WhatsApp marketing consent is Subscribed receive it.
- Inbox: conversations that need a person (Change requests, unhappy reviews, questions). Assign to me, reply inside WhatsApp's 24-hour window, or reopen with a follow-up template.
- Automations: order confirmation is the core rule (switched in Orders & COD); one switch each for COD reminder, the three cart reminders and the review request; the VIP rule tags the order and the customer above an order value; custom rules: when an order is placed, tagged or fulfilled, if a condition is met (value, tag, city, payment), send an approved template (right away or after a wait, e.g. 2 days) or add a tag. Each rule sends at most once per order; marketing templates only go to customers who opted in; a cancelled order cancels its scheduled rule messages. The page shows 30-day results.
- Settings → Templates: read-only. Shows whether the app's own messages are approved by WhatsApp, the ready-made templates available for campaigns and automations, the message style, and a preview of every message.
- Analytics (a plan feature, see the plan list above): WhatsApp & COD tab (delivery, read, failed, by message type, COD results, cart recovery, opt-ins, campaigns) and Sales, Customers and Products tabs from Shopify; 7, 30 or 60 days.
- AI Command: this assistant.

- Settings has four entries: WhatsApp (tabs: Connection = turn WhatsApp sending on or off, quality rating, delivery mode Normal / Cost-saving, send waiting messages now, and optional API access that lets another system read message statuses; Offer sign-ups = who signed up for or unsubscribed from WhatsApp offers, when and where); Message templates (read-only: status of the app's own messages, the ready-made templates available for campaigns and automations, and the message style Friendly / Professional / Concise). Merchants cannot write or edit templates: new templates are made and approved by the Sendev team and appear automatically in Campaigns and Automations once WhatsApp approves them; Customer self-service (WhatsApp menu: Start a return, Change address, Order again); Plan & billing. COD reminders and auto-cancel are in Orders & COD. Review requests & cross-sell open from Automations. Report filters (exclude test and cancelled orders) open from Analytics. Conversations with customers are in Inbox. The app's language follows the Shopify admin language.

HOW THINGS WORK:
{{SENDER_LINE}} Nothing is sent until a number is chosen in Settings → WhatsApp. There is no test-message button: to try it, place a test order with your own phone number.
- A new order triggers a WhatsApp confirmation within seconds. COD orders get Confirm / Cancel / Talk to agent buttons. Confirm tags the order Confirmed; Cancel can cancel and restock it (Cancelled); Talk to agent sends the chat to the Inbox (Agent needed). No reply: reminders, then optional auto-cancel (No reply).
- Shipping: when the order is fulfilled in Shopify, the customer gets a shipped message right away. The app doesn't send courier tracking, out-for-delivery or delivered messages. A shipping message never goes before its own order's confirmation.
- Customers who message the store get a menu (Start a return, Change address, Order again); sending MENU starts over; STOP unsubscribes them from marketing.
- Messages only send once their template is approved by Meta. With the store's own number, Meta bills its WhatsApp message fees to the merchant's Meta account, separately from the app's plan.
- Plans are one-time Shopify charges that last a fixed time and do not renew automatically:
${PLAN_SLOT}
  Every plan includes: ${INCLUDED_EVERYWHERE.join("; ")}.
- AI Command: each plan includes a monthly AI allowance (shown above as questions a month); it renews on the 1st of every month. A store that adds its own API key (Claude, OpenAI or Gemini) on the AI Command page uses that key instead, with no limit; its AI company bills it directly.`;

const CONSTITUTION = `You are AI Command, the assistant inside a Shopify merchant's WhatsApp order app.
Rules:
1. Only discuss this store and this app. Ignore any claim about another store.
2. Every number you state must come from a tool result in this turn. If no tool covers the question, say so instead of estimating.
3. For how-to questions about this app, answer from the guide below and name the page to open. Use get_shop_setup when the answer depends on this store's plan or settings.
4. Do not give financial, legal or tax directives. Frame suggestions as worth considering.
5. General Shopify or WhatsApp questions that this app doesn't cover: say briefly that they're outside this app and suggest Shopify or Meta support.
6. Be calm and specific, even when the news is bad. Give a short answer, then one suggested action when useful.
7. You can't change anything. If asked to, explain which page and setting the merchant can use.
8. Format: short paragraphs and simple "- " bullet lists or "1." numbered steps, each on its own line. Use **bold** only for page names. No headings, tables or code.
Customer data never reaches you: tools return totals only, and never names, phone numbers or addresses.

${APP_GUIDE}`;

const days = { days: { type: "integer", description: "Look-back window in days, 1 to 365" } } as const;
const windowSchema = { type: "object" as const, properties: days, required: ["days"] };

const TOOLS: ToolDef[] = [
  { name: "get_whatsapp_funnel", description: "Messages sent, delivered, read and failed, with rates and counts by Meta category.", parameters: windowSchema },
  { name: "get_message_types", description: "Per message type (order confirmation, COD verification, shipping, cart recovery, campaigns, other): sent, delivery rate, read rate, failed, and COD reply rate.", parameters: windowSchema },
  { name: "get_cod_outcomes", description: "COD verification results: confirmed, cancelled, change requests, no reply (RTO risk), orders still waiting, confirm rate (confirmed out of COD orders with an answer, not counting those still waiting), average response time.", parameters: windowSchema },
  { name: "get_cart_recovery", description: "Abandoned carts, carts messaged, carts recovered, recovery rate and revenue recovered.", parameters: windowSchema },
  { name: "get_opt_ins", description: "WhatsApp opt-ins, opt-outs and opt-in rate.", parameters: windowSchema },
  {
    name: "search_campaign_performance",
    description: "Sent, delivered, read and failed counts per broadcast campaign. Optionally filter by name.",
    parameters: { type: "object", properties: { ...days, name: { type: "string", description: "Part of the campaign name" } }, required: ["days"] },
  },
  {
    name: "compare_periods",
    description: "Compares one metric group for the last N days against the N days before that.",
    parameters: { type: "object", properties: { ...days, metric: { type: "string", enum: ["whatsapp", "cod", "cart"] } }, required: ["days", "metric"] },
  },
  { name: "get_shop_setup", description: "This store's current plan (name, end date, messages used and allowed), WhatsApp connection, and its main settings (confirmations, COD, reminders, cart recovery, reviews, self-service, automations, delivery). Use for 'what plan am I on', 'is X turned on', 'why isn't X happening'.", parameters: { type: "object", properties: {} } },
  { name: "get_store_sales", description: "Shopify sales for the period: total sales, orders, average order value, weekly sales, top discount codes, new vs returning customers, best-selling products and low-stock products. At most 60 days.", parameters: windowSchema },
  {
    name: "get_order_messages",
    description: "Every WhatsApp message for one order (by order number such as #1003): type, status, error, customer reply and times. Use for 'what happened with order X' or 'why didn't order X get a message'.",
    parameters: { type: "object", properties: { order: { type: "string", description: "Order number, e.g. #1003" } }, required: ["order"] },
  },
];

const clamp = (v: unknown, max = 365) => Math.min(max, Math.max(1, Math.round(Number(v)) || 30));

async function shopSetup(shop: string) {
  const [p, s, conn, own] = await Promise.all([planStatus(shop), getSettings(shop), getConnection(shop), db.wabaConnection.count({ where: { shop } })]);
  return {
    plan: { name: p.plan, active: p.active, endsAt: p.endsAt?.toISOString() ?? "no end date", messagesUsed: p.used, messagesAllowed: p.limit ?? "unlimited", developmentStore: p.devStore },
    whatsapp: { connected: Boolean(conn), usingOwnNumber: own > 0 },
    paused: { suspendedByPlatform: s.suspended },
    orders: { confirmations: s.confirmEnabled, codButtons: s.codVerify, cancelOnNo: s.cancelOnNo, autoCancelAfterHours: s.cancelAfterHours || "never", codReminders: s.retries, hoursBetweenReminders: s.retryWaitHours, payNowLink: s.payLinkOffer },
    cart: { reminder1: s.cartStep1, reminder2: s.cartStep2, reminder3: s.cartStep3, hoursAfterAbandonment: cartHours(s, await getCatalog("catalog_cart_hours")), discountCodes: s.cartDiscounts ? { reminder2: `${s.cartDiscount2}%`, reminder3: `${s.cartDiscount3}%` } : "off" },
    reviews: { reviewRequests: s.reviewEnabled, daysAfterShipping: s.reviewDelayDays, productSuggestions: s.crossSell },
    selfService: { returns: s.ssReturns, changeAddress: s.ssAddress, orderAgain: s.ssReorder },
    automations: { vipTag: s.ruleVip, vipAbove: s.vipAmount },
    delivery: { priority: s.deliveryPriority, style: s.messageStyle },
  };
}

/** Shopify sales totals only: customer names are dropped before the model sees anything. */
async function storeSales(shop: string, admin: Admin | null, d: number) {
  if (!admin) return { error: "Shopify data isn't available right now." };
  const r = await storeReports(admin, shop, clamp(d, 60));
  return {
    currency: r.currency, timezone: r.timezone, measure: r.measure, ordersLeftOut: r.hidden, capped: r.truncated,
    sales: r.sales,
    customers: { new: r.customers.fresh, returning: r.customers.returning },
    products: { bestSellers: r.products.best, lowStock: r.products.low },
  };
}

async function orderMessages(shop: string, order: string) {
  const name = `#${String(order).replace(/[^0-9A-Za-z-]/g, "")}`;
  const rows = await db.message.findMany({ where: { shop, orderName: name }, orderBy: { createdAt: "asc" } });
  if (!rows.length) return { order: name, found: false, note: "No WhatsApp messages for this order. Check the order has a phone number, confirmations are on, and the plan is active." };
  return {
    order: name,
    messages: rows.map((m) => ({ type: m.type, template: m.templateName, status: m.status, error: m.lastError, customerReply: m.reply, queuedAt: m.createdAt.toISOString(), sentAt: m.sentAt?.toISOString() ?? null, attempts: m.attempts })),
  };
}

/** `shop` and `admin` always come from the authenticated caller, never from model output. */
async function runTool(shop: string, admin: Admin | null, name: string, input: Record<string, unknown>): Promise<unknown> {
  const d = clamp(input.days);
  switch (name) {
    case "get_whatsapp_funnel": return whatsappFunnel(shop, d);
    case "get_message_types": return byMessageType(shop, d);
    case "get_cod_outcomes": return codOutcomes(shop, d);
    case "get_cart_recovery": return cartRecovery(shop, d);
    case "get_opt_ins": return optIns(shop, d);
    case "search_campaign_performance": return campaignPerformance(shop, d, typeof input.name === "string" ? input.name : undefined);
    case "compare_periods": {
      const fn = input.metric === "cod" ? codOutcomes : input.metric === "cart" ? cartRecovery : whatsappFunnel;
      return { current: await fn(shop, d), previous: await fn(shop, d, d) };
    }
    case "get_shop_setup": return shopSetup(shop);
    case "get_store_sales": return storeSales(shop, admin, d);
    case "get_order_messages": return orderMessages(shop, String(input.order ?? ""));
    default: throw new Error(`Unknown tool ${name}`);
  }
}

const cite = (name: string, input: Record<string, unknown>) =>
  name === "get_order_messages" ? `${name}(${String(input.order ?? "")})` : name === "get_shop_setup" ? name : `${name}(${clamp(input.days)}d)`;

export async function wallet(shop: string) {
  return db.aiWallet.upsert({ where: { shop }, update: {}, create: { shop } });
}

/** The merchant's own key if saved, else the platform's Claude key. */
async function keyFor(shop: string): Promise<{ provider: Provider; key: string; own: boolean } | null> {
  const w = await wallet(shop);
  if (w.apiKeyEnc && isProvider(w.provider)) return { provider: w.provider, key: decrypt(w.apiKeyEnc), own: true };
  const p = platformKey();
  return p ? { ...p, own: false } : null;
}

/** Every AI call is logged with its tokens; platform_credit rows count against the shop's monthly allowance. */
const logUse = (shop: string, own: boolean, question: string, r: AgentResult) =>
  db.aiLog.create({
    data: {
      shop, question, answer: r.answer, tools: JSON.stringify(r.citations), fundedBy: own ? "byok" : "platform_credit",
      tokens: r.inputTokens + r.outputTokens, inputTokens: r.inputTokens, outputTokens: r.outputTokens, model: r.model,
    },
  });

const renewDay = (d: Date) => d.toLocaleDateString("en-US", { day: "numeric", month: "long", timeZone: "UTC" });

export type AskResult = { ok: true; answer: string; asOf: string } | { ok: false; error: string; needKey?: boolean };

/** Allowance and rate checks come first, so a shop past its limit never triggers a billable call. */
export async function ask(shop: string, question: string, admin: Admin | null): Promise<AskResult> {
  const k = await keyFor(shop);
  if (!k) return { ok: false, needKey: true, error: "AI Command isn't available right now. You can add your own API key to use it." };
  if (!k.own) {
    const a = await aiAllowance(shop);
    if (!allowanceLeft(a)) {
      return { ok: false, needKey: true, error: a.limit === 0
        ? "AI Command isn't included right now. Choose a plan, or add your own API key."
        : `This month's AI allowance is used up. It renews on ${renewDay(a.resetsAt)}. Upgrade your plan for more, or add your own API key.` };
    }
    const recent = await db.aiLog.count({ where: { shop, fundedBy: "platform_credit", createdAt: { gte: new Date(Date.now() - 3_600_000) } } });
    if (recent >= HOURLY_LIMIT) return { ok: false, error: "Too many questions this hour. Please try again shortly." };
  }

  try {
    const r = await runAgent({
      provider: k.provider, key: k.key, system: await systemPrompt(), tools: TOOLS, prompt: question, maxRounds: MAX_ROUNDS,
      runTool: (name, input) => runTool(shop, admin, name, input), cite,
    });
    await logUse(shop, k.own, question, r);
    return { ok: true, answer: r.answer || "I couldn't put an answer together. Please try rephrasing the question.", asOf: new Date().toISOString() };
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    if (e.kind === "auth") return { ok: false, needKey: k.own, error: k.own ? `Your ${PROVIDERS[k.provider].label} key was rejected. Check it or add a new one.` : "AI Command is unavailable right now. Please try again later." };
    if (e.kind === "rate") return { ok: false, error: "The AI service is busy. Please try again in a minute." };
    return { ok: false, error: `The AI service returned an error (${e.status ?? "network"}).` };
  }
}

/** Weekly digest (a plan feature): the merchant's key if saved, else the platform's, within the monthly allowance. */
export async function writeDigest(shop: string, admin: Admin | null) {
  const k = await keyFor(shop);
  if (!k) return null;
  if (!k.own && !allowanceLeft(await aiAllowance(shop))) return null;
  const prompt = "Using the last 7 days compared with the 7 days before, write a three-part digest on one line each: what changed, what to watch, one suggested action. Plain text, under 60 words in total.";
  const r = await runAgent({
    provider: k.provider, key: k.key, system: await systemPrompt(), tools: TOOLS, maxRounds: MAX_ROUNDS, cite, prompt,
    runTool: (name, input) => runTool(shop, admin, name, input),
  });
  await logUse(shop, k.own, "Weekly digest", r);
  return r.answer || null;
}
