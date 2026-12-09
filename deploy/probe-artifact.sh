#!/bin/bash
set -u
BASE=https://eaagp.lcetron.com:4433
CERT=/opt/eaagp/secrets/mtls/node.win.1.pem
KEY=/opt/eaagp/secrets/mtls/node.win.1.key
CA=/opt/eaagp/secrets/mtls/server-ca.pem
curl -sk "$BASE/api/v1/build-artifacts/art.001" --cert "$CERT" --key "$KEY" --cacert "$CA" -o /tmp/art.json -w 'http=%{http_code}\n'
python3 - <<'PY'
import json
try:
    d = json.load(open('/tmp/art.json'))
except Exception as e:
    print('parse failed:', e); raise SystemExit
if 'error' in d:
    print('error:', json.dumps(d['error'], ensure_ascii=False)[:300]); raise SystemExit
print('keys =', sorted(d.keys()))
print('content_digest =', d.get('content_digest'))
print('has patch =', isinstance(d.get('patch'), list), '| patch len =', len(d.get('patch') or []))
print('profile_bundle_refs =', json.dumps(d.get('profile_bundle_refs'))[:200])
print('dependency_manifest =', json.dumps(d.get('dependency_manifest'))[:200])
PY
