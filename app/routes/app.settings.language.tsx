import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { CURRENCIES, UI_LANGUAGES } from "../i18n";
import { useT, useToast, val } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  return { uiLocale: s.uiLocale, displayCurrency: s.displayCurrency };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const uiLocale = String(form.get("uiLocale"));
  const displayCurrency = String(form.get("displayCurrency"));
  if (!UI_LANGUAGES.some(([c]) => c === uiLocale) || (displayCurrency && !CURRENCIES.includes(displayCurrency))) return { ok: false };
  await updateSettings(session.shop, { uiLocale, displayCurrency });
  return { ok: true };
};

export default function Language() {
  const t = useT();
  const d = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  const save = (patch: Partial<typeof d>) => f.submit({ ...d, ...patch }, { method: "post" });

  useEffect(() => {
    if (f.state === "idle" && f.data?.ok) toast("Saved");
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Language & currency")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <s-section>
        <s-stack gap="base">
          <s-select label="Display language" value={d.uiLocale} details="Arabic, Urdu, Hebrew and Persian use a right-to-left layout. This doesn't change the language customers get." onChange={(e) => save({ uiLocale: val(e) })}>
            {UI_LANGUAGES.map(([c, l]) => <s-option key={c} value={c}>{l}</s-option>)}
          </s-select>
          <s-select label="Display currency" value={d.displayCurrency} details="Totals are converted for display and marked approximate. Your store's real amounts don't change." onChange={(e) => save({ displayCurrency: val(e) })}>
            <s-option value="">Store currency</s-option>
            {CURRENCIES.map((c) => <s-option key={c} value={c}>{c}</s-option>)}
          </s-select>
        </s-stack>
      </s-section>
    </s-page>
  );
}
