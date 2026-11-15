import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { campaignStats } from "../whatsapp/campaigns.server";
import { CampaignStatus, Empty, MessageStatus, useToast } from "../components/admin";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatWhen } from "../whatsapp/time";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const c = await db.campaign.findFirst({ where: { id: params.id, shop: session.shop } });
  if (!c) throw new Response("Campaign not found", { status: 404 });
  const [stats, recipients] = await Promise.all([
    campaignStats(session.shop, [c.id]),
    db.message.findMany({ where: { shop: session.shop, campaignId: c.id }, orderBy: { createdAt: "asc" }, take: 100 }),
  ]);
  return {
    created: new URL(request.url).searchParams.has("created"),
    c: { id: c.id, revenue: c.revenue, name: c.name, segment: c.segmentName, template: c.templateName, language: c.language, status: c.status, sendAt: c.sendAt.toISOString(), when: formatWhen(c.sendAt, await getShopTimezone(session.shop, admin)), recipients: c.recipients, error: c.error },
    stats: stats(c.id),
    rows: recipients.map((m) => ({ id: m.id, name: m.customerName ?? "Customer", phone: m.toPhone, status: m.status, error: m.lastError })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const r = await db.campaign.updateMany({ where: { id: params.id, shop: session.shop, status: "scheduled" }, data: { status: "cancelled" } });
  return { cancelled: r.count === 1 };
};

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export default function CampaignDetail() {
  const { created, c, stats, rows } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const { revalidate } = useRevalidator();

  useEffect(() => {
    if (created) toast(c.status === "scheduled" && new Date(c.sendAt).getTime() > Date.now() + 60_000 ? "Campaign scheduled" : "Campaign is sending");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.cancelled ? "Campaign cancelled" : "This campaign has already started", !fetcher.data.cancelled);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // While sending, refresh the numbers every few seconds.
  useEffect(() => {
    if (c.status !== "sending" && !stats.queued) return;
    const t = setInterval(revalidate, 5000);
    return () => clearInterval(t);
  }, [c.status, stats.queued, revalidate]);

  const total = c.recipients || stats.sent + stats.failed + stats.queued;
  const kpi = (label: string, value: string, detail: string) => (
    <s-box padding="base" background="base" borderRadius="base" border="base">
      <s-stack gap="small-200"><s-text color="subdued">{label}</s-text><s-heading>{value}</s-heading><s-text color="subdued">{detail}</s-text></s-stack>
    </s-box>
  );

  return (
    <s-page heading={c.name}>
      <s-link slot="breadcrumb-actions" href="/app/campaigns">Campaigns</s-link>
      {c.status === "scheduled" && (
        <s-button slot="secondary-actions" tone="critical" commandFor="cancel-modal" command="--show">Cancel campaign</s-button>
      )}

      {c.error && <s-banner tone={c.status === "failed" ? "critical" : "warning"}>{c.error}</s-banner>}

      <s-section>
        <s-stack direction="inline" gap="base" alignItems="center">
          <CampaignStatus status={c.status} when={c.when} />
          <s-text color="subdued">{`${c.segment} · ${c.template} (${c.language})`}</s-text>
        </s-stack>
      </s-section>

      {c.status !== "scheduled" && c.status !== "cancelled" && (
        <s-section heading="Results">
          <s-query-container>
            <s-grid gridTemplateColumns="@container (inline-size > 640px) 1fr 1fr 1fr 1fr, 1fr 1fr" gap="base">
              {kpi("Recipients", total.toLocaleString(), "opted-in customers in the segment")}
              {kpi("Delivered", pct(stats.delivered, stats.sent), `${stats.delivered.toLocaleString()} messages`)}
              {kpi("Read", pct(stats.read, stats.sent), `${stats.read.toLocaleString()} messages`)}
              {kpi("Failed", stats.failed.toLocaleString(), stats.queued ? `${stats.queued} still sending` : "not delivered")}
              {kpi("Revenue", c.revenue.toLocaleString(), "orders within 7 days")}
            </s-grid>
          </s-query-container>
        </s-section>
      )}

      <s-section heading="Recipients" padding="none">
        {rows.length ? (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Customer</s-table-header>
              <s-table-header listSlot="secondary">Phone</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((r) => (
                <s-table-row key={r.id}>
                  <s-table-cell>{r.name}</s-table-cell>
                  <s-table-cell>+{r.phone}</s-table-cell>
                  <s-table-cell><s-stack gap="small-300"><MessageStatus status={r.status} />{r.error && <s-text color="subdued">{r.error}</s-text>}</s-stack></s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        ) : (
          <Empty heading={c.status === "scheduled" ? "Not sent yet" : "No recipients"}>
            {c.status === "scheduled"
              ? "Recipients are picked from the segment when the campaign starts, so customers who opt in before then are included."
              : "No customer in this segment had WhatsApp marketing consent."}
          </Empty>
        )}
      </s-section>

      <s-modal id="cancel-modal" heading="Cancel this campaign?">
        <s-paragraph>The campaign won&apos;t be sent. You can create it again at any time.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="cancel-modal" command="--hide"
          onClick={() => fetcher.submit({}, { method: "post" })}>Cancel campaign</s-button>
        <s-button slot="secondary-actions" commandFor="cancel-modal" command="--hide">Keep campaign</s-button>
      </s-modal>
    </s-page>
  );
}
