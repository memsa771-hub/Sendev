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
