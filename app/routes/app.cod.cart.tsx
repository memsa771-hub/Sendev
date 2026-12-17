import { useEffect } from "react";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../lib/core/settings.server";
import { getShopCurrency, getShopName } from "../lib/shopify/shop.server";
import { TEMPLATES } from "../lib/whatsapp/templates";
import { CART_DELAY_OPTIONS, cartHours, formatMoney } from "../lib/core/logic";
import { getCatalog } from "../lib/core/platform.server";
import { lockedPlan } from "../lib/billing/plans.server";
import { Bubble, FormSaveBar, Phone, checked, fill, useDraft, useToast, val, useT, LockedBanner } from "../components/admin";
import { guarded } from "../components/live";
import { Kpi, Kpis, Mfs, ORDER_TABS, PageHead, Section, Toggle } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [s, storeName, month, defaults, currency] = await Promise.all([
    getSettings(shop),
    getShopName(shop, admin),
    db.checkout.findMany({ where: { shop, abandonedAt: { gte: since } }, select: { status: true, total: true, currency: true, messagesSent: true } }),
    getCatalog("catalog_cart_hours"),
    getShopCurrency(shop, admin),
  ]);
  const messaged = month.filter((c) => c.messagesSent > 0);
  const recovered = month.filter((c) => c.status === "recovered");
  return {
    s: {
      cartStep1: s.cartStep1, cartStep2: s.cartStep2, cartStep3: s.cartStep3,
      cartDiscounts: s.cartDiscounts, cartDiscount2: String(s.cartDiscount2), cartDiscount3: String(s.cartDiscount3),
    },
    // Each step's delay, and the choices for it (the current value is always offered).
    delays: cartHours(s, defaults).map((h, i) => ({ value: String(h), options: [...new Set([...CART_DELAY_OPTIONS[i], h])].sort((a, b) => a - b) })),
    locked: await lockedPlan(shop, "cart"),
    storeName,
    kpis: {
      revenue: formatMoney(String(recovered.reduce((a, c) => a + c.total, 0)), month[0]?.currency ?? currency),
      rate: messaged.length ? Math.round((recovered.length / messaged.length) * 1000) / 10 : 0,
      abandoned: month.length,
      reachable: month.filter((c) => c.status !== "skipped").length,
    },
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  const pct = (v: unknown) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 90;
  if (b.cartDiscounts && ((b.cartStep2 && !pct(b.cartDiscount2)) || (b.cartStep3 && !pct(b.cartDiscount3)))) {
    return { saved: false, error: "Discounts must be a whole number from 1 to 90." };
  }
  const hours = [Number(b.hours1), Number(b.hours2), Number(b.hours3)];
  if (hours.some((h) => !Number.isInteger(h) || h < 1 || h > 168) || !(hours[0] < hours[1] && hours[1] < hours[2])) {
    return { saved: false, error: "Each reminder must come after the one before it." };
  }
  const current = await getSettings(session.shop);
  const defaults = await getCatalog("catalog_cart_hours");
  await updateSettings(session.shop, {
      cartStep1: Boolean(b.cartStep1), cartStep2: Boolean(b.cartStep2), cartStep3: Boolean(b.cartStep3),
      cartDiscounts: Boolean(b.cartDiscounts),
      // A delay equal to the platform default stays "default", so Ops changes still reach this shop.
      cartStep1Hours: hours[0] === (defaults[0] ?? 1) && current.cartStep1Hours === null ? null : hours[0],
      cartStep2Hours: hours[1] === (defaults[1] ?? 24) && current.cartStep2Hours === null ? null : hours[1],
      cartStep3Hours: hours[2] === (defaults[2] ?? 48) && current.cartStep3Hours === null ? null : hours[2],
      ...(pct(b.cartDiscount2) ? { cartDiscount2: Number(b.cartDiscount2) } : {}),
      ...(pct(b.cartDiscount3) ? { cartDiscount3: Number(b.cartDiscount3) } : {}),
    });
  return { saved: true, error: null };
};

export const clientAction = ({ serverAction }: ClientActionFunctionArgs) => guarded(serverAction);

const badPct = (v: string) => !/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 90;

const hoursLabel = (h: number) => (h % 24 === 0 && h >= 24 ? `${h / 24} day${h === 24 ? "" : "s"} (${h} hours)` : `${h} hour${h === 1 ? "" : "s"}`);

export default function Cart() {
  const t = useT();
  const { s: loaded, delays, storeName, kpis, locked } = useLoaderData<typeof loader>();
  const initial = { ...loaded, hours1: delays[0].value, hours2: delays[1].value, hours3: delays[2].value };
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const order = Number(s.hours1) < Number(s.hours2) && Number(s.hours2) < Number(s.hours3);
  const invalid = !order || (s.cartDiscounts && ((s.cartStep2 && badPct(s.cartDiscount2)) || (s.cartStep3 && badPct(s.cartDiscount3))));

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.saved) toast("Cart recovery saved");
    else if (fetcher.data.error) toast(fetcher.data.error, true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const steps = [
    { on: s.cartStep1, key: "cartStep1" as const, hours: "hours1" as const, title: "Reminder 1", text: "“Still thinking it over? Your cart is saved.” A friendly nudge with a link back to the cart." },
    { on: s.cartStep2, key: "cartStep2" as const, hours: "hours2" as const, title: "Reminder 2", text: s.cartDiscounts ? "Reminder with a discount code only this customer can use, valid for 48 hours." : "A second reminder with the cart link." },
    { on: s.cartStep3, key: "cartStep3" as const, hours: "hours3" as const, title: "Reminder 3 · final", text: s.cartDiscounts ? "Final reminder with a bigger discount that expires in 2 hours. After this the cart counts as lost." : "Final reminder. After this the cart counts as lost." },
  ];
  const previewDiscount = s.cartDiscounts && s.cartStep2;

  return (
    <s-page heading={t("Orders & COD")}>
      <PageHead icon="bag" title={"Orders & COD"} sub=<>Remind shoppers who left without paying, up to three times, with a link back to their cart.</> tabs={ORDER_TABS} />
      <FormSaveBar id="cart-save" open={dirty} saving={fetcher.state !== "idle"} onDiscard={discard}
        onSave={() => invalid ? toast(order ? "Discounts must be a whole number from 1 to 90." : "Each reminder must come after the one before it. Check the times, also of reminders that are off.", true) : fetcher.submit(s, { method: "post", encType: "application/json" })} />

      {locked && <LockedBanner feature="Abandoned cart recovery" plan={locked} />}
      <Mfs>
        <Kpis three>
          <Kpi hero label="Revenue recovered · 30 days" value={kpis.revenue} detail="carts bought after a reminder" />
          <Kpi label="Recovery rate" value={`${kpis.rate}%`} detail="of carts we messaged" />
          <Kpi label="Carts abandoned" value={String(kpis.abandoned)} detail={`${kpis.reachable} signed up for WhatsApp offers`} />
        </Kpis>
      </Mfs>

      <Section heading="Reminder sequence" sub="Turn each reminder on or off and choose when it goes out, counted from when the cart was abandoned">
        <s-stack gap="base">
          {steps.map((st, i) => (
            <s-stack key={st.key} gap="small">
              {i > 0 && <s-divider />}
              <Toggle label={`${st.title} · ${hoursLabel(Number(s[st.hours]))} after`} checked={st.on} details={st.text}
                onChange={(e) => set({ [st.key]: checked(e) })} />
              {(st.on || !order) && (
                <s-select label="Send after" value={s[st.hours]} error={!order && i > 0 && Number(s[st.hours]) <= Number(s[steps[i - 1].hours]) ? "Must be later than the reminder before it" : undefined}
                  onChange={(e) => set({ [st.hours]: val(e) })}>
                  {delays[i].options.map((h) => <s-option key={h} value={String(h)} selected={String(h) === s[st.hours]}>{hoursLabel(h)}</s-option>)}
                </s-select>
              )}
            </s-stack>
          ))}
        </s-stack>
      </Section>

      <Section heading="Discount code" sub="Optional single-use codes for the later reminders">
        <s-stack gap="base">
          <Toggle label="Add a discount code to reminders 2 and 3" checked={s.cartDiscounts}
            details="Off by default. When on, each shopper gets their own single-use code, created under Discounts in Shopify."
            onChange={(e) => set({ cartDiscounts: checked(e) })} />
          {s.cartDiscounts && (
            <s-stack direction="inline" gap="base">
              {s.cartStep2 && (
                <s-number-field label="Reminder 2 discount" suffix="%" min={1} max={90} value={s.cartDiscount2} inputMode="numeric"
                  error={badPct(s.cartDiscount2) ? "Enter a whole number from 1 to 90" : undefined} onInput={(e) => set({ cartDiscount2: val(e) })} />
              )}
              {s.cartStep3 && (
                <s-number-field label="Reminder 3 discount" suffix="%" min={1} max={90} value={s.cartDiscount3} inputMode="numeric"
                  error={badPct(s.cartDiscount3) ? "Enter a whole number from 1 to 90" : undefined} onInput={(e) => set({ cartDiscount3: val(e) })} />
              )}
            </s-stack>
          )}
        </s-stack>
      </Section>

      <Section heading={previewDiscount ? "Preview · reminder 2" : "Preview · reminder"} sub="What the shopper sees on WhatsApp" slot="aside">
        <Phone name={storeName}>
          <Bubble>{previewDiscount
            ? fill(TEMPLATES.cart_reminder_discount.body, ["Umar", storeName, "PKR 4,280.00", "2 x Blue Shirt", "WA7K2M9Q", s.cartDiscount2, "48", "https://…/checkouts/…"])
            : fill(TEMPLATES.cart_reminder.body, ["Umar", storeName, "PKR 4,280.00", "2 x Blue Shirt", "https://…/checkouts/…"])}</Bubble>
        </Phone>
      </Section>

      <Section heading="How it works" sub="Who gets reminders and when they stop" slot="aside">
        <s-unordered-list>
          <s-list-item>Only shoppers who signed up for WhatsApp offers get reminders.</s-list-item>
          <s-list-item>Shoppers who buy, or reply STOP, get no more reminders.</s-list-item>
          {s.cartDiscounts && <s-list-item>Codes are single-use, for one customer, and appear under Discounts in Shopify.</s-list-item>}
          <s-list-item>Shopify&apos;s own abandoned-checkout email keeps working.</s-list-item>
        </s-unordered-list>
      </Section>
    </s-page>
  );
}
