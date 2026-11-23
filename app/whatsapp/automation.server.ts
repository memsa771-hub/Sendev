// Merchant automation rules and the fixed VIP rule.
import db from "../db.server";
import { getConnection, GRAPH_VERSION } from "./config.server";
import { listTemplates } from "./metaTemplates";
import { canMarket } from "./consent.server";
import { isCodOrder } from "./logic";
import { PRIORITY, processQueue } from "./queue.server";
import { gql, tagOrder } from "./shopifyOrders.server";

export type RuleOrder = { orderId: string; orderName: string; phone: string | null; customerName: string; total: number; tags: string[]; city: string | null; isCod: boolean; storeName: string };

export function ruleMatches(r: { field: string | null; op: string | null; value: string | null }, o: RuleOrder) {
  if (!r.field) return true;
  const v = r.value ?? "";
  if (r.field === "total") return r.op === "lt" ? o.total < Number(v) : o.total > Number(v);
  if (r.field === "tag") return o.tags.some((t) => t.toLowerCase() === v.toLowerCase());
  if (r.field === "city") return (o.city ?? "").toLowerCase() === v.toLowerCase();
  if (r.field === "payment") return (v === "cod") === o.isCod;
  return false;
}

export type RuleTrigger = "order_created" | "order_tagged" | "order_fulfilled";

/**
 * Order details for rules on a fulfilled order. The fulfillment webhook doesn't carry tags or totals,
 * so they come from Shopify; phone and name come from our confirmation (we only message customers we confirmed).
 */
export async function fulfilledRuleOrder(shop: string, orderId: string, storeName: string): Promise<RuleOrder | null> {
  const c = await db.message.findFirst({ where: { shop, orderId, type: { in: ["order_confirmation", "cod_order_verification"] } } });
  if (!c) return null;
  const d = await gql<{ order: { tags: string[]; paymentGatewayNames: string[]; currentTotalPriceSet: { shopMoney: { amount: string } } } | null }>(
    shop,
    `#graphql
    query RuleOrder($id: ID!) { order(id: $id) { tags paymentGatewayNames currentTotalPriceSet { shopMoney { amount } } } }`,
    { id: orderId },
  );
  if (!d?.order) return null;
  return {
    orderId, orderName: c.orderName ?? "", phone: c.toPhone, customerName: c.customerName ?? "there", city: c.city, storeName,
    total: Number(d.order.currentTotalPriceSet.shopMoney.amount), tags: d.order.tags,
    isCod: c.type === "cod_order_verification" || isCodOrder(d.order.paymentGatewayNames),
  };
}

/**
 * Runs each active rule at most once per order. A deleted or unapproved template fails safely and is shown on the rule.
 * Marketing templates only go to customers who opted in; the check runs again when a delayed message is due.
 */
export async function runRules(shop: string, trigger: RuleTrigger, o: RuleOrder) {
  const rules = await db.automationRule.findMany({ where: { shop, trigger, active: true } });
  for (const r of rules) {
    if (!ruleMatches(r, o)) continue;
    if (r.action === "tag" && r.tag) {
      await tagOrder(shop, o.orderId, [r.tag]);
      continue;
    }
    if (r.action !== "send" || !r.template || !o.phone) continue;
    const type = `rule:${r.id}`;
    if (await db.message.findUnique({ where: { shop_orderId_type: { shop, orderId: o.orderId, type } } })) continue;
    const [name, language] = r.template.split("|");
    const conn = await getConnection(shop);
    const meta = conn ? await listTemplates({ ...conn, version: GRAPH_VERSION }).catch(() => null) : null;
    const t = meta?.find((x) => x.name === name && x.language === language);
    if (!t || t.status !== "APPROVED") {
      const error = `Template ${name} is not approved on Meta`;
      await db.automationRule.update({ where: { id: r.id }, data: { lastError: error } });
      await db.message.create({
        data: { shop, orderId: o.orderId, orderName: o.orderName, type, priority: PRIORITY.confirmation, toPhone: o.phone, customerName: o.customerName, templateName: name, language, params: "[]", status: "failed", lastError: error },
      });
      continue;
    }
    const count = new Set(t.components?.find((c) => c.type === "BODY")?.text?.match(/\{\{\d+\}\}/g) ?? []).size;
    const marketing = t.category === "MARKETING";
    const optedIn = !marketing || (await canMarket(shop, o.phone));
    await db.message.create({
      data: {
        shop, orderId: o.orderId, orderName: o.orderName, type, priority: PRIORITY.shipping, toPhone: o.phone, customerName: o.customerName,
        templateName: name, language, params: JSON.stringify([o.customerName, o.orderName, o.storeName].slice(0, count)),
        availableAt: new Date(Date.now() + Math.max(0, r.delayHours) * 3_600_000),
        // Marked so the queue re-checks consent before a delayed marketing message goes out.
        pricingCategory: marketing ? "marketing" : null,
        ...(optedIn ? {} : { status: "cancelled", lastError: "Not sent: marketing template and the customer hasn't opted in to WhatsApp marketing" }),
      },
    });
    if (r.lastError) await db.automationRule.update({ where: { id: r.id }, data: { lastError: null } });
    processQueue().catch(() => {});
  }
}
