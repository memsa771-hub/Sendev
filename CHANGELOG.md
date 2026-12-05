# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org).

## [1.0.0] — 2026-12-05

First production release.

### Merchant app
- WhatsApp order confirmation for every new order.
- COD verification with Confirm order / Cancel order / Talk to agent buttons, automatic Shopify order tags, reminders and auto-cancel.
- Optional verification code (OTP) for high-risk COD orders.
- Shipping update when the order is fulfilled.
- Abandoned cart recovery in up to three steps with optional single-use discount codes.
- Campaigns to Shopify customer segments, sent now or scheduled.
- Automation rules (order placed, tagged or fulfilled → send a template or add a tag) and VIP tagging.
- Team inbox within WhatsApp's 24-hour window.
- Customer self-service on WhatsApp: start a return, change address, reorder.
- Analytics: WhatsApp funnel, COD outcomes, cart recovery, campaigns, sales and products.
- AI Command on Claude with a monthly allowance per plan, or unlimited with the merchant's own AI key; weekly AI digest on WhatsApp.
- Plans as Shopify one-time charges with a free trial.
- WhatsApp opt-in checkbox at checkout (Checkout UI extension).
- WhatsApp-style interface with selectable color schemes.

### Admin console (`/ops`)
- Store directory and per-store controls, kill switches, suspension, data export and GDPR redaction.
- Plans & pricing, coupons and sales.
- Template management: templates created by the team, submitted to Meta for every WhatsApp account, approved ones offered to merchants.
- AI usage and cost per store and month.
- Named admin accounts with roles, authenticator codes, IP allowlist and audit log.

### Platform
- PostgreSQL with Prisma migrations.
- Docker Compose deployment with automatic HTTPS (Caddy) and daily database backups.
- CI: type check, lint, unit tests and build on every push and pull request.
