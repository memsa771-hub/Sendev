# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org).

## [1.2.0] — 2026-12-14

### Removed
- **Verification codes (OTP) for high-risk COD orders.** Meta doesn't allow this account to create verification-code messages, so the feature could never send. Removed from Orders & COD, plans, message templates, Ops and AI Command. High-risk COD orders get the normal Confirm / Cancel / Talk to agent buttons, like every COD order.

### Database
- Migration `20261214100000_remove_cod_otp` drops `ShopSettings.codOtpHighRisk` and `Message.riskCheck`, and cancels any code that was still waiting to send. Runs automatically on start.

## [1.1.0] — 2026-12-14

Ready for Shopify App Store review.

### Added
- **New app icon** (green tag with a check) in the listing kit, the favicon and the public pages.
- **Public home page** at `/` and **privacy policy** at `/privacy`, both with a footer linking each other.
- **Listing kit** in `docs/listing/LISTING.md`: listing text, pricing, screenshots to take, protected customer data answers, reviewer test steps and a pre-submit checklist.

### Changed
- **Install only from Shopify.** The home page no longer asks for a store domain; `/auth/login` sends visitors to the home page.
- **Billing uses test charges on development stores** (the kind Shopify reviewers use). Live stores are charged normally.
- **Uninstall ends the paid plan.** A reinstall starts on Free; the install date stays, so the free trial isn't given twice.
- **WhatsApp settings** show a one-step "Start sending" (the app's shared number) until Meta's Embedded Signup is configured, instead of a disabled button.
- **Admin language** stays left-to-right until Arabic and Urdu are fully translated.
- App URL is now `https://whatsapp.sendev.org`.
- `deploy/setup-server.sh` can install from code already uploaded to the app folder (no git needed).

### Removed
- Ops: recording a payment made outside Shopify. Charges go through Shopify Billing only.

## [1.0.2] — 2026-12-11

Fixes from the second QA report (Smart WA Automation report).

### Fixed
- **Campaigns failed with "Field 'nodes' doesn't exist".** Segment members are now read the way Shopify returns them. A campaign that failed without sending anything can be tried again from its page.
- **Message log filters.** Read, Sent and Delivered show messages the customer hasn't answered yet. New chips: Confirmed, Cancelled (customer cancelled or order auto-cancelled) and Talk to agent. Messages the app didn't send are now under "Not sent".
- **Dashboard updates by itself.** It refreshes every 10 seconds while open, and the message log has a Refresh button. Meta phone and template lookups are cached for a minute.
- **Resend buttons** are dark with white text.

### Improved
- **Orders & COD → Extra protection** explains how the WhatsApp code works (the customer replies with the code in the same chat; nothing at checkout) and says why codes aren't sent yet (plan, or WhatsApp hasn't approved the code message).
- **Automations** shows each rule's result for the last 30 days and why messages weren't sent (for example, the customer hasn't signed up for offers).
- **Analytics** explains every score under the product comparison and WhatsApp health charts.
- **WhatsApp Flows**: Meta's "integrity requirements" error is shown in plain words; the chat menu keeps working.

## [1.0.1] — 2026-12-07

Fixes from the QA findings report of 6 December 2026.

### Fixed
- **WhatsApp account problems are no longer silent (BUG-04).** Meta's error code is stored with each failed message. Account-level errors (billing/payment, restricted account, number not registered, revoked token) hold sending from that number instead of failing every message, show a banner on the merchant Dashboard and an alert in Ops → Shops & health, and clear automatically when Meta delivers a message again.
- **Delivery and failure rates (BUG-01).** "Sent" now counts every message Meta accepted, including ones it reported as failed later, so delivery can't be overstated and failed % never passes 100%. Applies to Analytics, campaigns, the daily chart, Ops health and AI Command.
- **One COD confirmation rate (BUG-02).** Dashboard, Analytics, Ops and AI Command all use confirmed ÷ COD orders with an answer; orders still waiting are shown separately.
- **Automation rules (BUG-03).** No template is preselected, and adding an offer (marketing) template on every order asks for confirmation first.
- **Out-of-order status reports (BUG-05).** A late "failed" report no longer overwrites a delivered or read message.
- **Prices (BUG-06).** Shown as "$8.50", not "$8.5", on the merchant Plan page and in Ops.
- **Discount code (OBS-07).** A rejected code stays in the field so it can be corrected.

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
