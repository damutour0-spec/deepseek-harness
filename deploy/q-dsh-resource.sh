#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='flt_dsh_resource' ORDER BY ordinal_position"
echo '=== 行（键字段） ==='
run "SELECT resource_id, node_key_id, tenant_id, status FROM flt_dsh_resource" || true
