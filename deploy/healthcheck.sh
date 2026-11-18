#!/bin/bash
# EAAGP 巡检脚本（试点用）：容器 + healthz + 磁盘 + 证书到期
set -u
BASE="/opt/eaagp/deploy"
OUT=""
FAIL=0

cd "$BASE" 2>/dev/null || { echo "FAIL: $BASE 不存在"; exit 1; }

echo "=== $(date '+%F %T') EAAGP 巡检 ==="

echo "--- 容器 ---"
docker compose -f docker-compose.prod.yml --env-file .env.prod ps --format '{{.Name}} {{.Status}}' 2>&1

echo "--- healthz ---"
CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 https://eaagp.lcetron.com:4433/healthz 2>/dev/null)
echo "healthz=$CODE"
[ "$CODE" = "200" ] || FAIL=1

echo "--- 内网 healthz ---"
CODE2=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:8080/healthz 2>/dev/null)
echo "lan_healthz=$CODE2"

echo "--- 磁盘 ---"
df -h / | tail -1

echo "--- 证书到期 ---"
echo | openssl s_client -connect 127.0.0.1:4433 -servername eaagp.lcetron.com 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null || echo "无法读取"

echo "--- 企业微信连通 ---"
curl -s -o /dev/null -w 'qyapi=%{http_code}\n' --max-time 8 https://qyapi.weixin.qq.com/cgi-bin/gettoken 2>/dev/null

if [ "$FAIL" = "1" ]; then
  echo "RESULT=FAIL"
  exit 1
fi
echo "RESULT=OK"
