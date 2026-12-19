import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { enqueue, INVALID_PHONE, processQueue, PRIORITY } from "../lib/whatsapp/queue.server";
import { getShopName } from "../lib/shopify/shop.server";
import { fulfilledRuleOrder, runRules } from "../lib/jobs/automation.server";
import { getSettings } from "../lib/core/settings.server";
import { hasFeature } from "../lib/billing/plans.server";

// Shipping update when the merchant fulfils an order. No courier or tracking details are sent.
type FulfillmentPayload = { order_id: number };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const f = payload as FulfillmentPayload;
  const orderId = `gid://shopify/Order/${f.order_id}`;

  // We only message customers we already confirmed (we have their number and consent context).
  const confirmation = await db.message.findFirst({
    where: { shop, orderId, type: { in: ["order_confirmation", "cod_order_verification"] } },
  });
  // No confirmation, or only a Failed record because the order's phone number isn't valid: nothing to send to.
  if (!confirmation || (confirmation.status === "failed" && confirmation.lastError === INVALID_PHONE)) return new Response();

  const storeName = await getShopName(shop, admin);
  await enqueue({
    shop,
    orderId,
    orderName: confirmation.orderName ?? "",
    template: "order_shipped",
    priority: PRIORITY.shipping,
    toPhone: confirmation.toPhone,
    customerName: confirmation.customerName ?? "there",
    params: [confirmation.customerName ?? "there", confirmation.orderName ?? "", storeName],
    city: confirmation.city,
    dependsOnId: confirmation.id, // never overtake the confirmation
  });

  // "Order fulfilled" automation rules. A second fulfilment of the same order doesn't resend (one message per rule and order).
  if (!(await getSettings(shop)).suspended && (await hasFeature(shop, "automations"))) {
    const o = await fulfilledRuleOrder(shop, orderId, storeName).catch(() => null);
    if (o) await runRules(shop, "order_fulfilled", o).catch((e) => console.error("[rules]", e));
  }

  processQueue().catch((e) => console.error("[whatsapp] queue error", e));
  return new Response();
};
