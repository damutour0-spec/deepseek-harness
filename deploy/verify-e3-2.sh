#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
SID="${1:-}"
[ -z "$SID" ] && SID=$(run "SELECT session_id FROM market_session ORDER BY created_at DESC LIMIT 1")

echo "=== 会话 $SID ==="
run "SELECT session_id||' | status='||status||' | manifest_digest='||COALESCE(left(manifest_digest,26),'-')||' | lease='||COALESCE(lease_id,'-') FROM market_session WHERE session_id='$SID'"
echo '=== Lease ==='
run "SELECT lease_id||' | status='||status||' | seq='||sequence||' | nonce='||left(nonce,18)||'…' FROM market_lease WHERE session_id='$SID'"
echo '=== Ready 证据 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='market_ready_evidence' ORDER BY ordinal_position"
echo '---'
run "SELECT status||' | result='||COALESCE(result,'-')||' | nonce='||COALESCE(left(nonce,18),'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '=== 资源/运行时 ==='
run "SELECT id||' | status='||status FROM runtime_instance WHERE id='dsh.win.1'"
run "SELECT id||' | state='||state||' | observed='||COALESCE(observed_artifact_id,'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'"
