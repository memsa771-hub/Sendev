// Which plan a shop is on, how long it lasts and how many messages are left.
// The database is the source of truth and is always checked on the server.
// Plan details come from the Ops-editable catalog (pricing.server.ts); per-shop Ops overrides apply on top.
import db from "../../db.server";
import { FEATURES, PLANS, usd, type Feature, type PlanName } from "./plans";
import { billingEvent, getPlanCatalog, type Catalog } from "./pricing.server";

/** Where the current plan comes from. */
export type PlanSource = "override" | "shopify" | "ops" | "manual" | "dev" | "trial";

export type PlanStatus = {
  plan: PlanName;
  active: boolean;
  endsAt: Date | null;
  periodStart: Date;
  used: number;
  /** Messages allowed this period, after Ops overrides and extra messages. null = unlimited. */
  limit: number | null;
  /** The plan's own limit before Ops changes. */
  planLimit: number | null;
  bonus: number;
  seats: number | null;
  features: Feature[];
  grants: Feature[];
  devStore: boolean;
  override: boolean;
  source: PlanSource;
};

const DAY = 86_400_000;

export async function planStatus(shop: string, catalog?: Catalog): Promise<PlanStatus> {
  const [s, b, cat] = await Promise.all([
    db.shopSettings.findUnique({ where: { shop }, select: { planOverride: true, msgLimitOverride: true, bonusMessages: true, bonusPeriodStart: true, seatsOverride: true, featureGrants: true } }),
    db.billingPlan.findUnique({ where: { shop } }),
    catalog ? Promise.resolve(catalog) : getPlanCatalog(),
  ]);
  const now = Date.now();
  let plan: PlanName = "Free";
  let start = b?.installedAt ?? new Date();
  let endsAt: Date | null = new Date(start.getTime() + cat.Free.days * DAY);
  let source: PlanSource = "trial";
  const bought = b?.planName && b.planName in cat && b.periodEnds ? { plan: b.planName as PlanName, endsAt: b.periodEnds } : null;
  const boughtActive = Boolean(bought && bought.endsAt.getTime() > now);
  const takeBought = () => {
    plan = bought!.plan;
    start = b!.purchasedAt ?? start;
    endsAt = bought!.endsAt;
    source = b!.status === "GRANT" ? "ops" : b!.status === "MANUAL" ? "manual" : "shopify";
  };
  // A permanent plan from support never hides a better plan the merchant pays for.
  const override = Boolean(s?.planOverride && s.planOverride in cat)
    && !(boughtActive && PLANS.indexOf(bought!.plan) > PLANS.indexOf(s!.planOverride as PlanName));

  if (override) {
    plan = s!.planOverride as PlanName;
    endsAt = null;
    source = "override";
  } else if (boughtActive) {
    takeBought();
  } else if (b?.isDevStore) {
    // Development stores get the top plan, so the whole app can be tested without a charge.
    plan = PLANS[PLANS.length - 1];
    endsAt = null;
    source = "dev";
  } else if (bought && endsAt.getTime() <= now) {
    // The plan ran out (and so has the free trial): keep its name, so the merchant sees which plan ended.
    takeBought();
  }
  const info = cat[plan];
  const used = await db.message.count({ where: { shop, createdAt: { gte: start }, status: { in: ["sent", "delivered", "read", "queued", "processing"] } } });
  const bonus = s?.bonusPeriodStart && s.bonusPeriodStart.getTime() === start.getTime() ? s.bonusMessages : 0;
  const base = s?.msgLimitOverride === -1 ? null : s?.msgLimitOverride ?? info.messages;
  const grants = (JSON.parse(s?.featureGrants ?? "[]") as Feature[]).filter((f) => FEATURES.includes(f) && !info.features.includes(f));
  return {
    plan,
    active: !endsAt || endsAt.getTime() > now,
    endsAt,
    periodStart: start,
    used,
    limit: base === null ? null : base + bonus,
    planLimit: info.messages,
    bonus,
    seats: s?.seatsOverride === -1 ? null : s?.seatsOverride ?? info.seats,
    // Everything stays unlocked on a development store, also after testing the purchase of a smaller plan.
    features: b?.isDevStore ? [...FEATURES] : [...info.features, ...grants],
    grants,
    devStore: Boolean(b?.isDevStore),
    override,
    source,
  };
}

export async function planOf(shop: string): Promise<PlanName> {
  return (await planStatus(shop)).plan;
}

export async function hasFeature(shop: string, f: Feature) {
  const p = await planStatus(shop);
  return p.active && p.features.includes(f);
}

/** The cheapest plan that includes a feature, from the plan catalog Ops edits. */
export async function requiredPlan(f: Feature): Promise<PlanName> {
  const cat = await getPlanCatalog();
  return PLANS.find((p) => cat[p].features.includes(f)) ?? PLANS[PLANS.length - 1];
}

/** null when the shop has the feature, otherwise the plan that unlocks it. */
export async function lockedPlan(shop: string, f: Feature): Promise<PlanName | null> {
  return (await hasFeature(shop, f)) ? null : requiredPlan(f);
}

/** Why a new WhatsApp template message can't be sent right now, or null if it can. */
export async function sendingBlocked(shop: string): Promise<string | null> {
  const p = await planStatus(shop);
  if (!p.active) return `Your ${p.plan} plan ended. Choose a plan to keep sending.`;
  if (p.limit !== null && p.used >= p.limit) return `Your ${p.plan} plan's ${p.limit.toLocaleString("en-US")} messages are used up.`;
  return null;
}

/**
 * The writes that start a plan period today. Buying the plan the shop is already on (renewing early, or because the
 * messages ran out) adds to it: the paid days and messages that are left carry over. A different plan starts fresh.
 */
async function startPeriod(shop: string, plan: PlanName, days: number, status: string) {
  const now = new Date();
  const b = await db.billingPlan.findUnique({ where: { shop } });
  const renewing = b?.planName === plan && b.periodEnds && b.periodEnds.getTime() > now.getTime();
  const periodEnds = new Date((renewing ? b.periodEnds!.getTime() : now.getTime()) + days * DAY);
  const cur = renewing ? await planStatus(shop) : null;
  const left = cur && cur.plan === plan && cur.limit !== null ? Math.max(0, cur.limit - cur.used) : 0;
  const data = { planName: plan, purchasedAt: now, periodEnds, status };
  return [
    db.billingPlan.upsert({ where: { shop }, create: { shop, ...data }, update: data }),
    db.shopSettings.updateMany({ where: { shop }, data: { bonusMessages: left, bonusPeriodStart: now } }),
  ];
}

/** Starts a plan that costs nothing because of a 100% discount. */
export async function activateFree(shop: string, plan: PlanName, days: number) {
  await db.$transaction(await startPeriod(shop, plan, days, "GRANT"));
}

/** Starts a new plan period when Shopify reports a paid one-time purchase we haven't seen before. */
export async function activatePurchase(shop: string, purchase: { id: string; name: string; status: string; test?: boolean }) {
  const cat = await getPlanCatalog();
  if (purchase.status !== "ACTIVE" || !(purchase.name in cat)) return false;
  if (await db.planPurchase.findUnique({ where: { id: purchase.id } })) return false;
  const name = purchase.name as PlanName;
  // The price the merchant was shown when they clicked (discounts, sale or coupon), if we have it.
  const quote = await db.planQuote.findFirst({ where: { shop, plan: name, createdAt: { gte: new Date(Date.now() - 3 * DAY) } }, orderBy: { createdAt: "desc" } });
  const amount = quote?.amount ?? cat[name].price;
  const start = await startPeriod(shop, name, cat[name].days, "ACTIVE");
  try {
    await db.$transaction([
      db.planPurchase.create({ data: { id: purchase.id, shop, plan: name, amount, test: Boolean(purchase.test) } }),
      ...start,
      ...(quote?.coupon ? [db.coupon.updateMany({ where: { code: quote.coupon }, data: { uses: { increment: 1 } } }), db.shopSettings.updateMany({ where: { shop }, data: { coupon: null } })] : []),
    ]);
  } catch (e) {
    // The page and Shopify's webhook report the same purchase at the same moment: the other one recorded it.
    if ((e as { code?: string })?.code === "P2002") return false;
    throw e;
  }
  await billingEvent({
    shop, type: "purchase", plan: name, amount, actor: "merchant",
    detail: `${purchase.test ? "Test charge. " : ""}${quote && quote.amount !== quote.basePrice ? `${usd(quote.basePrice)} less ${quote.source}${quote.coupon ? ` ${quote.coupon}` : ""}` : "Full price"}`,
  });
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

/**
 * Ops: give a shop more time on its current plan (or free trial). The new end is counted from today,
 * or from the current end if that is still ahead. An override plan has no end, so there is nothing to extend.
 */
export async function extendPlan(shop: string, days: number) {
  const p = await planStatus(shop);
  if (p.override) return { ok: false as const, message: "This shop is on a permanent plan, which never ends. Remove it first." };
  if (!p.endsAt) return { ok: false as const, message: "This plan has no end date." };
  const base = Math.max(Date.now(), p.endsAt.getTime());
  const periodEnds = new Date(base + days * DAY);
  const status = p.source === "shopify" ? "ACTIVE" : p.source === "manual" ? "MANUAL" : "GRANT";
  await db.billingPlan.upsert({
    where: { shop },
    create: { shop, planName: p.plan, purchasedAt: p.periodStart, periodEnds, status },
    update: { planName: p.plan, purchasedAt: p.periodStart, periodEnds, status },
  });
  return { ok: true as const, message: `${p.plan} plan now ends ${periodEnds.toDateString()}.`, from: p.endsAt, to: periodEnds };
}

/**
 * Ops: move a shop to a plan (upgrade or downgrade). With days, it runs for that long from today and the
 * message count starts again; without, it's permanent until removed. Shopify billing is not charged.
 */
export async function grantPlan(shop: string, plan: PlanName, days: number | null) {
  const now = new Date();
  if (days === null) {
    await db.shopSettings.update({ where: { shop }, data: { planOverride: plan } });
    return `${plan} plan set permanently (until you remove it).`;
  }
  const periodEnds = new Date(now.getTime() + days * DAY);
  await db.$transaction([
    db.shopSettings.update({ where: { shop }, data: { planOverride: null } }),
    db.billingPlan.upsert({
      where: { shop },
      create: { shop, planName: plan, purchasedAt: now, periodEnds, status: "GRANT" },
      update: { planName: plan, purchasedAt: now, periodEnds, status: "GRANT" },
    }),
  ]);
  return `${plan} plan for ${days} days, until ${periodEnds.toDateString()}.`;
}

/** Ops: end the current plan now (also removes a permanent plan). The shop drops to an ended plan until it buys one. */
export async function endPlan(shop: string) {
  await db.$transaction([
    db.shopSettings.update({ where: { shop }, data: { planOverride: null } }),
    db.billingPlan.updateMany({ where: { shop }, data: { periodEnds: new Date(), status: "ENDED" } }),
  ]);
}

/** Ops: extra messages for the current period only. */
export async function addBonusMessages(shop: string, n: number) {
  const p = await planStatus(shop);
  const s = await db.shopSettings.findUnique({ where: { shop }, select: { bonusMessages: true, bonusPeriodStart: true } });
  const same = s?.bonusPeriodStart?.getTime() === p.periodStart.getTime();
  const total = (same ? s!.bonusMessages : 0) + n;
  await db.shopSettings.update({ where: { shop }, data: { bonusMessages: Math.max(0, total), bonusPeriodStart: p.periodStart } });
  return Math.max(0, total);
}

/**
 * Shopify charges must be test charges on Partner development stores (App Store reviewers install there)
 * and outside production. check() and request() must use the same value, or a test purchase isn't found.
 */
export async function testCharges(shop: string) {
  if (process.env.NODE_ENV !== "production") return true;
  const b = await db.billingPlan.findUnique({ where: { shop }, select: { isDevStore: true } });
  return Boolean(b?.isDevStore);
}
