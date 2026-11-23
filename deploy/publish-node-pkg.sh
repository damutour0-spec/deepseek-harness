#!/bin/bash
# 发布节点安装包到 Caddy 控制台静态目录（通过宿主机挂载路径写入）
set -u
PW="${EAAGP_SUDO_PW:?}"
SRC=/tmp/node-pkg-e3-7.zip
[ -f "$SRC" ] || { echo SRC_MISSING; exit 1; }

MOUNTS=$(echo "$PW" | sudo -S docker inspect deploy-caddy-1 --format '{{json .Mounts}}' 2>/dev/null)
HOSTDIR=$(printf '%s' "$MOUNTS" | python3 -c "
import sys, json
try:
    mounts = json.load(sys.stdin)
except Exception:
    print(''); raise SystemExit
for m in mounts:
    if m.get('Destination') == '/srv/console':
        print(m.get('Source','')); break
")
if [ -z "${HOSTDIR:-}" ]; then echo 'CONSOLE_MOUNT_NOT_FOUND'; echo "$MOUNTS" | head -c 400; exit 1; fi
echo "host dir = $HOSTDIR"
echo "$PW" | sudo -S cp "$SRC" "$HOSTDIR/node-pkg-e3-7.zip" || { echo COPY_FAILED; exit 1; }
echo "$PW" | sudo -S chmod 644 "$HOSTDIR/node-pkg-e3-7.zip"
echo -n 'sha256: '; sha256sum "$HOSTDIR/node-pkg-e3-7.zip" | awk '{print $1}'
echo -n 'https : '; curl -sk -o /dev/null -w 'code=%{http_code} size=%{size_download}\n' "https://eaagp.lcetron.com:4433/node-pkg-e3-7.zip"
echo "URL   : https://eaagp.lcetron.com:4433/node-pkg-e3-7.zip"
