// Team inbox storage: every free-form message in or out is kept per (shop, phone).
import db from "../../db.server";
import { getConnection, type Connection } from "./config.server";
import { sendText } from "./cloudApi.server";

/** Meta only allows free-form replies within 24 hours of the customer's last message. */
export const WINDOW_MS = 24 * 3_600_000;

/** Saves a customer message. Returns false when Meta redelivered one we already have (same wamid). */
export async function recordInbound(shop: string, phone: string, text: string, wamid?: string) {
  return db.chatMessage.create({ data: { shop, phone, direction: "in", text, wamid } }).then(
    () => true,
    (e) => {
      if ((e as { code?: string })?.code === "P2002") return false;
      throw e;
    },
  );
}

/** Sends a free-form text and logs it to the inbox. `author` = staff name, or null for automatic replies. */
export async function sendChat(shop: string, conn: Connection, phone: string, text: string, author: string | null = null) {
  const wamid = await sendText(conn, phone, text);
  await db.chatMessage.create({ data: { shop, phone, direction: "out", text, author, wamid, status: "sent" } });
  return wamid;
}

export async function lastInboundAt(shop: string, phone: string) {
  const m = await db.chatMessage.findFirst({ where: { shop, phone, direction: "in" }, orderBy: { createdAt: "desc" } });
  return m?.createdAt ?? null;
}

/** Staff reply from the inbox; refused outside the 24h window. */
export async function staffReply(shop: string, phone: string, text: string, author: string) {
  const last = await lastInboundAt(shop, phone);
  if (!last || Date.now() - last.getTime() > WINDOW_MS) {
    return { ok: false, message: "The 24-hour reply window is closed. WhatsApp only allows approved templates now." };
  }
  const conn = await getConnection(shop);
  if (!conn) return { ok: false, message: "WhatsApp is not connected." };
  try {
    await sendChat(shop, conn, phone, text, author);
  } catch (e) {
    return { ok: false, message: `WhatsApp didn't accept the message: ${(e as Error).message}` };
  }
  return { ok: true, message: "Sent" };
}
