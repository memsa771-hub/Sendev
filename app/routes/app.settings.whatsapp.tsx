import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, META_APP_SECRET, getConnection } from "../whatsapp/config.server";
import { encrypt } from "../whatsapp/crypto.server";
import { useToast, useT, val } from "../components/admin";
import { WhatsAppTabs } from "../components/mfs";
import { getPhoneInfo, sendMessage, WhatsAppError } from "../whatsapp/cloudApi.server";
import { buildTemplateMessage, normalizePhone } from "../whatsapp/logic";
import { getSettings } from "../whatsapp/settings.server";

const STEP_TEST = 3; // Dashboard setup step "Send yourself a test message" (ShopSettings.setupDone)

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conn = await getConnection(session.shop);
  const phone = conn ? await getPhoneInfo(conn) : null;
  const own = await db.wabaConnection.findUnique({ where: { shop: session.shop }, select: { shop: true } });
  return {
    connected: !!conn, reachable: !!phone, phone, wabaId: conn?.wabaId ?? null, own: !!own,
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
  const b = (await request.json()) as { intent: string; code?: string; wabaId?: string; phoneNumberId?: string; phone?: string };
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
    return { ok: true, message: "WhatsApp disconnected" };
  }
  if (!b.code || !/^\d+$/.test(b.wabaId ?? "") || !/^\d+$/.test(b.phoneNumberId ?? "")) return { ok: false, message: "Meta didn't finish the connection. Please try again." };
  try {
    const url = `https://graph.facebook.com/${GRAPH_VERSION}/oauth/access_token?client_id=${process.env.META_APP_ID}&client_secret=${META_APP_SECRET}&code=${encodeURIComponent(b.code)}`;
    const res = await fetch(url);
    const token = ((await res.json()) as { access_token?: string }).access_token;
    if (!token) return { ok: false, message: "Meta didn't return an access token. Please try again." };
    await graph(`${b.wabaId}/subscribed_apps`, token, {});
    await graph(`${b.phoneNumberId}/register`, token, { messaging_product: "whatsapp", pin: String(100000 + Math.floor(Math.random() * 900000)) });
    const taken = await db.wabaConnection.findUnique({ where: { phoneNumberId: b.phoneNumberId! } });
    if (taken && taken.shop !== session.shop) return { ok: false, message: "This number is already connected to another store." };
    const data = { wabaId: b.wabaId!, phoneNumberId: b.phoneNumberId!, accessToken: encrypt(token) };
    await db.wabaConnection.upsert({ where: { shop: session.shop }, create: { shop: session.shop, ...data }, update: data });
    return { ok: true, message: "WhatsApp connected" };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
};

type FB = { init: (o: object) => void; login: (cb: (r: { authResponse?: { code?: string } }) => void, o: object) => void };

function Quality({ q }: { q?: string }) {
  if (q === "GREEN") return <s-badge tone="success">High</s-badge>;
  if (q === "YELLOW") return <s-badge tone="warning">Medium</s-badge>;
  if (q === "RED") return <s-badge tone="critical">Low · campaigns paused</s-badge>;
  return <s-badge>Unknown</s-badge>;
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <s-stack direction="inline" justifyContent="space-between" gap="base">
    <s-text color="subdued">{label}</s-text>
    {children}
  </s-stack>
);

export default function WhatsAppConnection() {
  const t = useT();
  const { connected, reachable, phone, wabaId, own, signup } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const session = useRef<{ wabaId?: string; phoneNumberId?: string }>({});
  const [ready, setReady] = useState(false);
  const [testPhone, setTestPhone] = useState("");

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
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <WhatsAppTabs />

      {connected && !reachable && (
        <s-banner tone="critical" heading="Meta didn't respond">
          The access token may have expired or been revoked. Create a new permanent token in Meta Business Settings and update it on the server.
        </s-banner>
      )}

      {connected ? (
        <s-section heading="Connected number">
          <s-stack gap="base">
            <Row label="Status">{reachable ? <s-badge tone="success">Connected</s-badge> : <s-badge tone="critical">Not responding</s-badge>}</Row>
            <Row label="Number"><s-text>{phone?.display_phone_number ?? "—"}</s-text></Row>
            <Row label="Business name"><s-text>{phone?.verified_name ?? "—"}</s-text></Row>
            <Row label="Quality rating"><Quality q={phone?.quality_rating} /></Row>
            <Row label="WhatsApp Business Account"><s-text>{wabaId ?? "—"}</s-text></Row>
            <Row label="Connection type"><s-text>Official WhatsApp Cloud API</s-text></Row>
            {own && <s-stack direction="inline" justifyContent="end"><s-button tone="critical" commandFor="disconnect-modal" command="--show">Disconnect</s-button></s-stack>}
          </s-stack>
        </s-section>
      ) : null}

      {connected && (
        <s-section heading="Send a test message">
          <div id="test" />
          <s-stack gap="base">
            <s-paragraph color="subdued">Sends Meta&apos;s ready-made “hello_world” message, to check that messages reach your phone.</s-paragraph>
            <s-stack direction="inline" gap="base" alignItems="end">
              <s-text-field label="Your WhatsApp number" placeholder="+92 300 1234567" value={testPhone} onInput={(e) => setTestPhone(val(e))} />
              <s-button loading={fetcher.state !== "idle"} disabled={!testPhone.trim()} onClick={() => fetcher.submit({ intent: "test", phone: testPhone }, { method: "post", encType: "application/json" })}>Send test</s-button>
            </s-stack>
          </s-stack>
        </s-section>
      )}

      {!connected && (
        <s-section heading="Connect your WhatsApp Business number">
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
              <s-button variant="primary" disabled={!signup || !ready} loading={fetcher.state !== "idle"} onClick={connect}>Connect with Meta</s-button>
              {!signup && <s-text color="subdued">One-click connect becomes available once Meta approves this app as a Tech Provider.</s-text>}
            </s-stack>
          </s-stack>
        </s-section>
      )}

      <s-modal id="disconnect-modal" heading="Disconnect WhatsApp?">
        <s-paragraph>Messages stop until you connect a number again. Your history stays.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="disconnect-modal" command="--hide"
          onClick={() => fetcher.submit({ intent: "disconnect" }, { method: "post", encType: "application/json" })}>Disconnect</s-button>
        <s-button slot="secondary-actions" commandFor="disconnect-modal" command="--hide">Cancel</s-button>
      </s-modal>

      <s-section heading="About quality rating" slot="aside">
        <s-paragraph>
          Meta rates your number from how customers react to your messages. If the rating drops to low, the app holds campaigns
          automatically to protect your number. Order messages keep sending.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}
