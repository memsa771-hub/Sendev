// Message log (Dashboard): every WhatsApp message with what was sent, to whom, when, and
// what happened to it. Covers the spec's message_log: order, template, category, status with
// delivered/read times, cost (from Meta's pricing on each delivery report) and the 24-hour window.
import type { Prisma } from "@prisma/client";
import db from "../../db.server";
import { GRAPH_VERSION, getConnection } from "../whatsapp/config.server";
import { getPhoneInfo } from "../whatsapp/cloudApi.server";
import { listTemplates, type MetaTemplate } from "../whatsapp/metaTemplates";
import { TEMPLATES } from "../whatsapp/templates";
import { WINDOW_MS } from "../whatsapp/inbox.server";

export { MESSAGE_STATUSES, MESSAGE_TYPES } from "./logFilters";
import { MESSAGE_STATUSES, REPLY_FILTERS } from "./logFilters";

export function messageTypeWhere(t: string | null): Prisma.MessageWhereInput {
  switch (t) {
    case "confirmation": return { type: "order_confirmation" };
    case "cod": return { type: "cod_order_verification" };
    case "shipping": return { type: { in: ["order_shipped", "order_out_for_delivery", "order_delivered", "delivery_delay"] } };
    case "cart": return { type: { startsWith: "cart_" } };
    case "campaign": return { type: { startsWith: "campaign:" } };
    case "review": return { type: "review_request" };
    case "rule": return { type: { startsWith: "rule:" } };
    default: return {};
  }
}

export function messageStatusWhere(s: string | null): Prisma.MessageWhereInput {
  if (!s) return {};
  if (s === "replied") return { reply: { not: null } };
  if (REPLY_FILTERS[s]) return { reply: { in: REPLY_FILTERS[s] } };
  // Sent / Delivered / Read: messages still without an answer (answered ones are under Replied and the answer chips).
  if (s === "sent" || s === "delivered" || s === "read") return { status: s, reply: null };
  return MESSAGE_STATUSES.some(([k]) => k === s) ? { status: s } : {};
}

const REPLY_LABEL: Record<string, string> = {
  confirm: "Confirm order", cancel: "Cancel order", change: "Talk to agent", no_reply: "No reply (auto-cancel)",
  good: "Loved it", bad: "Not happy", store_cancelled: "Order cancelled by the store",
};

/** The template text with its {{n}} values filled in, as the customer saw it. */
function fillTemplate(body: string, params: string[]) {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => params[Number(n) - 1] ?? `{{${n}}}`);
}

type Row = Awaited<ReturnType<typeof db.message.findMany>>[number];

/** Everything the Logs table and its detail row show, for one page of messages. */
export async function describeMessages(shop: string, rows: Row[]) {
  const conn = await getConnection(shop);
  const [meta, library, phone, campaigns, rules, inbound] = await Promise.all([
    conn ? listTemplates({ ...conn, version: GRAPH_VERSION }).catch(() => [] as MetaTemplate[]) : Promise.resolve([] as MetaTemplate[]),
    // Templates from the admin library (in case Meta's list is unavailable).
    db.libraryTemplate.findMany({ where: { name: { in: [...new Set(rows.map((r) => r.templateName))] } }, select: { name: true, language: true, body: true, buttons: true } }),
    conn ? getPhoneInfo(conn) : Promise.resolve(null),
    db.campaign.findMany({ where: { shop, id: { in: rows.filter((r) => r.type.startsWith("campaign:")).map((r) => r.type.slice(9)) } }, select: { id: true, name: true } }),
    db.automationRule.findMany({ where: { shop, id: { in: rows.filter((r) => r.type.startsWith("rule:")).map((r) => r.type.slice(5)) } }, select: { id: true, name: true } }),
    db.chatMessage.findMany({
      where: { shop, direction: "in", phone: { in: [...new Set(rows.map((r) => r.toPhone))] } },
      select: { phone: true, createdAt: true },
    }),
  ]);
  const local = Object.values(TEMPLATES) as { name: string; category: string; body: string; quickReplies?: string[] }[];
  const sender = phone?.display_phone_number ?? (conn ? `Number ${conn.phoneNumberId}` : "—");

  return rows.map((m) => {
    const params = safeParams(m.params);
    const metaT = meta.find((t) => t.name === m.templateName && t.language === m.language) ?? meta.find((t) => t.name === m.templateName);
    const lib = library.find((v) => v.name === m.templateName && v.language === m.language) ?? library.find((v) => v.name === m.templateName);
    const localT = local.find((t) => t.name === m.templateName);
    const body = metaT?.components?.find((c) => c.type === "BODY")?.text ?? lib?.body ?? localT?.body ?? null;
    const buttons = JSON.parse(lib?.buttons ?? "null") as string[] | null ?? localT?.quickReplies ?? metaT?.components?.find((c) => c.type === "BUTTONS")?.buttons?.map((b) => b.text) ?? [];
    const category = (m.pricingCategory ?? metaT?.category ?? localT?.category ?? (m.type.startsWith("campaign:") || m.type.startsWith("cart_") ? "MARKETING" : "UTILITY")).toLowerCase();
    const at = m.sentAt ?? m.createdAt;
    const windowOpen = inbound.some((c) => c.phone === m.toPhone && c.createdAt <= at && at.getTime() - c.createdAt.getTime() < WINDOW_MS);
    return {
      id: m.id,
      createdAt: m.createdAt.toISOString(),
      sentAt: m.sentAt?.toISOString() ?? null,
      deliveredAt: m.deliveredAt?.toISOString() ?? null,
      readAt: m.readAt?.toISOString() ?? null,
      repliedAt: m.repliedAt?.toISOString() ?? null,
      order: m.orderName && m.orderName.startsWith("#") ? m.orderName : null,
      type: typeLabel(m, campaigns, rules),
      template: m.templateName,
      language: m.language,
      category,
      sender,
      receiver: m.toPhone,
      customer: m.customerName,
      text: body ? fillTemplate(body, params) : params.length ? `${m.templateName}: ${params.join(" · ")}` : m.templateName,
      buttons,
      status: m.status,
      reply: m.reply ? REPLY_LABEL[m.reply] ?? m.reply : null,
      error: m.lastError,
      wamid: m.wamid,
      attempts: m.attempts,
      priority: m.priority,
      windowOpen,
      charge: chargeLabel(m, category, windowOpen),
      canResend: ["sent", "delivered", "read", "failed"].includes(m.status) && !m.reply,
    };
  });
}

function safeParams(raw: string) {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function typeLabel(m: Row, campaigns: { id: string; name: string }[], rules: { id: string; name: string }[]) {
  if (m.type === "order_confirmation") return "Order confirmation";
  if (m.type === "cod_order_verification") return m.templateName === "cod_otp" ? "COD verification code" : "COD verification";
  if (m.type === "order_shipped") return "Shipped";
  if (m.type === "order_out_for_delivery") return "Out for delivery (old)";
  if (m.type === "order_delivered") return "Delivered (old)";
  if (m.type === "delivery_delay") return "Delivery delay (old)";
  if (m.type === "review_request") return "Review request";
  if (m.type.startsWith("cart_")) return `Cart reminder ${m.type.slice(5)}`;
  if (m.type.startsWith("campaign:")) return `Campaign: ${campaigns.find((c) => c.id === m.type.slice(9))?.name ?? "deleted"}`;
  if (m.type.startsWith("rule:")) return `Rule: ${rules.find((r) => r.id === m.type.slice(5))?.name ?? "deleted"}`;
  return m.type;
}

/** Meta's charge from its delivery report when it has arrived, otherwise the expected one. */
function chargeLabel(m: Row, category: string, windowOpen: boolean) {
  if (m.billable === false) return m.pricingType === "free_customer_service" ? "Free (24-hour window)" : "Free";
  if (m.billable === true) return `Charged by Meta (${category})`;
  if (!m.sentAt) return "Not sent";
  const charged = category === "marketing" || category === "authentication" || !windowOpen;
  return `${charged ? `Charged by Meta (${category})` : "Free (24-hour window)"} · expected`;
}

/** One CSV of the given messages, with every column the Logs know. */
export function messagesCsv(rows: Awaited<ReturnType<typeof describeMessages>>) {
  const head = ["queued_at", "sent_at", "delivered_at", "read_at", "replied_at", "order", "type", "template", "language", "category", "sender", "receiver", "customer", "message", "status", "customer_response", "error", "charge", "inside_24h_window", "meta_message_id", "attempts"];
  const cell = (c: unknown) => `"${String(c ?? "").replace(/"/g, '""')}"`;
  return [head, ...rows.map((r) => [r.createdAt, r.sentAt, r.deliveredAt, r.readAt, r.repliedAt, r.order, r.type, r.template, r.language, r.category, r.sender, r.receiver, r.customer, r.text, r.status, r.reply, r.error, r.charge, r.windowOpen ? "yes" : "no", r.wamid, r.attempts])]
    .map((row) => row.map(cell).join(",")).join("\n");
}
