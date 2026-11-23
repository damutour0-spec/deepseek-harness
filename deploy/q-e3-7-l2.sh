#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
SID="${1:-ses.1795407766290.9f6b419d}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 会话状态 ==='
q "SELECT 'status='||status||' manifest='||COALESCE(session_manifest_id,'-')||' epoch='||revocation_epoch FROM market_session WHERE session_id='$SID'"
echo '=== Lease ==='
q "SELECT 'lease='||lease_id||' status='||status||' expires='||COALESCE(expires_at::text,'-') FROM market_lease WHERE session_id='$SID'"
echo '=== Ready 证据（含 loadReport 摘要）==='
q "SELECT COALESCE(status,'-')||' | digest='||left(COALESCE(evidence_digest,'-'),26)||' | '||COALESCE(left(evidence_summary::text,700),'-') FROM market_ready_evidence WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 2"
echo '=== 节点侧 loadReport（从 evidence 中抽 loaded 条目）==='
q "SELECT COALESCE(jsonb_pretty(evidence_summary->'loadReport'), evidence_summary::text) FROM market_ready_evidence WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1" 2>/dev/null
echo '=== 该会话产物目录（节点写盘，服务端不可见；仅列出会话记录中的条目）==='
q "SELECT jsonb_pretty(entries) FROM release_manifest WHERE status='ACTIVE' AND release_id='rel.e3.7.001'" 2>/dev/null | head -40
