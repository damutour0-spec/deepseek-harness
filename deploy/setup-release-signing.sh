#!/bin/bash
# 配置发布签名密钥 → 重启 governance → 给 rel.e3.001 签名 → 输出节点侧信任配置
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
CT=deploy-governance-1

echo '=== [1/4] 生成发布签名密钥对 ==='
echo "$PW" | sudo -S docker cp /tmp/gen-release-key.mjs $CT:/app/gen-release-key.mjs
KEYLINES=$(echo "$PW" | sudo -S docker exec $CT node /app/gen-release-key.mjs | tr -d '\r')
if ! echo "$KEYLINES" | grep -q '^RELEASE_SIGNING_PRIVATE_KEY='; then
  echo 'KEY_GEN_FAILED'; echo "$KEYLINES"; exit 1
fi

echo '=== [2/4] 写入 .env.prod（若尚未存在） ==='
if echo "$PW" | sudo -S grep -q '^RELEASE_SIGNING_PRIVATE_KEY=' "$ENVF" 2>/dev/null; then
  echo 'ALREADY_CONFIGURED（复用现有密钥）'
else
  echo "$KEYLINES" | echo "$PW" | sudo -S tee -a "$ENVF" >/dev/null
  echo 'APPENDED'
fi

echo '=== [3/4] 重启 governance ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d governance' 2>&1 | tail -2
for i in $(seq 1 40); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  [ "$code" = "200" ] && { echo 'healthz=200'; break; }
  sleep 1
done

echo '=== [4/4] 给 rel.e3.001 签名 ==='
PGPW=$(echo "$PW" | sudo -S grep '^POSTGRES_PASSWORD=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
echo "$PW" | sudo -S docker cp /tmp/seed-sign-release.mjs $CT:/app/seed-sign-release.mjs
echo "$PW" | sudo -S docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  $CT node /app/seed-sign-release.mjs
