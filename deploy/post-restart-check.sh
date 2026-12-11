#!/bin/bash
# 节点重启后核验：enrollment/心跳/attestation 是否恢复
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 节点 ==='
q "SELECT id||' | status='||COALESCE(status,'-')||' | enrolled_at='||COALESCE(enrolled_at::text,'-') FROM nodes ORDER BY id"
echo '=== 资源与 attestation（应已续期 > now）==='
q "SELECT resource_id||' | reg='||COALESCE(registration_status,'-')||' | attested='||COALESCE(attested_at::text,'-')||' | expires='||COALESCE(attestation_expires_at::text,'-')||' | valid='||(COALESCE(attestation_expires_at > now(), false))::text||' | last_seen='||COALESCE(last_seen::text,'-') FROM flt_dsh_resource ORDER BY resource_id"
echo '=== runtime_instance 心跳 ==='
q "SELECT id||' | status='||COALESCE(status,'-')||' | last_heartbeat='||COALESCE(last_heartbeat_at::text,'-')||' | seq='||COALESCE(heartbeat_sequence::text,'-') FROM runtime_instance ORDER BY id"
echo '=== 最近 enrollment token 使用情况 ==='
q "SELECT token||' | used='||used::text||' | expires='||expires_at::text FROM enrollment_tokens ORDER BY expires_at DESC LIMIT 3"
