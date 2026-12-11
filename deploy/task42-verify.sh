#!/bin/bash
# task-42 真机验证：E-01 会话决策落库 + OBS 第 4 项真实决策 + 拒绝路径 deny + 幂等
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
TS=$(date +%s)

echo '=== A) 建会话（allow 路径）==='
KEY="p42-ok-$TS"
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $KEY" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"task42 决策验证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o "$WORK/s.json" -w '  status=%{http_code}\n'
SID=$(python3 -c "import json;print(json.load(open('$WORK/s.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"

echo '=== B) 决策行（应为 ALLOW/SESSION_CREATE_ALLOWED 且关联 session）==='
q "SELECT 'decision='||decision||' reason='||reason||' action='||action||' resource='||resource||' pv='||COALESCE(policy_version,'-')||' sessionId='||COALESCE(environment->>'sessionId','-') FROM authorization_decisions WHERE resource='market-session:$SID' ORDER BY decided_at DESC LIMIT 1"

echo '=== C) OBS 详情第 4 项（应返回真实决策，missing 无 PDP_DECISION_NOT_RECORDED）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" -w '  detail=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - "$WORK/d.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
auth=d.get('authorization') or {}
print("  authorization=", json.dumps({k:auth.get(k) for k in ('decision','reason','reasonCode','policyVersion','decidedAt','decisionId','decisionMissingReason')}, ensure_ascii=False))
miss=[m for m in (d.get('missing') or []) if 'authorization' in str(m)]
print("  missing_authz=", miss)
PY

echo '=== D) 重放同 Idempotency-Key（决策行不得重复）==='
BEFORE=$(q "SELECT count(1) FROM authorization_decisions WHERE resource='market-session:$SID'")
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $KEY" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"task42 决策验证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o /dev/null -w '  replay=%{http_code}\n'
AFTER=$(q "SELECT count(1) FROM authorization_decisions WHERE resource='market-session:$SID'")
echo "  rows before=$BEFORE after=$AFTER"

echo '=== E) 拒绝路径（无效 grant → 403 且写 deny）==='
DENY_BEFORE=$(q "SELECT count(1) FROM authorization_decisions WHERE action='mkt.session.create' AND decision='DENY'")
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: p42-deny-$TS" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.does.not.exist\",\"purpose\":\"task42 deny 验证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o "$WORK/deny.json" -w '  deny_status=%{http_code}\n'
head -c 240 "$WORK/deny.json"; echo
DENY_AFTER=$(q "SELECT count(1) FROM authorization_decisions WHERE action='mkt.session.create' AND decision='DENY'")
echo "  deny_rows before=$DENY_BEFORE after=$DENY_AFTER"
q "SELECT 'latest_deny='||decision||'/'||reason||' resource='||left(resource,45)||' req='||COALESCE(request_id,'-') FROM authorization_decisions WHERE action='mkt.session.create' AND decision='DENY' ORDER BY decided_at DESC LIMIT 1"

echo '=== F) 列表回归 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  list=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
echo 'TASK42_VERIFY_DONE'
