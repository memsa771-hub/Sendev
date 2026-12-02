// Programmatic access: GET with "Authorization: Bearer <key>" returns this shop's latest messages.
import type { LoaderFunctionArgs } from "react-router";
import db from "../db.server";
import { shopForKey } from "../lib/core/apikeys.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const key = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const shop = key ? await shopForKey(key) : null;
  if (!shop) return Response.json({ error: "Invalid API key" }, { status: 401 });
  const rows = await db.message.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, orderName: true, type: true, status: true, createdAt: true, sentAt: true },
  });
  return Response.json({ messages: rows });
};
