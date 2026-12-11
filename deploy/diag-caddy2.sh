#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== mounts ==='
echo "$PW" | sudo -S docker inspect deploy-caddy-1 --format '{{range .Mounts}}{{.Type}} {{.Source}} => {{.Destination}} rw={{.RW}}
{{end}}' 2>/dev/null
echo '=== Caddyfile 全文 ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 cat /etc/caddy/Caddyfile 2>/dev/null
echo '=== 容器内静态目录探测 ==='
for d in /srv /srv/console /srv/console/dist /opt/eaagp/console/dist /usr/share/caddy; do
  echo "--- $d ---"
  echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c "ls -a $d 2>/dev/null | head -5" 2>/dev/null
done
