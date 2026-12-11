#!/bin/bash
# 只读：查清 governance 的构建/迁移/备份方式（部署前勘察）
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== compose governance 服务定义 ==='
sed -n '/^  governance:/,/^  [a-z]/p' /opt/eaagp/deploy/docker-compose.prod.yml | head -30
echo '=== Dockerfile ==='
ls -la /opt/eaagp/governance/Dockerfile* 2>/dev/null
head -25 /opt/eaagp/governance/Dockerfile 2>/dev/null
echo '=== 启动时是否自动迁移 ==='
grep -n "runMigrations\|migrations.mjs\|migrate" /opt/eaagp/governance/src/index.ts 2>/dev/null | head -6
echo '=== 当前迁移版本 ==='
# QA P0 C4-1：schema_migrations 的列是 filename；失败必须可见（不静默）。
echo "$PW" | sudo -S -p '' docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -v ON_ERROR_STOP=1 -c "SELECT filename FROM schema_migrations ORDER BY filename DESC LIMIT 3" 2>&1 | tr -d '\r'
echo '=== 现有 governance 目录大小/是否 git ==='
du -sh /opt/eaagp/governance 2>/dev/null; ls -d /opt/eaagp/governance/.git 2>/dev/null || echo '(no .git)'
echo '=== 容器内 node 版本 ==='
echo "$PW" | sudo -S docker exec deploy-governance-1 node -p "process.version" 2>/dev/null | tr -d '\r'
echo '=== 健康检查 ==='
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://127.0.0.1:4433/healthz -H 'Host: eaagp.lcetron.com' 2>/dev/null || echo 'healthz 探测失败'
