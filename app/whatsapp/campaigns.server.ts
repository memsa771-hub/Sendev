// Data for the Campaigns pages.
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "./config.server";
import { campaignTemplateFit } from "./logic";
import { listTemplates } from "./metaTemplates";

export type MarketingTemplate = { key: string; name: string; language: string; hasName: boolean; body: string };

/** Approved Marketing templates that can go to a whole segment ({{1}} = first name at most). */
export async function marketingTemplates(shop: string): Promise<{ list: MarketingTemplate[]; error: string | null }> {
  const conn = await getConnection(shop);
  if (!conn) return { list: [], error: "Connect WhatsApp to load your Marketing templates." };
  try {
    const all = await listTemplates({ wabaId: conn.wabaId, accessToken: conn.accessToken, version: GRAPH_VERSION });
    const list = all.flatMap((t) => {
      const fit = t.status === "APPROVED" && t.category === "MARKETING" && campaignTemplateFit(t.components ?? []);
      if (!fit) return [];
      const body = t.components?.find((c) => c.type === "BODY")?.text ?? "";
      return [{ key: `${t.name}|${t.language}`, name: t.name, language: t.language, hasName: fit.hasName, body }];
    });
    return { list, error: null };
  } catch (e) {
    return { list: [], error: `Meta: ${(e as Error).message}` };
  }
}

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
