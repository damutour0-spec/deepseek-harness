#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
TS=$(date +%Y%m%d-%H%M%S)
ENVF=/opt/eaagp/deploy/.env.prod
echo "$PW" | sudo -S cp -a "$ENVF" "$ENVF.bak-$TS" && echo "  备份: $ENVF.bak-$TS"
echo "$PW" | sudo -S python3 /tmp/merge-release-trust.py || { echo MERGE_FAILED; exit 1; }

echo '=== 重建 governance ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate governance' 2>&1 | tail -3
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz || true)
  [ "$code" = "200" ] && { echo "  healthz=200"; break; }
  sleep 1
done
echo -n '  容器内信任项数: '
echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'printf "%s" "$RELEASE_TRUSTED_PUBLIC_KEYS"' 2>/dev/null | tr -d '\r' | python3 -c "
import sys, json
raw = sys.stdin.read().strip()
data = raw
for _ in range(3):
    if isinstance(data, str):
        data = json.loads(data)
    else:
        break
items = data.get('keys') if isinstance(data, dict) else data
print(len(items) if isinstance(items, list) else 'n/a')
for it in (items if isinstance(items, list) else []):
    print('   -', it.get('keyId'))
"
