#!/bin/bash
# 用节点 mTLS 证书测会话清单
set -u
BASE=https://eaagp.lcetron.com:4433
CERT=/opt/eaagp/secrets/mtls/node.win.1.pem
KEY=/opt/eaagp/secrets/mtls/node.win.1.key
CA=/opt/eaagp/secrets/mtls/server-ca.pem
RID=dshres.tenant-a.node.win.1.dsh.win.1
echo "=== 节点身份列会话 ==="
curl -sk "$BASE/api/v1/market/sessions?resourceId=$RID" \
  --cert "$CERT" --key "$KEY" --cacert "$CA" -w '\nstatus=%{http_code}\n' 2>&1 | tail -4
echo "=== 会话表 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -c "SELECT session_id, status, resource_id FROM market_session ORDER BY created_at DESC LIMIT 3" 2>&1 | tail -4
