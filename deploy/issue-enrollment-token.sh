#!/bin/bash
# 为 node.win.1 重新签发 enrollment token（修复 TOKEN_EXPIRED）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 旧令牌状态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT token||' | node='||COALESCE(node_id,'-')||' | used='||used||' | expires='||expires_at::text FROM enrollment_tokens WHERE node_id='node.win.1' ORDER BY expires_at DESC LIMIT 3" 2>/dev/null

echo '=== 签发新令牌（绑定 node.win.1，TTL 30 天） ==='
curl -sk -X POST "$BASE/api/v1/enrollment-tokens" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"nodeId":"node.win.1","tenantId":"tenant-a","ttlSeconds":2592000}' \
  -o /tmp/enr.json -w '  status=%{http_code}\n'
cat /tmp/enr.json; echo

echo '=== 节点当前 enrollment 状态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | status='||status||' | tenant='||tenant_id||' | cert='||COALESCE(left(certificate_fingerprint,20),'-') FROM node WHERE id='node.win.1'" 2>/dev/null
