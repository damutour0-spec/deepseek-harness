#!/bin/bash
# 1) 重建 governance 容器以应用 NATS_URL  2) 热替换编译产物 grant.js  3) 重启
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
CT=deploy-governance-1
COMPOSE='cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod'

wait_health() {
  for i in $(seq 1 45); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
    [ "$code" = "200" ] && { echo "healthz=200"; return 0; }
    sleep 1
  done
  echo "healthz TIMEOUT"; return 1
}

echo '=== [1/4] 重建 governance（应用 NATS_URL） ==='
echo "$PW" | sudo -S bash -c "$COMPOSE up -d --force-recreate governance" 2>&1 | tail -3
wait_health

echo '=== [2/4] 校验 NATS_URL 已注入 ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'test -n "$NATS_URL" && echo NATS_URL=$NATS_URL || echo NATS_URL=MISSING'

echo '=== [3/4] 热替换 dist/market/grant.js ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'cp /app/dist/market/grant.js /app/dist/market/grant.js.bak && echo BACKUP_OK'
echo "$PW" | sudo -S docker cp /tmp/grant.js $CT:/app/dist/market/grant.js
echo -n 'TERMINATED occurrences in deployed file: '
echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c TERMINATED /app/dist/market/grant.js'

echo '=== [4/4] 重启并等待健康 ==='
echo "$PW" | sudo -S bash -c "$COMPOSE restart governance" 2>&1 | tail -2
wait_health
echo '=== 最终 env 复核 ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'test -n "$NATS_URL" && echo NATS_URL=$NATS_URL || echo NATS_URL=MISSING'
