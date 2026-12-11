#!/usr/bin/env bash
# P1-BA-KD v2 activation — controlled market window (governance host 10.0.6.185).
#
# Opens MARKET_LISTING_ENABLED=true and MARKET_GRANT_ENABLED=true for ONE tenant-a fixture probe,
# then restores .env.prod byte-identically and recreates governance. RUNTIME_IDENTITY_MODE,
# RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE and AUTH_DISABLED are NOT touched.
#
# The probe records the exact four-eye block codes; no gate is bypassed and no approver is fabricated.
# Evidence: /opt/eaagp/evidence/p1-ba-kd-v2/
set -uo pipefail

DEPLOY_DIR=/opt/eaagp/deploy
EVID_DIR=/opt/eaagp/evidence/p1-ba-kd-v2
BK_DIR=/opt/eaagp/backups
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
BACKUP="$EVID_DIR/env.prod.baseline-$STAMP"
LOG="$EVID_DIR/window-$STAMP.log"
BASELINE_SHA=""
BASELINE_LINES=""
WINDOW_OPEN=0
CLOSE_OK=1
PROBE_RC=99

mkdir -p "$EVID_DIR" "$BK_DIR" 2>/dev/null || true
log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" | tee -a "$LOG"; }
compose() { ( cd "$DEPLOY_DIR" && docker compose --env-file .env.prod -f docker-compose.prod.yml "$@" ); }
health() { curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/healthz 2>/dev/null || true; }
env_sha() { sha256sum "$DEPLOY_DIR/.env.prod" | awk '{print $1}'; }
env_lines() { wc -l < "$DEPLOY_DIR/.env.prod" | tr -d ' '; }
market_count() { grep -c '^MARKET_' "$DEPLOY_DIR/.env.prod" 2>/dev/null || true; }
container_flag() { docker exec deploy-governance-1 printenv "$1" 2>/dev/null || true; }
wait_health() { local i; for i in $(seq 1 60); do if [ "$(health)" = "200" ]; then return 0; fi; sleep 2; done; return 1; }

verify_closed() {
  local sha lines mc ok=1
  sha=$(env_sha); lines=$(env_lines); mc=$(market_count)
  log "close.verify env_sha=$sha env_lines=$lines market_count=$mc health=$(health)"
  log "close.verify container LISTING='$(container_flag MARKET_LISTING_ENABLED)' GRANT='$(container_flag MARKET_GRANT_ENABLED)' RUNTIME_IDENTITY_MODE='$(container_flag RUNTIME_IDENTITY_MODE)' AUTH_DISABLED='$(container_flag AUTH_DISABLED)'"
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
    if [ -f "$BACKUP" ]; then cp "$BACKUP" "$DEPLOY_DIR/.env.prod"; else log "close.FAIL backup missing"; CLOSE_OK=0; fi
    compose up -d --no-deps governance >>"$LOG" 2>&1
    if ! wait_health; then log "close.FAIL health not 200"; CLOSE_OK=0; fi
    verify_closed || log "close.FAIL byte identity check"
    docker cp /tmp/p1-c1-window-probe.mjs deploy-governance-1:/tmp/p1-c1-window-probe.mjs >>"$LOG" 2>&1 || true
    docker exec deploy-governance-1 node /tmp/p1-c1-window-probe.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/window-closed-probe-$STAMP.log"
    local probe_rc=${PIPESTATUS[0]}
    log "close.write_probe.exit=$probe_rc"
    if [ "$probe_rc" != "0" ]; then CLOSE_OK=0; fi
    WINDOW_OPEN=0
  fi
  if [ "$CLOSE_OK" != "1" ] && [ "$rc" = "0" ]; then rc=9; fi
  log "window.summary probe=$PROBE_RC close_ok=$CLOSE_OK"
  exit $rc
}
trap close_window EXIT INT TERM

log "window.start stamp=$STAMP baseline_sha=$(env_sha) baseline_lines=$(env_lines) baseline_market=$(market_count)"
BASELINE_SHA=$(env_sha); BASELINE_LINES=$(env_lines)
if [ "$BASELINE_SHA" != "044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2" ]; then
  log "preflight.FAIL unexpected .env.prod baseline sha=$BASELINE_SHA (expected 044eb636...); refusing to open a window"
  exit 2
fi
if [ "$(market_count)" != "0" ]; then log "preflight.FAIL MARKET_* already present; another window may be open. Refusing."; exit 3; fi
if ! cp -p "$DEPLOY_DIR/.env.prod" "$BACKUP" || ! cmp -s "$DEPLOY_DIR/.env.prod" "$BACKUP"; then
  log "preflight.FAIL backup to $BACKUP failed; refusing to open a window"; exit 4
fi
log "backup=$BACKUP (evidence dir; /opt/eaagp/backups is root-owned)"

printf 'MARKET_LISTING_ENABLED=true\nMARKET_GRANT_ENABLED=true\n' >> "$DEPLOY_DIR/.env.prod"
WINDOW_OPEN=1
log "open.append MARKET_LISTING_ENABLED=true MARKET_GRANT_ENABLED=true new_sha=$(env_sha) new_lines=$(env_lines)"
compose up -d --no-deps governance >>"$LOG" 2>&1
if ! wait_health; then log "open.FAIL health not 200"; exit 5; fi
log "open.health=200 container LISTING='$(container_flag MARKET_LISTING_ENABLED)' GRANT='$(container_flag MARKET_GRANT_ENABLED)' RUNTIME_IDENTITY_MODE='$(container_flag RUNTIME_IDENTITY_MODE)' AUTH_DISABLED='$(container_flag AUTH_DISABLED)'"
if [ "$(container_flag MARKET_LISTING_ENABLED)" != "true" ] || [ "$(container_flag MARKET_GRANT_ENABLED)" != "true" ]; then
  log "open.FAIL container did not receive both MARKET flags"; exit 6
fi
if [ -n "$(container_flag RUNTIME_IDENTITY_MODE)" ] || [ -n "$(container_flag RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE)" ]; then
  log "open.FAIL RUNTIME_IDENTITY_* unexpectedly set"; exit 7
fi

docker cp /tmp/p1-ba-kd-v2-fixture-probe.mjs deploy-governance-1:/tmp/p1-ba-kd-v2-fixture-probe.mjs >>"$LOG" 2>&1
docker exec \
  -e RELEASE_ID="${RELEASE_ID:-rel.1796089372559}" \
  -e ARTIFACT_ID="${ARTIFACT_ID:-ba.p1bakd.1796019003116.knowledgetool}" \
  -e EVAL_RUN_ID="${EVAL_RUN_ID:-evr.1796089372536}" \
  deploy-governance-1 node /tmp/p1-ba-kd-v2-fixture-probe.mjs 2>&1 | tee -a "$LOG" | tee "$EVID_DIR/fixture-probe-$STAMP.log"
PROBE_RC=${PIPESTATUS[0]}
log "probe.exit=$PROBE_RC"
if [ "$PROBE_RC" = "0" ]; then
  docker exec deploy-governance-1 cat /tmp/p1-ba-kd-v2-fixture-state.json > "$EVID_DIR/fixture-state-$STAMP.json"
  log "state.file=$EVID_DIR/fixture-state-$STAMP.json"
fi
# A non-zero probe is meaningful evidence (blocked verdict); do not abort before closing the window.
log "window.done probe_rc=$PROBE_RC"
exit 0
