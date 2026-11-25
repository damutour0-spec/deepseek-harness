#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
echo '=== 镜像时间 ==='
echo "$PW" | sudo -S docker images --format '{{.ID}} {{.Repository}}:{{.Tag}} {{.CreatedAt}} {{.Size}}' 2>/dev/null | grep deploy-governance | head -3
echo '=== 构建（完整尾部）==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml build governance 2>&1" | tail -40
echo '=== 启动 ==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d governance 2>&1" | tail -6
sleep 20
echo '=== 容器 ==='
echo "$PW" | sudo -S docker inspect -f 'Image={{.Image}} Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' deploy-governance-1 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo "$PW" | sudo -S docker logs --tail 20 deploy-governance-1 2>&1 | tail -12
echo 'DIAG_BUILD_DONE'
