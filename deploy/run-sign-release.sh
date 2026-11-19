#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
CT=deploy-governance-1
PGPW=$(echo "$PW" | sudo -S grep '^POSTGRES_PASSWORD=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
echo "$PW" | sudo -S docker cp /tmp/seed-sign-release.mjs $CT:/app/seed-sign-release.mjs
echo "$PW" | sudo -S docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  $CT node /app/seed-sign-release.mjs
echo '=== package_release 签名态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | key='||COALESCE(signature_key_id,'-')||' | siglen='||COALESCE(length(signature),0) FROM package_release WHERE id='rel.e3.001'" 2>/dev/null
