// A store's own WhatsApp number: connecting it with Meta's sign-up window (Embedded Signup), and letting go of it again.
import { randomInt } from "node:crypto";
import db from "../../db.server";
import { decrypt, encrypt } from "../core/crypto.server";
import { logJob } from "../core/platform.server";
import { updateSettings } from "../core/settings.server";
import { clearAccountIssue } from "./accountHealth.server";
import { forgetPhoneInfo } from "./cloudApi.server";
import { GRAPH_VERSION, META_APP_SECRET } from "./config.server";
import { setUpAccount } from "./library.server";

/** A problem the merchant can fix. */
export class ConnectError extends Error {}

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
  if (taken && taken.shop !== shop) throw new ConnectError("This number is already connected to another store.");
  if (phoneNumberId === process.env.WHATSAPP_PHONE_NUMBER_ID) throw new ConnectError("This is Sendev's shared number. Choose your own number.");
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

async function save(shop: string, c: { wabaId: string; phoneNumberId: string; token: string }) {
  const data = { wabaId: c.wabaId, phoneNumberId: c.phoneNumberId, accessToken: encrypt(c.token), appSecret: null };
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
  await save(shop, { wabaId: b.wabaId!, phoneNumberId: b.phoneNumberId!, token });
}

type Subscription = { object: string; callback_url?: string };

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
