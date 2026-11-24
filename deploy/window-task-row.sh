#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 最近 2 个任务完整行（JSON）==='
q "SELECT row_to_json(t) FROM (SELECT id,status,runtime_instance_id,runtime_type,runtime_version,runtime_session_ref,runtime_session_status,runtime_started_at,runtime_ended_at FROM task_run ORDER BY created_at DESC LIMIT 2) t"
echo '=== binding（最近 4 条）==='
q "SELECT binding_id||' | task='||task_run_id||' | status='||status||' | reason='||COALESCE(release_reason,'-')||' | bound='||bound_at::text FROM task_run_lease_binding ORDER BY bound_at DESC LIMIT 4"
echo '=== lease ==='
q "SELECT lease_id||' | '||status||' | seq='||sequence||' | gen='||lease_generation||' | last_renewed='||COALESCE(last_renewed_at::text,'-') FROM market_lease ORDER BY created_at DESC LIMIT 2"
