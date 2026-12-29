#!/usr/bin/env bash
# ============================================================================
# Wave 4 W4-B Post-Export Realpath-Whitelisted Cleanup & Triple-Anchor Check
# ============================================================================
# Run ONLY AFTER durable evidence export + SHA256SUMS + local scan=0 + A/C witness!
# Whitelist ONLY:
#   - /tmp/eaagp-w4b-formal-<YYYYMMDD>
#   - /tmp/eaagp-w4b-formal-<YYYYMMDD>-*
# STRICTLY REFUSED:
#   - /tmp/eaagp-wave2-20261227-b2* (old RUN/PREP)
#   - /tmp/eaagp-w4-stage1-* / /tmp/eaagp-d0-w3-* / /tmp/final-* / /opt/*
# ============================================================================

set -Eeuo pipefail

W4B_PROJECT="eaagp-w4b-formal"
W4B_WINDOW_DATE="${W4B_WINDOW_DATE:-}"
OLD_RUN_DIR="/tmp/eaagp-wave2-20261227-b2"
OLD_PREP_DIR="/tmp/eaagp-wave2-20261227-b2-prep"

IMG_PROD_GOV_TAG="deploy-governance:window1-407bc56-20261225"
IMG_PROD_GOV_ID="sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917"
IMG_CAND_GOV_TAG="deploy-governance:wave2-lab-ad240d5-20261227"
IMG_CAND_GOV_ID="sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5"
IMG_PG16_TAG="postgres:16"
IMG_PG16_ID="sha256:dd2bf3ce2dc83a81674cf7f217fcfd8a5009a4b325dda5b843bfee82a06cff6f"
IMG_NATS_TAG="nats:2.10"
IMG_NATS_ID="sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f"

EXPECT_OLD_RUN_META="7ae3d4f9223a8885e021bbfed6dbd4c351efac604fb96f63e0dc47984982a550"
EXPECT_OLD_PREP_META="96f8d9f87ae009ffce8ae2f63425c1e23957655010463c505db9c775b5afc341"
EXPECT_OLD_RUN_NUL="b1627b382842ace39b633e1a6b7a139cb8fdc180f244baccf762b0c4ac4a2bfa"
EXPECT_OLD_PREP_NUL="b9f52fc12ad306de3e530d147467e715c4a4a35c6537aeee2cfd4547559f8186"
EXPECT_OLD_RUN_LEGACY="f3f8a747b5d1bf66e7b67bc5b84613ea476bb1edd4acdbf031f19a2577d52d78"
EXPECT_OLD_PREP_LEGACY="2a0fa73b893920dc015dc308dd3f8ae90c1ae82edbe72c6b61a5ef95c8c08d5d"

EXTRA_PATHS=()
EXPECTED_FINAL_GLOB_COUNT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --window-date) W4B_WINDOW_DATE="$2"; shift 2 ;;
    --extra-w4b-path) EXTRA_PATHS+=("$2"); shift 2 ;;
    --expect-final-glob-count) EXPECTED_FINAL_GLOB_COUNT="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: sudo bash w4b-cleanup.sh --window-date YYYYMMDD [--extra-w4b-path /tmp/eaagp-w4b-formal-YYYYMMDD-...] [--expect-final-glob-count 6]"
      exit 0
      ;;
    *) echo "[FATAL] Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ "$W4B_WINDOW_DATE" =~ ^[0-9]{8}$ ]] || { echo "[FATAL] --window-date YYYYMMDD is required" >&2; exit 2; }
PREFIX="/tmp/eaagp-w4b-formal-${W4B_WINDOW_DATE}"

dir_metadata_tree_sha256() {
  local dir="$1"
  [[ -d "$dir" ]] || { echo "ABSENT"; return 0; }
  ( cd "$dir" && find . -mindepth 1 -printf '%P|%y|%s|%T@\n' | LC_ALL=C sort | sha256sum | awk '{print $1}' )
}

dir_content_nul_safe_sha256() {
  local dir="$1"
  [[ -d "$dir" ]] || { echo "ABSENT"; return 0; }
  ( cd "$dir" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum | sha256sum | awk '{print $1}' )
}

dir_content_legacy_rel_sha256() {
  local dir="$1"
  [[ -d "$dir" ]] || { echo "ABSENT"; return 0; }
  ( cd "$dir" && find . -type f -print0 | xargs -0 -r sha256sum | LC_ALL=C sort | sha256sum | awk '{print $1}' )
}

dir_content_legacy_abs_sha256() {
  local dir="$1"
  [[ -d "$dir" ]] || { echo "ABSENT"; return 0; }
  find "$dir" -type f -print0 | xargs -0 -r sha256sum | LC_ALL=C sort | sha256sum | awk '{print $1}'
}

safe_delete_w4b_path() {
  local raw="$1"
  [[ -e "$raw" || -L "$raw" ]] || { echo "SKIP_ABSENT: $raw"; return 0; }
  local rp
  rp="$(realpath -m "$raw")"
  case "$rp" in
    /tmp/eaagp-wave2-20261227-b2*|/tmp/eaagp-d0-w3-*|/tmp/eaagp-w4-stage1-*|/tmp/final-*|/opt/*|/etc/*|/var/*|/root*|/home/*|/|/tmp)
      echo "[FATAL] REFUSED FORBIDDEN PATH: raw=$raw realpath=$rp" >&2
      exit 1
      ;;
    "${PREFIX}"|"${PREFIX}"-*)
      echo "WHITELIST_DELETE: raw=$raw realpath=$rp"
      rm -rf -- "$rp"
      ;;
    *)
      echo "[FATAL] REFUSED NON-WHITELISTED PATH: raw=$raw realpath=$rp" >&2
      exit 1
      ;;
  esac
}

echo "W4B_CLEANUP_START_UTC=$(date -u +%Y-%m-%dT%H:%M:%SZ) CST=$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S CST')"

for cmd in \
  "docker ps -aq --filter label=com.docker.compose.project=${W4B_PROJECT}" \
  "docker ps -aq --filter label=com.eaagp.w4bformal=true"; do
  ids="$($cmd || true)"
  [[ -z "$ids" ]] || docker rm -f $ids
done
nets="$(docker network ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" || true)"
[[ -z "$nets" ]] || docker network rm $nets
vols="$(docker volume ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" || true)"
[[ -z "$vols" ]] || docker volume rm -f $vols

TARGETS=("${PREFIX}" "${PREFIX}-evidence.tar.gz")
if [[ ${#EXTRA_PATHS[@]} -gt 0 ]]; then TARGETS+=("${EXTRA_PATHS[@]}"); fi
for t in "${TARGETS[@]}"; do safe_delete_w4b_path "$t"; done

W4B_RESIDUAL_COUNT="$(find /tmp -maxdepth 1 -name "eaagp-w4b-formal-${W4B_WINDOW_DATE}*" | wc -l | tr -d ' ')"
UNRELATED_FINAL_COUNT="$(find /tmp -maxdepth 1 -name 'final-*' | wc -l | tr -d ' ')"
PROD_HEALTHZ="$(curl -fsS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz 2>/dev/null || echo ERR)"
PROD_IMG_ACTUAL="$(docker image inspect --format '{{.Id}}' "$IMG_PROD_GOV_TAG" 2>/dev/null || echo MISSING)"
CAND_IMG_ACTUAL="$(docker image inspect --format '{{.Id}}' "$IMG_CAND_GOV_TAG" 2>/dev/null || echo MISSING)"
PG16_IMG_ACTUAL="$(docker image inspect --format '{{.Id}}' "$IMG_PG16_TAG" 2>/dev/null || echo MISSING)"
NATS_IMG_ACTUAL="$(docker image inspect --format '{{.Id}}' "$IMG_NATS_TAG" 2>/dev/null || echo MISSING)"

OLD_RUN_META="$(dir_metadata_tree_sha256 "$OLD_RUN_DIR")"
OLD_RUN_NUL="$(dir_content_nul_safe_sha256 "$OLD_RUN_DIR")"
OLD_RUN_LEGACY_REL="$(dir_content_legacy_rel_sha256 "$OLD_RUN_DIR")"
OLD_RUN_LEGACY_ABS="$(dir_content_legacy_abs_sha256 "$OLD_RUN_DIR")"
OLD_PREP_META="$(dir_metadata_tree_sha256 "$OLD_PREP_DIR")"
OLD_PREP_NUL="$(dir_content_nul_safe_sha256 "$OLD_PREP_DIR")"
OLD_PREP_LEGACY_REL="$(dir_content_legacy_rel_sha256 "$OLD_PREP_DIR")"
OLD_PREP_LEGACY_ABS="$(dir_content_legacy_abs_sha256 "$OLD_PREP_DIR")"

sudo -k 2>/dev/null || true

echo "HOST_TEMP_RESIDUAL=${W4B_RESIDUAL_COUNT}"
echo "UNRELATED_PREEXISTING_FINAL_GLOB_COUNT=${UNRELATED_FINAL_COUNT}"
echo "PROD_IMAGE=${PROD_IMG_ACTUAL}"
echo "CAND_IMAGE=${CAND_IMG_ACTUAL}"
echo "PG16_IMAGE=${PG16_IMG_ACTUAL}"
echo "NATS_IMAGE=${NATS_IMG_ACTUAL}"
echo "HEALTHZ=${PROD_HEALTHZ}"
echo "OLD_RUN_METADATA_TREE=${OLD_RUN_META} (expected=${EXPECT_OLD_RUN_META})"
echo "OLD_RUN_NUL_SAFE_CONTENT=${OLD_RUN_NUL} (expected=${EXPECT_OLD_RUN_NUL})"
echo "OLD_RUN_LEGACY_REL=${OLD_RUN_LEGACY_REL} OLD_RUN_LEGACY_ABS=${OLD_RUN_LEGACY_ABS} (expected_legacy=${EXPECT_OLD_RUN_LEGACY})"
echo "OLD_PREP_METADATA_TREE=${OLD_PREP_META} (expected=${EXPECT_OLD_PREP_META})"
echo "OLD_PREP_NUL_SAFE_CONTENT=${OLD_PREP_NUL} (expected=${EXPECT_OLD_PREP_NUL})"
echo "OLD_PREP_LEGACY_REL=${OLD_PREP_LEGACY_REL} OLD_PREP_LEGACY_ABS=${OLD_PREP_LEGACY_ABS} (expected_legacy=${EXPECT_OLD_PREP_LEGACY})"

VERIFY_OK="true"
[[ "$W4B_RESIDUAL_COUNT" == "0" ]] || VERIFY_OK="false"
[[ "$PROD_HEALTHZ" == "200" ]] || VERIFY_OK="false"
[[ "$PROD_IMG_ACTUAL" == "$IMG_PROD_GOV_ID" && "$CAND_IMG_ACTUAL" == "$IMG_CAND_GOV_ID" ]] || VERIFY_OK="false"
[[ "$PG16_IMG_ACTUAL" == "$IMG_PG16_ID" && "$NATS_IMG_ACTUAL" == "$IMG_NATS_ID" ]] || VERIFY_OK="false"
[[ "$OLD_RUN_META" == "$EXPECT_OLD_RUN_META" && "$OLD_PREP_META" == "$EXPECT_OLD_PREP_META" ]] || VERIFY_OK="false"
[[ "$OLD_RUN_NUL" == "$EXPECT_OLD_RUN_NUL" && "$OLD_PREP_NUL" == "$EXPECT_OLD_PREP_NUL" ]] || VERIFY_OK="false"
if [[ -n "$EXPECTED_FINAL_GLOB_COUNT" && "$UNRELATED_FINAL_COUNT" != "$EXPECTED_FINAL_GLOB_COUNT" ]]; then VERIFY_OK="false"; fi

echo "CLEANUP_VERIFY_PASS=${VERIFY_OK}"
[[ "$VERIFY_OK" == "true" ]]
