# Sendev: Smart WA Automation (Shopify app)

A Shopify app that confirms orders on WhatsApp, verifies cash-on-delivery orders with one tap, sends shipping updates, recovers abandoned carts and gives the store a shared WhatsApp inbox. A separate admin console (`/ops`) runs the platform for all stores.

**Full developer handoff:** `../docs/Developer-Handoff.html` (open in a browser).

## Stack

React Router 7 · React 19 · Shopify Polaris web components + App Bridge · Prisma (SQLite in dev) · WhatsApp Cloud API (Graph v23.0) · Shopify Admin GraphQL · Claude (AI Command) · Node 22.

## Run it locally

```bash
npm install
cp .env.example .env        # fill in the Meta values
npm run setup               # prisma generate + migrate
npm run dev                 # shopify app dev: tunnel, install on the dev store
```

Open the app from the dev store's admin (Apps → Sendev: Smart WA Automation). The admin console is at the tunnel address + `/ops`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Shopify CLI dev server with tunnel |
| `npm run dev:local` | Dev server on this computer only, no tunnel (uses `shopify.app.local.toml`, which has no webhooks). Pages work in Shopify admin; webhooks (new orders, WhatsApp replies) can't reach it |
| `npm run build` / `npm start` | Production build / serve |
| `npm run typecheck` | Route types + TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (`app/whatsapp/*.test.ts`) |
| `npm run deploy` | Push app config and extensions to Shopify |
| `npm run demo:seed` / `demo:clear` | Sample dashboard data on the dev store |
| `node scripts/demo-orders.mjs +92300… 3` | Places test COD orders to a phone |

## Folders

```
app/
  routes/        app.*  merchant pages (embedded in Shopify admin)
                 ops.*  internal admin console
                 webhooks.*  Shopify + Meta webhooks
                 api.v1.*    public API (Bearer key)
  whatsapp/      business logic: queue, templates, plans, analytics, jobs, Meta API
  components/    admin.tsx (Polaris helpers), mfs.tsx (dashboard design kit), ui.tsx (ops)
  styles/        embedded.css (merchant dashboards), mfs.css (ops), whatsapp.css (phone preview)
extensions/whatsapp-opt-in/   checkout opt-in checkbox (Checkout UI extension)
prisma/          schema + migrations
scripts/         demo data, demo orders, template helper
```
