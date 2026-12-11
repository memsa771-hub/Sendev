import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { TEMPLATES } from "../lib/whatsapp/templates";
import { getShopName } from "../lib/shopify/shop.server";
import { getCatalog } from "../lib/core/platform.server";
import { GRAPH_VERSION, getConnection } from "../lib/whatsapp/config.server";
import { approvedTemplateNames } from "../lib/whatsapp/metaTemplates";
import { hasFeature, requiredPlan } from "../lib/billing/plans.server";
import { Bubble, FormSaveBar, Phone, PhoneNote, checked, fill, useDraft, useToast, val, useT } from "../components/admin";
import { ORDER_TABS, PageHead, RadioGroup, Section, StatList, Toggle } from "../components/mfs";

const STEP_COD = 2;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const conn = await getConnection(session.shop);
  const [s, storeName, week, retryCatalog, waitCatalog, otpPlan, otpPlanName, approved] = await Promise.all([
    getSettings(session.shop),
    getShopName(session.shop, admin),
    db.message.groupBy({
      by: ["reply"],
      where: { shop: session.shop, type: "cod_order_verification", createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } },
      _count: true,
    }),
    getCatalog("catalog_retries"),
    getCatalog("catalog_wait"),
    hasFeature(session.shop, "otp"),
    requiredPlan("otp"),
    conn ? approvedTemplateNames({ ...conn, version: GRAPH_VERSION }).catch(() => null) : null,
  ]);
  // Why a verification code may not go out yet: the plan, or WhatsApp hasn't approved the code message.
  const otp = !otpPlan ? { ready: false, why: `Verification codes are on the ${otpPlanName} plan.` }
    : approved && !approved.has(TEMPLATES.cod_otp.name)
      ? { ready: false, why: "WhatsApp hasn't approved the verification-code message for this number yet. Until it does, risky orders get the normal Confirm / Cancel / Talk to agent buttons. Our team is handling it." }
      : { ready: true, why: "" };
  const count = (r: string | null) => week.find((w) => w.reply === r)?._count ?? 0;
  return {
    s: { confirmEnabled: s.confirmEnabled, codVerify: s.codVerify, cancelOnNo: s.cancelOnNo, cancelAfterHours: String(s.cancelAfterHours), codOtpHighRisk: s.codOtpHighRisk, payLinkOffer: s.payLinkOffer, retries: String(s.retries), retryWaitHours: String(s.retryWaitHours) },
    // A shop keeps its current value even if the platform later removes that option.
    retryOptions: [...new Set([...retryCatalog, s.retries])].sort((a, b) => a - b),
    waitOptions: [...new Set([...waitCatalog, s.retryWaitHours])].sort((a, b) => a - b),
    storeName,
    otp,
    week: [
      ["Confirmed by customer", count("confirm")],
      ["Cancelled by customer", count("cancel")],
      ["Talk to agent", count("change")],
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
  const [retryCatalog, waitCatalog] = await Promise.all([getCatalog("catalog_retries"), getCatalog("catalog_wait")]);
  const retries = Number(b.retries);
  const wait = Number(b.retryWaitHours);
  await updateSettings(session.shop, {
      confirmEnabled: Boolean(b.confirmEnabled),
      codVerify: Boolean(b.codVerify),
      cancelOnNo: Boolean(b.cancelOnNo),
      codOtpHighRisk: Boolean(b.codOtpHighRisk),
      payLinkOffer: Boolean(b.payLinkOffer),
      cancelAfterHours: [0, 12, 24, 48].includes(Number(b.cancelAfterHours)) ? Number(b.cancelAfterHours) : 24,
      retries: [...retryCatalog, s.retries].includes(retries) ? retries : s.retries,
      retryWaitHours: [...waitCatalog, s.retryWaitHours].includes(wait) ? wait : s.retryWaitHours,
      setupDone: JSON.stringify([...done]),
    });
  return { saved: true };
};

export default function Cod() {
  const tr = useT();
  const { s: initial, storeName, week, retryOptions, waitOptions, otp } = useLoaderData<typeof loader>();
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
      <PageHead icon="bag" title={"Orders & COD"} sub=<>Confirm every order on WhatsApp. COD customers confirm, cancel or talk to an agent with one tap.</> tabs={ORDER_TABS} />
      <FormSaveBar id="cod-save" open={dirty} saving={saving} onDiscard={discard}
        onSave={() => fetcher.submit(s, { method: "post", encType: "application/json" })} />

      <Section heading="Order confirmation" sub="Sent to every customer right after checkout">
        <Toggle label="Send a WhatsApp confirmation for every new order" checked={s.confirmEnabled}
          details="Sent right after checkout. COD orders follow the settings below."
          onChange={(e) => set({ confirmEnabled: checked(e) })} />
      </Section>

      <Section heading="Cash on delivery" sub="How COD customers confirm before you ship">
        <s-stack gap="base">
          <RadioGroup label="How should COD orders be confirmed?" value={s.codVerify ? "buttons" : "plain"} disabled={!s.confirmEnabled}
            onChange={(v) => set({ codVerify: v === "buttons" })}
            options={[
              { value: "buttons", label: "One-tap Confirm / Cancel / Talk to agent (recommended)", details: "Customers confirm with one tap. Fake orders are caught before you ship, and requests to talk to someone arrive in your Inbox." },
              { value: "plain", label: "Confirmation only", details: "COD customers get the same message as prepaid orders, without buttons." },
            ]} />
          <s-divider />
          <Toggle label="Cancel the order in Shopify when the customer taps “Cancel order”" checked={s.cancelOnNo} disabled={codOff}
            details="Items are restocked. Shopify doesn't email the customer."
            onChange={(e) => set({ cancelOnNo: checked(e) })} />
        </s-stack>
      </Section>

      <Section heading="When the customer doesn't reply" sub="Reminders resend the same Confirm / Cancel message">
        <div id="reminders" />
        <s-stack gap="base">
          <s-select label="Reminders" value={s.retries} disabled={codOff} onChange={(e) => set({ retries: val(e) })}>
            {retryOptions.map((n) => <s-option key={n} value={String(n)}>{n === 0 ? "No reminders" : `${n} reminder${n > 1 ? "s" : ""}`}</s-option>)}
          </s-select>
          <s-select label="Time between reminders" value={s.retryWaitHours} disabled={codOff || s.retries === "0"} onChange={(e) => set({ retryWaitHours: val(e) })}>
            {waitOptions.map((n) => <s-option key={n} value={String(n)}>{`${n} hours`}</s-option>)}
          </s-select>
          <s-select label="Cancel the order if there is still no reply after" value={s.cancelAfterHours} disabled={codOff}
            details="Counted from the first message. Reminders only go out before this."
            onChange={(e) => set({ cancelAfterHours: val(e) })}>
            <s-option value="12">12 hours</s-option>
            <s-option value="24">24 hours</s-option>
            <s-option value="48">48 hours</s-option>
            <s-option value="0">Never, keep waiting</s-option>
          </s-select>
        </s-stack>
      </Section>

      <Section heading="Extra protection" sub="For risky COD orders">
        <s-stack gap="base">
          <Toggle label="Ask high-risk COD orders for a WhatsApp code" checked={s.codOtpHighRisk} disabled={codOff}
            details="Only for orders Shopify's fraud analysis marks as high risk. Instead of buttons, the customer gets a 6-digit code on WhatsApp and confirms by sending that code back in the same chat. Nothing changes at checkout."
            onChange={(e) => set({ codOtpHighRisk: checked(e) })} />
          {s.codOtpHighRisk && !otp.ready && <s-banner tone="warning">{otp.why}</s-banner>}
          <Toggle label="Offer a pay-now link after a customer confirms" checked={s.payLinkOffer} disabled={codOff}
            details="Lets COD customers pay online on Shopify's payment page."
            onChange={(e) => set({ payLinkOffer: checked(e) })} />
        </s-stack>
      </Section>

      <Section heading="Customer preview" sub="What the customer sees on WhatsApp" slot="aside">
        <Phone name={storeName}>
          {s.confirmEnabled ? (
            <Bubble buttons={buttons}>{fill(t.body, ["Bilal", "#10481", storeName, "PKR 5,096.00"])}</Bubble>
          ) : (
            <PhoneNote>Order confirmation is off. No message is sent.</PhoneNote>
          )}
        </Phone>
      </Section>

      <Section heading="COD this week" slot="aside">
        <StatList rows={week.map(([label, n]) => [label, n])} />
      </Section>
    </s-page>
  );
}
