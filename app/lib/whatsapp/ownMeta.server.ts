// A store's own WhatsApp number: connecting it (with Meta's sign-up window, or with the details of the merchant's
// own Meta app) and letting go of it again. Every value is checked with Meta before anything is saved.
import { randomInt } from "node:crypto";
import db from "../../db.server";
import { decrypt, encrypt } from "../core/crypto.server";
import { logJob } from "../core/platform.server";
import { updateSettings } from "../core/settings.server";
import { clearAccountIssue } from "./accountHealth.server";
import { forgetPhoneInfo } from "./cloudApi.server";
import { GRAPH_VERSION, META_APP_SECRET, verifyTokenFor } from "./config.server";
import { setUpAccount } from "./library.server";

/** A problem the merchant can fix; `field` is the form field it belongs to. */
export class ConnectError extends Error {
  constructor(message: string, public field?: "phoneNumberId" | "wabaId" | "token" | "secret") {
    super(message);
  }
}

type MetaError = { message?: string; error_user_msg?: string; code?: number };
class GraphError extends Error {
  constructor(message: string, public code?: number) {
    super(message);
  }
}

async function graph<T = Record<string, unknown>>(method: "GET" | "POST" | "DELETE", path: string, token: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ConnectError("Meta didn't respond. Please try again in a minute.");
  }
  const json = (await res.json().catch(() => ({}))) as T & { error?: MetaError };
  if (!res.ok || json.error) throw new GraphError(json.error?.error_user_msg || json.error?.message || `Meta error ${res.status}`, json.error?.code);
  return json;
}

const callbackUrl = () => {
  const url = process.env.SHOPIFY_APP_URL;
  return url?.startsWith("https://") ? `${url.replace(/\/$/, "")}/webhooks/whatsapp` : null;
};

/** The number must not belong to another store, nor be the app's shared number. */
async function checkFree(shop: string, phoneNumberId: string) {
  const taken = await db.wabaConnection.findUnique({ where: { phoneNumberId } });
  if (taken && taken.shop !== shop) throw new ConnectError("This number is already connected to another store.", "phoneNumberId");
  if (phoneNumberId === process.env.WHATSAPP_PHONE_NUMBER_ID) throw new ConnectError("This is the app's shared number. Enter the ID of your own number.", "phoneNumberId");
}

/** Registers the number for sending, unless Meta already lists it as connected (that would reset its PIN). */
async function register(phoneNumberId: string, token: string) {
  try {
    const { status } = await graph<{ status?: string }>("GET", `${phoneNumberId}?fields=status`, token);
    if (status === "CONNECTED") return;
    await graph("POST", `${phoneNumberId}/register`, token, { messaging_product: "whatsapp", pin: String(randomInt(100000, 1000000)) });
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    // 133005: the number has a two-step PIN already, set where it was used before.
    if ((e as GraphError).code === 133005) throw new ConnectError("This number has a two-step verification PIN. Turn it off in Meta's WhatsApp Manager (Phone numbers → Settings → Two-step verification), then connect again.");
    throw new ConnectError(`Meta couldn't activate this number: ${(e as Error).message}`);
  }
}

async function save(shop: string, c: { wabaId: string; phoneNumberId: string; token: string; secret: string | null }) {
  const data = { wabaId: c.wabaId, phoneNumberId: c.phoneNumberId, accessToken: encrypt(c.token), appSecret: c.secret && encrypt(c.secret) };
  await db.wabaConnection.upsert({ where: { shop }, create: { shop, ...data }, update: data });
  // Own number from now on: if it is ever removed, don't fall back to the shared one without asking.
  await updateSettings(shop, { sharedOff: true });
  forgetPhoneInfo(c.phoneNumberId);
  // Whatever held the number back (e.g. an expired token) is fixed: send the messages that were waiting for it.
  await clearAccountIssue(c.phoneNumberId);
  await db.message.updateMany({ where: { shop, status: "queued", lastErrorCode: { not: null } }, data: { availableAt: new Date() } });
  // Sends the app's messages and the template library to the account for approval, in the background.
  setUpAccount({ wabaId: c.wabaId, phoneNumberId: c.phoneNumberId, accessToken: c.token }).catch((e) => console.error("[templates] set up", e));
}

/** Meta's sign-up window finished: exchange its code and connect the number to the app's Meta app. */
export async function connectWithSignup(shop: string, b: { code?: string; wabaId?: string; phoneNumberId?: string }) {
  if (!b.code || !/^\d+$/.test(b.wabaId ?? "") || !/^\d+$/.test(b.phoneNumberId ?? "")) throw new ConnectError("Meta didn't finish the connection. Please try again.");
  await checkFree(shop, b.phoneNumberId!);
  const q = new URLSearchParams({ client_id: process.env.META_APP_ID ?? "", client_secret: META_APP_SECRET, code: b.code });
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?${q}`);
  const token = ((await res.json().catch(() => ({}))) as { access_token?: string }).access_token;
  if (!token) throw new ConnectError("Meta didn't return an access token. Please try again.");
  try {
    await graph("POST", `${b.wabaId}/subscribed_apps`, token, {});
  } catch (e) {
    throw new ConnectError(`Meta: ${(e as Error).message}`);
  }
  await register(b.phoneNumberId!, token);
  await save(shop, { wabaId: b.wabaId!, phoneNumberId: b.phoneNumberId!, token, secret: null });
}

type TokenInfo = { data?: { is_valid?: boolean; expires_at?: number; scopes?: string[] } };
type Subscription = { object: string; callback_url?: string; active?: boolean; fields?: { name: string }[] };
const FIELDS = ["messages", "message_template_status_update"];

/**
 * Connects the merchant's own Meta app and number. An empty token or secret keeps the saved one, so a new token
 * can be entered without typing everything again.
 */
export async function connectOwnApp(shop: string, b: { phoneNumberId?: string; wabaId?: string; token?: string; secret?: string }) {
  const saved = await db.wabaConnection.findUnique({ where: { shop } });
  const phoneNumberId = String(b.phoneNumberId ?? "").trim();
  const wabaId = String(b.wabaId ?? "").trim();
  const token = String(b.token ?? "").trim() || (saved ? decrypt(saved.accessToken) : "");
  const secret = String(b.secret ?? "").trim() || (saved?.appSecret ? decrypt(saved.appSecret) : "");
  if (!/^\d{5,}$/.test(phoneNumberId)) throw new ConnectError("Enter the Phone number ID: digits only. It is not the phone number itself.", "phoneNumberId");
  if (!/^\d{5,}$/.test(wabaId)) throw new ConnectError("Enter the WhatsApp Business Account ID: digits only.", "wabaId");
  if (token.length < 50 || /\s/.test(token)) throw new ConnectError("Paste the whole access token.", "token");
  if (!/^[0-9a-f]{32}$/i.test(secret)) throw new ConnectError("Paste the App secret: 32 letters and digits, from App settings → Basic.", "secret");
  await checkFree(shop, phoneNumberId);

  // Which app the token belongs to, and whether the secret is that app's.
  let appId: string;
  try {
    appId = (await graph<{ id: string }>("GET", "app?fields=id", token)).id;
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError("Meta doesn't accept this access token. It may have expired or be incomplete.", "token");
  }
  const appToken = `${appId}|${secret}`;
  let info: TokenInfo["data"];
  try {
    info = (await graph<TokenInfo>("GET", `debug_token?input_token=${encodeURIComponent(token)}`, appToken)).data;
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError("This App secret doesn't belong to the same Meta app as the access token.", "secret");
  }
  if (!info?.is_valid) throw new ConnectError("Meta doesn't accept this access token. It may have expired.", "token");
  const missing = ["whatsapp_business_messaging", "whatsapp_business_management"].filter((s) => !info?.scopes?.includes(s));
  if (missing.length) throw new ConnectError(`The access token is missing this permission: ${missing.join(", ")}. Create a new token with both WhatsApp permissions.`, "token");
  if (info.expires_at && info.expires_at * 1000 < Date.now() + 7 * 86_400_000) {
    throw new ConnectError("This is a temporary access token, so messages would stop when it expires. Create a permanent one for a system user (expiration: Never).", "token");
  }

  // The number must be on this WhatsApp account.
  let numbers: { id: string }[];
  try {
    numbers = (await graph<{ data?: { id: string }[] }>("GET", `${wabaId}/phone_numbers?fields=id&limit=100`, token)).data ?? [];
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError("Meta can't find this WhatsApp Business Account with your access token. Check the ID, and that the system user has access to the account.", "wabaId");
  }
  if (!numbers.some((n) => n.id === phoneNumberId)) throw new ConnectError("This Phone number ID isn't on that WhatsApp Business Account. Copy both from the same page in Meta.", "phoneNumberId");

  await register(phoneNumberId, token);
  await pointWebhook(appId, appToken, wabaId, token);
  await save(shop, { wabaId, phoneNumberId, token, secret });
}

/** Makes Meta send this account's replies and delivery reports to the app. */
async function pointWebhook(appId: string, appToken: string, wabaId: string, token: string) {
  const callback = callbackUrl();
  if (!callback) return; // local development without a public address
  try {
    const subs = (await graph<{ data?: Subscription[] }>("GET", `${appId}/subscriptions`, appToken)).data ?? [];
    const current = subs.find((s) => s.object === "whatsapp_business_account");
    // The merchant's Meta app may already serve another tool: then its address stays as it is, and only this
    // WhatsApp account is sent to us (the override below).
    if (!current?.callback_url || current.callback_url === callback) {
      await graph("POST", `${appId}/subscriptions`, appToken, {
        object: "whatsapp_business_account", callback_url: callback, verify_token: verifyTokenFor(wabaId), fields: FIELDS.join(","), include_values: true,
      });
    } else if (FIELDS.some((f) => !current.fields?.some((x) => x.name === f))) {
      throw new ConnectError("Your Meta app isn't set to report WhatsApp replies. In Meta, open WhatsApp → Configuration → Webhook fields, subscribe to “messages” and “message_template_status_update”, then connect again.");
    }
    await graph("POST", `${wabaId}/subscribed_apps`, token, { override_callback_uri: callback, verify_token: verifyTokenFor(wabaId) });
  } catch (e) {
    if (e instanceof ConnectError) throw e;
    throw new ConnectError(`Meta couldn't connect replies and delivery reports to the app: ${(e as Error).message}`);
  }
}

/** Removes a store's own number. Meta is told to stop sending its events here; if that fails, they are ignored. */
export async function disconnectOwn(shop: string) {
  const c = await db.wabaConnection.findUnique({ where: { shop } });
  await db.wabaConnection.deleteMany({ where: { shop } });
  if (!c) return;
  forgetPhoneInfo(c.phoneNumberId);
  await clearAccountIssue(c.phoneNumberId);
  const shared = c.wabaId === process.env.WHATSAPP_BUSINESS_ACCOUNT_ID || (await db.wabaConnection.count({ where: { wabaId: c.wabaId } })) > 0;
  if (shared) return;
  try {
    const token = decrypt(c.accessToken);
    if (!c.appSecret) return void (await graph("DELETE", `${c.wabaId}/subscribed_apps`, token));
    // The merchant's own Meta app may be used elsewhere: only undo what connecting did.
    await graph("POST", `${c.wabaId}/subscribed_apps`, token);
    const appId = (await graph<{ id: string }>("GET", "app?fields=id", token)).id;
    const appToken = `${appId}|${decrypt(c.appSecret)}`;
    const subs = (await graph<{ data?: Subscription[] }>("GET", `${appId}/subscriptions`, appToken)).data ?? [];
    if (subs.some((s) => s.object === "whatsapp_business_account" && s.callback_url === callbackUrl())) {
      await graph("DELETE", `${appId}/subscriptions?object=whatsapp_business_account`, appToken);
    }
  } catch (e) {
    await logJob("whatsapp_disconnect", false, `${shop}: ${(e as Error).message}`);
  }
}
