// The client's pricing (pricing_updated.html). One-time charges that last a set time.
// No server imports, so pages can show it too.
export type PlanName = "Free" | "Basic" | "Standard" | "Business";
export type Feature = "cart" | "automations" | "selfservice" | "otp" | "campaigns" | "audit" | "analytics" | "ai";

export const PLANS: PlanName[] = ["Free", "Basic", "Standard", "Business"];

/** "$10" for whole dollars, "$8.50" otherwise (never "$8.5"). */
export const usd = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

export const PLAN_INFO: Record<PlanName, { price: number; days: number; messages: number | null; seats: number | null; aiTokens: number | null; support: string }> = {
  Free: { price: 0, days: 7, messages: 50, seats: 1, aiTokens: 150_000, support: "Community support" },
  Basic: { price: 5, days: 30, messages: 1500, seats: 1, aiTokens: 1_000_000, support: "Email support" },
  Standard: { price: 10, days: 30, messages: 5000, seats: 5, aiTokens: 3_000_000, support: "Email support" },
  Business: { price: 25, days: 90, messages: null, seats: null, aiTokens: 10_000_000, support: "Priority support and onboarding" },
};

/** Rough AI Command tokens per question (system prompt + tool results + answer), to show "about N questions". */
export const AI_TOKENS_PER_QUESTION = 15_000;
export const aiQuestions = (tokens: number) => Math.floor(tokens / AI_TOKENS_PER_QUESTION);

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
  "COD verification (Confirm / Cancel / Talk to agent, auto order tags)",
  "WhatsApp opt-in checkbox at checkout",
  "Message log dashboard",
  "AI Command with a monthly allowance (unlimited with your own AI key)",
];

/** Everything a plan gives; Ops can change the catalog (pricing.server.ts), these are the defaults. */
/** aiTokens: AI Command tokens per calendar month on the platform's key (null = unlimited). */
export type PlanSpec = { price: number; days: number; messages: number | null; seats: number | null; aiTokens: number | null; support: string; features: Feature[] };
export type Catalog = Record<PlanName, PlanSpec>;
export const FEATURES = Object.keys(FEATURE_LABEL) as Feature[];
export const DEFAULT_CATALOG: Catalog = Object.fromEntries(PLANS.map((p) => [p, { ...PLAN_INFO[p], features: PLAN_FEATURES[p] }])) as Catalog;


export const durationLabel = (days: number) => (days >= 90 ? `${Math.round(days / 30)} months` : `${days} days`);
