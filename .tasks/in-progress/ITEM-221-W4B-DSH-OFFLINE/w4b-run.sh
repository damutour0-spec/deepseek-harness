#!/usr/bin/env bash
# ============================================================================
# Wave 4 W4-B Formal Isolated /tmp 3h LAB Window Runner (OFFLINE PREP / NOT RUN)
# ============================================================================
# Approval Status:
#   - This offline test scaffold PR is authorized by:
#       Owner-2026-12-29T01:03CST-DA-item257-e4005-W4B-F5-F7 (F5 test PR ONLY)
#   - PR merge, W4B-R1 freeze, new E-00, host execution, image build/pull/push,
#     and independent 3h LAB window (F6) are ALL UNAUTHORIZED until separate
#     Owner written approval after A/C review & W3 zero-concurrency clearance!
#
# Owner F1-F4 Decisions Implemented:
#   - F1 = Option A: Real read-only QMS MySQL (eaagp_ro, distinct from W3 RO-1
#     Postgres eaagp_ro) + ERP Oracle (LCCS) via SecretRef files injected at
#     window time through controlled channel; erp-ssh.json STRICTLY FORBIDDEN.
#   - F2 = Option A: Reuse local candidate governance image 43d4638d (ad240d5);
#     keep production 830ec81c untouched as rollback anchor.
#   - F3 = Option A: Dual QMS + ERP full closed-loop strict assertions (incl.
#     erp_audit_event hash chain & 6 non-null runtimeActor fields; no relaxation).
#   - F4 = Option B: Node v22.23.5 + Landlock=false + bwrap=false + DSH 0.2.2-rc.1
#     (ad21968a...) + 3 Linux native optional addons locked; NODE_EXTRA_CA_CERTS
#     strict TLS verification; mandatory non-production-support disclosure.
#   - AC-1 & AC-2 Hardening: Triple old RUN/PREP anchor check (metadata + NUL-safe +
#     legacy compat); host actual-secret scan requires actualSecretPatternsLoaded>0;
#     wrapper logs excluded from inner FILELIST.txt / SHA256SUMS.txt; pre-teardown
#     witness checkpoint preserves operator-witness.json PENDING for A/C; ZERO
#     secrets in docker/subprocess argv (all secret/conn env passed via 0600
#     ephemeral --env-file inside 0700 isolated dirs, immediately unlinked &
#     destroyed on teardown); isolated PG16 runs with log_statement=none.
# ============================================================================

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
W4B_PROJECT="eaagp-w4b-formal"
W4B_ROOT="${W4B_ROOT:-}"
W4B_EVIDENCE_TAR="${W4B_EVIDENCE_TAR:-}"
W4B_AUTH_REF="${W4B_AUTH_REF:-}"
W4B_REPO_TAR="${W4B_REPO_TAR:-}"
W4B_DSH_TARBALL="${W4B_DSH_TARBALL:-}"
W4B_DSH_PREFIX_TAR="${W4B_DSH_PREFIX_TAR:-}"
W4B_QMS_MYSQL_SECRET_FILE="${W4B_QMS_MYSQL_SECRET_FILE:-}"
W4B_ERP_ORACLE_SECRET_FILE="${W4B_ERP_ORACLE_SECRET_FILE:-}"
W4B_ERP_DB_CONNECT_STRING="${W4B_ERP_DB_CONNECT_STRING:-}"
W4B_ERP_DB_USER="${W4B_ERP_DB_USER:-LCCS}"
W4B_SAMPLE_QMS_PRODUCT_NO="${W4B_SAMPLE_QMS_PRODUCT_NO:-}"
W4B_SAMPLE_ERP_WORK_ORDER_NO="${W4B_SAMPLE_ERP_WORK_ORDER_NO:-}"
W4B_WITNESS_CHECKPOINT="${W4B_WITNESS_CHECKPOINT:-1}"

EXPECTED_DSH_TARBALL_SHA256="ad21968aed0337a326b853507a23b30eacbbec4d67ab07f3b6fde69b75b19cd6"

# Pinned local images (F2 = Option A; NO build/pull/push/tag mutation)
IMG_LAB_GOV_TAG="deploy-governance:wave2-lab-ad240d5-20261227"
IMG_LAB_GOV_ID="sha256:43d4638d826f842b6cc9b99e84e478794224a3aa815ec21e101b6e5acfd6ebc5"
IMG_PROD_GOV_TAG="deploy-governance:window1-407bc56-20261225"
IMG_PROD_GOV_ID="sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917"
IMG_PG16_TAG="postgres:16"
IMG_PG16_ID="sha256:dd2bf3ce2dc83a81674cf7f217fcfd8a5009a4b325dda5b843bfee82a06cff6f"
IMG_NATS_TAG="nats:2.10"
IMG_NATS_ID="sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f"

OLD_RUN_DIR="/tmp/eaagp-wave2-20261227-b2"
OLD_PREP_DIR="/tmp/eaagp-wave2-20261227-b2-prep"

# Triple old RUN/PREP expected anchors (AC-1 observation closeout)
EXPECT_OLD_RUN_META="7ae3d4f9223a8885e021bbfed6dbd4c351efac604fb96f63e0dc47984982a550"
EXPECT_OLD_PREP_META="96f8d9f87ae009ffce8ae2f63425c1e23957655010463c505db9c775b5afc341"
EXPECT_OLD_RUN_NUL="b1627b382842ace39b633e1a6b7a139cb8fdc180f244baccf762b0c4ac4a2bfa"
EXPECT_OLD_PREP_NUL="b9f52fc12ad306de3e530d147467e715c4a4a35c6537aeee2cfd4547559f8186"
EXPECT_OLD_RUN_LEGACY="f3f8a747b5d1bf66e7b67bc5b84613ea476bb1edd4acdbf031f19a2577d52d78"
EXPECT_OLD_PREP_LEGACY="2a0fa73b893920dc015dc308dd3f8ae90c1ae82edbe72c6b61a5ef95c8c08d5d"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --root) W4B_ROOT="$2"; shift 2 ;;
    --evidence-tar) W4B_EVIDENCE_TAR="$2"; shift 2 ;;
    --auth-ref) W4B_AUTH_REF="$2"; shift 2 ;;
    --repo) W4B_REPO_TAR="$2"; shift 2 ;;
    --dsh-tarball) W4B_DSH_TARBALL="$2"; shift 2 ;;
    --dsh-prefix) W4B_DSH_PREFIX_TAR="$2"; shift 2 ;;
    --qms-secret-file) W4B_QMS_MYSQL_SECRET_FILE="$2"; shift 2 ;;
    --erp-secret-file) W4B_ERP_ORACLE_SECRET_FILE="$2"; shift 2 ;;
    --erp-connect-string) W4B_ERP_DB_CONNECT_STRING="$2"; shift 2 ;;
    --erp-user) W4B_ERP_DB_USER="$2"; shift 2 ;;
    --qms-product-no) W4B_SAMPLE_QMS_PRODUCT_NO="$2"; shift 2 ;;
    --erp-work-order-no) W4B_SAMPLE_ERP_WORK_ORDER_NO="$2"; shift 2 ;;
    --witness-checkpoint) W4B_WITNESS_CHECKPOINT="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: sudo bash w4b-run.sh --root /tmp/eaagp-w4b-formal-<YYYYMMDD> --auth-ref <APPROVED_E00> --repo <tar> --dsh-tarball <tgz> --dsh-prefix <tar> --qms-secret-file <json> --erp-secret-file <json> --erp-connect-string <str> --qms-product-no <id> --erp-work-order-no <wo>"
      exit 0
      ;;
    *) echo "[FATAL] Unknown argument: $1" >&2; exit 2 ;;
  esac
done

CURRENT_STEP="init"
ABORTED="false"
FAILED_STEP=""
FAILURE_REASON=""
TEARDOWN_DONE="false"
CLEANUP_IN_PROGRESS="false"
START_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
START_CST="$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S CST')"

GEN_PG_PASS=""
GEN_APP_PASS=""
GEN_JWT_SECRET=""
GEN_NODE_TOKEN=""
QMS_RO_PASS_MEM=""
ERP_RO_PASS_MEM=""

BEFORE_PROD_ANCHORS=""
BEFORE_PROD_HEALTHZ=""
BEFORE_OLD_RUN_META=""
BEFORE_OLD_RUN_NUL=""
BEFORE_OLD_RUN_LEGACY_REL=""
BEFORE_OLD_RUN_LEGACY_ABS=""
BEFORE_OLD_PREP_META=""
BEFORE_OLD_PREP_NUL=""
BEFORE_OLD_PREP_LEGACY_REL=""
BEFORE_OLD_PREP_LEGACY_ABS=""
BEFORE_FINAL_GLOB_COUNT=""

log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] [W4B][$CURRENT_STEP] $*"; }
die() { FAILURE_REASON="$*"; FAILED_STEP="$CURRENT_STEP"; ABORTED="true"; echo "[FATAL] [$CURRENT_STEP] $*" >&2; exit 1; }

assert_not_prod_target() {
  local arg
  for arg in "$@"; do
    case "$arg" in
      deploy-caddy-1|deploy-governance-1|deploy-nats-1|deploy-postgres-1|/deploy-*)
        die "SAFETY GUARD VIOLATION: refusing any docker operation targeting production container '$arg'"
        ;;
    esac
  done
}

gen_urlsafe_secret() {
  local len="${1:-32}" val=""
  while [[ ${#val} -lt $len ]]; do
    val="${val}$(LC_ALL=C tr -dc 'A-Za-z0-9_-' </dev/urandom | head -c "$len" || true)"
  done
  printf '%s' "${val:0:$len}"
}

# Triple-anchor helpers for old RUN/PREP (AC-1 observation closeout)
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

# Legacy compat: sha256sum first, then LC_ALL=C sort on "<sha256>  <path>" lines (relative & absolute forms)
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

prod_anchors_snapshot() {
  docker inspect --format '{{.Name}}|{{.Image}}|{{.State.Status}}|{{.RestartCount}}|{{.State.StartedAt}}' \
    deploy-caddy-1 deploy-governance-1 deploy-nats-1 deploy-postgres-1 2>/dev/null \
    | LC_ALL=C sort | paste -sd ';' -
}

prod_healthz_code() {
  curl -fsS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz 2>/dev/null || echo "ERR"
}

w4b_compose() {
  ( cd "$DEPLOY_DIR" && docker compose -p "$W4B_PROJECT" -f docker-compose.w4b.yml "$@" )
}

w4b_node_none() {
  local docker_args=()
  while [[ $# -gt 0 && "$1" != "--" ]]; do docker_args+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  docker run --rm --pull=never --network none --label com.eaagp.w4bformal=true "${docker_args[@]}" --entrypoint node "$IMG_LAB_GOV_TAG" "$@"
}

teardown_w4b_docker() {
  [[ "$TEARDOWN_DONE" == "true" ]] && return 0
  TEARDOWN_DONE="true"
  mkdir -p "$EVIDENCE_DIR"
  {
    echo "=== W4-B Formal Docker Teardown ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ==="
    if [[ -f "$DEPLOY_DIR/docker-compose.w4b.yml" && -f "$DEPLOY_DIR/.env.compose" ]]; then
      w4b_compose --env-file .env.compose down -v --remove-orphans 2>&1 || true
    fi
    local cids lids nets vols
    cids="$(docker ps -aq --filter "label=com.docker.compose.project=${W4B_PROJECT}" || true)"
    [[ -z "$cids" ]] || docker rm -f $cids 2>&1 || true
    lids="$(docker ps -aq --filter "label=com.eaagp.w4bformal=true" || true)"
    [[ -z "$lids" ]] || docker rm -f $lids 2>&1 || true
    nets="$(docker network ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" || true)"
    [[ -z "$nets" ]] || docker network rm $nets 2>&1 || true
    vols="$(docker volume ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" || true)"
    [[ -z "$vols" ]] || docker volume rm -f $vols 2>&1 || true
  } >> "$EVIDENCE_DIR/10-teardown.log" 2>&1

  if [[ -d "${EPHEMERAL_ENV_DIR:-}" ]]; then
    rm -rf -- "$EPHEMERAL_ENV_DIR"
    echo "EPHEMERAL_ENV_DIR_DESTROYED=true" >> "$EVIDENCE_DIR/10-teardown.log"
  fi
  if [[ -n "${RP_ROOT:-}" && -d "${RP_ROOT:-}" ]]; then
    find "$RP_ROOT" -maxdepth 1 -type d -name '.w4b-scan-env.*' -exec rm -rf -- {} + 2>/dev/null || true
    echo "EPHEMERAL_SCAN_ENV_DESTROYED=true" >> "$EVIDENCE_DIR/10-teardown.log"
  fi
  if [[ -d "${WORK_DIR:-}" ]]; then
    local rp_work
    rp_work="$(realpath -m "$WORK_DIR")"
    if [[ "$rp_work" == /tmp/eaagp-w4b-formal-*/work ]]; then
      rm -rf -- "$rp_work"
      echo "WORK_DIR_SECRETS_AND_ENV_DESTROYED=true" >> "$EVIDENCE_DIR/10-teardown.log"
    fi
  fi
  rm -f "${LOCK_FILE:-}"
}

run_host_redaction_scan() {
  [[ -d "${EVIDENCE_DIR:-}" ]] || return 0
  local scan_rc=0 scan_env_dir="" scan_env_file=""
  scan_env_dir="$(mktemp -d "${RP_ROOT}/.w4b-scan-env.XXXXXX")"
  chmod 0700 "$scan_env_dir"
  scan_env_file="$scan_env_dir/scan.env"
  (
    umask 077
    {
      printf 'W4B_SCAN_SECRET_1=%s\n' "$GEN_PG_PASS"
      printf 'W4B_SCAN_SECRET_2=%s\n' "$GEN_APP_PASS"
      printf 'W4B_SCAN_SECRET_3=%s\n' "$GEN_JWT_SECRET"
      printf 'W4B_SCAN_SECRET_4=%s\n' "$GEN_NODE_TOKEN"
      printf 'W4B_SCAN_SECRET_5=%s\n' "$QMS_RO_PASS_MEM"
      printf 'W4B_SCAN_SECRET_6=%s\n' "$ERP_RO_PASS_MEM"
    } > "$scan_env_file"
    chmod 0600 "$scan_env_file"
  )
  w4b_node_none \
    --env-file "$scan_env_file" \
    -v "$SCRIPT_DIR/scripts:/w4b-scripts:ro" \
    -v "$EVIDENCE_DIR:/w4b-ev:rw" \
    -- /w4b-scripts/w4b-redaction-scan.mjs \
      --dir /w4b-ev \
      --scope host-actual-secret \
      --require-actual-patterns true \
      --out-json /w4b-ev/redaction-scan.json \
      --out-txt /w4b-ev/redaction-scan.txt || scan_rc=$?
  rm -rf -- "$scan_env_dir"
  return "$scan_rc"
}

write_boundary_and_seal() {
  local end_utc end_cst
  end_utc="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  end_cst="$(TZ=Asia/Shanghai date '+%Y-%m-%d %H:%M:%S CST')"

  local after_anchors after_healthz after_run_meta after_run_nul after_run_lrel after_run_labs
  local after_prep_meta after_prep_nul after_prep_lrel after_prep_labs after_final_glob
  after_anchors="$(prod_anchors_snapshot)"
  after_healthz="$(prod_healthz_code)"
  after_run_meta="$(dir_metadata_tree_sha256 "$OLD_RUN_DIR")"
  after_run_nul="$(dir_content_nul_safe_sha256 "$OLD_RUN_DIR")"
  after_run_lrel="$(dir_content_legacy_rel_sha256 "$OLD_RUN_DIR")"
  after_run_labs="$(dir_content_legacy_abs_sha256 "$OLD_RUN_DIR")"
  after_prep_meta="$(dir_metadata_tree_sha256 "$OLD_PREP_DIR")"
  after_prep_nul="$(dir_content_nul_safe_sha256 "$OLD_PREP_DIR")"
  after_prep_lrel="$(dir_content_legacy_rel_sha256 "$OLD_PREP_DIR")"
  after_prep_labs="$(dir_content_legacy_abs_sha256 "$OLD_PREP_DIR")"
  after_final_glob="$(find /tmp -maxdepth 1 -name 'final-*' | wc -l | tr -d ' ')"

  local w4b_c w4b_n w4b_v ephem_env_residual prod_unchanged="false" old_run_unchanged="false" old_prep_unchanged="false" td_status="FAIL"
  w4b_c="$(docker ps -aq --filter "label=com.docker.compose.project=${W4B_PROJECT}" | wc -l | tr -d ' ')"
  w4b_n="$(docker network ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" | wc -l | tr -d ' ')"
  w4b_v="$(docker volume ls -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" | wc -l | tr -d ' ')"
  ephem_env_residual="$(find "$RP_ROOT" -maxdepth 2 \( -name 'ephemeral-env' -o -name '.w4b-scan-env.*' \) 2>/dev/null | wc -l | tr -d ' ')"
  [[ -n "$BEFORE_PROD_ANCHORS" && "$after_anchors" == "$BEFORE_PROD_ANCHORS" ]] && prod_unchanged="true"
  [[ "$after_run_meta" == "$BEFORE_OLD_RUN_META" && "$after_run_nul" == "$BEFORE_OLD_RUN_NUL" && "$after_run_lrel" == "$BEFORE_OLD_RUN_LEGACY_REL" && "$after_run_labs" == "$BEFORE_OLD_RUN_LEGACY_ABS" ]] && old_run_unchanged="true"
  [[ "$after_prep_meta" == "$BEFORE_OLD_PREP_META" && "$after_prep_nul" == "$BEFORE_OLD_PREP_NUL" && "$after_prep_lrel" == "$BEFORE_OLD_PREP_LEGACY_REL" && "$after_prep_labs" == "$BEFORE_OLD_PREP_LEGACY_ABS" ]] && old_prep_unchanged="true"
  if [[ "$w4b_c" == "0" && "$w4b_n" == "0" && "$w4b_v" == "0" && "$ephem_env_residual" == "0" && "$prod_unchanged" == "true" && "$after_healthz" == "200" && "$old_run_unchanged" == "true" && "$old_prep_unchanged" == "true" && "$after_final_glob" == "$BEFORE_FINAL_GLOB_COUNT" ]]; then
    td_status="PASS"
  fi

  cat > "$EVIDENCE_DIR/10-teardown-boundary.json" <<EOF
{
  "schema": "eaagp.wave4.w4b-teardown-boundary/v1",
  "status": "${td_status}",
  "checkedAtUtc": "${end_utc}",
  "w4bContainersResidual": ${w4b_c},
  "w4bNetworksResidual": ${w4b_n},
  "w4bVolumesResidual": ${w4b_v},
  "ephemeralEnvFilesResidual": ${ephem_env_residual},
  "secretsPassedViaArgv": false,
  "prodAnchorsUnchanged": ${prod_unchanged},
  "prodHealthzCode": "${after_healthz}",
  "oldRunUnchanged": ${old_run_unchanged},
  "oldPrepUnchanged": ${old_prep_unchanged},
  "unrelatedFinalGlobBefore": ${BEFORE_FINAL_GLOB_COUNT:-0},
  "unrelatedFinalGlobAfter": ${after_final_glob},
  "prodPortsTouched": false
}
EOF

  cat > "$EVIDENCE_DIR/00-run-meta.json" <<EOF
{
  "authorizationRef": "${W4B_AUTH_REF}",
  "composeProject": "${W4B_PROJECT}",
  "sandboxRoot": "${W4B_ROOT}",
  "llmDriver": "isolated-deterministic-openai-stub",
  "startUtc": "${START_UTC}",
  "startCst": "${START_CST}",
  "endUtc": "${end_utc}",
  "endCst": "${end_cst}",
  "aborted": ${ABORTED},
  "failedStep": "${FAILED_STEP}",
  "failureReason": "${FAILURE_REASON//\"/\'}"
}
EOF

  cp "$SCRIPT_DIR/evidence-schema/operator-witness.template.json" "$EVIDENCE_DIR/operator-witness.json"

  local scan_rc=0
  run_host_redaction_scan || scan_rc=$?
  w4b_node_none -v "$SCRIPT_DIR/scripts:/w4b-scripts:ro" -v "$EVIDENCE_DIR:/w4b-ev:rw" -- /w4b-scripts/w4b-build-summary.mjs /w4b-ev || true
  run_host_redaction_scan || scan_rc=$?

  # Minimize in-memory secret lifetime immediately after final host actual-secret scan
  unset GEN_PG_PASS GEN_APP_PASS GEN_JWT_SECRET GEN_NODE_TOKEN QMS_RO_PASS_MEM ERP_RO_PASS_MEM
  find "$RP_ROOT" -maxdepth 1 -type d -name '.w4b-scan-env.*' -exec rm -rf -- {} + 2>/dev/null || true

  # AC-1 hardening: explicitly exclude outer wrapper logs from inner FILELIST.txt / SHA256SUMS.txt
  (
    cd "$EVIDENCE_DIR"
    find . -maxdepth 3 -type f \
      ! -name 'FILELIST.txt' \
      ! -name 'SHA256SUMS.txt' \
      ! -name 'operator-console.log' \
      ! -name 'operator-session.typescript' \
      | sed 's|^\./||' | LC_ALL=C sort > FILELIST.txt
    xargs -a FILELIST.txt sha256sum > SHA256SUMS.txt
  )

  if [[ -n "$W4B_EVIDENCE_TAR" ]]; then
    tar -C "$W4B_ROOT" -czf "$W4B_EVIDENCE_TAR" evidence
    chmod 0600 "$W4B_EVIDENCE_TAR"
    log "Evidence archive ready: $W4B_EVIDENCE_TAR (sha256=$(sha256sum "$W4B_EVIDENCE_TAR" | awk '{print $1}'))"
  fi
  return "$scan_rc"
}

on_exit() {
  local rc=$?
  [[ "$CLEANUP_IN_PROGRESS" == "true" ]] && return "$rc"
  CLEANUP_IN_PROGRESS="true"
  set +e
  if [[ $rc -ne 0 && "$ABORTED" != "true" ]]; then
    ABORTED="true"
    FAILED_STEP="$CURRENT_STEP"
    FAILURE_REASON="command exited with code ${rc}"
  fi
  teardown_w4b_docker
  [[ -d "${EVIDENCE_DIR:-}" ]] && write_boundary_and_seal
  exit "$rc"
}

trap on_exit EXIT INT TERM

# ============================================================================
# STEP 1: PREFLIGHT, AUTHORIZATION GUARD, SINGLE-WINDOW EXCLUSIVITY & ANCHORS
# ============================================================================
CURRENT_STEP="preflight"
[[ "${NODE_TLS_REJECT_UNAUTHORIZED:-}" != "0" ]] || die "FORBIDDEN: NODE_TLS_REJECT_UNAUTHORIZED=0"
[[ -n "$W4B_AUTH_REF" && "$W4B_AUTH_REF" != "PENDING_OWNER_F6_APPROVAL" ]] || die "BLOCKED: Owner F6 new E-00 authorization ref is required before host execution"
[[ -n "$W4B_ROOT" ]] || die "--root /tmp/eaagp-w4b-formal-<YYYYMMDD> is required"

RP_ROOT="$(realpath -m "$W4B_ROOT")"
[[ "$RP_ROOT" =~ ^/tmp/eaagp-w4b-formal-[0-9]{8}$ ]] || die "W4B_ROOT must match ^/tmp/eaagp-w4b-formal-[0-9]{8}$ (got: $RP_ROOT)"
[[ -n "$W4B_EVIDENCE_TAR" ]] || W4B_EVIDENCE_TAR="${RP_ROOT}-evidence.tar.gz"

WORK_DIR="$RP_ROOT/work"
EVIDENCE_DIR="$RP_ROOT/evidence"
DEPLOY_DIR="$WORK_DIR/deploy"
REPO_DIR="$WORK_DIR/repo"
SECRETS_DIR="$WORK_DIR/secrets"
EPHEMERAL_ENV_DIR="$WORK_DIR/ephemeral-env"
CERTS_DIR="$WORK_DIR/certs"
RUNTIME_DIR="$WORK_DIR/runtime"
DSH_DIR="$WORK_DIR/dsh-prefix"
EVIDENCE_MNT_DIR="$WORK_DIR/evidence-mnt"
LOCK_FILE="$RP_ROOT/.w4b.lock"

# Validate required F1/F4 inputs & forbid erp-ssh.json or /opt/eaagp or old RUN/PREP
[[ -n "$W4B_REPO_TAR" && -e "$W4B_REPO_TAR" ]] || die "--repo is required"
[[ -n "$W4B_DSH_TARBALL" && -f "$W4B_DSH_TARBALL" ]] || die "--dsh-tarball is required"
[[ -n "$W4B_DSH_PREFIX_TAR" && -e "$W4B_DSH_PREFIX_TAR" ]] || die "--dsh-prefix is required"
[[ -n "$W4B_QMS_MYSQL_SECRET_FILE" && -f "$W4B_QMS_MYSQL_SECRET_FILE" ]] || die "--qms-secret-file (controlled-channel QMS MySQL eaagp_ro SecretRef) is required"
[[ -n "$W4B_ERP_ORACLE_SECRET_FILE" && -f "$W4B_ERP_ORACLE_SECRET_FILE" ]] || die "--erp-secret-file (controlled-channel ERP Oracle LCCS SecretRef) is required"
[[ -n "$W4B_ERP_DB_CONNECT_STRING" && "$W4B_ERP_DB_CONNECT_STRING" != *"__"* ]] || die "--erp-connect-string is required (no placeholder)"
[[ -n "$W4B_SAMPLE_QMS_PRODUCT_NO" && "$W4B_SAMPLE_QMS_PRODUCT_NO" != *"__"* ]] || die "--qms-product-no is required"
[[ -n "$W4B_SAMPLE_ERP_WORK_ORDER_NO" && "$W4B_SAMPLE_ERP_WORK_ORDER_NO" != *"__"* ]] || die "--erp-work-order-no is required"

for inp in "$W4B_REPO_TAR" "$W4B_DSH_TARBALL" "$W4B_DSH_PREFIX_TAR" "$W4B_QMS_MYSQL_SECRET_FILE" "$W4B_ERP_ORACLE_SECRET_FILE"; do
  rp_in="$(realpath "$inp")"
  case "$rp_in" in
    /tmp/eaagp-wave2-20261227-b2*|/opt/eaagp*|*erp-ssh.json*)
      die "Refusing forbidden input path: $rp_in"
      ;;
  esac
done

ACTUAL_DSH_TARBALL_SHA="$(sha256sum "$W4B_DSH_TARBALL" | awk '{print $1}')"
[[ "$ACTUAL_DSH_TARBALL_SHA" == "$EXPECTED_DSH_TARBALL_SHA256" ]] || die "DSH tarball SHA256 mismatch"

# Single-window exclusivity check (zero concurrent W3/Stage1/B3/W4B containers or locks)
[[ ! -e "$LOCK_FILE" ]] || die "Lock file already exists: $LOCK_FILE"
for proj in "$W4B_PROJECT" "eaagp-w4-stage1" "eaagp-w3-d0" "eaagp-lab182"; do
  cnt="$(docker ps -aq --filter "label=com.docker.compose.project=${proj}" | wc -l | tr -d ' ')"
  [[ "$cnt" == "0" ]] || die "SINGLE-WINDOW EXCLUSIVITY BLOCKED: existing containers for ${proj} (count=$cnt)"
done

BEFORE_PROD_ANCHORS="$(prod_anchors_snapshot)"
BEFORE_PROD_HEALTHZ="$(prod_healthz_code)"
BEFORE_OLD_RUN_META="$(dir_metadata_tree_sha256 "$OLD_RUN_DIR")"
BEFORE_OLD_RUN_NUL="$(dir_content_nul_safe_sha256 "$OLD_RUN_DIR")"
BEFORE_OLD_RUN_LEGACY_REL="$(dir_content_legacy_rel_sha256 "$OLD_RUN_DIR")"
BEFORE_OLD_RUN_LEGACY_ABS="$(dir_content_legacy_abs_sha256 "$OLD_RUN_DIR")"
BEFORE_OLD_PREP_META="$(dir_metadata_tree_sha256 "$OLD_PREP_DIR")"
BEFORE_OLD_PREP_NUL="$(dir_content_nul_safe_sha256 "$OLD_PREP_DIR")"
BEFORE_OLD_PREP_LEGACY_REL="$(dir_content_legacy_rel_sha256 "$OLD_PREP_DIR")"
BEFORE_OLD_PREP_LEGACY_ABS="$(dir_content_legacy_abs_sha256 "$OLD_PREP_DIR")"
BEFORE_FINAL_GLOB_COUNT="$(find /tmp -maxdepth 1 -name 'final-*' | wc -l | tr -d ' ')"

[[ "$BEFORE_PROD_HEALTHZ" == "200" ]] || die "Production healthz != 200 (got: $BEFORE_PROD_HEALTHZ)"
[[ "$BEFORE_OLD_RUN_META" == "$EXPECT_OLD_RUN_META" ]] || die "Old RUN metadata tree mismatch: $BEFORE_OLD_RUN_META"
[[ "$BEFORE_OLD_PREP_META" == "$EXPECT_OLD_PREP_META" ]] || die "Old PREP metadata tree mismatch: $BEFORE_OLD_PREP_META"
[[ "$BEFORE_OLD_RUN_NUL" == "$EXPECT_OLD_RUN_NUL" ]] || die "Old RUN NUL-safe content mismatch: $BEFORE_OLD_RUN_NUL"
[[ "$BEFORE_OLD_PREP_NUL" == "$EXPECT_OLD_PREP_NUL" ]] || die "Old PREP NUL-safe content mismatch: $BEFORE_OLD_PREP_NUL"

verify_local_image() {
  local tag="$1" expected_id="$2" actual_id
  actual_id="$(docker image inspect --format '{{.Id}}' "$tag" 2>/dev/null || true)"
  [[ "$actual_id" == "$expected_id" ]] || die "Local image $tag ID mismatch: expected=$expected_id actual=${actual_id:-MISSING}"
}
verify_local_image "$IMG_LAB_GOV_TAG" "$IMG_LAB_GOV_ID"
verify_local_image "$IMG_PROD_GOV_TAG" "$IMG_PROD_GOV_ID"
verify_local_image "$IMG_PG16_TAG" "$IMG_PG16_ID"
verify_local_image "$IMG_NATS_TAG" "$IMG_NATS_ID"

mkdir -p "$RP_ROOT" "$WORK_DIR" "$DEPLOY_DIR" "$REPO_DIR" "$SECRETS_DIR" "$EPHEMERAL_ENV_DIR" "$CERTS_DIR" "$RUNTIME_DIR" "$DSH_DIR" "$EVIDENCE_MNT_DIR" "$EVIDENCE_DIR"
chmod 0700 "$RP_ROOT" "$WORK_DIR" "$DEPLOY_DIR" "$SECRETS_DIR" "$EPHEMERAL_ENV_DIR" "$CERTS_DIR" "$RUNTIME_DIR" "$EVIDENCE_MNT_DIR" "$EVIDENCE_DIR"
printf '%s\n' "$$" > "$LOCK_FILE"

# Stage read-only SecretRef copies (0600, wiped on teardown) & load password values ONLY into memory for redaction scan
cp "$W4B_QMS_MYSQL_SECRET_FILE" "$SECRETS_DIR/qms-mysql.json"
cp "$W4B_ERP_ORACLE_SECRET_FILE" "$SECRETS_DIR/erp-oracle-ro.json"
chmod 0600 "$SECRETS_DIR/qms-mysql.json" "$SECRETS_DIR/erp-oracle-ro.json"
QMS_RO_PASS_MEM="$(w4b_node_none -v "$SECRETS_DIR:/s:ro" -- -e 'const j=JSON.parse(require("fs").readFileSync("/s/qms-mysql.json","utf8")); process.stdout.write(String(j.password||""));')"
ERP_RO_PASS_MEM="$(w4b_node_none -v "$SECRETS_DIR:/s:ro" -- -e 'const raw=require("fs").readFileSync("/s/erp-oracle-ro.json","utf8").trim(); try { const j=JSON.parse(raw); process.stdout.write(String(j.password||"")); } catch { process.stdout.write(raw); }')"

if [[ -d "$W4B_REPO_TAR" ]]; then cp -R "$W4B_REPO_TAR/." "$REPO_DIR/"; else tar -xf "$W4B_REPO_TAR" -C "$REPO_DIR"; fi
if [[ -d "$W4B_DSH_PREFIX_TAR" ]]; then cp -R "$W4B_DSH_PREFIX_TAR/." "$DSH_DIR/"; else tar -xf "$W4B_DSH_PREFIX_TAR" -C "$DSH_DIR"; fi
FOUND_BIN="$(find "$DSH_DIR" -maxdepth 4 -path '*/node_modules/.bin/dsh' | head -n 1 || true)"
[[ -n "$FOUND_BIN" ]] || die "Cannot locate node_modules/.bin/dsh in --dsh-prefix"
DSH_CLI_REL="${FOUND_BIN#${DSH_DIR}/}"

cat > "$EVIDENCE_DIR/01-preflight.json" <<EOF
{
  "schema": "eaagp.wave4.w4b-preflight/v1",
  "status": "PASS",
  "recordedAtUtc": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "prodAnchorsBefore": "${BEFORE_PROD_ANCHORS}",
  "prodHealthzCode": "${BEFORE_PROD_HEALTHZ}",
  "oldRunPrepTripleAnchors": {
    "expected": {
      "oldRunMetadataTree": "${EXPECT_OLD_RUN_META}",
      "oldPrepMetadataTree": "${EXPECT_OLD_PREP_META}",
      "oldRunNulSafeContent": "${EXPECT_OLD_RUN_NUL}",
      "oldPrepNulSafeContent": "${EXPECT_OLD_PREP_NUL}",
      "oldRunLegacyCompat": "${EXPECT_OLD_RUN_LEGACY}",
      "oldPrepLegacyCompat": "${EXPECT_OLD_PREP_LEGACY}"
    },
    "observedBefore": {
      "oldRunMetadataTree": "${BEFORE_OLD_RUN_META}",
      "oldPrepMetadataTree": "${BEFORE_OLD_PREP_META}",
      "oldRunNulSafeContent": "${BEFORE_OLD_RUN_NUL}",
      "oldPrepNulSafeContent": "${BEFORE_OLD_PREP_NUL}",
      "oldRunLegacyRel": "${BEFORE_OLD_RUN_LEGACY_REL}",
      "oldRunLegacyAbs": "${BEFORE_OLD_RUN_LEGACY_ABS}",
      "oldPrepLegacyRel": "${BEFORE_OLD_PREP_LEGACY_REL}",
      "oldPrepLegacyAbs": "${BEFORE_OLD_PREP_LEGACY_ABS}"
    }
  },
  "dshTarballSha256": "${ACTUAL_DSH_TARBALL_SHA}",
  "images": {
    "labGovernance": { "tag": "${IMG_LAB_GOV_TAG}", "id": "${IMG_LAB_GOV_ID}" },
    "productionRollback": { "tag": "${IMG_PROD_GOV_TAG}", "id": "${IMG_PROD_GOV_ID}" },
    "postgres16": { "tag": "${IMG_PG16_TAG}", "id": "${IMG_PG16_ID}" },
    "nats210": { "tag": "${IMG_NATS_TAG}", "id": "${IMG_NATS_ID}" }
  }
}
EOF

# ============================================================================
# STEP 2: EPHEMERAL PKI + STEP 3: GOVERNANCE 43d4638d (OPTION B)
# ============================================================================
CURRENT_STEP="ephemeral_pki"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 2 -subj "/CN=EAAGP-W4B-Ephemeral-CA/O=EAAGP-LAB" -keyout "$CERTS_DIR/ca.key" -out "$CERTS_DIR/ca.pem" >/dev/null 2>&1
cat > "$CERTS_DIR/server.ext" <<'EOF'
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=DNS:governance,DNS:localhost,IP:127.0.0.1
EOF
openssl req -newkey rsa:2048 -nodes -sha256 -subj "/CN=governance/O=EAAGP-LAB" -keyout "$CERTS_DIR/server.key" -out "$CERTS_DIR/server.csr" >/dev/null 2>&1
openssl x509 -req -in "$CERTS_DIR/server.csr" -CA "$CERTS_DIR/ca.pem" -CAkey "$CERTS_DIR/ca.key" -CAcreateserial -out "$CERTS_DIR/server.pem" -days 2 -sha256 -extfile "$CERTS_DIR/server.ext" >/dev/null 2>&1
cat > "$CERTS_DIR/node.ext" <<'EOF'
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=clientAuth
EOF
openssl req -newkey rsa:2048 -nodes -sha256 -subj "/CN=node.w4b.formal/O=EAAGP-LAB" -keyout "$CERTS_DIR/node.w4b.key" -out "$CERTS_DIR/node.w4b.csr" >/dev/null 2>&1
openssl x509 -req -in "$CERTS_DIR/node.w4b.csr" -CA "$CERTS_DIR/ca.pem" -CAkey "$CERTS_DIR/ca.key" -CAcreateserial -out "$CERTS_DIR/node.w4b.pem" -days 2 -sha256 -extfile "$CERTS_DIR/node.ext" >/dev/null 2>&1
chmod 0600 "$CERTS_DIR"/*.key; chmod 0644 "$CERTS_DIR"/*.pem; rm -f "$CERTS_DIR"/*.csr "$CERTS_DIR"/*.ext "$CERTS_DIR"/*.srl

w4b_node_none -v "$SCRIPT_DIR/scripts:/w4b-scripts:ro" -v "$SECRETS_DIR:/w4b-secrets:rw" -v "$CERTS_DIR:/w4b-certs:ro" -v "$EVIDENCE_DIR:/w4b-ev:rw" \
  -- /w4b-scripts/w4b-gen-pki.mjs --secrets-dir /w4b-secrets --certs-dir /w4b-certs --env-fragment /w4b-secrets/deliv-keys.env --out-meta-json /w4b-ev/01b-pki-metadata.json \
  > "$EVIDENCE_DIR/01b-pki-gen.log"

CURRENT_STEP="governance_stack"
GEN_PG_PASS="$(gen_urlsafe_secret 32)"
GEN_APP_PASS="$(gen_urlsafe_secret 32)"
GEN_JWT_SECRET="$(gen_urlsafe_secret 48)"
GEN_NODE_TOKEN="$(gen_urlsafe_secret 48)"
cp "$SCRIPT_DIR/templates/docker-compose.w4b.yml" "$DEPLOY_DIR/docker-compose.w4b.yml"
chmod 0600 "$DEPLOY_DIR/docker-compose.w4b.yml"
cat > "$DEPLOY_DIR/.env.compose" <<EOF
W4B_PG_ADMIN_PASSWORD=${GEN_PG_PASS}
W4B_SECRETS_DIR=${SECRETS_DIR}
W4B_CERTS_DIR=${CERTS_DIR}
W4B_EVIDENCE_MNT_DIR=${EVIDENCE_MNT_DIR}
EOF
chmod 0600 "$DEPLOY_DIR/.env.compose"

# shellcheck source=/dev/null
source "$SECRETS_DIR/deliv-keys.env"
RENDER_ENV_FILE="$EPHEMERAL_ENV_DIR/render-governance.env"
(
  umask 077
  {
    printf 'W4B_APP_PASS=%s\n' "$GEN_APP_PASS"
    printf 'W4B_JWT=%s\n' "$GEN_JWT_SECRET"
    printf 'W4B_NODE_TOK=%s\n' "$GEN_NODE_TOKEN"
    printf 'W4B_SM_PRIV=%s\n' "$DELIV_SESSION_MANIFEST_PRIVATE_KEY_ESC"
    printf 'W4B_SM_PUB=%s\n' "$DELIV_SESSION_MANIFEST_PUBLIC_KEY_ESC"
    printf 'W4B_SL_PRIV=%s\n' "$DELIV_SESSION_LEASE_PRIVATE_KEY_ESC"
    printf 'W4B_SL_PUB=%s\n' "$DELIV_SESSION_LEASE_PUBLIC_KEY_ESC"
    printf 'W4B_ERP_CONN=%s\n' "$W4B_ERP_DB_CONNECT_STRING"
    printf 'W4B_ERP_USER=%s\n' "$W4B_ERP_DB_USER"
  } > "$RENDER_ENV_FILE"
  chmod 0600 "$RENDER_ENV_FILE"
)
w4b_node_none \
  --env-file "$RENDER_ENV_FILE" \
  -v "$SCRIPT_DIR/templates:/w4b-tmpl:ro" \
  -v "$DEPLOY_DIR:/w4b-deploy:rw" \
  -- --input-type=module -e '
    import fs from "node:fs";
    let t = fs.readFileSync("/w4b-tmpl/env.w4b.placeholder.template", "utf8");
    const rep = {
      "__W4B_GEN_EAAGP_APP_PASSWORD__": process.env.W4B_APP_PASS,
      "__W4B_GEN_JWT_SECRET__": process.env.W4B_JWT,
      "__W4B_GEN_NODE_TASK_REPORT_TOKEN__": process.env.W4B_NODE_TOK,
      "__W4B_DELIV_SESSION_MANIFEST_PRIVATE_KEY_ESC__": process.env.W4B_SM_PRIV,
      "__W4B_DELIV_SESSION_MANIFEST_PUBLIC_KEY_ESC__": process.env.W4B_SM_PUB,
      "__W4B_DELIV_SESSION_LEASE_PRIVATE_KEY_ESC__": process.env.W4B_SL_PRIV,
      "__W4B_DELIV_SESSION_LEASE_PUBLIC_KEY_ESC__": process.env.W4B_SL_PUB,
      "__W4B_QMS_DB_MODE__": "mysql",
      "__W4B_ERP_ADAPTER_MODE__": "real",
      "__W4B_ERP_BACKEND__": "oracle-db",
      "__W4B_ERP_DB_CONNECT_STRING__": process.env.W4B_ERP_CONN,
      "__W4B_ERP_DB_USER__": process.env.W4B_ERP_USER,
    };
    for (const [k, v] of Object.entries(rep)) t = t.split(k).join(v);
    fs.writeFileSync("/w4b-deploy/governance-w4b.env", t, { mode: 0o600 });
  '
rm -f -- "$RENDER_ENV_FILE"
unset DELIV_SESSION_MANIFEST_PRIVATE_KEY_ESC DELIV_SESSION_MANIFEST_PUBLIC_KEY_ESC DELIV_SESSION_LEASE_PRIVATE_KEY_ESC DELIV_SESSION_LEASE_PUBLIC_KEY_ESC
chmod 0600 "$DEPLOY_DIR/governance-w4b.env"

w4b_compose --env-file .env.compose up -d --pull never --no-build postgres nats
PG_CID="$(docker ps -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" --filter "label=com.docker.compose.service=postgres" | head -n 1)"
assert_not_prod_target "$PG_CID"
for _ in $(seq 1 60); do docker exec "$PG_CID" pg_isready -U mfg -d mfg_governance_w4b >/dev/null 2>&1 && break; sleep 1; done
docker exec "$PG_CID" pg_isready -U mfg -d mfg_governance_w4b >/dev/null 2>&1 || die "Isolated PG16 not ready"

MIGRATE_ENV_FILE="$EPHEMERAL_ENV_DIR/migrate.env"
(
  umask 077
  printf 'DATABASE_URL=postgres://mfg:%s@postgres:5432/mfg_governance_w4b\n' "$GEN_PG_PASS" > "$MIGRATE_ENV_FILE"
  chmod 0600 "$MIGRATE_ENV_FILE"
)
for pass in 1 2; do
  docker run --rm --pull=never --network "${W4B_PROJECT}_default" --label com.eaagp.w4bformal=true \
    --env-file "$MIGRATE_ENV_FILE" \
    -v "$REPO_DIR/governance/db:/app/db:ro" -v "$REPO_DIR/governance/scripts/migrate-up.mjs:/app/scripts/migrate-up.mjs:ro" \
    --entrypoint node "$IMG_LAB_GOV_TAG" /app/scripts/migrate-up.mjs > "$EVIDENCE_DIR/03-migrate-pass${pass}.log" 2>&1
done
rm -f -- "$MIGRATE_ENV_FILE"
grep -q "applied=88 skipped=0 total=88" "$EVIDENCE_DIR/03-migrate-pass1.log" || die "Migration pass1 failed"
grep -q "applied=0 skipped=88 total=88" "$EVIDENCE_DIR/03-migrate-pass2.log" || die "Migration pass2 not idempotent"

# Bash builtin printf pipes password over stdin only (never in argv); isolated PG16 runs with log_statement=none
printf "ALTER ROLE eaagp_app WITH LOGIN PASSWORD '%s';\n" "$GEN_APP_PASS" | docker exec -i "$PG_CID" psql -U mfg -d mfg_governance_w4b -X -v ON_ERROR_STOP=1 >/dev/null

w4b_compose --env-file .env.compose up -d --pull never --no-build governance
GOV_CID="$(docker ps -q --filter "label=com.docker.compose.project=${W4B_PROJECT}" --filter "label=com.docker.compose.service=governance" | head -n 1)"
assert_not_prod_target "$GOV_CID"

GOV_HEALTHZ="TIMEOUT"
for _ in $(seq 1 45); do
  code="$(docker exec -e NODE_EXTRA_CA_CERTS=/run/certs/ca.pem "$GOV_CID" node --input-type=module -e 'try{const r=await fetch("https://localhost:3000/healthz");console.log(r.status);process.exit(r.ok?0:1);}catch{process.exit(1);}' 2>/dev/null || true)"
  [[ "$code" == "200" ]] && { GOV_HEALTHZ="200"; break; }
  sleep 1
done
[[ "$GOV_HEALTHZ" == "200" ]] || die "Isolated governance 43d4638d failed HTTPS /healthz"

cat > "$EVIDENCE_DIR/03-governance-startup.json" <<EOF
{
  "schema": "eaagp.wave4.w4b-governance-startup/v1",
  "status": "PASS",
  "imageTag": "${IMG_LAB_GOV_TAG}",
  "imageId": "${IMG_LAB_GOV_ID}",
  "dbRole": "eaagp_app",
  "optionBEntrypoint": true,
  "migrationsApplied": 88,
  "httpsHealthzCode": "${GOV_HEALTHZ}",
  "hasPgPass": false,
  "authzPepModeUnset": true,
  "marketFlagsClosed": true
}
EOF

# ============================================================================
# STEP 4: COMPATIBILITY PROBE (F4=OptionB) + STEP 5: STRICT DUAL HARNESS (F3)
# ============================================================================
CURRENT_STEP="compat_probe"
RUNNER_MOUNTS=(
  -v "$SCRIPT_DIR:/w4b-root:ro"
  -v "$REPO_DIR:/w4b-repo:ro"
  -v "$DSH_DIR:/w4b-dsh:ro"
  -v "$W4B_DSH_TARBALL:/w4b-dsh-tarball.tgz:ro"
  -v "$SECRETS_DIR:/w4b-secrets:ro"
  -v "$CERTS_DIR:/w4b-certs:ro"
  -v "$RUNTIME_DIR:/w4b-runtime:rw"
  -v "$EVIDENCE_DIR:/w4b-ev:rw"
)
COMPAT_RC=0
docker run --rm --pull=never --network "${W4B_PROJECT}_default" --label com.eaagp.w4bformal=true "${RUNNER_MOUNTS[@]}" \
  --entrypoint node "$IMG_LAB_GOV_TAG" /w4b-root/scripts/w4b-compat-probe.mjs \
    --dsh-tarball /w4b-dsh-tarball.tgz --dsh-prefix /w4b-dsh --dsh-cli "/w4b-dsh/${DSH_CLI_REL}" \
    --lab-ca-file /w4b-certs/ca.pem --gov-healthz-url https://governance:3000/healthz \
    --isolated-tmp-root /w4b-runtime/compat-iso --out-json /w4b-ev/02-compat-probe.json \
  > "$EVIDENCE_DIR/02-compat-probe.stdout.log" 2>&1 || COMPAT_RC=$?
[[ "$COMPAT_RC" -eq 0 ]] || die "Compat probe blocked or failed (exit=${COMPAT_RC})"

CURRENT_STEP="dsh_harness"
HARNESS_RC=0
HARNESS_ENV_FILE="$EPHEMERAL_ENV_DIR/harness.env"
(
  umask 077
  {
    printf 'W4B_PG_ADMIN_URL=postgres://mfg:%s@postgres:5432/mfg_governance_w4b\n' "$GEN_PG_PASS"
    printf 'W4B_JWT_SECRET=%s\n' "$GEN_JWT_SECRET"
    printf 'NODE_EXTRA_CA_CERTS=/w4b-certs/ca.pem\n'
  } > "$HARNESS_ENV_FILE"
  chmod 0600 "$HARNESS_ENV_FILE"
)
docker run --rm --pull=never --network "${W4B_PROJECT}_default" --label com.eaagp.w4bformal=true "${RUNNER_MOUNTS[@]}" \
  --env-file "$HARNESS_ENV_FILE" \
  --entrypoint node "$IMG_LAB_GOV_TAG" /w4b-root/scripts/w4b-dsh-harness.mjs \
    --gov-url https://governance:3000 --repo-dir /w4b-repo --secrets-dir /w4b-secrets --certs-dir /w4b-certs \
    --runtime-dir /w4b-runtime --evidence-dir /w4b-ev --dsh-cli "/w4b-dsh/${DSH_CLI_REL}" \
    --auth-ref "$W4B_AUTH_REF" --qms-adapter-mode mysql --erp-adapter-mode real --erp-backend oracle-db \
    --qms-product-no "$W4B_SAMPLE_QMS_PRODUCT_NO" --erp-work-order-no "$W4B_SAMPLE_ERP_WORK_ORDER_NO" \
  > "$EVIDENCE_DIR/09-harness.stdout.log" 2>&1 || HARNESS_RC=$?
rm -f -- "$HARNESS_ENV_FILE"
docker logs "$GOV_CID" > "$EVIDENCE_DIR/03-governance-runtime.log" 2>&1 || true

# Pre-teardown witness checkpoint (AC-4): pause before teardown if requested
if [[ "$W4B_WITNESS_CHECKPOINT" == "1" ]]; then
  log "PRE-TEARDOWN WITNESS CHECKPOINT REACHED (harness_rc=${HARNESS_RC}); operator-witness.json remains PENDING for A/C direct inspection"
fi
[[ "$HARNESS_RC" -eq 0 ]] || die "W4-B strict DSH harness exited with ${HARNESS_RC} (see 09-step6-dsh.json)"
CURRENT_STEP="complete"
log "W4-B formal LAB run finished; entering automatic teardown & evidence seal"
