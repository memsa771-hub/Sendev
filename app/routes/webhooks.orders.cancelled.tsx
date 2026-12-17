// An order was cancelled in Shopify: stop chasing the customer about it.
import type { ActionFunctionArgs } from "react-router";
import { verifiedWebhook } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await verifiedWebhook(request);
  const orderId = (payload as unknown as { admin_graphql_api_id: string }).admin_graphql_api_id;
  await db.message.updateMany({ where: { shop, orderId, status: "queued" }, data: { status: "cancelled", lastError: "Order cancelled in Shopify" } });
  await db.message.updateMany({ where: { shop, orderId, type: "cod_order_verification", reply: null }, data: { reply: "store_cancelled", repliedAt: new Date() } });
  return new Response();
};
