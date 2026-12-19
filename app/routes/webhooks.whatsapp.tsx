// Meta (WhatsApp Cloud API) webhook: delivery statuses, customer replies and template review results.
// The app points Meta here by itself: its own Meta app at start-up (metaWebhook.server.ts), and a merchant's own
// Meta app when they connect it (ownMeta.server.ts).
import { clearAccountIssue, isAccountError, recordAccountIssue } from "../lib/whatsapp/accountHealth.server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { META_APP_SECRET, getConnection, isVerifyToken } from "../lib/whatsapp/config.server";
import { getSettings } from "../lib/core/settings.server";
import { decrypt } from "../lib/core/crypto.server";
import { paymentLink, suggestedProducts } from "../lib/shopify/shopifyOrders.server";
import { runOrderAction } from "../lib/shopify/orderActions.server";
import { parseButtonPayload, phoneForms, verifyMetaSignature, type ReplyAction } from "../lib/core/logic";
import { handleCustomerMessage, type Inbound } from "../lib/whatsapp/selfService.server";
import { recordInbound, sendChat } from "../lib/whatsapp/inbox.server";
import { askForOffers } from "../lib/whatsapp/offers.server";
import { onTemplateStatus } from "../lib/whatsapp/appTemplates.server";
import { logJob } from "../lib/core/platform.server";

// GET: Meta's one-time subscription check.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("hub.mode") === "subscribe" && isVerifyToken(url.searchParams.get("hub.verify_token"))) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
};

const STATUS_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3 };

const REPLY: Record<ReplyAction, { tag: string; text: (order: string) => string }> = {
  confirm: {
    tag: "Confirmed",
    text: (o) => `Thank you! Your order ${o} is confirmed. We will message you when it ships.`,
  },
  cancel: {
    tag: "Cancelled",
    text: (o) => `We have received your request to cancel order ${o}. The store will process it shortly.`,
  },
  change: {
    tag: "Agent needed",
    text: (o) =>
      `Thanks! Our team will message you here shortly about order ${o}.`,
  },
  good: { tag: "Happy", text: () => "Thank you, we're so glad you liked it!" },
  bad: { tag: "Unhappy", text: () => "We're sorry to hear that. Please tell us what went wrong and our team will help." },
};

type Value = {
  metadata?: { phone_number_id?: string };
  statuses?: {
    id: string;
    status: string;
    timestamp?: string; // unix seconds
    errors?: { code?: number; title?: string; message?: string }[];
    pricing?: { billable?: boolean; category?: string; type?: string };
  }[];
  messages?: (Inbound & { id?: string; button?: { payload?: string; text?: string } })[];
  // message_template_status_update
  event?: string;
  message_template_name?: string;
  message_template_language?: string;
  reason?: string | null;
};

type Owner = { shop: string; wabaId: string; phoneNumberId: string };

/**
 * Who signed the event. "app" = our own Meta app, trusted for every store. Otherwise the stores whose own Meta app
 * signed it: those events may only touch that store's account, number and messages. null = nobody we know.
 */
async function signedBy(raw: string, header: string | null, wabaIds: string[]): Promise<"app" | Owner[] | null> {
  if (verifyMetaSignature(raw, header, META_APP_SECRET)) return "app";
  if (!header || !wabaIds.length) return null;
  const rows = await db.wabaConnection.findMany({ where: { wabaId: { in: wabaIds }, appSecret: { not: null } } });
  const owners = rows.filter((c) => verifyMetaSignature(raw, header, decrypt(c.appSecret!)));
  return owners.length ? owners : null;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const raw = await request.text();
  let body: { entry?: { id?: string; changes?: { field?: string; value?: Value }[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  const signer = await signedBy(raw, request.headers.get("x-hub-signature-256"), entries.slice(0, 50).map((e) => String(e?.id ?? "")));
  if (!signer) return new Response("Invalid signature", { status: 401 });

  for (const entry of entries) {
    for (const change of entry.changes ?? []) {
      const value: Value = change.value ?? {};
      const numberId = value.metadata?.phone_number_id;
      let only: string | undefined; // the one store this event may touch
      if (signer !== "app") {
        const mine = signer.filter((o) => o.wabaId === String(entry.id ?? ""));
        only = mine.find((o) => o.phoneNumberId === numberId)?.shop;
        if (!mine.length || (!only && change.field !== "message_template_status_update")) continue;
      }
      // A failure in one item must not 500 the whole batch, or Meta redelivers everything.
      const logFail = (what: string) => (e: unknown) => {
        console.error(`[whatsapp] ${what}`, e);
        logJob("meta_webhook", false, String((e as Error)?.message ?? e));
      };
      if (change.field === "message_template_status_update" && value.message_template_name && value.event) {
        // entry.id is the WhatsApp Business Account the template belongs to.
        await onTemplateStatus(String(entry.id ?? ""), value.message_template_name, value.message_template_language ?? "en", value.event, value.reason)
          .catch(logFail("template status"));
        continue;
      }
      for (const s of value.statuses ?? []) await handleStatus(s, numberId, only).catch(logFail("status"));
      for (const m of value.messages ?? []) {
        await handleInbound(m, numberId, only).catch(logFail("reply"));
      }
    }
  }
  // Always 200 quickly, or Meta keeps retrying.
  return new Response("OK");
};

async function handleStatus(s: NonNullable<Value["statuses"]>[number], phoneNumberId?: string, only?: string) {
  await db.chatMessage.updateMany({ where: { wamid: s.id, shop: only }, data: { status: s.status } });
  // Something reached the customer: any account-level issue on this number is over.
  if (phoneNumberId && (s.status === "delivered" || s.status === "read")) await clearAccountIssue(phoneNumberId);
  const msg = await db.message.findUnique({ where: { wamid: s.id } });
  if (!msg || (only && msg.shop !== only)) return;
  // Delivery times and Meta's charge for the Logs (each report can arrive out of order).
  const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
  const details = {
    ...(s.status === "delivered" && !msg.deliveredAt ? { deliveredAt: at } : {}),
    ...(s.status === "read" && !msg.readAt ? { readAt: at, ...(msg.deliveredAt ? {} : { deliveredAt: at }) } : {}),
    ...(s.pricing ? { billable: s.pricing.billable ?? null, pricingCategory: s.pricing.category ?? null, pricingType: s.pricing.type ?? null } : {}),
  };
  if (Object.keys(details).length) await db.message.update({ where: { id: msg.id }, data: details });
  if (s.status === "failed") {
    const err = s.errors?.[0];
    const text = err?.message || err?.title || "Failed";
    // A whole-account problem (e.g. Meta billing): hold sending from this number and warn merchant and Ops.
    if (phoneNumberId && isAccountError(err?.code)) await recordAccountIssue(phoneNumberId, err!.code!, text);
    // Reports can arrive out of order: a message already delivered or read stays that way.
    if (msg.status === "delivered" || msg.status === "read") return;
    await db.message.update({
      where: { id: msg.id },
      data: { status: "failed", lastError: text, lastErrorCode: err?.code ?? null },
    });
  } else if ((STATUS_RANK[s.status] ?? 0) > (STATUS_RANK[msg.status] ?? 0)) {
    await db.message.update({ where: { id: msg.id }, data: { status: s.status } });
  }
}

/** Their next message is for the team (inbox), so hold back the self-service menu for a while. */
function holdMenu(shop: string, phone: string, orderId: string | null) {
  const id = `${shop}:${phone}`;
  const data = { orderId, menuSentAt: new Date(Date.now() + 2 * 3_600_000) };
  return db.chat.upsert({ where: { id }, create: { id, shop, phone, ...data }, update: data });
}

/** Answer to a button tapped after the order's question was settled (answered differently, or the time ran out). */
const LATE: Record<string, (order: string) => string> = {
  confirm: (o) => `Order ${o} is already confirmed. Our team will read this and message you here.`,
  cancel: (o) => `We already have your request to cancel order ${o}. Our team will read this and message you here.`,
  store_cancelled: (o) => `Order ${o} was cancelled by the store. Our team will read this and message you here.`,
  no_reply: (o) => `Thanks for your reply! The time to answer for order ${o} had already passed, so our team will check it and message you here.`,
};

async function handleInbound(m: NonNullable<Value["messages"]>[number], phoneNumberId?: string, only?: string) {
  if (m.type !== "button") return handleCustomerMessage(m, phoneNumberId); // text, menu buttons, STOP

  // Tap on a template quick-reply button (COD Confirm / Cancel / Talk to agent).
  const parsed = m.button?.payload ? parseButtonPayload(m.button.payload) : null;
  // A library template's button ("Stop promotions", "Shop now") carries only its text: the same as typing it.
  if (!parsed) return handleCustomerMessage({ ...m, type: "text", text: { body: m.button?.text ?? "" } }, phoneNumberId);
  const msg = await db.message.findUnique({ where: { id: parsed.messageId } });
  if (!msg || (only && msg.shop !== only) || !phoneForms(m.from).includes(msg.toPhone)) return; // unknown, or not theirs
  // A redelivered webhook: already handled.
  if (!(await recordInbound(msg.shop, msg.toPhone, m.button?.text ?? parsed.action, m.id))) return;

  const { action } = parsed;
  if (msg.reply === action) return; // tapped the same button again
  if (msg.reply && msg.reply !== "change") {
    // Settled already. Changing their mind (or answering too late) needs a person, so tell the team and the customer.
    const late = LATE[msg.reply];
    if (!late || action === "good" || action === "bad") return;
    await runOrderAction(msg, { tag: REPLY.change.tag, cancelNote: null });
    await holdMenu(msg.shop, msg.toPhone, msg.orderId);
    const conn = await getConnection(msg.shop);
    if (conn) await sendChat(msg.shop, conn, msg.toPhone, late(msg.orderName ?? ""));
    return;
  }

  // Claim the answer atomically: a second tap at the same moment must not tag, cancel or reply again.
  // "Talk to agent" doesn't settle the order: the customer can still confirm or cancel afterwards.
  const claimed = await db.message.updateMany({ where: { id: msg.id, reply: msg.reply }, data: { reply: action, repliedAt: new Date() } });
  if (claimed.count !== 1) return;
  const r = REPLY[action];

  const settings = await getSettings(msg.shop);
  const wantsCancel = action === "cancel" && settings.cancelOnNo;
  // Shopify refuses to cancel some orders (e.g. already paid or fulfilled), or can't be reached right now
  // (then it is tried again in the background); either way don't say it was cancelled.
  const done = await runOrderAction(msg, { tag: r.tag, cancelNote: wantsCancel ? "Customer cancelled via WhatsApp" : null });
  const cancels = wantsCancel && done.state === "done";
  if (action === "change" || action === "bad") await holdMenu(msg.shop, msg.toPhone, msg.orderId);

  // The customer just messaged us, so the free 24h window is open for a plain text reply.
  const conn = await getConnection(msg.shop);
  const text = cancels
    ? `No problem, we have cancelled order ${msg.orderName}. Reply any time if you change your mind.`
    : r.text(msg.orderName ?? "");
  if (!conn) return;
  if (action !== "confirm" || settings.thankYouReply) await sendChat(msg.shop, conn, msg.toPhone, text);

  // Prepaid offer after a COD confirmation.
  if (action === "confirm" && settings.payLinkOffer && msg.orderId) {
    const link = await paymentLink(msg.shop, msg.orderId);
    if (link) await sendChat(msg.shop, conn, msg.toPhone, `Prefer to pay now and skip cash on delivery? You can pay securely here: ${link}`);
  }
  // Once per customer: "Would you like to get offers here?" (Yes / No thanks). Stores without Shopify Plus have
  // no checkout checkbox, so this is how their customers sign up for campaigns and cart reminders.
  if (action === "confirm") await askForOffers(msg.shop, conn, msg.toPhone, msg.orderId);
  // Happy customer: review link and a few products.
  if (action === "good") {
    const lines = settings.reviewUrl ? [`We'd love a review: ${settings.reviewUrl}`] : [];
    if (settings.crossSell) {
      const products = await suggestedProducts(msg.shop);
      if (products.length) lines.push("You might also like:", ...products.map((p) => `${p.title}: ${p.onlineStoreUrl}`));
    }
    if (lines.length) await sendChat(msg.shop, conn, msg.toPhone, lines.join("\n"));
  }
}
