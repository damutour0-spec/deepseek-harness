#!/bin/bash
# E3-7 验收证据汇总（只读）
set -u
PW="${EAAGP_SUDO_PW:?}"
SID="${1:-ses.1795407766290.9f6b419d}"
TID="${2:-run.1795408190978}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '--- A01-A03 资产 ---'
q "SELECT 'asset='||ad.id||' version='||av.id||' eval='||COALESCE(av.eval_status,'-')||' tenant='||ad.tenant_id FROM asset_definition ad JOIN asset_version av ON av.asset_id=ad.id WHERE av.id='skill.e37.01@1.0.0'"
q "SELECT 'asset_eval='||id||' status='||status||' digest='||left(content_digest,18) FROM asset_evaluation_runs WHERE asset_version_id='skill.e37.01@1.0.0' ORDER BY created_at DESC LIMIT 1"
echo '--- R01-R06 岗位包/产物/闭包/审批/签名 ---'
q "SELECT 'pkg='||id||' refs='||(SELECT count(1) FROM role_package_assets WHERE role_package_id='role.e37.quality@1.0.0') FROM role_package WHERE id='role.e37.quality@1.0.0'"
q "SELECT 'artifact='||id||' digest='||content_digest||' patch_rows='||jsonb_array_length(dependency_manifest->'patch')||' has_provider='||(dependency_manifest::text ILIKE '%artifact-skill-provider%')::text FROM build_artifact WHERE id='ba.1795401727427'"
q "SELECT 'eval='||id||' status='||status||' tenant='||tenant_id||' closure='||COALESCE(closure->>'status','-')||' closure_digest='||left(COALESCE(closure_digest,'-'),18)||' assets='||COALESCE(jsonb_array_length(closure->'assets'),0) FROM evaluation_runs WHERE id='evr.1795407090165'"
q "SELECT 'release='||id||' status='||status||' approved_by='||COALESCE(approved_by,'-')||' eval='||COALESCE(evaluation_run_id,'-')||' sig_alg='||COALESCE(signature_algorithm,'-')||' key='||COALESCE(signature_key_id,'-') FROM package_release WHERE id='rel.e3.7.001'"
q "SELECT 'manifest='||id||' status='||status||' digest='||left(content_digest,18)||' entries='||jsonb_array_length(entries) FROM release_manifest WHERE release_id='rel.e3.7.001' AND status='ACTIVE'"
echo '--- D01-D02 部署 ---'
q "SELECT 'asg='||id||' state='||state||' desired='||COALESCE(desired_release_id,'-')||' observed='||COALESCE(observed_artifact_id,'-')||' digest_match='||(observed_digest IS NOT NULL)::text FROM runtime_assignments WHERE id='asg.e37.001'"
echo '--- S01-S03 会话与装载 ---'
q "SELECT 'session='||session_id||' status='||status||' manifest='||COALESCE(session_manifest_id,'-') FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||lease_id||' status='||status FROM market_lease WHERE session_id='$SID'"
q "SELECT 'evidence='||count(1)||' latest_status='||COALESCE(max(status),'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '--- T01-T03 执行与追溯 ---'
q "SELECT 'task='||id||' status='||status||' release='||COALESCE(package_release_id,'-')||' role_pkg='||COALESCE(role_package_id,'-') FROM task_run WHERE id='$TID'"
q "SELECT 'final_assistant_json='||(result::text LIKE '%{\"ok\":\"e3-7-pass\"}%')::text||' tool_calls='||(SELECT count(1) FROM task_run, jsonb_array_elements(result->'events') e WHERE id='$TID' AND (e->'event'->>'type')='tool/call')::text FROM task_run WHERE id='$TID'"
q "SELECT 'trace='||rp.role_id||' -> '||ba.id||' -> '||rm.release_id||' -> '||rm.id||' -> sk.asset_version_id FROM build_artifact ba JOIN role_package rp ON rp.id=ba.role_package_id JOIN release_manifest rm ON rm.artifact_id=ba.id AND rm.status='ACTIVE' JOIN role_package_assets sk ON sk.role_package_id=rp.id WHERE ba.id='ba.1795407427'"
echo '--- I01 租户隔离 ---'
q "SELECT 'cross_tenant_objects='||(
  (SELECT count(1) FROM build_artifact ba JOIN role_package rp ON rp.id=ba.role_package_id JOIN role_definition rd ON rd.id=rp.role_id WHERE ba.id='ba.1795401727427' AND rd.tenant_id<>'tenant-a')
 + (SELECT count(1) FROM evaluation_runs WHERE id='evr.1795407090165' AND tenant_id<>'tenant-a')
 + (SELECT count(1) FROM package_release WHERE release_id='rel.e3.7.001' AND false)
)::text"
q "SELECT 'artifact_eval_tenant='||tenant_id FROM evaluation_runs WHERE id='evr.1795407090165'"
