#!/bin/bash
# Phase C 补验：task_run 列名核对 + 结果证据 + 长任务续租 E2E
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID="${1:?usage: $0 <sessionId>}"
TID_PREV="${2:-run.1795495360934}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== A) task_run runtime_* 列名 ==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='task_run' AND column_name LIKE 'runtime%'"
echo '=== B) 前一个任务完整状态 ==='
q "SELECT 'id='||id||' status='||status||' session_id='||COALESCE(session_id,'-')||' instance='||COALESCE(runtime_instance_id,'-') FROM task_run WHERE id='$TID_PREV'"
echo '=== C) 前一个任务结果是否含 e3-7-pass / skill 证据 ==='
q "SELECT 'contains_e37pass='||(result::text LIKE '%e3-7-pass%')::text||' len='||length(result::text) FROM task_run WHERE id='$TID_PREV'"
q "SELECT 'ev='||event_type||' | '||left(data::text,140) FROM task_evidence WHERE task_run_id='$TID_PREV' ORDER BY created_at LIMIT 6"

echo '=== D) 会话/lease 现状 ==='
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID'"
LEASE=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1")
echo "  lease=$LEASE"
[ -z "$LEASE" ] && { echo '  [BLOCKED] no active lease'; exit 1; }

echo '=== E) 长任务（要求 DSH 先等待约 150 秒再输出，制造续租窗口）==='
PROMPT='这是一个续租窗口测试。请执行以下步骤：1) 使用 shell 工具运行命令 Start-Sleep -Seconds 150 （或 sleep 150）；2) 命令结束后输出严格 JSON {"ok":"e3-7-pass"}。不要省略等待步骤。'
curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$LEASE\",\"input\":{\"text\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$PROMPT")}}" \
  -o /tmp/longtask.json -w '  create=%{http_code}\n'
TID=$(python3 -c "import json;print(json.load(open('/tmp/longtask.json')).get('id',''))" 2>/dev/null)
echo "  longTaskId=$TID"
[ -z "$TID" ] && { head -c 300 /tmp/longtask.json; echo; exit 1; }
curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  dispatch=%{http_code}\n'

echo '=== F) 续租采样（每 20s，最多 240s）==='
for i in $(seq 1 12); do
  sleep 20
  t=$(q "SELECT status||'|'||COALESCE(runtime_instance_id,'-')||'|'||COALESCE(started_at::text,'-') FROM task_run WHERE id='$TID'")
  l=$(q "SELECT status||'|seq='||sequence||'|gen='||lease_generation||'|renew_after='||to_char(renew_after,'HH24:MI:SS')||'|expires='||to_char(expires_at,'HH24:MI:SS')||'|last_renewed='||COALESCE(to_char(last_renewed_at,'HH24:MI:SS'),'-') FROM market_lease WHERE lease_id='$LEASE'")
  echo "  t+$((i*20))s task=$t"
  echo "         lease=$l"
  case "$t" in COMPLETED*|FAILED*|CANCELLED*|AWAITING_REVIEW*) break;; esac
done

echo '=== G) 最终：任务/续租/绑定 ==='
q "SELECT 'task='||id||' status='||status||' instance='||COALESCE(runtime_instance_id,'-')||' started='||COALESCE(started_at::text,'-')||' completed='||COALESCE(completed_at::text,'-') FROM task_run WHERE id='$TID'"
q "SELECT 'lease='||lease_id||' status='||status||' seq='||sequence||' gen='||lease_generation||' last_renewed='||COALESCE(last_renewed_at::text,'-') FROM market_lease WHERE lease_id='$LEASE'"
q "SELECT 'binding='||id||' status='||status||' reason='||COALESCE(release_reason,'-') FROM task_run_lease_binding WHERE task_run_id='$TID'"
q "SELECT 'result_ok='||(result::text LIKE '%e3-7-pass%')::text FROM task_run WHERE id='$TID'"
echo "PHASE_C2_TASK=$TID"
echo 'PHASE_C2_DONE'
