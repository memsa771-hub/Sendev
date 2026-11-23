import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getConnection, GRAPH_VERSION } from "../whatsapp/config.server";
import { listTemplates } from "../whatsapp/metaTemplates";
import { LANGUAGES, TEMPLATES, TEMPLATE_PURPOSE, validateTemplateEdit, type TemplateKey } from "../whatsapp/templates";
import { getShopName } from "../whatsapp/shop.server";
import { submitTemplateEdit } from "../whatsapp/templateVersions.server";
import { Bubble, FormSaveBar, Phone, TemplateStatus, fill, useDraft, useToast, val } from "../components/admin";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const key = params.key as TemplateKey;
  if (!(key in TEMPLATES)) throw new Response("Template not found", { status: 404 });
  const t = TEMPLATES[key];
  const conn = await getConnection(session.shop);
  const [meta, versions, storeName] = await Promise.all([
    conn ? listTemplates({ ...conn, version: GRAPH_VERSION }).catch(() => []) : [],
    conn ? db.templateVersion.findMany({ where: { wabaId: conn.wabaId, key }, orderBy: { createdAt: "desc" } }) : [],
    getShopName(session.shop, admin),
  ]);
  const base = meta.find((m) => m.name === t.name && m.language === t.language);
  return {
    key,
    connected: !!conn,
    storeName,
    t: {
      name: t.name, purpose: TEMPLATE_PURPOSE[key], category: t.category, body: t.body, example: t.example,
      buttons: "quickReplies" in t ? [...t.quickReplies] : ([] as string[]),
      status: base?.status ?? "NOT_SUBMITTED", reason: base?.rejected_reason && base.rejected_reason !== "NONE" ? base.rejected_reason : null,
    },
    versions: versions.map((v) => ({
      id: v.id, name: v.name, language: v.language, body: v.body, buttons: JSON.parse(v.buttons) as string[],
      status: v.status, reason: v.reason, at: v.createdAt.toISOString(),
    })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as { language: string; body: string; buttons: string[] };
  if (!(String(params.key) in TEMPLATES) || !LANGUAGES.some(([c]) => c === b.language)) return { ok: false, message: "Pick a language" };
  const r = await submitTemplateEdit(session.shop, params.key as TemplateKey, b.language, String(b.body ?? ""), (b.buttons ?? []).map(String));
  return r.ok
    ? { ok: true, message: "Sent to Meta for review. The current version keeps sending until it's approved." }
    : { ok: false, message: r.errors.join(" ") };
};

const langName = (c: string) => LANGUAGES.find(([k]) => k === c)?.[1] ?? c;

export default function TemplateDetail() {
  const { key, connected, storeName, t, versions } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [language, setLanguage] = useState("en");

  // Start from the latest version in this language, else the built-in English text.
  const latest = versions.find((v) => v.language === language);
  // Switching language resets the form to that language's text (useDraft re-bases on new initial values).
  const { draft, set, dirty, discard } = useDraft({ body: latest?.body ?? t.body, buttons: latest?.buttons ?? t.buttons, language });

  const errors = validateTemplateEdit({ body: t.body, quickReplies: t.buttons }, draft.body, draft.buttons);
  const saving = fetcher.state !== "idle";
  const vars = [...new Set(t.body.match(/\{\{\d+\}\}/g) ?? [])];
  const sample = key.startsWith("cart") ? [t.example[0], storeName, ...t.example.slice(2)] : [t.example[0], t.example[1], storeName, ...t.example.slice(3)];

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.ok ? "Submitted for review" : fetcher.data.message, !fetcher.data.ok);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t.name}>
      <s-link slot="breadcrumb-actions" href="/app/settings/templates">Templates</s-link>
      <FormSaveBar id="tpl-save" open={dirty && connected} saving={saving} onDiscard={discard}
        onSave={() => !errors.length && fetcher.submit(draft, { method: "post", encType: "application/json" })} />

      {t.reason && <s-banner tone="critical" heading="Meta rejected this template">{t.reason}</s-banner>}
      {fetcher.data?.ok && <s-banner tone="success" dismissible>{fetcher.data.message}</s-banner>}
      {!connected && <s-banner tone="warning">Connect WhatsApp to edit and submit templates.</s-banner>}

      <s-section>
        <s-stack direction="inline" gap="base" alignItems="center">
          <TemplateStatus s={t.status} />
          <s-text color="subdued">{`${t.category === "MARKETING" ? "Marketing" : "Utility"} · ${t.purpose}`}</s-text>
        </s-stack>
      </s-section>

      {t.category === "AUTHENTICATION" ? (
        <s-section heading="Message"><s-paragraph>Meta sets the wording of verification-code messages, so it can&apos;t be edited.</s-paragraph></s-section>
      ) : (
      <s-section heading="Message">
        <s-stack gap="base">
          <s-select label="Language" value={language} onChange={(e) => setLanguage(val(e))}
            details={language === "en" ? "English is the default. Add a translation by picking another language." : "Write the full message in this language."}>
            {LANGUAGES.map(([c, l]) => <s-option key={c} value={c}>{l}</s-option>)}
          </s-select>
          <s-text-area label="Message text" rows={6} value={draft.body} disabled={!connected}
            details={`Keep these variables: ${vars.join(" ")} = ${t.example.join(" · ")}`}
            error={dirty && errors.some((e) => !e.startsWith("Button")) ? errors.filter((e) => !e.startsWith("Button")).join(" ") : undefined}
            onInput={(e) => set({ body: val(e) })} />
          {draft.buttons.map((b, i) => (
            <s-text-field key={i} label={`Button ${i + 1}`} value={b} disabled={!connected} maxLength={25}
              error={dirty ? errors.find((e) => e.startsWith(`Button ${i + 1}`)) : undefined}
              onInput={(e) => set({ buttons: draft.buttons.map((x, j) => (j === i ? val(e) : x)) })} />
          ))}
          <s-text color="subdued">Saving submits a new version to Meta. Customers keep getting the current version until Meta approves it.</s-text>
        </s-stack>
      </s-section>
      )}

      <s-section heading="Versions" padding="none">
        {versions.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Name</s-table-header>
              <s-table-header listSlot="secondary">Language</s-table-header>
              <s-table-header listSlot="labeled">Submitted</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {versions.map((v) => (
                <s-table-row key={v.id}>
                  <s-table-cell>{v.name}</s-table-cell>
                  <s-table-cell>{langName(v.language)}</s-table-cell>
                  <s-table-cell>{new Date(v.at).toLocaleDateString()}</s-table-cell>
                  <s-table-cell><s-stack gap="small-300"><TemplateStatus s={v.status} />{v.reason && <s-text tone="critical">{v.reason}</s-text>}</s-stack></s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <s-box padding="base"><s-text color="subdued">No edits yet. The built-in English version is used.</s-text></s-box>
        )}
      </s-section>

      <s-section heading="Preview" slot="aside">
        <Phone name={storeName}>
          <Bubble buttons={draft.buttons}><span dir="auto">{fill(draft.body, sample)}</span></Bubble>
        </Phone>
      </s-section>
    </s-page>
  );
}
