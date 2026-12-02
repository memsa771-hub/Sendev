// Points Meta's WhatsApp webhook at this app when the server starts.
// In development the tunnel address changes on every restart, so this saves pasting it into Meta each time.
// Production does it too unless META_AUTO_WEBHOOK=off.
import { GRAPH_VERSION, WEBHOOK_VERIFY_TOKEN } from "./config.server";
import { logJob } from "../core/platform.server";

export async function registerMetaWebhook() {
  const appUrl = process.env.SHOPIFY_APP_URL;
  const { META_APP_ID: appId, META_APP_SECRET: secret, WHATSAPP_BUSINESS_ACCOUNT_ID: wabaId, WHATSAPP_ACCESS_TOKEN: token } = process.env;
  if (process.env.META_AUTO_WEBHOOK === "off" || !appUrl?.startsWith("https://") || !appId || !secret || !WEBHOOK_VERIFY_TOKEN) return;
  const callback = `${appUrl.replace(/\/$/, "")}/webhooks/whatsapp`;
  try {
    const body = new URLSearchParams({
      object: "whatsapp_business_account",
      callback_url: callback,
      verify_token: WEBHOOK_VERIFY_TOKEN,
      fields: "messages,message_template_status_update",
      include_values: "true",
      access_token: `${appId}|${secret}`,
    });
    const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${appId}/subscriptions`, { method: "POST", body });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
    if (!json.success) throw new Error(json.error?.message || `HTTP ${res.status}`);
    // The WhatsApp account must also send its events to this app.
    if (wabaId && token) {
      await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${wabaId}/subscribed_apps`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
    }
    console.log(`[meta] WhatsApp webhook connected: ${callback}`);
    await logJob("meta_webhook_setup", true);
  } catch (e) {
    console.error("[meta] couldn't connect the WhatsApp webhook:", (e as Error).message);
    await logJob("meta_webhook_setup", false, (e as Error).message);
  }
}
