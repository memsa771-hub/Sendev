import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { TEMPLATES } from "../whatsapp/templates";
import { getShopName } from "../whatsapp/shop.server";
import { Bubble, FormSaveBar, Phone, PhoneNote, checked, fill, useDraft, useToast, val, useT } from "../components/admin";
import { OrderTabs } from "../components/mfs";

const STEP_COD = 2;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [s, storeName, week] = await Promise.all([
    getSettings(session.shop),
    getShopName(session.shop, admin),
    db.message.groupBy({
      by: ["reply"],
      where: { shop: session.shop, type: "cod_order_verification", createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      _count: true,
    }),
  ]);
  const count = (r: string | null) => week.find((w) => w.reply === r)?._count ?? 0;
  return {
    s: { confirmEnabled: s.confirmEnabled, codVerify: s.codVerify, cancelOnNo: s.cancelOnNo, cancelAfterHours: String(s.cancelAfterHours), codOtpHighRisk: s.codOtpHighRisk, payLinkOffer: s.payLinkOffer },
    storeName,
    week: [
      ["Confirmed by customer", count("confirm")],
      ["Cancelled by customer", count("cancel")],
      ["Asked for a change", count("change")],
      ["Auto-cancelled (no reply)", count("no_reply")],
      ["Waiting for a reply", count(null)],
    ] as [string, number][],
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  const s = await getSettings(session.shop);
  const done = new Set(JSON.parse(s.setupDone) as number[]).add(STEP_COD);
  await updateSettings(session.shop, {
      confirmEnabled: Boolean(b.confirmEnabled),
      codVerify: Boolean(b.codVerify),
      cancelOnNo: Boolean(b.cancelOnNo),
      codOtpHighRisk: Boolean(b.codOtpHighRisk),
      payLinkOffer: Boolean(b.payLinkOffer),
      cancelAfterHours: [0, 12, 24, 48].includes(Number(b.cancelAfterHours)) ? Number(b.cancelAfterHours) : 24,
      setupDone: JSON.stringify([...done]),
    });
  return { saved: true };
};

export default function Cod() {
  const tr = useT();
  const { s: initial, storeName, week } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.saved) toast("Settings saved");
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const t = s.codVerify ? TEMPLATES.cod_order_verification : TEMPLATES.order_confirmation;
  const buttons: string[] = s.codVerify ? TEMPLATES.cod_order_verification.quickReplies : [];
  const codOff = !s.confirmEnabled || !s.codVerify;

  return (
    <s-page heading={tr("Orders & COD")}>
      <OrderTabs />
      <s-paragraph color="subdued">{"Confirm every order on WhatsApp. COD customers confirm, cancel or change with one tap."}</s-paragraph>
      <FormSaveBar id="cod-save" open={dirty} saving={saving} onDiscard={discard}
        onSave={() => fetcher.submit(s, { method: "post", encType: "application/json" })} />

      <s-section heading="Order confirmation">
        <s-switch label="Send a WhatsApp confirmation for every new order" checked={s.confirmEnabled}
          details="Sent right after checkout. COD orders follow the settings below."
          onChange={(e) => set({ confirmEnabled: checked(e) })} />
      </s-section>

      <s-section heading="Cash on delivery">
        <s-stack gap="base">
          <s-choice-list label="How should COD orders be confirmed?" values={[s.codVerify ? "buttons" : "plain"]} disabled={!s.confirmEnabled}
            onChange={(e) => set({ codVerify: (e.currentTarget as unknown as { values: string[] }).values[0] === "buttons" })}>
            <s-choice value="buttons">
              One-tap Yes / No / Change (recommended)
              <s-text slot="details">Customers confirm with one tap. Fake orders are caught before you ship, and change requests arrive in your Inbox.</s-text>
            </s-choice>
            <s-choice value="plain">
              Confirmation only
              <s-text slot="details">COD customers get the same message as prepaid orders, without buttons.</s-text>
            </s-choice>
          </s-choice-list>
          <s-divider />
          <s-switch label="Cancel the order in Shopify when the customer taps “No”" checked={s.cancelOnNo} disabled={codOff}
            details="Items are restocked. Shopify doesn't email the customer."
            onChange={(e) => set({ cancelOnNo: checked(e) })} />
          <s-select label="Cancel the order if there is no reply within" value={s.cancelAfterHours} disabled={codOff}
            details="Reminders sent before this are set in Settings → Reminders."
            onChange={(e) => set({ cancelAfterHours: val(e) })}>
            <s-option value="12">12 hours</s-option>
            <s-option value="24">24 hours</s-option>
            <s-option value="48">48 hours</s-option>
            <s-option value="0">Never, keep waiting</s-option>
          </s-select>
        </s-stack>
      </s-section>

      <s-section heading="Extra protection">
        <s-stack gap="base">
          <s-switch label="Ask high-risk COD orders for a WhatsApp code" checked={s.codOtpHighRisk} disabled={codOff}
            details="Uses Shopify's fraud recommendation. Risky orders must send back a 6-digit code instead of tapping Yes."
            onChange={(e) => set({ codOtpHighRisk: checked(e) })} />
          <s-switch label="Offer a pay-now link after a customer confirms" checked={s.payLinkOffer} disabled={codOff}
            details="Lets COD customers pay online on Shopify's payment page."
            onChange={(e) => set({ payLinkOffer: checked(e) })} />
        </s-stack>
      </s-section>

      <s-section heading="Order tags">
        <s-paragraph>
          Each reply is added to the order as a tag, so you can filter orders in Shopify or build Shopify Flow automations on them:
          WA-Confirmed, WA-Cancel-Requested, WA-Change-Requested, WA-No-Reply, WA-RTO-Risk and WA-High-Risk.
        </s-paragraph>
      </s-section>

      <s-section heading="Preview" slot="aside">
        <Phone name={storeName}>
          {s.confirmEnabled ? (
            <Bubble buttons={buttons}>{fill(t.body, ["Bilal", "#10481", storeName, "PKR 5,096.00"])}</Bubble>
          ) : (
            <PhoneNote>Order confirmation is off. No message is sent.</PhoneNote>
          )}
        </Phone>
      </s-section>

      <s-section heading="COD this week" slot="aside">
        <s-stack gap="small">
          {week.map(([label, n]) => (
            <s-stack key={label} direction="inline" justifyContent="space-between">
              <s-text color="subdued">{label}</s-text><s-text type="strong">{n}</s-text>
            </s-stack>
          ))}
        </s-stack>
      </s-section>
    </s-page>
  );
}
