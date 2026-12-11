#!/bin/bash
# 紧急恢复：新镜像直接启动 dist/index.js（跳过 migrate-and-start 的入口 bug）
set -u
PW="${EAAGP_SUDO_PW:?}"
NEW=c3cd6ed483bf
echo '=== 1) 恢复新镜像 latest ==='
echo "$PW" | sudo -S docker tag "$NEW" deploy-governance:latest 2>&1 | tail -2
echo "$PW" | sudo -S docker images --format '{{.ID}} {{.Repository}}:{{.Tag}}' 2>/dev/null | grep deploy-governance | head -4
echo '=== 2) compose override：command 直接跑 dist/index.js ==='
echo "$PW" | sudo -S bash -c 'cat > /opt/eaagp/deploy/docker-compose.override.yml <<EOF
services:
  governance:
    command: ["node","dist/index.js"]
EOF
cat /opt/eaagp/deploy/docker-compose.override.yml'
echo '=== 3) 重建容器 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.yml --env-file .env.prod up -d --force-recreate governance 2>&1 | tail -5'
echo '=== 4) 等待并校验 ==='
sleep 15
echo "$PW" | sudo -S docker ps --filter name=deploy-governance-1 --format '{{.Status}}' 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo "$PW" | sudo -S docker logs --tail 10 deploy-governance-1 2>&1 | tail -10
echo 'RECOVER_DONE'
