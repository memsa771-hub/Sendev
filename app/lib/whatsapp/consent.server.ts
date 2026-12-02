// WhatsApp marketing consent. Shopify's own customer consent field is the main record;
// our ConsentLog adds the audit trail (when, where) and covers customers Shopify can't update.
import db from "../../db.server";
import { setWhatsAppConsent } from "../shopify/shopifyOrders.server";

/** May we send Marketing templates (campaigns, cart reminders) to this number? */
export async function canMarket(shop: string, phone: string, shopifyState?: string | null) {
  if (shopifyState === "UNSUBSCRIBED") return false;
  const last = await db.consentLog.findFirst({ where: { shop, phone }, orderBy: { createdAt: "desc" } });
  if (last?.event === "opt_out") return false;
  return shopifyState === "SUBSCRIBED" || last?.event === "opt_in";
}

/** Checkbox ticked at checkout: log it and mark the customer subscribed in Shopify. */
export async function recordCheckoutOptIn(shop: string, phone: string, customerId: string | null, orderId: string, copyShown: string | null) {
  const dup = await db.consentLog.findFirst({ where: { shop, phone, orderId, event: "opt_in" } });
  if (dup) return;
  await db.consentLog.create({ data: { shop, phone, customerId, orderId, event: "opt_in", source: "checkout", channel: "whatsapp", copyShown, sourceUrl: `https://${shop}/checkout` } });
  if (customerId) await setWhatsAppConsent(shop, customerId, "SUBSCRIBED");
}
