#!/bin/bash
# 创建 node enrollment token（Windows 节点用）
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
echo "=== 创建 enrollment token ==="
curl -s -m 10 -X POST "$BASE/api/v1/enrollment-tokens" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"nodeId":"node.win.1","ttlSeconds":86400}'
echo
echo "=== 验证 token 已入库 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT token, node_id, expires_at, used FROM enrollment_tokens ORDER BY expires_at DESC LIMIT 2" 2>&1 | tail -6
