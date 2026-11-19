#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== 含 task 的表 ==='
run "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%task%' ORDER BY 1"
echo '=== ai_task_runs 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='ai_task_runs' ORDER BY ordinal_position"
