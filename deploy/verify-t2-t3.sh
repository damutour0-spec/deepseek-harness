#!/bin/bash
# T3+T2 生产验证：迁移生效、回填 E3 资源归属、正例放行、负例 403
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
OWNER='00002018'
OTHER='00001509'

q() {
  # QA P0 C4-1：schema_migrations 的列是 filename；psql 错误不再被 2>/dev/null 吞掉。
  local out rc
  out=$(echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "DB_CHECK_FAILED rc=$rc sql=$1" >&2
    printf '%s\n' "$out" | tr -d '\r' >&2
    return 0
  fi
  printf '%s\n' "$out" | tr -d '\r'
}
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
tok() {
  echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" -e SUB="$1" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: process.env.SUB, iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null | tr -d '\r'
}

echo '=== [1] 迁移校验 ==='
q "SELECT 'schema_migrations has v48: '||count(1) FROM schema_migrations WHERE filename LIKE '%v48%'"
q "SELECT 'owner_user_id column: '||count(1) FROM information_schema.columns WHERE table_name='flt_dsh_resource' AND column_name='owner_user_id'"

echo '=== [2] 回填 E3 资源归属 ==='
q "UPDATE flt_dsh_resource SET owner_user_id='$OWNER' WHERE resource_id='$RID' AND owner_user_id IS NULL" >/dev/null
q "SELECT resource_id||' | owner='||COALESCE(owner_user_id,'(null)') FROM flt_dsh_resource WHERE resource_id='$RID'"

echo '=== [3] 复位 grant 为 ACTIVE（E3 夹具） ==='
q "UPDATE market_grant SET status='ACTIVE', revoked_at=NULL, revoked_by=NULL, revoke_reason=NULL, expires_at=NULL, updated_at=now() WHERE grant_id='grant.e3.001'" >/dev/null
q "SELECT 'grant='||status FROM market_grant WHERE grant_id='grant.e3.001'"

echo '=== [4] 负例：非 owner（00001509）建会话，应 403 ==='
TOKEN_OTHER=$(tok "$OTHER")
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN_OTHER" -H 'content-type: application/json' \
  -H "Idempotency-Key: t2-neg-$(date +%s)" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e3.quality\",\"grantId\":\"grant.e3.001\",\"purpose\":\"T2 负例\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[]}" \
  -o /tmp/t2neg.json -w '  status=%{http_code}\n'
head -c 260 /tmp/t2neg.json; echo

echo '=== [5] 正例：owner（00002018）建会话，应 2xx ==='
TOKEN_OWNER=$(tok "$OWNER")
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN_OWNER" -H 'content-type: application/json' \
  -H "Idempotency-Key: t2-pos-$(date +%s)" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e3.quality\",\"grantId\":\"grant.e3.001\",\"purpose\":\"T2 正例（E3-2 复跑）\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[]}" \
  -o /tmp/t2pos.json -w '  status=%{http_code}\n'
head -c 300 /tmp/t2pos.json; echo
SID=$(python3 -c "import json;print(json.load(open('/tmp/t2pos.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"

echo '=== [6] 等待节点装载并观察状态（最多 60s） ==='
if [ -n "$SID" ]; then
  for i in $(seq 1 6); do
    sleep 10
    st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
    echo "  t+$((i*10))s status=$st"
    [ "$st" = "READY" ] && break
  done
  q "SELECT 'session='||status||' epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
  q "SELECT 'lease='||status FROM market_lease WHERE session_id='$SID'"
fi
