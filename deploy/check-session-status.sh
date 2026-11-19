#!/bin/bash
set -u
echo "=== 会话状态 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT session_id||' | '||status FROM market_session ORDER BY created_at DESC LIMIT 3" 2>&1 | tail -4
echo "=== Ready 证据数 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT COUNT(1) FROM market_ready_evidence" 2>&1 | tail -2
echo "=== Lease 数 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT COUNT(1) FROM market_lease" 2>&1 | tail -2
