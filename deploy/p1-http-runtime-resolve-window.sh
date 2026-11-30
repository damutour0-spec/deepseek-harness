#!/usr/bin/env bash
# P1 HTTP Runtime Resolve shadow acceptance window (governance host 10.0.6.185).
#
# Opens exactly one feature flag, MARKET_LISTING_ENABLED=true, because the acceptance
# fixture needs a tenant-a Listing -> Grant -> Session. RUNTIME_IDENTITY_MODE is NOT
# touched and must stay shadow. RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE is NOT touched.
#
# .env.prod is backed up to the writable evidence directory, restored byte-identically
# afterwards, and the governance container is recreated twice (open + close).
#
# Usage: bash p1-http-runtime-resolve-window.sh
set -uo pipefail

DEPLOY_DIR=/opt/eaagp/deploy
EVID_DIR=/opt/eaagp/evidence/p1-http-runtime-resolve
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP="$EVID_DIR/env.prod.baseline-$STAMP"
LOG="$EVID_DIR/window-$STAMP.log"
BASELINE_SHA_FILE="$EVID_DIR/baseline-$STAMP.sha"
WINDOW_OPEN=0
CLOSE_OK=1
BASELINE_SHA=""
BASELINE_LINES=""
PREPARE_RC=1
DIRECT_RC=1
MATRIX_RC=1
EVIDENCE_RC=1
CLEAN_RC=1

mkdir -p "$EVID_DIR"
log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" | tee -a "$LOG"; }
compose() { ( cd "$DEPLOY_DIR" && docker compose --env-file .env.prod -f docker-compose.prod.yml "$@" ); }
health() { curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz 2>/dev/null || true; }
env_sha() { sha256sum "$DEPLOY_DIR/.env.prod" | awk '{print $1}'; }
env_lines() { wc -l < "$DEPLOY_DIR/.env.prod" | tr -d ' '; }
market_count() { grep -c '^MARKET_' "$DEPLOY_DIR/.env.prod" 2>/dev/null || true; }
container_flag() { docker exec deploy-governance-1 printenv "$1" 2>/dev/null || true; }
wait_health() {
  local i
  for i in $(seq 1 60); do
    if [ "$(health)" = "200" ]; then return 0; fi
    sleep 2
  done
  return 1
}
verify_closed() {
  local sha lines mc ok=1
  sha=$(env_sha); lines=$(env_lines); mc=$(market_count)
  log "close.verify env_sha=$sha env_lines=$lines market_count=$mc health=$(health)"
  log "close.verify container MARKET_LISTING_ENABLED='$(container_flag MARKET_LISTING_ENABLED)' RUNTIME_IDENTITY_MODE='$(container_flag RUNTIME_IDENTITY_MODE)' RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE='$(container_flag RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE)' AUTH_DISABLED='$(container_flag AUTH_DISABLED)'"
  [ "$sha" = "$BASELINE_SHA" ] || ok=0
  [ "$lines" = "$BASELINE_LINES" ] || ok=0
  [ "$mc" = "0" ] || ok=0
  [ "$(health)" = "200" ] || ok=0
  if [ -f "$BACKUP" ] && cmp -s "$DEPLOY_DIR/.env.prod" "$BACKUP" && [ "$ok" = "1" ]; then
    log "close.BYTE_IDENTICAL=true"
    return 0
  fi
  log "close.BYTE_IDENTICAL=false"
  CLOSE_OK=0
  return 1
}
close_window() {
  local rc=$?
  if [ "$WINDOW_OPEN" = "1" ]; then
    log "close.start backup=$BACKUP"
    if [ -f "$BACKUP" ]; then
      cp -p "$BACKUP" "$DEPLOY_DIR/.env.prod"
    else
      log "close.WARN backup missing; removing the exact appended flag line"
      sed -i '/^MARKET_LISTING_ENABLED=true$/d' "$DEPLOY_DIR/.env.prod"
    fi
    compose up -d --no-deps governance >>"$LOG" 2>&1
    if ! wait_health; then log "close.FAIL health not 200"; CLOSE_OK=0; fi
    verify_closed || log "close.FAIL byte identity check"
    WINDOW_OPEN=0
  fi
  if [ "$CLOSE_OK" != "1" ] && [ "$rc" = "0" ]; then rc=9; fi
  log "window.summary prepare=$PREPARE_RC direct_probe=$DIRECT_RC matrix=$MATRIX_RC evidence=$EVIDENCE_RC cleanup=$CLEAN_RC close_ok=$CLOSE_OK"
  exit $rc
}
trap close_window EXIT INT TERM

log "window.start stamp=$STAMP baseline_sha=$(env_sha) baseline_lines=$(env_lines) baseline_market=$(market_count)"
log "baseline.container MARKET_LISTING_ENABLED='$(container_flag MARKET_LISTING_ENABLED)' RUNTIME_IDENTITY_MODE='$(container_flag RUNTIME_IDENTITY_MODE)' RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE='$(container_flag RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE)' AUTH_DISABLED='$(container_flag AUTH_DISABLED)' baseline_health=$(health)"
BASELINE_SHA=$(env_sha); BASELINE_LINES=$(env_lines)
printf '%s\n' "$BASELINE_SHA" > "$BASELINE_SHA_FILE"

if [ "$BASELINE_SHA" != "044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2" ]; then
  log "preflight.FAIL unexpected .env.prod baseline sha=$BASELINE_SHA (expected 044eb636...); refusing to open a window"
  exit 2
fi
if [ "$(market_count)" != "0" ]; then
  log "preflight.FAIL MARKET_* flag already present; another window may be open. Refusing."
  exit 3
fi

if ! cp -p "$DEPLOY_DIR/.env.prod" "$BACKUP" || ! cmp -s "$DEPLOY_DIR/.env.prod" "$BACKUP"; then
  log "preflight.FAIL backup to $BACKUP failed; refusing to open a window"
  exit 4
fi
log "backup=$BACKUP"

printf 'MARKET_LISTING_ENABLED=true\n' >> "$DEPLOY_DIR/.env.prod"
WINDOW_OPEN=1
log "open.append MARKET_LISTING_ENABLED=true new_sha=$(env_sha) new_lines=$(env_lines)"
compose up -d --no-deps governance >>"$LOG" 2>&1
if ! wait_health; then log "open.FAIL health not 200"; exit 5; fi
log "open.health=200 container MARKET_LISTING_ENABLED='$(container_flag MARKET_LISTING_ENABLED)' RUNTIME_IDENTITY_MODE='$(container_flag RUNTIME_IDENTITY_MODE)' RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE='$(container_flag RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE)' AUTH_DISABLED='$(container_flag AUTH_DISABLED)'"
if [ "$(container_flag MARKET_LISTING_ENABLED)" != "true" ]; then log "open.FAIL container did not receive MARKET_LISTING_ENABLED=true"; exit 6; fi
if [ -n "$(container_flag RUNTIME_IDENTITY_MODE)" ] || [ -n "$(container_flag RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE)" ]; then
  log "open.FAIL RUNTIME_IDENTITY_MODE / ALLOW_ADMIN_ISSUE unexpectedly set"; exit 7
fi

docker cp "$EVID_DIR/p1-http-runtime-resolve-acceptance.mjs" deploy-governance-1:/tmp/p1-http-runtime-resolve-acceptance.mjs >>"$LOG" 2>&1

# 1) fixture: Listing -> Grant -> Session READY
docker exec -e MODE=prepare deploy-governance-1 node /tmp/p1-http-runtime-resolve-acceptance.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/prepare-$STAMP.log"
PREPARE_RC=${PIPESTATUS[0]}
log "prepare.exit=$PREPARE_RC"
if [ "$PREPARE_RC" = "0" ]; then
  docker exec deploy-governance-1 cat /tmp/p1-http-runtime-resolve-state.json > "$EVID_DIR/state-$STAMP.json"
  log "state.file=$EVID_DIR/state-$STAMP.json session=$(jq -r '.sessionId' "$EVID_DIR/state-$STAMP.json")"
fi

# 2) direct in-container probe (no mTLS): documents the global-gate wiring gap.
if [ "$PREPARE_RC" = "0" ]; then
  docker exec -e MODE=direct-probe deploy-governance-1 node /tmp/p1-http-runtime-resolve-acceptance.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/direct-probe-$STAMP.log"
  DIRECT_RC=${PIPESTATUS[0]}
  log "direct_probe.exit=$DIRECT_RC"
fi

# 3) host-side HTTP matrix through Caddy with node mTLS + resolve-audience RIT.
if [ "$PREPARE_RC" = "0" ]; then
  STATE_FILE="$EVID_DIR/state-$STAMP.json" EVID_DIR="$EVID_DIR" STAMP="$STAMP" \
    bash "$EVID_DIR/p1-http-runtime-resolve-matrix.sh" 2>&1 | tee -a "$LOG"
  MATRIX_RC=${PIPESTATUS[0]}
  log "matrix.exit=$MATRIX_RC"
fi

# 4) DB evidence for the positive decision/audit and the legacy-JWT DENY audit.
if [ "$MATRIX_RC" = "0" ] && [ -f "$EVID_DIR/matrix-facts-$STAMP.json" ]; then
  DECISION_ID=$(jq -r '.decisionId' "$EVID_DIR/matrix-facts-$STAMP.json")
  AUDIT_ID=$(jq -r '.auditId' "$EVID_DIR/matrix-facts-$STAMP.json")
  docker exec -e MODE=evidence -e DECISION_ID="$DECISION_ID" -e AUDIT_ID="$AUDIT_ID" deploy-governance-1 \
    node /tmp/p1-http-runtime-resolve-acceptance.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/evidence-$STAMP.log"
  EVIDENCE_RC=${PIPESTATUS[0]}
  log "evidence.exit=$EVIDENCE_RC decision=$DECISION_ID audit=$AUDIT_ID"
fi

# 5) cleanup (must run before the flag is removed: unlist is a listing write).
if [ "$PREPARE_RC" = "0" ]; then
  docker exec -e MODE=cleanup deploy-governance-1 node /tmp/p1-http-runtime-resolve-acceptance.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/cleanup-$STAMP.log"
  CLEAN_RC=${PIPESTATUS[0]}
  log "cleanup.exit=$CLEAN_RC"
fi

if [ "$PREPARE_RC" != "0" ] || [ "$MATRIX_RC" != "0" ] || [ "$EVIDENCE_RC" != "0" ] || [ "$CLEAN_RC" != "0" ]; then
  log "window.FAIL"
  exit 8
fi
log "window.done OK"
exit 0
