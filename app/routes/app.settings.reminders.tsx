import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { flushQueue } from "../whatsapp/queue.server";
import { getCatalog } from "../whatsapp/platform.server";
import { FormSaveBar, useDraft, useToast, val, useT } from "../components/admin";
import { WhatsAppTabs } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const s = await getSettings(session.shop);
  const queued = await db.message.groupBy({ by: ["priority"], where: { shop: session.shop, status: "queued" }, _count: true });
  return {
    s: { retries: String(s.retries), retryWaitHours: String(s.retryWaitHours), messageStyle: s.messageStyle, deliveryPriority: s.deliveryPriority },
    // A shop keeps its current value even if the platform later removes that option.
    retryOptions: [...new Set([...(await getCatalog("catalog_retries")), s.retries])].sort((a, b) => a - b),
    waitOptions: [...new Set([...(await getCatalog("catalog_wait")), s.retryWaitHours])].sort((a, b) => a - b),
    cancelAfterHours: s.cancelAfterHours,
    queued: Object.fromEntries(queued.map((q) => [q.priority, q._count])) as Record<number, number>,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  if (b.intent === "flush") {
    const { flushed, left } = await flushQueue(session.shop);
    return {
      message: flushed
        ? left ? `Queue sent. ${left} still waiting for their order's confirmation or a retry.` : "Queue sent"
        : "Nothing to send. The queue is empty.",
    };
  }
  const cur = await getSettings(session.shop);
  const data: Record<string, number | string> = {};
  if ([...(await getCatalog("catalog_retries")), cur.retries].includes(Number(b.retries))) data.retries = Number(b.retries);
  if ([...(await getCatalog("catalog_wait")), cur.retryWaitHours].includes(Number(b.retryWaitHours))) data.retryWaitHours = Number(b.retryWaitHours);
  if (["friendly", "professional", "concise"].includes(String(b.messageStyle))) data.messageStyle = String(b.messageStyle);
  if (["high", "normal", "cost"].includes(String(b.deliveryPriority))) data.deliveryPriority = String(b.deliveryPriority);
  await updateSettings(session.shop, data);
  return { message: "Settings saved" };
};

const TIERS: [number, string, string][] = [
  [0, "Order confirmation & COD", "Always first, so customers hear from you right after checkout."],
  [1, "Shipping & delivery updates", "Never sent before that order's own confirmation."],
  [2, "Abandoned cart reminders", ""],
  [3, "Campaigns", ""],
];

export default function Reminders() {
  const t = useT();
  const { s: initial, cancelAfterHours, queued, retryOptions, waitOptions } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const total = Object.values(queued).reduce((a, b) => a + b, 0);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data) toast(fetcher.data.message);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("WhatsApp")}>
      <s-link slot="breadcrumb-actions" href="/app/settings">Settings</s-link>
      <WhatsAppTabs />
      <FormSaveBar id="reminders-save" open={dirty} saving={fetcher.state !== "idle"} onDiscard={discard}
        onSave={() => fetcher.submit(s, { method: "post", encType: "application/json" })} />

      <s-section heading="COD reminders">
        <s-stack gap="base">
          <s-paragraph>If a COD customer doesn&apos;t answer the Yes / No message, they get the same message again.</s-paragraph>
          <s-select label="Number of reminders" value={s.retries} onChange={(e) => set({ retries: val(e) })}>
            {retryOptions.map((n) => <s-option key={n} value={String(n)}>{n === 0 ? "No reminders" : `${n} reminder${n > 1 ? "s" : ""}`}</s-option>)}
          </s-select>
          <s-select label="Time between reminders" value={s.retryWaitHours} disabled={s.retries === "0"} onChange={(e) => set({ retryWaitHours: val(e) })}>
            {waitOptions.map((n) => <s-option key={n} value={String(n)}>{`${n} hours`}</s-option>)}
          </s-select>
          <s-text color="subdued">
            {cancelAfterHours
              ? `Orders without a reply are cancelled after ${cancelAfterHours} hours (change this in Orders & COD). Reminders only go out before that.`
              : "Auto-cancel is off, so unanswered orders just wait. You can turn it on in Orders & COD."}
          </s-text>
        </s-stack>
      </s-section>

      <s-section heading="Message style and delivery">
        <s-stack gap="base">
          <s-select label="Message style" value={s.messageStyle} details="Changes the wording of confirmation and COD messages. Each style needs Meta's approval on the Templates page." onChange={(e) => set({ messageStyle: val(e) })}>
            <s-option value="friendly">Friendly</s-option>
            <s-option value="professional">Professional</s-option>
            <s-option value="concise">Concise</s-option>
          </s-select>
          <s-select label="Delivery mode" value={s.deliveryPriority} onChange={(e) => set({ deliveryPriority: val(e) })}
            details="High sends verification codes, delay alerts and VIP orders first. Cost-saving holds cart reminders for a few hours to catch a free WhatsApp window.">
            <s-option value="high">High</s-option>
            <s-option value="normal">Normal</s-option>
            <s-option value="cost">Cost-saving</s-option>
          </s-select>
          <s-text color="subdued">Order confirmations always send before that order&apos;s shipping updates.</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Delivery priority" padding="none">
        <s-box padding="base">
          <s-text color="subdued">When many messages are waiting, they go out in this order, oldest first within each tier.</s-text>
        </s-box>
        <s-table>
          <s-table-header-row>
            <s-table-header listSlot="kicker">Tier</s-table-header>
            <s-table-header listSlot="primary">Messages</s-table-header>
            <s-table-header listSlot="labeled" format="numeric">Waiting now</s-table-header>
          </s-table-header-row>
          <s-table-body>
            {TIERS.map(([p, label, desc]) => (
              <s-table-row key={p}>
                <s-table-cell><s-badge tone={p === 0 ? "info" : "neutral"}>{`P${p}`}</s-badge></s-table-cell>
                <s-table-cell>
                  <s-stack gap="small-300"><s-text>{label}</s-text>{desc && <s-text color="subdued">{desc}</s-text>}</s-stack>
                </s-table-cell>
                <s-table-cell>{queued[p] ?? 0}</s-table-cell>
              </s-table-row>
            ))}
          </s-table-body>
        </s-table>
        <s-box padding="base">
          <s-stack direction="inline" justifyContent="space-between" alignItems="center" gap="base">
            <s-text color="subdued">Messages usually send within seconds. Use this if something looks stuck.</s-text>
            <s-button disabled={!total} commandFor="flush-modal" command="--show">{total ? `Clear queue now (${total})` : "Queue is empty"}</s-button>
          </s-stack>
        </s-box>
      </s-section>

      <s-modal id="flush-modal" heading="Send everything that is waiting?">
        <s-paragraph>All waiting messages are sent now, in priority order. Shipping updates still wait for their own order&apos;s confirmation.</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="flush-modal" command="--hide"
          onClick={() => fetcher.submit({ intent: "flush" }, { method: "post", encType: "application/json" })}>Send now</s-button>
        <s-button slot="secondary-actions" commandFor="flush-modal" command="--hide">Cancel</s-button>
      </s-modal>
    </s-page>
  );
}
