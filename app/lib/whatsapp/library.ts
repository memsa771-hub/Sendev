// Template library rules, shared by the admin panel (making templates) and the merchant app (using them).
// No server imports: the pages use these in the browser too.

/** Where each {{n}} gets its value when a merchant's message is sent. */
export const VAR_SOURCES = {
  first_name: { label: "Customer's first name", example: "Ayesha", needsOrder: false },
  store_name: { label: "Store name", example: "MFS Store", needsOrder: false },
  store_link: { label: "Store link", example: "https://mfs-store.myshopify.com", needsOrder: false },
  order_number: { label: "Order number", example: "#1001", needsOrder: true },
  custom: { label: "Text the merchant types", example: "20% off", needsOrder: false },
} as const;
export type VarSource = keyof typeof VAR_SOURCES;
export type TemplateVar = { source: VarSource; label?: string };

/** Languages a template can be written in (Meta language codes). */
export const LIBRARY_LANGUAGES: [string, string][] = [["en", "English"], ["ur", "Urdu"], ["ar", "Arabic"], ["hi", "Hindi"]];

export type LibraryInput = {
  title: string;
  category: string;
  language: string;
  body: string;
  vars: TemplateVar[];
  example: string[];
  buttons: string[];
  footer?: string | null;
};

/** Meta template name from the title: lowercase letters, digits and underscores, max 512. */
export const templateName = (title: string) =>
  title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "template";

/** Distinct {{n}} numbers used in a body, in order. */
export const bodyVars = (body: string) => [...new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);

/** Emojis, arrows/symbols and formatting characters Meta rejects in quick-reply buttons. */
const BUTTON_FORBIDDEN = new RegExp("[\\p{Extended_Pictographic}\\u2190-\\u2BFF*_~`\\n]", "u");

/** Everything Meta would reject, plus our own rules. Empty = ready to submit. */
export function validateLibrary(t: LibraryInput): string[] {
  const errors: string[] = [];
  const body = t.body.trim();
  if (!t.title.trim()) errors.push("Give the template a name.");
  if (!["MARKETING", "UTILITY"].includes(t.category)) errors.push("Choose Marketing or Utility.");
  if (!LIBRARY_LANGUAGES.some(([c]) => c === t.language)) errors.push("Choose a language.");
  if (!body) errors.push("Write the message.");
  if (body.length > 1024) errors.push("The message is longer than 1024 characters.");
  const nums = bodyVars(body);
  if (nums.some((n, i) => n !== i + 1)) errors.push("Variables must be numbered {{1}}, {{2}}, {{3}} … without gaps.");
  if (nums.length > 5) errors.push("Use at most 5 variables.");
  if (/^\{\{/.test(body) || /\}\}$/.test(body)) errors.push("Meta does not allow a variable at the very start or end of the message.");
  if (/\{\{\s*\d+\s*\}\}\s*\{\{/.test(body)) errors.push("Put some text between two variables.");
  if (t.vars.length !== nums.length) errors.push("Choose what fills each variable.");
  t.vars.forEach((v, i) => {
    if (!(v.source in VAR_SOURCES)) errors.push(`Variable {{${i + 1}}}: choose what fills it.`);
    if (v.source === "custom" && !v.label?.trim()) errors.push(`Variable {{${i + 1}}}: name the text the merchant types (e.g. "Discount").`);
  });
  if (t.example.length !== nums.length || t.example.some((e) => !e.trim())) errors.push("Give a sample value for each variable (Meta needs it to review).");
  if (t.buttons.length > 3) errors.push("At most 3 buttons.");
  t.buttons.forEach((b, i) => {
    if (!b.trim()) errors.push(`Button ${i + 1} is empty.`);
    else if (b.length > 25) errors.push(`Button ${i + 1} is longer than 25 characters.`);
    else if (BUTTON_FORBIDDEN.test(b)) errors.push(`Button ${i + 1}: Meta doesn't allow emojis, symbols or formatting in buttons.`);
  });
  if ((t.footer ?? "").length > 60) errors.push("The footer is longer than 60 characters.");
  return errors;
}

/** Can this template be used here? Campaigns go to customers, not orders, so no order number. */
export const usableIn = (vars: TemplateVar[], use: "campaign" | "automation") =>
  use === "automation" || !vars.some((v) => VAR_SOURCES[v.source]?.needsOrder);

/** The values for {{1}}…{{n}} at send time. `custom` values come in order of the template's custom variables. */
export function fillParams(vars: TemplateVar[], ctx: { firstName?: string | null; storeName: string; storeLink: string; orderNumber?: string | null }, custom: string[]) {
  let c = 0;
  return vars.map((v) => {
    switch (v.source) {
      case "first_name": return (ctx.firstName || "").trim().split(/\s+/)[0] || "there";
      case "store_name": return ctx.storeName;
      case "store_link": return ctx.storeLink;
      case "order_number": return ctx.orderNumber || "your order";
      default: return (custom[c++] ?? "").trim() || "-";
    }
  });
}

/** The labels of a template's custom variables, for the merchant's form. */
export const customLabels = (vars: TemplateVar[]) => vars.filter((v) => v.source === "custom").map((v) => v.label?.trim() || "Text");

/** Wording Meta is likely to reject or that hurts the number's quality rating. */
export const riskyWord = (body: string) =>
  /(guarantee|100\s*%|free money|winner|lottery|bitcoin|crypto|loan|casino|act now)/i.exec(body)?.[0] ?? null;
