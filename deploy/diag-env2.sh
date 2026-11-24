#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
echo '=== deploy 目录 env 文件 ==='
echo "$PW" | sudo -S ls -la $D | grep -E '\.env|compose' | tr -d '\r'
echo '=== 各 env 中 DATABASE_URL（脱敏）==='
for f in $D/.env $D/.env.prod $D/.env.local; do
  if echo "$PW" | sudo -S test -f "$f" 2>/dev/null; then
    echo "--- $f"
    echo "$PW" | sudo -S grep -E '^DATABASE_URL=' "$f" 2>/dev/null | sed -E 's#(://[^:]+:)[^@]+@#\1***@#'
  fi
done
echo '=== compose governance 段 ==='
echo "$PW" | sudo -S sed -n '/governance:/,/^  [a-z]/p' $D/docker-compose.yml | head -40
echo '=== deploy-c2b.sh 内容 ==='
echo "$PW" | sudo -S cat /tmp/deploy-c2b.sh 2>/dev/null | head -40
