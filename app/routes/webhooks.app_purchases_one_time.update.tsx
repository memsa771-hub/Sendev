// Shopify reports a one-time plan purchase; an approved one starts the plan period.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { activatePurchase } from "../whatsapp/plans.server";

type Payload = { app_purchase_one_time?: { admin_graphql_api_id: string; name: string; status: string } };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const p = (payload as Payload).app_purchase_one_time;
  if (p) await activatePurchase(shop, { id: p.admin_graphql_api_id, name: p.name, status: p.status });
  return new Response();
};
