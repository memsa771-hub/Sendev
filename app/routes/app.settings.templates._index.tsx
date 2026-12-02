// Settings → Message templates. Read-only for merchants: the app's own messages are approved by our team,
// and extra templates for campaigns and automations come from the admin template library.
import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getConnection, GRAPH_VERSION } from "../lib/whatsapp/config.server";
import { approvedTemplateNames } from "../lib/whatsapp/metaTemplates";
import { TEMPLATE_PURPOSE, type TemplateKey } from "../lib/whatsapp/templates";
import { resolveTemplate } from "../lib/whatsapp/appTemplates.server";
import { approvedTemplates } from "../lib/whatsapp/library.server";
import { VAR_SOURCES } from "../lib/whatsapp/library";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { Badge, Empty, Kpi, Kpis, Mfs, PageHead, Section } from "../components/mfs";
import { useToast, val, useT } from "../components/admin";

// The messages the app sends by itself (style variants are picked by "Message style").
const APP_MESSAGES: TemplateKey[] = ["order_confirmation", "cod_order_verification", "cod_otp", "order_shipped", "cart_reminder", "cart_reminder_discount", "review_request", "follow_up"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const [conn, settings, library] = await Promise.all([getConnection(shop), getSettings(shop), approvedTemplates(shop, "automation")]);
  const approved = conn ? await approvedTemplateNames({ ...conn, version: GRAPH_VERSION }).catch(() => null) : null;
  const app = await Promise.all(
    APP_MESSAGES.map(async (key) => {
      const t = await resolveTemplate(shop, key);
      return { key, purpose: TEMPLATE_PURPOSE[key], ready: approved ? approved.has(t.name) : null };
    }),
  );
  return {
    connected: !!conn,
    metaError: Boolean(conn && !approved),
    messageStyle: settings.messageStyle,
    app,
    library: library.map((t) => ({
      id: t.id, title: t.title, offer: t.category === "MARKETING", body: t.body,
      fills: t.vars.map((v) => (v.source === "custom" ? `${v.label} (you type it)` : VAR_SOURCES[v.source].label)),
      automationOnly: t.vars.some((v) => VAR_SOURCES[v.source].needsOrder),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const messageStyle = String(form.get("messageStyle"));
  if (!["friendly", "professional", "concise"].includes(messageStyle)) return { message: "Unknown style", error: true };
  await updateSettings(session.shop, { messageStyle });
  return { message: "Message style saved", error: false };
};

export default function Templates() {
  const t = useT();
  const { connected, metaError, messageStyle, app, library } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const ready = app.filter((a) => a.ready).length;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message, fetcher.data.error);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Message templates")}>
      <PageHead icon="file" title={"Message templates"} sub=<>The messages customers receive. WhatsApp approves each one; our team takes care of that for you.</> back="/app/settings"
        actions={<Link className="ph-btn" to="/app/settings/templates/preview">Preview all messages</Link>} />
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>

      {!connected && (
        <s-banner tone="warning" heading="Connect WhatsApp to send messages">
          <s-button slot="secondary-actions" href="/app/settings/whatsapp">Connect WhatsApp</s-button>
        </s-banner>
      )}
      {metaError && <s-banner tone="warning">Couldn&apos;t check WhatsApp right now. Try again in a minute.</s-banner>}

      <Mfs>
        <Kpis>
          <Kpi hero label="App messages ready" value={`${ready} / ${app.length}`} meter={app.length ? (ready / app.length) * 100 : 0} detail="approved by WhatsApp" />
          <Kpi label="Templates you can use" value={String(library.length)} detail="in Campaigns and Automations" />
        </Kpis>
      </Mfs>

      <Section flush heading="App messages" sub="Sent automatically by the app">
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Message</th><th>Status</th></tr></thead>
            <tbody>
              {app.map((a) => (
                <tr key={a.key}>
                  <td>{a.purpose}</td>
                  <td>{a.ready === null ? <Badge>—</Badge> : a.ready ? <Badge tone="yes">Ready</Badge> : <Badge tone="hold">Waiting for WhatsApp approval</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section flush heading="Templates for campaigns and automations" sub="Ready-made messages approved by WhatsApp. Pick them when you create a campaign or a rule">
        {library.length ? (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Template</th><th>Message</th><th>Filled in for you</th></tr></thead>
              <tbody>
                {library.map((l) => (
                  <tr key={l.id}>
                    <td><div style={{ fontWeight: 500 }}>{l.title}</div>
                      <s-stack direction="inline" gap="small-300">
                        <Badge tone={l.offer ? "info" : undefined}>{l.offer ? "Offer" : "Update"}</Badge>
                        {l.automationOnly && <Badge>Automations only</Badge>}
                      </s-stack></td>
                    <td className="muted" dir="auto" style={{ whiteSpace: "pre-line", maxWidth: 420 }}>{l.body}</td>
                    <td className="muted">{l.fills.length ? l.fills.map((f, i) => `{{${i + 1}}} ${f}`).join(" · ") : "Nothing"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="No templates yet">New templates are added by our team and show up here once WhatsApp approves them.</Empty>
        )}
      </Section>

      <Section heading="Message style" sub="Wording of order confirmation and COD messages">
        <s-select label="Message style" value={messageStyle}
          details="Each style is approved by WhatsApp separately. After changing it, check that the messages above show Ready."
          onChange={(e) => fetcher.submit({ messageStyle: val(e) }, { method: "post" })}>
          <s-option value="friendly">Friendly</s-option>
          <s-option value="professional">Professional</s-option>
          <s-option value="concise">Concise</s-option>
        </s-select>
      </Section>
    </s-page>
  );
}
