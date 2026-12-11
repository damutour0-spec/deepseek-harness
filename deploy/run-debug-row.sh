#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
CT=deploy-governance-1
PGPW=$(echo "$PW" | sudo -S grep '^POSTGRES_PASSWORD=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')

echo '=== package_release 行 ==='
echo "$PW" | sudo -S docker cp /tmp/debug-release-row.mjs $CT:/app/dbg.mjs
echo "$PW" | sudo -S docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  $CT node /app/dbg.mjs

echo '=== dist 里 signPackageRelease 实现 ==='
echo "$PW" | sudo -S docker exec $CT sh -c "grep -n -A 12 'function signPackageRelease' /app/dist/release-signing.js" | head -20

echo '=== releaseSigningPayload 实现 ==='
echo "$PW" | sudo -S docker exec $CT sh -c "grep -n -A 6 'function releaseSigningPayload' /app/dist/release-signing.js" | head -10
