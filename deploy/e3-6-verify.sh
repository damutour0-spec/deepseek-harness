#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo "=== 服务端时间 ==="
q "SELECT now()::text"
echo "=== assignment（恢复后） ==="
q "SELECT id||' | state='||state||' | observed='||COALESCE(observed_artifact_id,'-')||' | accept='||accept_new_tasks||' | last_hb='||COALESCE(last_heartbeat::text,'-')||' | last_error='||COALESCE(left(last_error,60),'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'"
echo "=== runtime_instance ==="
q "SELECT column_name FROM information_schema.columns WHERE table_name='runtime_instance' AND column_name IN ('last_seen','status','last_heartbeat_at','heartbeat_sequence')"
q "SELECT id||' | status='||status FROM runtime_instance WHERE id='dsh.win.1'"
echo "=== 断网窗口 13:45-13:47 是否产生任务/会话 ==="
q "SELECT 'tasks_in_window='||count(1) FROM task_run WHERE created_at >= '2026-11-19 05:45:00+00' AND created_at <= '2026-11-19 05:48:00+00'"
q "SELECT 'sessions_in_window='||count(1) FROM market_session WHERE created_at >= '2026-11-19 05:45:00+00' AND created_at <= '2026-11-19 05:48:00+00'"
echo "=== outbox 现状 ==="
q "SELECT status||' : '||count(1) FROM outbox_events GROUP BY status"
