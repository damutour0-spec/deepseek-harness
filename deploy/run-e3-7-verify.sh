#!/bin/bash
# E3-7：建会话 + 立刻做 L1 复核（新 Manifest digest 下的 SKILL 条目）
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

echo '=== 前置 ==='
q "SELECT 'grant='||status||' release='||release_id||' release_digest='||left(release_content_digest,22) FROM market_grant WHERE grant_id='grant.e3.7.001'"
q "SELECT 'artifact='||content_digest FROM build_artifact WHERE id='ba.1795401727427'"

echo '=== 建会话 ==='
curl -sk -X POST "$BASE/api/v1/market/sessions" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: e37-rebuild-$(date +%s)" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"E3-7 重建后 L1 取证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o /tmp/e37s2.json -w '  status=%{http_code}\n'
head -c 380 /tmp/e37s2.json; echo
SID=$(python3 -c "import json;print(json.load(open('/tmp/e37s2.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"
[ -n "$SID" ] && echo "$SID" > /tmp/e37_session_id

echo '=== 等节点装载（最多 60s） ==='
if [ -n "$SID" ]; then
  for i in $(seq 1 4); do
    sleep 15
    st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
    echo "  t+$((i*15))s status=$st"
    case "$st" in READY|DEGRADED_READY|LOAD_FAILED) break;; esac
  done
fi

echo '=== L1 复核（节点 mTLS 下载 vs Manifest digest） ==='
if [ -n "$SID" ]; then
  bash /tmp/l1-from-server.sh "$SID" skill.e37.01 sha256:a2b04f6287ebb607077faf9ae375f136fe4b71c8126fbe1ce4724e67132f0976
fi
