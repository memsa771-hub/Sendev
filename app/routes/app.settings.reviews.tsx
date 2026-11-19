import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { FormSaveBar, checked, useDraft, useToast, val, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { s: { reviewEnabled: s.reviewEnabled, reviewDelayDays: String(s.reviewDelayDays), reviewUrl: s.reviewUrl ?? "", crossSell: s.crossSell } };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  const url = String(b.reviewUrl ?? "").trim();
  if (url && !/^https:\/\//.test(url)) return { saved: false, error: "Enter a full link starting with https://" };
  await updateSettings(session.shop, {
    reviewEnabled: Boolean(b.reviewEnabled),
    reviewDelayDays: [3, 5, 7, 10].includes(Number(b.reviewDelayDays)) ? Number(b.reviewDelayDays) : 5,
    reviewUrl: url || null,
    crossSell: Boolean(b.crossSell),
  });
  return { saved: true, error: null };
};

export default function Reviews() {
  const t = useT();
  const { s: initial } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const f = useFetcher<typeof action>();
  const toast = useToast();

  useEffect(() => {
    if (f.state === "idle" && f.data?.saved) toast("Saved");
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Reviews & cross-sell")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <FormSaveBar id="reviews-save" open={dirty} saving={f.state !== "idle"} onDiscard={discard}
        onSave={() => f.submit(s, { method: "post", encType: "application/json" })} />
      <s-section heading="Review request">
        <s-stack gap="base">
          <s-switch label="Ask for feedback after shipping" checked={s.reviewEnabled} details="Customers get “Loved it” and “Not happy” buttons. Unhappy replies go to your Inbox." onChange={(e) => set({ reviewEnabled: checked(e) })} />
          <s-select label="Send after shipping" details="Count the delivery time in: the order should have arrived by then." value={s.reviewDelayDays} disabled={!s.reviewEnabled} onChange={(e) => set({ reviewDelayDays: val(e) })}>
            <s-option value="3">3 days</s-option>
            <s-option value="5">5 days</s-option>
            <s-option value="7">7 days</s-option>
            <s-option value="10">10 days</s-option>
          </s-select>
          <s-url-field label="Review page link" value={s.reviewUrl} disabled={!s.reviewEnabled} error={f.data?.error ?? undefined} details="Sent to customers who tap “Loved it”." onInput={(e) => set({ reviewUrl: val(e) })} />
        </s-stack>
      </s-section>
      <s-section heading="Cross-sell">
        <s-switch label="Suggest products to happy customers" checked={s.crossSell} disabled={!s.reviewEnabled} details="Adds up to three live products from your store." onChange={(e) => set({ crossSell: checked(e) })} />
      </s-section>
    </s-page>
  );
}
