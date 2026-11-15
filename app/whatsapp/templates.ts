// The WhatsApp message templates this app uses. They must be approved by Meta
// before sending: run `npm run whatsapp:templates` to submit them.
// Variables are positional ({{1}}, {{2}}, ...) and filled in the order of `params`.

export type TemplateDef = {
  name: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  language: string;
  body: string;
  example: string[];
  quickReplies?: string[];
};

export const TEMPLATES = {
  order_confirmation: {
    name: "order_confirmation",
    category: "UTILITY",
    language: "en",
    body:
      "Hi {{1}}, thank you for your order {{2}} from {{3}}. Order total: {{4}}. " +
      "We will message you here when it ships.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
  },
  cod_order_verification: {
    name: "cod_order_verification",
    category: "UTILITY",
    language: "en",
    body:
      "Hi {{1}}, thank you for your order {{2}} from {{3}}. Order total: {{4}}, payable on delivery.\n\n" +
      "Please confirm your order so we can ship it.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["✓ Yes, confirm order", "✕ No, cancel order", "✎ Change order"],
  },
  order_confirmation_professional: {
    name: "order_confirmation_professional",
    category: "UTILITY",
    language: "en",
    body: "Dear {{1}}, we confirm receipt of order {{2}} placed with {{3}}. Order total: {{4}}. You will be notified when it is dispatched.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
  },
  order_confirmation_concise: {
    name: "order_confirmation_concise",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, your order {{2}} from {{3}} is confirmed and the total is {{4}}. Thank you for shopping with us.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
  },
  cod_order_verification_professional: {
    name: "cod_order_verification_professional",
    category: "UTILITY",
    language: "en",
    body: "Dear {{1}}, please verify order {{2}} placed with {{3}}. Amount payable on delivery: {{4}}. Kindly confirm using the buttons below.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["✓ Yes, confirm order", "✕ No, cancel order", "✎ Change order"],
  },
  cod_order_verification_concise: {
    name: "cod_order_verification_concise",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, please confirm your order {{2}} from {{3}}. The amount of {{4}} is payable when it is delivered.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["✓ Yes, confirm order", "✕ No, cancel order", "✎ Change order"],
  },
  delivery_delay: {
    name: "delivery_delay",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, your order {{2}} from {{3}} is delayed by the courier. We are sorry and will update you as soon as it moves.",
    example: ["Ali", "#1001", "MFS Store"],
  },
  order_shipped: {
    name: "order_shipped",
    category: "UTILITY",
    language: "en",
    body:
      "Hi {{1}}, good news! Your order {{2}} from {{3}} has shipped with {{4}}. " +
      "Tracking: {{5}}. Thank you for shopping with us.",
    example: ["Ali", "#1001", "MFS Store", "TCS", "https://example.com/track/123"],
  },
  order_delivered: {
    name: "order_delivered",
    category: "UTILITY",
    language: "en",
    body:
      "Hi {{1}}, your order {{2}} from {{3}} has been delivered. " +
      "We hope you love it! Reply here if anything is not right.",
    example: ["Ali", "#1001", "MFS Store"],
  },
  // Cart recovery (Marketing: only sent to shoppers with WhatsApp marketing consent in Shopify).
  cart_reminder: {
    name: "cart_reminder",
    category: "MARKETING",
    language: "en",
    body:
      "Hi {{1}}, still thinking it over? Your cart at {{2}} ({{3}}) has {{4}} saved for you. " +
      "Complete your order here: {{5}}\n\nReply STOP to stop these messages.",
    example: ["Ali", "MFS Store", "PKR 2,500.00", "1 x Blue Shirt", "https://mfs-store.myshopify.com/checkouts/abc"],
  },
  cart_reminder_discount: {
    name: "cart_reminder_discount",
    category: "MARKETING",
    language: "en",
    body:
      "Hi {{1}}, your cart at {{2}} ({{3}}) with {{4}} is still waiting. Use code {{5}} for {{6}}% off, valid for {{7}} hours. " +
      "Complete your order here: {{8}}\n\nReply STOP to stop these messages.",
    example: ["Ali", "MFS Store", "PKR 2,500.00", "1 x Blue Shirt", "WA7K2M9Q", "10", "48", "https://mfs-store.myshopify.com/checkouts/abc"],
  },
  cod_otp: {
    name: "cod_otp",
    category: "AUTHENTICATION",
    language: "en",
    body: "{{1}} is your verification code.",
    example: ["482913"],
  },
  order_out_for_delivery: {
    name: "order_out_for_delivery",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, your order {{2}} from {{3}} is out for delivery today. Please keep your phone nearby for the courier.",
    example: ["Ali", "#1001", "MFS Store"],
  },
  review_request: {
    name: "review_request",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, how was your order {{2}} from {{3}}? Your feedback helps us improve.",
    example: ["Ali", "#1001", "MFS Store"],
    quickReplies: ["Loved it", "Not happy"],
  },
  follow_up: {
    name: "follow_up",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, this is {{2}}. We have an update about your order {{3}}. Please reply to this message to continue.",
    example: ["Ali", "MFS Store", "#1001"],
  },
  ai_digest: {
    name: "ai_digest",
    category: "UTILITY",
    language: "en",
    body: "Your weekly store summary for {{1}}: {{2}}. Open the app for details.",
    example: ["MFS Store", "COD confirmations rose 4 percent; one courier is slower; review step 2 of cart recovery"],
  },
} satisfies Record<string, TemplateDef>;

export type TemplateKey = keyof typeof TEMPLATES;

/** Number of {{n}} variables a template's body uses. */
export const paramCount = (body: string) => new Set(body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).size;

/** Languages merchants can write templates in (Meta language codes). */
export const LANGUAGES: [string, string][] = [
  ["en", "English"],
  ["ur", "Urdu"],
  ["ar", "Arabic"],
  ["hi", "Hindi"],
  ["bn", "Bengali"],
  ["id", "Indonesian"],
  ["ms", "Malay"],
  ["tr", "Turkish"],
  ["es", "Spanish"],
  ["pt_BR", "Portuguese (Brazil)"],
  ["fr", "French"],
  ["de", "German"],
];

// ---- Template editing ----

/**
 * Checks merchant-edited wording against the app template it replaces: same variables
 * ({{1}}..{{n}}, each used), same number of buttons, and Meta's basic rules.
 */
export function validateTemplateEdit(original: { body: string; quickReplies?: string[] }, body: string, buttons: string[]): string[] {
  const errors: string[] = [];
  const nums = (b: string) => [...b.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1]));
  const want = [...new Set(nums(original.body))].sort((a, b) => a - b);
  const got = new Set(nums(body));
  const missing = want.filter((n) => !got.has(n));
  const extra = [...got].filter((n) => !want.includes(n));
  if (missing.length) errors.push(`Missing variable ${missing.map((n) => `{{${n}}}`).join(", ")}.`);
  if (extra.length) errors.push(`Unknown variable ${extra.map((n) => `{{${n}}}`).join(", ")}. This template only has {{1}} to {{${want.length}}}.`);
  const t = body.trim();
  if (!t) errors.push("Body is empty.");
  if (/^\{\{/.test(t) || /\}\}$/.test(t)) errors.push("Meta does not allow a variable at the very start or end of the message.");
  if (t.length > 1024) errors.push("Body is longer than 1024 characters.");
  const wantButtons = original.quickReplies?.length ?? 0;
  if (buttons.length !== wantButtons) errors.push(`This template needs exactly ${wantButtons} button${wantButtons === 1 ? "" : "s"}.`);
  buttons.forEach((b, i) => {
    if (!b.trim()) errors.push(`Button ${i + 1} is empty.`);
    else if (b.length > 25) errors.push(`Button ${i + 1} is longer than 25 characters.`);
  });
  return errors;
}

/** Meta template name for a version: v1 keeps the plain key. */
export const versionName = (key: string, version: number) => (version === 1 ? key : `${key}_v${version}`);

/** What each template is for, shown in the admin. */
export const TEMPLATE_PURPOSE: Record<TemplateKey, string> = {
  order_confirmation: "Prepaid orders, right after checkout",
  cod_order_verification: "COD orders, with Yes / No / Change buttons",
  order_shipped: "When the order is fulfilled",
  order_delivered: "When the courier marks it delivered",
  cart_reminder: "Cart recovery step 1",
  cart_reminder_discount: "Cart recovery steps 2 and 3",
  cod_otp: "High-risk COD orders: verification code",
  order_confirmation_professional: "Confirmation, Professional style",
  order_confirmation_concise: "Confirmation, Concise style",
  cod_order_verification_professional: "COD check, Professional style",
  cod_order_verification_concise: "COD check, Concise style",
  delivery_delay: "When the courier reports a delay",
  order_out_for_delivery: "When the courier is out for delivery",
  review_request: "Days after delivery, asks for feedback",
  follow_up: "Inbox: reopen a chat after 24 hours",
  ai_digest: "Weekly AI summary to the store owner",
};


/** Wording Meta is likely to question; these edits wait for internal review. */
export const flagTemplateRisk = (body: string) =>
  /(guarantee|100\s*%|free money|winner|lottery|bitcoin|crypto|loan|casino|act now)/i.exec(body)?.[0] ?? null;
