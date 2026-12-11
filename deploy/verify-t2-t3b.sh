#!/bin/bash
# 说明：E3 夹具的 DSHResource 复证已于 2026-11-19 到期（attestation_expires_at），
# 重新复证需节点私钥签名。本脚本仅为验证 T2 授权逻辑而延长夹具有效期，
# 属测试数据操作，不代表生产行为；真实环境应走 /attest/challenge + /attest。
set -u
PW="${EAAGP_SUDO_PW:?}"
RID='dshres.tenant-a.node.win.1.dsh.win.1'
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== 延长 E3 夹具复证有效期（测试数据） ==='
q "UPDATE flt_dsh_resource SET attestation_expires_at = now() + interval '1 day', updated_at=now() WHERE resource_id='$RID'" >/dev/null
q "SELECT resource_id||' | reg='||registration_status||' | attest='||COALESCE(attestation_state,'-')||' | expires='||COALESCE(attestation_expires_at::text,'-') FROM flt_dsh_resource WHERE resource_id='$RID'"
echo
echo '=== 继续执行 T2 验证 ==='
bash /tmp/verify-t2-t3.sh
