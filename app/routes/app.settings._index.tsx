import { useEffect } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { useT, useToast } from "../components/admin";
import { guarded } from "../components/live";
import { COLOR_SCHEMES, PageHead, Section } from "../components/mfs";
import { getConnection } from "../lib/whatsapp/config.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { planStatus } from "../lib/billing/plans.server";

// Settings holds four things only. Everything else lives next to the feature it changes:
// COD reminders → Orders & COD, review requests → Automations, report filters → Analytics,
// conversations → Inbox.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [conn, s, plan] = await Promise.all([getConnection(session.shop), getSettings(session.shop), planStatus(session.shop)]);
  const ss = [s.ssReturns && "returns", s.ssAddress && "address changes", s.ssReorder && "order again"].filter(Boolean);
  return {
    scheme: s.scheme,
    support: process.env.SUPPORT_EMAIL || null, // set SUPPORT_EMAIL in .env to show the Help section
    items: [
      { href: "/app/settings/whatsapp", icon: "chat", title: "WhatsApp", desc: `${conn ? "Connected" : "Not connected"} · who signed up for offers` },
      { href: "/app/settings/templates", icon: "email", title: "Message templates", desc: "What customers receive, in which language and style, and Meta approval" },
      { href: "/app/settings/self-service", icon: "person", title: "Customer self-service", desc: ss.length ? `WhatsApp menu on: ${ss.join(", ")}` : "WhatsApp menu off" },
      { href: "/app/settings/plan", icon: "bill", title: "Plan & billing", desc: `${plan.plan} plan` },
    ],
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const scheme = String((await request.formData()).get("scheme"));
  if (!COLOR_SCHEMES[scheme]) return { ok: false };
  await updateSettings(session.shop, { scheme });
  return { ok: true };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

export default function Settings() {
  const t = useT();
  const { items, support, scheme } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();
  useEffect(() => {
    if (f.state === "idle" && f.data && "message" in f.data) toast(String(f.data.message), true);
  }, [f.state, f.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const current = (f.formData?.get("scheme") as string | null) ?? scheme;
  return (
    <s-page heading={t("Settings")}>
      <PageHead icon="gear" title={"Settings"} sub=<>Your WhatsApp connection, message templates, customer self-service and plan.</> />
      <Section flush>
        {items.map((i, n) => (
          <Link key={i.href} to={i.href} className="stp" aria-label={i.title}
            style={{ gridTemplateColumns: "34px minmax(0,1fr) auto", borderTop: n ? undefined : 0 }}>
            <span className="av" aria-hidden><s-icon type={i.icon as "chat"} /></span>
            <span>
              <b style={{ display: "block", fontWeight: 600 }}>{i.title}</b>
              <span className="muted small">{i.desc}</span>
            </span>
            <span className="faint" aria-hidden>→</span>
          </Link>
        ))}
      </Section>
      <Section heading="Color scheme" sub="The accent color used across the app's pages">
        <div className="schemes" role="radiogroup" aria-label="Color scheme">
          {Object.entries(COLOR_SCHEMES).map(([key, sc]) => (
            <button key={key} type="button" role="radio" aria-checked={current === key} className={`scheme${current === key ? " on" : ""}`}
              onClick={() => f.submit({ scheme: key }, { method: "post" })}>
              <span className="sw" style={{ background: sc.c[0] }} aria-hidden>{current === key ? "✓" : ""}</span>
              <span><b>{sc.name}</b><span className="faint small">{sc.desc}</span></span>
            </button>
          ))}
        </div>
      </Section>
      <Section heading="Looking for something else?" sub="These settings live next to the feature they change">
        <s-unordered-list>
          <s-list-item>COD reminders and auto-cancel: <s-link href="/app/cod">Orders &amp; COD</s-link></s-list-item>
          <s-list-item>Review requests and cross-sell: <s-link href="/app/automations">Automations</s-link></s-list-item>
          <s-list-item>Conversations with customers: <s-link href="/app/inbox">Inbox</s-link></s-list-item>
          <s-list-item>Which orders count in reports: <s-link href="/app/analytics">Analytics</s-link></s-list-item>
        </s-unordered-list>
      </Section>
      {support && (
        <Section heading="Help" sub="Contact the app support team">
          <s-paragraph>
            Questions or problems? Email <s-link href={`mailto:${support}`}>{support}</s-link>.
          </s-paragraph>
        </Section>
      )}
    </s-page>
  );
}
