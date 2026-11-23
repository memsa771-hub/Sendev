// Pure helpers (no DB, no network) so they can be unit-tested with `node --test`.
import { createHmac, timingSafeEqual } from "node:crypto";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/** Returns WhatsApp-ready digits (country code + number, no "+"), or null. */
export function normalizePhone(raw: string | null | undefined, country?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^00/, "+");
  const parsed = parsePhoneNumberFromString(cleaned, (country || undefined) as CountryCode | undefined);
  if (!parsed || !parsed.isPossible()) return null;
  return parsed.number.replace("+", "");
}

export function isCodOrder(gatewayNames: string[] | null | undefined): boolean {
  return (gatewayNames ?? []).some((g) => /cash[\s_-]*on[\s_-]*delivery|\bcod\b/i.test(g));
}

export function formatMoney(amount: string, currency: string): string {
  const n = Number(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${currency} ${n}`;
}

type Address = { first_name?: string | null; phone?: string | null; country_code?: string | null; city?: string | null } | null | undefined;

export type OrderPayload = {
  admin_graphql_api_id: string;
  name: string;
  current_total_price: string;
  currency: string;
  payment_gateway_names?: string[] | null;
  phone?: string | null;
  customer?: { id?: number; first_name?: string | null; phone?: string | null } | null;
  note_attributes?: { name: string; value: string }[] | null;
  customer_locale?: string | null;
  shipping_address?: Address;
  billing_address?: Address;
};

export type ExtractedOrder = {
  orderId: string;
  orderName: string;
  phone: string | null;
  /** First phone given on the order, even if it isn't a valid number (for the failure log). */
  rawPhone: string | null;
  customerId: string | null;
  locale: string | null;
  city: string | null;
  /** Ticked the WhatsApp opt-in box from our checkout extension. */
  optIn: boolean;
  optInCopy: string | null;
  customerName: string;
  total: string;
  isCod: boolean;
};

/** "ur-PK" -> "ur", "pt-BR" -> "pt_BR": Meta's language codes. */
export function normalizeLocale(l?: string | null) {
  if (!l) return null;
  const [lang, region] = l.replace("_", "-").split("-");
  return lang === "pt" && region ? `pt_${region.toUpperCase()}` : lang.toLowerCase();
}

/** Six-digit verification code. */
export const otpCode = (rand: () => number = Math.random) => String(100000 + Math.floor(rand() * 900000));

/** How long a verification code stays valid. The cod_otp template footer tells the customer this number. */
export const OTP_TTL_MINUTES = 60;

/** True when a code sent at `sentAt` can no longer be used. A reminder resend refreshes `sentAt`. */
export const otpExpired = (sentAt: Date | null, now: Date) =>
  !sentAt || now.getTime() - sentAt.getTime() > OTP_TTL_MINUTES * 60_000;

/** Body of a verification-code (Authentication) template message. */
export function buildOtpMessage(to: string, templateName: string, language: string, code: string) {
  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      components: [
        { type: "body", parameters: [{ type: "text", text: code }] },
        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
      ],
    },
  };
}

/** Order attribute written by the checkout extension (extensions/whatsapp-opt-in). */
export const OPT_IN_ATTRIBUTE = "_whatsapp_opt_in";

/** Pulls what we need from an orders/create webhook payload. */
export function extractOrder(p: OrderPayload): ExtractedOrder {
  const country = p.shipping_address?.country_code ?? p.billing_address?.country_code ?? null;
  const candidates = [p.phone, p.shipping_address?.phone, p.customer?.phone, p.billing_address?.phone];
  let phone: string | null = null;
  for (const c of candidates) {
    phone = normalizePhone(c, country);
    if (phone) break;
  }
  const customerName =
    p.customer?.first_name || p.shipping_address?.first_name || p.billing_address?.first_name || "there";
  return {
    orderId: p.admin_graphql_api_id,
    orderName: p.name,
    phone,
    rawPhone: candidates.find((c) => c && c.trim()) ?? null,
    locale: normalizeLocale(p.customer_locale),
    city: p.shipping_address?.city ?? null,
    customerId: p.customer?.id ? `gid://shopify/Customer/${p.customer.id}` : null,
    optIn: (p.note_attributes ?? []).some((a) => a.name === OPT_IN_ATTRIBUTE && a.value === "yes"),
    optInCopy: (p.note_attributes ?? []).find((a) => a.name === `${OPT_IN_ATTRIBUTE}_copy`)?.value ?? null,
    customerName,
    total: formatMoney(p.current_total_price, p.currency),
    isCod: isCodOrder(p.payment_gateway_names),
  };
}

/** Body of POST /{phone-number-id}/messages for a template message. */
export function buildTemplateMessage(
  to: string,
  templateName: string,
  language: string,
  params: string[],
  buttonPayloads: string[],
) {
  const components = [
    ...(params.length ? [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] : []),
    ...buttonPayloads.map((payload, i) => ({
      type: "button",
      sub_type: "quick_reply",
      index: String(i),
      parameters: [{ type: "payload", payload }],
    })),
  ];
  return {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: {
      name: templateName,
      language: { code: language },
      ...(components.length ? { components } : {}),
    },
  };
}

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=") || !appSecret) return false;
  const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const given = Buffer.from(header.slice(7));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const REPLY_ACTIONS = ["confirm", "cancel", "change", "good", "bad"] as const;
export type ReplyAction = (typeof REPLY_ACTIONS)[number];

export const buttonPayload = (action: ReplyAction, messageId: string) => `${action}:${messageId}`;

type FollowUpMsg = {
  type: string;
  status: string;
  reply: string | null;
  remindersSent: number;
  createdAt: Date;
  sentAt: Date | null;
};
type FollowUpPolicy = { retries: number; retryWaitHours: number; cancelAfterHours: number };

/** What to do with an unanswered COD verification: send a reminder, give up (cancel/tag), or nothing yet. */
export function followUpAction(m: FollowUpMsg, p: FollowUpPolicy, now: Date): "remind" | "give_up" | null {
  if (m.type !== "cod_order_verification" || m.reply || !m.sentAt) return null;
  if (!["sent", "delivered", "read"].includes(m.status)) return null;
  const hoursSince = (d: Date) => (now.getTime() - d.getTime()) / 3_600_000;
  if (p.cancelAfterHours > 0 && hoursSince(m.createdAt) >= p.cancelAfterHours) return "give_up";
  if (m.remindersSent < p.retries && hoursSince(m.sentAt) >= p.retryWaitHours) return "remind";
  return null;
}

export function parseButtonPayload(payload: string): { action: ReplyAction; messageId: string } | null {
  const [action, messageId] = payload.split(":");
  if (!messageId || !REPLY_ACTIONS.includes(action as ReplyAction)) return null;
  return { action: action as ReplyAction, messageId };
}

// ---- Cart recovery ----

/** Hours after abandonment for reminder steps 1, 2 and 3. */
export const CART_STEP_HOURS = [1, 24, 48];

/** Delays a merchant can pick for each cart reminder, in hours after the cart was abandoned. */
export const CART_DELAY_OPTIONS = [[1, 2, 3, 6, 12], [12, 24, 36, 48], [48, 72, 96, 120]];

/**
 * The three reminder delays for a shop: the merchant's choice, else the platform default (Ops > Configuration).
 * Step 3 keeps its old rule: 48 means "use the platform default", anything else is the shop's own (merchant or Ops).
 */
export function cartHours(s: { cartStep1Hours: number | null; cartStep2Hours: number | null; cartStep3Hours: number }, defaults: number[] = CART_STEP_HOURS) {
  return [s.cartStep1Hours ?? defaults[0] ?? 1, s.cartStep2Hours ?? defaults[1] ?? 24, s.cartStep3Hours === 48 ? defaults[2] ?? 48 : s.cartStep3Hours];
}
/** After this, an unrecovered cart counts as lost. */
export const CART_LOST_HOURS = 72;

export type CartDue = { step: number; send: boolean } | "lost" | null;

/**
 * What to do with an open checkout now. If several steps are overdue (the app was
 * offline, or Shopify reported the checkout late), only the latest is sent, so a
 * shopper never gets two reminders back to back.
 */
export function cartDue(
  c: { stepsDone: number; abandonedAt: Date },
  enabled: boolean[],
  now: Date,
  hours: number[] = CART_STEP_HOURS,
): CartDue {
  const ageH = (now.getTime() - c.abandonedAt.getTime()) / 3_600_000;
  if (c.stepsDone >= hours.length) return ageH >= Math.max(CART_LOST_HOURS, hours[hours.length - 1] + 24) ? "lost" : null;
  let step = -1;
  for (let i = c.stepsDone; i < hours.length; i++) if (ageH >= hours[i]) step = i;
  if (step < 0) return null;
  return { step, send: Boolean(enabled[step]) };
}

/** Short, hard-to-guess discount code, e.g. WA7K2M9Q. */
export function discountCode(rand: () => number = Math.random) {
  const A = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return "WA" + Array.from({ length: 6 }, () => A[Math.floor(rand() * A.length)]).join("");
}

// ---- Self-service ----

export const OPT_OUT = /^\s*(stop|unsubscribe|opt[\s-]?out)\s*[.!]*\s*$/i;

/** Interactive reply ids: "ss:<action>:<order gid>". */
export function parseSelfServiceId(id: string): { action: "return" | "address" | "reorder"; orderId: string } | null {
  const m = /^ss:(return|address|reorder):(gid:\/\/shopify\/Order\/\d+)$/.exec(id);
  return m ? { action: m[1] as "return" | "address" | "reorder", orderId: m[2] } : null;
}

/** Marketing template with only a first-name {{1}} (or no variables) can be sent to a whole segment. */
export function campaignTemplateFit(components: { type: string; format?: string; text?: string; buttons?: { type?: string; url?: string }[] }[]) {
  let bodyVars = 0;
  for (const c of components) {
    const vars = (c.text?.match(/\{\{\s*[^}]+\}\}/g) ?? []).length;
    if (c.type === "HEADER" && (vars || (c.format && c.format !== "TEXT"))) return null;
    if (c.type === "BODY") bodyVars = vars;
    if (c.type === "BUTTONS" && c.buttons?.some((b) => /\{\{/.test(b.url ?? ""))) return null;
  }
  return bodyVars <= 1 ? { hasName: bodyVars === 1 } : null;
}

