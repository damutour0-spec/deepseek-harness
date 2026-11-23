#!/bin/bash
# C2 真机验证（正向链路）：新会话 → 绑定任务 → RUNNING → 续租 → 完成 → 释放；再验 DISPATCHING 超时取消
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
tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK" 2>/dev/null && chmod 600 "$WORK/node.win.1.key" 2>/dev/null
NC="--cert $WORK/node.win.1.pem --key $WORK/node.win.1.key --cacert $WORK/server-ca.pem"
[ -f "$WORK/node.win.1.pem" ] || { echo 'NODE_CERT_MISSING'; exit 1; }

echo '=== P1 新建会话 ==='
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: c2-positive-$(date +%s)" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"C2 正向验证\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o "$WORK/s.json" -w '  status=%{http_code}\n'
SID=$(python3 -c "import json;print(json.load(open('$WORK/s.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"
[ -z "$SID" ] && { head -c 300 "$WORK/s.json"; echo; exit 1; }

echo '=== P2 等待 READY（最多 100s）==='
for i in $(seq 1 10); do
  sleep 10
  st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
  echo "  t+$((i*10))s status=$st"
  case "$st" in READY|DEGRADED_READY) break;; esac
done
L2=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1")
q "SELECT 'lease='||lease_id||' status='||status||' seq='||sequence||' gen='||lease_generation||' expires='||expires_at::text||' grace='||COALESCE(renewal_grace_until::text,'-') FROM market_lease WHERE lease_id='$L2'"

echo '=== P3 绑定任务 → dispatch → start ==='
curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$L2\",\"input\":{\"text\":\"c2-positive\"}}" \
  -o "$WORK/t.json" -w '  create=%{http_code}\n'
T2=$(python3 -c "import json;print(json.load(open('$WORK/t.json')).get('id',''))" 2>/dev/null)
echo "  taskId=$T2"
curl -sk -X POST "$BASE/api/v1/task-runs/$T2/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  dispatch=%{http_code}\n'
curl -sk $NC -X POST "$BASE/api/v1/task-runs/$T2/start" -H 'content-type: application/json' -d '{}' -o "$WORK/st.json" -w '  start=%{http_code}\n'
head -c 240 "$WORK/st.json"; echo
q "SELECT 'task1: status='||status FROM task_run WHERE id='$T2'"

echo '=== P4 续租（正向）：sequence+1、generation 不变 ==='
SEQ=$(q "SELECT sequence FROM market_lease WHERE lease_id='$L2'")
GEN=$(q "SELECT lease_generation FROM market_lease WHERE lease_id='$L2'")
EXP1=$(q "SELECT to_char(expires_at,'YYYY-MM-DD\"T\"HH24:MI:SS') FROM market_lease WHERE lease_id='$L2'")
curl -sk $NC -X POST "$BASE/api/v1/market/sessions/$SID/lease/renew" -H 'content-type: application/json' \
  -H "Idempotency-Key: c2-renew-ok-$(date +%s)" \
  -d "{\"leaseId\":\"$L2\",\"presentedSequence\":$SEQ,\"leaseGeneration\":$GEN}" \
  -o "$WORK/r.json" -w '  renew=%{http_code}\n'
head -c 420 "$WORK/r.json"; echo
q "SELECT 'after_renew: seq='||sequence||' gen='||lease_generation||' last_renewed='||COALESCE(last_renewed_at::text,'-')||' expires='||expires_at::text FROM market_lease WHERE lease_id='$L2'"

echo '=== P5 完成 → binding 释放 ==='
curl -sk $NC -X POST "$BASE/api/v1/task-runs/$T2/complete" -H 'content-type: application/json' \
  -d '{"result":{"ok":"c2-positive"},"events":[]}' -o "$WORK/c.json" -w '  complete=%{http_code}\n'
head -c 240 "$WORK/c.json"; echo
q "SELECT 'task2: status='||status FROM task_run WHERE id='$T2'"
q "SELECT 'binding2: '||status||'/'||COALESCE(release_reason,'-')||' released='||COALESCE(released_at::text,'-') FROM task_run_lease_binding WHERE task_run_id='$T2'"

echo '=== P6 旧 DISPATCHING 任务：第二次清扫应超时取消 ==='
sleep 62
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' \
  -o "$WORK/sw2.json" -w '  sweep2=%{http_code}\n'
head -c 400 "$WORK/sw2.json"; echo
q "SELECT 'old_dispatch_task: status='||status||' term='||COALESCE(termination->>'reason','-')||' err='||COALESCE(termination->'error'->>'code','-') FROM task_run WHERE id='run.1795418882037'"
q "SELECT 'old_binding: '||status||'/'||COALESCE(release_reason,'-') FROM task_run_lease_binding WHERE task_run_id='run.1795418882037'"
echo 'POSITIVE_VERIFY_DONE'
