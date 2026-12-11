#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
PSQL="sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A"
echo '=== 含 resource 的表 ==='
echo "$PW" | $PSQL -c "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%resource%' ORDER BY 1" 2>/dev/null
echo '=== 全表清单（前 60） ==='
echo "$PW" | $PSQL -c "SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1 LIMIT 60" 2>/dev/null
