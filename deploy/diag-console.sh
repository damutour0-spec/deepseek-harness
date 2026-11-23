#!/bin/bash
# 诊断控制台静态服务：Caddy 配置与挂载、根路径响应
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== Caddy 容器挂载 ==='
echo "$PW" | sudo -S docker inspect deploy-caddy-1 --format '{{range .Mounts}}{{.Type}} {{.Source}} -> {{.Destination}} (rw={{.RW}}){{"\n"}}{{end}}' 2>/dev/null
echo '=== Caddyfile（静态站点部分）==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'cat /etc/caddy/Caddyfile 2>/dev/null | head -60' 2>/dev/null
echo '=== 容器内目标目录 ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'ls -la /srv/console 2>/dev/null; ls -la /srv/console/dist 2>/dev/null | head -6; ls -la /opt/eaagp/console/dist 2>/dev/null | head -6' 2>/dev/null
echo '=== 宿主机 dist ==='
echo "$PW" | sudo -S bash -c 'ls -la /opt/eaagp/console/dist | head -6; ls -la /opt/eaagp/console/dist/assets | head -5' 2>&1 | tail -12
echo '=== 本地直连 caddy 端口 ==='
curl -sk -o /tmp/root.html -w 'root=%{http_code} size=%{size_download}\n' https://127.0.0.1:4433/ -H 'Host: eaagp.lcetron.com' 2>/dev/null || echo 'root probe failed'
head -c 200 /tmp/root.html 2>/dev/null; echo
curl -sk -o /dev/null -w 'new_js=%{http_code}\n' https://127.0.0.1:4433/assets/index-Dshh8wjb.js -H 'Host: eaagp.lcetron.com' 2>/dev/null || true
