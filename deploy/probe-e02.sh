#!/bin/bash
# 用节点 mTLS 证书拉 E-02，检查 resource.nodeKeyId 与 session.status
set -u
BASE=https://eaagp.lcetron.com:4433
CERT=/opt/eaagp/secrets/mtls/node.win.1.pem
KEY=/opt/eaagp/secrets/mtls/node.win.1.key
CA=/opt/eaagp/secrets/mtls/server-ca.pem
RID=dshres.tenant-a.node.win.1.dsh.win.1

SID=$(echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT session_id FROM market_session ORDER BY created_at DESC LIMIT 1" 2>/dev/null | tr -d '\r')
echo "SID=$SID"

curl -sk "$BASE/api/v1/market/sessions/$SID/manifest" \
  --cert "$CERT" --key "$KEY" --cacert "$CA" -o /tmp/manifest.json -w 'http=%{http_code}\n'

python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/manifest.json'))
except Exception as e:
    print('parse failed:', e); raise SystemExit
if 'error' in d:
    print('error:', json.dumps(d['error'])[:300]); raise SystemExit
print('resource =', json.dumps(d.get('resource'), ensure_ascii=False))
sess = d.get('session') or {}
print('session.status =', sess.get('status'))
print('manifest.resource =', json.dumps((d.get('manifest') or {}).get('resource'), ensure_ascii=False))
PY
