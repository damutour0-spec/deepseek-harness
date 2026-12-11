#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== 容器 env（脱敏）==='
echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'printenv | grep -iE "DATABASE|POSTGRES|PG" | sed -E "s/(PASSWORD|PASS)=.*/\1=***/"' 2>/dev/null | tr -d '\r'
echo '=== compose governance env ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.yml -f docker-compose.override.yml --env-file .env.prod config governance 2>/dev/null' | grep -A12 'environment' | sed -E 's/(PASSWORD|PASS):.*/\1: ***/' | head -20
echo '=== .env.prod DATABASE_URL 段（脱敏）==='
echo "$PW" | sudo -S grep -E '^DATABASE_URL=' /opt/eaagp/deploy/.env.prod 2>/dev/null | sed -E 's#(://[^:]+:)[^@]+@#\1***@#'
echo '=== postgres 密码来源 ==='
echo "$PW" | sudo -S grep -E '^POSTGRES_' /opt/eaagp/deploy/.env.prod 2>/dev/null | sed -E 's/(PASSWORD=).*/\1***/'
