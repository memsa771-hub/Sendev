// Mandatory GDPR webhooks: customers/data_request, customers/redact, shop/redact.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { normalizePhone } from "../lib/core/logic";
import { redactShop } from "../lib/core/redact.server";

type CustomerPayload = {
  customer?: { id: number; email?: string | null; phone?: string | null };
  orders_to_redact?: number[];
  orders_requested?: number[];
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  const p = payload as CustomerPayload;

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      const orderIds = (p.orders_requested ?? []).map((id) => `gid://shopify/Order/${id}`);
      const phone = normalizePhone(p.customer?.phone);
      const [count, chats, consent] = await Promise.all([
        db.message.count({ where: { shop, OR: [{ orderId: { in: orderIds } }, ...(phone ? [{ toPhone: phone }] : [])] } }),
        phone ? db.chatMessage.count({ where: { shop, phone } }) : 0,
        phone ? db.consentLog.count({ where: { shop, phone } }) : 0,
      ]);
      // The merchant must answer the customer; we log what we hold so support can export it.
      console.log(`[gdpr] data request for ${shop}: ${count} messages, ${chats} chat messages, ${consent} consent records`);
      const [messages, chatRows, consentRows] = await Promise.all([
        db.message.findMany({ where: { shop, OR: [{ orderId: { in: orderIds } }, ...(phone ? [{ toPhone: phone }] : [])] } }),
        phone ? db.chatMessage.findMany({ where: { shop, phone } }) : [],
        phone ? db.consentLog.findMany({ where: { shop, phone } }) : [],
      ]);
      await db.dataExport.create({
        data: { shop, kind: "customer_data_request", payload: JSON.stringify({ customer: p.customer, messages, chats: chatRows, consent: consentRows }) },
      });
      break;
    }
    case "CUSTOMERS_REDACT": {
      const orderIds = (p.orders_to_redact ?? []).map((id) => `gid://shopify/Order/${id}`);
      const phone = normalizePhone(p.customer?.phone);
      const customerId = p.customer?.id ? `gid://shopify/Customer/${p.customer.id}` : null;
      await db.message.deleteMany({
        where: {
          shop,
          OR: [
            { orderId: { in: orderIds } },
            ...(phone ? [{ toPhone: phone }] : []),
            ...(customerId ? [{ orderId: customerId }] : []), // campaign rows
          ],
        },
      });
      await db.checkout.deleteMany({
        where: { shop, OR: [...(phone ? [{ phone }] : []), ...(customerId ? [{ customerId }] : [])] },
      });
      if (phone) {
        await db.chat.deleteMany({ where: { shop, phone } });
        await db.chatMessage.deleteMany({ where: { shop, phone } });
        await db.consentLog.deleteMany({ where: { shop, phone } });
      }
      if (orderIds.length) await db.campaignOrder.deleteMany({ where: { shop, orderId: { in: orderIds } } });
      // Earlier data-request exports for this customer hold the same messages, chats and consent.
      const exports = await db.dataExport.findMany({ where: { shop, kind: "customer_data_request" }, select: { id: true, payload: true } });
      const theirs = exports.filter((x) => {
        try {
          const c = (JSON.parse(x.payload) as { customer?: { id?: number; phone?: string | null } }).customer;
          return (p.customer?.id && c?.id === p.customer.id) || (phone && normalizePhone(c?.phone) === phone);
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
