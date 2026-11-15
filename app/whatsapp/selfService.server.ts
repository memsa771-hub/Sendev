// Customer-initiated chat: STOP opt-out, verification codes, and a self-service menu
// (track, return, change address, reorder) answered from live Shopify data.
// Uses WhatsApp list and text messages, which are free inside the 24h window the customer just opened.
import db from "../db.server";
import { getConnection } from "./config.server";
import { sendList, sendMessage } from "./cloudApi.server";
import { flowMessage } from "./flows.server";
import { recordInbound, sendChat } from "./inbox.server";
import { OPT_OUT, otpCode, otpExpired, parseSelfServiceId } from "./logic";
import { hasFeature } from "./plans.server";
import { getSettings } from "./settings.server";
import {
  getOrder,
  reorderLink,
  requestReturn,
  returnableItems,
  tagOrder,
  unsubscribeWhatsApp,
  updateShippingAddress,
  addAddressRequest,
  type OrderStatus,
} from "./shopifyOrders.server";

export type Inbound = {
  id?: string;
  type: string;
  from: string;
  text?: { body?: string };
  interactive?: { type?: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string }; nfm_reply?: { response_json?: string } };
};

const MENU_EVERY_MS = 30 * 60_000;

const RETURN_REASONS: [string, string][] = [
  ["SIZE_TOO_SMALL", "Too small"],
  ["SIZE_TOO_LARGE", "Too large"],
  ["DEFECTIVE", "Damaged or faulty"],
  ["WRONG_ITEM", "Wrong item received"],
  ["NOT_AS_DESCRIBED", "Not as described"],
  ["COLOR", "Colour"],
  ["UNWANTED", "Changed my mind"],
  ["OTHER", "Other"],
];

/**
 * Which shop a customer message belongs to: the shop that owns the receiving number,
 * else the shop that last messaged this customer, else the only installed shop (shared test number).
 */
export async function resolveShop(phoneNumberId: string | undefined, from: string) {
  if (phoneNumberId) {
    const conn = await db.wabaConnection.findUnique({ where: { phoneNumberId } });
    if (conn) return conn.shop;
  }
  const last = await db.message.findFirst({ where: { toPhone: from }, orderBy: { createdAt: "desc" } });
  if (last) return last.shop;
  const shops = await db.session.findMany({ where: { isOnline: false }, select: { shop: true }, distinct: ["shop"] });
  return shops.length === 1 ? shops[0].shop : null;
}

export async function handleCustomerMessage(m: Inbound, phoneNumberId?: string) {
  const shop = await resolveShop(phoneNumberId, m.from);
  if (!shop) return;
  const text = m.text?.body?.trim() ?? "";
  const pickedRow = m.interactive?.list_reply ?? m.interactive?.button_reply;
  await recordInbound(shop, m.from, m.type === "text" ? text : pickedRow?.title ?? `[${m.type}]`, m.id);

  const conn = await getConnection(shop);
  if (!conn) return;
  const reply = (t: string) => sendChat(shop, conn, m.from, t);

  // STOP: opt out of marketing in Shopify itself (the consent checked before every campaign and cart reminder).
  if (m.type === "text" && OPT_OUT.test(text)) {
    await unsubscribeWhatsApp(shop, m.from);
    await db.consentLog.create({ data: { shop, phone: m.from, event: "opt_out", source: "whatsapp_stop" } });
    await db.message.updateMany({
      where: { shop, toPhone: m.from, status: "queued", OR: [{ type: { startsWith: "campaign:" } }, { type: { startsWith: "cart_" } }] },
      data: { status: "cancelled" },
    });
    await db.checkout.updateMany({ where: { shop, phone: m.from, status: "open" }, data: { status: "skipped" } });
    await reply("You're unsubscribed. You won't get offers or cart reminders from us here. Order updates still arrive as usual.");
    return;
  }

  // Verification code for a high-risk COD order.
  if (m.type === "text" && /^\d{6}$/.test(text)) {
    const pending = await db.message.findFirst({
      where: { shop, toPhone: m.from, type: "cod_order_verification", templateName: "cod_otp", reply: null, params: JSON.stringify([text]) },
    });
    if (pending && otpExpired(pending.sentAt, new Date())) {
      // Send a fresh code on the same message; the old one stops matching.
      await db.message.update({
        where: { id: pending.id },
        data: { params: JSON.stringify([otpCode()]), status: "queued", wamid: null, availableAt: new Date() },
      });
      await reply("That code has expired. We're sending you a new one now.");
      return;
    }
    if (pending) {
      await db.message.update({ where: { id: pending.id }, data: { reply: "confirm", repliedAt: new Date() } });
      if (pending.orderId) await tagOrder(shop, pending.orderId, ["WA-Confirmed", "WA-OTP-Verified"]);
      await reply(`Thank you! Your order ${pending.orderName} is verified and confirmed.`);
      return;
    }
  }

  const last = await db.message.findFirst({
    where: { shop, toPhone: m.from, orderId: { startsWith: "gid://shopify/Order/" } },
    orderBy: { createdAt: "desc" },
  });
  if (!last?.orderId) return; // no order to help with: the message waits in the team inbox
  const chatId = `${shop}:${m.from}`;
  let chat = await db.chat.findUnique({ where: { id: chatId } });
  // A step left unfinished for 30 minutes, or "menu" / "cancel", starts over with the menu.
  const restart = m.type === "text" && /^(menu|cancel|start|back|hi|hello|help)$/i.test(text);
  if (chat?.awaiting && (restart || Date.now() - chat.updatedAt.getTime() > 30 * 60_000)) {
    chat = await db.chat.update({ where: { id: chatId }, data: { awaiting: null, data: null, ...(restart ? { menuSentAt: null } : {}) } });
  } else if (restart && chat?.menuSentAt) {
    chat = await db.chat.update({ where: { id: chatId }, data: { menuSentAt: null } });
  }
  const s = await getSettings(shop);
  if (s.suspended || s.killSelfService || !(await hasFeature(shop, "selfservice"))) return;
  const setChat = (data: { orderId?: string; awaiting: string | null; data?: string | null }) =>
    db.chat.upsert({ where: { id: chatId }, create: { id: chatId, shop, phone: m.from, ...data }, update: data });

  // A WhatsApp Flow form was submitted. The flow token carries the order.
  if (m.interactive?.nfm_reply?.response_json) {
    const r = JSON.parse(m.interactive.nfm_reply.response_json) as { flow_token?: string; flow?: string; item?: string; reason?: string; note?: string; street?: string; city?: string };
    const orderId = r.flow_token?.split("|")[0];
    if (!orderId?.startsWith("gid://shopify/Order/")) return;
    if (r.flow === "returns" && r.item && r.reason) {
      const ok = await requestReturn(shop, orderId, `gid://shopify/FulfillmentLineItem/${r.item}`, r.reason);
      if (r.note) await addAddressRequest(shop, orderId, `Return note: ${r.note}`);
      return reply(ok ? "Your return request is in. The store will review it and message you here." : "Sorry, this item can't be returned from here. Our team will get back to you.");
    }
    if (r.flow === "address" && r.street && r.city) {
      const order = await getOrder(shop, orderId);
      if (!order || order.cancelledAt || order.displayFulfillmentStatus !== "UNFULFILLED") return reply("This order has already moved on, so the address can't be changed now.");
      const ok = await updateShippingAddress(shop, orderId, r.street, r.city);
      if (ok) return reply(`Done. Order ${order.name} will now be delivered to: ${r.street}, ${r.city}.`);
      await addAddressRequest(shop, orderId, `${r.street}, ${r.city}`);
      return reply("Thanks! We've sent your new address to the store.");
    }
    return;
  }

  // A return item or reason was chosen.
  if (pickedRow?.id.startsWith("ss:ri:") && chat?.orderId) {
    await setChat({ awaiting: "return_reason", data: pickedRow.id.slice(6) });
    await sendList(conn, m.from, "Why are you returning this item?", "Choose a reason", RETURN_REASONS.map(([id, title]) => ({ id: `ss:rr:${id}`, title })));
    return;
  }
  if (pickedRow?.id.startsWith("ss:rr:") && chat?.awaiting === "return_reason" && chat.orderId && chat.data) {
    const ok = await requestReturn(shop, chat.orderId, `gid://shopify/FulfillmentLineItem/${chat.data}`, pickedRow.id.slice(6));
    await setChat({ awaiting: null, data: null });
    return reply(ok ? "Your return request is in. The store will review it and message you here." : "Sorry, this item can't be returned from here. Our team will get back to you.");
  }

  // Menu choice.
  const picked = pickedRow && parseSelfServiceId(pickedRow.id);
  if (picked) {
    const order = await getOrder(shop, picked.orderId);
    if (!order) return reply("Sorry, we couldn't find that order. The store team will get back to you.");
    const flows = JSON.parse(s.flowIds) as { tracking?: string; returns?: string; address?: string };
    const token = `${picked.orderId}|${Date.now()}`;
    if (picked.action === "track" && s.ssTracking) {
      if (!flows.tracking) return reply(trackingText(order));
      const lines = trackingText(order).split("\n");
      await sendMessage(conn, flowMessage(m.from, flows.tracking, token, `Tap to see the status of order ${order.name}.`, "View status", "TRACK", { order: order.name, status: lines[0], tracking: lines.slice(1).join(" ") || "Not available yet" }));
      return;
    }
    if (picked.action === "reorder" && s.ssReorder) {
      const link = await reorderLink(shop, picked.orderId);
      return reply(link ? `Here is your cart with the same items as order ${order.name}:\n${link}` : "Sorry, those items aren't available to reorder right now.");
    }
    if (picked.action === "return" && s.ssReturns) {
      const items = await returnableItems(shop, picked.orderId);
      if (!items.length) {
        return reply(`Order ${order.name} has no items that can be returned right now. Items can be returned after they ship and within the store's return policy.`);
      }
      if (flows.returns) {
        await sendMessage(conn, flowMessage(m.from, flows.returns, token, `Tap to start a return for order ${order.name}.`, "Start return", "RETURN", { order: order.name, items: items.slice(0, 20).map((i) => ({ id: i.id.split("/").pop(), title: i.title })) }));
        return;
      }
      await setChat({ orderId: picked.orderId, awaiting: null, data: null });
      await sendList(conn, m.from, `Which item from order ${order.name} would you like to return?`, "Choose an item",
        items.map((i) => ({ id: `ss:ri:${i.id.split("/").pop()}`, title: i.title })));
      return;
    }
    if (picked.action === "address" && s.ssAddress) {
      if (order.cancelledAt || order.displayFulfillmentStatus !== "UNFULFILLED") {
        return reply(`Order ${order.name} has already been ${order.cancelledAt ? "cancelled" : "shipped"}, so the address can't be changed now.`);
      }
      if (flows.address) {
        await sendMessage(conn, flowMessage(m.from, flows.address, token, `Tap to change the address for order ${order.name}.`, "Change address", "ADDRESS", { order: order.name }));
        return;
      }
      await setChat({ orderId: picked.orderId, awaiting: "address_street", data: null });
      return reply(`What is the new street address for order ${order.name}? (house, street and area)\nReply MENU to start again.`);
    }
    return;
  }

  // Address change, step by step.
  if (m.type === "text" && chat?.awaiting === "address_street" && text) {
    await setChat({ awaiting: "address_city", data: text });
    return reply("And which city? (Reply MENU to start again.)");
  }
  if (m.type === "text" && chat?.awaiting === "address_city" && chat.orderId && chat.data && text) {
    const order = await getOrder(shop, chat.orderId);
    await setChat({ awaiting: null, data: null });
    if (!order || order.cancelledAt || order.displayFulfillmentStatus !== "UNFULFILLED") {
      return reply("This order has already moved on, so the address can't be changed now. Our team will get back to you.");
    }
    const ok = await updateShippingAddress(shop, chat.orderId, chat.data, text);
    if (ok) return reply(`Done. Order ${order.name} will now be delivered to: ${chat.data}, ${text}.`);
    await addAddressRequest(shop, chat.orderId, `${chat.data}, ${text}`);
    return reply("Thanks! We've sent your new address to the store, and they'll update the order before it ships.");
  }

  // Any other message: offer the menu (at most every 30 minutes, so normal chat isn't spammed).
  if (m.type !== "text") return;
  const rows = [
    s.ssTracking && { id: `ss:track:${last.orderId}`, title: "Track my order" },
    s.ssReturns && { id: `ss:return:${last.orderId}`, title: "Start a return" },
    s.ssAddress && { id: `ss:address:${last.orderId}`, title: "Change address" },
    s.ssReorder && { id: `ss:reorder:${last.orderId}`, title: "Order again" },
  ].filter(Boolean) as { id: string; title: string }[];
  if (!rows.length) return;
  // menuSentAt may be in the future: after "Change order" the team answers, not the bot.
  if (chat?.menuSentAt && Date.now() - chat.menuSentAt.getTime() < MENU_EVERY_MS) return;
  await db.chat.upsert({
    where: { id: chatId },
    create: { id: chatId, shop, phone: m.from, orderId: last.orderId, menuSentAt: new Date() },
    update: { orderId: last.orderId, menuSentAt: new Date() },
  });
  const menuText = `Hi! How can we help with order ${last.orderName}? You can also just type your question and our team will reply. Send MENU any time to see these options again.`;
  const wamid = await sendList(conn, m.from, menuText, "See options", rows);
  await db.chatMessage.create({ data: { shop, phone: m.from, direction: "out", text: menuText, wamid, status: "sent" } });
}

const STATUS_TEXT: Record<string, string> = {
  UNFULFILLED: "is being prepared",
  SCHEDULED: "is being prepared",
  ON_HOLD: "is on hold",
  IN_PROGRESS: "is being packed",
  PENDING_FULFILLMENT: "is being packed",
  OPEN: "is being prepared",
  PARTIALLY_FULFILLED: "has partly shipped",
  FULFILLED: "has shipped",
  RESTOCKED: "was returned",
};

export function trackingText(o: OrderStatus) {
  if (o.cancelledAt) return `Order ${o.name} was cancelled.`;
  const lines = [`Order ${o.name} ${STATUS_TEXT[o.displayFulfillmentStatus] ?? "is being processed"}.`];
  for (const t of o.fulfillments.flatMap((f) => f.trackingInfo)) {
    lines.push([t.company, t.number].filter(Boolean).join(" ") + (t.url ? `: ${t.url}` : ""));
  }
  lines.push(`Order page: ${o.statusPageUrl}`);
  return lines.filter(Boolean).join("\n");
}
