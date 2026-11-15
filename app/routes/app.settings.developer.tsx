import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import db from "../db.server";
import { rotateKey } from "../whatsapp/apikeys.server";
import { authenticate } from "../shopify.server";
import { useToast, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const key = await db.shopApiKey.findUnique({ where: { shop: session.shop } });
  return {
    apiKey: key ? { last4: key.last4, graceUntil: key.oldValidUntil && key.oldValidUntil.getTime() > Date.now() ? key.oldValidUntil.toISOString() : null } : null,
    metaAppId: process.env.META_APP_ID || "Not set",
    webhookUrl: `${process.env.SHOPIFY_APP_URL || "https://<your-app-url>"}/webhooks/whatsapp`,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { key: await rotateKey(session.shop) };
};

const WEBHOOKS: [string, string][] = [
  ["orders/create", "Sends the order confirmation"],
  ["fulfillments/create", "Sends the shipping update"],
  ["fulfillments/update", "Adds tracking added after fulfilling"],
  ["orders/updated", "Runs order-tagged automation rules"],
  ["app_purchases_one_time/update", "Starts a plan when it is paid"],
  ["fulfillment_events/create", "Sends out-for-delivery and delivered messages"],
  ["orders/cancelled", "Stops messages for cancelled orders"],
  ["app/uninstalled", "Stops all sending immediately"],
  ["customers/data_request", "Privacy (GDPR)"],
  ["customers/redact", "Privacy (GDPR)"],
  ["shop/redact", "Privacy (GDPR)"],
];

export default function Developer() {
  const t = useT();
  const { metaAppId, webhookUrl, apiKey } = useLoaderData<typeof loader>();
  const f = useFetcher<typeof action>();
  const toast = useToast();

  return (
    <s-page heading={t("Webhooks & API")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>

      <s-section heading="WhatsApp Cloud API">
        <s-stack gap="base">
          <s-text-field label="Meta App ID" value={metaAppId} readOnly />
          <s-stack direction="inline" gap="small" alignItems="end">
            <s-box inlineSize="100%">
              <s-text-field label="Webhook callback URL" value={webhookUrl} readOnly
                details="Paste into Meta → WhatsApp → Configuration, and subscribe to “messages” and “message_template_status_update”." />
            </s-box>
            <s-button icon="clipboard" accessibilityLabel="Copy callback URL"
              onClick={() => navigator.clipboard.writeText(webhookUrl).then(() => toast("Copied"))}>Copy</s-button>
          </s-stack>
          <s-text color="subdued">The verify token is kept on the server and isn&apos;t shown here.</s-text>
        </s-stack>
      </s-section>

      <s-section heading="API key">
        <s-stack gap="base">
          <s-text color="subdued">{apiKey ? `Current key ends in ${apiKey.last4}.${apiKey.graceUntil ? ` The previous key works until ${new Date(apiKey.graceUntil).toLocaleString()}.` : ""}` : "No key yet."}</s-text>
          {f.data?.key && <s-banner tone="warning" heading="Copy this key now. It will not be shown again."><s-text>{f.data.key}</s-text></s-banner>}
          <s-stack direction="inline"><s-button loading={f.state !== "idle"} onClick={() => f.submit({}, { method: "post" })}>{apiKey ? "Regenerate key" : "Create key"}</s-button></s-stack>
        </s-stack>
      </s-section>

      <s-section heading="Shopify webhooks" padding="none">
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="primary">Topic</s-table-header>
            <s-table-header listSlot="secondary">Purpose</s-table-header>
            <s-table-header listSlot="inline">Status</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {WEBHOOKS.map(([t, p]) => (
              <s-table-row key={t}>
                <s-table-cell>{t}</s-table-cell>
                <s-table-cell>{p}</s-table-cell>
                <s-table-cell><s-badge tone="success">Active</s-badge></s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
      </s-section>
    </s-page>
  );
}
