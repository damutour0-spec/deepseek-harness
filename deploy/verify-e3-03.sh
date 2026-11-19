#!/bin/bash
# 用新镜像重建 governance 并验证撤权级联已固化在镜像里
set -u
PW="${EAAGP_SUDO_PW:?need EAAGP_SUDO_PW}"
CT=deploy-governance-1
COMPOSE='cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod'

echo '=== [1] 用新镜像重建容器 ==='
echo "$PW" | sudo -S bash -c "$COMPOSE up -d --force-recreate governance" 2>&1 | tail -3
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  [ "$code" = "200" ] && { echo "healthz=200"; break; }
  sleep 1
done

echo '=== [2] 容器镜像与创建时间 ==='
echo "$PW" | sudo -S docker inspect -f 'image={{.Image}} created={{.Created}}' $CT

echo '=== [3] 镜像内产物验证（应来自构建，而非热替换） ==='
echo -n 'dist/market/grant.js TERMINATED 次数: '
echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c TERMINATED /app/dist/market/grant.js'
echo -n 'dist 下 .bak 残留: '
echo "$PW" | sudo -S docker exec $CT sh -c 'ls /app/dist/market/*.bak 2>/dev/null | wc -l'

echo '=== [4] 关键环境 ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'echo NATS_URL=$NATS_URL'
echo "$PW" | sudo -S docker exec $CT sh -c 'test -n "$RELEASE_SIGNING_PRIVATE_KEY" && echo RELEASE_SIGNING_PRIVATE_KEY=SET || echo RELEASE_SIGNING_PRIVATE_KEY=UNSET'
echo "$PW" | sudo -S docker exec $CT sh -c 'test -n "$DELIV_SESSION_MANIFEST_PRIVATE_KEY" && echo DELIV_SESSION_MANIFEST_PRIVATE_KEY=SET || echo DELIV_SESSION_MANIFEST_PRIVATE_KEY=UNSET'
