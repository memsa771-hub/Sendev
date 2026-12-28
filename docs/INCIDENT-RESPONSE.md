# Security incident response

What the Sendev team does when personal data may have been exposed, lost or changed without permission: for example a leaked access token, someone signing in to the server or the admin console who shouldn't, or a lost backup.

## Roles

| Role | Who | Does |
|---|---|---|
| Incident lead | Sendev owner | Decides, informs merchants and Shopify, closes the incident |
| Technical lead | Developer on duty | Finds the cause, contains it, fixes it, collects evidence |

Contact the incident lead at once by phone or WhatsApp, also outside working hours.

## Steps

1. **Report** within one hour of noticing it: what was seen, when, and which stores may be affected. Start an incident note with times.
2. **Contain.** Depending on the case: rotate the leaked credential (Shopify app secret, WhatsApp token, `APP_ENCRYPTION_KEY` holders, `OPS_*` passwords, SSH keys), suspend the affected store or admin account in `/ops`, block the address in the firewall, or stop the app.
3. **Keep evidence.** Save the app, Caddy and `/ops` audit logs (`docker compose --profile prod logs`, Ops → Audit log CSV) before restarting anything.
4. **Assess** which data and which stores were affected, and whether it was seen, changed or lost.
5. **Notify.** Tell each affected merchant without undue delay, and **within 72 hours** of becoming aware of it: what happened, which data, what we did, what they should do. Tell Shopify through the Partner support channel when Shopify data is affected. Merchants inform their customers or authorities where their law requires it; we help them.
6. **Recover.** Fix the cause, restore from the encrypted backup if data was lost (docs/DEPLOYMENT.md), and check that everything works.
7. **Review** within a week: what went wrong, what changes so it doesn't happen again. Keep the incident note for 2 years.

## Prevention we rely on

- HTTPS everywhere; WhatsApp tokens, App secrets and AI keys encrypted in the database; encrypted daily backups.
- Admin console: named accounts with at least 12-character passwords and authenticator codes, roles (full, read-only, billing), sign-in lockout, optional IP allowlist, and an audit log of every action, including viewing a store and exporting data.
- Shopify Admin API tokens expire and can only be used from our server's IP address (Shopify IP allowlist).
- Test data stays in staging, which has its own database, Shopify app and Meta app.
