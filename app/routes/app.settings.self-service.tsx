import { useEffect, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { getShopName } from "../lib/shopify/shop.server";
import { lockedPlan } from "../lib/billing/plans.server";
import { getConnection } from "../lib/whatsapp/config.server";
import { publishFlows } from "../lib/whatsapp/flows.server";
import { Bubble, FormSaveBar, Phone, PhoneNote, checked, useDraft, useToast, val, useT } from "../components/admin";
import { guarded } from "../components/live";
import { Badge, PageHead, Section, Toggle } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, storeName] = await Promise.all([getSettings(session.shop), getShopName(session.shop, admin)]);
  return { hasFlows: s.flowIds !== "{}", connected: !!(await getConnection(session.shop)), locked: await lockedPlan(session.shop, "selfservice"), s: { ssReturns: s.ssReturns, ssAddress: s.ssAddress, ssReorder: s.ssReorder }, storeName };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  if (b.intent === "flows") {
    const conn = await getConnection(session.shop);
    if (!conn) return { ok: false, saved: false, message: "Connect WhatsApp first" };
    try {
      await publishFlows(session.shop, conn);
      return { ok: true, saved: false, message: "WhatsApp Flows are live" };
    } catch (e) {
      const raw = (e as Error).message;
      // Meta refuses Flows until the WhatsApp account passes its checks; the chat menu keeps working meanwhile.
      const message = /integrity/i.test(raw)
        ? "WhatsApp doesn't allow Flows on this number yet (Meta's account checks aren't complete). Customers keep using the chat menu, which does the same things. Please try again later."
        : `WhatsApp couldn't publish the forms: ${raw}`;
      return { ok: false, saved: false, message };
    }
  }
  await getSettings(session.shop);
  await updateSettings(session.shop, { ssReturns: Boolean(b.ssReturns), ssAddress: Boolean(b.ssAddress), ssReorder: Boolean(b.ssReorder) });
  return { ok: true, saved: true };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

type Key = "ssReturns" | "ssAddress" | "ssReorder";
const OPTIONS: [Key, string, string, string, string][] = [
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
  const [preview, setPreview] = useState<Key>("ssReturns");
  const on = OPTIONS.filter((o) => s[o[0]]);
  const shown = OPTIONS.find((o) => o[0] === preview)!;

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.saved) toast("Self-service saved");
    else if (fetcher.data.message) toast(fetcher.data.message, !fetcher.data.ok);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Customer self-service")}>
      <PageHead icon="user" title={"Customer self-service"} sub={"A WhatsApp menu to start a return, change an address or order again."} back="/app/settings" />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <FormSaveBar id="ss-save" open={dirty} saving={fetcher.state !== "idle"} onDiscard={discard}
        onSave={() => fetcher.submit(s, { method: "post", encType: "application/json" })} />

      {locked && (
        <s-banner tone="info" heading={`WhatsApp Flows and self-service are on the ${locked} plan`}>
          You can look around, but the menu stays off until you upgrade.
          <s-button slot="secondary-actions" href="/app/settings/plan?need=selfservice">View plans</s-button>
        </s-banner>
      )}
      <Section heading="Menu options" sub="What customers can sort out themselves on WhatsApp">
        <s-stack gap="base">
          <s-paragraph>When a customer messages your WhatsApp number, they get a short menu so they can sort common questions out themselves. Anything else goes to your Inbox.</s-paragraph>
          {OPTIONS.map(([k, title, desc]) => (
            <Toggle key={k} label={title} details={desc} checked={s[k]} onChange={(e) => set({ [k]: checked(e) })} />
          ))}
        </s-stack>
      </Section>

      <Section heading="WhatsApp Flows" sub="Forms that open inside WhatsApp">
        <s-stack gap="base">
          <s-paragraph>Used for returns and address changes. Until they are published, customers use the chat menu.</s-paragraph>
          {hasFlows
            ? <div><Badge tone="yes">Published</Badge></div>
            : <s-stack direction="inline"><s-button disabled={!connected} loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "flows" }, { method: "post", encType: "application/json" })}>Publish WhatsApp Flows</s-button></s-stack>}
        </s-stack>
      </Section>

      <Section heading="Unsubscribe" sub="Customers who reply STOP">
        <s-paragraph>A customer who replies STOP stops getting WhatsApp offers (Shopify records it too). They still get order updates.</s-paragraph>
      </Section>

      <Section heading="Preview" sub="What the customer sees on WhatsApp" slot="aside">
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
      </Section>
    </s-page>
  );
}
