#!/bin/bash
# 测试 mTLS 节点注册（经 Caddy 转发指纹）
set -u
BASE=https://eaagp.lcetron.com:4433
TOKEN="${EAAGP_ENROLL_TOKEN:?set EAAGP_ENROLL_TOKEN}"
CERT=/opt/eaagp/secrets/mtls/node.win.1.pem
KEY=/opt/eaagp/secrets/mtls/node.win.1.key
CA=/opt/eaagp/secrets/mtls/server-ca.pem

echo "=== 1. 无证书（应 401）==="
curl -sk -X POST "$BASE/api/v1/nodes" --resolve eaagp.lcetron.com:4433:127.0.0.1 \
  -H 'content-type: application/json' \
  -d "{\"id\":\"node.win.1\",\"name\":\"node.win.1\",\"enrollmentToken\":\"$TOKEN\"}" \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -2

echo "=== 2. 带 mTLS 证书（应 200/enrolled）==="
curl -sk -X POST "$BASE/api/v1/nodes" --resolve eaagp.lcetron.com:4433:127.0.0.1 \
  --cert "$CERT" --key "$KEY" --cacert "$CA" \
  -H 'content-type: application/json' \
  -d "{\"id\":\"node.win.1\",\"name\":\"node.win.1\",\"enrollmentToken\":\"$TOKEN\"}" \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -3

echo "=== 3. 节点表 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance \
  -c "SELECT id, certificate_fingerprint, enrollment_status FROM node WHERE id='node.win.1'" 2>&1 | tail -4
