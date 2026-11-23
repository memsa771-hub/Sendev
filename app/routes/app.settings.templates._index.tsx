import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getConnection, GRAPH_VERSION } from "../whatsapp/config.server";
import { submitMissingTemplates, type MetaTemplate } from "../whatsapp/metaTemplates";
import { LANGUAGES, TEMPLATES, TEMPLATE_PURPOSE, type TemplateKey } from "../whatsapp/templates";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { syncTemplateStatuses } from "../whatsapp/templateVersions.server";
import { Kpi, Kpis, Mfs } from "../components/mfs";
import { TemplateStatus, useToast, val, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const conn = await getConnection(session.shop);
  let meta: MetaTemplate[] = [];
  let error: string | null = null;
  if (conn) {
    try {
      meta = await syncTemplateStatuses(conn);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const [versions, settings] = await Promise.all([
    conn ? db.templateVersion.findMany({ where: { wabaId: conn.wabaId }, orderBy: { version: "desc" } }) : [],
    getSettings(session.shop),
  ]);
  const rows = (Object.keys(TEMPLATES) as TemplateKey[]).map((key) => {
    const t = TEMPLATES[key];
    const m = meta.find((x) => x.name === t.name && x.language === t.language);
    const mine = versions.filter((v) => v.key === key);
    return {
      key,
      name: t.name,
      purpose: TEMPLATE_PURPOSE[key],
      category: t.category.charAt(0) + t.category.slice(1).toLowerCase(),
      status: conn ? m?.status ?? "NOT_SUBMITTED" : "NOT_SUBMITTED",
      languages: [...new Set(["en", ...mine.filter((v) => v.status === "APPROVED").map((v) => v.language)])].length,
      pending: mine.some((v) => v.status === "PENDING"),
    };
  });
  return { rows, error, connected: !!conn, language: settings.language };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  if (form.get("intent") === "language") {
    const language = String(form.get("language"));
    if (!LANGUAGES.some(([c]) => c === language)) return { message: "Unknown language", error: true };
    await getSettings(session.shop);
    await updateSettings(session.shop, { language });
    return { message: "Customer language saved", error: false };
  }
  const conn = await getConnection(session.shop);
  if (!conn) return { message: "Connect WhatsApp first", error: true };
  try {
    const lines = await submitMissingTemplates({ ...conn, version: GRAPH_VERSION });
    const failed = lines.filter((l) => !/submitted|already/.test(l));
    return { message: failed.length ? failed.join(" · ") : "Templates sent to Meta for review", error: failed.length > 0 };
  } catch (e) {
    return { message: `Meta: ${(e as Error).message}`, error: true };
  }
};

export default function Templates() {
  const t = useT();
  const { rows, error, connected, language } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const missing = rows.some((r) => r.status === "NOT_SUBMITTED");
  const count = (st: string) => rows.filter((r) => r.status === st).length;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message, fetcher.data.error);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = rows.filter(
    (r) =>
      (!q || `${r.name} ${r.purpose}`.toLowerCase().includes(q.toLowerCase())) &&
      (!status || r.status === status || (status === "PENDING" && (r.status === "IN_APPEAL" || r.pending))),
  );

  return (
    <s-page heading={t("Templates")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <s-paragraph color="subdued">{"The messages customers receive. Meta approves each one before it can be sent."}</s-paragraph>
      {connected && missing && (
        <s-button slot="primary-action" variant="primary" loading={fetcher.state !== "idle"}
          onClick={() => fetcher.submit({ intent: "submit" }, { method: "post" })}>Submit to Meta</s-button>
      )}
      <s-button slot="secondary-actions" href="/app/settings/templates/preview">Preview all messages</s-button>

      {!connected && (
        <s-banner tone="warning" heading="Connect WhatsApp to submit templates">
          Meta must approve each template before it can be sent.
          <s-button slot="secondary-actions" href="/app/settings/whatsapp">Connect WhatsApp</s-button>
        </s-banner>
      )}
      {error && <s-banner tone="critical" heading="Couldn't load template status from Meta">{error}</s-banner>}

      <Mfs>
        <Kpis>
          <Kpi hero label="Approved by Meta" value={`${count("APPROVED")} / ${rows.length}`} meter={rows.length ? (count("APPROVED") / rows.length) * 100 : 0} detail="ready to send" />
          <Kpi label="In review" value={String(rows.filter((r) => r.status === "PENDING" || r.status === "IN_APPEAL" || r.pending).length)} detail="usually minutes to a few hours" />
          <Kpi label="Rejected" value={String(count("REJECTED") + count("FAILED"))} detail="open one to edit and resubmit" />
          <Kpi label="Not submitted" value={String(count("NOT_SUBMITTED"))} detail={missing && connected ? "use Submit to Meta" : "all submitted"} />
        </Kpis>
      </Mfs>

      <s-section padding="none">
        <s-table>
          <s-stack slot="filters" direction="inline" gap="small">
            <s-search-field label="Search templates" labelAccessibilityVisibility="exclusive" placeholder="Search templates" value={q} onInput={(e) => setQ(val(e))} />
            <s-select label="Status" labelAccessibilityVisibility="exclusive" value={status} onChange={(e) => setStatus(val(e))}>
              <s-option value="">All statuses</s-option>
              <s-option value="APPROVED">Approved</s-option>
              <s-option value="PENDING">In review</s-option>
              <s-option value="REJECTED">Rejected</s-option>
              <s-option value="NOT_SUBMITTED">Not submitted</s-option>
            </s-select>
          </s-stack>
          <s-table-header-row>
            <s-table-header listSlot="primary">Template</s-table-header>
            <s-table-header listSlot="secondary">Used for</s-table-header>
            <s-table-header listSlot="labeled">Category</s-table-header>
            <s-table-header listSlot="labeled" format="numeric">Languages</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {shown.map((r) => (
              <s-table-row key={r.key} clickDelegate={`t-${r.key}`}>
                <s-table-cell><s-link id={`t-${r.key}`} href={`/app/settings/templates/${r.key}`}>{r.name}</s-link></s-table-cell>
                <s-table-cell>{r.purpose}</s-table-cell>
                <s-table-cell>{r.category}</s-table-cell>
                <s-table-cell>{r.languages}</s-table-cell>
                <s-table-cell>
                  <s-stack direction="inline" gap="small-300"><TemplateStatus s={r.status} />{r.pending && <s-badge tone="warning">Edit in review</s-badge>}</s-stack>
                </s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {!shown.length && <s-box padding="base"><s-text color="subdued">No templates match your search.</s-text></s-box>}
      </s-section>

      <s-section heading="Customer language">
        <s-select label="Send messages in" value={language}
          details="Templates without an approved translation are sent in English."
          onChange={(e) => fetcher.submit({ intent: "language", language: val(e) }, { method: "post" })}>
          {LANGUAGES.map(([c, l]) => <s-option key={c} value={c}>{l}</s-option>)}
        </s-select>
      </s-section>
    </s-page>
  );
}
