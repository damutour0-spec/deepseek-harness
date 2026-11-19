#!/bin/bash
set -u
ENVF=/opt/eaagp/deploy/.env.prod
PGPW=$(grep '^POSTGRES_PASSWORD=' "$ENVF" | cut -d= -f2-)
docker cp /tmp/debug-manifest.mjs deploy-governance-1:/app/debug.mjs >/dev/null
docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  deploy-governance-1 node /app/debug.mjs 2>&1 | tail -6
