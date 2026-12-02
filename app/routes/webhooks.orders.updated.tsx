// Runs "order tagged" automation rules.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { extractOrder, type OrderPayload } from "../lib/core/logic";
import { runRules } from "../lib/jobs/automation.server";
import { getShopName } from "../lib/shopify/shop.server";
import { getSettings } from "../lib/core/settings.server";
import { hasFeature } from "../lib/billing/plans.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const p = payload as OrderPayload & { tags?: string; current_total_price: string };
  const tags = String(p.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean);
  if (!tags.length || (await getSettings(shop)).suspended || !(await hasFeature(shop, "automations"))) return new Response();
  const o = extractOrder(p);
  // orders/updated arrives in bursts; an error here must not 500 and make Shopify retry the whole event.
  await runRules(shop, "order_tagged", { orderId: o.orderId, orderName: o.orderName, phone: o.phone, customerName: o.customerName, total: Number(p.current_total_price), tags, city: o.city, isCod: o.isCod, storeName: await getShopName(shop, admin) })
    .catch((e) => console.error("[rules] order_tagged", e));
  return new Response();
};
