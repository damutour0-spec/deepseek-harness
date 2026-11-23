#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 各 RolePackage：声明数量 vs 引用行数 vs 资产评估情况 ==='
q "SELECT rp.id
      ||' | refs='||COALESCE((SELECT count(1) FROM role_package_assets a WHERE a.role_package_id=rp.id),0)
      ||' | declared_skills='||COALESCE(jsonb_array_length(COALESCE(rp.assets->'skills','[]'::jsonb)),0)
      ||' | declared_tools='||COALESCE(jsonb_array_length(COALESCE(rp.assets->'tools','[]'::jsonb)),0)
      ||' | declared_ctx='||COALESCE(jsonb_array_length(COALESCE(rp.assets->'contexts','[]'::jsonb)),0)
      ||' | declared_kb='||COALESCE(jsonb_array_length(COALESCE(rp.assets->'knowledge','[]'::jsonb)),0)
      ||' | assets_json='||left(COALESCE(rp.assets::text,'{}'),50)
   FROM role_package rp ORDER BY rp.created_at DESC LIMIT 10"
echo '=== role_package_assets 明细（若有） ==='
q "SELECT role_package_id||' -> '||asset_version_id||' ('||COALESCE(usage_type,'-')||')' FROM role_package_assets LIMIT 10"
echo '=== asset_version 与其通过的评估 ==='
q "SELECT av.id||' | kind='||ad.kind||' | eval_status='||COALESCE(av.eval_status,'-')
      ||' | passed_evals='||COALESCE((SELECT count(1) FROM asset_evaluation_runs aer WHERE aer.asset_version_id=av.id AND aer.status='passed' AND aer.content_digest=av.content_digest),0)
   FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id LIMIT 10"
