// The WhatsApp message templates this app uses. They must be approved by Meta
// before sending: run `npm run whatsapp:templates` to submit them.
// Variables are positional ({{1}}, {{2}}, ...) and filled in the order of `params`.

export type TemplateDef = {
  name: string;
  category: "UTILITY" | "MARKETING";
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
    name: "cod_confirm_order",
    category: "UTILITY",
    language: "en",
    body:
      "Hi {{1}}, thank you for your order {{2}} from {{3}}. Order total: {{4}}, payable on delivery.\n\n" +
      "Please confirm your order so we can ship it.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["Confirm order", "Cancel order", "Talk to agent"],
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
    name: "cod_confirm_order_professional",
    category: "UTILITY",
    language: "en",
    body: "Dear {{1}}, please verify order {{2}} placed with {{3}}. Amount payable on delivery: {{4}}. Kindly confirm using the buttons below.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["Confirm order", "Cancel order", "Talk to agent"],
  },
  cod_order_verification_concise: {
    name: "cod_confirm_order_concise",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, please confirm your order {{2}} from {{3}}. The amount of {{4}} is payable when it is delivered.",
    example: ["Ali", "#1001", "MFS Store", "PKR 2,500.00"],
    quickReplies: ["Confirm order", "Cancel order", "Talk to agent"],
  },
  // Shipping update, without courier or tracking details (the client dropped tracking, Nov 2026).
  // A new Meta name, because an approved template's variables can't be removed in place.
  order_shipped: {
    name: "order_shipped_notice",
    category: "UTILITY",
    language: "en",
    body: "Hi {{1}}, good news! Your order {{2}} from {{3}} is on its way to you. Thank you for shopping with us.",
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

/** A message's text and buttons in the store's wording style (only confirmation and COD messages have styles). */
export function styledTemplate(key: TemplateKey, style: string): { body: string; buttons: string[] } {
  const t = (TEMPLATES[`${key}_${style}` as TemplateKey] ?? TEMPLATES[key]) as { body: string; quickReplies?: readonly string[] };
  return { body: t.body, buttons: [...(t.quickReplies ?? [])] };
}

/** What each template is for, shown in the admin. */
export const TEMPLATE_PURPOSE: Record<TemplateKey, string> = {
  order_confirmation: "Prepaid orders, right after checkout",
  cod_order_verification: "COD orders, with Confirm / Cancel / Talk to agent buttons",
  order_shipped: "When the order is fulfilled",
  cart_reminder: "Cart recovery step 1",
  cart_reminder_discount: "Cart recovery steps 2 and 3",
  order_confirmation_professional: "Confirmation, Professional style",
  order_confirmation_concise: "Confirmation, Concise style",
  cod_order_verification_professional: "COD check, Professional style",
  cod_order_verification_concise: "COD check, Concise style",
  review_request: "Days after shipping, asks for feedback",
  follow_up: "Inbox: reopen a chat after 24 hours",
  ai_digest: "Weekly AI summary to the store owner",
};

