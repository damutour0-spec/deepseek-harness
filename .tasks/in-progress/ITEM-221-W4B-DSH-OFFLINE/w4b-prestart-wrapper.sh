#!/usr/bin/env bash
# ============================================================================
# Wave 4 W4-B Pinned-Env Prestart Wrapper (AC-1 Operational Hardening)
# ============================================================================
# Solves two AC-1 operational observations:
#   1. Loads all non-secret window parameters from a reviewed, SHA256-pinned
#      prestart env file (--prestart-env) so operators never mistype CLI flags.
#   2. Captures operator-console.log OUTSIDE the inner evidence/SHA256SUMS.txt
#      and generates an outer wrapper-manifest.sha256 ONLY AFTER w4b-run.sh
#      finishes, eliminating the W3-A inner-SHA log-drift issue.
# ============================================================================

set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PRESTART_ENV=""
OUTER_LOG_DIR=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --prestart-env) PRESTART_ENV="$2"; shift 2 ;;
    --outer-log-dir) OUTER_LOG_DIR="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: sudo bash w4b-prestart-wrapper.sh --prestart-env <pinned-prestart.env> --outer-log-dir <dir>"
      exit 0
      ;;
    *) echo "[FATAL] Unknown argument: $1" >&2; exit 2 ;;
  esac
done

[[ -n "$PRESTART_ENV" && -f "$PRESTART_ENV" ]] || { echo "[FATAL] --prestart-env <file> is required" >&2; exit 2; }
[[ -n "$OUTER_LOG_DIR" ]] || { echo "[FATAL] --outer-log-dir <dir> is required" >&2; exit 2; }

PRESTART_ENV_SHA="$(sha256sum "$PRESTART_ENV" | awk '{print $1}')"
# shellcheck source=/dev/null
source "$PRESTART_ENV"

# Refuse execution if authorization or placeholders are still unset
[[ "${W4B_E00_REF:-}" != "" && "${W4B_E00_REF}" != "PENDING_OWNER_F6_APPROVAL" ]] || { echo "[FATAL] W4B_E00_REF not authorized" >&2; exit 2; }
[[ "${W4B_AUTH_REF:-}" != "" && "${W4B_AUTH_REF}" != "PENDING_OWNER_F6_APPROVAL" ]] || { echo "[FATAL] W4B_AUTH_REF not authorized" >&2; exit 2; }
[[ "${W4B_WINDOW_DATE:-}" =~ ^[0-9]{8}$ ]] || { echo "[FATAL] W4B_WINDOW_DATE must be YYYYMMDD" >&2; exit 2; }

mkdir -p "$OUTER_LOG_DIR"
chmod 0700 "$OUTER_LOG_DIR"
CONSOLE_LOG="$OUTER_LOG_DIR/operator-console.log"

RUN_RC=0
# Pass ERP connect string via command-scoped environment rather than CLI argv (never visible in ps/cmdline)
W4B_ERP_DB_CONNECT_STRING="$W4B_ERP_DB_CONNECT_STRING" \
  bash "$SCRIPT_DIR/w4b-run.sh" \
  --root "$W4B_ROOT" \
  --evidence-tar "$W4B_EVIDENCE_TAR" \
  --auth-ref "$W4B_AUTH_REF" \
  --repo "$W4B_REPO_TAR" \
  --dsh-tarball "$W4B_DSH_TARBALL" \
  --dsh-prefix "$W4B_DSH_PREFIX_TAR" \
  --qms-secret-file "$W4B_QMS_MYSQL_SECRET_FILE" \
  --erp-secret-file "$W4B_ERP_ORACLE_SECRET_FILE" \
  --erp-user "$W4B_ERP_DB_USER" \
  --qms-product-no "$W4B_SAMPLE_QMS_PRODUCT_NO" \
  --erp-work-order-no "$W4B_SAMPLE_ERP_WORK_ORDER_NO" \
  --witness-checkpoint "${W4B_WITNESS_CHECKPOINT:-1}" \
  > >(tee "$CONSOLE_LOG") 2>&1 || RUN_RC=$?

# Generate outer wrapper manifest AFTER wrapper console log is finalized (zero inner SHA drift)
{
  echo "W4B_PRESTART_ENV_SHA256=${PRESTART_ENV_SHA}"
  echo "W4B_RUN_EXIT_CODE=${RUN_RC}"
  sha256sum "$CONSOLE_LOG"
  [[ -f "$W4B_EVIDENCE_TAR" ]] && sha256sum "$W4B_EVIDENCE_TAR"
} > "$OUTER_LOG_DIR/wrapper-final.sha256"

exit "$RUN_RC"
