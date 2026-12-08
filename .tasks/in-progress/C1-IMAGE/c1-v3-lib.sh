#!/usr/bin/env bash
# C1-IMAGE v3 shared helpers.
# 本文件不构成授权 A 或授权 B。生产部署当前 NOT RUN。决策 HOLD。
set -euo pipefail

c1_strip() {
  printf '%s' "$1" | tr -d '\r'
}

c1_utc_now() {
  date -u +%Y-%m-%dT%H:%M:%SZ
}

c1_sha256_file() {
  local sum
  sum=$(sha256sum -- "$1" | cut -d' ' -f1)
  c1_strip "$sum"
}

c1_line_count() {
  local n
  n=$(wc -l < "$1" | tr -d ' \r')
  printf '%s' "$n"
}

c1_kv_get() {
  local file="$1" key="$2" line
  line=$(grep -E "^${key}=" "$file" | head -n 1 | cut -d= -f2- || true)
  c1_strip "$line"
}

# Hash relative paths and file bytes. The directory's own basename is not part of the
# identity: a backup rename must not look like a content change.
c1_tree_sha256() {
  local dir="$1" sum
  [ -d "$dir" ] || return 1
  sum=$(
    cd "$dir" || exit 1
    {
      printf 'root\n'
      find . -mindepth 1 -print0 | sort -z | while IFS= read -r -d '' p; do
        if [ -d "$p" ] && [ ! -L "$p" ]; then
          printf 'dir %s\n' "$p"
        elif [ -f "$p" ] && [ ! -L "$p" ]; then
          printf 'file %s ' "$p"
          sha256sum -- "$p" | cut -d' ' -f1
          printf '\n'
        else
          printf 'other %s\n' "$p"
        fi
      done
    } | sha256sum | cut -d' ' -f1
  )
  c1_strip "$sum"
}

c1_device() {
  stat -c %d -- "$1"
}

c1_same_fs() {
  local a b
  a=$(c1_device "$1")
  b=$(c1_device "$2")
  [ "$a" = "$b" ]
}

c1_git_commit_or_none() {
  local dir="$1" commit
  if ! command -v git >/dev/null 2>&1; then
    printf '%s' "NO_GIT_METADATA"
    return 0
  fi
  if git -C "$dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    commit=$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)
    commit=$(c1_strip "$commit")
    if [ -n "$commit" ]; then
      printf '%s' "$commit"
      return 0
    fi
  fi
  printf '%s' "NO_GIT_METADATA"
}

c1_sandbox_guard() {
  local container="${CONTAINER:-}" postgres="${POSTGRES_CONTAINER:-}"
  local latest="${LATEST_TAG:-}" rollback="${ROLLBACK_TAG:-}" root="${EAAGP_ROOT:-}"

  if [ "${C1_SANDBOX:-}" != "1" ]; then
    if [ -n "${C1_INJECT_FAIL:-}" ] || [ -n "${DEPLOY_UP_COMPOSE_FILE:-}" ]; then
      echo "STOP: sandbox-only variable is set; refusing to run" >&2
      exit 1
    fi
    return 0
  fi

  case "$root" in
    ""|/opt/eaagp|/opt/eaagp/*)
      echo "STOP: sandbox refused production path EAAGP_ROOT=$root" >&2
      exit 1
      ;;
  esac
  case "$container" in
    deploy-*|deploy-governance-1)
      echo "STOP: sandbox refused production container $container" >&2
      exit 1
      ;;
  esac
  case "$postgres" in
    deploy-*|deploy-postgres-1)
      echo "STOP: sandbox refused production postgres $postgres" >&2
      exit 1
      ;;
  esac
  case "${latest}${rollback}" in
    *deploy-governance*)
      echo "STOP: sandbox refused production image tag" >&2
      exit 1
      ;;
  esac
}

# Refuse to delete anything whose basename is not a v3 temporary name.
c1_rm_tree_if_safe() {
  local path="$1" base
  [ -e "$path" ] || [ -L "$path" ] || return 0
  base=$(basename -- "$path")
  case "$base" in
    governance.new-*|extract-*|.governance.incoming-*|quarantine-*) ;;
    *)
      echo "STOP: refused to delete $path" >&2
      return 1
      ;;
  esac
  rm -rf -- "$path"
}

c1_tar_members_ok() {
  local archive="$1" topname="$2" line saw=0
  if ! tar -tf "$archive" >/dev/null 2>&1; then
    echo "TAR_PHASE=list_failed" >&2
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    line=$(c1_strip "$line")
    [ -n "$line" ] || continue
    line=${line#./}
    saw=1
    case "$line" in
      /*|*\\*|../*|*/../*|*/..|..)
        echo "TAR_MEMBER_REJECT=$line" >&2
        return 1
        ;;
    esac
    case "$line" in
      "$topname"|"$topname"/*) ;;
      *)
        echo "TAR_MEMBER_REJECT=$line" >&2
        return 1
        ;;
    esac
  done < <(tar -tf "$archive")
  [ "$saw" -eq 1 ]
}

c1_reject_symlinks() {
  local root="$1" link
  link=$(find "$root" -type l -print | head -n 1 || true)
  link=$(c1_strip "$link")
  if [ -n "$link" ]; then
    echo "SYMLINK_REJECT=$link" >&2
    return 1
  fi
  return 0
}

c1_psql_scalar() {
  local sql="$1" out
  out=$(docker exec -i "$POSTGRES_CONTAINER" \
    psql -U "$DB_USER" -d "$DB_NAME" -X -q -t -A -v ON_ERROR_STOP=1 -c "$sql")
  out=$(printf '%s' "$out" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
  printf '%s' "$out"
}

c1_db_snapshot() {
  local migrations maxv v64 tenant
  migrations=$(c1_psql_scalar "SELECT count(*) FROM schema_migrations;")
  maxv=$(c1_psql_scalar "SELECT max(filename) FROM schema_migrations;")
  v64=$(c1_psql_scalar "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';")
  tenant=$(c1_psql_scalar "SELECT count(*) FROM tenant_config;")
  printf 'schema_migrations=%s\n' "$migrations"
  printf 'migration_max=%s\n' "$maxv"
  printf 'v64_rows=%s\n' "$v64"
  printf 'tenant_config=%s\n' "$tenant"
}

c1_db_matches_expected() {
  local snap="$1"
  local migrations maxv v64 tenant
  migrations=$(c1_kv_get "$snap" schema_migrations)
  maxv=$(c1_kv_get "$snap" migration_max)
  v64=$(c1_kv_get "$snap" v64_rows)
  tenant=$(c1_kv_get "$snap" tenant_config)
  [ "$migrations" = "${EXPECTED_MIGRATION_COUNT}" ] || return 1
  [ "$maxv" = "${EXPECTED_MIGRATION_MAX}" ] || return 1
  [ "$v64" = "${EXPECTED_V64_COUNT}" ] || return 1
  [ "$tenant" = "${EXPECTED_TENANT_COUNT}" ] || return 1
}

c1_healthz_ok() {
  local url="$1" tries="${HEALTHZ_TRIES:-3}" interval="${HEALTHZ_INTERVAL:-5}"
  local i code waited=0
  while [ "$waited" -lt 30 ]; do
    code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 5 "$url" || true)
    code=$(c1_strip "$code")
    case "$code" in
      000|"")
        sleep 1
        waited=$((waited + 1))
        ;;
      *)
        break
        ;;
    esac
  done
  i=1
  while [ "$i" -le "$tries" ]; do
    code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 10 "$url" || true)
    code=$(c1_strip "$code")
    echo "healthz try=$i code=$code url=$url"
    if [ "$code" != "200" ]; then
      return 1
    fi
    if [ "$i" -lt "$tries" ]; then
      sleep "$interval"
    fi
    i=$((i + 1))
  done
  return 0
}
