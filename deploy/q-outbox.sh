#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== 含 outbox 的表 ==='
run "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%outbox%' ORDER BY 1"
echo '=== 该 grant 相关事件 ==='
for t in $(run "SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%outbox%'"); do
  echo "--- $t ---"
  run "SELECT column_name FROM information_schema.columns WHERE table_name='$t'" | tr '\n' ' '
  echo
  run "SELECT to_jsonb(o)::text FROM $t o WHERE to_jsonb(o)::text LIKE '%grant.e3.001%' ORDER BY 1 DESC LIMIT 2"
done
echo '=== 会话/租约现状 ==='
run "SELECT session_id||' | status='||status||' | epoch='||revocation_epoch FROM market_session WHERE session_id='ses.1795064390371.163876a4'"
run "SELECT lease_id||' | status='||status FROM market_lease WHERE session_id='ses.1795064390371.163876a4'"
