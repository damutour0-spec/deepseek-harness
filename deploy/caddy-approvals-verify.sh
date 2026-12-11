#!/usr/bin/env bash
# task-82：Caddy /approvals 路由只读验证（不修改配置、不重启容器）。
#
# 在部署服务器（有 docker 权限）执行：
#   ./deploy/caddy-approvals-verify.sh
#   HOST_CADDYFILE=/opt/eaagp/deploy/Caddyfile.4433 ./deploy/caddy-approvals-verify.sh
#
# 环境变量：
#   CADDY_CONTAINER       默认 deploy-caddy-1
#   BASE                  默认 https://eaagp.lcetron.com:4433
#   HOST_CADDYFILE        可选；给出时对比宿主机与容器内 inode（验证 bind-mount 是否已刷新）
#   EXPECT_UNAUTH         默认 401
#
# 退出码：0 全部 PASS；1 有 FAIL；2 环境/参数错误。
set -euo pipefail

CADDY_CONTAINER="${CADDY_CONTAINER:-deploy-caddy-1}"
BASE="${BASE:-https://eaagp.lcetron.com:4433}"
HOST_CADDYFILE="${HOST_CADDYFILE:-}"
EXPECT_UNAUTH="${EXPECT_UNAUTH:-401}"
CADDY_CONFIG="${CADDY_CONFIG:-/etc/caddy/Caddyfile}"

pass=0
fail=0
ok() { printf 'PASS  %s\n' "$*"; pass=$((pass + 1)); }
ng() { printf 'FAIL  %s\n' "$*"; fail=$((fail + 1)); }
info() { printf 'INFO  %s\n' "$*"; }

command -v docker >/dev/null 2>&1 || { echo 'docker not found in PATH' >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo 'curl not found in PATH' >&2; exit 2; }
docker inspect "$CADDY_CONTAINER" >/dev/null 2>&1 || { echo "container not found: $CADDY_CONTAINER" >&2; exit 2; }

echo '=== 1) 容器内生效配置包含 /approvals ==='
if docker exec "$CADDY_CONTAINER" sh -c "grep -n 'approvals' '$CADDY_CONFIG'"; then
  ok '容器内 Caddyfile 含 /approvals 路由'
else
  ng '容器内 Caddyfile 不含 /approvals（bind-mount 未刷新？见 runbook §11.3）'
fi

echo '=== 2) caddy validate ==='
if docker exec "$CADDY_CONTAINER" caddy validate --config "$CADDY_CONFIG" --adapter caddyfile >/dev/null 2>&1; then
  ok 'caddy validate 通过'
else
  ng 'caddy validate 失败（查看容器日志 / 配置语法）'
fi

echo '=== 3) bind-mount inode 对照（可选） ==='
if [ -n "$HOST_CADDYFILE" ]; then
  if [ ! -f "$HOST_CADDYFILE" ]; then
    ng "HOST_CADDYFILE 不存在：$HOST_CADDYFILE"
  else
    host_inode=$(stat -c '%i' "$HOST_CADDYFILE" 2>/dev/null || true)
    ctr_inode=$(docker exec "$CADDY_CONTAINER" stat -c '%i' "$CADDY_CONFIG" 2>/dev/null || true)
    info "host_inode=${host_inode:-?} container_inode=${ctr_inode:-?}"
    if [ -n "$host_inode" ] && [ "$host_inode" = "$ctr_inode" ]; then
      ok '宿主机与容器内为同一 inode（bind-mount 已解析到当前文件）'
    else
      ng 'inode 不一致：容器仍挂载旧文件，必须 docker restart（reload 无效）'
    fi
  fi
else
  info '未设置 HOST_CADDYFILE，跳过 inode 对照'
fi

echo '=== 4) 未认证 POST /approvals 应返回 401 ==='
body_file=$(mktemp "${TMPDIR:-/tmp}/approvals-unauth.XXXXXX")
trap 'rm -f "$body_file"' EXIT
code=$(curl -sk --max-time 10 -o "$body_file" -w '%{http_code}' \
  -X POST "$BASE/approvals" -H 'content-type: application/json' -d '{}' || true)
code=${code:-000}
info "status=$code body=$(head -c 200 "$body_file" 2>/dev/null | tr '\n' ' ')"
if [ "$code" = "$EXPECT_UNAUTH" ]; then
  ok "未认证 POST /approvals = $EXPECT_UNAUTH"
else
  ng "未认证 POST /approvals = $code（期望 $EXPECT_UNAUTH；405/200 说明仍落到 SPA）"
fi

echo '=== 5) /healthz 仍可达 ==='
health=$(curl -sk --max-time 10 -o /dev/null -w '%{http_code}' "$BASE/healthz" || true)
health=${health:-000}
if [ "$health" = '200' ]; then
  ok 'GET /healthz = 200'
else
  ng "GET /healthz = $health（期望 200）"
fi

echo
echo "RESULT pass=$pass fail=$fail"
[ "$fail" -eq 0 ]
