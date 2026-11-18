#!/bin/bash
set -e
echo "=== 1. 签名密钥 ==="
mkdir -p /opt/eaagp/.runtime/security
cd /opt/eaagp/.runtime/security
if [ ! -f release-signing-private.pem ]; then
  openssl genpkey -algorithm ED25519 -out release-signing-private.pem
  openssl pkey -in release-signing-private.pem -pubout -out release-signing-public.pem
fi
chmod 600 release-signing-private.pem
chmod 644 release-signing-public.pem
echo KEYS_OK
ls -l

echo "=== 2. 构建并启动 ==="
cd /opt/eaagp/deploy
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build 2>&1 | tail -20

echo "=== 3. 状态 ==="
docker compose -f docker-compose.prod.yml ps
echo "=== 4. 端口 ==="
ss -lntp 2>/dev/null | grep -E ':4433|:3000|:5432' || true
