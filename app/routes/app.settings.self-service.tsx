import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { getShopName } from "../whatsapp/shop.server";
import { hasFeature } from "../whatsapp/plans.server";
import { getConnection } from "../whatsapp/config.server";
import { publishFlows } from "../whatsapp/flows.server";
import { Bubble, FormSaveBar, Phone, PhoneNote, checked, useDraft, useToast, val, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, storeName] = await Promise.all([getSettings(session.shop), getShopName(session.shop, admin)]);
  return { hasFlows: s.flowIds !== "{}", connected: !!(await getConnection(session.shop)), locked: !(await hasFeature(session.shop, "selfservice")), s: { ssTracking: s.ssTracking, ssReturns: s.ssReturns, ssAddress: s.ssAddress, ssReorder: s.ssReorder }, storeName };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  if (b.intent === "flows") {
    const conn = await getConnection(session.shop);
    if (!conn) return { saved: false, message: "Connect WhatsApp first" };
    try {
      await publishFlows(session.shop, conn);
      return { saved: false, message: "WhatsApp Flows are live" };
    } catch (e) {
      return { saved: false, message: `Meta: ${(e as Error).message}` };
    }
  }
  await getSettings(session.shop);
  await updateSettings(session.shop, { ssTracking: Boolean(b.ssTracking), ssReturns: Boolean(b.ssReturns), ssAddress: Boolean(b.ssAddress), ssReorder: Boolean(b.ssReorder) });
  return { saved: true };
};

type Key = "ssTracking" | "ssReturns" | "ssAddress" | "ssReorder";
const OPTIONS: [Key, string, string, string, string][] = [
  ["ssTracking", "Order tracking", "Answers “where's my order?” from live Shopify data: status, courier and tracking link.", "Track my order",
    "Order #10481 has shipped.\nTCS 77120034518: https://…/track/77120034518\nOrder page: https://…/orders/…"],
  ["ssReturns", "Returns", "Customers pick the item and reason in chat. The request lands in Shopify's returns queue for you to approve.", "Start a return",
    "Which item from order #10481 would you like to return?"],
  ["ssAddress", "Address changes", "Before the order ships, customers send a new street and city, and the Shopify order is updated.", "Change address",
    "What is the new street address for order #10481? (house, street and area)"],
  ["ssReorder", "Order again", "Sends a Shopify cart link with the same items as their last order.", "Order again",
    "Here is your cart with the same items as order #10481:\nhttps://…/cart/…"],
];

export default function SelfService() {
  const t = useT();
  const { s: initial, storeName, locked, hasFlows, connected } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [preview, setPreview] = useState<Key>("ssTracking");
  const on = OPTIONS.filter((o) => s[o[0]]);
  const shown = OPTIONS.find((o) => o[0] === preview)!;

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.saved) toast("Self-service saved");
    else if (fetcher.data.message) toast(fetcher.data.message, fetcher.data.message.startsWith("Meta") || fetcher.data.message.startsWith("Connect"));
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Customer self-service")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <FormSaveBar id="ss-save" open={dirty} saving={fetcher.state !== "idle"} onDiscard={discard}
        onSave={() => fetcher.submit(s, { method: "post", encType: "application/json" })} />

      {locked && (
        <s-banner tone="info" heading="WhatsApp Flows and self-service are on the Standard plan">
          You can look around, but the menu stays off until you upgrade.
          <s-button slot="secondary-actions" href="/app/settings/plan?need=selfservice">View plans</s-button>
        </s-banner>
      )}
      <s-section heading="Menu options">
        <s-stack gap="base">
          <s-paragraph>When a customer messages your WhatsApp number, they get a short menu so they can sort common questions out themselves. Anything else goes to your Inbox.</s-paragraph>
          {OPTIONS.map(([k, title, desc]) => (
            <s-switch key={k} label={title} details={desc} checked={s[k]} onChange={(e) => set({ [k]: checked(e) })} />
          ))}
        </s-stack>
      </s-section>

      <s-section heading="WhatsApp Flows">
        <s-stack gap="base">
          <s-paragraph>Forms that open inside WhatsApp for tracking, returns and address changes. Until they are published, customers use the chat menu.</s-paragraph>
          {hasFlows
            ? <s-badge tone="success">Published</s-badge>
            : <s-stack direction="inline"><s-button disabled={!connected} loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "flows" }, { method: "post", encType: "application/json" })}>Publish WhatsApp Flows</s-button></s-stack>}
        </s-stack>
      </s-section>

      <s-section heading="Opt-out">
        <s-paragraph>A customer who replies STOP is unsubscribed from WhatsApp marketing in Shopify. They still get order updates.</s-paragraph>
      </s-section>

      <s-section heading="Preview" slot="aside">
        <s-stack gap="base">
          <s-select label="Show" value={preview} onChange={(e) => setPreview(val(e) as Key)}>
            {OPTIONS.map(([k, title]) => <s-option key={k} value={k}>{title}</s-option>)}
          </s-select>
          <Phone name={storeName}>
            <Bubble out time="2:10 PM">Hi, when will my order arrive?</Bubble>
            {on.length ? (
              <>
                <Bubble time="2:10 PM" buttons={["See options"]}>Hi! How can we help with order #10481? You can also just type your question and our team will reply.</Bubble>
                {s[preview] && (
                  <>
                    <Bubble out time="2:11 PM">{shown[3]}</Bubble>
                    <Bubble time="2:11 PM">{shown[4]}</Bubble>
                  </>
                )}
              </>
            ) : (
              <PhoneNote>All options are off. Messages wait for your team in the Inbox.</PhoneNote>
            )}
          </Phone>
        </s-stack>
      </s-section>
    </s-page>
  );
}
