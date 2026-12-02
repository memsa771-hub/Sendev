// Conversation list for the Inbox.
import db from "../../db.server";
import { WINDOW_MS } from "./inbox.server";

export async function listConversations(shop: string, take = 50) {
  const latest = await db.chatMessage.groupBy({
    by: ["phone"], where: { shop }, _max: { createdAt: true }, orderBy: { _max: { createdAt: "desc" } }, take,
  });
  const phones = latest.map((l) => l.phone);
  const [lastMsgs, names, lastIn] = await Promise.all([
    Promise.all(phones.map((p) => db.chatMessage.findFirst({ where: { shop, phone: p }, orderBy: { createdAt: "desc" } }))),
    db.message.findMany({ where: { shop, toPhone: { in: phones } }, orderBy: { createdAt: "desc" }, select: { toPhone: true, customerName: true, orderName: true } }),
    db.chatMessage.groupBy({ by: ["phone"], where: { shop, phone: { in: phones }, direction: "in" }, _max: { createdAt: true } }),
  ]);
  return phones.map((p, i) => {
    const who = names.find((n) => n.toPhone === p);
    const inAt = lastIn.find((x) => x.phone === p)?._max.createdAt;
    return {
      phone: p,
      name: who?.customerName ?? `+${p}`,
      order: who?.orderName ?? null,
      preview: lastMsgs[i]?.text ?? "",
      at: lastMsgs[i]?.createdAt.toISOString() ?? "",
      waiting: lastMsgs[i]?.direction === "in",
      waitingMinutes: lastMsgs[i]?.direction === "in" ? Math.round((Date.now() - lastMsgs[i]!.createdAt.getTime()) / 60_000) : 0,
      open: !!inAt && Date.now() - inAt.getTime() < WINDOW_MS,
    };
  });
}
