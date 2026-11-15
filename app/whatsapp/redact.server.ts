import db from "../db.server";

/** Deletes everything the app stores for a shop (shop/redact, or the ops console's manual redaction). */
export async function redactShop(shop: string) {
  await db.$transaction([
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
