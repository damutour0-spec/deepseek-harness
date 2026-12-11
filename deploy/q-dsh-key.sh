#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== id / node_key_id ==='
run "SELECT id||' | '||COALESCE(node_key_id,'(null)') FROM flt_dsh_resource"
echo '=== 由 node_public_key 复算的 keyId ==='
run "SELECT node_public_key FROM flt_dsh_resource LIMIT 1" > /tmp/pk.txt
python3 - <<'PY'
import hashlib
raw = open('/tmp/pk.txt', encoding='utf-8').read().strip()
if not raw:
    print('node_public_key 为空')
else:
    pem = raw.replace('\\n', '\n').strip()
    print('pub_len=%d' % len(raw))
    print('computed_keyId=key.' + hashlib.sha256(pem.encode('utf-8')).hexdigest()[:16])
PY
