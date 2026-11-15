// Courier tracking events on a fulfillment. We message the customer when it is out for delivery and when delivered.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { enqueue, processQueue, PRIORITY } from "../whatsapp/queue.server";
import { getShopName } from "../whatsapp/shop.server";
import { getSettings } from "../whatsapp/settings.server";
import { hasFeature } from "../whatsapp/plans.server";

type FulfillmentEventPayload = { order_id: number; status?: string | null };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const e = payload as FulfillmentEventPayload;
  const settings = await getSettings(shop);
  if (e.status !== "delivered" && e.status !== "out_for_delivery" && !(e.status === "delayed" && settings.ruleCourierDelay && (await hasFeature(shop, "automations")))) return new Response();
  const orderId = `gid://shopify/Order/${e.order_id}`;

  const confirmation = await db.message.findFirst({
    where: { shop, orderId, type: { in: ["order_confirmation", "cod_order_verification"] } },
  });
  if (!confirmation) return new Response();
  const shipped = await db.message.findFirst({ where: { shop, orderId, type: "order_shipped" } });

  const name = confirmation.customerName ?? "there";
  await enqueue({
    shop,
    orderId,
    orderName: confirmation.orderName ?? "",
    template: e.status === "delivered" ? "order_delivered" : e.status === "delayed" ? "delivery_delay" : "order_out_for_delivery",
    priority: PRIORITY.shipping,
    toPhone: confirmation.toPhone,
    customerName: name,
    params: [name, confirmation.orderName ?? "", await getShopName(shop, admin)],
    locale: confirmation.locale,
    dependsOnId: (shipped ?? confirmation).id, // never overtake the shipping update or confirmation
  });

  processQueue().catch((err) => console.error("[whatsapp] queue error", err));
  return new Response();
};
