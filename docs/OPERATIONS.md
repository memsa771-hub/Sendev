# Operations guide

How the Sendev team runs the platform day to day: the admin console, WhatsApp numbers and message templates, plans and AI Command.

---

## 1. Admin console (`/ops`)

Open `https://<APP_HOST>/ops`. Sign in with `OPS_PASSWORD` (full access) or `OPS_READONLY_PASSWORD` (read-only), or with a named admin account created under **Admins**.

| Section | Use it for |
|---|---|
| **Shops & health** | All installed stores, plan, WhatsApp status, failed messages, platform job health |
| **Shop page** | One store: plan override, kill switches (confirmations, cart, campaigns, AI, self-service), suspend, cart timing, data export, redaction, "view as" summary |
| **Billing** | Revenue from plan purchases, plans ending soon, manual plan changes and extensions |
| **Plans & pricing** | Price, length, messages, inbox seats, **AI tokens per month** and features of every plan; coupons and platform-wide sales |
| **AI usage** | AI Command tokens, allowance and estimated cost per store, per month |
| **Templates** | Create WhatsApp templates and follow Meta's review for every account |
| **Configuration** | Platform defaults (reminder options, cart timing, rule waits), retention, banner |
| **Admins** | Named accounts and roles: full, read-only, billing |
| **Audit log** | Every admin action, exportable as CSV |

Roles: **full** can change everything; **read-only** can view (no exports of customer data); **billing** sees billing pages only.

---

## 2. WhatsApp numbers

| Mode | Who sends | Who pays Meta | How |
|---|---|---|---|
| **Shared number** | The platform's number from `.env` | The platform's WhatsApp account | *Settings → WhatsApp → Use Sendev's shared number* |
| **Store's own number** | The merchant's number and display name | The merchant | *Settings → WhatsApp*: the merchant's own Meta app (Phone number ID, WhatsApp Business Account ID, permanent access token, App secret), or *Connect with Meta* (Embedded Signup) |

New stores send nothing until they choose one of the two. Stores that were already on the shared number stay on it.

With a merchant's own Meta app, the app checks the four values with Meta, registers the number and points that WhatsApp account's webhook to us; replies are verified with the merchant's App secret. The *Connect with Meta* button appears only when `META_EMBEDDED_CONFIG_ID` is set, which requires the Meta app to be approved as a **Tech Provider** (business verification + app review for `whatsapp_business_management` and `whatsapp_business_messaging`). When a store connects its number, the app submits the app templates and the template library to that WhatsApp account automatically.

Keep an eye on the shared number's **quality rating** (Shops & health). Campaigns are held automatically while the rating is low.

---

## 3. Message templates

Meta must approve every template before it can be used for the first message to a customer. Merchants cannot create or edit templates; the Sendev team manages them in **Templates**.

### App messages
The app's own messages (order confirmation, COD verification in three styles, shipping update, cart reminders, review request, follow-up, weekly digest) are defined in `app/lib/whatsapp/templates.ts`. **Send missing to Meta** submits any that an account doesn't have yet; the table shows each template's status per account.

### Template library
Templates for **Campaigns** and **Automations**:

1. **Templates → New template**: name, type (*Offer* = marketing, *Update* = utility), language, message with `{{1}}`, `{{2}}` … variables, optional quick-reply buttons and footer. A live phone preview is shown.
2. For each variable, choose what fills it: customer's first name, store name, store link, order number (automations only), or text the merchant types when using the template.
3. **Create and send to Meta** submits it to every connected WhatsApp account.
4. Once approved on the account a store sends from, and switched to **Visible**, merchants can pick it.

Meta's rules are checked before submitting: variables numbered without gaps, not at the start or end, text between variables, at most 3 buttons of 25 characters, **no emojis or symbols in buttons**, footer up to 60 characters.

**Refresh statuses** pulls the latest review status from Meta; Meta also reports changes to the app automatically.

---

## 4. Plans and limits

Plans are Shopify one-time charges that last a set number of days. Each plan defines:

| Setting | Effect |
|---|---|
| Messages | WhatsApp messages per plan period (empty = unlimited) |
| Inbox seats | Team members who can reply in the inbox |
| AI tokens / month | AI Command allowance on the platform's key, renewing on the 1st of each month (empty = unlimited, about 15,000 tokens per question) |
| Features | Cart recovery, automations, self-service, campaigns, audit export, advanced analytics, weekly AI digest |

Change them in **Plans & pricing**. For a single store, use the store's **Plan & billing** tab (plan override, message limit, seats, extra features, discount, AI allowance).

---

## 5. AI Command

- Runs on Claude with `ANTHROPIC_API_KEY`; the model is `AI_ANTHROPIC_MODEL` (default `claude-haiku-4-5`; `claude-haiku-5-5` costs about a tenth).
- Each question is a short tool-calling loop over the store's own data; the model can never read another store's data.
- Usage is counted per store per calendar month against the plan's allowance. When it is used up the merchant is told when it renews, and can upgrade or add their own key.
- A merchant's own Claude, OpenAI or Gemini key is used instead of the platform's, without a limit; it is stored encrypted.
- **AI usage** shows tokens, allowance, number of questions and the estimated cost per store; previous months are available.

---

## 6. Routine checks

| How often | Check |
|---|---|
| Daily | *Shops & health*: failed messages, job health, quality rating |
| Weekly | *Templates*: rejected or paused templates; *AI usage*: stores near their limit |
| Monthly | *Billing*: plans ending; server disk space; a copy of the latest backup stored off the server |
| Each release | Test on staging with a development store before merging to `main` |

---

## 7. Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| No WhatsApp message for a new order | Template not approved, no payment method on the WhatsApp account, store plan ended, or confirmations switched off | Check Templates, Meta billing, the store's plan and its kill switches; the message log shows the error |
| Customer replies don't arrive | Meta webhook not connected | Restart the app and look for `[meta] WhatsApp webhook connected` in the log |
| Order webhooks missing | Store never opened the app after install, or protected customer data not approved | Open the app once from the store's admin; check Partner Dashboard → API access |
| AI Command says the allowance is used up | Monthly limit reached | Raise the store's allowance or the plan's in Ops, or the merchant adds their own key |
| Template rejected | Meta's review | The reason is shown under the template; adjust the wording and create it again |
| Chrome shows "might be temporarily down" or `ERR_QUIC_PROTOCOL_ERROR` | The visitor's network breaks HTTP/3 (QUIC), which Cloudflare offers by default. Cloudflare dashboard → the domain → **Speed → Settings → Protocol Optimization → HTTP/3 (with QUIC): Off**. Caddy already serves HTTP/2 only |
