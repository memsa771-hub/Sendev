import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getSettings, updateSettings } from "../whatsapp/settings.server";
import { getShopName } from "../whatsapp/shop.server";
import { TEMPLATES } from "../whatsapp/templates";
import { formatMoney } from "../whatsapp/logic";
import { hasFeature } from "../whatsapp/plans.server";
import { displayMoney } from "../whatsapp/display.server";
import { Bubble, FormSaveBar, Phone, checked, fill, useDraft, useToast, val, useT, LockedBanner } from "../components/admin";
import { Badge, Card, Empty, Kpi, Kpis, Mfs, Track, type BadgeTone } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = session.shop;
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [s, storeName, month, recent] = await Promise.all([
    getSettings(shop),
    getShopName(shop, admin),
    db.checkout.findMany({ where: { shop, abandonedAt: { gte: since } }, select: { status: true, total: true, currency: true, messagesSent: true } }),
    db.checkout.findMany({ where: { shop, status: { not: "skipped" } }, orderBy: { abandonedAt: "desc" }, take: 10 }),
  ]);
  const messaged = month.filter((c) => c.messagesSent > 0);
  const recovered = month.filter((c) => c.status === "recovered");
  return {
    s: {
      cartStep1: s.cartStep1, cartStep2: s.cartStep2, cartStep3: s.cartStep3,
      cartDiscount2: String(s.cartDiscount2), cartDiscount3: String(s.cartDiscount3),
    },
    step3Hours: s.cartStep3Hours,
    locked: !(await hasFeature(shop, "cart")),
    storeName,
    kpis: {
      revenue: await displayMoney(recovered.reduce((a, c) => a + c.total, 0), month[0]?.currency ?? "", s.displayCurrency, formatMoney(String(recovered.reduce((a, c) => a + c.total, 0)), month[0]?.currency ?? "")),
      rate: messaged.length ? Math.round((recovered.length / messaged.length) * 1000) / 10 : 0,
      abandoned: month.length,
      reachable: month.filter((c) => c.status !== "skipped").length,
    },
    carts: recent.map((c) => ({
      id: c.id, name: c.customerName || "Customer", value: formatMoney(String(c.total), c.currency),
      at: c.abandonedAt.toISOString(), status: c.status, steps: c.stepsDone, sent: c.messagesSent, code: c.lastCode,
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const b = (await request.json()) as Record<string, unknown>;
  const pct = (v: unknown) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= 90;
  if ((b.cartStep2 && !pct(b.cartDiscount2)) || (b.cartStep3 && !pct(b.cartDiscount3))) {
    return { saved: false, error: "Discounts must be a whole number from 1 to 90." };
  }
  await getSettings(session.shop);
  await updateSettings(session.shop, {
      cartStep1: Boolean(b.cartStep1), cartStep2: Boolean(b.cartStep2), cartStep3: Boolean(b.cartStep3),
      ...(pct(b.cartDiscount2) ? { cartDiscount2: Number(b.cartDiscount2) } : {}),
      ...(pct(b.cartDiscount3) ? { cartDiscount3: Number(b.cartDiscount3) } : {}),
    });
  return { saved: true, error: null };
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} hours ago`;
  return `${Math.round(m / 1440)} days ago`;
};

function cartStatus(c: { status: string; steps: number; sent: number; code: string | null }): [BadgeTone, string] {
  if (c.status === "recovered") return ["yes", c.code ? `Recovered · ${c.code}` : "Recovered"];
  if (c.status === "completed") return ["yes", "Bought without a reminder"];
  if (c.status === "lost") return ["no", "Lost"];
  if (!c.sent) return ["", "Waiting for reminder 1"];
  return ["info", `Reminder ${c.steps} sent${c.code ? ` · ${c.code}` : ""}`];
}

const badPct = (v: string) => !/^\d+$/.test(v) || Number(v) < 1 || Number(v) > 90;

export default function Cart() {
  const t = useT();
  const { s: initial, step3Hours, storeName, kpis, carts, locked } = useLoaderData<typeof loader>();
  const { draft: s, set, dirty, discard } = useDraft(initial);
  const fetcher = useFetcher<typeof action>();
  const toast = useToast();
  const invalid = (s.cartStep2 && badPct(s.cartDiscount2)) || (s.cartStep3 && badPct(s.cartDiscount3));

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.saved) toast("Cart recovery saved");
    else if (fetcher.data.error) toast(fetcher.data.error, true);
  }, [fetcher.state, fetcher.data]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <s-page heading={t("Cart recovery")}>
      <s-paragraph color="subdued">{"Remind shoppers who left without paying, with a personal discount code."}</s-paragraph>
      <FormSaveBar id="cart-save" open={dirty} saving={fetcher.state !== "idle"} onDiscard={discard}
        onSave={() => !invalid && fetcher.submit(s, { method: "post", encType: "application/json" })} />

      {locked && <LockedBanner feature="Abandoned cart recovery" plan="Basic" />}
      <Mfs>
        <Kpis three>
          <Kpi hero label="Revenue recovered · 30 days" value={kpis.revenue} detail="carts bought after a reminder" />
          <Kpi label="Recovery rate" value={`${kpis.rate}%`} detail="of carts we messaged" />
          <Kpi label="Carts abandoned" value={String(kpis.abandoned)} detail={`${kpis.reachable} opted in to WhatsApp`} />
        </Kpis>
      </Mfs>

      <s-section heading="Reminder sequence">
        <s-stack gap="base">
          <s-switch label="Step 1 · 1 hour after the cart is abandoned" checked={s.cartStep1}
            details="“Still thinking it over? Your cart is saved.” A friendly nudge, no discount."
            onChange={(e) => set({ cartStep1: checked(e) })} />
          <s-divider />
          <s-switch label="Step 2 · 24 hours" checked={s.cartStep2}
            details="Reminder with a discount code that only this customer can use, valid for 48 hours."
            onChange={(e) => set({ cartStep2: checked(e) })} />
          {s.cartStep2 && (
            <s-number-field label="Step 2 discount" suffix="%" min={1} max={90} value={s.cartDiscount2} inputMode="numeric"
              error={badPct(s.cartDiscount2) ? "Enter a whole number from 1 to 90" : undefined}
              onInput={(e) => set({ cartDiscount2: val(e) })} />
          )}
          <s-divider />
          <s-switch label={`Step 3 · ${step3Hours} hours, final reminder`} checked={s.cartStep3}
            details="A bigger discount that expires in 2 hours. After this the cart counts as lost."
            onChange={(e) => set({ cartStep3: checked(e) })} />
          {s.cartStep3 && (
            <s-number-field label="Step 3 discount" suffix="%" min={1} max={90} value={s.cartDiscount3} inputMode="numeric"
              error={badPct(s.cartDiscount3) ? "Enter a whole number from 1 to 90" : undefined}
              onInput={(e) => set({ cartDiscount3: val(e) })} />
          )}
        </s-stack>
      </s-section>

      <Mfs>
        <Card title="Recent abandoned carts" sub="Each dash is one reminder: 1 hour, 24 hours, 48 hours">
          {carts.length ? (
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Customer</th><th className="r">Cart value</th><th>Reminders</th><th>Status</th><th className="r">Abandoned</th></tr></thead>
                <tbody>
                  {carts.map((c) => {
                    const [tone, label] = cartStatus(c);
                    const end = c.status === "recovered" ? "y" : c.status === "lost" ? "n" : "h";
                    const sent = Math.min(c.steps, c.sent);
                    return (
                      <tr key={c.id}>
                        <td style={{ fontWeight: 500 }}>{c.name}</td>
                        <td className="r num">{c.value}</td>
                        <td><Track steps={[0, 1, 2].map((k) => (k < sent ? (k === sent - 1 ? end : "y") : "")) as ("y" | "h" | "n" | "")[]} /></td>
                        <td><Badge tone={tone}>{label}</Badge></td>
                        <td className="r small faint">{ago(c.at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No abandoned carts yet">Carts left by shoppers who opted in to WhatsApp show up here, with each reminder they received.</Empty>
          )}
        </Card>
      </Mfs>

      <s-section heading="Preview · step 2" slot="aside">
        <Phone name={storeName}>
          <Bubble>{fill(TEMPLATES.cart_reminder_discount.body, ["Umar", storeName, "PKR 4,280.00", "2 x Blue Shirt", "WA7K2M9Q", s.cartDiscount2, "48", "https://…/checkouts/…"])}</Bubble>
        </Phone>
      </s-section>

      <s-section heading="How it works" slot="aside">
        <s-unordered-list>
          <s-list-item>Only shoppers whose WhatsApp marketing consent is “Subscribed” in Shopify get reminders.</s-list-item>
          <s-list-item>Codes are single-use, for one customer, and appear under Discounts in Shopify.</s-list-item>
          <s-list-item>Shoppers who buy anyway get no more reminders.</s-list-item>
          <s-list-item>Replying STOP unsubscribes them in Shopify. Shopify&apos;s own abandoned-checkout email keeps working.</s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}
