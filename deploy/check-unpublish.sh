#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== 宿主机文件 ==='
ls -la /opt/eaagp/console/dist/node-pkg-e3-7.zip 2>&1 || true
echo '=== 容器内文件 ==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'ls -la /srv/console/node-pkg-e3-7.zip 2>&1; echo ---; mount | grep " /srv/console " || true' 2>&1 | head -6
echo '=== HTTP 响应头 ==='
curl -skI https://eaagp.lcetron.com:4433/node-pkg-e3-7.zip | head -8
