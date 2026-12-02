// The sent-message log with its Watix-style filters, shared by the Dashboard and Settings → WhatsApp.
// Filters come from the URL: range (+ from/to), order, receiver, type, status, page.
import type { Prisma } from "@prisma/client";
import db from "../../db.server";
import { formatDateTime, todayIn, zonedTimeToUtc } from "../core/time";
import { describeMessages, messageStatusWhere, messageTypeWhere } from "./logs.server";

const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const shiftDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const digits = (v: string | null) => (v ?? "").replace(/\D/g, "");

/** createdAt filter for the chosen range, whole days in store time. */
export function dateFilter(p: URLSearchParams, timeZone: string): Prisma.DateTimeFilter | undefined {
  const today = todayIn(timeZone);
  const r = p.get("range");
  const [from, to] =
    r === "today" ? [today, today]
      : r === "yesterday" ? [shiftDay(today, -1), shiftDay(today, -1)]
      : r === "7d" ? [shiftDay(today, -6), today]
      : r === "30d" ? [shiftDay(today, -29), today]
      : r === "month" ? [`${today.slice(0, 8)}01`, today]
      : r === "custom" ? [isDate(p.get("from")) ? p.get("from")! : null, isDate(p.get("to")) ? p.get("to")! : null]
      : [null, null];
  if (!from && !to) return undefined;
  return {
    ...(from ? { gte: zonedTimeToUtc(from, 0, 0, timeZone) } : {}),
    ...(to ? { lt: new Date(zonedTimeToUtc(to, 0, 0, timeZone).getTime() + 86_400_000) } : {}),
  };
}

export function messageWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.MessageWhereInput {
  const order = digits(p.get("order"));
  const who = (p.get("receiver") ?? "").trim();
  const createdAt = dateFilter(p, timeZone);
  return {
    shop,
    ...messageTypeWhere(p.get("type")),
    ...messageStatusWhere(p.get("status")),
    ...(order ? { orderName: { contains: order, mode: "insensitive" as const } } : {}),
    ...(who ? { OR: [{ customerName: { contains: who, mode: "insensitive" as const } }, ...(digits(who) ? [{ toPhone: { contains: digits(who) } }] : [])] } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

/** One page of the log, ready for the MessageLog component. */
export async function loadMessageLog(shop: string, p: URLSearchParams, timeZone: string, pageSize: number) {
  const page = Math.max(1, Number(p.get("page")) || 1);
  const where = messageWhere(shop, p, timeZone);
  const [rows, total] = await Promise.all([
    db.message.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    db.message.count({ where }),
  ]);
  const fmt = (d: string | null) => (d ? formatDateTime(d, timeZone) : null);
  const messages = (await describeMessages(shop, rows)).map((m) => ({
    ...m, at: fmt(m.createdAt), sent: fmt(m.sentAt), delivered: fmt(m.deliveredAt), read: fmt(m.readAt), replied: fmt(m.repliedAt),
  }));
  return { messages, total, page, pageSize, timeZone };
}

export type MessageLogData = Awaited<ReturnType<typeof loadMessageLog>>;
