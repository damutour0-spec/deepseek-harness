#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
echo '=== governance 容器 NATS 相关 env ==='
echo "$PW" | sudo -S docker exec deploy-governance-1 env 2>/dev/null | grep -E '^(NATS|DATABASE_URL|PORT)=' | sed -E 's#(DATABASE_URL=postgres://[^:]+:)[^@]+@#\1<redacted>@#'
echo '=== nats 容器端口 ==='
echo "$PW" | sudo -S docker port deploy-nats-1 2>/dev/null
echo '=== compose 中 governance 的 NATS_URL 映射 ==='
echo "$PW" | sudo -S grep -n -A 2 -B 2 'NATS_URL' /opt/eaagp/deploy/docker-compose.prod.yml 2>/dev/null | head -20
