import type { JSX } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { getConnection } from "../whatsapp/config.server";
import { getSettings } from "../whatsapp/settings.server";
import { LANGUAGES, TEMPLATES, type TemplateKey } from "../whatsapp/templates";
import { getShopName } from "../whatsapp/shop.server";
import { Bubble, Phone, fill, val, useT } from "../components/admin";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [storeName, settings, conn] = await Promise.all([getShopName(session.shop, admin), getSettings(session.shop), getConnection(session.shop)]);
  const lang = new URL(request.url).searchParams.get("lang") || settings.language;

  // What customers actually get: the latest approved version in this language, else the built-in English text.
  const approved = conn
    ? await db.templateVersion.findMany({ where: { wabaId: conn.wabaId, language: lang, status: "APPROVED" }, orderBy: { version: "desc" } })
    : [];
  const t = Object.fromEntries(
    (Object.keys(TEMPLATES) as TemplateKey[]).map((k) => {
      const v = approved.find((a) => a.key === k);
      const base = TEMPLATES[k];
      const buttons = v ? (JSON.parse(v.buttons) as string[]) : "quickReplies" in base ? [...base.quickReplies] : [];
      return [k, { body: v?.body ?? base.body, buttons, translated: !!v || lang === "en" }];
    }),
  ) as Record<TemplateKey, { body: string; buttons: string[]; translated: boolean }>;
  return { storeName, lang, t };
};

export default function Preview() {
  const tr = useT();
  const { storeName, lang, t } = useLoaderData<typeof loader>();
  const navigate = useNavigate();
  const cod = t.cod_order_verification;
  const v = (name: string, order: string, total: string) => [name, order, storeName, total];
  const codMsg = <Bubble buttons={cod.buttons}>{fill(cod.body, v("Usman", "#10479", "PKR 10,640.00"))}</Bubble>;

  const screens: [string, JSX.Element][] = [
    ["Order confirmation · prepaid", <Bubble key="a">{fill(t.order_confirmation.body, v("Amina", "#10482", "PKR 17,920.00"))}</Bubble>],
    ["COD verification", codMsg],
    ["Customer taps “Yes”", <>
      <Bubble out time="9:42 AM">{cod.buttons[0]}</Bubble>
      <Bubble time="9:42 AM">Thank you! Your order #10479 is confirmed. We will message you when it ships.</Bubble>
    </>],
    ["Customer taps “No”", <>
      <Bubble out time="9:42 AM">{cod.buttons[1]}</Bubble>
      <Bubble time="9:42 AM">No problem, we have cancelled order #10479. Reply any time if you change your mind.</Bubble>
    </>],
    ["Customer taps “Change”", <>
      <Bubble out time="9:42 AM">{cod.buttons[2]}</Bubble>
      <Bubble time="9:42 AM">No problem. Please reply here with what you would like to change for order #10479 (for example address, size or phone number). Our team will get back to you.</Bubble>
    </>],
    ["Shipping update", <Bubble key="e">{fill(t.order_shipped.body, ["Amina", "#10482", storeName, "TCS", "https://tcs.com.pk/track/7781"])}</Bubble>],
    ["Out for delivery", <Bubble key="o">{fill(t.order_out_for_delivery.body, ["Amina", "#10482", storeName])}</Bubble>],
    ["Delivered", <Bubble key="f">{fill(t.order_delivered.body, ["Amina", "#10482", storeName])}</Bubble>],
    ["Review request", <Bubble key="r" buttons={t.review_request.buttons}>{fill(t.review_request.body, ["Amina", "#10482", storeName])}</Bubble>],
    ["Cart reminder · step 1", <Bubble key="g">{fill(t.cart_reminder.body, ["Hira", storeName, "PKR 8,600.00", "1 x Denim Jacket", "https://…/checkouts/…"])}</Bubble>],
    ["Cart reminder · with code", <Bubble key="h">{fill(t.cart_reminder_discount.body, ["Umar", storeName, "PKR 4,280.00", "2 x Blue Shirt", "WA7K2M9Q", "10", "48", "https://…/checkouts/…"])}</Bubble>],
  ];
  const untranslated = Object.values(t).some((x) => !x.translated);

  return (
    <s-page heading={tr("Customer preview")} inlineSize="large">
      <s-paragraph color="subdued">{"Every message exactly as the shopper sees it on WhatsApp."}</s-paragraph>
      <s-link slot="breadcrumb-actions" href="/app/templates">Templates</s-link>

      <s-section>
        <s-stack gap="base">
          <s-select label="Language" value={lang} onChange={(e) => navigate(`?lang=${val(e)}`, { replace: true })}>
            {LANGUAGES.map(([c, l]) => <s-option key={c} value={c}>{l}</s-option>)}
          </s-select>
          {untranslated && (
            <s-banner tone="info">Some templates have no approved {LANGUAGES.find(([c]) => c === lang)?.[1]} version yet, so they show (and send) in English.</s-banner>
          )}
        </s-stack>
      </s-section>

      <s-query-container>
        <s-grid gridTemplateColumns="@container (inline-size > 900px) 1fr 1fr 1fr, @container (inline-size > 560px) 1fr 1fr, 1fr" gap="base">
          {screens.map(([title, body]) => (
            <s-section key={title} heading={title}>
              <Phone name={storeName}>{body}</Phone>
            </s-section>
          ))}
        </s-grid>
      </s-query-container>
    </s-page>
  );
}
