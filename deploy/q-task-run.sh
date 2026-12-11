#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
RUN="${1:-run.1795064508238}"
echo '=== task_run 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='task_run' ORDER BY ordinal_position"
echo "=== 任务 $RUN ==="
run "SELECT id||' | status='||status||' | assignment='||COALESCE(assignment_id,'-')||' | updated='||updated_at FROM task_run WHERE id='$RUN'"
echo '=== result ==='
run "SELECT COALESCE(left(result::text, 800),'(null)') FROM task_run WHERE id='$RUN'"
echo '=== 最近 3 条 task_run ==='
run "SELECT id||' | '||status FROM task_run ORDER BY created_at DESC LIMIT 3"
