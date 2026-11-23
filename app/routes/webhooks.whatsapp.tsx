// Meta (WhatsApp Cloud API) webhook: delivery statuses, customer replies and template review results.
// Configure in Meta: Callback URL = <app url>/webhooks/whatsapp, Verify token = WHATSAPP_WEBHOOK_VERIFY_TOKEN,
// and subscribe to the "messages" and "message_template_status_update" fields.
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { META_APP_SECRET, WEBHOOK_VERIFY_TOKEN, getConnection } from "../whatsapp/config.server";
import { getSettings } from "../whatsapp/settings.server";
import { cancelOrder, paymentLink, suggestedProducts, tagOrder } from "../whatsapp/shopifyOrders.server";
import { parseButtonPayload, verifyMetaSignature, type ReplyAction } from "../whatsapp/logic";
import { handleCustomerMessage, type Inbound } from "../whatsapp/selfService.server";
import { recordInbound, sendChat } from "../whatsapp/inbox.server";
import { onTemplateStatus } from "../whatsapp/templateVersions.server";
import { logJob } from "../whatsapp/platform.server";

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
    tag: "WA-Confirmed",
    text: (o) => `Thank you! Your order ${o} is confirmed. We will message you when it ships.`,
  },
  cancel: {
    tag: "WA-Cancel-Requested",
    text: (o) => `We have received your request to cancel order ${o}. The store will process it shortly.`,
  },
  change: {
    tag: "WA-Change-Requested",
    text: (o) =>
      `No problem. Please reply here with what you would like to change for order ${o} (for example address, size or phone number). Our team will get back to you.`,
  },
  good: { tag: "WA-Review-Good", text: () => "Thank you, we're so glad you liked it!" },
  bad: { tag: "WA-Review-Bad", text: () => "We're sorry to hear that. Please tell us what went wrong and our team will help." },
};

type Value = {
  metadata?: { phone_number_id?: string };
  statuses?: {
    id: string;
    status: string;
    timestamp?: string; // unix seconds
    errors?: { title?: string; message?: string }[];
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
      if (change.field === "message_template_status_update" && value.message_template_name && value.event) {
        await onTemplateStatus(value.message_template_name, value.message_template_language ?? "en", value.event, value.reason);
        continue;
      }
      for (const s of value.statuses ?? []) await handleStatus(s);
      for (const m of value.messages ?? []) {
        await handleInbound(m, value.metadata?.phone_number_id).catch((e) => {
          console.error("[whatsapp] reply", e);
          logJob("meta_webhook", false, String((e as Error)?.message ?? e));
        });
      }
    }
  }
  // Always 200 quickly, or Meta keeps retrying.
  return new Response("OK");
};

async function handleStatus(s: NonNullable<Value["statuses"]>[number]) {
  await db.chatMessage.updateMany({ where: { wamid: s.id }, data: { status: s.status } });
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
    await db.message.update({
      where: { id: msg.id },
      data: { status: "failed", lastError: err?.message || err?.title || "Failed" },
    });
  } else if ((STATUS_RANK[s.status] ?? 0) > (STATUS_RANK[msg.status] ?? 0)) {
    await db.message.update({ where: { id: msg.id }, data: { status: s.status } });
  }
}

async function handleInbound(m: NonNullable<Value["messages"]>[number], phoneNumberId?: string) {
  if (m.type !== "button" || !m.button?.payload) return handleCustomerMessage(m, phoneNumberId); // text, menu buttons, STOP

  // Tap on a template quick-reply button (COD Yes / No / Change).
  const parsed = parseButtonPayload(m.button.payload);
  if (!parsed) return;
  const msg = await db.message.findUnique({ where: { id: parsed.messageId } });
  if (!msg || msg.toPhone !== m.from) return; // unknown, or not theirs
  await recordInbound(msg.shop, m.from, m.button.text ?? parsed.action, m.id);
  if (msg.reply) return; // already answered

  await db.message.update({ where: { id: msg.id }, data: { reply: parsed.action, repliedAt: new Date() } });
  const r = REPLY[parsed.action];

  const settings = await getSettings(msg.shop);
  const cancels = parsed.action === "cancel" && settings.cancelOnNo;
  if (msg.orderId) {
    await tagOrder(msg.shop, msg.orderId, [r.tag]);
    if (cancels) await cancelOrder(msg.shop, msg.orderId, "Customer cancelled via WhatsApp");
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
