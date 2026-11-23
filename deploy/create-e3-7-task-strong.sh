#!/bin/bash
# T02 强化用例：prompt 不泄露期望值，期望由 skill 内容（E37_OK）驱动输出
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

PROMPT='只使用 skill-e37-01 这个技能完成任务：严格按该技能正文里写明的步骤执行，并以严格 JSON 输出，其中 ok 字段必须填该技能步骤里要求的标记。不要使用本消息中未出现的任何值。'
echo '=== C2：选择 READY 会话与有效 lease（创建 TaskRun 必须绑定）==='
SID=$(q "SELECT session_id FROM market_session WHERE tenant_id='tenant-a' AND status='READY' ORDER BY created_at DESC LIMIT 1")
LEASE=""
if [ -n "$SID" ]; then
  LEASE=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' AND status='ACTIVE' AND expires_at > now() ORDER BY created_at DESC LIMIT 1")
fi
echo "  session=$SID lease=$LEASE"
if [ -z "$SID" ] || [ -z "$LEASE" ]; then
  echo '  [阻断] 需要一个 READY 会话且其 lease 处于 ACTIVE 未过期'
  exit 1
fi

echo '=== 创建强化任务 ==='
curl -sk -X POST "$BASE/api/v1/task-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$LEASE\",\"input\":{\"text\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$PROMPT")}}" \
  -o /tmp/e37t2.json -w '  status=%{http_code}\n'
TID=$(python3 -c "import json;print(json.load(open('/tmp/e37t2.json')).get('id',''))" 2>/dev/null)
echo "  taskId=$TID"
[ -z "$TID" ] && exit 1

echo '=== dispatch ==='
curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  status=%{http_code}\n'
for i in $(seq 1 12); do
  sleep 15
  st=$(q "SELECT status FROM task_run WHERE id='$TID'")
  echo "  t+$((i*15))s status=$st"
  case "$st" in COMPLETED|FAILED|CANCELLED|AWAITING_REVIEW) break;; esac
done

echo '=== 助手最终文本（判别力检查）==='
q "SELECT 'final_text='||COALESCE((SELECT t.text FROM task_run tr, jsonb_array_elements(tr.result->'events') e, LATERAL jsonb_array_elements_text(jsonb_path_query_array(e->'event'->'data', '\$.**.text')) AS t(text) WHERE tr.id='$TID' AND (e->'event'->>'type')='assistant/message' AND t.text LIKE '{%' ORDER BY (e->'event'->>'seq')::int DESC LIMIT 1),'(none)')"
echo '--- 是否出现技能要求的 E37_OK（而非 prompt 给出的值）---'
q "SELECT 'contains_E37_OK='||(result::text ILIKE '%E37_OK%')::text||' contains_e3-7-pass='||(result::text ILIKE '%e3-7-pass%')::text FROM task_run WHERE id='$TID'"
echo '=== skill 工具调用证据 ==='
q "SELECT 'tool='||COALESCE(e->'event'->'data'->>'name','-')||' args='||left(COALESCE((e->'event'->'data'->'arguments')::text,'-'),120) FROM task_run tr, jsonb_array_elements(tr.result->'events') e WHERE tr.id='$TID' AND (e->'event'->>'type')='tool/call' ORDER BY (e->'event'->>'seq')::int LIMIT 3"
echo "TASK2_ID=$TID"
