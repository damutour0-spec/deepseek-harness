#!/usr/bin/env bash
# task-82：Caddy /approvals 路由回滚模板（默认 dry-run，不修改任何文件）。
#
# 用法（部署服务器，root 或有 docker 权限的账号）：
#   ./deploy/caddy-approvals-rollback.template.sh --backup Caddyfile.4433.bak-20261125-140000
#       → 仅打印将执行的命令（dry-run）
#   ./deploy/caddy-approvals-rollback.template.sh --backup Caddyfile.4433.bak-20261125-140000 --apply
#       → 真正回滚：备份当前文件 → install 备份 → docker restart → 校验
#
# 环境变量：
#   DEPLOY_DIR             默认 /opt/eaagp/deploy
#   CADDYFILE              默认 Caddyfile.4433
#   CADDY_CONTAINER        默认 deploy-caddy-1
#   BASE                   默认 https://eaagp.lcetron.com:4433
#   EXPECT_AFTER_ROLLBACK  默认 405（修复前：POST /approvals 落到 SPA）
#
# 说明：
# - 回滚只影响 Caddy 路由；不修改 DB/审批数据/节点。
# - install 会替换目标文件 inode，因此随后必须 restart（reload 对 bind-mount 不生效）。
# - 本脚本不删除任何备份；回滚前文件另存为 Caddyfile.4433.before-rollback-<stamp>。
set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/eaagp/deploy}"
CADDYFILE="${CADDYFILE:-Caddyfile.4433}"
CADDY_CONTAINER="${CADDY_CONTAINER:-deploy-caddy-1}"
BASE="${BASE:-https://eaagp.lcetron.com:4433}"
EXPECT_AFTER_ROLLBACK="${EXPECT_AFTER_ROLLBACK:-405}"

usage() {
  sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'
}

APPLY=0
BACKUP=''
while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --backup)
      [ $# -ge 2 ] || { echo 'missing value for --backup' >&2; exit 2; }
      BACKUP="$2"
      shift
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

[ -n "$BACKUP" ] || { echo 'required: --backup <file>' >&2; usage; exit 2; }

case "$BACKUP" in
  /*) BACKUP_PATH="$BACKUP" ;;
  *)  BACKUP_PATH="$DEPLOY_DIR/$BACKUP" ;;
esac
TARGET_PATH="$DEPLOY_DIR/$CADDYFILE"

[ -f "$BACKUP_PATH" ] || { echo "backup not found: $BACKUP_PATH" >&2; exit 2; }
[ -f "$TARGET_PATH" ] || { echo "target not found: $TARGET_PATH" >&2; exit 2; }

command -v docker >/dev/null 2>&1 || { echo 'docker not found in PATH' >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo 'curl not found in PATH' >&2; exit 2; }
docker inspect "$CADDY_CONTAINER" >/dev/null 2>&1 || { echo "container not found: $CADDY_CONTAINER" >&2; exit 2; }

STAMP=$(date +%Y%m%d-%H%M%S)
BEFORE_ROLLBACK="$DEPLOY_DIR/$CADDYFILE.before-rollback-$STAMP"

if [ "$APPLY" -eq 0 ]; then
  cat <<EOF
[dry-run] 将执行（确认无误后加 --apply）：

  cd $DEPLOY_DIR
  cp -a $CADDYFILE $CADDYFILE.before-rollback-$STAMP
  install -m 644 $BACKUP_PATH $TARGET_PATH
  docker restart $CADDY_CONTAINER
  sleep 2
  docker exec $CADDY_CONTAINER caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  curl -sk -o /dev/null -w '%{http_code}\\n' -X POST $BASE/approvals -H 'content-type: application/json' -d '{}'   # 期望 $EXPECT_AFTER_ROLLBACK
  curl -sk -o /dev/null -w '%{http_code}\\n' $BASE/healthz                                                        # 期望 200

说明：
  - 备份源：$BACKUP_PATH
  - 回滚前文件将另存为：$BEFORE_ROLLBACK
  - 回滚不修改 DB/审批数据/节点。
EOF
  exit 0
fi

if [ "$(id -u)" -ne 0 ] && ! docker info >/dev/null 2>&1; then
  echo 'need root or docker permission to restart caddy' >&2
  exit 2
fi

echo "=== 1) 保存当前文件：$BEFORE_ROLLBACK ==="
cp -a "$TARGET_PATH" "$BEFORE_ROLLBACK"

echo '=== 2) 恢复备份（install 替换 inode） ==='
install -m 644 "$BACKUP_PATH" "$TARGET_PATH"

echo '=== 3) 重启 Caddy（reload 对 bind-mount 无效） ==='
docker restart "$CADDY_CONTAINER"
sleep 2

echo '=== 4) 生效校验 ==='
docker exec "$CADDY_CONTAINER" sh -c "grep -n 'approvals' /etc/caddy/Caddyfile || echo 'approvals-absent'"
if ! docker exec "$CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  echo 'ERROR: caddy validate failed. 手动恢复：' >&2
  echo "  install -m 644 $BEFORE_ROLLBACK $TARGET_PATH && docker restart $CADDY_CONTAINER" >&2
  exit 1
fi

code=$(curl -sk --max-time 10 -o /dev/null -w '%{http_code}' \
  -X POST "$BASE/approvals" -H 'content-type: application/json' -d '{}' || true)
code=${code:-000}
health=$(curl -sk --max-time 10 -o /dev/null -w '%{http_code}' "$BASE/healthz" || true)
health=${health:-000}

echo "POST /approvals = $code (expected $EXPECT_AFTER_ROLLBACK)"
echo "GET  /healthz    = $health (expected 200)"
echo "回滚前文件保留：$BEFORE_ROLLBACK"
echo "备份文件保留：$BACKUP_PATH"

if [ "$code" != "$EXPECT_AFTER_ROLLBACK" ] || [ "$health" != '200' ]; then
  echo 'WARN: 实测与期望不一致；按 runbook §11.4 复核（可能是路由前缀/上游变化）。' >&2
  exit 1
fi
echo 'ROLLBACK_OK'
