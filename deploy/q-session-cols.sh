#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== market_session 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='market_session' ORDER BY ordinal_position"
echo '=== 最新会话的资源相关列 ==='
run "SELECT session_id||' | status='||status FROM market_session ORDER BY created_at DESC LIMIT 1"
