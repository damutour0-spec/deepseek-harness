#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
PSQL="sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A"
echo '=== dsh_resource 列 ==='
echo "$PW" | $PSQL -c "SELECT column_name FROM information_schema.columns WHERE table_name='dsh_resource' ORDER BY ordinal_position" 2>/dev/null
echo '=== dsh_resource 行 ==='
echo "$PW" | $PSQL -c "SELECT resource_id, status FROM dsh_resource" 2>/dev/null | head -5
echo '=== 公钥/keyId 相关字段 ==='
echo "$PW" | $PSQL -c "SELECT resource_id, public_key FROM dsh_resource" 2>/dev/null | head -5
