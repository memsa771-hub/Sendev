import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useNavigate, useSearchParams } from "react-router";
import type { Prisma } from "@prisma/client";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { hasFeature } from "../whatsapp/plans.server";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatDateTime, zonedTimeToUtc } from "../whatsapp/time";
import { Empty, val, useT } from "../components/admin";

const EVENTS: [string, string][] = [["", "Any event"], ["opt_in", "Opted in"], ["opt_out", "Opted out"]];
const SOURCES: [string, string][] = [["", "Any source"], ["checkout", "Checkout checkbox"], ["whatsapp_stop", "Replied STOP"], ["shopify", "Shopify"]];
const SOURCE_LABEL = Object.fromEntries(SOURCES.filter(([k]) => k));
const PAGE = 100;
const isDate = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Filters from the page address, shared by the table and the CSV export. Dates are whole days in store time. */
function filterWhere(shop: string, p: URLSearchParams, timeZone: string): Prisma.ConsentLogWhereInput {
  const q = (p.get("q") ?? "").replace(/\D/g, "");
  const event = p.get("event");
  const source = p.get("source");
  const from = p.get("from");
  const to = p.get("to");
  const createdAt: Prisma.DateTimeFilter = {};
  if (isDate(from)) createdAt.gte = zonedTimeToUtc(from, 0, 0, timeZone);
  if (isDate(to)) createdAt.lt = new Date(zonedTimeToUtc(to, 0, 0, timeZone).getTime() + 86_400_000);
  return {
    shop,
    ...(q ? { phone: { contains: q } } : {}),
    ...(event && EVENTS.some(([k]) => k === event) ? { event } : {}),
    ...(source && SOURCES.some(([k]) => k === source) ? { source } : {}),
    ...(createdAt.gte || createdAt.lt ? { createdAt } : {}),
  };
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const timeZone = await getShopTimezone(session.shop, admin);
  const where = filterWhere(session.shop, new URL(request.url).searchParams, timeZone);
  const [rows, total] = await Promise.all([
    db.consentLog.findMany({ where, orderBy: { createdAt: "desc" }, take: PAGE }),
    db.consentLog.count({ where }),
  ]);
  return {
    canExport: await hasFeature(session.shop, "audit"),
    total,
    timeZone,
    rows: rows.map((r) => ({ id: r.id, at: formatDateTime(r.createdAt, timeZone), phone: r.phone, event: r.event, source: SOURCE_LABEL[r.source] ?? r.source, copy: r.copyShown })),
  };
};

const csv = (rows: (string | null | undefined)[][]) => rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  if (!(await hasFeature(session.shop, "audit"))) return { csv: null };
  const where = filterWhere(session.shop, new URL(request.url).searchParams, await getShopTimezone(session.shop, admin));
  const rows = await db.consentLog.findMany({ where, orderBy: { createdAt: "asc" } });
  return {
    csv: csv([
      ["time", "phone", "customer_id", "event", "source", "channel", "source_url", "exact_copy_shown", "order_id"],
      ...rows.map((r) => [r.createdAt.toISOString(), r.phone, r.customerId, r.event, r.source, r.channel, r.sourceUrl, r.copyShown, r.orderId]),
    ]),
  };
};

export default function Compliance() {
  const t = useT();
  const { rows, canExport, total, timeZone } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [q, setQ] = useState(params.get("q") ?? "");
  const filtered = ["q", "event", "source", "from", "to"].some((k) => params.get(k));

  /** Updates one filter in the address; the loader re-runs with it. */
  const go = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    navigate(`?${next}`, { replace: true });
  };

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
        ? <s-button slot="primary-action" variant="primary" loading={f.state !== "idle"} onClick={() => f.submit({}, { method: "post", action: `/app/settings/compliance?${params}` })}>
            {filtered ? `Export ${total.toLocaleString()} filtered records` : "Export CSV"}
          </s-button>
        : <s-button slot="primary-action" href="/app/settings/plan?need=audit">Export needs the Standard plan</s-button>}
      <s-section padding="none">
        <s-table>
          <s-stack slot="filters" gap="small">
            <s-search-field label="Phone" labelAccessibilityVisibility="exclusive" placeholder="Search by phone number" value={q} onInput={(e) => setQ(val(e))} onChange={(e) => go("q", val(e))} />
            <s-stack direction="inline" gap="small">
              <s-select label="Event" labelAccessibilityVisibility="exclusive" value={params.get("event") ?? ""} onChange={(e) => go("event", val(e))}>
                {EVENTS.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
              </s-select>
              <s-select label="Source" labelAccessibilityVisibility="exclusive" value={params.get("source") ?? ""} onChange={(e) => go("source", val(e))}>
                {SOURCES.map(([v, l]) => <s-option key={v} value={v}>{l}</s-option>)}
              </s-select>
              <s-date-field label="From" labelAccessibilityVisibility="exclusive" placeholder="From date" value={params.get("from") ?? ""} onChange={(e) => go("from", val(e))} />
              <s-date-field label="To" labelAccessibilityVisibility="exclusive" placeholder="To date" value={params.get("to") ?? ""} onChange={(e) => go("to", val(e))} />
              {filtered && <s-button variant="tertiary" onClick={() => { setQ(""); navigate("?", { replace: true }); }}>Clear filters</s-button>}
            </s-stack>
            <s-text color="subdued">
              {`${total.toLocaleString()} record${total === 1 ? "" : "s"}${total > PAGE ? `, showing the latest ${PAGE}` : ""} · times in store time (${timeZone})`}
            </s-text>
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
                <s-table-cell>{r.at}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        {!rows.length && (filtered
          ? <Empty heading="No records match these filters">Try a wider date range or clear the filters.</Empty>
          : <Empty heading="No records yet">Each WhatsApp opt-in and opt-out is recorded here with its time and source.</Empty>)}
      </s-section>
    </s-page>
  );
}
