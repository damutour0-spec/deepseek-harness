#!/bin/bash
# 重启 governance 重载 fleet 快照，再重跑 E3-2
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
echo '=== 重启 governance ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod restart governance' 2>&1 | tail -3
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  if [ "$code" = "200" ]; then echo "healthz=200"; break; fi
  sleep 1
done
echo '=== E-02 返回的 resource 快照检查（新会话后） ==='
bash /tmp/run-e3-2.sh
