import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { campaignStats } from "../lib/jobs/campaigns.server";
import { CampaignStatus, MessageStatus, useToast } from "../components/admin";
import { Empty, Kpi, Kpis, Mfs, PageHead, Section } from "../components/mfs";
import { getShopTimezone } from "../lib/shopify/shop.server";
import { formatWhen } from "../lib/core/time";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const c = await db.campaign.findFirst({ where: { id: params.id, shop: session.shop } });
  if (!c) throw new Response("Campaign not found", { status: 404 });
  const [stats, recipients, tpl] = await Promise.all([
    campaignStats(session.shop, [c.id]),
    db.message.findMany({ where: { shop: session.shop, campaignId: c.id }, orderBy: { createdAt: "asc" }, take: 100 }),
    c.libraryTemplateId ? db.libraryTemplate.findUnique({ where: { id: c.libraryTemplateId }, select: { title: true } }) : null,
  ]);
  return {
    created: new URL(request.url).searchParams.has("created"),
    c: { id: c.id, revenue: c.revenue, name: c.name, segment: c.segmentName, template: tpl?.title ?? c.templateName, status: c.status, sendAt: c.sendAt.toISOString(), when: formatWhen(c.sendAt, await getShopTimezone(session.shop, admin)), recipients: c.recipients, error: c.error },
    stats: stats(c.id),
    rows: recipients.map((m) => ({ id: m.id, name: m.customerName ?? "Customer", phone: m.toPhone, status: m.status, error: m.lastError })),
  };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  // A failed campaign (nothing was sent) can be tried again as it is; the job picks it up within a minute.
  if (form.get("intent") === "retry") {
    const sent = await db.message.count({ where: { shop: session.shop, campaignId: params.id } });
    if (sent) return { message: "Some messages already went out, so create a new campaign instead.", error: true };
    const r = await db.campaign.updateMany({ where: { id: params.id, shop: session.shop, status: "failed" }, data: { status: "scheduled", error: null, sendAt: new Date() } });
    return r.count === 1 ? { message: "Campaign is sending again" } : { message: "Only a failed campaign can be tried again", error: true };
  }
  const r = await db.campaign.updateMany({ where: { id: params.id, shop: session.shop, status: "scheduled" }, data: { status: "cancelled" } });
  return r.count === 1 ? { message: "Campaign cancelled" } : { message: "This campaign has already started", error: true };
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
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message, "error" in fetcher.data);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // While sending, refresh the numbers every few seconds.
  useEffect(() => {
    if (c.status !== "sending" && !stats.queued) return;
    const t = setInterval(revalidate, 5000);
    return () => clearInterval(t);
  }, [c.status, stats.queued, revalidate]);

  const total = c.recipients || stats.sent + stats.failed + stats.queued;
  return (
    <s-page heading={c.name}>
      <PageHead icon="megaphone" title={c.name} sub={"Campaign results and recipients"} back="/app/campaigns" />
      <s-link slot="breadcrumb-actions" href="/app/campaigns">Campaigns</s-link>
      {c.status === "scheduled" && (
        <s-button slot="secondary-actions" tone="critical" commandFor="cancel-modal" command="--show">Cancel campaign</s-button>
      )}

      {c.error && (
        <s-banner tone={c.status === "failed" ? "critical" : "warning"}>
          {c.error}
          {c.status === "failed" && total === 0 && (
            <s-button slot="secondary-actions" loading={fetcher.state !== "idle"} onClick={() => fetcher.submit({ intent: "retry" }, { method: "post" })}>Try again</s-button>
          )}
        </s-banner>
      )}

      <Section>
        <s-stack direction="inline" gap="base" alignItems="center">
          <CampaignStatus status={c.status} when={c.when} />
          <s-text color="subdued">{`${c.segment} · ${c.template}`}</s-text>
        </s-stack>
      </Section>

      {c.status !== "scheduled" && c.status !== "cancelled" && (
        <Mfs>
          <Kpis>
            <Kpi hero label="Revenue" value={c.revenue.toLocaleString()} detail="orders within 7 days" />
            <Kpi label="Recipients" value={total.toLocaleString()} detail="customers in the segment who signed up for offers" />
            <Kpi label="Delivered" value={pct(stats.delivered, stats.sent)} detail={`${stats.delivered.toLocaleString()} messages · ${pct(stats.read, stats.sent)} read`} />
            <Kpi label="Failed" value={stats.failed.toLocaleString()} detail={stats.queued ? `${stats.queued} still sending` : "not delivered"} />
          </Kpis>
        </Mfs>
      )}

      <Section heading="Recipients" sub="Up to the first 100 customers messaged" flush>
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
          <Empty title={c.status === "scheduled" ? "Not sent yet" : "No recipients"}>
            {c.status === "scheduled"
              ? "Recipients are picked from the segment when the campaign starts, so customers who sign up for offers before then are included."
              : "No customer in this segment had WhatsApp marketing consent."}
          </Empty>
        )}
      </Section>

      <s-modal id="cancel-modal" heading="Cancel this campaign?">
        <s-paragraph>The campaign won&apos;t be sent. You can create it again at any time.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="cancel-modal" command="--hide"
          onClick={() => fetcher.submit({}, { method: "post" })}>Cancel campaign</s-button>
        <s-button slot="secondary-actions" commandFor="cancel-modal" command="--hide">Keep campaign</s-button>
      </s-modal>
    </s-page>
  );
}
