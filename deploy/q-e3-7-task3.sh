#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
TID="${1:-run.1795408190978}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== tool/call：名称与参数 ==='
q "SELECT 'seq='||(e->'event'->>'seq')||' | '||COALESCE(e->'event'->'data'->>'name', e->'event'->'data'->>'tool')||' | '||left(COALESCE((e->'event'->'data'->'arguments')::text,(e->'event'->'data'->'input')::text),240) FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID' AND (e->'event'->>'type')='tool/call' ORDER BY (e->'event'->>'seq')::int"

echo '=== tool/result：名称与结果片段 ==='
q "SELECT 'seq='||(e->'event'->>'seq')||' | '||left((e->'event'->'data')::text,300) FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID' AND (e->'event'->>'type')='tool/result' ORDER BY (e->'event'->>'seq')::int"

echo '=== assistant 文本块 ==='
q "SELECT 'seq='||(e->'event'->>'seq')||' | '||left(t::text,600) FROM task_run, jsonb_array_elements(result->'events') AS e, LATERAL jsonb_array_elements_text(jsonb_path_query_array(e->'event'->'data', '\$.**.text')) AS t WHERE id='$TID' AND (e->'event'->>'type')='assistant/message' ORDER BY (e->'event'->>'seq')::int"

echo '=== request/context 中的 skills 线索（如有）==='
q "SELECT left((e->'event'->'data')::text, 700) FROM task_run, jsonb_array_elements(result->'events') AS e WHERE id='$TID' AND (e->'event'->>'type') IN ('request/context','system/message') ORDER BY (e->'event'->>'seq')::int LIMIT 3"
