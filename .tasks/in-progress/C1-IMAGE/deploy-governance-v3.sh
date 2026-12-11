#!/usr/bin/env bash
# C1-IMAGE v3 授权 A 的执行脚本。
# 只在 Human 另行签署授权 A 之后，才能在生产主机上运行。本仓库状态是 HOLD / NOT RUN。
# 授权 A 不等于授权 B。本脚本不修改 RUNTIME_IDENTITY_MODE，不跑 AC7。
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=c1-v3-lib.sh
. "$SCRIPT_DIR/c1-v3-lib.sh"

: "${EAAGP_ROOT:?}"
: "${ARCHIVE:?}"
: "${EXPECTED_SHA256:?}"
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
DB_USER=${DB_USER:-mfg}
DB_NAME=${DB_NAME:-mfg_governance}
EXPECTED_MIGRATION_COUNT=${EXPECTED_MIGRATION_COUNT:-70}
EXPECTED_MIGRATION_MAX=${EXPECTED_MIGRATION_MAX:-migration-v64-p1-tenant-config.sql}
EXPECTED_V64_COUNT=${EXPECTED_V64_COUNT:-1}
EXPECTED_TENANT_COUNT=${EXPECTED_TENANT_COUNT:-1}
REQUIRED_IMAGE_FILE=${REQUIRED_IMAGE_FILE:-/app/dist/runtime-identity/audience-registry.js}
STAMP=${STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}
EVID=${EVID:-$EAAGP_ROOT/evidence/c1-image-$STAMP}

export STAMP EVID EAAGP_ROOT ARCHIVE EXPECTED_SHA256
export CONTAINER POSTGRES_CONTAINER LATEST_TAG ROLLBACK_TAG HEALTHZ_URL
export COMPOSE_FILE COMPOSE_ENV_FILE COMPOSE_DIR COMPOSE_PROJECT SERVICE_NAME
export ENV_PROD_PATH ENV_PROD_SHA256 ENV_PROD_LINES
export DB_USER DB_NAME
export EXPECTED_MIGRATION_COUNT EXPECTED_MIGRATION_MAX EXPECTED_V64_COUNT EXPECTED_TENANT_COUNT
export NEW_MARKER_REL="${NEW_MARKER_REL:-}" FORBIDDEN_MARKER="${FORBIDDEN_MARKER:-}" REQUIRED_MARKER="${REQUIRED_MARKER:-}"

c1_sandbox_guard

if [ -n "${DEPLOY_UP_COMPOSE_FILE:-}" ] && [ "${C1_SANDBOX:-}" != "1" ]; then
  echo "STOP: DEPLOY_UP_COMPOSE_FILE is sandbox-only" >&2
  exit 1
fi

mkdir -p -- "$EVID"

OLD_ID=$(docker inspect -f '{{.Image}}' "$CONTAINER" | tr -d '\r')
CID_BEFORE=$(docker inspect -f '{{.Id}}' "$CONTAINER" | tr -d '\r')
printf '%s\n' "$OLD_ID" | tee "$EVID/old-image.txt"
echo "CONTAINER_ID_BEFORE=$CID_BEFORE"
echo "OLD_ID=$OLD_ID"

case "$OLD_ID" in
  sha256:*) ;;
  *)
    echo "STOP: running image id is not a full sha256 id"
    exit 1
    ;;
esac

if [ -n "${REJECT_IMAGE_PREFIX:-}" ]; then
  case "$OLD_ID" in
    *"$REJECT_IMAGE_PREFIX"*)
      echo "STOP: running image matches rejected prefix $REJECT_IMAGE_PREFIX"
      exit 1
      ;;
  esac
fi
if [ -n "${REQUIRE_IMAGE_PREFIX:-}" ]; then
  case "$OLD_ID" in
    *"$REQUIRE_IMAGE_PREFIX"*) ;;
    *)
      echo "STOP: running image does not match required prefix $REQUIRE_IMAGE_PREFIX"
      exit 1
      ;;
  esac
fi
if [ -n "${EXPECTED_OLD_ID:-}" ] && [ "$EXPECTED_OLD_ID" != "$OLD_ID" ]; then
  echo "STOP: full OLD_ID does not match EXPECTED_OLD_ID"
  exit 1
fi

if [ "${C1_REQUIRE_WITNESS_FILE:-0}" = "1" ]; then
  if [ -z "${WITNESS_OLD_ID_FILE:-}" ] || [ ! -f "$WITNESS_OLD_ID_FILE" ]; then
    echo "STOP: witness image id file is missing; do not switch source"
    exit 1
  fi
  witness_id=$(head -n 1 "$WITNESS_OLD_ID_FILE" | tr -d '\r[:space:]')
  if [ "$witness_id" != "$OLD_ID" ]; then
    echo "STOP: witness OLD_ID does not match operator inspect"
    exit 1
  fi
  echo "WITNESS_OLD_ID=MATCH"
fi

env_sha=$(c1_sha256_file "$ENV_PROD_PATH")
env_lines=$(c1_line_count "$ENV_PROD_PATH")
echo "ENV_SHA=$env_sha"
echo "ENV_LINES=$env_lines"
if [ "$env_sha" != "$ENV_PROD_SHA256" ] || [ "$env_lines" != "$ENV_PROD_LINES" ]; then
  echo "STOP: .env.prod baseline mismatch; source not switched"
  exit 1
fi

if ! c1_db_snapshot > "$EVID/db-before-deploy.txt"; then
  echo "STOP: database baseline unreadable; source not switched"
  exit 1
fi
cat "$EVID/db-before-deploy.txt"
if ! c1_db_matches_expected "$EVID/db-before-deploy.txt"; then
  echo "STOP: database baseline mismatch; source not switched"
  exit 1
fi

if docker image inspect "$ROLLBACK_TAG" >/dev/null 2>&1; then
  tag_id=$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG" | tr -d '\r')
  if [ "$tag_id" != "$OLD_ID" ]; then
    echo "STOP: $ROLLBACK_TAG is $tag_id, not OLD_ID; tag not overwritten; source not switched"
    exit 1
  fi
else
  docker tag "$OLD_ID" "$ROLLBACK_TAG"
fi
tag_id=$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG" | tr -d '\r')
echo "ROLLBACK_TAG_ID=$tag_id"
if [ "$tag_id" != "$OLD_ID" ]; then
  echo "STOP: rollback tag does not equal OLD_ID after tag"
  exit 1
fi

do_r4() {
  local why="$1"
  echo "R4_TRIGGER=$why"
  set +e
  bash "$SCRIPT_DIR/rollback-r4.sh"
  local rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    echo "DEPLOY_FAILED_R4_PASS=1"
    exit 1
  fi
  echo "DEPLOY_FAILED_R4_NOT_PASS=1"
  exit "$rc"
}

abort_before_replace() {
  local why="$1"
  local failed="$EAAGP_ROOT/governance.failed-$STAMP"
  echo "ABORT_BEFORE_REPLACE=$why"
  if [ -e "$failed" ]; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: evidence path already exists" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  if ! mv "$EAAGP_ROOT/governance" "$failed"; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    exit 99
  fi
  backup="$EAAGP_ROOT/governance.bak-c1-image-$STAMP"
  if ! mv "$backup" "$EAAGP_ROOT/governance"; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: source restore failed after $why" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  restored=$(c1_tree_sha256 "$EAAGP_ROOT/governance")
  recorded=$(c1_kv_get "$EVID/source-baseline.txt" backup_sha256)
  echo "OFFICIAL_SHA_AFTER=$restored"
  if [ "$restored" != "$recorded" ]; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: restored source hash mismatch after $why" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  latest_now=$(docker image inspect -f '{{.Id}}' "$LATEST_TAG" | tr -d '\r')
  if [ "$latest_now" != "$OLD_ID" ]; then
    docker tag "$ROLLBACK_TAG" "$LATEST_TAG"
    latest_now=$(docker image inspect -f '{{.Id}}' "$LATEST_TAG" | tr -d '\r')
  fi
  echo "LATEST_TAG_AFTER_ABORT=$latest_now"
  cid_after=$(docker inspect -f '{{.Id}}' "$CONTAINER" | tr -d '\r')
  img_after=$(docker inspect -f '{{.Image}}' "$CONTAINER" | tr -d '\r')
  echo "CONTAINER_ID_AFTER=$cid_after"
  echo "CONTAINER_IMAGE_AFTER=$img_after"
  if [ "$cid_after" != "$CID_BEFORE" ] || [ "$img_after" != "$OLD_ID" ] || [ "$latest_now" != "$OLD_ID" ]; then
    echo "ESCALATE_IMAGE=1"
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: container changed after source restore during $why" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  echo "RESULT_TOKEN=SOURCE_RESTORED"
  exit 40
}

set +e
bash "$SCRIPT_DIR/switch-source-two-phase.sh"
switch_rc=$?
set -e
echo "SWITCH_RC=$switch_rc"
case "$switch_rc" in
  0) ;;
  99)
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "STOP: switch restore failed; no build; no up"
    exit 99
    ;;
  *)
    echo "STOP: source switch failed; no build; no up"
    exit "$switch_rc"
    ;;
esac

if ! docker compose \
  --project-name "$COMPOSE_PROJECT" \
  --project-directory "$COMPOSE_DIR" \
  --env-file "$COMPOSE_ENV_FILE" \
  -f "$COMPOSE_FILE" \
  build "$SERVICE_NAME"; then
  abort_before_replace "build_failed"
fi

NEW_ID=$(docker image inspect -f '{{.Id}}' "$LATEST_TAG" | tr -d '\r')
printf '%s\n' "$NEW_ID" | tee "$EVID/new-image.txt"
echo "NEW_ID=$NEW_ID"
if [ "$NEW_ID" = "$OLD_ID" ]; then
  echo "STOP: build did not produce a new image id"
  abort_before_replace "build_id_unchanged"
fi

if ! docker run --rm --entrypoint sh "$NEW_ID" -c "test -s '$REQUIRED_IMAGE_FILE'"; then
  echo "STOP: new image missing $REQUIRED_IMAGE_FILE"
  abort_before_replace "image_file_missing"
fi

up_file="$COMPOSE_FILE"
if [ -n "${DEPLOY_UP_COMPOSE_FILE:-}" ]; then
  up_file="$DEPLOY_UP_COMPOSE_FILE"
  echo "SANDBOX_UP_FILE=$up_file"
fi

if ! docker compose \
  --project-name "$COMPOSE_PROJECT" \
  --project-directory "$COMPOSE_DIR" \
  --env-file "$COMPOSE_ENV_FILE" \
  -f "$up_file" \
  up -d --no-deps --no-build --pull never --force-recreate "$SERVICE_NAME"; then
  do_r4 "compose_up_failed"
fi

running_image=$(docker inspect -f '{{.Image}}' "$CONTAINER" | tr -d '\r')
running_status=$(docker inspect -f '{{.State.Status}}' "$CONTAINER" | tr -d '\r')
restart_count=$(docker inspect -f '{{.RestartCount}}' "$CONTAINER" | tr -d '\r')
echo "CONTAINER_IMAGE_AFTER_UP=$running_image"
echo "CONTAINER_STATUS_AFTER_UP=$running_status"
echo "RESTART_COUNT_AFTER_UP=$restart_count"

accept_fail() {
  local why="$1"
  echo "ACCEPT_FAIL=$why"
  do_r4 "acceptance_$why"
}

if [ "$running_image" != "$NEW_ID" ]; then
  accept_fail "container_image_is_not_new"
fi
if [ "$running_status" != "running" ]; then
  accept_fail "container_not_running"
fi
if [ "$restart_count" != "0" ]; then
  accept_fail "restart_count"
fi
if ! c1_healthz_ok "$HEALTHZ_URL"; then
  accept_fail "healthz"
fi

env_sha_after=$(c1_sha256_file "$ENV_PROD_PATH")
env_lines_after=$(c1_line_count "$ENV_PROD_PATH")
if [ "$env_sha_after" != "$ENV_PROD_SHA256" ] || [ "$env_lines_after" != "$ENV_PROD_LINES" ]; then
  accept_fail "env_prod"
fi
if ! c1_db_snapshot > "$EVID/db-after-deploy.txt"; then
  accept_fail "db_unreadable"
fi
if ! c1_db_matches_expected "$EVID/db-after-deploy.txt"; then
  accept_fail "db_counts"
fi
if ! cmp -s "$EVID/db-before-deploy.txt" "$EVID/db-after-deploy.txt"; then
  accept_fail "db_changed"
fi

echo "DEPLOY_RESULT=PASS"
exit 0
