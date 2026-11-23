#!/bin/bash
# E3-7：用 tenant-a owner（00002018）建会话，观察节点装载状态
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 前置检查 ==='
q "SELECT 'grant='||status||' release='||release_id FROM market_grant WHERE grant_id='grant.e3.7.001'"
q "SELECT 'resource owner='||COALESCE(owner_user_id,'(null)')||' attest_state='||COALESCE(attestation_state,'-')||' expires='||COALESCE(attestation_expires_at::text,'-') FROM flt_dsh_resource WHERE resource_id='$RID'"
q "SELECT 'release='||id||' status='||status||' eval='||COALESCE(evaluation_run_id,'-')||' signed='||(CASE WHEN signature IS NULL THEN 'no' ELSE 'yes' END) FROM package_release WHERE id='rel.e3.7.001'"

echo '=== 建会话（E-01） ==='
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: e37-$(date +%s)" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"E3-7 L1 取证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o /tmp/e37s.json -w '  status=%{http_code}\n'
head -c 400 /tmp/e37s.json; echo
SID=$(python3 -c "import json;print(json.load(open('/tmp/e37s.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"

echo '=== 等待节点装载（最多 75s） ==='
if [ -n "$SID" ]; then
  for i in $(seq 1 5); do
    sleep 15
    st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
    echo "  t+$((i*15))s status=$st"
    case "$st" in READY|DEGRADED_READY|LOAD_FAILED) break;; esac
  done
  q "SELECT 'session='||status||' manifest='||COALESCE(session_manifest_id,'-') FROM market_session WHERE session_id='$SID'"
  q "SELECT 'evidence='||COALESCE(status,'-')||' failures='||COALESCE(evidence_summary::text,'-') FROM market_ready_evidence WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1" 2>/dev/null || true
  echo "$SID" > /tmp/e37_session_id
fi
