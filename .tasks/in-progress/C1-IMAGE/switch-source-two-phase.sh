#!/usr/bin/env bash
# C1-IMAGE v3 两阶段源目录切换。
# 阶段 A 只写暂存目录。阶段 B 在同一文件系统上 rename。
# 跨文件系统时先复制到目标文件系统并校验树哈希，再 rename。不得把跨设备 mv 当成原子操作。
# 本脚本不构成授权 A 或授权 B。生产部署当前 NOT RUN。决策 HOLD。
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
# shellcheck source=c1-v3-lib.sh
. "$SCRIPT_DIR/c1-v3-lib.sh"

: "${EAAGP_ROOT:?}"
: "${ARCHIVE:?}"
: "${EXPECTED_SHA256:?}"

STAMP=${STAMP:-$(date -u +%Y%m%dT%H%M%SZ)}
EVID=${EVID:-$EAAGP_ROOT/evidence/c1-image-$STAMP}
OFFICIAL_NAME=${OFFICIAL_NAME:-governance}
STAGING_PARENT=${STAGING_PARENT:-$EAAGP_ROOT}
TOP_NAME=${TOP_NAME:-governance}

c1_sandbox_guard

official="$EAAGP_ROOT/$OFFICIAL_NAME"
staging="$STAGING_PARENT/${OFFICIAL_NAME}.new-$STAMP"
extract="$STAGING_PARENT/extract-$STAMP"
backup="$EAAGP_ROOT/${OFFICIAL_NAME}.bak-c1-image-$STAMP"
incoming="$EAAGP_ROOT/.${OFFICIAL_NAME}.incoming-$STAMP"

phase_a_fail() {
  local why="$1"
  local code="${2:-10}"
  echo "PHASE_A_FAIL=$why"
  c1_rm_tree_if_safe "$extract" || true
  if [ -d "$staging" ]; then
    mkdir -p -- "$EAAGP_ROOT/quarantine"
    if ! mv "$staging" "$EAAGP_ROOT/quarantine/"; then
      c1_rm_tree_if_safe "$staging" || true
    fi
  fi
  c1_rm_tree_if_safe "$incoming" || true
  if [ -d "$official" ]; then
    echo "RESULT_TOKEN=OFFICIAL_UNCHANGED"
  else
    echo "RESULT_TOKEN=OFFICIAL_MISSING_UNEXPECTED"
  fi
  exit "$code"
}

if [ ! -d "$official" ]; then
  echo "STOP: official source missing before switch: $official" >&2
  exit 10
fi

mkdir -p -- "$EVID"
pre_sha=$(c1_tree_sha256 "$official")
pre_git=$(c1_git_commit_or_none "$official")
echo "PRE_SWITCH_TREE_SHA256=$pre_sha"
echo "PRE_SWITCH_GIT=$pre_git"

if [ ! -f "$ARCHIVE" ]; then
  phase_a_fail "archive_missing"
fi

got_sha=$(c1_sha256_file "$ARCHIVE")
echo "ARCHIVE_SHA256=$got_sha"
if [ "$got_sha" != "$EXPECTED_SHA256" ]; then
  echo "STOP: archive sha mismatch"
  phase_a_fail "archive_sha_mismatch"
fi

if ! c1_tar_members_ok "$ARCHIVE" "$TOP_NAME"; then
  phase_a_fail "tar_or_structure"
fi

mkdir -p -- "$extract"
if ! tar -xf "$ARCHIVE" -C "$extract"; then
  echo "TAR_PHASE=extract_failed"
  phase_a_fail "tar_extract_failed"
fi

top_count=$(find "$extract" -mindepth 1 -maxdepth 1 | wc -l | tr -d ' \r')
if [ "$top_count" != "1" ] || [ ! -d "$extract/$TOP_NAME" ]; then
  phase_a_fail "staging_structure"
fi

if ! mv "$extract/$TOP_NAME" "$staging"; then
  phase_a_fail "staging_rename"
fi
rmdir "$extract" 2>/dev/null || c1_rm_tree_if_safe "$extract" || true

if [ ! -s "$staging/Dockerfile" ] \
  || [ ! -s "$staging/src/runtime-identity/audience-registry.ts" ] \
  || [ ! -s "$staging/package.json" ] \
  || [ ! -d "$staging/db" ]; then
  phase_a_fail "key_file_missing"
fi

if ! c1_reject_symlinks "$staging"; then
  phase_a_fail "symlink"
fi

stage_sha=$(c1_tree_sha256 "$staging")
file_count=$(find "$staging" -type f | wc -l | tr -d ' \r')
echo "STAGING_TREE_SHA256=$stage_sha"
echo "STAGING_FILE_COUNT=$file_count"
echo "PHASE_A=PASS"

if [ -e "$backup" ]; then
  echo "STOP: backup path already exists, official not moved: $backup"
  echo "PHASE_B_FAIL=backup_path_exists"
  phase_a_fail "backup_path_exists" 20
fi

switch_src="$staging"
src_dev=$(c1_device "$staging")
dest_dev=$(c1_device "$EAAGP_ROOT")
echo "SRC_DEV=$src_dev"
echo "DEST_DEV=$dest_dev"
if [ "$src_dev" != "$dest_dev" ]; then
  echo "CROSS_DEVICE_COPY=yes"
  echo "CROSS_DEVICE: copy staging onto destination filesystem before rename"
  if ! cp -a "$staging" "$incoming"; then
    c1_rm_tree_if_safe "$incoming" || true
    echo "STOP: cross-device copy failed; official not moved"
    phase_a_fail "cross_device_copy"
  fi
  incoming_sha=$(c1_tree_sha256 "$incoming")
  if [ "$incoming_sha" != "$stage_sha" ]; then
    c1_rm_tree_if_safe "$incoming" || true
    echo "STOP: cross-device copy hash mismatch; official not moved"
    phase_a_fail "cross_device_hash"
  fi
  switch_src="$incoming"
  echo "CROSS_DEVICE_COPY_SHA256=$incoming_sha"
else
  echo "CROSS_DEVICE_COPY=no"
fi

if ! c1_same_fs "$official" "$EAAGP_ROOT"; then
  echo "STOP: official directory is not on EAAGP_ROOT filesystem; refusing non-atomic mv"
  c1_rm_tree_if_safe "$incoming" || true
  phase_a_fail "official_cross_device"
fi

if ! mv "$official" "$backup"; then
  echo "STOP: backup move failed"
  if [ -d "$official" ]; then
    c1_rm_tree_if_safe "$incoming" || true
    echo "RESULT_TOKEN=OFFICIAL_UNCHANGED"
    exit 20
  fi
  echo "RESULT_TOKEN=MANUAL_STOP"
  echo "MANUAL: backup move failed and official path is missing" | tee "$EVID/MANUAL_STOP.txt"
  exit 99
fi

backup_sha=$(c1_tree_sha256 "$backup")
backup_at=$(c1_utc_now)
backup_integrity=FAIL
if [ "$backup_sha" = "$pre_sha" ]; then
  backup_integrity=PASS
fi
{
  printf 'git_commit=%s\n' "$pre_git"
  printf 'tree_sha256=%s\n' "$pre_sha"
  printf 'backup_path=%s\n' "$backup"
  printf 'backup_sha256=%s\n' "$backup_sha"
  printf 'backup_finished_at=%s\n' "$backup_at"
  printf 'backup_integrity=%s\n' "$backup_integrity"
  printf 'staging_sha256=%s\n' "$stage_sha"
  printf 'official_path=%s\n' "$official"
  printf 'archive_sha256=%s\n' "$got_sha"
} > "$EVID/source-baseline.txt"
echo "BACKUP_INTEGRITY=$backup_integrity"
echo "BACKUP_SHA256=$backup_sha"
echo "BACKUP_FINISHED_AT=$backup_at"

if [ "$backup_integrity" != "PASS" ]; then
  echo "STOP: backup hash mismatch, moving backup back"
  if ! mv "$backup" "$official"; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: backup integrity failed and restore failed" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  c1_rm_tree_if_safe "$incoming" || true
  echo "RESULT_TOKEN=OFFICIAL_UNCHANGED"
  exit 20
fi

if ! mv "$switch_src" "$official"; then
  echo "SWITCH_FAIL=rename"
  if ! mv "$backup" "$official"; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: switch failed and restoring the old official directory failed" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  restored=$(c1_tree_sha256 "$official")
  echo "RESTORED_TREE_SHA256=$restored"
  if [ "$restored" != "$pre_sha" ]; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: restored official hash does not match baseline" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  c1_rm_tree_if_safe "$incoming" || true
  echo "RESULT_TOKEN=SOURCE_RESTORED"
  exit 30
fi

post_sha=$(c1_tree_sha256 "$official")
echo "POST_SWITCH_TREE_SHA256=$post_sha"
if [ "$post_sha" != "$stage_sha" ]; then
  echo "SWITCH_FAIL=identity"
  rolled="$EAAGP_ROOT/${OFFICIAL_NAME}.switch-failed-$STAMP"
  mv "$official" "$rolled" || true
  if ! mv "$backup" "$official"; then
    echo "RESULT_TOKEN=MANUAL_STOP"
    echo "MANUAL: post-switch identity mismatch and restore failed" | tee "$EVID/MANUAL_STOP.txt"
    exit 99
  fi
  echo "RESULT_TOKEN=SOURCE_RESTORED"
  exit 30
fi

if [ ! -s "$official/Dockerfile" ] \
  || [ ! -s "$official/src/runtime-identity/audience-registry.ts" ]; then
  echo "STOP: official key files missing after switch"
  exit 30
fi

# Same-fs rename consumes staging. Cross-fs leaves the other-device copy as evidence.
if [ -d "$staging" ] && [ "$switch_src" != "$staging" ]; then
  echo "CROSS_DEVICE_STAGING_LEFT=$staging"
fi

echo "PHASE_B=PASS"
echo "RESULT_TOKEN=SWITCH_OK"
exit 0
