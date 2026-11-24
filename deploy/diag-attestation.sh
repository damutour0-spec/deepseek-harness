#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== flt_dsh_resource 列 ==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='flt_dsh_resource'"
echo '=== 资源与 attestation 有效期 ==='
q "SELECT id||' | status='||COALESCE(status,'-')||' | attested='||COALESCE(attested_at::text,'-')||' | expires='||COALESCE(attestation_expires_at::text,'-')||' | now='||now()::text FROM flt_dsh_resource ORDER BY id"
echo '=== 最新 ready 会话的 resource ==='
q "SELECT session_id||' | '||status||' | '||COALESCE(resource_id,'-') FROM market_session ORDER BY created_at DESC LIMIT 3"
