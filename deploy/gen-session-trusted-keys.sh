#!/bin/bash
# 生成节点侧 SESSION_TRUSTED_PUBLIC_KEYS（keyId 必须与治理侧 keyIdForPublicKey 一致）
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
PUB=$(echo "$PW" | sudo -S docker exec deploy-governance-1 printenv DELIV_SESSION_MANIFEST_PUBLIC_KEY 2>/dev/null | tr -d '\r')
if [ -z "$PUB" ]; then echo "MISSING_PUBLIC_KEY"; exit 1; fi
python3 - "$PUB" <<'PY'
import hashlib, json, sys
pub = sys.argv[1].replace('\\n', '\n').strip() + '\n'
# 与 governance keyIdForPublicKey 完全一致：'key.' + sha256(publicKey.trim())[:16]
kid = 'key.' + hashlib.sha256(pub.strip().encode('utf-8')).hexdigest()[:16]
print('KEY_ID=' + kid)
print('SESSION_TRUSTED_PUBLIC_KEYS=' + json.dumps([{ 'keyId': kid, 'publicKey': pub }], ensure_ascii=False))
PY
