#!/bin/bash
# 在容器内运行 E3 seed
set -u
ENVF=/opt/eaagp/deploy/.env.prod
PGPW=$(grep '^POSTGRES_PASSWORD=' "$ENVF" | cut -d= -f2-)
docker cp /tmp/seed-e3-authority.mjs deploy-governance-1:/app/seed.mjs
docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  deploy-governance-1 node /app/seed.mjs 2>&1 | tail -6
