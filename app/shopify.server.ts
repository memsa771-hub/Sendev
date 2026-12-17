import "@shopify/shopify-app-react-router/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  BillingInterval,
  shopifyApp,
} from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import { redirect } from "react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import prisma from "./db.server";

const shopify = shopifyApp({
  apiKey: process.env.SHOPIFY_API_KEY,
  apiSecretKey: process.env.SHOPIFY_API_SECRET || "",
  apiVersion: ApiVersion.July26,
  scopes: process.env.SCOPES?.split(","),
  appUrl: process.env.SHOPIFY_APP_URL || "",
  authPathPrefix: "/auth",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  // The client's one-time plans (see app/whatsapp/plans.ts).
  billing: {
    Basic: { amount: 5, currencyCode: "USD", interval: BillingInterval.OneTime },
    Standard: { amount: 10, currencyCode: "USD", interval: BillingInterval.OneTime },
    Business: { amount: 25, currencyCode: "USD", interval: BillingInterval.OneTime },
  },
  future: {
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
});

export default shopify;
export const apiVersion = ApiVersion.July26;
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
/**
 * Local design preview: with PREVIEW_UI=1 in development, pages opened from localhost run with the
 * dev store's stored session, outside the Shopify admin frame. Never active in production or remotely.
 */
export function isPreview(request: Request) {
  if (process.env.PREVIEW_UI !== "1" || process.env.NODE_ENV === "production") return false;
  const host = new URL(request.url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

async function previewAdmin() {
  // The dev store to preview: PREVIEW_SHOP, else the store the app was installed on during `shopify app dev`.
  const shop = process.env.PREVIEW_SHOP || (await prisma.session.findFirst({ where: { isOnline: false }, select: { shop: true } }))?.shop;
  if (!shop) throw new Response("Preview needs an installed dev store. Run `shopify app dev` once, or set PREVIEW_SHOP.", { status: 500 });
  const { admin, session } = await shopify.unauthenticated.admin(shop);
  const billing = {
    check: async () => ({ hasActivePayment: false, oneTimePurchases: [], appSubscriptions: [] }),
    request: async () => { throw new Response("Billing is off in preview", { status: 400 }); },
    cancel: async () => { throw new Response("Billing is off in preview", { status: 400 }); },
  };
  return { session, admin, billing, sessionToken: { sub: "preview" }, redirect: (url: string) => redirect(url), cors: (r: Response) => r };
}

const realAdmin = shopify.authenticate.admin;
export const authenticate = {
  ...shopify.authenticate,
  admin: (async (request: Request) => (isPreview(request) ? previewAdmin() : realAdmin(request))) as typeof realAdmin,
};
/**
 * Checks a Shopify webhook's signature without touching the store's access token. authenticate.webhook refreshes
 * an expired token first, which fails once the app is uninstalled: the uninstall and GDPR webhooks would then
 * answer 500 and the store's data would stay. Use this for webhooks that don't call the Admin API.
 */
export async function verifiedWebhook(request: Request) {
  if (request.method !== "POST") throw new Response(undefined, { status: 405 });
  const raw = await request.text();
  const given = Buffer.from(request.headers.get("x-shopify-hmac-sha256") ?? "");
  const secret = process.env.SHOPIFY_API_SECRET || "";
  const expected = Buffer.from(createHmac("sha256", secret).update(raw, "utf8").digest("base64"));
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Response(undefined, { status: 401 });
  const shop = request.headers.get("x-shopify-shop-domain");
  const topic = request.headers.get("x-shopify-topic");
  if (!shop || !topic) throw new Response(undefined, { status: 400 });
  return { shop, topic: topic.toUpperCase().replace(/[/.]/g, "_"), payload: JSON.parse(raw) as Record<string, unknown> };
}

export const unauthenticated = shopify.unauthenticated;
export const sessionStorage = shopify.sessionStorage;
