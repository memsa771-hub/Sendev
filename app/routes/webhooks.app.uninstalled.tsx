import type { ActionFunctionArgs } from "react-router";
import { verifiedWebhook } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await verifiedWebhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  await db.session.deleteMany({ where: { shop } });

  // Stop sending immediately; data itself is deleted later by shop/redact.
  await db.message.updateMany({
    where: { shop, status: "queued" },
    data: { status: "cancelled", lastError: "App uninstalled" },
  });
  await db.campaign.updateMany({ where: { shop, status: "scheduled" }, data: { status: "cancelled" } });
  // BillingPlan stays as it is: plans are one-time charges for a fixed time, so a merchant who reinstalls
  // keeps the days they paid for, and the free trial isn't granted twice.

  return new Response();
};
