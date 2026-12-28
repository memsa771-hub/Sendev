# Deployment guide

This guide covers running Sendev on a Linux server with Docker Compose: first installation, configuration, Shopify and Meta setup, updates, backups and recovery.

---

## 1. Environments

Use one environment per long-lived branch. Each has its **own server (or folder), database, `.env` and Shopify app**, so tests never reach real stores.

| Environment | Branch | Shopify app | Typical host |
|---|---|---|---|
| Production | `main` | Production app (public listing) | `app.your-domain.com` |
| Staging | `staging` | Separate staging app, installed on development stores | `staging.your-domain.com` |
| Development | `dev` / feature branches | Each developer's own app | Local tunnel |

The WhatsApp number can be shared between staging and production only if you accept that staging messages come from the same number; a separate test number is recommended.

---

## 2. Server requirements

- Ubuntu 22.04 or 24.04 with a public IP address
- 1 vCPU and 2 GB RAM minimum (add 2 GB swap on small servers; the image build needs it), 20 GB disk
- Ports 22, 80 and 443 open
- A domain or sub-domain pointing to the server (A record). Without a domain, `<ip-with-dashes>.sslip.io` works for testing, e.g. `203-0-113-10.sslip.io`.

---

## 3. First installation

As `root` on the server:

```bash
# Optional on small servers: 2 GB swap
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo "/swapfile none swap sw 0 0" >> /etc/fstab

# Copy deploy/setup-server.sh from this repository to the server (e.g. with scp), then:
# install Docker, set up the firewall, clone the repository to /opt/sendev,
# create .env with fresh random secrets, build and start everything.
REPO=git@github.com:<owner>/<repository>.git BRANCH=main sh setup-server.sh
```

The repository is private, so give the server read access first with a GitHub **deploy key**:

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519   # on the server
cat ~/.ssh/id_ed25519.pub                          # add under the repository's Settings → Deploy keys (read-only)
```

Without GitHub access on the server, upload the code to the app folder instead (for example `git archive main | ssh user@server "tar -x -C /var/www/myapp"`) and run the script from there; it uses the uploaded code:

```bash
sudo APP_DIR=/var/www/myapp sh /var/www/myapp/deploy/setup-server.sh
```

`deploy/setup-server.sh` can be run again at any time: it pulls the latest code of the checked-out branch and restarts the containers. An existing `.env` is never overwritten.

When it finishes it prints the app URL and the generated admin console password.

---

## 4. Configure `.env`

The script creates `/opt/sendev/.env` with every secret it can generate (database password, encryption key, webhook verify token, admin console password and session secret). Fill in the rest:

| Variable | Where to find it |
|---|---|
| `APP_HOST` | Your domain, without `https://` |
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` | Shopify Partner Dashboard → the app → *Client credentials* |
| `META_APP_ID`, `META_APP_SECRET` | developers.facebook.com → the app → *App settings → Basic* |
| `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID` | Meta app → *WhatsApp → API Setup* (the production number) |
| `WHATSAPP_ACCESS_TOKEN` | Meta Business Settings → *System users* → generate a token for the app, expiry **Never**, permissions `whatsapp_business_messaging` and `whatsapp_business_management`; the system user needs full control of the app and the WhatsApp account |
| `ANTHROPIC_API_KEY` | Anthropic Console (AI Command) |
| `SUPPORT_EMAIL` | Optional, shown to merchants |

Apply changes:

```bash
cd /opt/sendev
docker compose --profile prod up -d --force-recreate app
```

> `APP_ENCRYPTION_KEY` encrypts tokens stored in the database. **Never change it after go-live**, or stored WhatsApp tokens and merchant AI keys can no longer be read.

---

## 5. Shopify app setup

From a developer machine with the Shopify CLI, on the branch you are deploying:

1. In `shopify.app.toml`, set `application_url` to `https://<APP_HOST>` and `redirect_urls` to `https://<APP_HOST>/auth/callback`, `/auth/shopify/callback` and `/api/auth/callback`.
2. Keep `automatically_update_urls_on_dev = false` in the production configuration.
3. Run `npm run deploy` (`shopify app deploy`). This releases the URLs, webhook subscriptions and the checkout extension.
4. In the Partner Dashboard → *API access*, request **protected customer data** access (name, phone, address). Order webhooks need it.

---

## 6. Meta / WhatsApp setup

1. The production phone number must be registered on the Cloud API in the WhatsApp account used in `.env` (WhatsApp Manager shows it as *Connected*).
2. Add a **payment method** to that WhatsApp account. Without it, Meta refuses business-initiated messages (confirmations, reminders, campaigns).
3. The webhook is configured automatically: on every start the app subscribes Meta's WhatsApp webhook to `https://<APP_HOST>/webhooks/whatsapp` (fields `messages` and `message_template_status_update`). The app log shows `[meta] WhatsApp webhook connected`.
4. In the admin console, open **Templates → Send missing to Meta** and wait for approval. See [OPERATIONS.md](OPERATIONS.md).

---

## 7. Updating

```bash
cd /opt/sendev
git pull
docker compose --profile prod up -d --build
docker compose --profile prod logs -f app      # watch the start; Ctrl+C to leave
```

If `deploy/Caddyfile` changed, also run `docker compose --profile prod up -d --force-recreate caddy`.

Database migrations run automatically when the app container starts (`prisma migrate deploy`). If Shopify configuration changed in the release (scopes, webhooks, extension), also run `npm run deploy` from a developer machine.

### Other sites on the same server

Caddy also serves every file in `deploy/sites/*.caddy`. Put other sites there, one file each, **not** in `deploy/Caddyfile`: updates replace that file, but never touch `deploy/sites`. After a change:

```bash
docker compose --profile prod exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

### Staging on the same server

Staging runs in its own folder with its own `.env`, database, Shopify app and Meta app. Its `.env` has `COMPOSE_PROJECT_NAME=stage_sendev`.

```bash
cd /opt/sendev-staging/SmartOrderConfirmation_Upwork_Faheem
docker compose -p stage_sendev -f docker-compose.yml -f docker-compose.staging.yml up -d --build db app
```

First time only: copy `deploy/sites/staging.caddy.example` to `deploy/sites/staging.caddy` in the production folder and reload Caddy, and allow the port from Docker networks with `ufw allow from 172.16.0.0/12 to any port 3005 proto tcp`.

Shopify settings and webhooks for the staging app: `npx shopify app deploy --config staging`.

---

## 8. Backups and restore

The `backup` container writes one dump a day to `backups/` and keeps 14 days. A dump that fails is tried again after 10 minutes and never replaces a good one (`docker compose --profile prod logs backup`). With `BACKUP_PASSPHRASE` set in `.env` the dumps are encrypted with AES-256 (`sendev-YYYY-MM-DD.sql.gz.enc`); without it they are only compressed (`.sql.gz`) and the log warns. **Keep a copy of the passphrase outside the server**, and copy backups off the server regularly.

Manual backup (encrypted):

```bash
docker compose exec -T db pg_dump -U sendev sendev | gzip | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE > backups/manual-$(date +%F).sql.gz.enc
```

Restore into an **empty** database:

```bash
docker compose --profile prod stop app
docker compose exec -T db psql -U sendev -d postgres -c "DROP DATABASE sendev;" -c "CREATE DATABASE sendev OWNER sendev;"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in backups/sendev-YYYY-MM-DD.sql.gz.enc | gunzip | docker compose exec -T db psql -U sendev sendev
docker compose --profile prod start app
```

(Run the `openssl` commands with `BACKUP_PASSPHRASE` exported in the shell. For an older `.sql.gz` dump, use `gunzip -c file | …`.)

---

## 9. Rollback

Every release is tagged on `main`. To go back:

```bash
cd /opt/sendev
git fetch --tags
git checkout v1.0.0                 # the last good release
docker compose --profile prod up -d --build
```

If the bad release included a database migration, restore the backup taken before the update (section 8). Return to the branch with `git checkout main` once the fix is released.

---

## 10. Changing the domain

1. Point the new domain's A record to the server.
2. Set `APP_HOST` in `.env` and run `docker compose --profile prod up -d --force-recreate` (Caddy obtains the new certificate).
3. Update `application_url` and `redirect_urls` in `shopify.app.toml` and run `npm run deploy`.
4. Restart the app once more; it re-registers the Meta webhook on the new address.

---

## 11. Useful commands

| Task | Command |
|---|---|
| Container status | `docker compose --profile prod ps` |
| App logs | `docker compose --profile prod logs -f app` |
| Restart the app | `docker compose --profile prod restart app` |
| Database shell | `docker compose exec db psql -U sendev sendev` |
| Disk usage | `docker system df` |
| Free old images | `docker image prune -f` |

---

## 12. Server hardening checklist

- Sign in with SSH keys only; disable password login (`PasswordAuthentication no`) and rotate any password that was ever shared.
- Keep the firewall to ports 22, 80 and 443 (the setup script configures `ufw`).
- Install security updates (`unattended-upgrades`).
- Restrict the admin console with `OPS_IP_ALLOWLIST` and use named admin accounts with authenticator codes.
- Store a copy of `.env` in a password manager; it cannot be recreated (encryption key).
