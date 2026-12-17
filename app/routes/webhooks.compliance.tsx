// Mandatory GDPR webhooks: customers/data_request, customers/redact, shop/redact.
import type { ActionFunctionArgs } from "react-router";
import { verifiedWebhook } from "../shopify.server";
import db from "../db.server";
import { normalizePhone } from "../lib/core/logic";
import { redactShop } from "../lib/core/redact.server";

type CustomerPayload = {
  customer?: { id: number; email?: string | null; phone?: string | null };
  orders_to_redact?: number[];
  orders_requested?: number[];
};

/**
 * Everything stored about one customer. Their Shopify profile often has no phone (it was only typed on the order),
 * so the numbers also come from the orders, carts, campaigns and sign-ups we hold for them.
 */
async function customerRecords(shop: string, p: CustomerPayload, orderNumbers: number[]) {
  const orderIds = orderNumbers.map((id) => `gid://shopify/Order/${id}`);
  const customerId = p.customer?.id ? `gid://shopify/Customer/${p.customer.id}` : null;
  // Campaign messages keep the customer's id in orderId.
  const ids = [...orderIds, ...(customerId ? [customerId] : [])];
  const [messages, carts, consent] = await Promise.all([
    db.message.findMany({ where: { shop, orderId: { in: ids } }, select: { toPhone: true } }),
    customerId ? db.checkout.findMany({ where: { shop, customerId }, select: { phone: true } }) : [],
    db.consentLog.findMany({ where: { shop, OR: [{ orderId: { in: orderIds } }, ...(customerId ? [{ customerId }] : [])] }, select: { phone: true } }),
  ]);
  const own = normalizePhone(p.customer?.phone);
  const phones = [...new Set([own, ...messages.map((m) => m.toPhone), ...carts.map((c) => c.phone), ...consent.map((c) => c.phone)].filter((x): x is string => Boolean(x)))];
  return {
    orderIds,
    phones,
    message: { shop, OR: [{ orderId: { in: ids } }, { toPhone: { in: phones } }] },
    cart: { shop, OR: [{ phone: { in: phones } }, ...(customerId ? [{ customerId }] : [])] },
    byPhone: { shop, phone: { in: phones } },
    consent: { shop, OR: [{ phone: { in: phones } }, { orderId: { in: orderIds } }, ...(customerId ? [{ customerId }] : [])] },
  };
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await verifiedWebhook(request);
  const p = payload as CustomerPayload;

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      const r = await customerRecords(shop, p, p.orders_requested ?? []);
      const [messages, carts, chats, consent] = await Promise.all([
        db.message.findMany({ where: r.message }),
        db.checkout.findMany({ where: r.cart }),
        db.chatMessage.findMany({ where: r.byPhone }),
        db.consentLog.findMany({ where: r.consent }),
      ]);
      // The merchant must answer the customer; the export is kept so support can hand it over.
      console.log(`[gdpr] data request for ${shop}: ${messages.length} messages, ${chats.length} chat messages, ${carts.length} carts, ${consent.length} consent records`);
      await db.dataExport.create({
        data: { shop, kind: "customer_data_request", payload: JSON.stringify({ customer: p.customer, phones: r.phones, messages, carts, chats, consent }) },
      });
      break;
    }
    case "CUSTOMERS_REDACT": {
      const r = await customerRecords(shop, p, p.orders_to_redact ?? []);
      await db.$transaction([
        db.message.deleteMany({ where: r.message }),
        db.checkout.deleteMany({ where: r.cart }),
        db.chat.deleteMany({ where: r.byPhone }),
        db.chatMessage.deleteMany({ where: r.byPhone }),
        db.consentLog.deleteMany({ where: r.consent }),
        db.campaignOrder.deleteMany({ where: { shop, orderId: { in: r.orderIds } } }),
      ]);
      // Earlier data-request exports for this customer hold the same messages, chats and consent.
      const exports = await db.dataExport.findMany({ where: { shop, kind: "customer_data_request" }, select: { id: true, payload: true } });
      const theirs = exports.filter((x) => {
        try {
          const e = JSON.parse(x.payload) as { customer?: { id?: number; phone?: string | null }; phones?: string[] };
          const phone = normalizePhone(e.customer?.phone);
          return (p.customer?.id && e.customer?.id === p.customer.id) || [phone, ...(e.phones ?? [])].some((x) => x && r.phones.includes(x));
        } catch {
          return false;
        }
      });
      if (theirs.length) await db.dataExport.deleteMany({ where: { id: { in: theirs.map((x) => x.id) } } });
      break;
    }
    case "SHOP_REDACT": {
      await redactShop(shop);
      break;
    }
  }
  return new Response();
};
