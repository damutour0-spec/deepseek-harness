#!/bin/bash
# 一期闭环部署验证：v52 索引 + E-01 header 幂等 + 会话决策 + OBS
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
TS=$(date +%s)
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 1) v52 索引 ==='
q "SELECT string_agg(indexname, ', ' ORDER BY indexname) FROM pg_indexes WHERE tablename='authorization_decisions' AND indexname LIKE 'idx_authz%'"
echo '--- 启动日志 ---'
echo "$PW" | sudo -S docker logs --tail 80 deploy-governance-1 2>&1 | grep -iE "migrate|v52" | tail -3

echo '=== 2) E-01 header 幂等 ==='
K="p1c-hdr-$TS"
P="{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"一期闭环验证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}"
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $K" -d "$P" -D "$WORK/h1.txt" -o "$WORK/s1.json" -w '  first=%{http_code}\n'
SID=$(python3 -c "import json;print(json.load(open('$WORK/s1.json')).get('sessionId',''))" 2>/dev/null)
grep -iE 'location|idempotent-replay' "$WORK/h1.txt" || true
echo "  sessionId=$SID"
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $K" -d "$P" -D "$WORK/h2.txt" -o "$WORK/s2.json" -w '  replay=%{http_code}\n'
grep -iE 'location|idempotent-replay' "$WORK/h2.txt" || true
P2="{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"异载荷\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}"
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $K" -d "$P2" -o "$WORK/s3.json" -w '  diff_payload=%{http_code}\n'
head -c 200 "$WORK/s3.json"; echo

echo '=== 3) 决策行 + OBS 第 4 项 ==='
q "SELECT 'decision='||decision||' reason='||reason||' hash='||COALESCE(left(request_hash,20),'NULL') FROM authorization_decisions WHERE resource='market-session:$SID' AND action='mkt.session.create' LIMIT 1"
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" -w '  detail=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - "$WORK/d.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
a=d.get('authorization') or {}
print("  authz.decision=", (a.get('decision') or {}).get('decision'), (a.get('decision') or {}).get('reason'))
print("  missing_authz=", [m for m in (d.get('missing') or []) if 'authorization' in str(m)])
PY

echo '=== 4) 旧钩子其他路由仍生效（/roles 同键重放）==='
curl -sk -X POST "$BASE/api/v1/roles" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: p1c-role-$TS" -d '{"name":"p1c-probe"}' -o /dev/null -w '  role1=%{http_code}\n'
curl -sk -X POST "$BASE/api/v1/roles" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: p1c-role-$TS" -d '{"name":"p1c-probe"}' -o /dev/null -w '  role_replay=%{http_code}\n'
echo 'PHASE1_VERIFY_DONE'
