#!/bin/bash
# 部署二期 P0（governance + console），gate 默认 off
set -u
PW="${EAAGP_SUDO_PW:?}"
export EAAGP_SUDO_PW="$PW"
BASE=https://eaagp.lcetron.com:4433
TS=$(date +%Y%m%d-%H%M%S)
D=/opt/eaagp/console/dist

echo '=== 1) 解包 governance 源码 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/governance && tar -xzf /tmp/c2-governance.tar.gz && echo extracted && ls src/ontology-compiler.ts src/ontology-delivery.ts src/asset-type-registry.ts 2>&1 | tail -3'

echo '=== 2) 重建 governance ==='
bash /tmp/deploy-c2b.sh 2>&1 | tail -8

echo '=== 3) 部署 console（保留目录 inode）==='
echo "$PW" | sudo -S bash -c "cd /opt/eaagp/console && tar -czf dist.bak-p0-$TS.tar.gz dist 2>/dev/null; find $D -mindepth 1 -delete 2>/dev/null; tar -xzf /tmp/console-dist.tar.gz -C /opt/eaagp/console 2>/dev/null || tar -xzf /tmp/console-dist.tar.gz -C /opt/eaagp/console/dist; ls $D | head -3; ls $D/assets | head -4"

echo '=== 4) 健康与公网校验 ==='
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
HTML=$(curl -sk -H 'Cache-Control: no-cache' "$BASE/")
echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.(js|css)' | sort -u
JS=$(echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1)
if [ -n "$JS" ]; then curl -sk -o /dev/null -w "  asset=$JS status=%{http_code} size=%{size_download}\n" "$BASE/$JS"; fi

echo '=== 5) 新迁移/表检查 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'migrations='||string_agg(version,',' ORDER BY version DESC) FROM (SELECT DISTINCT version FROM schema_migrations ORDER BY version DESC LIMIT 6) x" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'tables='||string_agg(table_name,',' ORDER BY table_name) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('asset_type','asset_type_schema','asset_artifact','asset_permission','asset_lifecycle_event','session_ontology_load','ontology_spec')" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker inspect -f 'started={{.State.StartedAt}}' deploy-governance-1 2>/dev/null | tr -d '\r'
echo 'DEPLOY_P0_DONE'
