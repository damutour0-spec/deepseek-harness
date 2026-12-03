#!/usr/bin/env bash
# EAAGP D3 / P1-C4a：生产应用 tenant-a 的租户级配置覆盖（默认 dry-run）。
#
# 作用：在**已经应用 v64 且已部署 D3 代码**的治理主机上，
#   1) 只读前置检查（v64 / 表结构 / 代码 / 全局 gate / tenant-a 无覆盖 / 备份条件）；
#   2) 备份 tenant_config（默认含全库 pg_dump）与 .env.prod 指纹；
#   3) 写入 tenant-a 的 market.subscription.required=true（一行）；
#   4) 只读验证仅 tenant-a 生效（DB + 运行时解析）；回滚为删除该行。
#
# 安全边界：
#   - **默认 dry-run**：不带 --apply 不写库、不建目录、不改 .env.prod；
#   - 不执行迁移（v64 必须由已授权的部署路径应用；本脚本只检查）；
#   - 不修改 .env.prod / compose / 全局 env；不重启任何服务；
#   - 不做自动回滚：验证失败时返回非零并打印回滚命令，由人工决定；
#   - 不写任何口令；sudo 口令只经 EAAGP_SUDO_PW 环境变量注入。
#
# 用法（在治理主机上执行，root 或可 sudo）：
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode preflight
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode apply            # dry-run 计划
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode apply --apply \
#       --window-id D3-20261212-01 --operator ops.name --confirm APPLY-TENANT-A
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode verify \
#       --window-id D3-20261212-01 --operator ops.name   # 断言行元数据与窗口/操作人一致
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode rollback         # dry-run
#   EAAGP_SUDO_PW='<sudo-pw>' bash deploy/d3-apply-tenant-config.sh --mode rollback --apply \
#       --window-id D3-20261212-02 --operator ops.name --confirm ROLLBACK-TENANT-A
#
# 离线自检（不连库、不 SSH、零写入）：
#   bash deploy/d3-apply-tenant-config.sh --print-sql --window-id W --operator O
#
# 退出码：0 成功/已应用/无行可回滚；2 用法；3 前置被阻断；
#         4 应用失败；5 验证失败；6 回滚失败。
#
# 设计依据：docs/adr/0022-tenant-config-override.md、
#           docs/ops/d3-tenant-config-implementation.md、
#           docs/ops/d3-production-apply-runbook.md。
#
# 版本记录：
#   1.0.0（2026-12-03）初版：preflight / backup / apply / verify / rollback。
#   1.0.1（2026-12-03）修复运行时探针落盘位置（/tmp -> /app）：/tmp 下的 ESM
#          探针无法解析 `pg`（ERR_MODULE_NOT_FOUND），会使 --mode preflight 报
#          WARN、--mode verify 误判失败（S11）。仅改探针临时文件路径，写库
#          SQL、备份、确认串与安全边界均未变。
#   1.0.2（2026-12-03）修复 F-3（AP-2 阻断级元数据缺陷）：`SQL_APPLY`/`SQL_ROLLBACK`
#          原在参数解析前用空 OPERATOR/WINDOW_ID 拼装，导致 updated_by=''、note='D3
#          acceptance window= operator='。现改为参数解析后由 build_sql_statements()
#          构造；apply 的 RETURNING 增加 updated_by, note，verify 新增
#          verify_metadata 断言（非空且匹配 --window-id/--operator）；新增只读
#          --print-sql 离线自检。写库语义、备份、确认串与安全边界不变。

set -euo pipefail

SCRIPT_VERSION='1.0.2'
TENANT_ID='tenant-a'
CONTROL_TENANT='default'
CONFIG_KEY='market.subscription.required'
V64_FILE='migration-v64-p1-tenant-config.sql'

PG_CONTAINER="${D3_PG_CONTAINER:-deploy-postgres-1}"
GOV_CONTAINER="${D3_GOV_CONTAINER:-deploy-governance-1}"
PG_USER="${D3_PG_USER:-mfg}"
PG_DB="${D3_PG_DB:-mfg_governance}"
DEPLOY_DIR="${D3_DEPLOY_DIR:-/opt/eaagp/deploy}"
BACKUP_ROOT="${D3_BACKUP_ROOT:-/opt/eaagp/backups/d3-tenant-config}"
EVIDENCE_ROOT="${D3_EVIDENCE_ROOT:-/opt/eaagp/evidence/d3-tenant-config}"
HEALTH_URL="${D3_HEALTH_URL:-http://127.0.0.1:8080/healthz}"
MIN_FREE_KB="${D3_MIN_FREE_KB:-524288}" # 512 MiB

MODE='preflight'
APPLY=0
PRINT_SQL=0
REPLACE=0
FULL_BACKUP=1
ALLOW_ACTIVE_GRANTS_WITHOUT_SUB=0
SKIP_RUNTIME_CHECK=0
WINDOW_ID="${D3_WINDOW_ID:-}"
OPERATOR="${D3_OPERATOR:-}"
CONFIRM=''

NOW_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
TS_UTC="$(date -u +%Y%m%dT%H%M%SZ)"

EXIT_CODE=0
STATUS='UNKNOWN'
REASON=''
EVIDENCE=()
FAIL_REASONS=()
FAIL_COUNT=0
WARN_COUNT=0
ROW_STATE='unknown'
TABLE_OK=0
CODE_OK=0
PREFLIGHT_STATUS='UNKNOWN'
SCHEMA_MIGRATIONS_TOTAL=''
SCHEMA_MIGRATIONS_LATEST=''
ENV_SHA=''
COMPOSE_SHA=''
IMAGE_ID=''
IMAGE_CREATED=''
BACKUP_DIR=''
EVIDENCE_DIR=''
EVIDENCE_FILE=''
EVIDENCE_WRITTEN=0
PREFLIGHT_CONTEXT='apply'

usage() {
  sed -n '2,/^set -euo pipefail$/p' "$0" | sed '$d' | sed -e 's/^# \{0,1\}//'
}

json_escape() {
  printf '%s' "$1" | tr '\n' ' ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

add_evidence() {
  EVIDENCE+=("$1=$2")
}

emit_json() {
  local body='' kv key value
  for kv in "${EVIDENCE[@]}"; do
    key="${kv%%=*}"
    value="${kv#*=}"
    body+="\"$(json_escape "$key")\":\"$(json_escape "$value")\","
  done
  body="${body%,}"
  local json
  json="{\"script\":\"d3-apply-tenant-config.sh\",\"scriptVersion\":\"$SCRIPT_VERSION\",\"generatedAt\":\"$NOW_UTC\",\"mode\":\"$MODE\",\"dryRun\":$([ "$APPLY" -eq 0 ] && echo true || echo false),\"status\":\"$(json_escape "$STATUS")\",\"reason\":\"$(json_escape "$REASON")\",\"exitCode\":$EXIT_CODE,\"failCount\":$FAIL_COUNT,\"warnCount\":$WARN_COUNT"
  [ -n "$body" ] && json+=",$body"
  json+='}'
  printf 'D3_EVIDENCE_JSON=%s\n' "$json"
  if [ -n "$EVIDENCE_FILE" ] && [ "$EVIDENCE_WRITTEN" -eq 0 ]; then
    EVIDENCE_WRITTEN=1
    printf '%s\n' "$json" > "$EVIDENCE_FILE" 2>/dev/null || true
  fi
}

finish() {
  local code="$1"
  EXIT_CODE="$code"
  exit "$code"
}

NO_EVIDENCE=0
trap 'rc=$?; EXIT_CODE=$rc; [ "$NO_EVIDENCE" -eq 1 ] || emit_json' EXIT

log()  { printf '%s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die()  { printf 'ERROR: %s\n' "$*" >&2; STATUS='ERROR'; REASON="$*"; finish 2; }

add_check() {
  log "[PASS] $1: $2"
  add_evidence "check_$1" "PASS $2"
}
add_warn() {
  WARN_COUNT=$((WARN_COUNT + 1))
  warn "$1: $2"
  add_evidence "check_$1" "WARN $2"
}
add_fail() {
  FAIL_COUNT=$((FAIL_COUNT + 1))
  FAIL_REASONS+=("$1: $2")
  printf '[FAIL] %s: %s\n' "$1" "$2"
  add_evidence "check_$1" "FAIL $2"
}

join_by() {
  local delim="$1" out='' item
  shift
  for item in "$@"; do
    out+="${out:+$delim}$item"
  done
  printf '%s' "$out"
}

validate_token() {
  local value="$1" label="$2"
  [ -n "$value" ] || die "$label is required for --apply"
  case "$value" in
    *[!A-Za-z0-9._@-]*) die "$label contains unsupported characters (allowed: A-Z a-z 0-9 . _ @ -)" ;;
  esac
}

# ---------------------------------------------------------------------------
# sudo / docker helpers (SUDO is configured after argument parsing so --help works)
# ---------------------------------------------------------------------------
psql_q() {
  SUDO docker exec -i "$PG_CONTAINER" \
    psql -U "$PG_USER" -d "$PG_DB" -X -q -t -A -F '|' -v ON_ERROR_STOP=1 -c "$1"
}

env_get() {
  local name="$1"
  SUDO docker exec "$GOV_CONTAINER" sh -c "printf '%s' \"\${$name-__UNSET__}\"" 2>/dev/null || printf '__ERROR__'
}

is_true_word() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    true|1|on|yes) return 0 ;;
    *) return 1 ;;
  esac
}

is_false_word() {
  case "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" in
    false|0|off|no|'') return 0 ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------------------
# runtime resolver check (read-only): call the deployed code, no writes.
# ---------------------------------------------------------------------------
RUNTIME_JS='import pg from "pg";
import { resolveSubscriptionRequired } from "file:///app/dist/market/subscription.js";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const tenants = String(process.env.D3_CHECK_TENANTS || "").split(",").filter(Boolean);
try {
  for (const tenant of tenants) {
    const r = await resolveSubscriptionRequired(pool, tenant, process.env);
    console.log(`D3_RUNTIME ${tenant} required=${r.required} source=${r.source} global=${r.globalRequired} ignored=${r.ignoredReason === null ? "null" : r.ignoredReason}`);
  }
} finally {
  await pool.end();
}'

runtime_check() {
  # v1.0.1: the probe must live under /app so Node resolves the app's own
  # node_modules (`pg`). A probe in /tmp fails with ERR_MODULE_NOT_FOUND and
  # would make --mode verify fail (S11) even when the row is correct.
  local path="/app/.d3-runtime-check-$$.mjs"
  local b64
  b64="$(printf '%s' "$RUNTIME_JS" | base64 | tr -d '\n')"
  SUDO docker exec "$GOV_CONTAINER" sh -c "echo '$b64' | base64 -d > '$path' && chmod 600 '$path'" || return 1
  local out
  if ! out="$(SUDO docker exec -e D3_CHECK_TENANTS="$TENANT_ID,$CONTROL_TENANT" "$GOV_CONTAINER" node "$path" 2>&1)"; then
    SUDO docker exec "$GOV_CONTAINER" rm -f "$path" >/dev/null 2>&1 || true
    printf '%s\n' "$out"
    return 1
  fi
  SUDO docker exec "$GOV_CONTAINER" rm -f "$path" >/dev/null 2>&1 || true
  printf '%s\n' "$out"
}

# ---------------------------------------------------------------------------
# preflight
# ---------------------------------------------------------------------------
run_preflight() {
  FAIL_COUNT=0
  FAIL_REASONS=()
  WARN_COUNT=0
  ROW_STATE='unknown'
  TABLE_OK=0
  CODE_OK=0
  PREFLIGHT_STATUS='UNKNOWN'

  log "== D3 preflight (read-only) @ $NOW_UTC =="

  if command -v docker >/dev/null 2>&1; then
    add_check docker "$(command -v docker)"
  else
    add_fail docker 'docker not found in PATH'
    PREFLIGHT_STATUS='BLOCKED'
    REASON="$(join_by '; ' "${FAIL_REASONS[@]}")"
    add_evidence preflightStatus "$PREFLIGHT_STATUS"
    add_evidence preflightReason "$REASON"
    return 0
  fi

  if SUDO docker inspect -f '{{.State.Running}}' "$PG_CONTAINER" 2>/dev/null | grep -qx true; then
    add_check postgres_container "$PG_CONTAINER running"
  else
    add_fail postgres_container "$PG_CONTAINER not running"
  fi
  if SUDO docker inspect -f '{{.State.Running}}' "$GOV_CONTAINER" 2>/dev/null | grep -qx true; then
    add_check governance_container "$GOV_CONTAINER running"
    IMAGE_ID="$(SUDO docker inspect -f '{{.Image}}' "$GOV_CONTAINER" 2>/dev/null || true)"
    IMAGE_CREATED="$(SUDO docker inspect -f '{{.Created}}' "$GOV_CONTAINER" 2>/dev/null || true)"
    add_evidence imageId "$IMAGE_ID"
    add_evidence imageCreated "$IMAGE_CREATED"
  else
    add_fail governance_container "$GOV_CONTAINER not running"
  fi

  # 1) v64 migration recorded + tenant_config table shape
  local v64=''
  v64="$(psql_q "SELECT count(*) FROM schema_migrations WHERE filename='$V64_FILE';" 2>&1)" || true
  if [ "$v64" = '1' ]; then
    add_check v64_migration "applied ($V64_FILE)"
  else
    add_fail v64_migration "not applied (schema_migrations count=$v64); do NOT run migrations from this card"
  fi

  local regtable=''
  regtable="$(psql_q "SELECT COALESCE(to_regclass('public.tenant_config')::text,'');" 2>&1)" || true
  if [ "$regtable" = 'tenant_config' ]; then
    TABLE_OK=1
    add_check tenant_config_table 'present'
    local cols pk idx
    cols="$(psql_q "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='tenant_config' AND column_name IN ('tenant_id','config_key','value','revision','updated_at','updated_by','note');" 2>&1)" || true
    pk="$(psql_q "SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname='tenant_config' AND c.contype='p';" 2>&1)" || true
    idx="$(psql_q "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='tenant_config' AND indexname='tenant_config_key_idx';" 2>&1)" || true
    if [ "$cols" = '7' ] && [ "$pk" = '1' ] && [ "$idx" = '1' ]; then
      add_check tenant_config_shape "columns=$cols pk=$pk key_idx=$idx"
    else
      add_fail tenant_config_shape "columns=$cols pk=$pk key_idx=$idx"
    fi
  else
    add_fail tenant_config_table 'not present (to_regclass empty)'
  fi

  # 2) deployed code supports tenant_config (otherwise a row is inert)
  local code_file=0 code_export=0
  if SUDO docker exec "$GOV_CONTAINER" test -s /app/dist/config/tenant-config.js 2>/dev/null; then code_file=1; fi
  if SUDO docker exec "$GOV_CONTAINER" sh -c "grep -q 'resolveSubscriptionRequired' /app/dist/market/subscription.js" 2>/dev/null; then code_export=1; fi
  if [ "$code_file" = '1' ] && [ "$code_export" = '1' ]; then
    CODE_OK=1
    add_check deployed_code 'tenant-config.js present; resolveSubscriptionRequired exported'
  else
    add_fail deployed_code "D3 code not deployed (tenant-config.js=$code_file resolveSubscriptionRequired=$code_export); deploy the authorized image first"
  fi

  # 3) global gate must stay false / unset (only tenant-a may be true)
  local greq gtenants greq_lc
  greq="$(env_get MARKET_SUBSCRIPTION_REQUIRED)"
  gtenants="$(env_get MARKET_SUBSCRIPTION_REQUIRED_TENANTS)"
  greq_lc="$(printf '%s' "$greq" | tr '[:upper:]' '[:lower:]')"
  if [ "$greq" = '__ERROR__' ]; then
    add_fail global_env "cannot read MARKET_SUBSCRIPTION_REQUIRED from $GOV_CONTAINER"
  elif is_true_word "$greq_lc"; then
    add_fail global_env "MARKET_SUBSCRIPTION_REQUIRED=$greq (global gate is on; D3 must not widen it)"
  elif is_false_word "$greq_lc" || [ "$greq" = '__UNSET__' ]; then
    add_check global_env "MARKET_SUBSCRIPTION_REQUIRED=${greq:-<empty>} (off)"
  else
    add_fail global_env "MARKET_SUBSCRIPTION_REQUIRED has unrecognized value: $greq"
  fi
  add_evidence globalRequiredEnv "$greq"
  add_evidence globalRequiredTenantsEnv "$gtenants"

  if SUDO grep -qE '^MARKET_SUBSCRIPTION_REQUIRED=' "$DEPLOY_DIR/.env.prod" 2>/dev/null; then
    add_fail env_file_gate 'MARKET_SUBSCRIPTION_REQUIRED is present in .env.prod; review before applying a tenant override'
  else
    add_check env_file_gate '.env.prod has no MARKET_SUBSCRIPTION_REQUIRED line'
  fi
  if SUDO grep -qE '^MARKET_SUBSCRIPTION_REQUIRED_TENANTS=' "$DEPLOY_DIR/.env.prod" 2>/dev/null; then
    add_warn env_file_tenants 'MARKET_SUBSCRIPTION_REQUIRED_TENANTS is present in .env.prod; confirm it is intentional'
  fi

  # 4) tenants exist
  local ta ct=''
  ta="$(psql_q "SELECT count(*) FROM tenants WHERE id='$TENANT_ID';" 2>&1)" || true
  ct="$(psql_q "SELECT count(*) FROM tenants WHERE id='$CONTROL_TENANT';" 2>&1)" || true
  if [ "$ta" = '1' ]; then add_check tenant_exists "$TENANT_ID present"; else add_fail tenant_exists "$TENANT_ID missing (count=$ta)"; fi
  if [ "$ct" = '1' ]; then add_check control_tenant_exists "$CONTROL_TENANT present"; else add_fail control_tenant_exists "$CONTROL_TENANT missing (count=$ct)"; fi

  # 5) overrides: expect none for tenant-a; only this key may exist
  if [ "$TABLE_OK" = '1' ]; then
    local total='' ta_row='' other='' value=''
    total="$(psql_q "SELECT count(*) FROM tenant_config;" 2>&1)" || true
    ta_row="$(psql_q "SELECT tenant_id||'|'||config_key||'|'||value::text||'|'||revision FROM tenant_config WHERE tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY';" 2>&1)" || true
    other="$(psql_q "SELECT count(*) FROM tenant_config WHERE NOT (tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY');" 2>&1)" || true
    if [ "$total" = '0' ]; then
      ROW_STATE='none'
      add_check overrides "table empty (0 rows)"
    elif [ -n "$ta_row" ] && [ "$other" = '0' ]; then
      value="$(printf '%s' "$ta_row" | cut -d'|' -f3)"
      if [ "$value" = 'true' ]; then
        ROW_STATE='present_true'
        add_check overrides "tenant-a row already true (revision=$(printf '%s' "$ta_row" | cut -d'|' -f4)); apply is a no-op"
      else
        ROW_STATE='present_other'
        if [ "$REPLACE" -eq 1 ]; then
          add_warn overrides "tenant-a row exists with value=$value; --replace will update it"
        else
          add_fail overrides "tenant-a row exists with value=$value; use --replace only after review"
        fi
      fi
    else
      ROW_STATE='conflict'
      add_fail overrides "unexpected rows (total=$total other=$other tenant-a-row=${ta_row:-<none>})"
    fi
    add_evidence tenantConfigRowsTotal "$total"
    add_evidence tenantConfigTenantARow "$ta_row"
    add_evidence tenantConfigOtherRows "$other"
    add_evidence rowState "$ROW_STATE"
  fi

  # 6) impact: ACTIVE grants in tenant-a without ACTIVE Subscription
  if [ "$TABLE_OK" = '1' ] && [ "$PREFLIGHT_CONTEXT" = 'apply' ]; then
    local no_sub=''
    no_sub="$(psql_q "SELECT count(*) FROM market_grant g LEFT JOIN market_subscription s ON s.tenant_id=g.tenant_id AND s.grant_id=g.grant_id AND s.status='ACTIVE' WHERE g.tenant_id='$TENANT_ID' AND g.status='ACTIVE' AND s.subscription_id IS NULL;" 2>&1)" || true
    add_evidence tenantAActiveGrantsWithoutSubscription "$no_sub"
    if [ "$no_sub" != '0' ] && [ -n "$no_sub" ]; then
      if [ "$ALLOW_ACTIVE_GRANTS_WITHOUT_SUB" -eq 1 ]; then
        add_warn active_grants_without_sub "$no_sub ACTIVE grant(s) in $TENANT_ID have no ACTIVE Subscription; acknowledging with --allow-active-grants-without-sub"
      else
        add_fail active_grants_without_sub "$no_sub ACTIVE grant(s) in $TENANT_ID have no ACTIVE Subscription; applying required=true will deny new sessions for them"
      fi
    else
      add_check active_grants_without_sub 'none (no ACTIVE grant in tenant-a lacks an ACTIVE Subscription)'
    fi
  fi

  # 7) no migration lock in flight
  local lock=''
  lock="$(psql_q "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND objid=101031 AND granted;" 2>&1)" || true
  if [ "$lock" = '0' ]; then add_check migration_lock 'no advisory migration lock held'; else add_fail migration_lock "migration advisory lock is held (count=$lock)"; fi

  # 8) disk free for backup
  local free_kb=''
  free_kb="$(df -Pk "$DEPLOY_DIR" 2>/dev/null | awk 'NR==2 {print $4}')" || true
  add_evidence freeDiskKb "${free_kb:-unknown}"
  if [ -n "$free_kb" ] && [ "$free_kb" -ge "$MIN_FREE_KB" ]; then
    add_check disk_free "$((free_kb / 1024)) MiB free (min $((MIN_FREE_KB / 1024)) MiB)"
  else
    add_fail disk_free "free=${free_kb:-unknown} KiB (min $MIN_FREE_KB KiB)"
  fi

  # 9) env/compose fingerprints (never print contents)
  ENV_SHA="$(sha256sum "$DEPLOY_DIR/.env.prod" 2>/dev/null | awk '{print $1}')" || ENV_SHA='ERROR'
  COMPOSE_SHA="$(sha256sum "$DEPLOY_DIR/docker-compose.prod.yml" 2>/dev/null | awk '{print $1}')" || COMPOSE_SHA='ERROR'
  add_evidence envProdSha256 "$ENV_SHA"
  add_evidence composeSha256 "$COMPOSE_SHA"
  if [ "$ENV_SHA" != 'ERROR' ]; then add_check env_fingerprint 'recorded .env.prod sha256 (contents not read)'; else add_fail env_fingerprint 'cannot hash .env.prod'; fi

  # 10) migration inventory
  SCHEMA_MIGRATIONS_TOTAL="$(psql_q "SELECT count(*) FROM schema_migrations;" 2>&1)" || true
  SCHEMA_MIGRATIONS_LATEST="$(psql_q "SELECT filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;" 2>&1)" || true
  add_evidence schemaMigrationsTotal "$SCHEMA_MIGRATIONS_TOTAL"
  add_evidence schemaMigrationsLatest "$SCHEMA_MIGRATIONS_LATEST"
  add_check schema_migrations "total=$SCHEMA_MIGRATIONS_TOTAL latest=$SCHEMA_MIGRATIONS_LATEST"

  # 11) health (note: /healthz is static and does NOT prove DB connectivity)
  local http=''
  http="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$HEALTH_URL" 2>/dev/null)" || http='000'
  add_evidence healthzHttp "$http"
  if [ "$http" = '200' ]; then add_check healthz '200 (static endpoint only)'; else add_fail healthz "HTTP $http"; fi

  # 12) runtime resolution (read-only) when code is new enough.
  #     Expected pre-apply = false/global; verify/rollback call this only after
  #     changing the row, so they skip this pre-expectation and check explicitly.
  if [ "$CODE_OK" = '1' ] && [ "$SKIP_RUNTIME_CHECK" -eq 0 ] && [ "$PREFLIGHT_CONTEXT" = 'apply' ]; then
    local runtime_out='' runtime_rc=0
    runtime_out="$(runtime_check 2>&1)" || runtime_rc=$?
    add_evidence runtimeCheck "$(printf '%s' "$runtime_out" | tr '\n' ';')"
    if [ "$runtime_rc" = '0' ]; then
      local ta_line ct_line
      ta_line="$(printf '%s\n' "$runtime_out" | grep -F "D3_RUNTIME $TENANT_ID " || true)"
      ct_line="$(printf '%s\n' "$runtime_out" | grep -F "D3_RUNTIME $CONTROL_TENANT " || true)"
      if printf '%s' "$ta_line" | grep -q 'required=false source=global'; then
        add_check runtime_tenant_a "$ta_line"
      else
        add_fail runtime_tenant_a "unexpected: ${ta_line:-<no output>}"
      fi
      if printf '%s' "$ct_line" | grep -q 'required=false source=global'; then
        add_check runtime_control "$ct_line"
      else
        add_fail runtime_control "unexpected: ${ct_line:-<no output>}"
      fi
    else
      add_warn runtime_check "resolver check failed (rc=$runtime_rc); inspect manually"
    fi
  fi

  if [ "$FAIL_COUNT" -gt 0 ]; then
    PREFLIGHT_STATUS='BLOCKED'
    REASON="$(join_by '; ' "${FAIL_REASONS[@]}")"
  elif [ "$ROW_STATE" = 'present_true' ]; then
    PREFLIGHT_STATUS='ALREADY_APPLIED'
    REASON="tenant-a override already present with value=true; no write needed"
  else
    PREFLIGHT_STATUS='READY_TO_APPLY'
    REASON='all preconditions passed'
  fi

  STATUS="$PREFLIGHT_STATUS"
  add_evidence preflightStatus "$PREFLIGHT_STATUS"
  add_evidence preflightReason "$REASON"
  log "== preflight status: $PREFLIGHT_STATUS =="
  [ -n "$REASON" ] && log "   reason: $REASON"
  return 0
}

# ---------------------------------------------------------------------------
# backup / apply / verify / rollback
# ---------------------------------------------------------------------------
# v1.0.2 (F-3): the SQL must be built AFTER argument parsing. Building it at this
# point would bake in the empty $OPERATOR/$WINDOW_ID defaults again.
SQL_APPLY=''
SQL_ROLLBACK=''

build_sql_statements() {
  SQL_APPLY="BEGIN;
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('$TENANT_ID', '$CONFIG_KEY', 'true'::jsonb, '$OPERATOR', 'D3 acceptance window=$WINDOW_ID operator=$OPERATOR')
ON CONFLICT (tenant_id, config_key) DO UPDATE SET
  value = EXCLUDED.value,
  updated_by = EXCLUDED.updated_by,
  note = EXCLUDED.note,
  revision = tenant_config.revision + 1,
  updated_at = now()
RETURNING tenant_id, config_key, value, revision, updated_at, updated_by, note;
COMMIT;"

  SQL_ROLLBACK="BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY'
RETURNING tenant_id, config_key, value, revision, updated_by, note;
COMMIT;"
}

make_backup() {
  local stamp="$1" kind="$2"
  BACKUP_DIR="$BACKUP_ROOT/$stamp"
  SUDO install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$BACKUP_ROOT" || return 1
  SUDO install -d -m 700 -o "$(id -u)" -g "$(id -g)" "$BACKUP_DIR" || return 1
  EVIDENCE_DIR="$EVIDENCE_ROOT/$stamp"
  SUDO install -d -m 750 -o "$(id -u)" -g "$(id -g)" "$EVIDENCE_ROOT" || return 1
  SUDO install -d -m 750 -o "$(id -u)" -g "$(id -g)" "$EVIDENCE_DIR" || return 1
  EVIDENCE_FILE="$EVIDENCE_DIR/evidence.json"

  log "== backup -> $BACKUP_DIR =="
  local manifest="$BACKUP_DIR/manifest.txt"
  {
    echo "kind=$kind"
    echo "generated_at_utc=$NOW_UTC"
    echo "window_id=$WINDOW_ID"
    echo "operator=$OPERATOR"
    echo "tenant=$TENANT_ID"
    echo "config_key=$CONFIG_KEY"
    echo "host=$(hostname)"
    echo "image_id=$IMAGE_ID"
    echo "image_created=$IMAGE_CREATED"
    echo "schema_migrations_total=$SCHEMA_MIGRATIONS_TOTAL"
    echo "schema_migrations_latest=$SCHEMA_MIGRATIONS_LATEST"
    echo "env_prod_sha256=$ENV_SHA"
    echo "compose_sha256=$COMPOSE_SHA"
    echo "tenant_config_rows_before=$(psql_q "SELECT count(*) FROM tenant_config;" 2>/dev/null || echo ERROR)"
    echo "tenant_a_row_before=$(psql_q "SELECT COALESCE(string_agg(tenant_id||'|'||config_key||'|'||value::text||'|'||revision,';'),'') FROM tenant_config WHERE tenant_id='$TENANT_ID';" 2>/dev/null || echo ERROR)"
  } > "$manifest"
  chmod 600 "$manifest" 2>/dev/null || true

  local table_dump="$BACKUP_DIR/tenant_config.before.sql"
  if ! SUDO docker exec -i "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" \
      --data-only --table=public.tenant_config --inserts > "$table_dump"; then
    printf 'ERROR: tenant_config table dump failed\n' >&2
    return 1
  fi
  sha256sum "$table_dump" | awk '{print "table_dump_sha256="$1}' >> "$manifest"
  add_evidence tableDump "$table_dump"
  add_evidence tableDumpSha256 "$(sha256sum "$table_dump" | awk '{print $1}')"

  if [ "$FULL_BACKUP" -eq 1 ]; then
    local full_dump="$BACKUP_DIR/mfg_governance.dump"
    log "   full pg_dump (this can take a while)..."
    if ! SUDO docker exec -i "$PG_CONTAINER" pg_dump -U "$PG_USER" -d "$PG_DB" -Fc > "$full_dump"; then
      printf 'ERROR: full pg_dump failed\n' >&2
      return 1
    fi
    local dump_size dump_sha
    dump_size="$(stat -c '%s' "$full_dump" 2>/dev/null || echo 0)"
    dump_sha="$(sha256sum "$full_dump" | awk '{print $1}')"
    if [ "$dump_size" -lt 1024 ]; then
      printf 'ERROR: full pg_dump too small (%s bytes)\n' "$dump_size" >&2
      return 1
    fi
    if [ "$(head -c 5 "$full_dump")" != 'PGDMP' ]; then
      printf 'ERROR: full pg_dump does not start with PGDMP\n' >&2
      return 1
    fi
    printf 'full_dump=%s\nfull_dump_sha256=%s\nfull_dump_bytes=%s\n' "$full_dump" "$dump_sha" "$dump_size" >> "$manifest"
    add_evidence fullDump "$full_dump"
    add_evidence fullDumpSha256 "$dump_sha"
    add_evidence fullDumpBytes "$dump_size"

    # Best-effort TOC verification (copy into container; no stdin conflict with sudo).
    local toc="$BACKUP_DIR/full_dump.toc" tmp="/tmp/d3-full-$$.dump"
    if SUDO docker cp "$full_dump" "$PG_CONTAINER:$tmp" >/dev/null 2>&1 \
       && SUDO docker exec "$PG_CONTAINER" pg_restore -l "$tmp" > "$toc" 2>"$BACKUP_DIR/full_dump.toc.err"; then
      SUDO docker exec "$PG_CONTAINER" rm -f "$tmp" >/dev/null 2>&1 || true
      local toc_lines
      toc_lines="$(wc -l < "$toc" | tr -d ' ')"
      add_evidence fullDumpTocLines "$toc_lines"
      printf 'full_dump_toc_lines=%s\n' "$toc_lines" >> "$manifest"
      log "   full dump verified: $dump_size bytes, toc_lines=$toc_lines"
    else
      SUDO docker exec "$PG_CONTAINER" rm -f "$tmp" >/dev/null 2>&1 || true
      add_warn full_dump_toc 'pg_restore -l verification failed (size/magic checks passed; review before relying on this dump)'
    fi
  else
    add_warn full_dump 'full database dump skipped (--no-full-backup); row-level rollback still covered by table dump'
  fi

  chmod 600 "$BACKUP_DIR"/* 2>/dev/null || true
  log "   backup manifest: $manifest"
  add_evidence backupDir "$BACKUP_DIR"
  add_evidence evidenceDir "$EVIDENCE_DIR"
}

verify_applied() {
  local expect="$1" # applied | absent
  local failures=0
  log "== verify (expect=$expect) =="

  local total='' ta_rows='' other='' meta=''
  total="$(psql_q "SELECT count(*) FROM tenant_config;" 2>&1)" || total='ERROR'
  ta_rows="$(psql_q "SELECT tenant_id||'|'||config_key||'|'||value::text||'|'||revision FROM tenant_config WHERE tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY';" 2>&1)" || ta_rows='ERROR'
  other="$(psql_q "SELECT count(*) FROM tenant_config WHERE NOT (tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY');" 2>&1)" || other='ERROR'
  # v1.0.2 (F-3): audit metadata must be non-empty and match this window/operator.
  meta="$(psql_q "SELECT COALESCE(updated_by,'<NULL>')||'|'||COALESCE(note,'<NULL>') FROM tenant_config WHERE tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY';" 2>&1)" || meta='ERROR'

  if [ "$expect" = 'applied' ]; then
    if printf '%s' "$ta_rows" | grep -q "|$CONFIG_KEY|true|"; then
      add_check verify_row "tenant-a row true: $ta_rows"
    else
      add_fail verify_row "expected tenant-a true, got: ${ta_rows:-<none>}"
      failures=$((failures + 1))
    fi
    if [ "$other" = '0' ] && [ "$total" = '1' ]; then
      add_check verify_isolation "only tenant-a has an override (total=$total other=$other)"
    else
      add_fail verify_isolation "unexpected rows (total=$total other=$other)"
      failures=$((failures + 1))
    fi
    local meta_updated_by='' meta_note=''
    meta_updated_by="${meta%%|*}"
    meta_note="${meta#*|}"
    add_evidence metadataAfter "$meta"
    if [ -z "$OPERATOR" ] || [ -z "$WINDOW_ID" ]; then
      add_fail verify_metadata 'window/operator not supplied; cannot assert row metadata (pass --window-id and --operator)'
      failures=$((failures + 1))
    elif [ -z "$meta_updated_by" ] || [ -z "$meta_note" ] || [ "$meta_updated_by" = '<NULL>' ] || [ "$meta_note" = '<NULL>' ]; then
      add_fail verify_metadata "updated_by/note empty or NULL: $meta"
      failures=$((failures + 1))
    elif [ "$meta_updated_by" != "$OPERATOR" ]; then
      add_fail verify_metadata "updated_by=$meta_updated_by expected $OPERATOR"
      failures=$((failures + 1))
    elif ! printf '%s' "$meta_note" | grep -Fq "window=$WINDOW_ID operator=$OPERATOR"; then
      add_fail verify_metadata "note does not match window/operator: $meta_note"
      failures=$((failures + 1))
    else
      add_check verify_metadata "updated_by/note match window=$WINDOW_ID operator=$OPERATOR"
    fi
  else
    if [ -z "$ta_rows" ]; then
      add_check verify_row 'tenant-a override absent'
    else
      add_fail verify_row "expected no tenant-a row, got: $ta_rows"
      failures=$((failures + 1))
    fi
    if [ "$other" = '0' ]; then
      add_check verify_isolation "other overrides unchanged (other=$other)"
    else
      add_fail verify_isolation "other override rows exist (other=$other)"
      failures=$((failures + 1))
    fi
  fi

  # env must be byte-identical to the pre-change fingerprint
  local env_now=''
  env_now="$(sha256sum "$DEPLOY_DIR/.env.prod" 2>/dev/null | awk '{print $1}')" || env_now='ERROR'
  add_evidence envProdSha256After "$env_now"
  if [ -n "$ENV_SHA" ] && [ "$env_now" = "$ENV_SHA" ]; then
    add_check verify_env '.env.prod sha256 unchanged'
  else
    add_fail verify_env ".env.prod changed! before=$ENV_SHA after=$env_now"
    failures=$((failures + 1))
  fi

  local http=''
  http="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$HEALTH_URL" 2>/dev/null)" || http='000'
  if [ "$http" = '200' ]; then add_check verify_healthz '200 (static endpoint only)'; else add_fail verify_healthz "HTTP $http"; failures=$((failures + 1)); fi

  # Migration inventory must be unchanged by a config row (never run migrations here).
  local mig_total_after=''
  mig_total_after="$(psql_q "SELECT count(*) FROM schema_migrations;" 2>&1)" || mig_total_after='ERROR'
  add_evidence schemaMigrationsTotalAfter "$mig_total_after"
  if [ -n "$SCHEMA_MIGRATIONS_TOTAL" ] && [ "$mig_total_after" = "$SCHEMA_MIGRATIONS_TOTAL" ]; then
    add_check verify_migrations "schema_migrations total unchanged ($mig_total_after)"
  else
    add_fail verify_migrations "schema_migrations changed! before=$SCHEMA_MIGRATIONS_TOTAL after=$mig_total_after"
    failures=$((failures + 1))
  fi

  # Runtime resolver: the authoritative "only tenant-a effective" check.
  if [ "$CODE_OK" -ne 1 ]; then
    add_warn verify_runtime 'D3 resolver code not available; DB-only verification (runtime effect NOT PROVEN)'
    STATUS="$([ "$failures" -eq 0 ] && echo VERIFIED_DB_ONLY || echo VERIFY_FAILED)"
    [ "$failures" -eq 0 ] && return 0 || return 1
  fi
  local runtime_out='' runtime_rc=0
  runtime_out="$(runtime_check 2>&1)" || runtime_rc=$?
  add_evidence runtimeCheckAfter "$(printf '%s' "$runtime_out" | tr '\n' ';')"
  if [ "$runtime_rc" = '0' ]; then
    local ta_line ct_line
    ta_line="$(printf '%s\n' "$runtime_out" | grep -F "D3_RUNTIME $TENANT_ID " || true)"
    ct_line="$(printf '%s\n' "$runtime_out" | grep -F "D3_RUNTIME $CONTROL_TENANT " || true)"
    if [ "$expect" = 'applied' ]; then
      if printf '%s' "$ta_line" | grep -q 'required=true source=tenant global=false'; then
        add_check verify_runtime_tenant_a "$ta_line"
      else
        add_fail verify_runtime_tenant_a "unexpected: ${ta_line:-<no output>}"
        failures=$((failures + 1))
      fi
      if printf '%s' "$ct_line" | grep -q 'required=false source=global'; then
        add_check verify_runtime_control "$ct_line"
      else
        add_fail verify_runtime_control "unexpected: ${ct_line:-<no output>}"
        failures=$((failures + 1))
      fi
    else
      if printf '%s' "$ta_line" | grep -q 'required=false source=global'; then
        add_check verify_runtime_tenant_a "$ta_line"
      else
        add_fail verify_runtime_tenant_a "unexpected after rollback: ${ta_line:-<no output>}"
        failures=$((failures + 1))
      fi
      if printf '%s' "$ct_line" | grep -q 'required=false source=global'; then
        add_check verify_runtime_control "$ct_line"
      else
        add_fail verify_runtime_control "unexpected: ${ct_line:-<no output>}"
        failures=$((failures + 1))
      fi
    fi
  else
    add_fail verify_runtime "resolver check failed (rc=$runtime_rc); cannot prove per-tenant effect"
    failures=$((failures + 1))
  fi

  STATUS="$([ "$failures" -eq 0 ] && echo VERIFIED || echo VERIFY_FAILED)"
  if [ "$failures" -eq 0 ]; then
    log "== verify OK =="
    return 0
  fi
  log "== verify FAILED ($failures checks) =="
  return 1
}

require_apply_context() {
  [ "$APPLY" -eq 1 ] || die 'internal: require_apply_context called without --apply'
  validate_token "$WINDOW_ID" 'window id'
  validate_token "$OPERATOR" 'operator'
  local expected="$1"
  [ "$CONFIRM" = "$expected" ] || die "confirmation mismatch: pass --confirm $expected"
}

run_apply() {
  run_preflight
  if [ "$PREFLIGHT_STATUS" = 'BLOCKED' ]; then
    STATUS='BLOCKED'
    log '== apply aborted: preconditions are not met (no writes performed) =='
    finish 3
  fi
  # Any --apply path needs the window/operator/confirmation, even when the row
  # already exists (ALREADY_APPLIED is still a production action).
  if [ "$APPLY" -eq 1 ]; then
    require_apply_context 'APPLY-TENANT-A'
  fi
  if [ "$PREFLIGHT_STATUS" = 'ALREADY_APPLIED' ]; then
    log '== tenant-a override already true; no write needed =='
    if [ "$APPLY" -eq 1 ]; then
      verify_applied applied || finish 5
    fi
    finish 0
  fi

  if [ "$APPLY" -eq 0 ]; then
    log '== DRY-RUN: apply plan (no writes performed) =='
    log "   target: $TENANT_ID / $CONFIG_KEY = true"
    log "   backup: $BACKUP_ROOT/$TS_UTC-$WINDOW_ID (full pg_dump=$FULL_BACKUP)"
    log "   evidence: $EVIDENCE_ROOT/$TS_UTC-$WINDOW_ID"
    log '   SQL:'
    printf '%s\n' "$SQL_APPLY" | sed 's/^/     /'
    log '   then: verify DB + runtime resolution (tenant-a true/tenant, default false/global)'
    log '   no .env.prod / compose / service restart changes'
    finish 0
  fi

  log "== APPLY window=$WINDOW_ID operator=$OPERATOR =="

  make_backup "$TS_UTC-$WINDOW_ID" apply || { STATUS='BACKUP_FAILED'; finish 4; }

  local apply_out=''
  if ! apply_out="$(psql_q "$SQL_APPLY" 2>&1)"; then
    add_evidence applySqlOutput "$apply_out"
    STATUS='APPLY_FAILED'
    REASON='apply SQL failed; inspect output; table backup is in the backup dir'
    log '== apply SQL FAILED =='
    finish 4
  fi
  add_evidence applySqlOutput "$apply_out"
  log "   apply returned: $apply_out"

  if ! verify_applied applied; then
    log '== post-apply verification failed; MANUAL ROLLBACK REQUIRED =='
    log "   rollback dry-run: bash $0 --mode rollback"
    log "   rollback apply:   bash $0 --mode rollback --apply --window-id $WINDOW_ID-rb --operator $OPERATOR --confirm ROLLBACK-TENANT-A"
    finish 5
  fi

  STATUS='APPLIED_AND_VERIFIED'
  add_evidence backupDir "$BACKUP_DIR"
  add_evidence evidenceDir "$EVIDENCE_DIR"
  log '== D3_APPLY_OK =='
  finish 0
}

run_rollback() {
  # Rollback is deliberately narrow: it only needs the table + current row.
  # It must still work if the D3 code has been rolled back, so no code/v64 gate.
  PREFLIGHT_CONTEXT='rollback'
  CODE_OK=0
  TABLE_OK=0
  local regtable=''
  regtable="$(psql_q "SELECT COALESCE(to_regclass('public.tenant_config')::text,'');" 2>&1)" || regtable=''
  if [ "$regtable" = 'tenant_config' ]; then TABLE_OK=1; fi
  if [ "$TABLE_OK" -ne 1 ]; then
    STATUS='NOT_APPLICABLE'
    REASON='tenant_config table missing; nothing to roll back'
    log "== rollback: ${REASON} =="
    finish 0
  fi
  if SUDO docker exec "$GOV_CONTAINER" test -s /app/dist/config/tenant-config.js 2>/dev/null \
     && SUDO docker exec "$GOV_CONTAINER" sh -c "grep -q 'resolveSubscriptionRequired' /app/dist/market/subscription.js" 2>/dev/null; then
    CODE_OK=1
  fi
  ENV_SHA="$(sha256sum "$DEPLOY_DIR/.env.prod" 2>/dev/null | awk '{print $1}')" || ENV_SHA='ERROR'
  SCHEMA_MIGRATIONS_TOTAL="$(psql_q "SELECT count(*) FROM schema_migrations;" 2>&1)" || true
  SCHEMA_MIGRATIONS_LATEST="$(psql_q "SELECT filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;" 2>&1)" || true
  IMAGE_ID="$(SUDO docker inspect -f '{{.Image}}' "$GOV_CONTAINER" 2>/dev/null || true)"
  IMAGE_CREATED="$(SUDO docker inspect -f '{{.Created}}' "$GOV_CONTAINER" 2>/dev/null || true)"
  add_evidence envProdSha256 "$ENV_SHA"
  add_evidence schemaMigrationsTotal "$SCHEMA_MIGRATIONS_TOTAL"
  add_evidence schemaMigrationsLatest "$SCHEMA_MIGRATIONS_LATEST"

  local ta_rows=''
  ta_rows="$(psql_q "SELECT tenant_id||'|'||config_key||'|'||value::text||'|'||revision FROM tenant_config WHERE tenant_id='$TENANT_ID' AND config_key='$CONFIG_KEY';" 2>&1)" || true
  if [ -z "$ta_rows" ]; then
    STATUS='NOT_APPLIED'
    REASON='tenant-a override absent; nothing to roll back'
    log "== rollback: ${REASON} =="
    finish 0
  fi

  if [ "$APPLY" -eq 0 ]; then
    log '== DRY-RUN: rollback plan (no writes performed) =='
    log "   current row: $ta_rows"
    log "   backup: $BACKUP_ROOT/$TS_UTC-$WINDOW_ID (table snapshot)"
    log '   SQL:'
    printf '%s\n' "$SQL_ROLLBACK" | sed 's/^/     /'
    log '   then: verify row absent + tenant-a false/global, default false/global'
    finish 0
  fi

  require_apply_context 'ROLLBACK-TENANT-A'
  log "== ROLLBACK window=$WINDOW_ID operator=$OPERATOR =="
  FULL_BACKUP=0
  make_backup "$TS_UTC-$WINDOW_ID" rollback || { STATUS='BACKUP_FAILED'; finish 6; }

  local out=''
  if ! out="$(psql_q "$SQL_ROLLBACK" 2>&1)"; then
    add_evidence rollbackSqlOutput "$out"
    STATUS='ROLLBACK_FAILED'
    REASON='rollback SQL failed'
    finish 6
  fi
  add_evidence rollbackSqlOutput "$out"
  log "   rollback returned: $out"

  if ! verify_applied absent; then
    STATUS='ROLLBACK_VERIFY_FAILED'
    finish 6
  fi

  STATUS='ROLLED_BACK'
  log '== D3_ROLLBACK_OK =='
  finish 0
}

# ---------------------------------------------------------------------------
# argument parsing
# ---------------------------------------------------------------------------
while [ $# -gt 0 ]; do
  case "$1" in
    --mode)
      [ $# -ge 2 ] || die 'missing value for --mode'
      MODE="$2"; shift 2 ;;
    --apply) APPLY=1; shift ;;
    --replace) REPLACE=1; shift ;;
    --window-id)
      [ $# -ge 2 ] || die 'missing value for --window-id'
      WINDOW_ID="$2"; shift 2 ;;
    --operator)
      [ $# -ge 2 ] || die 'missing value for --operator'
      OPERATOR="$2"; shift 2 ;;
    --confirm)
      [ $# -ge 2 ] || die 'missing value for --confirm'
      CONFIRM="$2"; shift 2 ;;
    --full-backup) FULL_BACKUP=1; shift ;;
    --no-full-backup) FULL_BACKUP=0; shift ;;
    --allow-active-grants-without-sub) ALLOW_ACTIVE_GRANTS_WITHOUT_SUB=1; shift ;;
    --skip-runtime-check) SKIP_RUNTIME_CHECK=1; shift ;;
    --print-sql) PRINT_SQL=1; shift ;;
    --backup-root)
      [ $# -ge 2 ] || die 'missing value for --backup-root'
      BACKUP_ROOT="$2"; shift 2 ;;
    --evidence-root)
      [ $# -ge 2 ] || die 'missing value for --evidence-root'
      EVIDENCE_ROOT="$2"; shift 2 ;;
    -h|--help) NO_EVIDENCE=1; usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

case "$MODE" in
  preflight|apply|verify|rollback) ;;
  *) die "invalid --mode: $MODE (preflight|apply|verify|rollback)" ;;
esac
if [ "$APPLY" -eq 1 ] && { [ "$MODE" = 'preflight' ] || [ "$MODE" = 'verify' ]; }; then
  die "--apply is only valid with --mode apply or --mode rollback"
fi
if [ "$PRINT_SQL" -eq 1 ] && [ "$APPLY" -eq 1 ]; then
  die '--print-sql is a read-only self-check and cannot be combined with --apply'
fi

# v1.0.2 (F-3): build the SQL only after --window-id/--operator have been parsed.
build_sql_statements

if [ "$PRINT_SQL" -eq 1 ]; then
  NO_EVIDENCE=1
  log "== print-sql (offline self-check; no DB, no SSH, zero writes) mode=$MODE window=$WINDOW_ID operator=$OPERATOR =="
  log '-- SQL_APPLY --'
  printf '%s\n' "$SQL_APPLY"
  log '-- SQL_ROLLBACK --'
  printf '%s\n' "$SQL_ROLLBACK"
  exit 0
fi

if [ "$(id -u)" -eq 0 ]; then
  SUDO() { "$@"; }
elif [ -n "${EAAGP_SUDO_PW:-}" ]; then
  SUDO() { printf '%s\n' "$EAAGP_SUDO_PW" | sudo -S -p '' "$@"; }
else
  if ! sudo -n true >/dev/null 2>&1; then
    printf 'ERROR: sudo needs a password; export EAAGP_SUDO_PW (it is never logged).\n' >&2
    exit 2
  fi
  SUDO() { sudo -n "$@"; }
fi

add_evidence tenant "$TENANT_ID"
add_evidence controlTenant "$CONTROL_TENANT"
add_evidence configKey "$CONFIG_KEY"
add_evidence windowId "$WINDOW_ID"
add_evidence operator "$OPERATOR"
add_evidence deployDir "$DEPLOY_DIR"

case "$MODE" in
  preflight) run_preflight; finish 0 ;;
  apply)     run_apply ;;
  verify)
    PREFLIGHT_CONTEXT='verify'
    SKIP_RUNTIME_CHECK=1
    run_preflight
    if [ "$PREFLIGHT_STATUS" = 'BLOCKED' ]; then
      STATUS='BLOCKED'; finish 3
    fi
    if [ "$ROW_STATE" != 'present_true' ]; then
      STATUS='NOT_APPLIED'; REASON='tenant-a override is not present'; finish 5
    fi
    verify_applied applied || finish 5
    finish 0 ;;
  rollback) run_rollback ;;
esac
