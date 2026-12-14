import { useEffect, useRef, useState } from "react";
import { setUpAccount } from "../lib/whatsapp/library.server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, META_APP_SECRET, getConnection } from "../lib/whatsapp/config.server";
import { encrypt } from "../lib/core/crypto.server";
import { useToast, useT, val } from "../components/admin";
import { dayLabel } from "../components/ui";
import { Badge, Facts, PageHead, Section, WHATSAPP_TABS } from "../components/mfs";
import { getPhoneInfo, sendMessage, WhatsAppError } from "../lib/whatsapp/cloudApi.server";
import { buildTemplateMessage, normalizePhone } from "../lib/core/logic";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { flushQueue } from "../lib/whatsapp/queue.server";
import { rotateKey } from "../lib/core/apikeys.server";

const STEP_TEST = 3; // Dashboard setup step "Send yourself a test message" (ShopSettings.setupDone)

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conn = await getConnection(session.shop);
  const phone = conn ? await getPhoneInfo(conn) : null;
  const [own, s, queued, key] = await Promise.all([
    db.wabaConnection.findUnique({ where: { shop: session.shop }, select: { shop: true } }),
    getSettings(session.shop),
    db.message.groupBy({ by: ["priority"], where: { shop: session.shop, status: "queued" }, _count: true }),
    db.shopApiKey.findUnique({ where: { shop: session.shop } }),
  ]);
  return {
    deliveryPriority: s.deliveryPriority,
    queued: Object.fromEntries(queued.map((q) => [q.priority, q._count])) as Record<number, number>,
    apiKey: key ? { last4: key.last4, graceUntil: key.oldValidUntil && key.oldValidUntil.getTime() > Date.now() ? key.oldValidUntil.toISOString() : null } : null,
    metaAppId: process.env.META_APP_ID || "Not set",
    webhookUrl: `${process.env.SHOPIFY_APP_URL || "https://<your-app-url>"}/webhooks/whatsapp`,
    connected: !!conn, sharedAvailable: !!(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID && process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_ACCESS_TOKEN), reachable: !!phone, phone, wabaId: conn?.wabaId ?? null, own: !!own,
    signup: process.env.META_EMBEDDED_CONFIG_ID && process.env.META_APP_ID
      ? { appId: process.env.META_APP_ID, configId: process.env.META_EMBEDDED_CONFIG_ID, version: GRAPH_VERSION }
      : null,
  };
};

async function graph(path: string, token: string, body: object) {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; error_user_msg?: string } };
  if (!res.ok) throw new Error(json.error?.error_user_msg || json.error?.message || `Meta error ${res.status}`);
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as { intent: string; code?: string; wabaId?: string; phoneNumberId?: string; phone?: string; deliveryPriority?: string };
  if (b.intent === "delivery") {
    if (!["high", "normal", "cost"].includes(String(b.deliveryPriority))) return { ok: false, message: "Unknown delivery mode" };
    await updateSettings(session.shop, { deliveryPriority: String(b.deliveryPriority) });
    return { ok: true, message: "Delivery mode saved" };
  }
  if (b.intent === "flush") {
    const { flushed, left } = await flushQueue(session.shop);
    return { ok: true, message: flushed ? (left ? `Queue sent. ${left} still waiting for their order's confirmation or a retry.` : "Queue sent") : "Nothing to send. The queue is empty." };
  }
  if (b.intent === "rotate_key") {
    return { ok: true, message: "New API key created", key: await rotateKey(session.shop) };
  }
  if (b.intent === "test") {
    // Meta's pre-approved hello_world template, to check messages arrive. Ticks the Dashboard setup step.
    const to = normalizePhone(String(b.phone ?? ""));
    if (!to) return { ok: false, message: "Enter the number with country code, for example +92 300 1234567" };
    const conn = await getConnection(session.shop);
    if (!conn) return { ok: false, message: "Connect WhatsApp first." };
    try {
      await sendMessage(conn, buildTemplateMessage(to, "hello_world", "en_US", [], []));
    } catch (e) {
      return { ok: false, message: `Meta: ${e instanceof WhatsAppError ? e.message : String(e)}` };
    }
    const s = await getSettings(session.shop);
    const done = new Set(JSON.parse(s.setupDone) as number[]).add(STEP_TEST);
    await db.shopSettings.update({ where: { shop: session.shop }, data: { setupDone: JSON.stringify([...done]) } });
    return { ok: true, message: `Test message sent to +${to}` };
  }
  if (b.intent === "disconnect") {
    await db.wabaConnection.deleteMany({ where: { shop: session.shop } });
    await updateSettings(session.shop, { sharedOff: true });
    return { ok: true, message: "WhatsApp disconnected" };
  }
  if (b.intent === "use_shared") {
    await updateSettings(session.shop, { sharedOff: false });
    return { ok: true, message: "Connected to the app's shared number" };
  }
  if (!b.code || !/^\d+$/.test(b.wabaId ?? "") || !/^\d+$/.test(b.phoneNumberId ?? "")) return { ok: false, message: "Meta didn't finish the connection. Please try again." };
  // Before touching Meta: registering would reset the other store's two-step PIN on that number.
  const taken = await db.wabaConnection.findUnique({ where: { phoneNumberId: b.phoneNumberId! } });
  if (taken && taken.shop !== session.shop) return { ok: false, message: "This number is already connected to another store." };
  try {
    const url = `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?client_id=${process.env.META_APP_ID}&client_secret=${META_APP_SECRET}&code=${encodeURIComponent(b.code)}`;
    const res = await fetch(url);
    const token = ((await res.json()) as { access_token?: string }).access_token;
    if (!token) return { ok: false, message: "Meta didn't return an access token. Please try again." };
    await graph(`${b.wabaId}/subscribed_apps`, token, {});
    await graph(`${b.phoneNumberId}/register`, token, { messaging_product: "whatsapp", pin: String(100000 + Math.floor(Math.random() * 900000)) });
    const data = { wabaId: b.wabaId!, phoneNumberId: b.phoneNumberId!, accessToken: encrypt(token) };
    await db.wabaConnection.upsert({ where: { shop: session.shop }, create: { shop: session.shop, ...data }, update: data });
    // New account: send the app's messages and the template library to Meta for approval (in the background).
    setUpAccount({ wabaId: data.wabaId, phoneNumberId: data.phoneNumberId, accessToken: token }).catch((e) => console.error("[templates] set up", e));
    return { ok: true, message: "WhatsApp connected. Your messages were sent to WhatsApp for approval." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
};

type FB = { init: (o: object) => void; login: (cb: (r: { authResponse?: { code?: string } }) => void, o: object) => void };

function Quality({ q }: { q?: string }) {
  if (q === "GREEN") return <Badge tone="yes">High</Badge>;
  if (q === "YELLOW") return <Badge tone="hold">Medium</Badge>;
  if (q === "RED") return <Badge tone="no">Low · campaigns paused</Badge>;
  return <Badge>Unknown</Badge>;
}

export default function WhatsAppConnection() {
  const t = useT();
  const { connected, sharedAvailable, reachable, phone, wabaId, own, signup, deliveryPriority, queued, apiKey, metaAppId, webhookUrl } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const session = useRef<{ wabaId?: string; phoneNumberId?: string }>({});
  const [ready, setReady] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const waiting = Object.values(queued).reduce((a, b) => a + b, 0);
  const post = (body: Record<string, string>) => fetcher.submit(body, { method: "post", encType: "application/json" });
  const newKey = fetcher.data && "key" in fetcher.data ? (fetcher.data as { key?: string }).key : undefined;

  useEffect(() => {
    if (!signup) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://www.facebook.com" && e.origin !== "https://web.facebook.com") return;
      try {
        const d = JSON.parse(e.data);
        if (d.type === "WA_EMBEDDED_SIGNUP" && d.event === "FINISH") session.current = { wabaId: d.data.waba_id, phoneNumberId: d.data.phone_number_id };
      } catch {
        /* other Facebook messages are not JSON */
      }
    };
    window.addEventListener("message", onMessage);
    const script = document.createElement("script");
    script.src = "https://connect.facebook.net/en_US/sdk.js";
    script.async = true;
    script.onload = () => {
      (window as unknown as { FB: FB }).FB.init({ appId: signup.appId, autoLogAppEvents: true, xfbml: false, version: signup.version });
      setReady(true);
    };
    document.body.appendChild(script);
    return () => window.removeEventListener("message", onMessage);
  }, [signup]);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message, !fetcher.data.ok);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = () =>
    (window as unknown as { FB: FB }).FB.login(
      (r) => {
        if (r.authResponse?.code) fetcher.submit({ intent: "connect", code: r.authResponse.code, ...session.current }, { method: "post", encType: "application/json" });
      },
      { config_id: signup!.configId, response_type: "code", override_default_response_type: true, extras: { sessionInfoVersion: "3" } },
    );

  return (
    <s-page heading={t("WhatsApp")}>
      <PageHead icon="message" title={"WhatsApp"} sub={"Your connected number and who signed up for offers"} tabs={WHATSAPP_TABS} back="/app/settings" />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>

      {connected && !reachable && (
        <s-banner tone="critical" heading="Meta didn't respond">
          The access token may have expired or been revoked. Create a new permanent token in Meta Business Settings and update it on the server.
        </s-banner>
      )}

      {connected ? (
        <Section heading="Connected number" sub="The WhatsApp Business number your store sends from"
          action={<s-button tone="critical" commandFor="disconnect-modal" command="--show">Disconnect</s-button>}>
          <Facts rows={[
            ["Status", reachable ? <Badge tone="yes">Connected</Badge> : <Badge tone="no">Not responding</Badge>],
            ["Number", phone?.display_phone_number ?? "—"],
            ["Business name", phone?.verified_name ?? "—"],
            ["Quality rating", <Quality key="q" q={phone?.quality_rating} />],
            ["WhatsApp Business Account", wabaId ?? "—"],
            ["Connection type", own ? "Your own number · Official WhatsApp Cloud API" : "The app's shared number · Official WhatsApp Cloud API"],
          ]} />
        </Section>
      ) : null}

      {connected && (
        <Section heading="Send a test message" sub="Sends Meta's ready-made “hello_world” message, to check that messages reach your phone">
          <div id="test" />
          <s-stack gap="base">
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field label="Your WhatsApp number" placeholder="+92 300 1234567" value={testPhone} onInput={(e) => setTestPhone(val(e))} />
              <s-button loading={fetcher.state !== "idle"} disabled={!testPhone.trim()} onClick={() => fetcher.submit({ intent: "test", phone: testPhone }, { method: "post", encType: "application/json" })}>Send test</s-button>
            </s-stack>
          </s-stack>
        </Section>
      )}

      {!connected && !signup && (
        <Section heading="Connect WhatsApp" sub="Start sending from the app's WhatsApp number">
          <s-stack gap="base">
            <s-paragraph>
              Messages go out through Meta&apos;s official WhatsApp Cloud API from the app&apos;s verified business number. There is no device linking or QR code.
            </s-paragraph>
            {sharedAvailable ? (
              <s-stack direction="inline" gap="base">
                <s-button variant="primary" loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "use_shared" }, { method: "post", encType: "application/json" })}>Start sending</s-button>
              </s-stack>
            ) : (
              <s-text color="subdued">WhatsApp sending is being set up for this store. Contact support if this message stays.</s-text>
            )}
          </s-stack>
        </Section>
      )}

      {!connected && signup && (
        <Section heading="Connect your WhatsApp Business number" sub="Sign in with Meta to link your number">
          <s-stack gap="base">
            <s-paragraph>
              This app only uses Meta&apos;s official WhatsApp Cloud API. There is no device linking or QR code, so your number isn&apos;t at risk of a ban.
            </s-paragraph>
            <s-ordered-list>
              <s-list-item>Sign in with your Meta Business account in a secure Meta window.</s-list-item>
              <s-list-item>Choose your WhatsApp Business number, or register a new one. The number stays yours.</s-list-item>
              <s-list-item>Meta may ask for business details. Verification unlocks higher messaging limits.</s-list-item>
            </s-ordered-list>
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-button variant="primary" disabled={!ready} loading={fetcher.state !== "idle"} onClick={connect}>Connect with Meta</s-button>
            </s-stack>
            {sharedAvailable && (
              <>
                <s-divider />
                <s-stack direction="inline" gap="base" alignItems="center" justifyContent="space-between">
                  <s-stack gap="small-300">
                    <s-text type="strong">No WhatsApp Business number yet?</s-text>
                    <s-text color="subdued">Send from the app&apos;s shared number for now, and switch to your own later.</s-text>
                  </s-stack>
                  <s-button loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "use_shared" }, { method: "post", encType: "application/json" })}>Use the app&apos;s shared number</s-button>
                </s-stack>
              </>
            )}
          </s-stack>
        </Section>
      )}

      <Section heading="Sending" sub="Delivery mode and the order waiting messages go out in">
        <s-stack gap="base">
          <s-select label="Delivery mode" value={deliveryPriority} onChange={(e) => post({ intent: "delivery", deliveryPriority: val(e) })}
            details="High sends verification codes and VIP orders first. Cost-saving holds cart reminders for a few hours to catch a free WhatsApp window.">
            <s-option value="high">High</s-option>
            <s-option value="normal">Normal</s-option>
            <s-option value="cost">Cost-saving</s-option>
          </s-select>
          <s-paragraph color="subdued">
            When many messages are waiting, they go out in this order: order confirmation and COD, then shipping updates, then cart
            reminders, then campaigns. A shipping update never goes before its order&apos;s confirmation.
          </s-paragraph>
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <s-text color="subdued">{waiting ? `${waiting} message${waiting === 1 ? "" : "s"} waiting to send. Messages usually send within seconds.` : "Nothing waiting to send."}</s-text>
            <s-button disabled={!waiting} commandFor="flush-modal" command="--show">Send waiting messages now</s-button>
          </s-stack>
        </s-stack>
      </Section>

      <Section heading="Developer" sub="Only needed if you set up the Meta app yourself or connect another system">
        <s-stack gap="base">
          <s-text-field label="Meta App ID" value={metaAppId} readOnly />
          <s-stack direction="inline" gap="small" alignItems="end">
            <s-box inlineSize="100%">
              <s-text-field label="Webhook callback URL" value={webhookUrl} readOnly
                details="Paste into Meta → WhatsApp → Configuration, and subscribe to “messages” and “message_template_status_update”. The verify token stays on the server." />
            </s-box>
            <s-button icon="clipboard" accessibilityLabel="Copy callback URL"
              onClick={() => navigator.clipboard.writeText(webhookUrl).then(() => toast("Copied"))}>Copy</s-button>
          </s-stack>
          <s-text color="subdued">{apiKey ? `API key ends in ${apiKey.last4}.${apiKey.graceUntil ? ` The previous key works until ${dayLabel(apiKey.graceUntil, true)} (UTC ${apiKey.graceUntil.slice(11, 16)}).` : ""}` : "No API key yet."}</s-text>
          {newKey && <s-banner tone="warning" heading="Copy this key now. It will not be shown again."><s-text>{newKey}</s-text></s-banner>}
          <s-stack direction="inline"><s-button onClick={() => post({ intent: "rotate_key" })}>{apiKey ? "Regenerate API key" : "Create API key"}</s-button></s-stack>
        </s-stack>
      </Section>

      <s-modal id="flush-modal" heading="Send everything that is waiting?">
        <s-paragraph>All waiting messages are sent now, in priority order. Shipping updates still wait for their own order&apos;s confirmation.</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="flush-modal" command="--hide" onClick={() => post({ intent: "flush" })}>Send now</s-button>
        <s-button slot="secondary-actions" commandFor="flush-modal" command="--hide">Cancel</s-button>
      </s-modal>

      <s-modal id="disconnect-modal" heading="Disconnect WhatsApp?">
        <s-paragraph>Messages stop until you connect a number again. Your history stays.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="disconnect-modal" command="--hide"
          onClick={() => fetcher.submit({ intent: "disconnect" }, { method: "post", encType: "application/json" })}>Disconnect</s-button>
        <s-button slot="secondary-actions" commandFor="disconnect-modal" command="--hide">Cancel</s-button>
      </s-modal>

      <Section heading="About quality rating" sub="How Meta scores your number" slot="aside">
        <s-paragraph>
          Meta rates your number from how customers react to your messages. If the rating drops to low, the app holds campaigns
          automatically to protect your number. Order messages keep sending.
        </s-paragraph>
      </Section>
    </s-page>
  );
}
