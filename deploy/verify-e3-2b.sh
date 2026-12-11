#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
SID="${1:-}"
[ -z "$SID" ] && SID=$(run "SELECT session_id FROM market_session ORDER BY created_at DESC LIMIT 1")
echo "=== 会话 ==="
run "SELECT session_id||' | status='||status FROM market_session WHERE session_id='$SID'"
echo '=== Ready 证据 ==='
run "SELECT evidence_row_id||' | status='||status||' | declared='||COALESCE(declared_result,'-')||' | computed='||COALESCE(computed_result,'-')||' | error='||COALESCE(error_code,'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '=== 证据步骤（steps） ==='
run "SELECT left(steps::text, 400) FROM market_ready_evidence WHERE session_id='$SID'"
echo '=== 证据摘要字段 ==='
run "SELECT 'evidence_digest='||COALESCE(evidence_digest,'-') FROM market_ready_evidence WHERE session_id='$SID'"
