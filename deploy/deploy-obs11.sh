#!/bin/bash
# 解包 OBS-11 源码并重建治理端
set -u
PW="${EAAGP_SUDO_PW:?}"
export EAAGP_SUDO_PW="$PW"
echo '=== 解包 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/governance && tar -xzf /tmp/c2-governance.tar.gz && grep -c "DeepSeek Harness" src/delivery/session-observability.ts; echo extracted'
echo '=== 重建 ==='
bash /tmp/deploy-c2b.sh
