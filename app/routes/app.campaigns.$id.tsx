import { useEffect } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { campaignStats, stopCampaign } from "../lib/jobs/campaigns.server";
import { CampaignStatus, MessageStatus, useToast } from "../components/admin";
import { Empty, Kpi, Kpis, Mfs, PageHead, Section } from "../components/mfs";
import { guarded, Reconnecting, useLive } from "../components/live";
import { getShopCurrency, getShopTimezone } from "../lib/shopify/shop.server";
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
    c: { id: c.id, revenue: `${await getShopCurrency(session.shop, admin)} ${c.revenue.toLocaleString()}`.trim(), name: c.name, segment: c.segmentName, template: tpl?.title ?? c.templateName, status: c.status, sendAt: c.sendAt.toISOString(), when: formatWhen(c.sendAt, await getShopTimezone(session.shop, admin)), recipients: c.recipients, error: c.error },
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
  // Already sending: customers it hasn't reached yet don't get it.
  if (form.get("intent") === "stop") {
    return (await stopCampaign(session.shop, String(params.id)))
      ? { message: "Campaign stopped. Customers it hadn't reached won't get it." }
      : { message: "This campaign has nothing left to stop", error: true };
  }
  const r = await db.campaign.updateMany({ where: { id: params.id, shop: session.shop, status: "scheduled" }, data: { status: "cancelled" } });
  return r.count === 1 ? { message: "Campaign cancelled" } : { message: "This campaign has already started. Use Stop campaign instead.", error: true };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export default function CampaignDetail() {
  const { created, c, stats, rows } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  // Refresh the status and numbers while there is something left to happen.
  const lost = useLive(5_000, ["scheduled", "sending"].includes(c.status) || stats.queued > 0);

  useEffect(() => {
    if (created) toast(c.status === "scheduled" && new Date(c.sendAt).getTime() > Date.now() + 60_000 ? "Campaign scheduled" : "Campaign is sending");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message, Boolean("error" in fetcher.data && fetcher.data.error));
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = c.recipients || stats.sent + stats.failed + stats.queued;
  return (
    <s-page heading={c.name}>
      <PageHead icon="megaphone" title={c.name} sub={"Campaign results and recipients"} back="/app/campaigns" />
      <s-link slot="breadcrumb-actions" href="/app/campaigns">Campaigns</s-link>
      {c.status === "scheduled" && (
        <s-button slot="secondary-actions" tone="critical" commandFor="cancel-modal" command="--show">Cancel campaign</s-button>
      )}
      {(c.status === "sending" || (c.status === "sent" && stats.queued > 0)) && (
        <s-button slot="secondary-actions" tone="critical" commandFor="stop-modal" command="--show">Stop campaign</s-button>
      )}

      {lost && <Reconnecting />}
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
            <Kpi hero label="Revenue" value={c.revenue} detail="orders within 7 days" />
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
          <Empty title={{ scheduled: "Not sent yet", sending: "Adding recipients", stopped: "Campaign stopped", cancelled: "Campaign cancelled", failed: "Not sent" }[c.status] ?? "No recipients"}>
            {{
              scheduled: "Recipients are picked from the segment when the campaign starts, so customers who sign up for offers before then are included.",
              sending: "Customers who signed up for WhatsApp offers are being added. They show up here in a moment.",
              stopped: "It was stopped before any customer got this message.",
              cancelled: "It was cancelled before it started, so no customer got this message.",
              failed: "No customer got this message. The reason is shown at the top of this page.",
            }[c.status] ?? "No customer in this segment had signed up for WhatsApp offers."}
          </Empty>
        )}
      </Section>

      <s-modal id="stop-modal" heading="Stop this campaign?">
        <s-paragraph>Customers it hasn&apos;t reached yet won&apos;t get it. Messages already sent can&apos;t be taken back. A stopped campaign can&apos;t be restarted, but you can create it again.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="stop-modal" command="--hide"
          onClick={() => fetcher.submit({ intent: "stop" }, { method: "post" })}>Stop campaign</s-button>
        <s-button slot="secondary-actions" commandFor="stop-modal" command="--hide">Keep sending</s-button>
      </s-modal>

      <s-modal id="cancel-modal" heading="Cancel this campaign?">
        <s-paragraph>The campaign won&apos;t be sent. You can create it again at any time.</s-paragraph>
        <s-button slot="primary-action" variant="primary" tone="critical" commandFor="cancel-modal" command="--hide"
          onClick={() => fetcher.submit({ intent: "cancel" }, { method: "post" })}>Cancel campaign</s-button>
        <s-button slot="secondary-actions" commandFor="cancel-modal" command="--hide">Keep campaign</s-button>
      </s-modal>
    </s-page>
  );
}
