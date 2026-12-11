#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== E3 岗位包 rpkg.001 的资产闭包 ==='
q "SELECT 'role_package_assets='||count(1) FROM role_package_assets WHERE role_package_id='rpkg.001'"
echo '=== E3 release rel.e3.001 是否有真实审批人/时间 ==='
q "SELECT id||' | status='||status||' | approved_by='||COALESCE(approved_by,'(null)')||' | approved_at='||COALESCE(approved_at::text,'(null)')||' | signed='||(CASE WHEN signature IS NULL THEN 'no' ELSE 'yes' END) FROM package_release WHERE id='rel.e3.001'"
echo '=== E3 release 是否有评估绑定 ==='
q "SELECT 'evaluations_for_rel_e3='||count(1) FROM evaluation_runs WHERE release_id='rel.e3.001'"
q "SELECT 'evaluations_for_art001='||count(1) FROM evaluation_runs WHERE artifact_id='art.001'"
echo '=== 各租户的资产中心数据量 ==='
q "SELECT 'asset_definition 总数='||count(1) FROM asset_definition"
q "SELECT COALESCE(tenant_id,'(null)')||' : '||count(1) FROM asset_definition GROUP BY tenant_id"
q "SELECT 'asset_version 总数='||count(1) FROM asset_version"
echo '=== asset_evaluation_runs 表是否存在/数量 ==='
q "SELECT 'asset_eval_runs='||count(1) FROM asset_evaluation_runs" 2>/dev/null || echo '  (表不存在或无权限)'
echo '=== role_package 概览 ==='
q "SELECT id||' | role='||role_id||' | assets='||COALESCE(left(assets::text,60),'{}') FROM role_package ORDER BY created_at DESC LIMIT 6"
