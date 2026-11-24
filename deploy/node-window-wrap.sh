#!/bin/bash
# 窗口收尾核对：任务最终态（正确列名）+ 绑定 + 会话终结 + lease 释放
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID="${1:?usage: $0 <sessionId> <taskId>}"
TID="${2:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== A) 任务最终态（正确列）==='
q "SELECT 'task='||id||' | status='||status||' | instance='||COALESCE(runtime_instance_id,'-')||' | runtime_type='||COALESCE(runtime_type,'-')||' | runtime_version='||COALESCE(runtime_version,'-')||' | ref='||COALESCE(runtime_session_ref,'NULL')||' | ref_status='||COALESCE(runtime_session_status,'-')||' | rt_started='||COALESCE(runtime_started_at::text,'-')||' | completed='||COALESCE(completed_at::text,'-') FROM task_run WHERE id='$TID'"
echo '=== B) binding 列 + 值 ==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='task_run_lease_binding'"
q "SELECT 'binding='||id||' | status='||status||' | '||coalesce(lease_id,'-') FROM task_run_lease_binding WHERE task_run_id='$TID'"
echo '=== C) 会话 READY/装载证据 ==='
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID'"
q "SELECT 'ready_ev='||count(1)||' latest='||COALESCE(max(status),'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '=== D) 结束会话（走 E-04/terminate），验证 lease 释放与 binding 收口 ==='
curl -sk -X POST "$BASE/api/v1/tenants/tenant-a/sessions/$SID/terminate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"reason":"node-window-cleanup"}' -o /tmp/term.json -w '  terminate=%{http_code}\n'
head -c 200 /tmp/term.json; echo
sleep 3
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||lease_id||' status='||status||' seq='||sequence||' gen='||lease_generation FROM market_lease WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1"
q "SELECT 'binding='||id||' status='||status FROM task_run_lease_binding WHERE task_run_id='$TID'"
echo '=== E) OBS 详情（含 runtimeSession 是否仍 NOT_RECORDED）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /tmp/d.json -w '  detail=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - /tmp/d.json <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
print("  status=", d.get('status'), " authz=", ((d.get('authorization') or {}).get('decision') or {}).get('decision'))
rs=d.get('runtimeSession') or {}
print("  runtimeSession.missingReason=", rs.get('missingReason'), " ref=", rs.get('runtimeSessionRef'))
print("  tasks_in_detail=", len(d.get('tasks') or []))
PY
echo 'WINDOW_WRAP_DONE'
