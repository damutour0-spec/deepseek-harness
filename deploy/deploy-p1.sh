#!/bin/bash
# P1 生产部署（D-D）：governance（v58–v63 迁移）+ console dist
# 用法（服务器上）：EAAGP_SUDO_PW=... bash /tmp/deploy-p1.sh
# 前置：/tmp/p1-governance.tar.gz（HEAD:governance）、/tmp/p1-console-dist.tar.gz（console dist）
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
CD=/opt/eaagp/console/dist
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
STAMP=$(date +%Y%m%d-%H%M%S)
BK="/opt/eaagp/backups/p1-$STAMP"
S() { echo "$PW" | sudo -S -p '' "$@" 2>&1; }
say() { echo "=== $* ==="; }

say "0) 输入检查"
for f in /tmp/p1-governance.tar.gz /tmp/p1-console-dist.tar.gz; do
  [ -f "$f" ] || { echo "FATAL: 缺少 $f"; exit 1; }
  ls -l "$f"
done

say "1) 备份（$BK）"
S mkdir -p "$BK"
S cp -a "$G" "$BK/governance"
if [ -d "$CD" ]; then S cp -a "$CD" "$BK/console-dist"; fi
S cp -a "$D/.env.prod" "$BK/.env.prod" 2>/dev/null || true
echo "备份完成：$BK"
S du -sh "$BK"

say "1b) 同步 compose（若 /tmp/docker-compose.prod.yml 存在）"
if [ -f /tmp/docker-compose.prod.yml ]; then
  S cp -a "$D/docker-compose.prod.yml" "$BK/docker-compose.prod.yml"
  S cp /tmp/docker-compose.prod.yml "$D/docker-compose.prod.yml"
  echo "compose synced"
fi

say "2) 同步 governance 源码"
S rm -rf /tmp/gov-p1 && S mkdir -p /tmp/gov-p1
S tar -xzf /tmp/p1-governance.tar.gz -C /tmp/gov-p1
S ls /tmp/gov-p1/src | head -3
S cp -a /tmp/gov-p1/. "$G"/
S grep -c "migration-v63" "$G/db/migrations.mjs"

say "3) 同步 console dist"
S rm -rf /tmp/console-p1 && S mkdir -p /tmp/console-p1
S tar -xzf /tmp/p1-console-dist.tar.gz -C /tmp/console-p1
if [ -d /tmp/console-p1/dist ]; then S cp -a /tmp/console-p1/dist/. "$CD"/; else S cp -a /tmp/console-p1/. "$CD"/; fi
S ls "$CD" | head -5

say "4) 重建 + 启动（迁移自动执行）"
S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" | tail -6
sleep 35

say "5) 容器/健康检查"
S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' "$CT"
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo "$PW" | sudo -S -p '' docker exec "$CT" sh -c 'printenv ERP_WRITE_BACKEND; printenv ERP_BACKEND' 2>/dev/null | tr -d '\r'

say "6) 迁移核对（v58–v63）"
echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -c \
 "SELECT filename, applied_at FROM schema_migrations WHERE filename LIKE '%v5%' OR filename LIKE '%v6%' ORDER BY applied_at" 2>/dev/null | tail -12

say "7) 关键接口回归"
JWT=$(echo "$PW" | sudo -S -p '' docker exec "$CT" sh -c 'printenv JWT_SECRET' | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S -p '' docker exec -e JWT_SECRET="$JWT" "$CT" node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/p1-as.json -w 'adapter-status=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/p1-as.json'));print('  mode=',d.get('adapterMode'),'writeBackend=',d.get('writeBackend'),'sshPinned=',d.get('sshHostKeyPinned'))" 2>/dev/null || head -c 300 /tmp/p1-as.json
curl -sk -o /dev/null -w 'console_index=%{http_code}\n' "$BASE/"
curl -sk -o /dev/null -w 'asset_types=%{http_code}\n' -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/asset-types"

say "8) 完成"
echo "备份目录: $BK"
echo "回滚：bash /tmp/rollback-p1.sh $STAMP   （或按 runbook 手动 restore $BK）"
echo DEPLOY_P1_DONE
