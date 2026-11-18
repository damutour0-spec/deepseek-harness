#!/bin/bash
set -e
cd /opt/eaagp/deploy
PG=$(openssl rand -hex 24)
JWT=$(openssl rand -hex 32)
cat > .env.prod <<EOF
POSTGRES_PASSWORD=$PG
JWT_SECRET=$JWT
SERVICE_TENANT_ID=default
WECOM_CORP_ID=
WECOM_CORP_SECRET=
WECOM_AGENT_ID=
AUTH_REDIRECT_URI=https://eaagp.lcetron.com:4433/auth/wecom/callback
EOF
chmod 600 .env.prod
echo ENV_OK
grep -cE '^POSTGRES_PASSWORD=.{20,}' .env.prod
grep -cE '^JWT_SECRET=.{30,}' .env.prod
grep '^AUTH_REDIRECT_URI=' .env.prod
