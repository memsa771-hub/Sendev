import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { extractOrder, buttonPayload, type OrderPayload } from "../lib/core/logic";
import { tagOrder } from "../lib/shopify/shopifyOrders.server";
import { enqueue, INVALID_PHONE, logFailed, processQueue, PRIORITY } from "../lib/whatsapp/queue.server";
import { getShopName } from "../lib/shopify/shop.server";
import { getSettings } from "../lib/core/settings.server";
import { recordCheckoutOptIn } from "../lib/whatsapp/consent.server";
import { runRules } from "../lib/jobs/automation.server";
import { hasFeature } from "../lib/billing/plans.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const order = extractOrder(payload as OrderPayload);
  const settings = await getSettings(shop);

  // Opt-in from the checkout checkbox is recorded even if confirmations are off.
  if (order.optIn && order.phone) await recordCheckoutOptIn(shop, order.phone, order.customerId, order.orderId, order.orderName, order.optInCopy);

  // They ordered: a cart reminder still waiting to go out would only annoy them.
  if (order.phone) {
    await db.message.updateMany({ where: { shop, toPhone: order.phone, status: "queued", type: { startsWith: "cart_" } }, data: { status: "cancelled", lastError: "Not sent: the customer placed an order" } });
  }

  // Sales that follow a campaign within 7 days count towards that campaign.
  const amount = Number((payload as { current_total_price?: string }).current_total_price ?? 0);
  if (order.phone) {
    const sent = await db.message.findFirst({ where: { shop, toPhone: order.phone, campaignId: { not: null }, status: { in: ["sent", "delivered", "read"] }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, orderBy: { createdAt: "desc" } });
    if (sent?.campaignId) {
      // Counted once per order: the marker row's primary key makes a redelivered webhook a no-op.
      const counted = await db.campaignOrder
        .create({ data: { shop, orderId: order.orderId, campaignId: sent.campaignId, amount } })
        .then(() => true, () => false);
      if (counted) await db.campaign.update({ where: { id: sent.campaignId }, data: { revenue: { increment: amount } } });
    }
  }
  const automations = await hasFeature(shop, "automations");
  const vip = automations && settings.ruleVip && amount > settings.vipAmount;
  if (vip) {
    // Order and customer, so VIP customers can be found and targeted later (Customers, segments, campaigns).
    await tagOrder(shop, order.orderId, ["VIP"]).catch((e) => console.error("[vip] order tag", e));
    if (order.customerId) await tagOrder(shop, order.customerId, ["VIP"]).catch((e) => console.error("[vip] customer tag", e));
  }
  if (!settings.suspended && automations) {
    const tags = String((payload as { tags?: string }).tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
    runRules(shop, "order_created", { orderId: order.orderId, orderName: order.orderName, phone: order.phone, customerName: order.customerName, total: amount, tags, city: order.city, isCod: order.isCod, storeName: await getShopName(shop, admin) })
      .catch((e) => console.error("[rules]", e));
  }

  if (!settings.confirmEnabled || settings.killConfirm || settings.suspended) return new Response();
  const cod = order.isCod && settings.codVerify;
  const template = cod ? "cod_order_verification" : "order_confirmation";
  const storeName = await getShopName(shop, admin);
  const params = [order.customerName, order.orderName, storeName, order.total];

  if (!order.phone) {
    // A number was given but isn't valid: log it as Failed so the merchant sees why nothing was sent.
    if (order.rawPhone) {
      await logFailed({
        shop, orderId: order.orderId, orderName: order.orderName, template, priority: PRIORITY.confirmation,
        toPhone: order.rawPhone, customerName: order.customerName, params, error: INVALID_PHONE,
      });
    }
    return new Response();
  }

  await enqueue({
    shop,
    orderId: order.orderId,
    orderName: order.orderName,
    priority: PRIORITY.confirmation,
    toPhone: order.phone,
    customerName: order.customerName,
    params,
    template,
    city: order.city,
    ...(cod
      ? { buttons: (id: string) => [buttonPayload("confirm", id), buttonPayload("cancel", id), buttonPayload("change", id)] }
      : {}),
  });

  // Respond to Shopify right away; send in the background.
  processQueue().catch((e) => console.error("[whatsapp] queue error", e));
  return new Response();
};
