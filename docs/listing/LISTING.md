# Shopify App Store submission kit

Everything to paste into **Partner Dashboard → Apps → Sendev → Distribution → Shopify App Store listing**, plus the review notes. Production URL: `https://whatsapp.sendev.org`.

---

## 1. App basics

| Field | Value |
|---|---|
| App name | Sendev: Smart WA Automation |
| App icon | `docs/listing/app-icon-1200.png` (1200 × 1200 PNG) |
| App URL | `https://whatsapp.sendev.org` |
| Privacy policy URL | `https://whatsapp.sendev.org/privacy` |
| Support email | *(to be provided; also set as `SUPPORT_EMAIL` on the server)* |
| Category | Store management → Notifications (or Orders and shipping → Order tracking) |
| Languages | English |
| Works with | Shopify Flow: no · Checkout: yes (WhatsApp opt-in checkbox, Shopify Plus checkouts only) |

## 2. Listing text

No prices, plan names, statistics or guarantees in these fields; Shopify rejects them.

**App introduction (max 100 characters)**
> Confirm cash-on-delivery orders on WhatsApp before you ship, and keep customers informed.

**App details (max 500 characters)**
> Sendev sends order messages on WhatsApp through Meta's official Cloud API. Cash-on-delivery customers confirm or cancel with one tap, and the Shopify order is tagged for you. Orders nobody confirms can be cancelled automatically, so you don't ship parcels that get refused. Customers hear from you when the order ships. Shoppers who signed up for offers can get cart reminders and campaigns. Connect your own WhatsApp number, or start on our shared one. Replies arrive in an inbox inside Shopify.

**Features (max 5, 80 characters each)**
1. One-tap WhatsApp confirmation for cash-on-delivery orders
2. Orders tagged or cancelled in Shopify from the customer's reply
3. Reminders and auto-cancel for COD orders nobody confirms
4. Cart reminders and campaigns for customers who signed up for offers
5. Team inbox for customer replies, with your own WhatsApp number

**App card subtitle**
> Confirm COD orders on WhatsApp before you ship

**Search terms (max 5):** whatsapp, cash on delivery, order confirmation, abandoned cart, cod verification

## 3. Pricing (must match the in-app plans exactly)

Billing: Shopify one-time app charges through the Billing API. Each plan lasts a fixed period and does not renew automatically. With the store's own number, WhatsApp message fees are billed by Meta separately.

| Plan | Price | Length | Messages | Includes |
|---|---|---|---|---|
| Free | Free | 7 days | 50 | Order confirmation, COD verification, auto-cancel, shipping updates, message log, inbox, AI Command (about 10 questions) |
| Basic | $5 one-time | 30 days | 1,500 | + cart recovery, COD reminders, automation rules |
| Standard | $10 one-time | 30 days | 5,000 | + self-service, review requests, campaigns, audit export, 5 inbox seats |
| Business | $25 one-time | 90 days | Unlimited | + advanced analytics, weekly AI digest, unlimited seats |

## 4. Screenshots (1600 × 900, 3–6 images, no browser frame, personal data or prices)

1. Dashboard
2. Orders & COD with the message preview
3. Cart recovery
4. Create campaign
5. Analytics: WhatsApp & COD
6. Customer self-service

Plus one 1600 × 900 feature image. Use a development store with test customers only.

## 5. Protected customer data request (Partner Dashboard → API access)

Level 2 fields: **name, phone, address**.

| Question | Answer |
|---|---|
| Why do you need it? | To send WhatsApp messages about the customer's own order (confirmation, COD verification, shipping update) to the phone number on the order, address the customer by first name, and let customers correct their shipping address from WhatsApp. |
| Minimum data | Only name, phone, city and, for address changes, the shipping address. |
| Consent | Order messages are transactional. Marketing (cart reminders, campaigns) is only sent to customers whose Shopify WhatsApp marketing consent is "subscribed"; STOP unsubscribes them. |
| Retention | Message text removed after 90 days; all store data deleted 48 hours after uninstall (shop/redact); customer data deleted on customers/redact. |
| Encryption | HTTPS in transit; WhatsApp access tokens, Meta App secrets and AI keys encrypted at rest (AES-256-GCM). |
| Staff access | Limited to the Sendev team through a role-based admin console with an audit log. |

## 6. Testing instructions for the reviewer

> 1. Install the app on your development store. It opens on the Dashboard; a development store has every feature without a charge.
> 2. Open **Settings → WhatsApp** and press **Use Sendev's shared number**. No Meta account is needed for the review: messages then arrive from "Sendev". (Merchants normally connect their own number on the same page.)
> 3. Place a test order with **Cash on delivery** (manual payment) and a customer phone number in international format (for example +1 555 123 4567, a number with WhatsApp). The customer receives a confirmation with Confirm order / Cancel order / Talk to agent. Tap **Confirm order**: within seconds the order gets the tag *Confirmed* in Shopify and the Dashboard message log shows the reply.
> 4. **Orders & COD** shows the COD settings; **Campaigns**, **Automations**, **Analytics**, **Inbox** and **AI Command** can be opened from the app menu.
> 5. Plans can be bought from **Settings → Plan & billing** (test charges on development stores).
>
> A screencast of the full flow is attached: *(link to be added)*.

## 7. Before submitting

- [ ] Protected customer data request approved (section 5)
- [ ] `SUPPORT_EMAIL` set on the server and in the listing
- [ ] Screenshots and screencast recorded on the production URL
- [ ] Distribution set to **Public** (cannot be changed later)
- [ ] App installs, opens and uninstalls cleanly on a fresh development store
