// WhatsApp marketing consent. Shopify's own customer consent field is the main record;
// our ConsentLog adds the audit trail (when, where) and covers customers Shopify can't update.
import db from "../../db.server";
import { normalizePhone } from "../core/logic";
import { logJob } from "../core/platform.server";
import { addCustomerPhone, orderCustomer, setWhatsAppConsent, setWhatsAppConsentFor } from "../shopify/shopifyOrders.server";

/** The customer's last word to us was STOP (or they were unsubscribed). */
export async function optedOut(shop: string, phone: string) {
  const last = await db.consentLog.findFirst({ where: { shop, phone }, orderBy: { createdAt: "desc" } });
  return last?.event === "opt_out";
}

/** May we send Marketing templates (campaigns, cart reminders) to this number? */
export async function canMarket(shop: string, phone: string, shopifyState?: string | null) {
  if (shopifyState === "UNSUBSCRIBED") return false;
  const last = await db.consentLog.findFirst({ where: { shop, phone }, orderBy: { createdAt: "desc" } });
  if (last?.event === "opt_out") return false;
  return shopifyState === "SUBSCRIBED" || last?.event === "opt_in";
}

/**
 * The Shopify customer behind an order, and their WhatsApp offers status for this number. Shopify keeps the status
 * on the customer's default phone: when the order was messaged on another number, that status says nothing about it.
 */
async function customerFor(shop: string, orderId: string | null, phone: string) {
  if (!orderId?.startsWith("gid://shopify/Order/")) return null;
  const c = await orderCustomer(shop, orderId).catch(() => null);
  if (!c) return null;
  const same = normalizePhone(c.phone) === phone;
  // A customer with no phone of their own (COD buyers often only have one on the address) can be given this one.
  return { id: same || !c.phone ? c.id : null, state: same ? c.state : null, needsPhone: !c.phone };
}

/** canMarket for a message about an order: Shopify's status of the order's customer counts too (same number only). */
export async function canMarketOrder(shop: string, phone: string, orderId: string | null) {
  return canMarket(shop, phone, (await customerFor(shop, orderId, phone))?.state);
}

/** Checkbox ticked at checkout: log it and mark the customer subscribed in Shopify. */
export async function recordCheckoutOptIn(shop: string, phone: string, customerId: string | null, orderId: string, orderName: string, copyShown: string | null) {
  const dup = await db.consentLog.findFirst({ where: { shop, phone, orderId, event: "opt_in" } });
  if (dup) return;
  await db.consentLog.create({ data: { shop, phone, customerId, orderId, orderName, event: "opt_in", source: "checkout", channel: "whatsapp", copyShown, sourceUrl: `https://${shop}/checkout` } });
  if (customerId) await setWhatsAppConsent(shop, customerId, "SUBSCRIBED");
}

/** The customer's most recent order with this store (the one our messages were about), and its Shopify customer. */
async function latestOrder(shop: string, phone: string) {
  const last = await db.message.findFirst({
    where: { shop, toPhone: phone, orderId: { startsWith: "gid://shopify/Order/" } },
    orderBy: { createdAt: "desc" },
    select: { orderId: true, orderName: true },
  });
  return { orderId: last?.orderId ?? null, orderName: last?.orderName ?? null, customer: await customerFor(shop, last?.orderId ?? null, phone) };
}

/** Can this number get offers right now, counting Shopify's status for it? */
export async function canMarketPhone(shop: string, phone: string) {
  return canMarket(shop, phone, (await latestOrder(shop, phone)).customer?.state);
}

/** Shopify can't be reached: our own log already holds the choice, so the app follows it anyway. */
const logShopifyFailure = (shop: string) => (e: unknown) => logJob("whatsapp_consent", false, `${shop}: ${(e as Error)?.message ?? e}`);

/**
 * The customer agreed on WhatsApp itself: tapped "Yes, send offers", or sent START after an earlier STOP.
 * Logged with the words they answered to, and the customer is marked subscribed in Shopify. Without a customer
 * on the order for this number, the customer with this phone in Shopify is used, if there is one.
 */
export async function recordWhatsAppOptIn(shop: string, phone: string, source: "whatsapp_button" | "whatsapp_start", copyShown: string) {
  const o = await latestOrder(shop, phone);
  await db.consentLog.create({
    data: { shop, phone, customerId: o.customer?.id ?? null, orderId: o.orderId, orderName: o.orderName, event: "opt_in", source, channel: "whatsapp", copyShown },
  });
  await syncShopify(shop, phone, "SUBSCRIBED", o.customer).catch(logShopifyFailure(shop));
}

/**
 * Mirrors a WhatsApp opt-in or STOP on the Shopify customer. Shopify keeps the status on the customer's phone,
 * so a customer without one first gets the number they messaged us from.
 */
async function syncShopify(shop: string, phone: string, state: "SUBSCRIBED" | "UNSUBSCRIBED", c: { id: string | null; needsPhone: boolean } | null) {
  if (c?.id && c.needsPhone) {
    if (!(await addCustomerPhone(shop, c.id, phone))) throw new Error("Shopify didn't accept the phone number for this customer");
    await setWhatsAppConsent(shop, c.id, state);
    return;
  }
  await setWhatsAppConsentFor(shop, phone, state, c?.id);
}

/** STOP: no more offers. Our own record and queue first: they must hold even when Shopify can't be reached. */
export async function recordWhatsAppOptOut(shop: string, phone: string) {
  await db.consentLog.create({ data: { shop, phone, event: "opt_out", source: "whatsapp_stop", channel: "whatsapp" } });
  await db.message.updateMany({
    where: { shop, toPhone: phone, status: "queued", OR: [{ type: { startsWith: "campaign:" } }, { type: { startsWith: "cart_" } }, { type: { startsWith: "rule:" }, pricingCategory: "marketing" }] },
    data: { status: "cancelled", lastError: "Not sent: the customer opted out of WhatsApp marketing" },
  });
  await db.checkout.updateMany({ where: { shop, phone, status: "open" }, data: { status: "skipped" } });
  const o = await latestOrder(shop, phone);
  await syncShopify(shop, phone, "UNSUBSCRIBED", o.customer).catch(logShopifyFailure(shop));
}

/**
 * Should we ask this customer whether they want offers? Only when they have never told us either way
 * (no opt-in or opt-out on record, here or in Shopify), so a STOP is never questioned.
 */
export async function neverAnswered(shop: string, phone: string, orderId: string | null) {
  if (await db.consentLog.findFirst({ where: { shop, phone }, select: { id: true } })) return false;
  const state = (await customerFor(shop, orderId, phone))?.state;
  return state !== "SUBSCRIBED" && state !== "UNSUBSCRIBED";
}
