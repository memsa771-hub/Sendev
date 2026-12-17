import { useEffect } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { FormSaveBar, checked, useDraft, useT, useToast, val } from "../components/admin";
import { guarded } from "../components/live";
import { PageHead, Section, Toggle } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { s: { excludeTestOrders: s.excludeTestOrders, excludeCancelled: s.excludeCancelled, salesMeasure: s.salesMeasure } };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  await updateSettings(session.shop, {
    excludeTestOrders: Boolean(b.excludeTestOrders),
    excludeCancelled: Boolean(b.excludeCancelled),
    salesMeasure: b.salesMeasure === "net" ? "net" : "total",
  });
  return { saved: true };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

export default function DataFilters() {
  const t = useT();
  const { s: initial } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const f = useFetcher<typeof action>();
  const toast = useToast();

  useEffect(() => {
    if (f.state === "idle" && f.data) toast("message" in f.data ? String(f.data.message) : "Analytics filters saved", !f.data.saved);
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Report filters")}>
      <PageHead icon="filter" title={"Report filters"} sub={"Choose which orders count in Analytics."} back="/app/analytics" />
      <s-link slot="breadcrumb-actions" href="/app/analytics">Analytics</s-link>
      <FormSaveBar id="data-save" open={dirty} saving={f.state !== "idle"} onDiscard={discard}
        onSave={() => f.submit(s, { method: "post", encType: "application/json" })} />

      <Section heading="Which orders count" sub="Orders left out here are left out of every report">
        <s-stack gap="base">
          <Toggle label="Leave out test orders" checked={s.excludeTestOrders}
            details="Shopify's own reports leave them out. Most orders on a development store are test orders."
            onChange={(e) => set({ excludeTestOrders: checked(e) })} />
          <Toggle label="Leave out cancelled orders" checked={s.excludeCancelled}
            onChange={(e) => set({ excludeCancelled: checked(e) })} />
        </s-stack>
      </Section>

      <Section heading="Sales amount" sub="The amount reports show for each order">
        <s-select label="Show sales as" value={s.salesMeasure} onChange={(e) => set({ salesMeasure: val(e) })}
          details="Both use the order's current amount, after discounts, refunds and edits.">
          <s-option value="total">Total sales, including tax and shipping</s-option>
          <s-option value="net">Net sales, before tax and shipping</s-option>
        </s-select>
      </Section>

      <Section heading="How the numbers are made" sub="Where each report gets its data" slot="aside">
        <s-unordered-list>
          <s-list-item>Sales, customer and product reports come from your Shopify orders, by the day the order was placed, in your store&apos;s time zone.</s-list-item>
          <s-list-item>WhatsApp, COD and cart numbers come from this app&apos;s message log.</s-list-item>
          <s-list-item>Shopify counts a refund on the day it happens, so a past day can differ slightly from Shopify after a later refund.</s-list-item>
          <s-list-item>Reports go back up to 60 days, the history Shopify allows apps by default.</s-list-item>
        </s-unordered-list>
      </Section>
    </s-page>
  );
}
