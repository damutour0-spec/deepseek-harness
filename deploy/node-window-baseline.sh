#!/bin/bash
# 节点维护窗口：服务器侧基线快照（只读）
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 节点 ==='
q "SELECT id||' | status='||COALESCE(status,'-')||' | enrolled='||COALESCE(enrolled_at::text,'-') FROM nodes ORDER BY id"
echo '=== 资源/attestation ==='
q "SELECT resource_id||' | reg='||COALESCE(registration_status,'-')||' | state='||COALESCE(attestation_state,'-')||' | ver='||COALESCE(attestation_version::text,'-')||' | attested='||COALESCE(attested_at::text,'-')||' | expires='||COALESCE(attestation_expires_at::text,'-')||' | valid='||(COALESCE(attestation_expires_at>now(),false))::text FROM flt_dsh_resource"
echo '=== enrollment token ==='
q "SELECT token||' | used='||used::text||' | expires='||expires_at::text FROM enrollment_tokens ORDER BY expires_at DESC LIMIT 1"
echo '=== 最近会话 ==='
q "SELECT session_id||' | '||status||' | '||created_at::text FROM market_session ORDER BY created_at DESC LIMIT 2"
echo '=== 最近任务 ==='
q "SELECT id||' | '||status||' | session='||COALESCE(session_id,'-')||' | created='||created_at::text FROM task_run ORDER BY created_at DESC LIMIT 2"
echo '=== 最近 lease ==='
q "SELECT lease_id||' | '||status||' | seq='||sequence||' | gen='||lease_generation||' | renew_after='||renew_after::text||' | expires='||expires_at::text FROM market_lease ORDER BY created_at DESC LIMIT 2"
echo '=== governance 容器启动 ==='
echo "$PW" | sudo -S docker inspect -f '{{.State.StartedAt}}' deploy-governance-1 2>/dev/null | tr -d '\r'
echo 'BASELINE_DONE'
