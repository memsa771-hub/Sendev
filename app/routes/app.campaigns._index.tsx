import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { campaignStats } from "../whatsapp/campaigns.server";
import { LockedBanner, useT } from "../components/admin";
import { Badge, Card, Empty, Kpi, Kpis, Mfs, type BadgeTone } from "../components/mfs";
import { hasFeature } from "../whatsapp/plans.server";
import { getShopTimezone } from "../whatsapp/shop.server";
import { formatWhen } from "../whatsapp/time";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const timeZone = await getShopTimezone(session.shop, admin);
  const campaigns = await db.campaign.findMany({ where: { shop: session.shop }, orderBy: { createdAt: "desc" }, take: 50 });
  const stats = await campaignStats(session.shop, campaigns.map((c) => c.id));
  return {
    locked: !(await hasFeature(session.shop, "campaigns")),
    campaigns: campaigns.map((c) => ({
      id: c.id, revenue: c.revenue, name: c.name, segment: c.segmentName, status: c.status, when: formatWhen(c.sendAt, timeZone), recipients: c.recipients, ...stats(c.id),
    })),
  };
};

const STATUS: Record<string, [BadgeTone, string]> = {
  scheduled: ["info", "Scheduled"], sending: ["hold", "Sending"], sent: ["yes", "Sent"], failed: ["no", "Failed"], cancelled: ["", "Cancelled"],
};

export default function Campaigns() {
  const t = useT();
  const { campaigns, locked } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const done = campaigns.filter((c) => c.status === "sent" || c.status === "sending");
  const sent = done.reduce((a, c) => a + c.sent, 0);
  const read = done.reduce((a, c) => a + c.read, 0);
  const revenue = campaigns.reduce((a, c) => a + (c.revenue ?? 0), 0);

  return (
    <s-page heading={t("Campaigns")}>
      <s-button slot="primary-action" variant="primary" href="/app/campaigns/new" disabled={locked}>Create campaign</s-button>
      {locked && <LockedBanner feature="Broadcast campaigns" plan="Standard" />}
      <Mfs>
        <p className="muted">Send WhatsApp offers to a Shopify customer segment. Only customers who opted in receive them.</p>
        {campaigns.length > 0 && (
          <Kpis>
            <Kpi hero label="Campaigns sent" value={done.length.toLocaleString()} detail={`${campaigns.filter((c) => c.status === "scheduled").length} scheduled`} />
            <Kpi label="Messages sent" value={sent.toLocaleString()} />
            <Kpi label="Read rate" value={sent ? `${Math.round((read / sent) * 1000) / 10}%` : "—"} detail={`${read.toLocaleString()} read`} />
            <Kpi label="Attributed revenue" value={revenue ? revenue.toLocaleString() : "—"} detail="orders after a campaign" />
          </Kpis>
        )}
        <Card title="All campaigns" sub="Newest first">
          {campaigns.length ? (
            <div className="tbl-wrap">
              <table className="tbl hover">
                <thead><tr><th>Campaign</th><th>Segment</th><th>Status</th><th className="r">Sent</th><th className="r">Read</th><th className="r">Revenue</th></tr></thead>
                <tbody>
                  {campaigns.map((c) => {
                    const [tone, label] = STATUS[c.status] ?? ["", c.status];
                    return (
                      <tr key={c.id} onClick={() => navigate(`/app/campaigns/${c.id}`)}>
                        <td><Link to={`/app/campaigns/${c.id}`} style={{ fontWeight: 500 }}>{c.name}</Link>
                          <div className="small faint">{c.when}</div></td>
                        <td className="muted">{c.segment}</td>
                        <td><Badge tone={tone}>{label}</Badge></td>
                        <td className="r num">{c.status === "scheduled" ? "—" : c.sent.toLocaleString()}</td>
                        <td className="r num">{c.status === "scheduled" ? "—" : c.read.toLocaleString()}</td>
                        <td className="r num">{c.revenue ? c.revenue.toLocaleString() : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Send your first WhatsApp campaign"
              action={!locked && <s-button variant="primary" href="/app/campaigns/new">Create campaign</s-button>}>
              Pick a Shopify customer segment and an approved Marketing template. Only customers who opted in to WhatsApp receive it.
            </Empty>
          )}
        </Card>
      </Mfs>
    </s-page>
  );
}
