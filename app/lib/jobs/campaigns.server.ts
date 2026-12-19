// Data for the Campaigns pages.
import db from "../../db.server";
/** Sent / read / failed counts per campaign. */
export async function campaignStats(shop: string, ids: string[]) {
  const rows = await db.message.groupBy({ by: ["campaignId", "status"], where: { shop, campaignId: { in: ids } }, _count: true });
  const count = (id: string, st: string[]) => rows.filter((r) => r.campaignId === id && st.includes(r.status)).reduce((a, r) => a + r._count, 0);
  return (id: string) => ({
    queued: count(id, ["queued", "processing"]),
    sent: count(id, ["sent", "delivered", "read"]),
    delivered: count(id, ["delivered", "read"]),
    read: count(id, ["read"]),
    failed: count(id, ["failed"]),
  });
}

/**
 * Stops a campaign that is already sending: customers it hasn't reached yet don't get it. Messages already sent
 * stay sent. Returns false when there is nothing left to stop.
 */
export async function stopCampaign(shop: string, id: string) {
  const r = await db.campaign.updateMany({ where: { id, shop, status: { in: ["sending", "sent"] } }, data: { status: "stopped" } });
  if (r.count !== 1) return false;
  await cancelUnsent(shop, id);
  // Customers it reached (or was sending to) when it stopped.
  const recipients = await db.message.count({ where: { shop, campaignId: id, status: { not: "cancelled" } } });
  await db.campaign.update({ where: { id }, data: { recipients } });
  return true;
}

/** Messages of a stopped campaign that haven't gone out yet. */
export function cancelUnsent(shop: string, id: string) {
  return db.message.updateMany({ where: { shop, campaignId: id, status: "queued" }, data: { status: "cancelled", lastError: "Not sent: the campaign was stopped" } });
}
