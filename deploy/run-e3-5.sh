#!/bin/bash
# E3-5 完整重测：恢复 grant → 建会话至 READY → 撤权 → 验证级联终止
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null)

echo '=== [1] 恢复 grant 为 ACTIVE（E3 夹具复位） ==='
q "UPDATE market_grant SET status='ACTIVE', revoked_at=NULL, revoked_by=NULL, revoke_reason=NULL, expires_at=NULL, updated_at=now() WHERE grant_id='grant.e3.001'" >/dev/null
q "SELECT grant_id||' | status='||status||' | epoch='||revocation_epoch FROM market_grant WHERE grant_id='grant.e3.001'"

echo '=== [2] 建会话 ==='
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: e3-5-$(date +%s)" \
  -d '{"tenantId":"tenant-a","orgPositionId":"pos.e3.quality","grantId":"grant.e3.001","purpose":"E3-5 撤权终止","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1","dataScopeRequests":[]}' \
  -o /tmp/s5.json -w 'status=%{http_code}\n'
SID=$(python3 -c "import json;print(json.load(open('/tmp/s5.json')).get('sessionId',''))" 2>/dev/null)
[ -z "$SID" ] && { echo 'NO_SESSION'; head -2 /tmp/s5.json; exit 1; }
echo "SID=$SID"

echo '=== [3] 等待 READY（最多 90s） ==='
for i in $(seq 1 9); do
  sleep 10
  st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
  echo "  t+$((i*10))s session=$st"
  [ "$st" = "READY" ] && break
done

echo '=== [4] 撤权前快照 ==='
q "SELECT 'session='||status||' epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||status FROM market_lease WHERE session_id='$SID'"

echo '=== [5] 撤销 grant ==='
curl -sk -X POST "$BASE/api/v1/market/agent-grants/grant.e3.001/revoke" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"tenantId":"tenant-a","reason":"E3-5 撤权即终止验证"}' -o /tmp/r5.json -w 'status=%{http_code}\n'

echo '=== [6] 撤权后快照 ==='
q "SELECT 'grant='||status||' epoch='||revocation_epoch FROM market_grant WHERE grant_id='grant.e3.001'"
q "SELECT 'session='||status||' epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||status||' epoch='||revocation_epoch FROM market_lease WHERE session_id='$SID'"

echo '=== [7] 终止后再拉 Manifest 应被拒 ==='
echo "$PW" | sudo -S docker exec $CT node -e "
const https=require('https');
" 2>/dev/null
CERT=/opt/eaagp/secrets/mtls/node.win.1.pem
KEY=/opt/eaagp/secrets/mtls/node.win.1.key
CA=/opt/eaagp/secrets/mtls/server-ca.pem
curl -sk "$BASE/api/v1/market/sessions/$SID/manifest" --cert "$CERT" --key "$KEY" --cacert "$CA" -w '\nstatus=%{http_code}\n' 2>&1 | tail -2

echo '=== [8] outbox 投递状态 ==='
q "SELECT event_type||' | status='||status||' | retries='||retry_count||' | sent_at='||COALESCE(sent_at::text,'(null)') FROM outbox_events WHERE aggregate_id='grant.e3.001' ORDER BY created_at DESC LIMIT 2"
