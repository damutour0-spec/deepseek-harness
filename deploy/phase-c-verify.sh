#!/bin/bash
# 节点窗口 Phase C：真机续租 E2E + runtime_session_ref + 任务执行（C2 绑定后）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
TS=$(date +%s)
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 0) assignment 前置 ==='
q "SELECT 'asg='||id||' state='||state||' accept='||COALESCE(accept_new_tasks::text,'-')||' observed_accept='||COALESCE(observed_accept_new_tasks::text,'-')||' desired_rel='||COALESCE(desired_release_id,'-') FROM runtime_assignments WHERE id='asg.e37.001'"

echo '=== 1) 建会话 ==='
curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: pc-ses-$TS" \
  -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"Phase C 真机续租 E2E\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
  -o "$WORK/s.json" -w '  create=%{http_code}\n'
SID=$(python3 -c "import json;print(json.load(open('$WORK/s.json')).get('sessionId',''))" 2>/dev/null)
echo "  sessionId=$SID"
for i in $(seq 1 12); do
  st=$(q "SELECT status FROM market_session WHERE session_id='$SID'")
  echo "  t+$((i*10))s session_status=$st"
  [ "$st" = "READY" ] && break
  sleep 10
done

echo '=== 2) lease（ACTIVE）==='
LEASE=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1")
echo "  lease=$LEASE"
q "SELECT 'lease='||lease_id||' status='||status||' seq='||sequence||' gen='||lease_generation||' renew_after='||renew_after::text||' expires='||expires_at::text FROM market_lease WHERE lease_id='$LEASE'"
[ -z "$LEASE" ] && { echo '  [BLOCKED] no active lease'; exit 1; }

echo '=== 3) 创建 TaskRun ==='
PROMPT='只使用 skill-e37-01 这个技能完成任务：输出严格 JSON {"ok":"e3-7-pass"}，不要输出其它文字。'
curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$LEASE\",\"input\":{\"text\":$(python3 -c "import json,sys;print(json.dumps(sys.argv[1]))" "$PROMPT")}}" \
  -o "$WORK/t.json" -w '  create=%{http_code}\n'
TID=$(python3 -c "import json;print(json.load(open('$WORK/t.json')).get('id',''))" 2>/dev/null)
echo "  taskId=$TID"
[ -z "$TID" ] && { head -c 400 "$WORK/t.json"; echo; exit 1; }

echo '=== 4) dispatch + 跟踪（30s 采样 lease seq/gen，最多 240s）==='
curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  dispatch=%{http_code}\n'
LAST_SEQ=""
for i in $(seq 1 12); do
  sleep 20
  row=$(q "SELECT status||'|'||COALESCE(runtime_instance_id,'-')||'|'||COALESCE(runtime_session_ref,'-')||'|'||COALESCE(left(result::text,80),'-') FROM task_run WHERE id='$TID'")
  lrow=$(q "SELECT status||'|seq='||sequence||'|gen='||lease_generation||'|renew_after='||to_char(renew_after,'HH24:MI:SS') FROM market_lease WHERE lease_id='$LEASE'")
  echo "  t+$((i*20))s task=$row"
  echo "         lease=$lrow"
  case "$row" in COMPLETED*|FAILED*|CANCELLED*|AWAITING_REVIEW*) break;; esac
done

echo '=== 5) runtime_session_ref / task_run 绑定 ==='
q "SELECT 'task='||id||' | status='||status||' | runtime_instance='||COALESCE(runtime_instance_id,'-')||' | runtime_session_ref='||COALESCE(runtime_session_ref,'NULL')||' | started='||COALESCE(started_at::text,'-')||' | completed='||COALESCE(completed_at::text,'-') FROM task_run WHERE id='$TID'"
echo '=== 6) lease 最终态 + binding ==='
q "SELECT 'lease='||lease_id||' status='||status||' seq='||sequence||' gen='||lease_generation||' last_renewed='||COALESCE(last_renewed_at::text,'-') FROM market_lease WHERE lease_id='$LEASE'"
q "SELECT 'binding='||id||' status='||status||' release_reason='||COALESCE(release_reason,'-') FROM task_run_lease_binding WHERE task_run_id='$TID'"
echo '=== 7) 结果/证据 ==='
q "SELECT 'result='||COALESCE(left(result::text,300),'-') FROM task_run WHERE id='$TID'"
q "SELECT 'evidence='||COALESCE(count(1)::text,'0') FROM task_evidence WHERE task_run_id='$TID'"
echo '=== 8) OBS 详情（runtimeSession/skillLoad）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" -w '  detail=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - "$WORK/d.json" <<'PY'
import json,sys
try: d=json.load(open(sys.argv[1]))
except Exception: d={}
rs=d.get('runtimeSession')
print("  runtimeSession=", json.dumps(rs, ensure_ascii=False)[:300] if rs else None)
print("  status=", d.get('status'), " skillLoad=", (d.get('skillLoad') or {}).get('status'))
print("  missing=", [m.get('field') if isinstance(m,dict) else m for m in (d.get('missing') or [])])
PY
echo "PHASE_C_SESSION=$SID"
echo "PHASE_C_TASK=$TID"
echo 'PHASE_C_DONE'
