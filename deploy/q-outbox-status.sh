#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== outbox 最近事件 ==='
q "SELECT event_type||' | status='||status||' | retries='||retry_count||' | sent_at='||COALESCE(sent_at::text,'(null)')||' | err='||COALESCE(left(last_error,40),'-') FROM outbox_events ORDER BY created_at DESC LIMIT 4"
echo '=== 按状态统计 ==='
q "SELECT status||' : '||count(1) FROM outbox_events GROUP BY status"
echo '=== NATS 连接（governance 日志） ==='
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 5m 2>&1 | grep -iE 'nats|outbox|publish' | tail -6
