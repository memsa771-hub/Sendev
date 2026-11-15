// Merchant automation rules and the fixed VIP rule.
import db from "../db.server";
import { getConnection, GRAPH_VERSION } from "./config.server";
import { listTemplates } from "./metaTemplates";
import { PRIORITY, processQueue } from "./queue.server";
import { tagOrder } from "./shopifyOrders.server";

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

/** Runs each active rule at most once per order. A deleted or unapproved template fails safely and is shown on the rule. */
export async function runRules(shop: string, trigger: "order_created" | "order_tagged", o: RuleOrder) {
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
    await db.message.create({
      data: { shop, orderId: o.orderId, orderName: o.orderName, type, priority: PRIORITY.shipping, toPhone: o.phone, customerName: o.customerName, templateName: name, language, params: JSON.stringify([o.customerName, o.orderName, o.storeName].slice(0, count)) },
    });
    if (r.lastError) await db.automationRule.update({ where: { id: r.id }, data: { lastError: null } });
    processQueue().catch(() => {});
  }
}
