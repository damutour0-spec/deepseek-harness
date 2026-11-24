#!/bin/bash
# 用 prod compose + override(command=dist/index.js) 恢复服务
set -u
PW="${EAAGP_SUDO_PW:?}"
cd /opt/eaagp/deploy
echo '=== 1) 重建（prod compose + override）==='
echo "$PW" | sudo -S docker compose -f docker-compose.prod.yml -f docker-compose.override.yml --env-file .env.prod up -d --force-recreate governance 2>&1 | tail -5
sleep 15
echo '=== 2) 状态 ==='
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} Image={{.Config.Image}}' deploy-governance-1 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo '=== 3) 容器 env DATABASE_URL（脱敏）==='
echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'printenv DATABASE_URL' 2>/dev/null | sed -E 's#(://[^:]+:)[^@]+@#\1***@#'
echo '=== 4) 最近日志（看 DB 错误是否消失）==='
echo "$PW" | sudo -S docker logs --tail 25 deploy-governance-1 2>&1 | grep -iE "listening|error|FATAL|password|heartbeat" | tail -10
echo 'RECOVER3_DONE'
