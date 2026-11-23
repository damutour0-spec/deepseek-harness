#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
TID="${1:-run.1795408190978}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 事件类型分布 ==='
q "SELECT type||' : '||cnt FROM (SELECT (e->'event'->>'type') AS type, count(1) AS cnt FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID' GROUP BY 1 ORDER BY 2 DESC) s"
echo '=== 含 e3-7-pass 的事件（类型 + data 片段）==='
q "SELECT (e->'event'->>'type')||' >>> '||left((e->'event'->'data')::text, 500) FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID' AND (e->'event'->'data')::text ILIKE '%e3-7-pass%' ORDER BY (e->'event'->>'seq')::int LIMIT 6"
echo '=== activation ==='
q "SELECT left(result->'activation'::text, 500) FROM task_run WHERE id='$TID'"
echo '=== 会话事件（node 回传的 session events，若有 session_id）==='
q "SELECT 'session_id='||COALESCE(session_id,'-')||' status='||status FROM task_run WHERE id='$TID'"
