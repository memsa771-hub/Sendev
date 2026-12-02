import type { JSX } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { getSettings } from "../lib/core/settings.server";
import { TEMPLATES, type TemplateKey } from "../lib/whatsapp/templates";
import { getShopName } from "../lib/shopify/shop.server";
import { Bubble, Phone, fill, useT } from "../components/admin";
import { PageHead, Section } from "../components/mfs";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [storeName, settings] = await Promise.all([getShopName(session.shop, admin), getSettings(session.shop)]);
  // Confirmation and COD messages follow the chosen message style.
  const style = settings.messageStyle === "friendly" ? "" : `_${settings.messageStyle}`;
  const pick = (k: TemplateKey) => {
    const base = (TEMPLATES[`${k}${style}` as TemplateKey] ?? TEMPLATES[k]) as { body: string; quickReplies?: readonly string[] };
    return { body: base.body, buttons: [...(base.quickReplies ?? [])] };
  };
  const keys: TemplateKey[] = ["order_confirmation", "cod_order_verification", "order_shipped", "review_request", "cart_reminder", "cart_reminder_discount"];
  const t = Object.fromEntries(keys.map((k) => [k, pick(k)])) as Record<string, { body: string; buttons: string[] }>;
  return { storeName, t };
};

export default function Preview() {
  const tr = useT();
  const { storeName, t } = useLoaderData<typeof loader>();
  const cod = t.cod_order_verification;
  const v = (name: string, order: string, total: string) => [name, order, storeName, total];
  const codMsg = <Bubble buttons={cod.buttons}>{fill(cod.body, v("Usman", "#10479", "PKR 10,640.00"))}</Bubble>;

  const screens: [string, JSX.Element][] = [
    ["Order confirmation · prepaid", <Bubble key="a">{fill(t.order_confirmation.body, v("Amina", "#10482", "PKR 17,920.00"))}</Bubble>],
    ["COD verification", codMsg],
    ["Customer taps “Confirm order”", <>
      <Bubble out time="9:42 AM">{cod.buttons[0]}</Bubble>
      <Bubble time="9:42 AM">Thank you! Your order #10479 is confirmed. We will message you when it ships.</Bubble>
    </>],
    ["Customer taps “Cancel order”", <>
      <Bubble out time="9:42 AM">{cod.buttons[1]}</Bubble>
      <Bubble time="9:42 AM">No problem, we have cancelled order #10479. Reply any time if you change your mind.</Bubble>
    </>],
    ["Customer taps “Talk to agent”", <>
      <Bubble out time="9:42 AM">{cod.buttons[2]}</Bubble>
      <Bubble time="9:42 AM">Thanks! Our team will message you here shortly about order #10479.</Bubble>
    </>],
    ["Shipping update", <Bubble key="e">{fill(t.order_shipped.body, ["Amina", "#10482", storeName])}</Bubble>],
    ["Review request", <Bubble key="r" buttons={t.review_request.buttons}>{fill(t.review_request.body, ["Amina", "#10482", storeName])}</Bubble>],
    ["Cart reminder · step 1", <Bubble key="g">{fill(t.cart_reminder.body, ["Hira", storeName, "PKR 8,600.00", "1 x Denim Jacket", "https://…/checkouts/…"])}</Bubble>],
    ["Cart reminder · with code", <Bubble key="h">{fill(t.cart_reminder_discount.body, ["Umar", storeName, "PKR 4,280.00", "2 x Blue Shirt", "WA7K2M9Q", "10", "48", "https://…/checkouts/…"])}</Bubble>],
  ];

  return (
    <s-page heading={tr("Customer preview")} inlineSize="large">
      <PageHead icon="phone" title={"Customer preview"} sub=<>Every message exactly as the shopper sees it on WhatsApp.</> back="/app/settings/templates" />
      <s-link slot="breadcrumb-actions" href="/app/settings/templates">Templates</s-link>


      <s-query-container>
        <s-grid gridTemplateColumns="@container (inline-size > 900px) 1fr 1fr 1fr, @container (inline-size > 560px) 1fr 1fr, 1fr" gap="base">
          {screens.map(([title, body]) => (
            // Own wrapper so the card's bottom margin doesn't add to the grid gap.
            <div key={title}>
              <Section heading={title}>
                <Phone name={storeName}>{body}</Phone>
              </Section>
            </div>
          ))}
        </s-grid>
      </s-query-container>
    </s-page>
  );
}
