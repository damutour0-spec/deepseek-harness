#!/bin/bash
# 修复挂载 inode 变更：重建 caddy 容器（不改 Caddyfile），然后验证公网静态产物
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
echo '=== 1) 重建 caddy 容器 ==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file $D/.env.prod -f docker-compose.prod.yml up -d --force-recreate caddy" 2>&1 | tail -5
sleep 6
echo '=== 2) 容器内目录 ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'ls -la /srv/console | head -5' 2>&1
echo '=== 3) 公网首页 ==='
curl -sk -o /tmp/idx.html -w 'root=%{http_code} size=%{size_download}\n' "$BASE/"
head -c 180 /tmp/idx.html; echo
JS=$(grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' /tmp/idx.html | head -1)
echo "  asset=$JS"
if [ -n "$JS" ]; then curl -sk -o /dev/null -w '  js_status=%{http_code} size=%{size_download} type=%{content_type}\n' "$BASE/$JS"; fi
echo '=== 4) API 回归（不应被静态接管）==='
curl -sk -o /dev/null -w '  healthz=%{http_code}\n' "$BASE/healthz"
curl -sk -o /dev/null -w '  api_noauth=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions"
