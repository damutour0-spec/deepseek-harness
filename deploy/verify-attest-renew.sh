#!/bin/bash
# P1-E3-07 验证：节点重启后复证应被自动续期（attestation_version 递增、有效期约 12h）
set -u
PW="${EAAGP_SUDO_PW:?}"
RID='dshres.tenant-a.node.win.1.dsh.win.1'
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== 当前复证状态 ==='
q "SELECT 'version='||COALESCE(attestation_version::text,'-')||' | state='||COALESCE(attestation_state,'-')||' | attested_at='||COALESCE(attested_at::text,'-')||' | expires_at='||COALESCE(attestation_expires_at::text,'-')||' | remaining_hours='||ROUND(EXTRACT(EPOCH FROM (attestation_expires_at - now()))/3600,2) FROM flt_dsh_resource WHERE resource_id='$RID'"

echo '=== 最近复证记录（应出现 result=SUCCESS 的新行） ==='
q "SELECT attestation_id||' | result='||COALESCE(result,'-')||' | version='||COALESCE(attestation_version::text,'-')||' | at='||COALESCE(attested_at::text,'-')||' | challenge='||COALESCE(left(challenge_id,18),'-') FROM flt_resource_attestation WHERE resource_id='$RID' ORDER BY created_at DESC LIMIT 3" 2>/dev/null \
  || q "SELECT left(to_jsonb(a)::text,180) FROM flt_resource_attestation a WHERE resource_id='$RID' ORDER BY 1 DESC LIMIT 3"

echo '=== 资源门禁是否放行（用人类 JWT 试建会话应不再 403 attestation） ==='
echo '   （如仍报 SHR_ATTESTATION_EXPIRED，说明节点未重启或续期失败，见节点 agent.log）'
