#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
echo '=== governance 容器内 RELEASE_* 环境 ==='
echo "$PW" | sudo -S docker exec deploy-governance-1 env 2>/dev/null | grep -E '^RELEASE_' | sed -E 's/(PRIVATE_KEY=).*/\1<REDACTED>/' | cut -c1-100
echo '=== .env.prod 内 RELEASE_* 键名 ==='
echo "$PW" | sudo -S grep -E '^RELEASE_' /opt/eaagp/deploy/.env.prod 2>/dev/null | cut -d= -f1
