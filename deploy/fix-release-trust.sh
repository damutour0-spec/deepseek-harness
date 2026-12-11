#!/bin/bash
# 把治理面真实发布签名公钥合并进 RELEASE_TRUSTED_PUBLIC_KEYS（保留既有信任项）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
TS=$(date +%Y%m%d-%H%M%S)
echo "$PW" | sudo -S cp -a "$ENVF" "$ENVF.bak-$TS" && echo "  备份: $ENVF.bak-$TS"

echo "$PW" | sudo -S python3 - "$ENVF" <<'PY'
import hashlib, json, re, sys
path = sys.argv[1]
lines = open(path, encoding='utf-8').read().splitlines(keepends=True)
def get(key):
    for line in lines:
        if line.startswith(key + '='):
            return line.rstrip('\n').split('=', 1)[1]
    return None

trusted_raw = get('RELEASE_TRUSTED_PUBLIC_KEYS') or '[]'
signing_raw = get('RELEASE_SIGNING_PUBLIC_KEY') or ''
if not signing_raw:
    print('SIGNING_PUBLIC_KEY_MISSING'); raise SystemExit(1)

try:
    trusted = json.loads(trusted_raw)
    if isinstance(trusted, dict):
        trusted = trusted.get('keys') or [{'keyId': k, 'publicKey': v} for k, v in trusted.items()]
except Exception:
    trusted = []

signing_pem = signing_raw.replace('\\n', '\n').strip() + '\n'
signing_key_id = 'key.' + hashlib.sha256(signing_pem.encode()).hexdigest()[:16]
print('  签名钥 keyId=', signing_key_id)

ids = {item.get('keyId') for item in trusted if isinstance(item, dict)}
if signing_key_id not in ids:
    trusted.append({'keyId': signing_key_id, 'publicKey': signing_pem})
merged = json.dumps(trusted, ensure_ascii=False, separators=(',', ':'))

out = []
for line in lines:
    if line.startswith('RELEASE_TRUSTED_PUBLIC_KEYS='):
        out.append('RELEASE_TRUSTED_PUBLIC_KEYS=' + merged + '\n')
    else:
        out.append(line)
open(path, 'w', encoding='utf-8').write(''.join(out))
print('  合并后信任项数=', len(trusted))
for item in trusted:
    print('   -', item.get('keyId'))
PY

echo '=== 重建 governance 容器 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate governance' 2>&1 | tail -3
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  [ "$code" = "200" ] && { echo "  healthz=200"; break; }
  sleep 1
done
echo -n '  容器内信任项数: '
echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'printf "%s" "$RELEASE_TRUSTED_PUBLIC_KEYS"' 2>/dev/null | tr -d '\r' | python3 -c "import sys,json;d=json.load(sys.stdin);print(len(d) if isinstance(d,list) else 'n/a')" 2>/dev/null || echo 'parse-failed'
