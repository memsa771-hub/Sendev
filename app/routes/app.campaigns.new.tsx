import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { marketingTemplates } from "../whatsapp/campaigns.server";
import { getShopName, getShopTimezone } from "../whatsapp/shop.server";
import { hasFeature } from "../whatsapp/plans.server";
import { formatWhen, parseTime12, todayIn, zonedTimeToUtc } from "../whatsapp/time";
import { Bubble, Phone, PhoneNote, openAdmin, useToast, val, useT, LockedBanner } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const locked = !(await hasFeature(session.shop, "campaigns"));
  const [segRes, templates, storeName, timeZone] = await Promise.all([
    admin.graphql(`#graphql
      query Segments { segments(first: 100) { nodes { id name } } }`),
    marketingTemplates(session.shop),
    getShopName(session.shop, admin),
    getShopTimezone(session.shop, admin),
  ]);
  const segJson = (await segRes.json()) as { data?: { segments?: { nodes: { id: string; name: string }[] } } };
  return { locked, segments: segJson.data?.segments?.nodes ?? [], templates: templates.list, templateError: templates.error, storeName, timeZone, today: todayIn(timeZone) };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin, redirect } = await authenticate.admin(request);
  const shop = session.shop;
  if (!(await hasFeature(shop, "campaigns"))) return { errors: { name: "Broadcast campaigns are on the Standard plan" } as Record<string, string> };
  const b = (await request.json()) as Record<string, string>;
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
  const tpl = (await marketingTemplates(shop)).list.find((t) => t.key === b.template);
  if (!tpl) errors.template = "Pick an approved Marketing template";
  const segRes = await admin.graphql(`#graphql
    query Segment($id: ID!) { segment(id: $id) { id name } }`, { variables: { id: b.segmentId || "gid://shopify/Segment/0" } });
  const seg = ((await segRes.json()) as { data?: { segment?: { id: string; name: string } | null } }).data?.segment;
  if (!seg) errors.segmentId = "Pick a customer segment";
  if (Object.keys(errors).length || !tpl || !seg) return { errors };

  const c = await db.campaign.create({
    data: { shop, name, segmentId: seg.id, segmentName: seg.name, templateName: tpl.name, language: tpl.language, hasName: tpl.hasName, sendAt },
  });
  throw redirect(`/app/campaigns/${c.id}?created=1`);
};

export default function NewCampaign() {
  const t = useT();
  const { segments, templates, templateError, storeName, locked, timeZone, today } = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const [form, setForm] = useState({ name: "", segmentId: segments[0]?.id ?? "", template: templates[0]?.key ?? "", when: "now", date: today, time: "10:00 AM" });
  const errors = fetcher.data?.errors ?? {};
  const tpl = templates.find((t) => t.key === form.template);
  const busy = fetcher.state !== "idle";
  const parsed = parseTime12(form.time);
  const when = parsed && form.date ? formatWhen(zonedTimeToUtc(form.date, parsed.hour, parsed.minute, timeZone), timeZone) : null;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.errors && Object.keys(fetcher.data.errors).length) toast("Fix the highlighted fields", true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = () =>
    fetcher.submit(
      { name: form.name, segmentId: form.segmentId, template: form.template, when: form.when, date: form.date, time: form.time },
      { method: "post", encType: "application/json" },
    );

  return (
    <s-page heading={t("Create campaign")}>
      <s-paragraph color="subdued">{"Choose who gets it, what it says and when it goes out."}</s-paragraph>
      <s-link slot="breadcrumb-actions" href="/app/campaigns">Campaigns</s-link>
      <s-button slot="primary-action" variant="primary" loading={busy} disabled={locked || !templates.length || !segments.length} onClick={submit}>
        {form.when === "later" ? "Schedule campaign" : "Send campaign"}
      </s-button>

      {locked && <LockedBanner feature="Broadcast campaigns" plan="Standard" />}
      {templateError && <s-banner tone="warning">{templateError}</s-banner>}
      {!segments.length && (
        <s-banner tone="info" heading="Create a customer segment first">
          Campaigns go to a Shopify customer segment, for example “Purchased in the last 90 days”.
          <s-button slot="secondary-actions" onClick={openAdmin("/customers/segments")}>Open segments</s-button>
        </s-banner>
      )}

      <s-section heading="Details">
        <s-stack gap="base">
          <s-text-field label="Campaign name" placeholder="Weekend sale" value={form.name} error={errors.name}
            details="Only you see this name." onInput={(e) => setForm({ ...form, name: val(e) })} />
          <s-select label="Send to" value={form.segmentId} error={errors.segmentId} disabled={!segments.length}
            details="Only customers whose WhatsApp marketing consent is “Subscribed” receive it."
            onChange={(e) => setForm({ ...form, segmentId: val(e) })}>
            {segments.map((s) => <s-option key={s.id} value={s.id}>{s.name}</s-option>)}
          </s-select>
          <s-select label="Message template" value={form.template} error={errors.template} disabled={!templates.length}
            details="Approved Marketing templates from WhatsApp Manager. They can use {{1}} for the first name."
            onChange={(e) => setForm({ ...form, template: val(e) })}>
            {templates.length
              ? templates.map((t) => <s-option key={t.key} value={t.key}>{`${t.name} (${t.language})`}</s-option>)
              : <s-option value="">No approved Marketing templates yet</s-option>}
          </s-select>
        </s-stack>
      </s-section>

      <s-section heading="Schedule">
        <s-stack gap="base">
          <s-choice-list label="When" values={[form.when]} onChange={(e) => setForm({ ...form, when: (e.currentTarget as unknown as { values: string[] }).values[0] })}>
            <s-choice value="now">Send now</s-choice>
            <s-choice value="later">Schedule for later</s-choice>
          </s-choice-list>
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
      </s-section>

      <s-section heading="Preview" slot="aside">
        <Phone name={storeName}>
          {tpl ? <Bubble>{tpl.body.replace(/\{\{\s*1\s*\}\}/, "Ayesha")}</Bubble> : <PhoneNote>Pick a template to preview it.</PhoneNote>}
        </Phone>
      </s-section>
      <s-section heading="Billing" slot="aside">
        <s-paragraph>Meta bills Marketing messages per delivered message, on your WhatsApp Business account. Prices depend on the customer&apos;s country.</s-paragraph>
      </s-section>
    </s-page>
  );
}
