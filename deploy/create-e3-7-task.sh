#!/bin/bash
# T01/T02：在 E3-7 运行时上跑真实任务，要求使用 ARTIFACT 下发的 skill
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 前置：assignment ready ==='
q "SELECT 'asg='||id||' state='||state||' accept='||COALESCE(accept_new_tasks::text,'-')||' observed_accept='||COALESCE(observed_accept_new_tasks::text,'-')||' observed='||COALESCE(observed_artifact_id,'-') FROM runtime_assignments WHERE id='asg.e37.001'"

echo '=== 创建 TaskRun ==='
PROMPT='只使用 skill-e37-01 这个技能完成任务：输出严格 JSON {"ok":"e3-7-pass"}，不要输出其它文字。'
echo '=== C2: pick READY session + active lease (binding required) ==='
SID=$(q "SELECT session_id FROM market_session WHERE tenant_id='tenant-a' AND status='READY' ORDER BY created_at DESC LIMIT 1")
LEASE=""
if [ -n "$SID" ]; then
  LEASE=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' AND status='ACTIVE' AND expires_at > now() ORDER BY created_at DESC LIMIT 1")
fi
echo "  session=$SID lease=$LEASE"
if [ -z "$SID" ] || [ -z "$LEASE" ]; then
  echo '  [BLOCKED] need a READY session whose lease is ACTIVE and not expired'
  exit 1
fi

curl -sk -X POST "$BASE/api/v1/task-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$LEASE\",\"input\":{\"text\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$PROMPT")}}" \
  -o /tmp/e37task.json -w '  status=%{http_code}\n'
head -c 400 /tmp/e37task.json; echo
TID=$(python3 -c "import json;print(json.load(open('/tmp/e37task.json')).get('id',''))" 2>/dev/null)
echo "  taskId=$TID"
[ -z "$TID" ] && exit 1

echo '=== 轮询结果（最多 150s） ==='
for i in $(seq 1 10); do
  sleep 15
  st=$(q "SELECT status FROM task_run WHERE id='$TID'")
  echo "  t+$((i*15))s status=$st"
  case "$st" in COMPLETED|FAILED|CANCELLED) break;; esac
done
echo '=== 任务行 ==='
q "SELECT 'status='||status||' error='||COALESCE(left(error::text,200),'-') FROM task_run WHERE id='$TID'"
echo '=== 结果摘要 ==='
q "SELECT COALESCE(left(result::text,600),'(null)') FROM task_run WHERE id='$TID'"
echo '=== 事件中是否出现 skill 线索 ==='
q "SELECT 'events='||count(1) FROM task_run_event WHERE task_run_id='$TID'" 2>/dev/null || true
q "SELECT COALESCE(left(payload::text,300),'-') FROM task_run_event WHERE task_run_id='$TID' AND payload::text ILIKE '%skill%' ORDER BY seq DESC LIMIT 3" 2>/dev/null || true
