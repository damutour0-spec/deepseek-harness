#!/bin/bash
# 部署二期 P0（governance + console），gate 默认 off
# QA P0 C4-1：schema_migrations 的实际列是 filename（不是 version）；错误不得被 2>/dev/null 吞掉。
# 本脚本的 DB 断言失败会打印原始错误并让脚本以非零退出（硬失败可见）。
set -u
PW="${EAAGP_SUDO_PW:?}"
export EAAGP_SUDO_PW="$PW"
BASE=https://eaagp.lcetron.com:4433
TS=$(date +%Y%m%d-%H%M%S)
D=/opt/eaagp/console/dist
FAILED=0

# DB 断言：捕获 psql 的 stderr；失败 → 打印 rc/错误/SQL 并置 FAILED（不静默）。
# sudo -p '' 抑制密码提示，避免把 sudo 提示混进被捕获的输出，也不需要 2>/dev/null。
db_check() {
  local sql="$1" out rc
  out=$(echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -v ON_ERROR_STOP=1 -c "$sql" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "DB_CHECK_FAILED rc=$rc sql=$sql" >&2
    printf '%s\n' "$out" | tr -d '\r' >&2
    FAILED=1
    return 0
  fi
  printf '%s\n' "$out" | tr -d '\r'
}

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
db_check "SELECT 'migrations='||COALESCE(string_agg(filename,',' ORDER BY filename DESC),'(none)') FROM (SELECT DISTINCT filename FROM schema_migrations ORDER BY filename DESC LIMIT 6) x"
db_check "SELECT 'tables='||COALESCE(string_agg(table_name,',' ORDER BY table_name),'(none)') FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('asset_type','asset_type_schema','asset_artifact','asset_permission','asset_lifecycle_event','session_ontology_load','ontology_spec')"
echo "$PW" | sudo -S -p '' docker inspect -f 'started={{.State.StartedAt}}' deploy-governance-1 2>&1 | tr -d '\r'
echo "DEPLOY_P0_DONE failed=$FAILED"
exit "$FAILED"
