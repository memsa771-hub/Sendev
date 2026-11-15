// Which plan a shop is on, how long it lasts and how many messages are left.
// The database is the source of truth and is always checked on the server.
import db from "../db.server";
import { PLAN_FEATURES, PLAN_INFO, type Feature, type PlanName } from "./plans";

export type PlanStatus = {
  plan: PlanName;
  active: boolean;
  endsAt: Date | null;
  periodStart: Date;
  used: number;
  limit: number | null;
  seats: number | null;
  devStore: boolean;
  override: boolean;
};

const DAY = 86_400_000;

export async function planStatus(shop: string): Promise<PlanStatus> {
  const [s, b] = await Promise.all([
    db.shopSettings.findUnique({ where: { shop }, select: { planOverride: true } }),
    db.billingPlan.findUnique({ where: { shop } }),
  ]);
  const now = Date.now();
  let plan: PlanName = "Free";
  let start = b?.installedAt ?? new Date();
  let endsAt: Date | null = new Date(start.getTime() + PLAN_INFO.Free.days * DAY);
  const override = Boolean(s?.planOverride && s.planOverride in PLAN_INFO);

  if (override) {
    plan = s!.planOverride as PlanName;
    endsAt = null;
  } else if (b?.planName && b.planName in PLAN_INFO && b.periodEnds && b.periodEnds.getTime() > now) {
    plan = b.planName as PlanName;
    start = b.purchasedAt ?? start;
    endsAt = b.periodEnds;
  } else if (b?.isDevStore) {
    // Development stores can use everything, so the whole app can be tested without a charge.
    plan = "Business";
    endsAt = null;
  }
  const info = PLAN_INFO[plan];
  const used = await db.message.count({ where: { shop, createdAt: { gte: start }, status: { in: ["sent", "delivered", "read", "queued", "processing"] } } });
  return {
    plan,
    active: !endsAt || endsAt.getTime() > now,
    endsAt,
    periodStart: start,
    used,
    limit: info.messages,
    seats: info.seats,
    devStore: Boolean(b?.isDevStore),
    override,
  };
}

export async function planOf(shop: string): Promise<PlanName> {
  return (await planStatus(shop)).plan;
}

export async function hasFeature(shop: string, f: Feature) {
  const p = await planStatus(shop);
  return p.active && PLAN_FEATURES[p.plan].includes(f);
}

/** Why a new WhatsApp template message can't be sent right now, or null if it can. */
export async function sendingBlocked(shop: string): Promise<string | null> {
  const p = await planStatus(shop);
  if (!p.active) return `Your ${p.plan} plan ended. Choose a plan to keep sending.`;
  if (p.limit !== null && p.used >= p.limit) return `Your ${p.plan} plan's ${p.limit.toLocaleString()} messages are used up.`;
  return null;
}

/** Starts a new plan period when Shopify reports a paid one-time purchase we haven't seen before. */
export async function activatePurchase(shop: string, purchase: { id: string; name: string; status: string; test?: boolean }) {
  if (purchase.status !== "ACTIVE" || !(purchase.name in PLAN_INFO)) return false;
  if (await db.planPurchase.findUnique({ where: { id: purchase.id } })) return false;
  const name = purchase.name as PlanName;
  const now = new Date();
  await db.$transaction([
    db.planPurchase.create({ data: { id: purchase.id, shop, plan: name, amount: PLAN_INFO[name].price, test: Boolean(purchase.test) } }),
    db.billingPlan.upsert({
      where: { shop },
      create: { shop, planName: name, purchasedAt: now, periodEnds: new Date(now.getTime() + PLAN_INFO[name].days * DAY), status: "ACTIVE" },
      update: { planName: name, purchasedAt: now, periodEnds: new Date(now.getTime() + PLAN_INFO[name].days * DAY), status: "ACTIVE" },
    }),
  ]);
  return true;
}

/** Inbox seats: each staff member who replies or assigns takes one, up to the plan's limit. */
export async function claimSeat(shop: string, staff: string): Promise<string | null> {
  if (await db.inboxSeat.findUnique({ where: { shop_staff: { shop, staff } } })) return null;
  const { seats, plan } = await planStatus(shop);
  if (seats !== null && (await db.inboxSeat.count({ where: { shop } })) >= seats) {
    return `All ${seats} inbox seat${seats > 1 ? "s" : ""} on the ${plan} plan are in use. Free a seat in Settings → Plan, or upgrade.`;
  }
  await db.inboxSeat.create({ data: { shop, staff } });
  return null;
}
