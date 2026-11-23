#!/bin/bash
# C2 真机验证（生产治理端）：绑定强制 / 过期拦截 / 不得误判成功 / 清扫 / 续租拒绝
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID_OLD='ses.1795407766290.9f6b419d'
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
[ -f /tmp/node-win.1-mtls.tar.gz ] && tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK" && chmod 600 "$WORK/node.win.1.key" 2>/dev/null
NODE_CERT=""; [ -f "$WORK/node.win.1.pem" ] && NODE_CERT="--cert $WORK/node.win.1.pem --key $WORK/node.win.1.key --cacert $WORK/server-ca.pem"
echo "NODE_CERT_AVAILABLE=$([ -n "$NODE_CERT" ] && echo yes || echo no)"

echo '=== V0 健康 ==='
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz

echo '=== V1 强制绑定：无 leaseId 创建任务 → 期望 400 TASK_LEASE_BINDING_REQUIRED ==='
curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"assignmentId":"asg.e37.001","input":{"text":"c2-verify-no-binding"}}' -o "$WORK/v1.json" -w '  status=%{http_code}\n'
head -c 260 "$WORK/v1.json"; echo

echo '=== V2 旧 E3-7 会话与其 lease 现状 ==='
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID_OLD'"
LEASE=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID_OLD' ORDER BY created_at DESC LIMIT 1")
echo "  lease=$LEASE"
q "SELECT 'lease='||lease_id||' status='||status||' expires='||expires_at::text||' gen='||lease_generation||' seq='||sequence||' grace='||COALESCE(renewal_grace_until::text,'-') FROM market_lease WHERE lease_id='$LEASE'"

echo '=== V3 带绑定创建任务 ==='
curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID_OLD\",\"leaseId\":\"$LEASE\",\"input\":{\"text\":\"c2-verify-binding\"}}" \
  -o "$WORK/v3.json" -w '  status=%{http_code}\n'
head -c 300 "$WORK/v3.json"; echo
TID=$(python3 -c "import json;print(json.load(open('$WORK/v3.json')).get('id',''))" 2>/dev/null)
echo "  taskId=$TID"
[ -n "$TID" ] && q "SELECT 'binding=' || COALESCE(string_agg(binding_id||':'||status||':gen'||lease_generation, ','),'(none)') FROM task_run_lease_binding WHERE task_run_id='$TID'"

echo '=== V4 dispatch + start（过期 lease 应立即被 RUNNING 门禁拒绝）==='
if [ -n "$TID" ]; then
  curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  dispatch=%{http_code}\n'
  if [ -n "$NODE_CERT" ]; then
    curl -sk $NODE_CERT -X POST "$BASE/api/v1/task-runs/$TID/start" -H 'content-type: application/json' -d '{}' \
      -o "$WORK/v4.json" -w '  start=%{http_code}\n'
    head -c 300 "$WORK/v4.json"; echo
  else
    echo '  start=SKIPPED(no node cert)'
  fi
  q "SELECT 'task_after_start: status='||status||' err='||COALESCE(result->>'error','-') FROM task_run WHERE id='$TID'"
fi

echo '=== V5 过期后完成上报 → 期望 409 LEASE_EXPIRED（不得 COMPLETED）==='
if [ -n "$TID" ] && [ -n "$NODE_CERT" ]; then
  curl -sk $NODE_CERT -X POST "$BASE/api/v1/task-runs/$TID/complete" -H 'content-type: application/json' \
    -d '{"result":{"ok":true},"events":[]}' -o "$WORK/v5.json" -w '  complete=%{http_code}\n'
  head -c 300 "$WORK/v5.json"; echo
fi

echo '=== V6 续租：过期 lease 必须被拒（节点身份不能绕过）==='
GEN=$(q "SELECT lease_generation FROM market_lease WHERE lease_id='$LEASE'")
SEQ=$(q "SELECT sequence FROM market_lease WHERE lease_id='$LEASE'")
if [ -n "$NODE_CERT" ]; then
  curl -sk $NODE_CERT -X POST "$BASE/api/v1/market/sessions/$SID_OLD/lease/renew" \
    -H 'content-type: application/json' -H "Idempotency-Key: c2-verify-renew-$SEQ" \
    -d "{\"leaseId\":\"$LEASE\",\"presentedSequence\":$SEQ,\"leaseGeneration\":$GEN}" \
    -o "$WORK/v6.json" -w '  renew=%{http_code}\n'
  head -c 320 "$WORK/v6.json"; echo
fi

echo '=== V7 清扫（admin）：回收过期 lease，任务不得 COMPLETED ==='
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' \
  -o "$WORK/v7.json" -w '  sweep=%{http_code}\n'
head -c 500 "$WORK/v7.json"; echo

echo '=== V8 最终状态核对 ==='
if [ -n "$LEASE" ]; then q "SELECT 'lease: status='||status||' gen='||lease_generation||' grace='||COALESCE(renewal_grace_until::text,'-') FROM market_lease WHERE lease_id='$LEASE'"; fi
if [ -n "$TID" ]; then
  q "SELECT 'task: status='||status||' termination='||COALESCE(termination->>'reason','-')||' err='||COALESCE(termination->'error'->>'code','-') FROM task_run WHERE id='$TID'"
  q "SELECT 'binding: '||COALESCE(string_agg(status||'/'||COALESCE(release_reason,'-'),','),'(none)') FROM task_run_lease_binding WHERE task_run_id='$TID'"
fi
echo '--- 历史 COMPLETED 未被改写抽查（E3-7 任务）---'
q "SELECT 'run.1795408190978 status='||status||' updated='||updated_at::text FROM task_run WHERE id='run.1795408190978'"
echo 'VERIFY_DONE'
