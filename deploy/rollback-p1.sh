#!/bin/bash
# P1 部署回滚：恢复 governance + console dist + 重建
# 用法：EAAGP_SUDO_PW=... bash /tmp/rollback-p1.sh <stamp>
set -u
PW="${EAAGP_SUDO_PW:?}"
STAMP="${1:?usage: rollback-p1.sh <stamp>}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
CD=/opt/eaagp/console/dist
CT=deploy-governance-1
BK="/opt/eaagp/backups/p1-$STAMP"
S() { echo "$PW" | sudo -S -p '' "$@" 2>&1; }

echo "=== 回滚到 $BK ==="
[ -d "$BK/governance" ] || { echo "FATAL: 备份不存在 $BK/governance"; exit 1; }

echo '--- 停服 ---'
S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml stop governance" | tail -3

echo '--- 恢复 governance ---'
S rm -rf "$G"
S cp -a "$BK/governance" "$G"

if [ -d "$BK/console-dist" ]; then
  echo '--- 恢复 console dist ---'
  S rm -rf "$CD"
  S cp -a "$BK/console-dist" "$CD"
fi

echo '--- 重建 + 启动 ---'
S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" | tail -5
sleep 30
S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}}' "$CT"
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz

echo '=== 回滚完成（注意：expand-only 迁移不回滚，代码回退后新表保留）==='
echo ROLLBACK_P1_DONE
