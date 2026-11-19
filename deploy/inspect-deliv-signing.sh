#!/bin/bash
set -u
ENVF=/opt/eaagp/deploy/.env.prod
echo '=== 相关 env（私钥打码） ==='
echo "$EAAGP_SUDO_PW" | sudo -S grep -E '^(AUTH_DISABLED|DELIV_|RELEASE_TRUSTED|POLICY_)' "$ENVF" 2>/dev/null \
  | sed -E 's/^(DELIV_[A-Z_]*PRIVATE_KEY=).*/\1<REDACTED>/' | cut -c1-120
echo '=== 容器内实际 AUTH_DISABLED ==='
echo "$EAAGP_SUDO_PW" | sudo -S docker exec deploy-governance-1 printenv AUTH_DISABLED 2>/dev/null || echo '(unset)'
echo '=== 容器内会话签名私钥是否存在 ==='
echo "$EAAGP_SUDO_PW" | sudo -S docker exec deploy-governance-1 sh -c 'test -n "$DELIV_SESSION_MANIFEST_PRIVATE_KEY" && echo DELIV_SESSION_MANIFEST_PRIVATE_KEY=SET || echo DELIV_SESSION_MANIFEST_PRIVATE_KEY=UNSET' 2>/dev/null
