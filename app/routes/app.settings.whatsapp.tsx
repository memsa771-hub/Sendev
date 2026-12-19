import { useEffect, useRef, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GRAPH_VERSION, getConnection } from "../lib/whatsapp/config.server";
import { ConnectError, connectOwnApp, connectWithSignup, disconnectOwn } from "../lib/whatsapp/ownMeta.server";
import { useToast, useT, val } from "../components/admin";
import { guarded } from "../components/live";
import { dayLabel } from "../components/ui";
import { Badge, Facts, PageHead, Section, WHATSAPP_TABS } from "../components/mfs";
import { getPhoneInfo } from "../lib/whatsapp/cloudApi.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { flushQueue, waiting as waitingWhere } from "../lib/whatsapp/queue.server";
import { rotateKey } from "../lib/core/apikeys.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conn = await getConnection(session.shop);
  const phone = conn ? await getPhoneInfo(conn) : null;
  const [own, s, waiting, key] = await Promise.all([
    db.wabaConnection.findUnique({ where: { shop: session.shop }, select: { appSecret: true } }),
    getSettings(session.shop),
    db.message.count({ where: waitingWhere(session.shop) }),
    db.shopApiKey.findUnique({ where: { shop: session.shop } }),
  ]);
  const { META_EMBEDDED_CONFIG_ID: configId, META_APP_ID: appId, WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN } = process.env;
  return {
    deliveryPriority: s.deliveryPriority,
    waiting,
    apiKey: key ? { last4: key.last4, graceUntil: key.oldValidUntil && key.oldValidUntil.getTime() > Date.now() ? key.oldValidUntil.toISOString() : null } : null,
    apiUrl: `${(process.env.SHOPIFY_APP_URL || "").replace(/\/$/, "")}/api/v1/messages`,
    // none = not connected; shared = the app's number; own = connected with Meta's sign-up window; ownApp = the merchant's own Meta app
    kind: (!conn ? "none" : !own ? "shared" : own.appSecret ? "ownApp" : "own") as "none" | "shared" | "own" | "ownApp",
    sharedAvailable: Boolean(WHATSAPP_BUSINESS_ACCOUNT_ID && WHATSAPP_PHONE_NUMBER_ID && WHATSAPP_ACCESS_TOKEN),
    phone,
    // The shared account's ids are nothing a merchant can use.
    ids: conn && own ? { wabaId: conn.wabaId, phoneNumberId: conn.phoneNumberId } : null,
    signup: configId && appId ? { appId, configId, version: GRAPH_VERSION } : null,
  };
};

type Body = { intent: string; code?: string; wabaId?: string; phoneNumberId?: string; token?: string; secret?: string; deliveryPriority?: string };
type Result = { ok: boolean; message: string; field?: string; key?: string; connected?: boolean };

export const action = async ({ request }: ActionFunctionArgs): Promise<Result> => {
  const { session } = await authenticate.admin(request);
  const { shop } = session;
  const b = (await request.json()) as Body;
  switch (b.intent) {
    case "delivery":
      if (!["normal", "cost"].includes(String(b.deliveryPriority))) return { ok: false, message: "Unknown delivery mode" };
      await updateSettings(shop, { deliveryPriority: String(b.deliveryPriority) });
      return { ok: true, message: "Delivery mode saved" };
    case "flush": {
      const { flushed, left } = await flushQueue(shop);
      return { ok: true, message: flushed ? (left ? `${flushed - left} sent. ${left} still waiting for a retry or for their order's confirmation.` : "Waiting messages sent") : "Nothing is waiting to be sent." };
    }
    case "rotate_key":
      return { ok: true, message: "New API key created", key: await rotateKey(shop) };
    case "disconnect":
      await disconnectOwn(shop);
      await updateSettings(shop, { sharedOff: true });
      return { ok: true, message: "WhatsApp disconnected" };
    case "use_shared":
      await updateSettings(shop, { sharedOff: false });
      return { ok: true, message: "Connected. Messages now go out from the shared number." };
    case "connect":
    case "connect_app":
      try {
        await (b.intent === "connect" ? connectWithSignup(shop, b) : connectOwnApp(shop, b));
        return { ok: true, connected: true, message: "Your number is connected. Your messages were sent to WhatsApp for approval." };
      } catch (e) {
        if (!(e instanceof ConnectError)) console.error(`[whatsapp] connect ${shop}`, e);
        return { ok: false, message: e instanceof ConnectError ? e.message : "Something went wrong while connecting. Please try again.", field: e instanceof ConnectError ? e.field : undefined };
      }
    default:
      return { ok: false, message: "Unknown action" };
  }
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

type FB = { init: (o: object) => void; login: (cb: (r: { authResponse?: { code?: string } }) => void, o: object) => void };

function Quality({ q }: { q?: string }) {
  if (q === "GREEN") return <Badge tone="yes">High</Badge>;
  if (q === "YELLOW") return <Badge tone="hold">Medium</Badge>;
  if (q === "RED") return <Badge tone="no">Low · campaigns paused</Badge>;
  return <Badge>Not rated yet</Badge>;
}

const KIND = {
  own: "Your own number",
  ownApp: "Your own number, through your own Meta app",
  shared: "Sendev's shared number",
  none: "",
};

const NOT_RESPONDING = {
  own: "Meta may be down for a moment, or access to your number was removed. If this stays, disconnect and connect your number with Meta again.",
  ownApp: "Meta may be down for a moment, or your access token has expired or was revoked. If this stays, disconnect and connect your number again.",
  shared: "Meta may be down for a moment. Our team looks after the shared number, so there is nothing you need to do.",
  none: "",
};

/** The merchant's own Meta app: four values copied from Meta, each checked before anything is saved. */
function OwnAppForm({ ids, busy, result, onSubmit }: { ids: { wabaId: string; phoneNumberId: string } | null; busy: boolean; result?: Result; onSubmit: (b: Record<string, string>) => void }) {
  const [f, setF] = useState({ phoneNumberId: ids?.phoneNumberId ?? "", wabaId: ids?.wabaId ?? "", token: "", secret: "" });
  const err = (k: string) => (result && !result.ok && result.field === k ? result.message : undefined);
  // Read the value now: the browser clears the event's target after the handler, and React may run the updater later.
  const set = (k: keyof typeof f) => (e: Event) => {
    const v = val(e);
    setF((x) => ({ ...x, [k]: v }));
  };
  const keep = ids ? "Leave empty to keep the saved one." : undefined;
  const complete = Boolean(f.phoneNumberId.trim() && f.wabaId.trim() && (ids || (f.token.trim() && f.secret.trim())));
  return (
    <s-stack gap="base">
      <s-text-field label="Phone number ID" value={f.phoneNumberId} error={err("phoneNumberId")} autocomplete="off" placeholder="e.g. 106540352242922"
        details="In your Meta app: WhatsApp → API Setup. This is an ID, not the phone number." onInput={set("phoneNumberId")} />
      <s-text-field label="WhatsApp Business Account ID" value={f.wabaId} error={err("wabaId")} autocomplete="off" placeholder="e.g. 102290129340398"
        details="On the same page, below the Phone number ID." onInput={set("wabaId")} />
      <s-password-field label="Permanent access token" value={f.token} error={err("token")} autocomplete="off"
        details={`${keep ? `${keep} ` : ""}Meta Business Settings → System users → Generate token. Choose your app, expiration “Never”, and the permissions whatsapp_business_messaging and whatsapp_business_management.`} onInput={set("token")} />
      <s-password-field label="App secret" value={f.secret} error={err("secret")} autocomplete="off"
        details={`${keep ? `${keep} ` : ""}In your Meta app: App settings → Basic. It proves that replies and delivery reports really come from Meta.`} onInput={set("secret")} />
      {result && !result.ok && !result.field && <s-banner tone="critical">{result.message}</s-banner>}
      <s-stack direction="inline" gap="base" alignItems="center">
        <s-button variant="primary" disabled={!complete} loading={busy} onClick={() => onSubmit({ intent: "connect_app", ...f })}>{ids ? "Save connection details" : "Check and connect"}</s-button>
      </s-stack>
      <s-text color="subdued">The token and secret are checked with Meta and stored encrypted. Nobody can read them back from this page.</s-text>
    </s-stack>
  );
}

export default function WhatsAppConnection() {
  const t = useT();
  const { kind, sharedAvailable, phone, ids, signup, deliveryPriority, waiting, apiKey, apiUrl } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  // What Meta's window reported: the chosen account and number, or how it ended without them.
  const session = useRef<{ wabaId?: string; phoneNumberId?: string; event?: string }>({});
  const [ready, setReady] = useState(false);
  const [sdkBlocked, setSdkBlocked] = useState(false); // Meta's sign-in script didn't load (e.g. an ad blocker)
  const [manual, setManual] = useState(false); // the form is open although Meta's sign-up window is available
  const connected = kind !== "none";
  const busy = fetcher.state !== "idle";
  const intent = (fetcher.json as Body | undefined)?.intent; // which button is working
  const post = (body: Record<string, string>) => fetcher.submit(body, { method: "post", encType: "application/json" });
  const res = fetcher.data as Result | undefined;

  useEffect(() => {
    if (!signup) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== "https://www.facebook.com" && e.origin !== "https://web.facebook.com") return;
      try {
        const d = JSON.parse(e.data);
        if (d.type !== "WA_EMBEDDED_SIGNUP") return;
        // Embedded Signup v4: FINISH carries the ids; a customer may also finish without choosing a number.
        session.current = String(d.event).startsWith("FINISH") ? { wabaId: d.data?.waba_id, phoneNumberId: d.data?.phone_number_id, event: d.event } : { event: d.event };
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
    script.onerror = () => setSdkBlocked(true);
    document.body.appendChild(script);
    const slow = setTimeout(() => setSdkBlocked((b) => b || !(window as unknown as { FB?: FB }).FB), 15_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(slow);
    };
  }, [signup]);

  useEffect(() => {
    if (fetcher.state !== "idle" || !res) return;
    toast(res.message, !res.ok);
    if (res.connected) setManual(false);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = () => {
    session.current = {};
    (window as unknown as { FB: FB }).FB.login(
      (r) => {
        const code = r.authResponse?.code;
        if (!code) {
          if (session.current.event !== "CANCEL") toast("Meta's window closed before the number was connected. Please try again.", true);
          return;
        }
        // Meta reports the chosen number in a separate message, which can arrive just after this callback.
        const started = Date.now();
        const finish = () => {
          const { wabaId, phoneNumberId, event } = session.current;
          if (wabaId && phoneNumberId) return post({ intent: "connect", code, wabaId, phoneNumberId });
          if (!event && Date.now() - started < 5_000) return void setTimeout(finish, 250);
          toast(event?.startsWith("FINISH") ? "Your business was connected, but no WhatsApp number was chosen. Click Connect with Meta again and add or choose a number." : "Meta didn't report which number you chose. Please try again.", true);
        };
        finish();
      },
      { config_id: signup!.configId, response_type: "code", override_default_response_type: true, extras: { setup: {} } },
    );
  };

  const form = <OwnAppForm key={ids?.phoneNumberId ?? "new"} ids={kind === "ownApp" ? ids : null} busy={busy && intent === "connect_app"} result={res} onSubmit={post} />;

  return (
    <s-page heading={t("WhatsApp")}>
      <PageHead icon="message" title={"WhatsApp"} sub={"The number your store sends from, and who signed up for offers"} tabs={WHATSAPP_TABS} back="/app/settings" />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>

      {connected && !phone && <s-banner tone="critical" heading="Meta isn't responding for this number">{NOT_RESPONDING[kind]}</s-banner>}

      {connected && (
        <Section heading="Connected number" sub="The WhatsApp Business number your store sends from"
          action={<s-button tone="critical" commandFor="disconnect-modal" command="--show">Disconnect</s-button>}>
          <Facts rows={[
            ["Status", phone ? <Badge tone="yes">Connected</Badge> : <Badge tone="no">Not responding</Badge>],
            ["Number", phone?.display_phone_number ?? "—"],
            ["Name customers see", phone?.verified_name ?? "—"],
            ["Quality rating", <Quality key="q" q={phone?.quality_rating} />],
            ...(ids ? [["WhatsApp Business Account ID", ids.wabaId] as [string, string]] : []),
            ["Connection", `${KIND[kind]} · Official WhatsApp Cloud API`],
          ]} />
        </Section>
      )}

      {(kind === "none" || kind === "shared") && (
        <Section heading={kind === "shared" ? "Use your own number" : "Connect your own WhatsApp number"}
          sub={kind === "shared"
            ? "You send from Sendev's shared number now. With your own number, customers see your store's name and chat with a number that is yours."
            : "Customers see your store's name, and the number stays yours. Through Meta's official WhatsApp Cloud API, so there is no QR code or linked phone."}>
          <s-stack gap="base">
            {signup && (
              <>
                <s-ordered-list>
                  <s-list-item>Click Connect with Meta and sign in with the Facebook account that manages your business.</s-list-item>
                  <s-list-item>Choose your business and your WhatsApp number, or add a new number. Meta sends it a code to confirm it.</s-list-item>
                  <s-list-item>That&apos;s all. We set up the rest and send your messages to WhatsApp for approval.</s-list-item>
                </s-ordered-list>
                {sdkBlocked && !ready && (
                  <s-banner tone="warning">Meta&apos;s sign-in didn&apos;t load. Turn off ad blockers or privacy extensions for this page, then reload it.</s-banner>
                )}
                <s-stack direction="inline" gap="base" alignItems="center">
                  <s-button variant="primary" disabled={!ready} loading={busy && intent === "connect"} onClick={connect}>Connect with Meta</s-button>
                </s-stack>
                <s-text color="subdued">The number can&apos;t stay active in the WhatsApp phone app at the same time. Add a payment method in Meta, or WhatsApp can&apos;t start conversations for you.</s-text>
              </>
            )}
            {!signup && kind === "shared" && !manual && (
              <s-stack direction="inline"><s-button onClick={() => setManual(true)}>Connect my own number</s-button></s-stack>
            )}
            {!signup && (manual || kind === "none") && (
              <>
                <s-ordered-list>
                  <s-list-item>Open <s-link href="https://developers.facebook.com/apps" target="_blank">Meta for Developers</s-link>, create an app of type Business (or open yours) and add the WhatsApp product.</s-list-item>
                  <s-list-item>Add your phone number there. It can&apos;t be active in the WhatsApp phone app at the same time.</s-list-item>
                  <s-list-item>In <s-link href="https://business.facebook.com/settings/system-users" target="_blank">Meta Business Settings</s-link>, add a payment method and create a system user with a permanent token.</s-list-item>
                  <s-list-item>Switch the Meta app to Live, then copy the four values into this form. We set up the rest.</s-list-item>
                </s-ordered-list>
                {form}
              </>
            )}
            <s-text color="subdued">Meta charges its own WhatsApp message fees to your Meta account, separately from your Sendev plan.</s-text>
          </s-stack>
        </Section>
      )}

      {kind === "ownApp" && !signup && (
        <Section heading="Connection details" sub="Change these if you made a new token or moved to another number">
          {manual ? form : <s-button onClick={() => setManual(true)}>Update connection details</s-button>}
        </Section>
      )}

      {kind === "none" && sharedAvailable && (
        <Section heading="No WhatsApp Business number yet?" sub="Start now and switch to your own number later. Your settings and history stay.">
          <s-stack gap="base">
            <s-paragraph>Your messages go out from Sendev&apos;s verified business number. They name your store, but customers see Sendev as the sender.</s-paragraph>
            <s-stack direction="inline"><s-button loading={busy && intent === "use_shared"} onClick={() => post({ intent: "use_shared" })}>Use Sendev&apos;s shared number</s-button></s-stack>
          </s-stack>
        </Section>
      )}

      <Section heading="Sending" sub="When messages go out">
        <s-stack gap="base">
          <s-select label="Delivery mode" value={deliveryPriority === "cost" ? "cost" : "normal"} onChange={(e) => post({ intent: "delivery", deliveryPriority: val(e) })}
            details="Cost-saving waits up to 6 hours with cart reminders and review requests. If the customer writes to you in that time, Meta doesn't charge for the message. Order messages, campaigns and reminders with a discount code always go out right away.">
            <s-option value="normal">Normal</s-option>
            <s-option value="cost">Cost-saving</s-option>
          </s-select>
          <s-paragraph color="subdued">
            When many messages are waiting, orders come first: confirmations, then shipping updates, then cart reminders, then campaigns.
          </s-paragraph>
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <s-text color="subdued">{waiting ? `${waiting} message${waiting === 1 ? "" : "s"} waiting to send.` : "Nothing is waiting to be sent."}</s-text>
            <s-button disabled={!waiting} commandFor="flush-modal" command="--show">Send waiting messages now</s-button>
          </s-stack>
        </s-stack>
      </Section>

      <Section heading="API access (optional)" sub="Only for developers. You don't need this to use the app.">
        <s-stack gap="base">
          <s-paragraph>
            With an API key, another system of yours (an ERP, a courier tool or your own dashboard) can read the status of your last 50 WhatsApp messages. It can&apos;t send messages or change anything.
          </s-paragraph>
          <s-text color="subdued">{apiKey ? `Your key ends in ${apiKey.last4}.${apiKey.graceUntil ? ` The previous key works until ${dayLabel(apiKey.graceUntil, true)} (UTC ${apiKey.graceUntil.slice(11, 16)}).` : ""}` : "No API key yet."}</s-text>
          {apiKey && <s-text-field label="Request" value={`GET ${apiUrl}`} readOnly details="Send the key in the header “Authorization: Bearer <your key>”." />}
          {res?.key && <s-banner tone="warning" heading="Copy this key now. It will not be shown again."><s-text>{res.key}</s-text></s-banner>}
          <s-stack direction="inline"><s-button loading={busy && intent === "rotate_key"} onClick={() => post({ intent: "rotate_key" })}>{apiKey ? "Create a new key" : "Create API key"}</s-button></s-stack>
        </s-stack>
      </Section>

      <s-modal id="flush-modal" heading="Send everything that is waiting?">
        <s-paragraph>All waiting messages are sent now, orders first. Shipping updates still wait for their own order&apos;s confirmation.</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="flush-modal" command="--hide" onClick={() => post({ intent: "flush" })}>Send now</s-button>
        <s-button slot="secondary-actions" commandFor="flush-modal" command="--hide">Cancel</s-button>
      </s-modal>

      <s-modal id="disconnect-modal" heading="Disconnect WhatsApp?">
        <s-paragraph>{`Messages stop until you connect a number again. Your history and settings stay.${kind === "ownApp" ? " The saved access token and App secret are deleted." : ""}`}</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="disconnect-modal" command="--hide" onClick={() => post({ intent: "disconnect" })}>Disconnect</s-button>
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
