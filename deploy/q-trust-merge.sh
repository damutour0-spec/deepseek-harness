#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
CT=deploy-governance-1
echo '=== RELEASE_TRUSTED_PUBLIC_KEYS（现有信任项 keyId 列表） ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'printf "%s" "$RELEASE_TRUSTED_PUBLIC_KEYS"' 2>/dev/null | tr -d '\r' | python3 -c "
import sys, json
raw = sys.stdin.read().strip()
if not raw:
    print('  (empty)'); raise SystemExit
try:
    data = json.loads(raw)
except Exception as e:
    print('  not JSON:', e, '| head:', raw[:120]); raise SystemExit
items = data.get('keys') if isinstance(data, dict) else data
if isinstance(items, dict):
    items = [{'keyId': k, 'publicKey': v} for k, v in items.items()]
print('  count=', len(items))
for it in items:
    if isinstance(it, dict):
        pem = str(it.get('publicKey') or '')
        print('  keyId=', it.get('keyId'), '| pemHead=', pem.splitlines()[0][:40] if pem else '(none)')
"
echo '=== RELEASE_SIGNING_PUBLIC_KEY 的 keyId（与私钥同源） ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'printf "%s" "$RELEASE_SIGNING_PUBLIC_KEY"' 2>/dev/null | tr -d '\r' | python3 -c "
import sys, hashlib
pem = sys.stdin.read().strip()
print('  pemHead=', pem.splitlines()[0][:40] if pem else '(empty)')
print('  computed keyId=key.' + hashlib.sha256(pem.encode()).hexdigest()[:16] if pem else '  no key')
"
echo '=== .env.prod 中相关行名（不打印值） ==='
echo "$PW" | sudo -S grep -nE '^RELEASE_(TRUSTED_PUBLIC_KEYS|SIGNING_PUBLIC_KEY|SIGNING_PRIVATE_KEY)=' /opt/eaagp/deploy/.env.prod 2>/dev/null | sed -E 's/=.*/=<redacted>/'
