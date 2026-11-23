#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== mounts ==='
echo "$PW" | sudo -S docker inspect deploy-caddy-1 --format '{{json .Mounts}}' 2>/dev/null
echo
echo '=== container /srv/console ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'ls -la /srv/console; echo exit=$?; stat -c "%U %G %a" /srv/console' 2>&1
echo '=== host /opt/eaagp/console ==='
echo "$PW" | sudo -S bash -c 'ls -la /opt/eaagp/console | head -8; echo ---; ls -la /opt/eaagp/console/dist | head -5' 2>&1
