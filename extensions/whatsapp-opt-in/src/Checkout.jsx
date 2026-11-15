// WhatsApp marketing opt-in checkbox at checkout.
// Saves the choice as a checkout attribute; the app's orders/create webhook reads it,
// records the consent (time, order, source) and marks the customer as subscribed in Shopify.
import "@shopify/ui-extensions/preact";
import { render } from "preact";

const KEY = "_whatsapp_opt_in"; // must match OPT_IN_ATTRIBUTE in app/whatsapp/logic.ts

export default async () => {
  render(<Extension />, document.body);
};

function Extension() {
  if (!shopify.instructions.value.attributes.canUpdateAttributes) {
    return null; // e.g. draft-order checkouts: nothing to show
  }
  const current = shopify.attributes.value.find((a) => a.key === KEY);
  const label = shopify.i18n.translate("label", { brand: shopify.shop.name });

  async function onChange(event) {
    await shopify.applyAttributeChange({
      type: "updateAttribute",
      key: KEY,
      value: event.target.checked ? "yes" : "no",
    });
    // Saved with the consent record: the exact words the customer agreed to.
    await shopify.applyAttributeChange({ type: "updateAttribute", key: KEY + "_copy", value: label });
  }

  return (
    <s-stack gap="small">
      <s-checkbox checked={current?.value === "yes"} onChange={onChange} label={label} />
      <s-text color="subdued">{shopify.i18n.translate("help")}</s-text>
    </s-stack>
  );
}
