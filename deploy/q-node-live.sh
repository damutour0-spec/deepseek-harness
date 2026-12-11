#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== node ==='
q "SELECT 'id='||id||' status='||status||' last_seen='||COALESCE(last_seen::text,'-') FROM node"
echo '=== runtime_instance ==='
q "SELECT 'id='||id||' status='||status||' accept='||accept_new_tasks||' updated='||COALESCE(updated_at::text,'-') FROM runtime_instance"
echo '=== runtime_assignments ==='
q "SELECT 'id='||id||' state='||state||' last_hb='||COALESCE(last_heartbeat::text,'-')||' observed_art='||COALESCE(observed_artifact_id,'-') FROM runtime_assignments"
echo '=== 最近 3 任务 ==='
q "SELECT id||' | '||COALESCE(status,'-')||' | '||COALESCE(created_at::text,'-') FROM task_run ORDER BY created_at DESC LIMIT 3"
echo '=== 资源复证（再看一次） ==='
q "SELECT 'v='||attestation_version||' attested_at='||COALESCE(attested_at::text,'-')||' expires='||COALESCE(attestation_expires_at::text,'-') FROM flt_dsh_resource WHERE resource_id='dshres.tenant-a.node.win.1.dsh.win.1'"
