// Plans and prices as Ops sets them: the plan catalog, a platform-wide sale, coupon codes and per-shop discounts.
// The defaults are the client's pricing in plans.ts; Ops > Plans & pricing can change any of it.
import db from "../../db.server";
import { DEFAULT_CATALOG, FEATURES, PLANS, type Catalog, type PlanName, type PlanSpec } from "./plans";

export { DEFAULT_CATALOG, FEATURES, type Catalog, type PlanSpec };

export type Sale = { percent: number; until: string | null; plans: PlanName[]; label: string };


// The catalog is read on every send, so keep it for a few seconds.
let cache: { at: number; catalog: Catalog } | null = null;

export async function getPlanCatalog(): Promise<Catalog> {
  if (cache && Date.now() - cache.at < 10_000) return cache.catalog;
  const row = await db.platformConfig.findUnique({ where: { key: "plan_catalog" } });
  let saved: Partial<Record<PlanName, Partial<PlanSpec>>> = {};
  try { saved = row ? JSON.parse(row.value) : {}; } catch { /* bad JSON: use defaults */ }
  const catalog = Object.fromEntries(PLANS.map((p) => {
    const spec = { ...DEFAULT_CATALOG[p], ...(saved[p] ?? {}) };
    // A saved catalog can list a feature that was later removed from the app.
    return [p, { ...spec, features: spec.features.filter((f) => FEATURES.includes(f)) }];
  })) as Catalog;
  cache = { at: Date.now(), catalog };
  return catalog;
}

export async function setPlanCatalog(catalog: Catalog | null) {
  cache = null;
  if (!catalog) return db.platformConfig.deleteMany({ where: { key: "plan_catalog" } });
  const value = JSON.stringify(catalog);
  return db.platformConfig.upsert({ where: { key: "plan_catalog" }, create: { key: "plan_catalog", value }, update: { value } });
}

/** The platform-wide sale, or null if there is none running. */
export async function getSale(includeEnded = false): Promise<Sale | null> {
  const row = await db.platformConfig.findUnique({ where: { key: "plan_sale" } });
  if (!row) return null;
  try {
    const sale = JSON.parse(row.value) as Sale;
    if (!includeEnded && (!sale.percent || (sale.until && new Date(sale.until).getTime() < Date.now()))) return null;
    return sale;
  } catch {
    return null;
  }
}

export async function setSale(sale: Sale | null) {
  if (!sale) return db.platformConfig.deleteMany({ where: { key: "plan_sale" } });
  const value = JSON.stringify(sale);
  return db.platformConfig.upsert({ where: { key: "plan_sale" }, create: { key: "plan_sale", value }, update: { value } });
}

export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");

/** Billing event text that marks a free code as used by a store. */
export const usedCode = (code: string) => `Used code ${code}`;

/** Why a coupon can't be used for this plan, or null if it can. */
export async function couponProblem(code: string, plan?: PlanName, shop?: string) {
  const c = await db.coupon.findUnique({ where: { code: normalizeCode(code) } });
  if (!c || !c.active) return "That code isn't valid.";
  if (c.expiresAt && c.expiresAt.getTime() < Date.now()) return "That code has expired.";
  if (c.maxUses !== null && c.uses >= c.maxUses) return "That code has been fully used.";
  // A code that makes a plan free works once per store, or the store would never have to pay.
  if (shop && c.percent >= 100 && (await db.billingEvent.count({ where: { shop, type: "coupon", detail: usedCode(c.code) } }))) return "Your store has already used that code.";
  const plans = JSON.parse(c.plans) as PlanName[];
  if (plan && plans.length && !plans.includes(plan)) return `That code doesn't apply to the ${plan} plan.`;
  return null;
}

export type Offer = { plan: PlanName; base: number; price: number; percent: number; source: "shop" | "sale" | "coupon" | null; coupon: string | null; label: string | null };

/**
 * What this shop pays for a plan. Discounts don't stack: the shop gets the biggest one of
 * its own Ops discount, the platform sale and its applied coupon.
 */
export async function offerFor(shop: string, plan: PlanName, ctx?: { catalog?: Catalog; sale?: Sale | null; settings?: { discountPct: number | null; discountUntil: Date | null; coupon: string | null } }): Promise<Offer> {
  const catalog = ctx?.catalog ?? (await getPlanCatalog());
  const sale = ctx?.sale !== undefined ? ctx.sale : await getSale();
  const s = ctx?.settings ?? (await db.shopSettings.findUnique({ where: { shop }, select: { discountPct: true, discountUntil: true, coupon: true } }));
  const base = catalog[plan].price;
  const options: { percent: number; source: Offer["source"]; coupon: string | null; label: string }[] = [];
  if (s?.discountPct && (!s.discountUntil || s.discountUntil.getTime() > Date.now())) options.push({ percent: s.discountPct, source: "shop", coupon: null, label: `${s.discountPct}% off for your store` });
  if (sale && (!sale.plans.length || sale.plans.includes(plan))) options.push({ percent: sale.percent, source: "sale", coupon: null, label: sale.label || `${sale.percent}% off` });
  if (s?.coupon && !(await couponProblem(s.coupon, plan, shop))) {
    const c = await db.coupon.findUnique({ where: { code: s.coupon } });
    if (c) options.push({ percent: c.percent, source: "coupon", coupon: c.code, label: `Code ${c.code}: ${c.percent}% off` });
  }
  const best = options.sort((a, b) => b.percent - a.percent)[0];
  if (!base || !best) return { plan, base, price: base, percent: 0, source: null, coupon: null, label: null };
  const percent = Math.min(100, Math.max(0, best.percent));
  return { plan, base, price: Math.round(base * (100 - percent)) / 100, percent, source: best.source, coupon: best.coupon, label: best.label };
}

export function billingEvent(data: { shop: string; type: string; plan?: string | null; amount?: number | null; detail?: string | null; actor: string }) {
  return db.billingEvent.create({ data: { ...data, plan: data.plan ?? null, amount: data.amount ?? null, detail: data.detail ?? null } });
}
