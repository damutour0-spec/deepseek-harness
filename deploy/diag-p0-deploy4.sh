#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== images ==='
echo "$PW" | sudo -S docker images --format '{{.ID}} {{.Repository}}:{{.Tag}} {{.CreatedAt}}' 2>/dev/null | grep deploy-governance
echo '=== 容器 ==='
echo "$PW" | sudo -S docker inspect -f 'Image={{.Image}} Cmd={{json .Config.Cmd}} Status={{.State.Status}}' deploy-governance-1 2>/dev/null | tr -d '\r'
echo '=== compose config (governance) ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.yml --env-file .env.prod config governance 2>/dev/null | head -40' | grep -E 'image|command|build' -A2 | head -20
echo '=== override 文件 ==='
echo "$PW" | sudo -S cat /opt/eaagp/deploy/docker-compose.override.yml 2>/dev/null
echo '=== compose 项目名 ==='
echo "$PW" | sudo -S docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' deploy-governance-1 2>/dev/null | tr -d '\r'
