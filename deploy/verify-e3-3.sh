#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
RUN="${1:-run.1795064508238}"
echo '=== 事件类型清单 ==='
run "SELECT e->'event'->>'type' FROM task_run t, jsonb_array_elements(t.result->'events') e WHERE t.id='$RUN' GROUP BY 1 ORDER BY 1"
echo '=== 会话/事件数 ==='
run "SELECT 'session_id='||COALESCE(session_id,'-')||' | events='||COALESCE(jsonb_array_length(result->'events'),0) FROM task_run WHERE id='$RUN'"
echo '=== 最后 3 个事件（截断） ==='
run "SELECT left(e::text,500) FROM task_run t, jsonb_array_elements(t.result->'events') e WHERE t.id='$RUN' ORDER BY (e->'event'->>'seq')::int DESC LIMIT 3"
