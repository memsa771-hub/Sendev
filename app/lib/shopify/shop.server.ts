const cache = new Map<string, string>();

type Admin = { graphql: (query: string) => Promise<Response> } | undefined;

/** Store name shown in messages, e.g. "MFS-DEV". Falls back to the shop domain. */
export async function getShopName(shop: string, admin: Admin): Promise<string> {
  const hit = cache.get(shop);
  if (hit) return hit;
  try {
    const res = await admin?.graphql(`#graphql
      query ShopName { shop { name } }`);
    const json = (await res?.json()) as { data?: { shop?: { name?: string } } } | undefined;
    const name = json?.data?.shop?.name;
    if (name) {
      cache.set(shop, name);
      return name;
    }
  } catch (e) {
    console.error("[shop] name lookup failed", e);
  }
  return shop.replace(".myshopify.com", "");
}

const currencyCache = new Map<string, string>();

/** The store's currency code, e.g. "PKR"; empty if Shopify can't be reached. */
export async function getShopCurrency(shop: string, admin: Admin): Promise<string> {
  const hit = currencyCache.get(shop);
  if (hit) return hit;
  try {
    const res = await admin?.graphql(`#graphql
      query ShopCurrency { shop { currencyCode } }`);
    const json = (await res?.json()) as { data?: { shop?: { currencyCode?: string } } } | undefined;
    const code = json?.data?.shop?.currencyCode;
    if (code) currencyCache.set(shop, code);
    return code ?? "";
  } catch (e) {
    console.error("[shop] currency lookup failed", e);
    return "";
  }
}

const tzCache = new Map<string, string>();

/** The store's IANA time zone, e.g. "Asia/Karachi". Falls back to UTC. */
export async function getShopTimezone(shop: string, admin: Admin): Promise<string> {
  const hit = tzCache.get(shop);
  if (hit) return hit;
  try {
    const res = await admin?.graphql(`#graphql
      query ShopTz { shop { ianaTimezone } }`);
    const json = (await res?.json()) as { data?: { shop?: { ianaTimezone?: string } } } | undefined;
    const tz = json?.data?.shop?.ianaTimezone;
    if (tz) {
      tzCache.set(shop, tz);
      return tz;
    }
  } catch (e) {
    console.error("[shop] time zone lookup failed", e);
  }
  return "UTC";
}

const planCache = new Map<string, { plus: boolean; dev: boolean }>();

/** Shopify Plus / development store: checkout UI extensions (the opt-in checkbox) only render there. */
export async function getShopPlan(shop: string, admin: Admin): Promise<{ plus: boolean; dev: boolean }> {
  const hit = planCache.get(shop);
  if (hit) return hit;
  try {
    const res = await admin?.graphql(`#graphql
      query ShopPlan { shop { plan { shopifyPlus partnerDevelopment } } }`);
    const json = (await res?.json()) as { data?: { shop?: { plan?: { shopifyPlus?: boolean; partnerDevelopment?: boolean } } } } | undefined;
    const p = json?.data?.shop?.plan;
    if (p) {
      const v = { plus: Boolean(p.shopifyPlus), dev: Boolean(p.partnerDevelopment) };
      planCache.set(shop, v);
      return v;
    }
  } catch (e) {
    console.error("[shop] plan lookup failed", e);
  }
  return { plus: false, dev: false };
}
