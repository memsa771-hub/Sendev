# Sendev — Smart WhatsApp Order Confirmation for Shopify

Sendev is an embedded Shopify app that confirms orders on WhatsApp, verifies cash-on-delivery (COD) orders with one tap, recovers abandoned carts and runs WhatsApp campaigns, all through Meta's official WhatsApp Cloud API. A separate admin console (`/ops`) is used by the Sendev team to run the platform for every store.

| | |
|---|---|
| **Merchant app** | Embedded in the Shopify admin (Polaris web components + App Bridge) |
| **Admin console** | `/ops`: stores, plans and billing, message templates, AI usage, platform health |
| **Messaging** | WhatsApp Cloud API (Meta), shared platform number or the store's own number |
| **Hosting** | Docker Compose: app, PostgreSQL 16, Caddy (automatic HTTPS), daily database backups |

---

## Contents

1. [Features](#features)
2. [How it works](#how-it-works)
3. [Tech stack](#tech-stack)
4. [Branches and environments](#branches-and-environments)
5. [Getting started (local development)](#getting-started-local-development)
6. [Configuration](#configuration)
7. [Deployment](#deployment)
8. [Project structure](#project-structure)
9. [Scripts](#scripts)
10. [Quality checks](#quality-checks)
11. [Security](#security)
12. [Further documentation](#further-documentation)

---

## Features

**For merchants (inside Shopify admin)**

| Area | What it does |
|---|---|
| Order confirmation | Every new order gets a WhatsApp confirmation within seconds. |
| COD verification | COD orders get **Confirm order / Cancel order / Talk to agent** buttons. The reply tags the order in Shopify (`Confirmed`, `Cancelled`, `Agent needed`) and can cancel it automatically. Reminders and auto-cancel when the customer doesn't reply. |
| Shipping updates | A message when the order is fulfilled. |
| Cart recovery | Up to three reminders, optional single-use discount codes, only to customers who opted in. |
| Campaigns | Send an approved template to a Shopify customer segment, now or scheduled. |
| Automations | Rules such as "order fulfilled → send a template after 2 days" or "high-value order → tag VIP". |
| Inbox | Team inbox for conversations that need a person, within WhatsApp's 24-hour window. |
| Analytics | WhatsApp funnel, COD outcomes, cart recovery, campaigns, sales and products. |
| AI Command | Plain-language questions about the store's data, on Claude; monthly allowance per plan, or unlimited with the merchant's own AI key. |
| Self-service | Customers can start a return, change their address or reorder from WhatsApp. |
| Plans | Free trial and paid plans as Shopify one-time charges. |

**For the Sendev team (`/ops`)**

- Store directory, per-store controls (plan overrides, kill switches, suspend, data export and redaction)
- Plans & pricing, coupons and sales
- **Message templates**: the only place templates are created; they are submitted to Meta for every connected WhatsApp account, and merchants can only pick approved ones
- **AI usage**: tokens, allowance and estimated cost per store and month
- Platform health, configuration, admins with roles (full, read-only, billing) and an audit log

---

## How it works

```mermaid
flowchart LR
  S[Shopify store] -- webhooks: orders, fulfillments, uninstall, GDPR --> A[Sendev app]
  A -- Admin GraphQL: tags, cancel, discounts, segments --> S
  A -- send template / message --> M[Meta WhatsApp Cloud API]
  M -- replies, delivery and template status webhooks --> A
  M <--> C[Customer's WhatsApp]
  A --- D[(PostgreSQL)]
  A -- AI Command --> AI[Claude API]
  O[Sendev team] -- /ops --> A
```

1. A customer places an order. Shopify sends an `orders/create` webhook to the app.
2. The app queues a WhatsApp message (priority queue with retries, plan limits and quiet handling of duplicates) and sends it through the Cloud API using a Meta-approved template.
3. The customer taps a button. Meta sends the reply to `/webhooks/whatsapp`; the app tags or cancels the order in Shopify and records the outcome.
4. Background jobs in the same process handle reminders, auto-cancel, cart recovery, scheduled campaigns, review requests and the weekly AI digest.

**WhatsApp numbers.** A new store chooses its sender in *Settings → WhatsApp*: its own number, or the platform's shared number (configured in `.env`). Its own number is connected either with the merchant's own Meta app (always available) or with Meta Embedded Signup, which needs Meta Tech Provider approval and `META_EMBEDDED_CONFIG_ID`. When a number is connected, the app submits all templates to that WhatsApp account automatically.

---

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 22 |
| Framework | React Router 7, React 19, Vite |
| Shopify | `@shopify/shopify-app-react-router`, Admin GraphQL API 2026-07, Polaris web components, App Bridge, Checkout UI extension |
| Database | PostgreSQL 16 via Prisma ORM |
| Messaging | Meta WhatsApp Cloud API (Graph API v23.0) |
| AI | Anthropic Claude (platform), merchants may bring Claude, OpenAI or Gemini keys |
| Hosting | Docker, Docker Compose, Caddy |

---

## Branches and environments

| Branch | Environment | Purpose |
|---|---|---|
| `main` | **Production** | What is running for real stores. Only receives tested changes from `staging`. |
| `staging` | **Staging** | Release candidate, tested end to end on a development store before going live. |
| `dev` | **Development** | Integration branch for finished features. |
| `feature/*`, `fix/*` | Local | One branch per change, opened as a pull request into `dev`. |

```
feature/xyz ──PR──▶ dev ──PR──▶ staging ──PR──▶ main ──tag──▶ v1.x.y
```

Releases are tagged on `main` (`v1.0.0`, `v1.1.0`, …) and listed in [CHANGELOG.md](CHANGELOG.md). See [CONTRIBUTING.md](CONTRIBUTING.md) for the full workflow.

Each environment should use its **own** Shopify app, database and `.env`, so testing never touches live stores.

---

## Getting started (local development)

**Requirements:** Node.js 22.18+, Docker Desktop, the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli), a Shopify Partner account with a development store, and a Meta app with WhatsApp (a test number is enough).

```bash
git clone <this repository>
cd <repository folder>
git checkout dev

npm install
cp .env.example .env              # fill in the values; every variable is explained in the file
docker compose up -d db           # local PostgreSQL on 127.0.0.1:5432
npm run setup                     # prisma generate + database migrations

npm run config:link               # link YOUR OWN development Shopify app (create a new one)
npm run dev                       # tunnel + Shopify CLI; installs the app on your dev store
```

Open the app from the development store's admin (**Apps → Sendev**). The admin console is at the tunnel address + `/ops`.

> **Never run `shopify app dev` against the production app.** Always link a separate development app first; otherwise the production app's URLs would be pointed at your laptop.

`npm run dev` runs `scripts/dev-tunnel.mjs`, which opens a Cloudflare tunnel, waits until it resolves, then starts `shopify app dev` with it. Keep the terminal open: webhooks only arrive while it runs. If the tunnel can't be reached, run `npm run dev:check`.

---

## Configuration

All settings come from environment variables. **[`.env.example`](.env.example)** lists every variable with an explanation. The most important ones:

| Variable | Purpose |
|---|---|
| `APP_HOST` | Public host name of the app (production, used by Docker Compose and Caddy) |
| `DATABASE_URL` | PostgreSQL connection (set automatically in Docker Compose) |
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES` | Shopify app credentials |
| `META_APP_ID`, `META_APP_SECRET` | Meta app (webhook registration, Embedded Signup) |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN` | The platform's shared WhatsApp number (permanent System User token) |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Random string Meta uses to verify the webhook |
| `APP_ENCRYPTION_KEY` | Encrypts stored tokens and keys. **Never change it after go-live.** |
| `OPS_PASSWORD`, `OPS_SESSION_SECRET` | Admin console sign-in |
| `ANTHROPIC_API_KEY`, `AI_ANTHROPIC_MODEL` | AI Command |

`.env` files are git-ignored and must never be committed.

---

## Deployment

Production runs with Docker Compose on a Linux server:

| Container | Role |
|---|---|
| `caddy` | HTTPS on ports 80/443 for `APP_HOST`, certificates obtained and renewed automatically |
| `app` | The application; applies database migrations on start, then serves the Shopify app, `/ops`, webhooks and the background jobs |
| `db` | PostgreSQL 16; data in a Docker volume, reachable only from the server |
| `backup` | Daily compressed database dump in `./backups`, kept for 14 days |

```bash
# first install on a fresh Ubuntu server (as root), with deploy/setup-server.sh copied to the server
REPO=git@github.com:<owner>/<repository>.git BRANCH=main sh setup-server.sh

# every update afterwards
cd /opt/sendev && git pull && docker compose --profile prod up -d --build
```

The full guide (server preparation, environment, Shopify and Meta setup, domain change, backups, restore and rollback) is in **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**.

---

## Project structure

```
app/
  routes/              app.*        merchant pages (embedded in Shopify admin)
                       ops.*        admin console
                       webhooks.*   Shopify and Meta webhooks
                       api.v1.*     public API (Bearer key)
  lib/
    whatsapp/          Cloud API client, app templates, template library, send queue,
                       inbox, replies, self-service, consent
    shopify/           Admin API calls (tags, cancel, returns, segments, discounts), reports
    billing/           plans, limits, pricing, coupons
    jobs/              cart recovery, campaigns, reviews, digests, automation rules
    reports/           analytics and the message log
    ai/                AI Command (tool-calling loop, providers, usage)
    core/              settings, encryption, time, shared logic, GDPR redaction
  components/          shared UI (merchant design kit, admin console UI, charts)
  styles/              merchant, admin console and phone-preview styles
extensions/
  whatsapp-opt-in/     checkout opt-in checkbox (Checkout UI extension)
prisma/                database schema and migrations
deploy/                Caddyfile and server setup script
scripts/               development tunnel, template submission, demo data
docs/                  deployment and operations guides
Dockerfile, docker-compose.yml
```

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Local development (tunnel + Shopify CLI) |
| `npm run setup` | Generate the Prisma client and apply migrations |
| `npm run build` / `npm start` | Production build / start the built server |
| `npm run typecheck` | Route types and TypeScript |
| `npm run lint` | ESLint |
| `npm test` | Unit tests |
| `npm run deploy` | Push app configuration, webhooks and extensions to Shopify |
| `npm run whatsapp:templates` | Submit the app's own templates to Meta |
| `npm run demo:seed` / `npm run demo:clear` | Add or remove sample data on a development store |

---

## Quality checks

Every push and pull request runs the CI workflow in [`.github/workflows/ci.yml`](.github/workflows/ci.yml): install, Prisma client generation, type check, lint, unit tests and production build. A pull request should only be merged when CI passes.

---

## Security

- Secrets live only in each environment's `.env`, never in the repository.
- WhatsApp access tokens and merchants' AI keys are encrypted in the database (AES-256-GCM).
- All Shopify and Meta webhooks are signature-verified; the public API uses per-store Bearer keys.
- The admin console has role-based access, optional authenticator codes, an IP allowlist and an audit log.
- GDPR webhooks (customer data request, customer redact, shop redact) are implemented.

Please report security issues privately to the maintainers rather than in a public issue.

---

## Further documentation

| Document | Contents |
|---|---|
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Server setup, environments, updates, backups, restore, rollback |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Running the platform: admin console, WhatsApp and Meta, templates, plans, AI Command |
| [docs/listing/LISTING.md](docs/listing/LISTING.md) | Shopify App Store listing kit: listing text, icon, screenshots, reviewer steps, pre-submit checklist |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Branching, commits, pull requests and releases |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
| [.env.example](.env.example) | Every configuration variable |
