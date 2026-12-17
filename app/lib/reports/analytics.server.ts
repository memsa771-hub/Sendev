// Shop-scoped numbers for the Analytics page and AI Command. Aggregates only: never names or phone numbers.
import db from "../../db.server";

const since = (days: number, offsetDays = 0) => new Date(Date.now() - (days + offsetDays) * 86_400_000);
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const REACHED = ["sent", "delivered", "read"];
type Range = { gte: Date; lt?: Date };
const range = (days: number, offsetDays = 0): Range => ({ gte: since(days, offsetDays), ...(offsetDays ? { lt: since(0, offsetDays) } : {}) });

const category = (type: string) =>
  type.startsWith("campaign:") || type.startsWith("cart_") ? "marketing" : type === "cod_order_verification" ? "utility or authentication" : "utility";

/**
 * Rates for a set of messages. "sent" counts every message Meta accepted (it has a wamid), including ones Meta
 * reported as failed later, so delivery can't look better than it is. Failed % is over every message we tried
 * to send (accepted by Meta + refused before reaching it), so it never passes 100%.
 */
function rates(all: { status: string; _count: number }[], accepted: { status: string; _count: number }[]) {
  const n = (rows: typeof all, st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((a, r) => a + r._count, 0);
  const sent = n(accepted, [...REACHED, "failed"]);
  const failed = n(all, ["failed"]);
  const attempted = sent + (failed - n(accepted, ["failed"]));
  const delivered = n(all, ["delivered", "read"]);
  const read = n(all, ["read"]);
  return { sent, delivered, read, failed, deliveryRate: pct(delivered, sent), readRate: pct(read, sent), failedRate: pct(failed, attempted) };
}

export async function whatsappFunnel(shop: string, days: number, offsetDays = 0) {
  const where = { shop, createdAt: range(days, offsetDays) };
  const [rows, accepted] = await Promise.all([
    db.message.groupBy({ by: ["type", "status"], where, _count: true }),
    db.message.groupBy({ by: ["type", "status"], where: { ...where, wamid: { not: null } }, _count: true }),
  ]);
  const byCategory: Record<string, number> = {};
  for (const r of rows.filter((x) => REACHED.includes(x.status))) byCategory[category(r.type)] = (byCategory[category(r.type)] ?? 0) + r._count;
  return { ...rates(rows, accepted), byCategory };
}

/** Message-type groups shown in Analytics, in display order. */
export const MESSAGE_GROUPS = [
  ["confirmation", "Order confirmation"],
  ["cod", "COD verification"],
  ["shipping", "Shipping & delivery"],
  ["cart", "Cart recovery"],
  ["campaign", "Campaigns"],
  ["other", "Other (reviews, follow-ups, digest)"],
] as const;
type MessageGroup = (typeof MESSAGE_GROUPS)[number][0];

export function messageGroup(type: string): MessageGroup {
  if (type === "order_confirmation") return "confirmation";
  if (type === "cod_order_verification") return "cod";
  if (type === "order_shipped") return "shipping";
  if (type.startsWith("cart_")) return "cart";
  if (type.startsWith("campaign:")) return "campaign";
  return "other";
}

/** Sent, delivered, read, failed and replied per message type, with rates over messages that reached Meta. */
export async function byMessageType(shop: string, days: number, offsetDays = 0) {
  const where = { shop, createdAt: range(days, offsetDays) };
  const [rows, accepted, replies] = await Promise.all([
    db.message.groupBy({ by: ["type", "status"], where, _count: true }),
    db.message.groupBy({ by: ["type", "status"], where: { ...where, wamid: { not: null } }, _count: true }),
    db.message.groupBy({ by: ["type"], where: { ...where, reply: { not: null } }, _count: true }),
  ]);
  return MESSAGE_GROUPS.map(([key, label]) => {
    const r = rates(rows.filter((x) => messageGroup(x.type) === key), accepted.filter((x) => messageGroup(x.type) === key));
    const sent = r.sent;
    const replied = replies.filter((x) => messageGroup(x.type) === key).reduce((a, x) => a + x._count, 0);
    return {
      key, label, sent, failed: r.failed,
      deliveryRate: r.deliveryRate, readRate: r.readRate,
      // Only COD verification records a button reply on the message itself.
      replyRate: key === "cod" ? pct(replied, sent) : null,
    };
  });
}

export async function codOutcomes(shop: string, days: number, offsetDays = 0) {
  const rows = await db.message.findMany({
    where: { shop, type: "cod_order_verification", createdAt: range(days, offsetDays) },
    select: { reply: true, status: true, createdAt: true, firstSentAt: true, repliedAt: true },
  });
  const count = (r: string | null) => rows.filter((m) => m.reply === r).length;
  // Rates are over COD orders with an outcome (confirmed, cancelled, change, no reply). Orders still waiting
  // for an answer aren't "not confirmed" yet; they are counted separately. Same definition as the Dashboard.
  const decided = rows.filter((m) => m.reply && m.reply !== "store_cancelled").length;
  const answered = rows.filter((m) => m.repliedAt && ["confirm", "cancel", "change"].includes(m.reply ?? ""));
  const avg = answered.length ? answered.reduce((a, m) => a + (m.repliedAt!.getTime() - (m.firstSentAt ?? m.createdAt).getTime()), 0) / answered.length / 60_000 : 0;
  return {
    total: rows.length,
    confirmed: count("confirm"),
    cancelled: count("cancel"),
    changeRequested: count("change"),
    noReplyRtoRisk: count("no_reply"),
    waiting: rows.filter((m) => !m.reply && ["sent", "delivered", "read"].includes(m.status)).length,
    decided,
    confirmRate: pct(count("confirm"), decided),
    rtoRiskRate: pct(count("no_reply") + count("cancel"), decided),
    avgResponseMinutes: Math.round(avg),
  };
}

export async function cartRecovery(shop: string, days: number, offsetDays = 0) {
  const rows = await db.checkout.findMany({ where: { shop, abandonedAt: range(days, offsetDays) }, select: { status: true, total: true, currency: true, messagesSent: true } });
  const messaged = rows.filter((c) => c.messagesSent > 0);
  const recovered = rows.filter((c) => c.status === "recovered");
  return {
    abandoned: rows.length,
    messaged: messaged.length,
    recovered: recovered.length,
    recoveryRate: pct(recovered.length, messaged.length),
    revenueRecovered: Math.round(recovered.reduce((a, c) => a + c.total, 0) * 100) / 100,
    currency: rows[0]?.currency ?? "",
  };
}

export async function optIns(shop: string, days: number, offsetDays = 0) {
  const [rows, orders] = await Promise.all([
    db.consentLog.groupBy({ by: ["event"], where: { shop, createdAt: range(days, offsetDays) }, _count: true }),
    db.message.count({ where: { shop, type: { in: ["order_confirmation", "cod_order_verification"] }, createdAt: range(days, offsetDays) } }),
  ]);
  const n = (e: string) => rows.find((r) => r.event === e)?._count ?? 0;
  return { optIns: n("opt_in"), optOuts: n("opt_out"), orders, optInRate: pct(n("opt_in"), orders) };
}

export async function campaignPerformance(shop: string, days: number, name?: string) {
  const list = await db.campaign.findMany({
    where: { shop, createdAt: range(days), ...(name ? { name: { contains: name, mode: "insensitive" as const } } : {}) },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const where = { shop, campaignId: { in: list.map((c) => c.id) } };
  const [rows, accepted] = await Promise.all([
    db.message.groupBy({ by: ["campaignId", "status"], where, _count: true }),
    db.message.groupBy({ by: ["campaignId", "status"], where: { ...where, wamid: { not: null } }, _count: true }),
  ]);
  return list.map((c) => {
    const x = rates(rows.filter((r) => r.campaignId === c.id), accepted.filter((r) => r.campaignId === c.id));
    return { name: c.name, status: c.status, segment: c.segmentName, sent: x.sent, delivered: x.delivered, read: x.read, failed: x.failed };
  });
}

/** "YYYY-MM-DD" of a moment in a time zone. */
const dayIn = (tz: string, d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** Messages per day (store time zone): how many reached WhatsApp and how many were read. Oldest day first. */
export async function dailyMessages(shop: string, days: number, timeZone: string) {
  // Reached WhatsApp = Meta accepted it (it has a wamid), whatever happened after.
  const rows = await db.message.findMany({ where: { shop, createdAt: range(days), wamid: { not: null } }, select: { createdAt: true, status: true } });
  const out = Array.from({ length: days }, (_, i) => ({ day: dayIn(timeZone, new Date(Date.now() - (days - 1 - i) * 86_400_000)), sent: 0, read: 0 }));
  const at = new Map(out.map((d, i) => [d.day, i]));
  for (const m of rows) {
    const i = at.get(dayIn(timeZone, m.createdAt));
    if (i === undefined) continue;
    out[i].sent++;
    if (m.status === "read") out[i].read++;
  }
  return out;
}

/** Sent → delivered → read → replied, over messages Meta accepted in the period (incl. ones that failed later). */
export async function messageFunnel(shop: string, days: number) {
  const where = { shop, createdAt: range(days), wamid: { not: null } };
  const [sent, delivered, read, replied] = await Promise.all([
    db.message.count({ where }),
    db.message.count({ where: { ...where, status: { in: ["delivered", "read"] } } }),
    db.message.count({ where: { ...where, status: "read" } }),
    db.message.count({ where: { ...where, reply: { notIn: ["no_reply", "store_cancelled"] }, NOT: { reply: null } } }),
  ]);
  return { sent, delivered, read, replied };
}

/** Six 0-100 health scores (higher is better) for the WhatsApp spider chart. */
export function healthScores(x: {
  funnel: { deliveryRate: number; readRate: number };
  cod: { total: number; confirmed: number; cancelled: number; changeRequested: number; confirmRate: number };
  cart: { recoveryRate: number };
  opt: { optInRate: number };
}) {
  const answered = x.cod.confirmed + x.cod.cancelled + x.cod.changeRequested;
  const r = (n: number) => Math.round(Math.min(100, Math.max(0, n)));
  return [
    { key: "delivery", label: "Delivered", value: r(x.funnel.deliveryRate) },
    { key: "read", label: "Read", value: r(x.funnel.readRate) },
    { key: "reply", label: "COD replies", value: r(x.cod.total ? (answered / x.cod.total) * 100 : 0) },
    { key: "confirm", label: "COD confirmed", value: r(x.cod.confirmRate) },
    { key: "cart", label: "Carts recovered", value: r(x.cart.recoveryRate) },
    { key: "optin", label: "Offer sign-ups", value: r(x.opt.optInRate) },
  ];
}
