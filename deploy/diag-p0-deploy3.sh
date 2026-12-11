#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
echo '=== migrate-and-start.mjs ==='
echo "$PW" | sudo -S cat $G/scripts/migrate-and-start.mjs 2>/dev/null | tail -60
echo '=== index.ts 195-260 ==='
echo "$PW" | sudo -S sed -n '195,260p' $G/src/index.ts 2>/dev/null
echo '=== Dockerfile / entrypoint ==='
echo "$PW" | sudo -S cat $G/Dockerfile 2>/dev/null | tail -25
echo "$PW" | sudo -S cat $G/docker-entrypoint.sh 2>/dev/null | tail -20
echo '=== dist 是否存在 ==='
echo "$PW" | sudo -S docker run --rm --entrypoint sh deploy-governance -c 'ls -la dist/index.js dist/scripts 2>&1 | head -5' 2>&1 | tail -6
