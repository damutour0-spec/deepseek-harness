#!/usr/bin/env bash
# C1-IMAGE v3 R4。
# 成功标准：恢复部署前的运行环境，以及可再次构建的源代码环境。
# 不是只让旧容器重新运行。
# 不修改 .env.prod、tenant_config、schema_migrations。
# 本脚本不构成授权 A 或授权 B。生产部署当前 NOT RUN。决策 HOLD。
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=c1-v3-lib.sh
. "$SCRIPT_DIR/c1-v3-lib.sh"

: "${EAAGP_ROOT:?}"
: "${EVID:?}"
: "${ENV_PROD_PATH:?}"
: "${ENV_PROD_SHA256:?}"
: "${ENV_PROD_LINES:?}"
: "${COMPOSE_FILE:?}"
: "${COMPOSE_ENV_FILE:?}"
: "${COMPOSE_DIR:?}"

if [ "${C1_SANDBOX:-}" = "1" ]; then
  : "${CONTAINER:?}"
  : "${POSTGRES_CONTAINER:?}"
  : "${LATEST_TAG:?}"
  : "${ROLLBACK_TAG:?}"
  : "${HEALTHZ_URL:?}"
  : "${COMPOSE_PROJECT:?}"
else
  CONTAINER=${CONTAINER:-deploy-governance-1}
  POSTGRES_CONTAINER=${POSTGRES_CONTAINER:-deploy-postgres-1}
  LATEST_TAG=${LATEST_TAG:-deploy-governance:latest}
  ROLLBACK_TAG=${ROLLBACK_TAG:-deploy-governance:pre-c1-56a231b}
  HEALTHZ_URL=${HEALTHZ_URL:-http://127.0.0.1:8080/healthz}
  COMPOSE_PROJECT=${COMPOSE_PROJECT:-deploy}
fi

SERVICE_NAME=${SERVICE_NAME:-governance}
OFFICIAL_NAME=${OFFICIAL_NAME:-governance}
DB_USER=${DB_USER:-mfg}
DB_NAME=${DB_NAME:-mfg_governance}
EXPECTED_MIGRATION_COUNT=${EXPECTED_MIGRATION_COUNT:-70}
EXPECTED_MIGRATION_MAX=${EXPECTED_MIGRATION_MAX:-migration-v64-p1-tenant-config.sql}
EXPECTED_V64_COUNT=${EXPECTED_V64_COUNT:-1}
EXPECTED_TENANT_COUNT=${EXPECTED_TENANT_COUNT:-1}
STAMP=${STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}

c1_sandbox_guard

official="$EAAGP_ROOT/$OFFICIAL_NAME"
manual() {
  local why="$1"
  echo "R4_RESULT=NOT_PASS"
  echo "MANUAL_REASON=$why"
  echo "RESULT_TOKEN=MANUAL_STOP"
  echo "MANUAL: $why" | tee "$EVID/MANUAL_STOP.txt"
  exit 50
}

not_pass() {
  local why="$1"
  echo "R4_RESULT=NOT_PASS"
  echo "R4_FAIL=$why"
  exit 60
}

[ -f "$EVID/old-image.txt" ] || manual "old-image.txt missing"
[ -f "$EVID/source-baseline.txt" ] || manual "source-baseline.txt missing"

OLD_ID=$(head -n 1 "$EVID/old-image.txt" | tr -d '\r[:space:]')
case "$OLD_ID" in
  sha256:[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]*) ;;
  *) manual "OLD_ID is not a full image id" ;;
esac
# Full id is sha256: plus 64 hex characters.
id_hex=${OLD_ID#sha256:}
if [ "${#id_hex}" -ne 64 ]; then
  manual "OLD_ID is not 64 hex characters"
fi
echo "OLD_ID=$OLD_ID"

if [ -n "${EXPECTED_OLD_ID:-}" ] && [ "$EXPECTED_OLD_ID" != "$OLD_ID" ]; then
  manual "EXPECTED_OLD_ID does not match evidence old-image.txt"
fi

TAG_ID=$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG" 2>/dev/null | tr -d '\r' || true)
echo "ROLLBACK_TAG_ID=${TAG_ID:-missing}"
if [ "$TAG_ID" != "$OLD_ID" ]; then
  manual "rollback tag is missing or does not point at OLD_ID"
fi

backup_path=$(c1_kv_get "$EVID/source-baseline.txt" backup_path)
backup_sha_recorded=$(c1_kv_get "$EVID/source-baseline.txt" backup_sha256)
backup_integrity=$(c1_kv_get "$EVID/source-baseline.txt" backup_integrity)
tree_sha_recorded=$(c1_kv_get "$EVID/source-baseline.txt" tree_sha256)
echo "BACKUP_PATH=$backup_path"
echo "BACKUP_SHA_RECORDED=$backup_sha_recorded"
echo "BACKUP_INTEGRITY_RECORDED=$backup_integrity"

if [ "$backup_integrity" != "PASS" ]; then
  manual "backup integrity record is not PASS"
fi
if [ -z "$backup_path" ] || [ ! -d "$backup_path" ]; then
  manual "old source backup directory is missing"
fi
if [ "$backup_sha_recorded" != "$tree_sha_recorded" ] || [ -z "$backup_sha_recorded" ]; then
  manual "backup sha record does not match the pre-switch tree sha"
fi

backup_sha_now=$(c1_tree_sha256 "$backup_path")
echo "BACKUP_SHA_NOW=$backup_sha_now"
if [ "$backup_sha_now" != "$backup_sha_recorded" ]; then
  manual "old source backup hash does not match the recorded baseline"
fi

env_sha_before=$(c1_sha256_file "$ENV_PROD_PATH")
env_lines_before=$(c1_line_count "$ENV_PROD_PATH")
echo "ENV_SHA_BEFORE=$env_sha_before"
echo "ENV_LINES_BEFORE=$env_lines_before"
if [ "$env_sha_before" != "$ENV_PROD_SHA256" ] || [ "$env_lines_before" != "$ENV_PROD_LINES" ]; then
  manual ".env.prod baseline mismatch; automatic rollback not started"
fi

if ! c1_db_snapshot > "$EVID/db-before-r4.txt"; then
  manual "database baseline unreadable; automatic rollback not started"
fi
cat "$EVID/db-before-r4.txt"
if ! c1_db_matches_expected "$EVID/db-before-r4.txt"; then
  manual "database baseline does not match the change order; automatic rollback not started"
fi

echo "R4_PRECONDITIONS=PASS"

rolled="$EAAGP_ROOT/${OFFICIAL_NAME}.rolled-new-$STAMP"
if [ -e "$rolled" ]; then
  manual "evidence path already exists: $rolled"
fi
if [ ! -d "$official" ]; then
  manual "official source missing; refusing to guess a restore source"
fi
if ! c1_same_fs "$official" "$EAAGP_ROOT" || ! c1_same_fs "$backup_path" "$EAAGP_ROOT"; then
  manual "source restore would cross filesystems; refusing non-atomic mv"
fi

if ! mv "$official" "$rolled"; then
  echo "R4_RESULT=NOT_PASS"
  echo "RESULT_TOKEN=MANUAL_STOP"
  echo "MANUAL: failed to move the new source out of the official path" | tee "$EVID/MANUAL_STOP.txt"
  exit 99
fi
if ! mv "$backup_path" "$official"; then
  echo "R4_RESULT=NOT_PASS"
  echo "RESULT_TOKEN=MANUAL_STOP"
  echo "MANUAL: old source backup did not return to the official path" | tee "$EVID/MANUAL_STOP.txt"
  exit 99
fi

official_sha=$(c1_tree_sha256 "$official")
rolled_sha=$(c1_tree_sha256 "$rolled")
echo "OFFICIAL_SHA_AFTER=$official_sha"
echo "ROLLED_NEW_SHA=$rolled_sha"
if [ "$official_sha" != "$backup_sha_recorded" ]; then
  not_pass "restored official tree hash does not match the pre-deploy baseline"
fi
if [ "$rolled_sha" = "$official_sha" ]; then
  not_pass "kept new-source evidence is identical to the restored tree"
fi

if [ -n "${NEW_MARKER_REL:-}" ]; then
  marker_file="$official/$NEW_MARKER_REL"
  [ -f "$marker_file" ] || not_pass "marker file missing after source restore"
  marker=$(head -n 1 "$marker_file" | tr -d '\r')
  echo "OFFICIAL_MARKER=$marker"
  if [ -n "${FORBIDDEN_MARKER:-}" ] && [ "$marker" = "$FORBIDDEN_MARKER" ]; then
    not_pass "official source still carries the new-version marker"
  fi
  if [ -n "${REQUIRED_MARKER:-}" ] && [ "$marker" != "$REQUIRED_MARKER" ]; then
    not_pass "official source marker is not the pre-deploy marker"
  fi
  kept="$rolled/$NEW_MARKER_REL"
  [ -f "$kept" ] || not_pass "new-source evidence marker missing"
  kept_marker=$(head -n 1 "$kept" | tr -d '\r')
  echo "EVIDENCE_MARKER=$kept_marker"
  if [ -n "${FORBIDDEN_MARKER:-}" ] && [ "$kept_marker" != "$FORBIDDEN_MARKER" ]; then
    not_pass "new-source evidence does not contain the new-version marker"
  fi
fi

echo "SOURCE_RESTORE=PASS"

docker tag "$ROLLBACK_TAG" "$LATEST_TAG"
latest_id=$(docker image inspect -f '{{.Id}}' "$LATEST_TAG" | tr -d '\r')
echo "LATEST_TAG_ID=$latest_id"
if [ "$latest_id" != "$OLD_ID" ]; then
  not_pass "latest tag does not point at OLD_ID before recreate"
fi

if ! docker compose \
  --project-name "$COMPOSE_PROJECT" \
  --project-directory "$COMPOSE_DIR" \
  --env-file "$COMPOSE_ENV_FILE" \
  -f "$COMPOSE_FILE" \
  up -d --no-deps --no-build --pull never --force-recreate "$SERVICE_NAME"; then
  not_pass "compose up --no-build --force-recreate failed"
fi

running_image=$(docker inspect -f '{{.Image}}' "$CONTAINER" | tr -d '\r')
running_status=$(docker inspect -f '{{.State.Status}}' "$CONTAINER" | tr -d '\r')
restart_count=$(docker inspect -f '{{.RestartCount}}' "$CONTAINER" | tr -d '\r')
tag_after=$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG" | tr -d '\r')
echo "CONTAINER_IMAGE=$running_image"
echo "CONTAINER_STATUS=$running_status"
echo "RESTART_COUNT=$restart_count"
echo "ROLLBACK_TAG_AFTER=$tag_after"

if [ "$running_image" != "$OLD_ID" ]; then
  not_pass "running container image is not OLD_ID"
fi
if [ "$tag_after" != "$OLD_ID" ]; then
  not_pass "rollback tag moved off OLD_ID"
fi
if [ "$running_status" != "running" ]; then
  not_pass "container status is not running"
fi
if [ "$restart_count" != "0" ]; then
  not_pass "RestartCount is not 0"
fi
if ! c1_healthz_ok "$HEALTHZ_URL"; then
  not_pass "healthz is not 200"
fi

env_sha_after=$(c1_sha256_file "$ENV_PROD_PATH")
env_lines_after=$(c1_line_count "$ENV_PROD_PATH")
echo "ENV_SHA_AFTER=$env_sha_after"
echo "ENV_LINES_AFTER=$env_lines_after"
if [ "$env_sha_after" != "$env_sha_before" ] || [ "$env_sha_after" != "$ENV_PROD_SHA256" ]; then
  not_pass ".env.prod hash changed or does not match the baseline"
fi
if [ "$env_lines_after" != "$ENV_PROD_LINES" ]; then
  not_pass ".env.prod line count changed"
fi

if ! c1_db_snapshot > "$EVID/db-after-r4.txt"; then
  not_pass "database unreadable after rollback"
fi
cat "$EVID/db-after-r4.txt"
if ! c1_db_matches_expected "$EVID/db-after-r4.txt"; then
  not_pass "database counts do not match the change order after rollback"
fi
if ! cmp -s "$EVID/db-before-r4.txt" "$EVID/db-after-r4.txt"; then
  not_pass "database snapshot changed during rollback"
fi

echo "R4_RESULT=PASS"
echo "RESULT_TOKEN=R4_PASS"
exit 0
