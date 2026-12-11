#!/bin/bash
# 用 git HEAD 归档源码重建 governance 镜像并上线
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
TS=$(date +%Y%m%d-%H%M%S)
CT=deploy-governance-1
COMPOSE='cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod'

echo '=== [1/6] 解包 HEAD 归档 ==='
rm -rf /tmp/gov-head && mkdir -p /tmp/gov-head
tar -xzf /tmp/governance-head.tgz -C /tmp/gov-head || { echo EXTRACT_FAILED; exit 1; }
echo "  解包完成: $(find /tmp/gov-head/governance/src -name '*.ts' | wc -l) 个 .ts"

echo '=== [2/6] 与线上源码差异 ==='
diff -rq /tmp/gov-head/governance/src "$G/src" 2>/dev/null | head -20
echo "  差异条目: $(diff -rq /tmp/gov-head/governance/src "$G/src" 2>/dev/null | wc -l)"

echo '=== [3/6] 备份现有 governance ==='
echo "$PW" | sudo -S cp -a "$G" "/opt/eaagp/governance.bak-$TS" && echo "  备份: /opt/eaagp/governance.bak-$TS"

echo '=== [4/6] 同步源码 ==='
echo "$PW" | sudo -S cp -a /tmp/gov-head/governance/. "$G/" && echo SYNCED

echo '=== [5/6] 构建镜像 ==='
echo "$PW" | sudo -S bash -c "$COMPOSE build governance" 2>&1 | tail -6

echo '=== [6/6] 重建并验证 ==='
echo "$PW" | sudo -S bash -c "$COMPOSE up -d --force-recreate governance" 2>&1 | tail -3
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  [ "$code" = "200" ] && { echo "  healthz=200"; break; }
  sleep 1
done
echo -n '  P1-E3-01 fix in dist (CLOSED_SESSION_STATUSES): '
echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c CLOSED_SESSION_STATUSES /app/dist/delivery/session-api.js 2>/dev/null || echo 0'
echo -n '  dist .bak 残留: '
echo "$PW" | sudo -S docker exec $CT sh -c 'ls /app/dist/**/*.bak 2>/dev/null | wc -l'
echo -n '  撤销级联 in dist (TERMINATED): '
echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c TERMINATED /app/dist/market/grant.js 2>/dev/null || echo 0'
echo '  环境:'
echo "$PW" | sudo -S docker exec $CT sh -c 'echo "    NATS_URL=$NATS_URL"; test -n "$RELEASE_SIGNING_PRIVATE_KEY" && echo "    RELEASE_SIGNING=SET"; test -n "$DELIV_SESSION_MANIFEST_PRIVATE_KEY" && echo "    DELIV_SIGNING=SET"'
echo "$PW" | sudo -S docker inspect -f '  image={{.Image}} created={{.Created}}' $CT 2>/dev/null
echo -n '  https:4433/ -> '; curl -sk -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/
