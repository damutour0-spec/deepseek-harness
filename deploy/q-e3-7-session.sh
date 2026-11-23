#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
SID="${1:-ses.1795404817728.8f50b204}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 会话 ==='
q "SELECT 'status='||status||' epoch='||revocation_epoch||' manifest='||COALESCE(session_manifest_id,'-') FROM market_session WHERE session_id='$SID'"
echo '=== Ready 证据 / 失败摘要 ==='
q "SELECT COALESCE(status,'-')||' | '||COALESCE(left(evidence_summary::text,400),'-') FROM market_ready_evidence WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 2"
echo '=== 会话 recent 事件（若有） ==='
q "SELECT COALESCE(event_type,'-')||' | '||COALESCE(left(payload::text,200),'-') FROM outbox_events WHERE aggregate_id='$SID' ORDER BY created_at DESC LIMIT 5" 2>/dev/null || echo '  (无 outbox 记录)'
echo '=== 治理面日志中该会话的 E-02/E-03 ==='
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 20m 2>&1 | grep -a "$SID" | tail -8 | cut -c1-220
