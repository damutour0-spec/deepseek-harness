#!/bin/bash
# 部署控制台静态资源到 Caddy 挂载目录，并验证公网 URL 命中新产物
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
TS=$(date +%Y%m%d-%H%M%S)
D=/opt/eaagp/console/dist
echo "=== 1) 备份现有 dist ==="
echo "$PW" | sudo -S bash -c "cd /opt/eaagp/console && tar -czf dist.bak-obs4-$TS.tar.gz dist 2>/dev/null; ls -lh dist.bak-obs4-$TS.tar.gz" 2>&1 | tail -2

echo '=== 2) 覆盖 dist ==='
echo "$PW" | sudo -S bash -c "rm -rf $D && mkdir -p $D && tar -xzf /tmp/console-dist.tar.gz -C /opt/eaagp/console && ls $D && ls $D/assets | head -4" 2>&1 | tail -6

echo '=== 3) 公网校验 ==='
HTML=$(curl -sk "$BASE/" -H 'Cache-Control: no-cache')
echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.(js|css)' | sort -u
JS=$(echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1)
if [ -n "$JS" ]; then
  curl -sk -o /dev/null -w "  asset=$JS status=%{http_code} type=%{content_type} size=%{size_download}\n" "$BASE/$JS"
fi
echo '=== 4) 旧产物是否被替换 ==='
ls "$D/assets" | head -6
echo "DEPLOY_TS=$TS"
