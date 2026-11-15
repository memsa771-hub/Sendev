// Tracking added after fulfilling: put it into the shipping update if that hasn't gone out yet.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

type Payload = { order_id: number; tracking_company?: string | null; tracking_number?: string | null; tracking_url?: string | null };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const f = payload as Payload;
  const tracking = f.tracking_url || f.tracking_number;
  if (!tracking) return new Response();
  const msg = await db.message.findFirst({ where: { shop, orderId: `gid://shopify/Order/${f.order_id}`, type: "order_shipped", status: "queued" } });
  if (msg) {
    const params = JSON.parse(msg.params) as string[];
    params[3] = f.tracking_company || params[3];
    params[4] = tracking;
    await db.message.update({ where: { id: msg.id }, data: { params: JSON.stringify(params) } });
  }
  return new Response();
};
