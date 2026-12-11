#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== runtime_assignments 列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='runtime_assignments' ORDER BY ordinal_position"
echo '=== runtime_instance 行 ==='
run "SELECT id||' | node='||node_id||' | status='||status FROM runtime_instance"
echo '=== role_package_assets（rpkg.001）==='
run "SELECT count(1) FROM role_package_assets WHERE role_package_id='rpkg.001'"
echo '=== role_package 相关列 ==='
run "SELECT column_name FROM information_schema.columns WHERE table_name='role_package' ORDER BY ordinal_position"
