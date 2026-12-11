#!/bin/bash
# 验证 Connector Studio 修复：draftId 作为 connector key + 自动创建
set -u
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(grep '^JWT_SECRET=' "$ENVF" | cut -d= -f2-)
BASE="https://eaagp.lcetron.com:4433"
TOKEN=$(docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+600, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null)
H="Authorization: Bearer $TOKEN"
TS=$(date +%s)

echo "=== 1. 建资产（connector）==="
curl -s -m 10 -X POST "$BASE/api/v1/assets" -H "$H" -H 'content-type: application/json' \
  -d "{\"id\":\"connector.e2e.$TS\",\"kind\":\"connector\",\"name\":\"E2E Connector\"}" -o /tmp/a.json -w 'status=%{http_code}\n'
cat /tmp/a.json | head -c 150; echo

echo "=== 2. 建草稿 ==="
DRAFT=$(curl -s -m 10 -X POST "$BASE/api/v1/assets/connector.e2e.$TS/drafts" -H "$H" -H 'content-type: application/json' \
  -d '{"content":{"schema":{"type":"postgresql","host":"","port":5432,"database":"","username":"","displayName":"E2E"}},"baseRevision":null}' | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
echo "draftId=$DRAFT"

echo "=== 3. GET connectors/{draftId}（新建前应 404）==="
curl -s -m 10 "$BASE/api/v1/connectors/$DRAFT" -H "$H" -o /tmp/g1.json -w 'status=%{http_code}\n'
cat /tmp/g1.json | head -c 120; echo

echo "=== 4. POST connectors（带 draftId）==="
curl -s -m 10 -X POST "$BASE/api/v1/connectors" -H "$H" -H 'content-type: application/json' \
  -d "{\"name\":\"E2E Connector\",\"type\":\"postgresql\",\"draftId\":\"$DRAFT\",\"databaseConfig\":{\"host\":\"10.0.0.1\",\"port\":5432,\"database\":\"db\",\"username\":\"u\"}}" -o /tmp/c.json -w 'status=%{http_code}\n'
cat /tmp/c.json | head -c 200; echo

echo "=== 5. GET connectors/{draftId}（创建后应 200）==="
curl -s -m 10 "$BASE/api/v1/connectors/$DRAFT" -H "$H" -o /tmp/g2.json -w 'status=%{http_code}\n'
cat /tmp/g2.json | head -c 300; echo
