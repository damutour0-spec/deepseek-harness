#!/bin/bash
# E3-5 撤权终止：记录 READY 会话 → 撤销 grant → 观察会话/Lease 是否终止
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
BASE=https://eaagp.lcetron.com:4433
SID="${1:-ses.1795064390371.163876a4}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null)

echo '=== 撤权前 ==='
q "SELECT session_id||' | status='||status||' | revocation_epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
q "SELECT lease_id||' | status='||status FROM market_lease WHERE session_id='$SID'"
q "SELECT grant_id||' | status='||status||' | epoch='||revocation_epoch FROM market_grant WHERE grant_id='grant.e3.001'"

echo '=== 撤销 grant ==='
curl -sk -X POST "$BASE/api/v1/market/agent-grants/grant.e3.001/revoke" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"tenantId":"tenant-a","reason":"E3-5 撤权终止验证"}' \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -6

echo '=== 等待 20s 后观察 ==='
sleep 20
q "SELECT session_id||' | status='||status||' | revocation_epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
q "SELECT lease_id||' | status='||status FROM market_lease WHERE session_id='$SID'"
q "SELECT grant_id||' | status='||status||' | epoch='||revocation_epoch FROM market_grant WHERE grant_id='grant.e3.001'"
echo '=== outbox 事件 ==='
q "SELECT id||' | '||event_type||' | '||COALESCE(published_at::text,'(未消费)') FROM outbox WHERE aggregate_id='grant.e3.001' ORDER BY created_at DESC LIMIT 3"
