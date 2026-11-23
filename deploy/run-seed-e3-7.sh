#!/bin/bash
# 在 governance 容器内执行 E3-7 seed（真实 issueReleaseManifest 路径）
set -u
PW="${EAAGP_SUDO_PW:?}"
CT=deploy-governance-1
echo "$PW" | sudo -S docker cp /tmp/seed-e3-7.mjs "$CT":/app/seed-e3-7.mjs || { echo COPY_FAILED; exit 1; }
DBURL=$(echo "$PW" | sudo -S docker exec "$CT" printenv DATABASE_URL | tr -d '\r')
if [ -z "${DBURL:-}" ]; then echo 'DATABASE_URL_MISSING_IN_CONTAINER'; exit 1; fi
echo "  DB host: $(echo "$DBURL" | sed -E 's#(//[^:]+:)[^@]+@#\1***@#')"
echo '=== 执行 seed ==='
echo "$PW" | sudo -S docker exec -w /app -e DATABASE_URL="$DBURL" "$CT" node seed-e3-7.mjs
echo "EXIT=$?"
