// Meta WhatsApp Flows: forms that open inside the chat. Created once per WhatsApp account,
// then opened with order details passed in. Static screens, so no data endpoint is needed.
import db from "../db.server";
import { GRAPH_VERSION, type Connection } from "./config.server";

const FLOW_VERSION = "7.0";
type FlowKey = "tracking" | "returns" | "address";

const text = (t: string, v: string) => ({ type: t, text: v });

const DEFS: Record<FlowKey, { name: string; json: object }> = {
  tracking: {
    name: "order_tracking",
    json: {
      version: FLOW_VERSION,
      screens: [{
        id: "TRACK", title: "Order status", terminal: true, success: true,
        data: { order: { type: "string", __example__: "#1001" }, status: { type: "string", __example__: "has shipped" }, tracking: { type: "string", __example__: "TCS 7781" } },
        layout: { type: "SingleColumnLayout", children: [
          text("TextHeading", "${data.order}"), text("TextBody", "${data.status}"), text("TextBody", "${data.tracking}"),
          { type: "Footer", label: "Done", "on-click-action": { name: "complete", payload: { done: "yes" } } },
        ] },
      }],
    },
  },
  returns: {
    name: "returns_intake",
    json: {
      version: FLOW_VERSION,
      screens: [{
        id: "RETURN", title: "Start a return", terminal: true, success: true,
        data: {
          order: { type: "string", __example__: "#1001" },
          items: { type: "array", items: { type: "object", properties: { id: { type: "string" }, title: { type: "string" } } }, __example__: [{ id: "1", title: "Blue Shirt" }] },
        },
        layout: { type: "SingleColumnLayout", children: [{ type: "Form", name: "form", children: [
          text("TextBody", "Order ${data.order}"),
          { type: "Dropdown", name: "item", label: "Item", required: true, "data-source": "${data.items}" },
          { type: "Dropdown", name: "reason", label: "Reason", required: true, "data-source": [
            { id: "SIZE_TOO_SMALL", title: "Too small" }, { id: "SIZE_TOO_LARGE", title: "Too large" }, { id: "DEFECTIVE", title: "Damaged or faulty" },
            { id: "WRONG_ITEM", title: "Wrong item received" }, { id: "NOT_AS_DESCRIBED", title: "Not as described" }, { id: "UNWANTED", title: "Changed my mind" }, { id: "OTHER", title: "Other" },
          ] },
          { type: "TextArea", name: "note", label: "Anything else?", required: false },
          { type: "Footer", label: "Request return", "on-click-action": { name: "complete", payload: { flow: "returns", item: "${form.item}", reason: "${form.reason}", note: "${form.note}" } } },
        ] }] },
      }],
    },
  },
  address: {
    name: "address_correction",
    json: {
      version: FLOW_VERSION,
      screens: [{
        id: "ADDRESS", title: "Change address", terminal: true, success: true,
        data: { order: { type: "string", __example__: "#1001" } },
        layout: { type: "SingleColumnLayout", children: [{ type: "Form", name: "form", children: [
          text("TextBody", "Order ${data.order}"),
          { type: "TextInput", name: "street", label: "House, street and area", required: true, "input-type": "text" },
          { type: "TextInput", name: "city", label: "City", required: true, "input-type": "text" },
          { type: "Footer", label: "Save address", "on-click-action": { name: "complete", payload: { flow: "address", street: "${form.street}", city: "${form.city}" } } },
        ] }] },
      }],
    },
  },
};

async function call(conn: Connection, path: string, init: RequestInit) {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, { ...init, headers: { Authorization: `Bearer ${conn.accessToken}`, ...(init.headers ?? {}) } });
  const json = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string; error_user_msg?: string } };
  if (!res.ok) throw new Error(json.error?.error_user_msg || json.error?.message || `Meta error ${res.status}`);
  return json;
}

/** Creates and publishes the three Flows on this WhatsApp account. */
export async function publishFlows(shop: string, conn: Connection) {
  const ids: Record<string, string> = {};
  for (const key of Object.keys(DEFS) as FlowKey[]) {
    const def = DEFS[key];
    const created = await call(conn, `${conn.wabaId}/flows`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: def.name, categories: ["CUSTOMER_SUPPORT"] }),
    });
    const form = new FormData();
    form.append("file", new Blob([JSON.stringify(def.json)], { type: "application/json" }), "flow.json");
    form.append("name", "flow.json");
    form.append("asset_type", "FLOW_JSON");
    await call(conn, `${created.id}/assets`, { method: "POST", body: form });
    await call(conn, `${created.id}/publish`, { method: "POST" });
    ids[key] = created.id!;
  }
  await db.shopSettings.update({ where: { shop }, data: { flowIds: JSON.stringify(ids) } });
  return ids;
}

/** Interactive message that opens a Flow on the given screen with order data. */
export function flowMessage(to: string, flowId: string, token: string, body: string, cta: string, screen: string, data: object) {
  return {
    messaging_product: "whatsapp",
    to,
    type: "interactive",
    interactive: {
      type: "flow",
      body: { text: body },
      action: {
        name: "flow",
        parameters: { flow_message_version: "3", flow_token: token, flow_id: flowId, flow_cta: cta, flow_action: "navigate", flow_action_payload: { screen, data } },
      },
    },
  };
}
