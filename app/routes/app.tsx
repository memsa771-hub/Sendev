import type { HeadersFunction, LinksFunction, LoaderFunctionArgs } from "react-router";
import { useEffect, useState } from "react";
import { Outlet, isRouteErrorResponse, useLoaderData, useLocation, useRouteError } from "react-router";
import { adminLocale, translate } from "../i18n";
import { LocaleContext } from "../components/admin";
import { schemeCss } from "../components/mfs";
import { ConnectionLost, fixSelects, isConnectionError, markAppReady } from "../components/live";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { authenticate, isPreview } from "../shopify.server";
import db from "../db.server";
import { getSettings } from "../lib/core/settings.server";
import { getShopPlan } from "../lib/shopify/shop.server";
import { getConnection } from "../lib/whatsapp/config.server";
import { activatePurchase, sendingBlocked } from "../lib/billing/plans.server";
import whatsappStyles from "../styles/whatsapp.css?url";
import embeddedStyles from "../styles/embedded.css?url";

export const links: LinksFunction = () => [{ rel: "stylesheet", href: whatsappStyles }, { rel: "stylesheet", href: embeddedStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const [settings, banner, plan] = await Promise.all([
    getSettings(session.shop),
    db.platformConfig.findUnique({ where: { key: "banner" } }),
    getShopPlan(session.shop, admin),
  ]);
  const known = await db.billingPlan.findUnique({ where: { shop: session.shop } });
  let place: { country?: string | null; city?: string | null } = {};
  if (!known?.country) {
    const res = await admin.graphql(`#graphql
      query ShopPlace { shop { billingAddress { country city } } }`);
    place = ((await res.json()) as { data?: { shop?: { billingAddress?: { country?: string | null; city?: string | null } } } }).data?.shop?.billingAddress ?? {};
  }
  const profile = { isDevStore: plan.dev, ...(place.country ? { country: place.country, city: place.city } : {}) };
  await db.billingPlan.upsert({ where: { shop: session.shop }, create: { shop: session.shop, ...profile }, update: profile });
  if (new URL(request.url).searchParams.has("charge_id")) {
    const { billing } = await authenticate.admin(request);
    // Same rule as the Plan page: test charges on development stores (see testCharges).
    const check = await billing.check({ isTest: process.env.NODE_ENV !== "production" || plan.dev });
    for (const p of check.oneTimePurchases) await activatePurchase(session.shop, p);
  }
  const [conn, blocked] = await Promise.all([getConnection(session.shop), sendingBlocked(session.shop)]);
  // eslint-disable-next-line no-undef
  return { preview: isPreview(request), apiKey: process.env.SHOPIFY_API_KEY || "", suspended: settings.suspended, banner: banner?.value || null, locale: new URL(request.url).searchParams.get("locale"), connected: !!conn, blocked, scheme: settings.scheme };
};

// In the local design preview there is no Shopify admin around the app: load Polaris directly and
// stand in for App Bridge's toast and save bar so pages render the same way.
const PREVIEW_SHIM = "window.shopify={toast:{show:function(m){console.log('toast',m)}},saveBar:{show:function(){},hide:function(){}},idToken:function(){return Promise.resolve('')}};if(!customElements.get('ui-save-bar'))customElements.define('ui-save-bar',class extends HTMLElement{show(){}hide(){}toggle(){}});";

function Shell({ preview, apiKey, children }: { preview: boolean; apiKey: string; children: React.ReactNode }) {
  if (!preview) return <AppProvider apiKey={apiKey}>{children}</AppProvider>;
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: PREVIEW_SHIM }} />
      <script src="https://cdn.shopify.com/shopifycloud/polaris-2.js" />
      <div style={{ maxWidth: 1100, margin: "0 auto" }}>{children}</div>
    </>
  );
}

export default function App() {
  const { preview, apiKey, suspended, banner, locale: fromShopify, connected, blocked, scheme } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  // Shopify adds ?locale= when it opens the app; later page loads don't carry it, so keep the first one,
  // and ask App Bridge in the browser as a fallback.
  const [uiLocale, setUiLocale] = useState(() => adminLocale(fromShopify));
  useEffect(() => {
    const fromAdmin = fromShopify ?? (window as unknown as { shopify?: { config?: { locale?: string } } }).shopify?.config?.locale;
    if (fromAdmin) setUiLocale(adminLocale(fromAdmin));
  }, [fromShopify]);
  const t = (x: string) => translate(uiLocale, x);
  useEffect(markAppReady, []);
  useEffect(fixSelects, []);

  useEffect(() => {
    document.documentElement.lang = uiLocale;
    // Right-to-left layout stays off until Arabic and Urdu are fully translated.
    document.documentElement.dir = "ltr";
  }, [uiLocale]);

  return (
    <Shell preview={preview} apiKey={apiKey}>
      <style>{schemeCss(scheme)}</style>
      {/* Shopify admin's own sidebar navigation (App Bridge). Sub-pages highlight their parent automatically. */}
      <s-app-nav>
        {/* The home link opens when the app name is clicked; Shopify doesn't list it, so Dashboard has its own entry. */}
        <s-link href="/app" {...{ rel: "home" }}>{t("Dashboard")}</s-link>
        <s-link href="/app/dashboard">{t("Dashboard")}</s-link>
        <s-link href="/app/cod">{t("Orders & COD")}</s-link>
        <s-link href="/app/campaigns">{t("Campaigns")}</s-link>
        <s-link href="/app/automations">{t("Automations")}</s-link>
        <s-link href="/app/analytics">{t("Analytics")}</s-link>
        {/* Cart recovery is a tab in Orders & COD, Templates is in Settings. */}
        <s-link href="/app/inbox">{t("Inbox")}</s-link>
        {/* Client asked for AI Command second to last and Settings last. */}
        <s-link href="/app/ai">{t("AI Command")}</s-link>
        <s-link href="/app/settings">{t("Settings")}</s-link>
      </s-app-nav>
      {suspended ? (
        <s-page heading="Account paused">
          <s-banner tone="critical" heading="WhatsApp messaging is paused for this store">
            Our support team has paused this account, so no messages are being sent. Contact support to reactivate it.
          </s-banner>
        </s-page>
      ) : (
        <>
          {banner && (
            <s-box paddingBlockStart="base" paddingInline="base">
              <s-banner tone="info">{banner}</s-banner>
            </s-box>
          )}
          {/* Always show the next step when nothing can be sent, on every page except the one that fixes it. */}
          {!connected && pathname !== "/app/settings/whatsapp" && (
            <s-box paddingBlockStart="base" paddingInline="base">
              <s-banner tone="warning" heading="WhatsApp isn't connected, so no messages are sent">
                <s-button slot="secondary-actions" href="/app/settings/whatsapp">Connect WhatsApp</s-button>
              </s-banner>
            </s-box>
          )}
          {connected && blocked && pathname !== "/app/settings/plan" && (
            <s-box paddingBlockStart="base" paddingInline="base">
              <s-banner tone="critical" heading={blocked}>
                New messages are paused. Your settings are kept.
                <s-button slot="secondary-actions" href="/app/settings/plan">Choose a plan</s-button>
              </s-banner>
            </s-box>
          )}
          <LocaleContext.Provider value={uiLocale}>
            <Outlet />
          </LocaleContext.Provider>
        </>
      )}
    </Shell>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
// Shopify's sign-in redirects still go through Shopify's boundary. Anything else (a missing page,
// a failed request) gets a clear page with a way back, so a merchant is never stuck on a blank screen.
export function ErrorBoundary() {
  const error = useRouteError();
  const isResponse = isRouteErrorResponse(error);
  // While the app is already open, a lost connection or a restart page must not look like a sign-in response
  // (Shopify's boundary would show it as a blank page): say so and reconnect.
  if (isConnectionError(error)) return <ConnectionLost />;
  if (isResponse && (error.status < 400 || error.status === 401)) return boundary.error(error);
  const notFound = isResponse && error.status === 404;
  const message = notFound ? "This page doesn't exist or was removed." : isResponse && typeof error.data === "string" && error.status < 500 ? error.data : "Something went wrong while loading this page.";
  const btn: React.CSSProperties = { font: "inherit", fontWeight: 600, padding: "8px 14px", borderRadius: 8, border: "1px solid #c9cccf", background: "#fff", cursor: "pointer" };
  return (
    <div style={{ fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif", padding: "48px 16px", display: "flex", justifyContent: "center" }}>
      <div style={{ maxWidth: 460, background: "#fff", border: "1px solid #e1e3e5", borderRadius: 12, padding: 24 }}>
        <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>{notFound ? "Page not found" : "We couldn't load this page"}</h1>
        <p style={{ color: "#616a75", margin: "0 0 20px" }}>{message} Your settings and messages are safe.</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button style={{ ...btn, background: "#303030", color: "#fff", borderColor: "#303030" }} onClick={() => history.back()}>Go back</button>
          {!notFound && <button style={btn} onClick={() => location.reload()}>Try again</button>}
        </div>
      </div>
    </div>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
