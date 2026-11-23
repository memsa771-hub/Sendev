import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { extractOrder, buttonPayload, type OrderPayload } from "../whatsapp/logic";
import { tagOrder } from "../whatsapp/shopifyOrders.server";
import { enqueue, logFailed, processQueue, PRIORITY } from "../whatsapp/queue.server";
import { getShopName } from "../whatsapp/shop.server";
import { getSettings } from "../whatsapp/settings.server";
import { recordCheckoutOptIn } from "../whatsapp/consent.server";
import { runRules } from "../whatsapp/automation.server";
import { hasFeature } from "../whatsapp/plans.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const order = extractOrder(payload as OrderPayload);
  const settings = await getSettings(shop);

  // Opt-in from the checkout checkbox is recorded even if confirmations are off.
  if (order.optIn && order.phone) await recordCheckoutOptIn(shop, order.phone, order.customerId, order.orderId, order.optInCopy);

  // Sales that follow a campaign within 7 days count towards that campaign.
  const amount = Number((payload as { current_total_price?: string }).current_total_price ?? 0);
  if (order.phone) {
    const sent = await db.message.findFirst({ where: { shop, toPhone: order.phone, campaignId: { not: null }, status: { in: ["sent", "delivered", "read"] }, createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }, orderBy: { createdAt: "desc" } });
    if (sent?.campaignId) await db.campaign.update({ where: { id: sent.campaignId }, data: { revenue: { increment: amount } } });
  }
  const automations = await hasFeature(shop, "automations");
  const vip = automations && settings.ruleVip && amount > settings.vipAmount;
  if (vip) {
    // Order and customer, so VIP customers can be found and targeted later (Customers, segments, campaigns).
    await tagOrder(shop, order.orderId, ["VIP"]);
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
        toPhone: order.rawPhone, customerName: order.customerName, params, error: "Invalid phone number",
      });
    }
    return new Response();
  }

  // High-risk COD: Shopify needs a few seconds to finish its fraud check, so the message waits 20 seconds
  // and decides between the code and the buttons just before sending. Stored on the row, so restarts are safe.
  const riskCheck = cod && settings.codOtpHighRisk && (await hasFeature(shop, "otp"));

  await enqueue({
    shop,
    orderId: order.orderId,
    orderName: order.orderName,
    priority: PRIORITY.confirmation,
    toPhone: order.phone,
    customerName: order.customerName,
    params,
    template,
    vip,
    riskCheck,
    locale: order.locale,
    city: order.city,
    ...(cod
      ? { buttons: (id: string) => [buttonPayload("confirm", id), buttonPayload("cancel", id), buttonPayload("change", id)] }
      : {}),
  });

  // Respond to Shopify right away; send in the background.
  processQueue().catch((e) => console.error("[whatsapp] queue error", e));
  return new Response();
};
