import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { useT } from "../components/admin";
import { getConnection } from "../whatsapp/config.server";
import { getSettings } from "../whatsapp/settings.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [conn, s] = await Promise.all([getConnection(session.shop), getSettings(session.shop)]);
  const ss = [s.ssTracking && "tracking", s.ssReturns && "returns", s.ssAddress && "address changes"].filter(Boolean);
  return {
    support: process.env.SUPPORT_EMAIL || null, // set SUPPORT_EMAIL in .env to show the Help section
    items: [
      { href: "/app/settings/whatsapp", icon: "chat", title: "WhatsApp connection", desc: conn ? "Connected · number, quality rating and account" : "Not connected yet", tone: conn ? "success" : "warning" },
      { href: "/app/settings/reminders", icon: "clock", title: "Reminders & delivery", desc: `${s.retries ? `${s.retries} reminder${s.retries > 1 ? "s" : ""} every ${s.retryWaitHours}h` : "No reminders"} · send priority and queue` },
      { href: "/app/settings/self-service", icon: "person", title: "Customer self-service", desc: ss.length ? `On: ${ss.join(", ")}` : "Off" },
      { href: "/app/settings/reviews", icon: "star", title: "Reviews & cross-sell", desc: s.reviewEnabled ? `On, ${s.reviewDelayDays} days after delivery` : "Off" },
      { href: "/app/settings/data", icon: "filter", title: "Analytics data", desc: `${s.excludeTestOrders ? "Test orders left out" : "Test orders included"} · ${s.salesMeasure === "net" ? "net sales" : "total sales"}` },
      { href: "/app/settings/language", icon: "language", title: "Language & currency", desc: s.uiLocale === "en" ? "English" : s.uiLocale },
      { href: "/app/settings/plan", icon: "bill", title: "Plan", desc: "Your plan and billing" },
      { href: "/app/settings/compliance", icon: "shield-check-mark", title: "Compliance records", desc: "WhatsApp opt-ins and opt-outs, with CSV export" },
      { href: "/app/settings/developer", icon: "code", title: "Webhooks & API", desc: "Shopify webhooks and the Meta callback URL" },
    ],
  };
};

export default function Settings() {
  const t = useT();
  const { items, support } = useLoaderData<typeof loader>();
  return (
    <s-page heading={t("Settings")}>
      <s-paragraph color="subdued">{"Connection, plan, reminders, data and other options."}</s-paragraph>
      <s-section padding="none">
        {items.map((i, n) => (
          <s-clickable key={i.href} href={i.href} padding="base" borderStyle={n ? "solid none none none" : "none"} border="base" accessibilityLabel={i.title}>
            <s-stack direction="inline" gap="base" alignItems="center">
              <s-icon type={i.icon as "chat"} />
              <s-stack gap="small-300">
                <s-text type="strong">{i.title}</s-text>
                <s-text color="subdued">{i.desc}</s-text>
              </s-stack>
            </s-stack>
          </s-clickable>
        ))}
      </s-section>
      {support && (
        <s-section heading="Help">
          <s-paragraph>
            Questions or problems? Email <s-link href={`mailto:${support}`}>{support}</s-link>.
          </s-paragraph>
        </s-section>
      )}
    </s-page>
  );
}
