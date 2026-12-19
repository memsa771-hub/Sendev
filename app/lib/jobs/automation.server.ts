// Merchant automation rules and the fixed VIP rule.
import db from "../../db.server";
import { approvedTemplate } from "../whatsapp/library.server";
import { fillParams } from "../whatsapp/library";
import { canMarketOrder } from "../whatsapp/consent.server";
import { isCodOrder } from "../core/logic";
import { PRIORITY, processQueue } from "../whatsapp/queue.server";
import { gql, tagOrder } from "../shopify/shopifyOrders.server";
import { sendingBlocked } from "../billing/plans.server";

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

/** A rule turned off or deleted: its messages still waiting for their time are not sent any more. */
export async function cancelRuleMessages(shop: string, ruleId: string) {
  const { count } = await db.message.updateMany({ where: { shop, type: `rule:${ruleId}`, status: "queued" }, data: { status: "cancelled", lastError: "Not sent: the automation was turned off" } });
  return count;
}

/**
 * Runs each active rule at most once per order. A deleted or unapproved template fails safely and is shown on the rule.
 * Marketing templates only go to customers who opted in; the check runs again when a delayed message is due.
 */
export async function runRules(shop: string, trigger: RuleTrigger, o: RuleOrder) {
  const rules = await db.automationRule.findMany({ where: { shop, trigger, active: true } });
  for (const r of rules) {
    if (!ruleMatches(r, o)) continue;
    // One rule failing (or a concurrent duplicate webhook hitting the unique key) must not stop the others.
    await runRule(shop, r, o).catch((e) => {
      if ((e as { code?: string })?.code !== "P2002") console.error(`[rules] ${shop} rule ${r.id}`, e);
    });
  }
}

async function runRule(shop: string, r: Awaited<ReturnType<typeof db.automationRule.findMany>>[number], o: RuleOrder) {
  {
    if (r.action === "tag" && r.tag) {
      // "Order tagged" runs on every later change of the order too: the tag is there already, so nothing to do.
      if (o.tags.some((t) => t.toLowerCase() === r.tag!.toLowerCase())) return;
      const done = await tagOrder(shop, o.orderId, [r.tag]);
      const failed = !done?.tagsAdd || done.tagsAdd.userErrors.length > 0;
      await db.automationRule.update({
        where: { id: r.id },
        data: failed
          ? { lastError: `Shopify didn't add the tag to ${o.orderName}${done?.tagsAdd?.userErrors[0] ? `: ${done.tagsAdd.userErrors[0].message}` : "."}` }
          : { tagged: { increment: 1 }, lastRunAt: new Date(), lastError: null },
      });
      return;
    }
    if (r.action !== "send" || !r.libraryTemplateId || !o.phone) return;
    const type = `rule:${r.id}`;
    if (await db.message.findUnique({ where: { shop_orderId_type: { shop, orderId: o.orderId, type } } })) return;
    // The template must still be in the list (approved on this store's WhatsApp account, not hidden).
    const t = await approvedTemplate(shop, r.libraryTemplateId, "automation");
    if (!t) {
      const error = "This rule's template is no longer available. Choose another template.";
      await db.automationRule.update({ where: { id: r.id }, data: { lastError: error } });
      return;
    }
    const { name, language } = t;
    const params = fillParams(t.vars, { firstName: o.customerName, storeName: o.storeName, storeLink: `https://${shop}`, orderNumber: o.orderName }, JSON.parse(r.customValues || "[]") as string[]);
    const marketing = t.category === "MARKETING";
    // Plan ended or its message allowance is used up: keep a visible record instead of sending.
    const blocked = await sendingBlocked(shop);
    if (blocked) {
      await db.message.create({
        data: { shop, orderId: o.orderId, orderName: o.orderName, type, priority: PRIORITY.shipping, toPhone: o.phone, customerName: o.customerName, templateName: name, language, params: JSON.stringify(params), pricingCategory: marketing ? "marketing" : null, status: "failed", lastError: blocked },
      });
      return;
    }
    // Signed up in Shopify (Subscribed) or with us (checkout checkbox, WhatsApp), and no STOP since.
    const optedIn = !marketing || (await canMarketOrder(shop, o.phone, o.orderId));
    await db.message.create({
      data: {
        shop, orderId: o.orderId, orderName: o.orderName, type, priority: PRIORITY.shipping, toPhone: o.phone, customerName: o.customerName,
        templateName: name, language, params: JSON.stringify(params),
        availableAt: new Date(Date.now() + Math.max(0, r.delayHours) * 3_600_000),
        // Marked so the queue re-checks consent before a delayed marketing message goes out.
        pricingCategory: marketing ? "marketing" : null,
        ...(optedIn ? {} : { status: "cancelled", lastError: "Not sent: offer message and the customer hasn't signed up for WhatsApp offers" }),
      },
    });
    await db.automationRule.update({ where: { id: r.id }, data: { lastError: null, lastRunAt: new Date() } });
    processQueue().catch(() => {});
  }
}
