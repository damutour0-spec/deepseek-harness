#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
RUN="${1:-}"
[ -z "$RUN" ] && RUN=$(run "SELECT id FROM task_runs ORDER BY created_at DESC LIMIT 1")
echo "=== 任务 $RUN ==="
sleep "${2:-50}"
echo "--- 表定位 ---"
T=$(run "SELECT CASE WHEN to_regclass('public.task_runs') IS NOT NULL THEN 'task_runs' ELSE 'ai_task_runs' END")
echo "table=$T"
echo '--- 状态 ---'
run "SELECT id||' | status='||status||' | review='||COALESCE(review_state,'-')||' | updated='||updated_at FROM $T WHERE id='$RUN'"
echo '--- 结果 ---'
run "SELECT COALESCE(left(result::text, 600),'(null)') FROM $T WHERE id='$RUN'"
echo '--- 任务事件（最近 5） ---'
run "SELECT COALESCE(left(jsonb_agg(to_jsonb(e))::text, 400),'(none)') FROM (SELECT * FROM task_run_events WHERE task_run_id='$RUN' ORDER BY created_at DESC LIMIT 5) e"
