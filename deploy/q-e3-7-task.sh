#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
TID="${1:-run.1795408190978}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 结果 JSON 顶层键 ==='
q "SELECT string_agg(key, ', ') FROM task_run, jsonb_object_keys(result) AS key WHERE id='$TID'"
echo '=== 结果里的文本/助手输出 ==='
q "SELECT COALESCE(result->>'assistantText', result->>'text', result->>'output', '(no text field)') FROM task_run WHERE id='$TID'"
echo '=== 结果中是否出现 skill-e37-01 / ok ==='
q "SELECT 'contains_skill_name='||(result::text ILIKE '%skill-e37-01%')::text||' contains_ok='||(result::text ILIKE '%e3-7-pass%')::text FROM task_run WHERE id='$TID'"
echo '=== 结果中 skill 相关片段 ==='
q "SELECT substring(result::text from greatest(1, position('skill' in lower(result::text))-80) for 400) FROM task_run WHERE id='$TID'"
echo '=== 事件表名候选 ==='
q "SELECT table_name FROM information_schema.tables WHERE table_name ILIKE 'task_run%' ORDER BY table_name"
echo '=== 是否为 skill 相关事件类型 ==='
q "SELECT DISTINCT event_type FROM task_run_events WHERE task_run_id='$TID'" 2>/dev/null || true
q "SELECT type||' : '||count(1) FROM (SELECT (e->'event'->>'type') AS type FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID') s GROUP BY type ORDER BY 2 DESC LIMIT 20"
