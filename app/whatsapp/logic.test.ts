import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  normalizePhone,
  isCodOrder,
  formatMoney,
  extractOrder,
  buildTemplateMessage,
  verifyMetaSignature,
  parseButtonPayload,
  buttonPayload,
  followUpAction,
  cartDue,
  cartHours,
  discountCode,
  parseSelfServiceId,
  OPT_OUT,
  campaignTemplateFit,
} from "./logic.ts";

const H = 3_600_000;
const NOW = new Date("2026-11-06T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * H);
const policy = { retries: 1, retryWaitHours: 6, cancelAfterHours: 24 };
const codMsg = { type: "cod_order_verification", status: "delivered", reply: null, remindersSent: 0, createdAt: ago(7), sentAt: ago(7) };

test("followUpAction: reminder after the wait, if retries are left", () => {
  assert.equal(followUpAction(codMsg, policy, NOW), "remind");
  assert.equal(followUpAction({ ...codMsg, sentAt: ago(5) }, policy, NOW), null);
  assert.equal(followUpAction({ ...codMsg, remindersSent: 1 }, policy, NOW), null);
  assert.equal(followUpAction(codMsg, { ...policy, retries: 0 }, NOW), null);
});

test("followUpAction: gives up after the cancel window", () => {
  const old = { ...codMsg, createdAt: ago(25), sentAt: ago(10), remindersSent: 1 };
  assert.equal(followUpAction(old, policy, NOW), "give_up");
  // cancel window wins over a pending reminder
  assert.equal(followUpAction({ ...old, remindersSent: 0 }, policy, NOW), "give_up");
  // 0 = never give up automatically
  assert.equal(followUpAction(old, { ...policy, cancelAfterHours: 0 }, NOW), null);
});

test("followUpAction: nothing for replied, unsent or non-COD messages", () => {
  assert.equal(followUpAction({ ...codMsg, reply: "confirm" }, policy, NOW), null);
  assert.equal(followUpAction({ ...codMsg, status: "queued" }, policy, NOW), null);
  assert.equal(followUpAction({ ...codMsg, status: "failed", createdAt: ago(30) }, policy, NOW), null);
  assert.equal(followUpAction({ ...codMsg, type: "order_confirmation" }, policy, NOW), null);
});

test("normalizePhone handles local, +, 00 and spaced formats", () => {
  assert.equal(normalizePhone("0300 1234567", "PK"), "923001234567");
  assert.equal(normalizePhone("+92 300-1234567"), "923001234567");
  assert.equal(normalizePhone("0092 300 1234567"), "923001234567");
  assert.equal(normalizePhone("+1 (415) 555-2671"), "14155552671");
  assert.equal(normalizePhone("12345"), null);
  assert.equal(normalizePhone(null), null);
  assert.equal(normalizePhone(""), null);
});

test("isCodOrder detects COD gateway names", () => {
  assert.equal(isCodOrder(["Cash on Delivery (COD)"]), true);
  assert.equal(isCodOrder(["cash_on_delivery"]), true);
  assert.equal(isCodOrder(["COD"]), true);
  assert.equal(isCodOrder(["shopify_payments"]), false);
  assert.equal(isCodOrder(["bogus"]), false);
  assert.equal(isCodOrder(undefined), false);
});

test("formatMoney formats with currency code", () => {
  assert.equal(formatMoney("2500.00", "PKR"), "PKR 2,500.00");
  assert.equal(formatMoney("19.5", "USD"), "USD 19.50");
});

const basePayload = {
  admin_graphql_api_id: "gid://shopify/Order/1",
  name: "#1001",
  current_total_price: "2500.00",
  currency: "PKR",
  payment_gateway_names: ["Cash on Delivery (COD)"],
  phone: null,
  customer: { first_name: "Ali", phone: null },
  shipping_address: { first_name: "Ali", phone: "0300 1234567", country_code: "PK" },
  billing_address: null,
};

test("extractOrder reads phone from shipping address with country fallback", () => {
  const o = extractOrder(basePayload);
  assert.deepEqual(o, {
    orderId: "gid://shopify/Order/1",
    orderName: "#1001",
    phone: "923001234567",
    rawPhone: "0300 1234567",
    customerId: null,
    optIn: false,
    optInCopy: null,
    locale: null,
    city: null,
    customerName: "Ali",
    total: "PKR 2,500.00",
    isCod: true,
  });
});

test("extractOrder prefers order phone and returns null phone when none", () => {
  assert.equal(extractOrder({ ...basePayload, phone: "+14155552671" })!.phone, "14155552671");
  const none = extractOrder({ ...basePayload, shipping_address: null });
  assert.equal(none!.phone, null);
  assert.equal(none!.customerName, "Ali");
});

test("extractOrder falls back to 'there' when no name", () => {
  const o = extractOrder({ ...basePayload, customer: null, shipping_address: { phone: "+923001234567" } });
  assert.equal(o!.customerName, "there");
});

test("buildTemplateMessage builds body params and quick-reply payloads", () => {
  const msg = buildTemplateMessage("923001234567", "cod_order_verification", "en", ["Ali", "#1001"], ["A", "B"]);
  assert.deepEqual(msg, {
    messaging_product: "whatsapp",
    to: "923001234567",
    type: "template",
    template: {
      name: "cod_order_verification",
      language: { code: "en" },
      components: [
        { type: "body", parameters: [{ type: "text", text: "Ali" }, { type: "text", text: "#1001" }] },
        { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "A" }] },
        { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "B" }] },
      ],
    },
  });
});

test("buildTemplateMessage omits components when there are no params", () => {
  const msg = buildTemplateMessage("1", "hello_world", "en_US", [], []);
  assert.equal("components" in msg.template, false);
});

test("verifyMetaSignature accepts valid and rejects invalid signatures", () => {
  const body = '{"a":1}';
  const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
  assert.equal(verifyMetaSignature(body, sig, "secret"), true);
  assert.equal(verifyMetaSignature(body, sig, "other"), false);
  assert.equal(verifyMetaSignature(body, null, "secret"), false);
  assert.equal(verifyMetaSignature(body, "sha256=abc", "secret"), false);
});

test("button payloads round-trip", () => {
  assert.deepEqual(parseButtonPayload(buttonPayload("confirm", "msg_1")), { action: "confirm", messageId: "msg_1" });
  assert.equal(parseButtonPayload("random text"), null);
  assert.equal(parseButtonPayload("delete:msg_1"), null);
});

test("cartDue: waits, sends latest overdue step, marks lost", () => {
  const now = new Date("2026-11-06T12:00:00Z");
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const on = [true, true, true];
  assert.equal(cartDue({ stepsDone: 0, abandonedAt: ago(0.5) }, on, now), null);
  assert.deepEqual(cartDue({ stepsDone: 0, abandonedAt: ago(2) }, on, now), { step: 0, send: true });
  assert.deepEqual(cartDue({ stepsDone: 0, abandonedAt: ago(30) }, on, now), { step: 1, send: true });
  assert.deepEqual(cartDue({ stepsDone: 1, abandonedAt: ago(30) }, [true, false, true], now), { step: 1, send: false });
  assert.equal(cartDue({ stepsDone: 1, abandonedAt: ago(10) }, on, now), null);
  assert.equal(cartDue({ stepsDone: 3, abandonedAt: ago(50) }, on, now), null);
  assert.equal(cartDue({ stepsDone: 3, abandonedAt: ago(80) }, on, now), "lost");
});

test("discountCode format", () => {
  assert.match(discountCode(), /^WA[A-Z2-9]{6}$/);
});

test("self-service ids and opt-out", () => {
  assert.deepEqual(parseSelfServiceId("ss:return:gid://shopify/Order/12"), { action: "return", orderId: "gid://shopify/Order/12" });
  assert.equal(parseSelfServiceId("ss:track:gid://shopify/Order/12"), null); // order tracking was removed
  assert.equal(parseSelfServiceId("ss:delete:gid://shopify/Order/12"), null);
  assert.ok(OPT_OUT.test(" Stop "));
  assert.ok(!OPT_OUT.test("don't stop the order"));
});

test("campaignTemplateFit", () => {
  assert.deepEqual(campaignTemplateFit([{ type: "BODY", text: "Hi {{1}}, sale!" }]), { hasName: true });
  assert.deepEqual(campaignTemplateFit([{ type: "BODY", text: "Sale!" }]), { hasName: false });
  assert.equal(campaignTemplateFit([{ type: "BODY", text: "{{1}} {{2}}" }]), null);
  assert.equal(campaignTemplateFit([{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "x" }]), null);
});

test("validateTemplateEdit", async () => {
  const { validateTemplateEdit, versionName } = await import("./templates.ts");
  const orig = { body: "Hi {{1}}, order {{2}} is ready.", quickReplies: ["Yes", "No"] };
  assert.deepEqual(validateTemplateEdit(orig, "Salaam {{1}}, order {{2}} tayyar hai.", ["Haan", "Nahi"]), []);
  assert.match(validateTemplateEdit(orig, "Salaam {{1}}, tayyar hai.", ["a", "b"]).join(), /Missing variable \{\{2\}\}/);
  assert.match(validateTemplateEdit(orig, "Hi {{1}} {{2}} {{3}} ok", ["a", "b"]).join(), /Unknown variable \{\{3\}\}/);
  assert.match(validateTemplateEdit(orig, "{{1}} order {{2}} ok", ["a", "b"]).join(), /start or end/);
  assert.match(validateTemplateEdit(orig, "Hi {{1}} order {{2}} ok", ["a"]).join(), /exactly 2 buttons/);
  assert.equal(versionName("order_confirmation", 1), "order_confirmation");
  assert.equal(versionName("order_confirmation", 3), "order_confirmation_v3");
});

test("extractOrder: keeps invalid raw phone and reads checkout opt-in", () => {
  const o = extractOrder({
    ...basePayload,
    shipping_address: { first_name: "Ali", phone: "12345", country_code: "PK" },
    customer: { id: 7, first_name: "Ali", phone: null },
    note_attributes: [{ name: "_whatsapp_opt_in", value: "yes" }],
  });
  assert.equal(o.phone, null);
  assert.equal(o.rawPhone, "12345");
  assert.equal(o.customerId, "gid://shopify/Customer/7");
  assert.equal(o.optIn, true);
});

test("totp matches the RFC 6238 test vector", async () => {
  const { totp, checkTotp } = await import("./totp.ts");
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // ASCII 12345678901234567890
  assert.equal(totp(secret, 1), "287082");
  assert.ok(checkTotp(secret, "287082", 59_000));
  assert.ok(!checkTotp(secret, "000000", 59_000));
});

test("locale and verification code helpers", async () => {
  const { normalizeLocale, otpCode, buildOtpMessage } = await import("./logic.ts");
  assert.equal(normalizeLocale("ur-PK"), "ur");
  assert.equal(normalizeLocale("pt-BR"), "pt_BR");
  assert.equal(normalizeLocale(null), null);
  assert.match(otpCode(), /^\d{6}$/);
  const m = buildOtpMessage("92300", "cod_otp", "en", "123456");
  assert.equal(m.template.components[1].sub_type, "url");
});

test("verification code expires after OTP_TTL_MINUTES", async () => {
  const { otpExpired, OTP_TTL_MINUTES } = await import("./logic.ts");
  const sent = new Date("2026-11-15T10:00:00Z");
  const at = (min: number) => new Date(sent.getTime() + min * 60_000);
  assert.equal(otpExpired(sent, at(OTP_TTL_MINUTES - 1)), false);
  assert.equal(otpExpired(sent, at(OTP_TTL_MINUTES + 1)), true);
  assert.equal(otpExpired(null, at(0)), true);
});

test("cart step 3 honours a per-shop hours override", () => {
  const now = new Date("2026-11-06T12:00:00Z");
  const abandonedAt = new Date(now.getTime() - 50 * 3_600_000);
  assert.deepEqual(cartDue({ stepsDone: 2, abandonedAt }, [true, true, true], now), { step: 2, send: true });
  assert.equal(cartDue({ stepsDone: 2, abandonedAt }, [true, true, true], now, [1, 24, 96]), null);
});

test("12-hour time entry and store time zone conversion", async () => {
  const { parseTime12, formatTime12, zonedTimeToUtc, formatWhen, todayIn } = await import("./time.ts");
  assert.deepEqual(parseTime12("2:30 PM"), { hour: 14, minute: 30 });
  assert.deepEqual(parseTime12("2pm"), { hour: 14, minute: 0 });
  assert.deepEqual(parseTime12("12:05 am"), { hour: 0, minute: 5 });
  assert.deepEqual(parseTime12("12 PM"), { hour: 12, minute: 0 });
  assert.deepEqual(parseTime12("14:30"), { hour: 14, minute: 30 });
  for (const bad of ["13 PM", "0 AM", "7", "2:75 PM", "noon", ""]) assert.equal(parseTime12(bad), null, bad);
  assert.equal(formatTime12(0, 5), "12:05 AM");
  assert.equal(formatTime12(14, 30), "2:30 PM");
  // Karachi is UTC+5 with no daylight saving.
  assert.equal(zonedTimeToUtc("2026-11-16", 14, 30, "Asia/Karachi").toISOString(), "2026-11-16T09:30:00.000Z");
  // New York across the 1 Nov 2026 DST change: EDT (UTC-4) before, EST (UTC-5) after.
  assert.equal(zonedTimeToUtc("2026-10-30", 9, 0, "America/New_York").toISOString(), "2026-10-30T13:00:00.000Z");
  assert.equal(zonedTimeToUtc("2026-11-02", 9, 0, "America/New_York").toISOString(), "2026-11-02T14:00:00.000Z");
  assert.equal(formatWhen("2026-11-16T09:30:00Z", "Asia/Karachi"), "Nov 16, 2:30 PM");
  assert.equal(todayIn("Asia/Karachi", new Date("2026-11-15T20:00:00Z")), "2026-11-16");
});

test("AI keys: provider from key prefix and platform key choice", async () => {
  const { detectProvider } = await import("./aiKeys.ts");
  assert.equal(detectProvider(" sk-ant-api03-abc "), "anthropic");
  assert.equal(detectProvider("sk-proj-abc"), "openai");
  assert.equal(detectProvider("sk-abc"), "openai");
  assert.equal(detectProvider("AIzaSyAbc"), "gemini");
  assert.equal(detectProvider("AQ.Ab8RN6abc"), "gemini");
  assert.equal(detectProvider("hello"), null);
});

test("cartHours: merchant delays, else platform defaults; 48 on step 3 means default", () => {
  const none = { cartStep1Hours: null, cartStep2Hours: null, cartStep3Hours: 48 };
  assert.deepEqual(cartHours(none), [1, 24, 48]);
  assert.deepEqual(cartHours(none, [2, 20, 60]), [2, 20, 60]);
  assert.deepEqual(cartHours({ cartStep1Hours: 3, cartStep2Hours: 36, cartStep3Hours: 96 }, [2, 20, 60]), [3, 36, 96]);
  // Custom delays move the steps: at 30 hours with reminder 2 set to 36, nothing is due after reminder 1.
  const now = new Date("2026-01-10T00:00:00Z");
  const at = new Date(now.getTime() - 30 * 3_600_000);
  assert.equal(cartDue({ stepsDone: 1, abandonedAt: at }, [true, true, true], now, [3, 36, 96]), null);
});
