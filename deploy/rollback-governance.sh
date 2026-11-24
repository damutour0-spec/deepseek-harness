#!/bin/bash
# 紧急回滚 governance 到上一个可用镜像（2026-11-23 C2 期镜像），恢复服务
set -u
PW="${EAAGP_SUDO_PW:?}"
OLD=d78609248b4e
echo '=== 1) 标记旧镜像为 latest ==='
echo "$PW" | sudo -S docker tag "$OLD" deploy-governance:latest 2>&1 | tail -2
echo "$PW" | sudo -S docker images --format '{{.ID}} {{.Repository}}:{{.Tag}}' 2>/dev/null | grep deploy-governance | head -4
echo '=== 2) 重建容器（旧镜像）==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.yml --env-file .env.prod up -d --force-recreate governance 2>&1 | tail -6'
echo '=== 3) 等待并校验 ==='
sleep 20
echo "$PW" | sudo -S docker ps --filter name=deploy-governance-1 --format '{{.Status}} | {{.Image}}' 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo "$PW" | sudo -S docker logs --tail 12 deploy-governance-1 2>&1 | tail -12
echo 'ROLLBACK_DONE'
