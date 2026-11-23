#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
ART=ba.1795144085172
PKG=role.ck-01@1.0.0

echo '=== artifact 关键字段 ==='
q "SELECT 'compiler='||COALESCE(compiler_version,'-')||' runtime='||COALESCE(runtime_version,'-')||' dep_manifest_len='||COALESCE(length(dependency_manifest::text),0)||' bundle_refs='||COALESCE(profile_bundle_refs::text,'[]') FROM build_artifact WHERE id='$ART'"
echo '=== role_package ==='
q "SELECT 'id='||id||' role='||role_id||' assets='||COALESCE(left(assets::text,120),'{}')||' policies='||COALESCE(left(policies::text,80),'{}') FROM role_package WHERE id='$PKG'"
echo '=== role_package_assets（评估闭包要求全部 passed） ==='
q "SELECT 'count='||count(1) FROM role_package_assets WHERE role_package_id='$PKG'"
q "SELECT av.id||' | eval_status='||COALESCE(av.eval_status,'-') FROM role_package_assets rpa JOIN asset_version av ON av.id=rpa.asset_version_id WHERE rpa.role_package_id='$PKG'"
echo '=== release 状态 ==='
q "SELECT id||' | status='||status||' | digest='||left(COALESCE(content_digest,'-'),20) FROM package_release WHERE id='rel.1795144122924'"
echo '=== 该 role 的 tenant ==='
q "SELECT rd.id||' | tenant='||COALESCE(rd.tenant_id,'-') FROM role_definition rd WHERE rd.id='role.ck-01'"
echo '=== 现有 2 条评估属于哪些 artifact ==='
q "SELECT id||' | art='||COALESCE(artifact_id,'-')||' | status='||COALESCE(status,'-')||' | ds='||COALESCE(dataset_version,'-') FROM evaluation_runs ORDER BY created_at DESC"
