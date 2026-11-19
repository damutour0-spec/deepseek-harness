#!/bin/bash
# 创建 E3 会话（E-01），human admin JWT
set -u
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(grep '^JWT_SECRET=' "$ENVF" | cut -d= -f2-)
BASE=https://eaagp.lcetron.com:4433
TOKEN=$(docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+600, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null)
IDEM="e3-session-$(date +%s)"
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $IDEM" \
  -d '{"tenantId":"tenant-a","orgPositionId":"pos.e3.quality","grantId":"grant.e3.001","purpose":"E3 试点会话","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1","dataScopeRequests":[]}' \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -4
