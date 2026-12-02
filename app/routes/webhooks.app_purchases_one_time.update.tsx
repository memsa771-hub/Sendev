// Shopify reports a one-time plan purchase; an approved one starts the plan period.
import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { activatePurchase } from "../lib/billing/plans.server";

type Payload = { app_purchase_one_time?: { admin_graphql_api_id: string; name: string; status: string } };

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const p = (payload as Payload).app_purchase_one_time;
  if (!p) return new Response();
  // The webhook doesn't say whether it was a test charge; ask Shopify, so dev/test purchases
  // aren't recorded as real revenue (the purchase id dedupes, so this first record is the one kept).
  let test = false;
  try {
    const res = await admin?.graphql(
      `#graphql
      query PurchaseTest($id: ID!) { node(id: $id) { ... on AppPurchaseOneTime { test } } }`,
      { variables: { id: p.admin_graphql_api_id } },
    );
    test = Boolean(((await res?.json()) as { data?: { node?: { test?: boolean } | null } } | undefined)?.data?.node?.test);
  } catch (e) {
    console.error("[billing] purchase test flag", e);
  }
  await activatePurchase(shop, { id: p.admin_graphql_api_id, name: p.name, status: p.status, test });
  return new Response();
};
