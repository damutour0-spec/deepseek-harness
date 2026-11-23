#!/bin/bash
# 派发已创建的 TaskRun 并跟踪执行结果（T01/T02）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
TID="${1:-run.1795408190978}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo "=== dispatch $TID ==="
curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /tmp/disp.json -w '  status=%{http_code}\n'
head -c 300 /tmp/disp.json; echo

echo '=== 轮询（最多 180s） ==='
for i in $(seq 1 12); do
  sleep 15
  st=$(q "SELECT status FROM task_run WHERE id='$TID'")
  echo "  t+$((i*15))s status=$st"
  case "$st" in COMPLETED|FAILED|CANCELLED|AWAITING_REVIEW) break;; esac
done
echo '=== 任务行 ==='
q "SELECT 'status='||status||' | error='||COALESCE(left(error::text,240),'-') FROM task_run WHERE id='$TID'"
echo '=== 结果 ==='
q "SELECT COALESCE(left(result::text,800),'(null)') FROM task_run WHERE id='$TID'"
echo '=== 事件里搜 skill 线索 ==='
q "SELECT 'total_events='||count(1) FROM task_run_events WHERE task_run_id='$TID'" 2>/dev/null || true
q "SELECT COALESCE(left(payload::text,260),'-') FROM task_run_events WHERE task_run_id='$TID' AND payload::text ILIKE '%skill%' ORDER BY seq DESC LIMIT 3" 2>/dev/null || true
