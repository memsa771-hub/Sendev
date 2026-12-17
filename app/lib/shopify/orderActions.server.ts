// What a COD answer does to the Shopify order: a tag and, for a "no", a cancellation. When Shopify can't be
// reached the action is stored on the message and tried again, so an answer is never lost.
import db from "../../db.server";
import { logJob } from "../core/platform.server";
import { cancelOrder, tagOrder } from "./shopifyOrders.server";

export type OrderAction = { tag: string; cancelNote: string | null };
type Result = { state: "done" | "refused" | "retry"; error?: string };

/** One try per follow-up run (every 5 minutes): about four hours. */
const MAX_TRIES = 50;

async function apply(shop: string, orderId: string, a: OrderAction): Promise<Result> {
  try {
    const tagged = await tagOrder(shop, orderId, [a.tag]);
    if (!tagged?.tagsAdd) return { state: "retry", error: "Shopify did not add the tag" };
    if (!a.cancelNote) return { state: "done" };
    const c = await cancelOrder(shop, orderId, a.cancelNote);
    if (c.ok) return { state: "done" };
    // With a reason, Shopify refused (already paid, fulfilled or cancelled): trying again won't help.
    return c.errors.length ? { state: "refused", error: c.errors.join("; ") } : { state: "retry", error: "Shopify did not cancel the order" };
  } catch (e) {
    return { state: "retry", error: String((e as Error)?.message ?? e) };
  }
}

/** Tags (and cancels) the order of a message now, or keeps the action for the next background run. */
export async function runOrderAction(m: { id: string; shop: string; orderId: string | null; orderName: string | null }, a: OrderAction): Promise<Result> {
  if (!m.orderId) return { state: "done" };
  const r = await apply(m.shop, m.orderId, a);
  if (r.state === "retry") await db.message.update({ where: { id: m.id }, data: { pendingAction: JSON.stringify(a), actionTries: 1 } });
  if (r.state === "refused") await logJob("order_update", false, `${m.shop} ${m.orderName ?? m.orderId}: ${r.error}`);
  return r;
}

/** Background: finishes the actions Shopify couldn't take earlier. */
export async function retryOrderActions() {
  const rows = await db.message.findMany({ where: { pendingAction: { not: null } }, orderBy: { actionTries: "asc" }, take: 200 });
  for (const m of rows) {
    const r = m.orderId ? await apply(m.shop, m.orderId, JSON.parse(m.pendingAction!) as OrderAction) : ({ state: "done" } as Result);
    const over = r.state !== "retry" || m.actionTries + 1 >= MAX_TRIES;
    await db.message.update({ where: { id: m.id }, data: { actionTries: { increment: 1 }, ...(over ? { pendingAction: null } : {}) } });
    if (over && r.state !== "done") await logJob("order_update", false, `${m.shop} ${m.orderName ?? m.orderId}: ${r.error}`);
  }
}
