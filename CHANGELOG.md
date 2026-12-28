# Changelog

All notable changes to this project are documented here. Versions follow [Semantic Versioning](https://semver.org).

## [1.5.3] — 2026-12-28

For the Shopify data protection questions.

### Added
- **Encrypted backups.** With `BACKUP_PASSPHRASE` in `.env`, the daily database backups are encrypted with AES-256. Restore steps are in docs/DEPLOYMENT.md.
- **Data processing terms for merchants** on the privacy page: what Sendev may do with customers' data, staff access, and a 72-hour notice after a security incident.
- **Security incident response policy**: docs/INCIDENT-RESPONSE.md.
- `robots.txt`, so search engines skip the app's private pages.

## [1.5.2] — 2026-12-28

### Changed
- **The connection form is back.** Until Connect with Meta is set up (META_EMBEDDED_CONFIG_ID), a store can connect its own number in Settings → WhatsApp with Phone number ID, WhatsApp Business Account ID, access token and App secret, or use Sendev's shared number. This is how it worked in 1.4.1.

## [1.5.1] — 2026-12-21

Server setup only; the app itself is unchanged.

### Added
- **Staging** at stagewa.sendev.org, next to production on the same server: `docker-compose.staging.yml` and `shopify.app.staging.toml`.

### Fixed
- **Updating the app no longer removes other sites from Caddy.** Each other site (sendev.org, staging) now has its own file in `deploy/sites` on the server, which updates don't touch. Before this, updating the Caddyfile dropped the sendev.org website.

## [1.5.0] — 2026-12-21

Connecting WhatsApp is one click for every store. No IDs, tokens or secrets are typed into the app any more.

### Changed
- **Stores start on Sendev's shared number** with one button in Settings → WhatsApp. "Connect with Meta" for the store's own number appears by itself once META_EMBEDDED_CONFIG_ID is set.
- The dashboard setup steps, AI Command answers, README, operations guide and App Store listing text match this.
- Caddy serves HTTP/1.1 and HTTP/2 only. HTTP/3 (QUIC) towards visitors is a Cloudflare setting; see docs/OPERATIONS.md.

### Removed
- **The manual connection form** (Phone number ID, WhatsApp Business Account ID, access token, App secret).

## [1.4.1] — 2026-12-19

### Fixed
- **Campaigns and cart reminders reach customers whose phone is only on their address.** Many COD customers have no phone on their Shopify profile, only on the shipping address; they were left out even after tapping "Yes, send offers". The address phone is now used, and our opt-in log decides.
- **"Yes, send offers" and STOP now show in Shopify for these customers.** Shopify stores the WhatsApp offers status on the customer's phone, so a customer without one first gets the number they messaged from.
- Embedded Signup launch code matches Meta's v4 (v2/v3 were retired on 15 October 2026).
- Typing or pasting into the connection form (for example the WhatsApp Business Account ID) could show "We couldn't load this page".
- Pages no longer show "refused to connect" while the app restarts during an update; requests wait up to 30 seconds instead.

## [1.4.0] — 2026-12-19

Customers can sign up for offers on WhatsApp, merchants can stop a campaign while it sends, and connecting WhatsApp is one click once Meta Embedded Signup is configured.

### Added
- **"Yes, send offers" question.** After a customer confirms a COD order, they are asked once whether they want offers on WhatsApp ("Yes, send offers" / "No thanks"). Yes logs the opt-in and sets the customer's WhatsApp marketing to Subscribed in Shopify. Can be switched off in Orders & COD.
- **START keyword.** A customer who replied STOP can reply START to get offers again. Customers who never said STOP get the Yes/No question instead.
- **Stop campaign.** A campaign that is sending can be stopped; messages not yet sent are cancelled, sent ones stay. The campaign shows as Stopped.
- **"Stop promotions" button** is added by default to new marketing templates in Ops.
- **Inbox follow-up templates** now show in the message log.

### Changed
- **One-click connect.** When META_EMBEDDED_CONFIG_ID is set, Settings → WhatsApp shows only "Connect with Meta"; the manual fields are shown only while Embedded Signup isn't configured. Clear message when the Meta pop-up is blocked or the signup isn't finished.
- **STOP** also cancels queued campaign, cart and marketing-rule messages for that number.
- **Marketing consent** is checked for the phone number actually messaged.
- COD rate wording says it is out of COD orders with a result.

### Fixed
- The Cost-saving text said campaigns wait; only cart reminders and review requests do.
- No shipped message is sent when the confirmation failed because the phone number is invalid.
- A failing campaign could no longer overwrite a stopped one.

## [1.3.0] — 2026-12-17

Fixes from the third QA report (16 December 2026) and a full review of the app. Merchants now connect their own WhatsApp number first.

### Added
- **Connect your own Meta app.** Settings → WhatsApp takes the store's Phone number ID, WhatsApp Business Account ID, access token and App secret, checks them with Meta, registers the number and sets up the webhook. Replies are verified with the store's own App secret. "Connect with Meta" (Embedded Signup) is offered as well once it is configured.
- **Thank-you reply** after a customer confirms can be switched off in Orders & COD.
- **Pages update by themselves** when messages or replies arrive, and reconnect after a short outage instead of showing an error page.

### Changed
- **New stores choose their sender**: their own number, or Sendev's shared number as a quick start. Stores already on the shared number stay on it.
- **Setup checklist** shows only steps the merchant can take and says what each is good for.
- **"Developer" is now "API access (optional)"** and says what an API key is for.
- **Same plan bought again** adds to the remaining days and messages. Changing plans asks for confirmation first.
- **Delivery mode** is Normal or Cost-saving ("High" had no effect any more).
- **Auto-cancel** counts from the first message the customer got, not from when it was queued.

### Removed
- **Send test message.** To try the app, place a test order with your own phone number.

### Fixed
- Uninstalling no longer removes the time left on a paid plan; a reinstall continues it.
- Saved settings in dropdowns were shown as the first option after opening a page directly (for example "No reminders" while one reminder was set).
- The dashboard said WhatsApp was still checking the messages although all were approved.
- Late button taps (after a reminder, an auto-cancel or a cancellation in Shopify) get the right answer and never undo a shipped or cancelled order.
- Tagging or cancelling an order is tried again when Shopify doesn't answer.
- Cart reminders stop when the customer buys, changes phone number or replies STOP.
- A campaign interrupted by a restart continues where it stopped, without sending twice.
- Phone numbers from Mexico, Argentina and Brazil are matched in both ways WhatsApp writes them.
- Uninstall and GDPR webhooks work after the store's access token has been revoked.
- Money is shown in the store's currency; Inbox times in the store's time zone.
- Offer sign-ups show the order number (#1001) instead of an internal ID.
- Reports count returning customers and refunds correctly.

### Operations
- The admin console sees visitors' real addresses behind Cloudflare (allowlist and sign-in lockout). `OPS_TRUSTED_PROXIES` stays 1.
- A failed database backup is retried and never replaces a good one. Container logs are limited in size; the app has a health check.
- Message content is kept for 90 days at most, as the privacy policy says.

### Database
- Migration `20261217100000_own_number_and_fixes` adds columns for the above and fills them for existing messages. Runs automatically on start.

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
