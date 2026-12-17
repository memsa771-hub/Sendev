import { useEffect, useState } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { approvedTemplates } from "../lib/whatsapp/library.server";
import { customLabels, fillParams } from "../lib/whatsapp/library";
import { getConnection } from "../lib/whatsapp/config.server";
import { getShopName, getShopTimezone } from "../lib/shopify/shop.server";
import { lockedPlan } from "../lib/billing/plans.server";
import { formatWhen, parseTime12, todayIn, zonedTimeToUtc } from "../lib/core/time";
import { Bubble, Phone, PhoneNote, openAdmin, useToast, val, useT, LockedBanner } from "../components/admin";
import { guarded } from "../components/live";
import { Icon, PageHead, RadioGroup, Section } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const locked = await lockedPlan(session.shop, "campaigns");
  const [segRes, templates, conn, storeName, timeZone] = await Promise.all([
    admin.graphql(`#graphql
      query Segments { segments(first: 100) { nodes { id name } } }`),
    approvedTemplates(session.shop, "campaign"),
    getConnection(session.shop),
    getShopName(session.shop, admin),
    getShopTimezone(session.shop, admin),
  ]);
  const segJson = (await segRes.json()) as { data?: { segments?: { nodes: { id: string; name: string }[] } } };
  return { locked, segments: segJson.data?.segments?.nodes ?? [], templates, connected: Boolean(conn), storeName, storeLink: `https://${session.shop}`, timeZone, today: todayIn(timeZone) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin, redirect } = await authenticate.admin(request);
  const shop = session.shop;
  const lock = await lockedPlan(shop, "campaigns");
  if (lock) return { errors: { name: `Broadcast campaigns are on the ${lock} plan` } as Record<string, string> };
  const b = (await request.json()) as Record<string, string> & { custom?: string[] };
  const name = String(b.name ?? "").trim().slice(0, 80);
  const errors: Record<string, string> = {};
  if (!name) errors.name = "Give the campaign a name";
  // "Later" times are entered in the store's time zone, in 12-hour format.
  let sendAt = new Date();
  if (b.when === "later") {
    const time = parseTime12(String(b.time ?? ""));
    if (!time) errors.time = "Enter a time like 2:30 PM";
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.date ?? ""))) errors.date = "Pick a date";
    else {
      sendAt = zonedTimeToUtc(b.date, time.hour, time.minute, await getShopTimezone(shop, admin));
      if (sendAt.getTime() < Date.now() - 60_000) errors.time = "Pick a time in the future";
    }
  }

  // Re-check on the server: the template must still be approved and the segment must exist.
  const tpl = (await approvedTemplates(shop, "campaign")).find((t) => t.id === b.template);
  if (!tpl) errors.template = "Pick a template from the list";
  const labels = tpl ? customLabels(tpl.vars) : [];
  const custom = labels.map((_, i) => String(b.custom?.[i] ?? "").trim().slice(0, 200));
  labels.forEach((l, i) => { if (!custom[i]) errors[`custom${i}`] = `Enter the ${l.toLowerCase()}`; });
  const segRes = await admin.graphql(`#graphql
    query Segment($id: ID!) { segment(id: $id) { id name } }`, { variables: { id: b.segmentId || "gid://shopify/Segment/0" } });
  const seg = ((await segRes.json()) as { data?: { segment?: { id: string; name: string } | null } }).data?.segment;
  if (!seg) errors.segmentId = "Pick a customer segment";
  if (Object.keys(errors).length || !tpl || !seg) return { errors };

  const c = await db.campaign.create({
    data: { shop, name, segmentId: seg.id, segmentName: seg.name, libraryTemplateId: tpl.id, templateName: tpl.name, language: tpl.language, customValues: JSON.stringify(custom), sendAt },
  });
  throw redirect(`/app/campaigns/${c.id}?created=1`);
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

export default function NewCampaign() {
  const t = useT();
  const { segments, templates, connected, storeName, storeLink, locked, timeZone, today } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", segmentId: "", template: "", custom: [] as string[], when: "now", date: today, time: "10:00 AM" });
  const errors = fetcher.data?.errors ?? {};
  const tpl = templates.find((t) => t.id === form.template);
  const labels = tpl ? customLabels(tpl.vars) : [];
  const previewText = tpl
    ? tpl.body.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n) => fillParams(tpl.vars, { firstName: "Ayesha", storeName, storeLink }, labels.map((l, i) => form.custom[i] || `[${l}]`))[Number(n) - 1] ?? "")
    : "";
  const busy = fetcher.state !== "idle";
  const parsed = parseTime12(form.time);
  const when = parsed && form.date ? formatWhen(zonedTimeToUtc(form.date, parsed.hour, parsed.minute, timeZone), timeZone) : null;

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if ("message" in fetcher.data) toast(String(fetcher.data.message), true);
    else if (Object.keys(fetcher.data.errors ?? {}).length) toast("Fix the highlighted fields", true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () =>
    fetcher.submit(
      { name: form.name, segmentId: form.segmentId, template: form.template, custom: labels.map((_, i) => form.custom[i] ?? ""), when: form.when, date: form.date, time: form.time },
      { method: "post", encType: "application/json" },
    );

  const segment = segments.find((s) => s.id === form.segmentId)?.name;
  // Something is missing: submit anyway, so every field shows what it needs. Otherwise ask before messaging customers.
  const complete = Boolean(form.name.trim() && segment && tpl && labels.every((_, i) => form.custom[i]?.trim()) && (form.when === "now" || when));
  const start = () => (complete ? (document.getElementById("send-modal") as unknown as { showOverlay: () => void }).showOverlay() : submit());

  return (
    <s-page heading={t("Create campaign")}>
      <PageHead icon="megaphone" title={"Create campaign"} sub=<>Choose who gets it, what it says and when it goes out.</> back="/app/campaigns"
        actions={
          <button type="button" className="ph-cta" disabled={busy || !!locked || !templates.length || !segments.length} onClick={start}>
            <Icon name={form.when === "later" ? "gauge" : "megaphone"} size={16} />
            {busy ? "Working…" : form.when === "later" ? "Schedule campaign" : "Send campaign"}
          </button>
        } />
      <s-link slot="breadcrumb-actions" href="/app/campaigns">Campaigns</s-link>

      {locked && <LockedBanner feature="Broadcast campaigns" plan={locked} />}
      {!connected && <s-banner tone="warning">Connect WhatsApp first: Settings → WhatsApp.</s-banner>}
      {!segments.length && (
        <s-banner tone="info" heading="Create a customer segment first">
          Campaigns go to a Shopify customer segment, for example “Purchased in the last 90 days”.
          <s-button slot="secondary-actions" onClick={openAdmin("/customers/segments")}>Open segments</s-button>
        </s-banner>
      )}

      <Section heading="Details" sub="Who gets it and which template">
        <s-stack gap="base">
          <s-text-field label="Campaign name" placeholder="Weekend sale" value={form.name} error={errors.name}
            details="Only you see this name." onInput={(e) => setForm({ ...form, name: val(e) })} />
          <s-select label="Send to" value={form.segmentId} error={errors.segmentId} disabled={!segments.length}
            details="Only customers who signed up for WhatsApp offers receive it."
            onChange={(e) => setForm({ ...form, segmentId: val(e) })}>
            <s-option value="">Choose a segment</s-option>
            {segments.map((s) => <s-option key={s.id} value={s.id}>{s.name}</s-option>)}
          </s-select>
          <s-select label="Message template" value={form.template} error={errors.template} disabled={!templates.length}
            details="Ready-made messages approved by WhatsApp. The customer's name and your store name are filled in for you."
            onChange={(e) => setForm({ ...form, template: val(e), custom: [] })}>
            {templates.length
              ? [<s-option key="" value="">Choose a template</s-option>, ...templates.map((t) => <s-option key={t.id} value={t.id}>{t.title}</s-option>)]
              : <s-option value="">No templates available yet</s-option>}
          </s-select>
          {labels.map((l, i) => (
            <s-text-field key={`${form.template}-${i}`} label={l} value={form.custom[i] ?? ""} error={errors[`custom${i}`]}
              details="Shown in the message where the preview has this text."
              onInput={(e) => { const custom = [...form.custom]; custom[i] = val(e); setForm({ ...form, custom }); }} />
          ))}
        </s-stack>
      </Section>

      <Section heading="Schedule" sub="Send now or pick a time in store time">
        <s-stack gap="base">
          <RadioGroup label="When" value={form.when} onChange={(v) => setForm({ ...form, when: v })}
            options={[{ value: "now", label: "Send now" }, { value: "later", label: "Schedule for later" }]} />
          {form.when === "later" && (
            <>
              <s-stack direction="inline" gap="base">
                <s-date-field label="Date" value={form.date} allow={`${today}--`} error={errors.date} onChange={(e) => setForm({ ...form, date: val(e) })} />
                <s-text-field label="Time" placeholder="10:00 AM" value={form.time} error={errors.time ?? (form.time && !parsed ? "Enter a time like 2:30 PM" : undefined)}
                  onInput={(e) => setForm({ ...form, time: val(e) })} />
              </s-stack>
              <s-text color="subdued">{when ? `Sends ${when}, store time (${timeZone})` : `Times are in store time (${timeZone})`}</s-text>
            </>
          )}
        </s-stack>
      </Section>

      <Section heading="Preview" sub="What the customer sees on WhatsApp" slot="aside">
        <Phone name={storeName}>
          {tpl ? <Bubble buttons={tpl.buttons} footer={tpl.footer ?? undefined}>{previewText}</Bubble> : <PhoneNote>Pick a template to preview it.</PhoneNote>}
        </Phone>
      </Section>
      <s-modal id="send-modal" heading={form.when === "later" ? "Schedule this campaign?" : "Send this campaign now?"}>
        <s-paragraph>{`“${tpl?.title ?? ""}” goes to every customer in “${segment ?? ""}” who signed up for WhatsApp offers${form.when === "later" ? `, ${when}` : ", starting now"}. Meta charges your WhatsApp account for each delivered message.`}</s-paragraph>
        <s-button slot="primary-action" variant="primary" commandFor="send-modal" command="--hide" onClick={submit}>{form.when === "later" ? "Schedule campaign" : "Send campaign"}</s-button>
        <s-button slot="secondary-actions" commandFor="send-modal" command="--hide">Go back</s-button>
      </s-modal>
      <Section heading="Billing" sub="Charged by Meta, not by this app" slot="aside">
        <s-paragraph>Meta bills Marketing messages per delivered message, on your WhatsApp Business account. Prices depend on the customer&apos;s country.</s-paragraph>
      </Section>
    </s-page>
  );
}
