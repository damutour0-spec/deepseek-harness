#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== build_artifact 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='build_artifact' ORDER BY ordinal_position"
echo '=== package_release 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='package_release' ORDER BY ordinal_position"
echo '=== runtime_assignments 现有行 ==='
run "SELECT count(1) FROM runtime_assignments"
echo '=== 现有 build_artifact 行 ==='
run "SELECT id||' | '||role_package_id||' | '||runtime_type||'/'||runtime_version FROM build_artifact"
