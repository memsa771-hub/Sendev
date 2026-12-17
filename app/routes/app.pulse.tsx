// A tiny "did anything change?" check for the pages that refresh themselves. They ask this every few seconds and
// reload their data only when the answer changes, instead of reloading the whole page's data each time.
import { createHash } from "node:crypto";
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const { shop } = session;
  const recent = { shop, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } };
  const state = await Promise.all([
    db.message.groupBy({ by: ["status"], where: recent, _count: true, _max: { createdAt: true, sentAt: true, repliedAt: true, deliveredAt: true, readAt: true }, orderBy: { status: "asc" } }),
    db.chatMessage.groupBy({ by: ["status"], where: recent, _count: true, _max: { createdAt: true }, orderBy: { status: "asc" } }),
    db.campaign.groupBy({ by: ["status"], where: { shop }, _count: true, _sum: { revenue: true, recipients: true }, orderBy: { status: "asc" } }),
    db.chat.aggregate({ where: { shop }, _max: { updatedAt: true } }),
  ]);
  return Response.json({ v: createHash("sha1").update(JSON.stringify(state)).digest("hex") }, { headers: { "Cache-Control": "no-store" } });
};
