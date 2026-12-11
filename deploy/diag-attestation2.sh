#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1"; }
echo '=== 资源相关表 ==='
q "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%resource%' ORDER BY 1"
echo '=== flt_dsh_resource 计数与样例 ==='
q "SELECT count(1) FROM flt_dsh_resource"
q "SELECT resource_id, registration_status, attested_at, attestation_expires_at, now() FROM flt_dsh_resource LIMIT 3"
