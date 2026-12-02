import db from "../../db.server";

/**
 * Deletes everything the app stores for a shop (shop/redact, or the ops console's manual redaction).
 * Kept on purpose: PlanPurchase, BillingEvent and AuditLog (our own billing and security records; they
 * hold the shop domain and amounts, no customer data).
 */
export async function redactShop(shop: string) {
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
    db.aiWallet.deleteMany({ where: { shop } }),
    db.billingPlan.deleteMany({ where: { shop } }),
    db.wabaConnection.deleteMany({ where: { shop } }),
    db.session.deleteMany({ where: { shop } }),
  ]);
}
