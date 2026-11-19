#!/bin/bash
# 追加 RELEASE_TRUSTED_PUBLIC_KEYS（幂等）并重启 governance
set -eu
ENVF=/opt/eaagp/deploy/.env.prod
KEYS=$(cat /tmp/rel-trust.env 2>/dev/null || true)
if [ -z "$KEYS" ]; then echo "缺少 keys 输出，先跑 run-seed-e3.sh"; exit 1; fi
if grep -q '^RELEASE_TRUSTED_PUBLIC_KEYS=' "$ENVF"; then
  grep -v '^RELEASE_TRUSTED_PUBLIC_KEYS=' "$ENVF" > "$ENVF.tmp"
  mv "$ENVF.tmp" "$ENVF"
fi
echo "$KEYS" >> "$ENVF"
echo "已写入 RELEASE_TRUSTED_PUBLIC_KEYS"
grep -c '^RELEASE_TRUSTED_PUBLIC_KEYS=' "$ENVF"
cd /opt/eaagp/deploy
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d governance 2>&1 | tail -2
sleep 10
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
