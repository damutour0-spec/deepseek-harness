#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo "=== 服务端时间 ==="
q "SELECT now()::text"
echo "=== runtime_instance 基线 ==="
q "SELECT id||' | status='||status||' | heartbeat_seq='||COALESCE(heartbeat_sequence::text,'-')||' | last_heartbeat='||COALESCE(last_heartbeat_at::text,'-')||' | last_seen='||COALESCE(last_seen::text,'-') FROM runtime_instance WHERE id='dsh.win.1'"
echo "=== assignment / 最近任务 ==="
q "SELECT id||' | state='||state||' | last_heartbeat='||COALESCE(last_heartbeat::text,'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'"
q "SELECT 'last_task='||id||' '||status FROM task_run ORDER BY created_at DESC LIMIT 1"
