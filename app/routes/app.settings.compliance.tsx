import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature } from "../whatsapp/plans.server";
import { Empty, val, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const q = (new URL(request.url).searchParams.get("q") ?? "").replace(/\D/g, "");
  const rows = await db.consentLog.findMany({ where: { shop: session.shop, ...(q ? { phone: { contains: q } } : {}) }, orderBy: { createdAt: "desc" }, take: 100 });
  return {
    canExport: await hasFeature(session.shop, "audit"),
    rows: rows.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), phone: r.phone, event: r.event, source: r.source, channel: r.channel, copy: r.copyShown })),
  };
};

const csv = (rows: (string | null | undefined)[][]) => rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  if (!(await hasFeature(session.shop, "audit"))) return { csv: null };
  const rows = await db.consentLog.findMany({ where: { shop: session.shop }, orderBy: { createdAt: "asc" } });
  return {
    csv: csv([
      ["time", "phone", "customer_id", "event", "source", "channel", "source_url", "exact_copy_shown", "order_id"],
      ...rows.map((r) => [r.createdAt.toISOString(), r.phone, r.customerId, r.event, r.source, r.channel, r.sourceUrl, r.copyShown, r.orderId]),
    ]),
  };
};

export default function Compliance() {
  const t = useT();
  const { rows, canExport } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [q, setQ] = useState(params.get("q") ?? "");

  useEffect(() => {
    if (f.state !== "idle" || !f.data?.csv) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([f.data.csv], { type: "text/csv" }));
    a.download = "whatsapp-consent-records.csv";
    a.click();
  }, [f.state, f.data]);

  return (
    <s-page heading={t("Compliance records")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      {canExport
        ? <s-button slot="primary-action" variant="primary" loading={f.state !== "idle"} onClick={() => f.submit({}, { method: "post" })}>Export CSV</s-button>
        : <s-button slot="primary-action" href="/app/settings/plan?need=audit">Export needs the Standard plan</s-button>}
      <s-section padding="none">
        <s-table>
          <s-stack slot="filters" direction="inline" gap="small">
            <s-search-field label="Phone" labelAccessibilityVisibility="exclusive" placeholder="Search by phone number" value={q} onInput={(e) => setQ(val(e))} onChange={(e) => navigate(`?q=${encodeURIComponent(val(e))}`, { replace: true })} />
          </s-stack>
          <s-table-header-row>
            <s-table-header listSlot="primary">Phone</s-table-header>
            <s-table-header listSlot="inline">Event</s-table-header>
            <s-table-header listSlot="labeled">Source</s-table-header>
            <s-table-header listSlot="secondary">Exact wording</s-table-header>
            <s-table-header listSlot="labeled">Time</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {rows.map((r) => (
              <s-table-row key={r.id}>
                <s-table-cell>+{r.phone}</s-table-cell>
                <s-table-cell>{r.event === "opt_in" ? <s-badge tone="success">Opted in</s-badge> : <s-badge>Opted out</s-badge>}</s-table-cell>
                <s-table-cell>{r.source}</s-table-cell>
                <s-table-cell>{r.copy ?? "—"}</s-table-cell>
                <s-table-cell>{new Date(r.at).toLocaleString()}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {!rows.length && <Empty heading="No records yet">Each WhatsApp opt-in and opt-out is recorded here with its time and source.</Empty>}
      </s-section>
    </s-page>
  );
}
