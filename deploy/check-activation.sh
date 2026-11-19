#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
sleep "${1:-40}"
echo '=== assignment 观测态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | state='||COALESCE(state,'-')||' | observed_art='||COALESCE(observed_artifact_id,'-')||' | observed_digest='||COALESCE(observed_digest,'-')||' | last_error='||COALESCE(left(last_error,120),'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'" 2>/dev/null
echo '=== runtime_instance 状态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | status='||status||' | last_seen='||COALESCE(last_seen::text,'-') FROM runtime_instance WHERE id='dsh.win.1'" 2>/dev/null
