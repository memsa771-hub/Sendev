import type { ActionFunctionArgs } from "react-router";
import { verifiedWebhook } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop } = await verifiedWebhook(request);
  const current = (payload.current as string[] | undefined) ?? [];
  await db.session.updateMany({ where: { shop, isOnline: false }, data: { scope: current.toString() } });
  return new Response();
};
