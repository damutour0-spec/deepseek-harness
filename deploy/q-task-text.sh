#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
TID="${1:-run.1795409357754}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo "=== $TID assistant 文本块（按 seq）==="
q "SELECT 'seq='||(e->'event'->>'seq')||' | '||replace(t.text, chr(10), ' ') FROM task_run tr, jsonb_array_elements(tr.result->'events') e, LATERAL jsonb_array_elements_text(jsonb_path_query_array(e->'event'->'data', '\$.**.text')) AS t(text) WHERE tr.id='$TID' AND (e->'event'->>'type')='assistant/message' ORDER BY (e->'event'->>'seq')::int"
echo '=== 状态 ==='
q "SELECT 'status='||status FROM task_run WHERE id='$TID'"
