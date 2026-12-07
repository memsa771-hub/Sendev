// Meta (WhatsApp Cloud API) webhook: delivery statuses, customer replies and template review results.
// Configure in Meta: Callback URL = <app url>/webhooks/whatsapp, Verify token = WHATSAPP_WEBHOOK_VERIFY_TOKEN,
// and subscribe to the "messages" and "message_template_status_update" fields.
import { clearAccountIssue, isAccountError, recordAccountIssue } from "../lib/whatsapp/accountHealth.server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { META_APP_SECRET, WEBHOOK_VERIFY_TOKEN, getConnection } from "../lib/whatsapp/config.server";
import { getSettings } from "../lib/core/settings.server";
import { cancelOrder, paymentLink, suggestedProducts, tagOrder } from "../lib/shopify/shopifyOrders.server";
import { parseButtonPayload, verifyMetaSignature, type ReplyAction } from "../lib/core/logic";
import { handleCustomerMessage, type Inbound } from "../lib/whatsapp/selfService.server";
import { recordInbound, sendChat } from "../lib/whatsapp/inbox.server";
import { onTemplateStatus } from "../lib/whatsapp/appTemplates.server";
import { logJob } from "../lib/core/platform.server";

// GET: Meta's one-time subscription check.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (
    url.searchParams.get("hub.mode") === "subscribe" &&
    WEBHOOK_VERIFY_TOKEN &&
    url.searchParams.get("hub.verify_token") === WEBHOOK_VERIFY_TOKEN
  ) {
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

export const action = async ({ request }: ActionFunctionArgs) => {
  const raw = await request.text();
  if (!verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), META_APP_SECRET)) {
    return new Response("Invalid signature", { status: 401 });
  }
  const body = JSON.parse(raw);

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value: Value = change.value ?? {};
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
      for (const s of value.statuses ?? []) await handleStatus(s, value.metadata?.phone_number_id).catch(logFail("status"));
      for (const m of value.messages ?? []) {
        await handleInbound(m, value.metadata?.phone_number_id).catch(logFail("reply"));
      }
    }
  }
  // Always 200 quickly, or Meta keeps retrying.
  return new Response("OK");
};

async function handleStatus(s: NonNullable<Value["statuses"]>[number], phoneNumberId?: string) {
  await db.chatMessage.updateMany({ where: { wamid: s.id }, data: { status: s.status } });
  // Something reached the customer: any account-level issue on this number is over.
  if (phoneNumberId && (s.status === "delivered" || s.status === "read")) await clearAccountIssue(phoneNumberId);
  const msg = await db.message.findUnique({ where: { wamid: s.id } });
  if (!msg) return;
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

async function handleInbound(m: NonNullable<Value["messages"]>[number], phoneNumberId?: string) {
  if (m.type !== "button" || !m.button?.payload) return handleCustomerMessage(m, phoneNumberId); // text, menu buttons, STOP

  // Tap on a template quick-reply button (COD Confirm / Cancel / Talk to agent).
  const parsed = parseButtonPayload(m.button.payload);
  if (!parsed) return;
  const msg = await db.message.findUnique({ where: { id: parsed.messageId } });
  if (!msg || msg.toPhone !== m.from) return; // unknown, or not theirs
  await recordInbound(msg.shop, m.from, m.button.text ?? parsed.action, m.id);

  // Claim the answer atomically: a second tap (or a redelivered webhook) must not tag, cancel or reply again.
  const claimed = await db.message.updateMany({ where: { id: msg.id, reply: null }, data: { reply: parsed.action, repliedAt: new Date() } });
  if (claimed.count !== 1) return; // already answered
  const r = REPLY[parsed.action];

  const settings = await getSettings(msg.shop);
  let cancels = parsed.action === "cancel" && settings.cancelOnNo;
  if (msg.orderId) {
    await tagOrder(msg.shop, msg.orderId, [r.tag]);
    // Shopify refuses to cancel some orders (e.g. already paid or fulfilled); then don't say it was cancelled.
    if (cancels) cancels = (await cancelOrder(msg.shop, msg.orderId, "Customer cancelled via WhatsApp")).ok;
  }
  if (parsed.action === "change" || parsed.action === "bad") {
    // Their next message is for the team (inbox), so hold back the self-service menu for a while.
    const id = `${msg.shop}:${m.from}`;
    await db.chat.upsert({
      where: { id },
      create: { id, shop: msg.shop, phone: m.from, orderId: msg.orderId, menuSentAt: new Date(Date.now() + 2 * 3_600_000) },
      update: { orderId: msg.orderId, menuSentAt: new Date(Date.now() + 2 * 3_600_000) },
    });
  }

  // The customer just messaged us, so the free 24h window is open for a plain text reply.
  const conn = await getConnection(msg.shop);
  const text = cancels
    ? `No problem, we have cancelled order ${msg.orderName}. Reply any time if you change your mind.`
    : r.text(msg.orderName ?? "");
  if (!conn) return;
  await sendChat(msg.shop, conn, msg.toPhone, text);

  // Prepaid offer after a COD confirmation.
  if (parsed.action === "confirm" && settings.payLinkOffer && msg.orderId) {
    const link = await paymentLink(msg.shop, msg.orderId);
    if (link) await sendChat(msg.shop, conn, msg.toPhone, `Prefer to pay now and skip cash on delivery? You can pay securely here: ${link}`);
  }
  // Happy customer: review link and a few products.
  if (parsed.action === "good") {
    const lines = settings.reviewUrl ? [`We'd love a review: ${settings.reviewUrl}`] : [];
    if (settings.crossSell) {
      const products = await suggestedProducts(msg.shop);
      if (products.length) lines.push("You might also like:", ...products.map((p) => `${p.title}: ${p.onlineStoreUrl}`));
    }
    if (lines.length) await sendChat(msg.shop, conn, msg.toPhone, lines.join("\n"));
  }
}
