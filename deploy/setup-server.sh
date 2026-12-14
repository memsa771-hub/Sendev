#!/bin/sh
# First-time server setup and updates (Ubuntu). Run as root on the server:
#   REPO=<git URL of this repository> BRANCH=main sh setup-server.sh
# Safe to run again: it pulls the latest code of the checked-out branch and restarts the containers;
# an existing .env is never overwritten. See docs/DEPLOYMENT.md.
set -eu

APP_DIR=${APP_DIR:-/opt/sendev}
BRANCH=${BRANCH:-main}

# Tools
if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y git curl
fi
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi

# Firewall: only SSH and web. (The database is bound to 127.0.0.1 and never exposed.)
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw --force enable >/dev/null
fi

# Code
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
elif [ -f "$APP_DIR/docker-compose.yml" ]; then
  echo "Using the code already in $APP_DIR (uploaded without git)."
else
  if [ -z "${REPO:-}" ]; then echo "Set REPO to the repository's git URL, or upload the code to $APP_DIR first."; exit 1; fi
  git clone --branch "$BRANCH" "$REPO" "$APP_DIR"
fi
cd "$APP_DIR"

# .env: created once with fresh secrets; Shopify / Meta values are filled in by hand afterwards.
if [ ! -f .env ]; then
  IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
  rand() { head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
  OPS_PW=$(rand 20)
  cat > .env <<EOF
# Server
APP_HOST=$(echo "$IP" | tr . -).sslip.io
POSTGRES_PASSWORD=$(rand 40)

# Shopify (Partner Dashboard > Apps > Sendev > Client credentials)
SHOPIFY_API_KEY=
SHOPIFY_API_SECRET=
SCOPES=read_orders,write_orders,read_fulfillments,read_customers,write_customers,write_discounts,read_products,read_returns,write_returns

# Meta / WhatsApp
META_APP_ID=
META_APP_SECRET=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_BUSINESS_ACCOUNT_ID=
WHATSAPP_ACCESS_TOKEN=
WHATSAPP_WEBHOOK_VERIFY_TOKEN=$(rand 32)
META_EMBEDDED_CONFIG_ID=

# Security (never change APP_ENCRYPTION_KEY after go-live)
APP_ENCRYPTION_KEY=$(rand 48)

# Ops console (/ops)
OPS_PASSWORD=$OPS_PW
OPS_READONLY_PASSWORD=
OPS_SESSION_SECRET=$(rand 48)
OPS_IP_ALLOWLIST=
OPS_TRUSTED_PROXIES=1

# Optional
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GEMINI_API_KEY=
AI_FREE_PROVIDER=
SUPPORT_EMAIL=
EOF
  chmod 600 .env
  echo "Created $APP_DIR/.env. Ops console password: $OPS_PW (change it in .env any time)."
fi

docker compose --profile prod up -d --build
docker compose --profile prod ps
echo "App: https://$(grep '^APP_HOST=' .env | cut -d= -f2)"
