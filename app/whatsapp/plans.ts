// The client's pricing (pricing_updated.html). One-time charges that last a set time.
// No server imports, so pages can show it too.
export type PlanName = "Free" | "Basic" | "Standard" | "Business";
export type Feature = "cart" | "automations" | "selfservice" | "otp" | "campaigns" | "audit" | "analytics" | "ai";

export const PLANS: PlanName[] = ["Free", "Basic", "Standard", "Business"];

export const PLAN_INFO: Record<PlanName, { price: number; days: number; messages: number | null; seats: number | null; support: string }> = {
  Free: { price: 0, days: 7, messages: 50, seats: 1, support: "Community support" },
  Basic: { price: 5, days: 30, messages: 1500, seats: 1, support: "Email support" },
  Standard: { price: 10, days: 30, messages: 5000, seats: 5, support: "Email support" },
  Business: { price: 25, days: 90, messages: null, seats: null, support: "Priority support and onboarding" },
};

export const PLAN_FEATURES: Record<PlanName, Feature[]> = {
  Free: [],
  Basic: ["cart", "automations"],
  Standard: ["cart", "automations", "selfservice", "otp", "campaigns", "audit"],
  Business: ["cart", "automations", "selfservice", "otp", "campaigns", "audit", "analytics", "ai"],
};

export const FEATURE_LABEL: Record<Feature, string> = {
  cart: "Abandoned cart recovery",
  automations: "Automation rules (COD reminders, VIP tagging, custom rules)",
  selfservice: "WhatsApp Flows (returns, address correction)",
  otp: "Risk-based OTP verification",
  campaigns: "Broadcast campaigns",
  audit: "Compliance audit export",
  analytics: "Advanced Analytics (product and city, radar comparison)",
  ai: "Weekly AI digest on WhatsApp",
};

export const INCLUDED_EVERYWHERE = [
  "Official Meta Cloud API connection",
  "Automated order confirmation",
  "COD verification (Yes / No / Modify, auto order tags)",
  "WhatsApp opt-in checkbox at checkout",
  "Message log dashboard",
  "AI Command: 100 free questions, then your own AI key (Claude, OpenAI or Gemini)",
];

/** Everything a plan gives; Ops can change the catalog (pricing.server.ts), these are the defaults. */
export type PlanSpec = { price: number; days: number; messages: number | null; seats: number | null; support: string; features: Feature[] };
export type Catalog = Record<PlanName, PlanSpec>;
export const FEATURES = Object.keys(FEATURE_LABEL) as Feature[];
export const DEFAULT_CATALOG: Catalog = Object.fromEntries(PLANS.map((p) => [p, { ...PLAN_INFO[p], features: PLAN_FEATURES[p] }])) as Catalog;

export const minimumPlan = (f: Feature): PlanName => PLANS.find((p) => PLAN_FEATURES[p].includes(f)) ?? "Business";

export const durationLabel = (days: number) => (days >= 90 ? `${Math.round(days / 30)} months` : `${days} days`);
