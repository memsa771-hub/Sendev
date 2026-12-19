// Signing up for offers on WhatsApp itself, so stores without Shopify Plus (no checkout checkbox) can still
// collect consent: a one-time "Do you want offers?" question after a COD confirmation, and the START keyword.
// Both are plain chat messages inside the 24-hour window the customer just opened, so Meta doesn't charge for them.
import db from "../../db.server";
import { unauthenticated } from "../../shopify.server";
import { getSettings } from "../core/settings.server";
import { OFFERS_NO, OFFERS_YES } from "../core/logic";
import { logJob } from "../core/platform.server";
import { getShopName } from "../shopify/shop.server";
import { sendButtons } from "./cloudApi.server";
import type { Connection } from "./config.server";
import { canMarketPhone, neverAnswered, recordWhatsAppOptIn } from "./consent.server";
import { sendChat } from "./inbox.server";

async function storeName(shop: string) {
  return getShopName(shop, (await unauthenticated.admin(shop)).admin);
}

/** The exact question, kept with the customer's answer as proof of what they agreed to. */
export const offersQuestion = (store: string) =>
  `Would you like to get offers and news from ${store} here on WhatsApp? You can reply STOP at any time to unsubscribe.`;

async function sendQuestion(shop: string, conn: Connection, phone: string) {
  const text = offersQuestion(await storeName(shop));
  const wamid = await sendButtons(conn, phone, text, [
    { id: OFFERS_YES, title: "Yes, send offers" },
    { id: OFFERS_NO, title: "No thanks" },
  ]);
  await db.chatMessage.create({ data: { shop, phone, direction: "out", text, wamid, status: "sent" } });
}

/**
 * After a customer confirms their order: ask once whether they want offers. Skipped when the store switched it off,
 * or the customer already said yes or no anywhere (checkout, Shopify, STOP, or this question). Never throws: the
 * order confirmation it follows is already done.
 */
export async function askForOffers(shop: string, conn: Connection, phone: string, orderId: string | null) {
  const id = `${shop}:${phone}`;
  let claimed = false;
  try {
    const s = await getSettings(shop);
    if (!s.askOffers || s.suspended) return;
    if (!(await neverAnswered(shop, phone, orderId))) return;
    // Claim the question first: two confirmations at the same moment must not ask twice.
    await db.chat.upsert({ where: { id }, create: { id, shop, phone }, update: {} });
    claimed = (await db.chat.updateMany({ where: { id, offersAskedAt: null }, data: { offersAskedAt: new Date() } })).count === 1;
    if (!claimed) return;
    await sendQuestion(shop, conn, phone);
  } catch (e) {
    // Not asked after all: free the question for the customer's next confirmation.
    if (claimed) await db.chat.update({ where: { id }, data: { offersAskedAt: null } }).catch(() => {});
    await logJob("offers_question", false, `${shop}: ${(e as Error)?.message ?? e}`);
  }
}

/** The customer tapped "Yes, send offers" or "No thanks". */
export async function answerOffers(shop: string, conn: Connection, phone: string, yes: boolean) {
  const store = await storeName(shop);
  if (!yes) {
    await sendChat(shop, conn, phone, "No problem. You'll only get messages about your orders from us.");
    return;
  }
  // A second tap on an old question: they are signed up already, so nothing new to record.
  if (await canMarketPhone(shop, phone)) {
    await sendChat(shop, conn, phone, `You're already signed up for offers from ${store}. Reply STOP at any time to unsubscribe.`);
    return;
  }
  await recordWhatsAppOptIn(shop, phone, "whatsapp_button", offersQuestion(store));
  await sendChat(shop, conn, phone, `Thanks! You'll get offers from ${store} here. Reply STOP at any time to unsubscribe.`);
}

/**
 * The customer sent START (or "subscribe"). After an earlier STOP that is a clear request to get offers again.
 * Anyone else gets the Yes / No question, so what they agreed to is always an explicit answer to known wording.
 */
export async function startOffers(shop: string, conn: Connection, phone: string, text: string) {
  if (await canMarketPhone(shop, phone)) {
    await sendChat(shop, conn, phone, `You're already signed up for offers from ${await storeName(shop)}. Reply STOP at any time to unsubscribe.`);
    return;
  }
  const last = await db.consentLog.findFirst({ where: { shop, phone }, orderBy: { createdAt: "desc" }, select: { event: true } });
  if (last?.event !== "opt_out") return sendQuestion(shop, conn, phone);
  await recordWhatsAppOptIn(shop, phone, "whatsapp_start", `Customer sent "${text.slice(0, 40)}" on WhatsApp after unsubscribing`);
  await sendChat(shop, conn, phone, `You're signed up again! You'll get offers from ${await storeName(shop)} here. Reply STOP at any time to unsubscribe.`);
}
