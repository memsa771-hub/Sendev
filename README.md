# Sendev: Smart WA Automation (Shopify app)

A Shopify app that confirms orders on WhatsApp, verifies cash-on-delivery orders with one tap (Confirm order / Cancel order / Talk to agent), sends shipping updates, recovers abandoned carts, runs campaigns and gives the store a WhatsApp inbox. A separate admin console (`/ops`) runs the platform for all stores.

## Stack

React Router 7 · React 19 · Shopify Polaris web components + App Bridge · Prisma (PostgreSQL) · WhatsApp Cloud API · Shopify Admin GraphQL (API 2026-07) · optional AI providers for AI Command · Node 22.18+.

## Run it locally

```bash
npm install
cp .env.example .env        # fill in the values (see the comments in the file)
docker compose up -d db     # local Postgres on 127.0.0.1:5432
npm run setup               # prisma generate + migrate
npm run dev                 # Cloudflare tunnel + shopify app dev, installs on the dev store
```

The live app runs on the server, so `shopify.app.toml` no longer moves its URLs to a tunnel. For local development link a separate dev app first (`npm run config:link` → create new app) and use that config.

Open the app from the dev store's admin (Apps → Sendev: Smart WA Automation). The admin console is at the tunnel address + `/ops`.

`npm run dev` runs `scripts/dev-tunnel.mjs`: it opens a Cloudflare quick tunnel itself (HTTP/2, IPv4), waits until the address resolves on public DNS **and** on this computer's DNS, then starts `shopify app dev --tunnel-url …` with `shopify.app.toml` (which has the webhook subscriptions). Keep that terminal open: new-order webhooks and WhatsApp replies only arrive while it runs.

If the tunnel can't be reached, run `npm run dev:check`. On networks whose DNS is slow to learn new hostnames, set the computer's DNS to `1.1.1.1` / `8.8.8.8`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Tunnel + Shopify CLI dev server (use this) |
| `npm run dev:check` | Only checks that a tunnel can be opened and resolved on this network |
| `npm run dev:cli` | Shopify CLI's own built-in tunnel |
| `npm run dev:local` | No tunnel, `shopify.app.local.toml` (no webhooks). Pages only; Chrome may block it (Local Network Access) |
| `npm run build` / `npm start` | Production build / serve |
| `npm run typecheck` | Route types + TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (`app/lib/**/*.test.ts`) |
| `npm run deploy` | Push app config and extensions to Shopify |
| `npm run whatsapp:templates` | Submit the app's message templates to Meta for approval |
| `npm run demo:seed` / `demo:clear` | Sample dashboard data on the dev store |
| `node scripts/demo-orders.mjs +92300… 3` | Places test COD orders to a phone |

## Environment

Every variable is listed with an explanation in `.env.example`. On the server, `.env` sits next to `docker-compose.yml` and needs at least `APP_HOST`, `POSTGRES_PASSWORD`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `APP_ENCRYPTION_KEY` (never change after go-live), `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_*`, `OPS_PASSWORD`, `OPS_SESSION_SECRET`.

## Production (Docker)

`docker-compose.yml` runs four containers (profile `prod`):

| Container | What it does |
|---|---|
| `caddy` | HTTPS on ports 80/443 for `APP_HOST` (free certificate, renewed automatically) → `app:3000` |
| `app` | The app (built from `Dockerfile`): applies database migrations on start, serves Shopify pages, `/ops`, webhooks, and runs the send queue and background jobs |
| `db` | PostgreSQL 16, data in the `pgdata` volume, reachable only from the server itself |
| `backup` | Daily `pg_dump` into `./backups`, kept 14 days |

```bash
# on the server, in the app folder
git pull
docker compose --profile prod up -d --build    # first start and every update
docker compose --profile prod logs -f app      # logs
docker compose exec db psql -U sendev sendev   # database shell
```

Restore a backup: `gunzip -c backups/sendev-YYYY-MM-DD.sql.gz | docker compose exec -T db psql -U sendev sendev` (into an empty database).

## Message templates

All templates are managed by the Sendev team in the Ops console (`/ops/templates`); merchants cannot write or edit them.

- **App messages** (order confirmation, COD check, cart reminders, review request…) are defined in `app/lib/whatsapp/templates.ts`. They are submitted to every WhatsApp account from Ops → Templates (or `npm run whatsapp:templates`) and automatically when a store connects its own number.
- **Template library** (offers, updates): created in Ops → Templates, sent to Meta on every connected WhatsApp account, review status kept per account. Merchants see a template in Campaigns and Automations only once it is approved on the account they send from and is switched to *Visible*.
- Each `{{n}}` is filled automatically (customer first name, store name, store link, order number) or by text the merchant types when choosing the template. Templates with an order number can only be used in Automations.

## Going live checklist

1. `APP_HOST` in the server `.env` and `application_url` / `redirect_urls` in `shopify.app.toml` must be the same address. Without a domain use `<ip-with-dashes>.sslip.io`; when a domain is ready, change both, then `docker compose --profile prod up -d` and `npm run deploy`.
2. `npm run deploy` pushes URLs, webhooks and the checkout extension to Shopify.
3. Partner Dashboard → API access: request **protected customer data** (name, phone, address); order webhooks need it.
4. Meta: the app points Meta's WhatsApp webhook at `https://<APP_HOST>/webhooks/whatsapp` by itself on start (needs `META_APP_ID`, `META_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`).
5. Ops console → **Templates** → *Send missing to Meta*, then wait for Meta's approval.
   `scripts/seed-library.ts` adds a starter set of library templates (sale, new arrivals, order follow-up) on a fresh install.
6. The checkout opt-in extension uses `purchase.checkout.block.render`, which only shows on Shopify Plus checkouts.

## Folders

```
app/
  routes/          app.*       merchant pages (embedded in Shopify admin)
                   ops.*       internal admin console
                   webhooks.*  Shopify + Meta webhooks
                   api.v1.*    public API (Bearer key)
  lib/             server and shared logic, by area:
    whatsapp/      Meta Cloud API, app templates + admin template library, send queue, inbox, replies, self-service, consent
    shopify/       Admin API calls (tags, cancel, returns, segments), shop info, store reports
    billing/       plans, limits, pricing and coupons
    jobs/          background jobs (cart recovery, campaigns, reviews), automation rules
    reports/       analytics and the message log
    ai/            AI Command and providers
    core/          settings, encryption, time, shared logic (+ unit tests), platform config, GDPR redaction
  components/      mfs.tsx (WhatsApp-style design kit: PageHead, Section, cards), MessageLog.tsx,
                   admin.tsx (Polaris helpers, phone preview), ui.tsx (ops)
  styles/          embedded.css (merchant pages), mfs.css (ops), whatsapp.css (phone preview)
  shopify.server.ts, ops.server.ts, db.server.ts, i18n.ts
extensions/whatsapp-opt-in/   checkout opt-in checkbox (Checkout UI extension)
prisma/            schema + migrations (PostgreSQL)
deploy/            Caddyfile (HTTPS in front of the app)
Dockerfile, docker-compose.yml   production containers (app, Postgres, Caddy, backups)
scripts/           dev tunnel, tolerant prisma generate, demo data, demo orders, template submission
```

Colors: every merchant page takes its colors from the store's scheme (`COLOR_SCHEMES` in `components/mfs.tsx`, chosen in Settings → Color scheme). Status colors (read, failed, confirmed, cancelled) are fixed on purpose.
