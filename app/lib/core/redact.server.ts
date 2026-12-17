import db from "../../db.server";
import { disconnectOwn } from "../whatsapp/ownMeta.server";

/**
 * Deletes everything the app stores for a shop (shop/redact, or the ops console's manual redaction).
 * Kept on purpose: PlanPurchase, BillingEvent and AuditLog (our own billing and security records; they
 * hold the shop domain and amounts, no customer data). BillingPlan and AiWallet are kept too, stripped to
 * the dates and counters, so a reinstall doesn't restart the free trial or the free AI questions.
 */
export async function redactShop(shop: string) {
  await disconnectOwn(shop); // also tells Meta to stop sending this number's events here
  await db.$transaction([
    db.campaignOrder.deleteMany({ where: { shop } }),
    db.shopApiKey.deleteMany({ where: { shop } }),
    db.automationRule.deleteMany({ where: { shop } }),
    db.inboxSeat.deleteMany({ where: { shop } }),
    db.planQuote.deleteMany({ where: { shop } }),
    db.message.deleteMany({ where: { shop } }),
    db.checkout.deleteMany({ where: { shop } }),
    db.campaign.deleteMany({ where: { shop } }),
    db.chat.deleteMany({ where: { shop } }),
    db.chatMessage.deleteMany({ where: { shop } }),
    db.consentLog.deleteMany({ where: { shop } }),
    db.shopSettings.deleteMany({ where: { shop } }),
    db.settingsAudit.deleteMany({ where: { shop } }),
    db.dataExport.deleteMany({ where: { shop } }),
    db.aiLog.deleteMany({ where: { shop } }),
    db.aiDigest.deleteMany({ where: { shop } }),
    db.aiWallet.updateMany({ where: { shop }, data: { apiKeyEnc: null, provider: null } }),
    db.billingPlan.updateMany({ where: { shop }, data: { city: null, quality: null, subscriptionId: null } }),
    db.session.deleteMany({ where: { shop } }),
  ]);
}
