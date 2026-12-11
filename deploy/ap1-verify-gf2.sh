#!/usr/bin/env bash
# EAAGP AP-1 post-deploy verification (governance @ 4baac7e; G-F1 + G-F2 fail-closed, v64 applied).
#
# READ-ONLY by design: every POST below must stop at 403 FEATURE_DISABLED before any write.
# Do NOT send a valid Idempotency-Key / body; a 202 here would mean the gates are open and
# this script has failed its primary purpose.
#
# Run on the governance host as a user in the docker group (e.g. cocomao), immediately after
# AP-1. Requires curl + docker + sha256sum; no jq.
#
# Required:
#   EAAGP_PROBE_TOKEN      authenticated human token (2-part HMAC, real SSO) OR controlled
#                          admin JWT explicitly marked as a TEST FIXTURE. Never log it.
# Optional:
#   EAAGP_BASE_URL         default http://127.0.0.1:8080
#   EAAGP_PROBE_TENANT     default tenant-a
#   EAAGP_GOV_CONTAINER    default deploy-governance-1
#   EAAGP_PG_CONTAINER     default deploy-postgres-1
#   EAAGP_DB_NAME          default mfg_governance
#   EAAGP_DB_USER          default mfg
#   EAAGP_ENV_FILE         default /opt/eaagp/deploy/.env.prod
#   EAAGP_COMPOSE_FILE     default /opt/eaagp/deploy/docker-compose.prod.yml
#   EAAGP_EXPECTED_ENV_SHA default 044eb636...
#   EAAGP_EXPECTED_COMPOSE_SHA default e9bb19f5...
#   EAAGP_OLD_IMAGE_SHA    default sha256:1e01f243...
#   EAAGP_EXPECTED_IMAGE_SHA  exact new image ID (recommended; recorded after build)
#   EAAGP_LOG_SINCE        default 2h
#
# Exit: 0 PASS, 1 FAIL, 3 INCOMPLETE (missing/rejected token or unreadable checks).
set -u

BASE_URL="${EAAGP_BASE_URL:-http://127.0.0.1:8080}"
TOKEN="${EAAGP_PROBE_TOKEN:-}"
TENANT="${EAAGP_PROBE_TENANT:-tenant-a}"
GOV="${EAAGP_GOV_CONTAINER:-deploy-governance-1}"
PG="${EAAGP_PG_CONTAINER:-deploy-postgres-1}"
DB_NAME="${EAAGP_DB_NAME:-mfg_governance}"
DB_USER="${EAAGP_DB_USER:-mfg}"
ENV_FILE="${EAAGP_ENV_FILE:-/opt/eaagp/deploy/.env.prod}"
COMPOSE_FILE="${EAAGP_COMPOSE_FILE:-/opt/eaagp/deploy/docker-compose.prod.yml}"
EXPECT_ENV_SHA="${EAAGP_EXPECTED_ENV_SHA:-044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2}"
EXPECT_COMPOSE_SHA="${EAAGP_EXPECTED_COMPOSE_SHA:-e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38}"
OLD_IMAGE_SHA="${EAAGP_OLD_IMAGE_SHA:-sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490}"
EXPECT_IMAGE_SHA="${EAAGP_EXPECTED_IMAGE_SHA:-}"
LOG_SINCE="${EAAGP_LOG_SINCE:-2h}"

FAIL=0
WARN=0
PASS=0
INCOMPLETE=0
ok()   { PASS=$((PASS + 1)); printf 'PASS  %s\n' "$*"; }
bad()  { FAIL=$((FAIL + 1)); printf 'FAIL  %s\n' "$*"; }
warn() { WARN=$((WARN + 1)); printf 'WARN  %s\n' "$*"; }
section() { printf '\n== %s ==\n' "$*"; }

RUN_DIR="$(mktemp -d 2>/dev/null || mktemp -d -t ap1verify)"
BODY="$RUN_DIR/body.json"
cleanup() { rm -rf "$RUN_DIR"; }
trap cleanup EXIT

http() { # method path [json-data]
  local method="$1" path="$2" data="${3-}"
  local args=(-sS --max-time 20 -o "$BODY" -w '%{http_code}' -X "$method")
  if [ -n "$data" ]; then args+=(-H 'Content-Type: application/json' --data "$data"); fi
  if [ -n "$TOKEN" ]; then
    # Keep the bearer token out of argv / shell history / logs.
    printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" \
      | curl "${args[@]}" --config - "$BASE_URL$path"
  else
    curl "${args[@]}" "$BASE_URL$path"
  fi
}

http_noauth() {
  local saved="$TOKEN"
  TOKEN=""
  http "$@"
  TOKEN="$saved"
}

json_code() { sed -n 's/.*"code":"\([^"]*\)".*/\1/p' "$BODY" | head -1; }

psql_q() { # single-value read-only query
  docker exec "$PG" psql -U "$DB_USER" -d "$DB_NAME" -X -q -t -A -c "$1" 2>/dev/null | tr -d '\r'
}

probe_403() { # label method path expected-details-grep
  local label="$1" method="$2" path="$3" details="${4-}"
  local code body_code
  code="$(http "$method" "$path" '{}')"
  body_code="$(json_code)"
  if [ "$code" = 403 ] && [ "$body_code" = FEATURE_DISABLED ]; then
    if [ -n "$details" ] && ! grep -q "$details" "$BODY"; then
      bad "$label -> 403 FEATURE_DISABLED but missing details ($details)"
    else
      ok "$label -> 403 FEATURE_DISABLED"
    fi
  else
    bad "$label -> HTTP $code code=${body_code:-<none>} body=$(head -c 180 "$BODY")"
  fi
}

section "healthz (public, 3x)"
for i in 1 2 3; do
  code="$(http_noauth GET /healthz)"
  if [ "$code" = 200 ] && grep -q '"status":"ok"' "$BODY"; then
    ok "healthz #$i -> 200 ok"
  else
    bad "healthz #$i -> HTTP $code body=$(head -c 120 "$BODY")"
  fi
  [ "$i" -lt 3 ] && sleep 5
done

section "container state / image"
state="$(docker inspect -f '{{.State.Status}}' "$GOV" 2>/dev/null | tr -d '\r')"
restarts="$(docker inspect -f '{{.RestartCount}}' "$GOV" 2>/dev/null | tr -d '\r')"
image="$(docker inspect -f '{{.Image}}' "$GOV" 2>/dev/null | tr -d '\r')"
[ "$state" = running ] && ok "container $GOV running" || bad "container $GOV state=${state:-<none>}"
[ "$restarts" = 0 ] && ok "container restarts=0" || bad "container restarts=${restarts:-?}"
if [ -z "$image" ]; then
  bad "cannot read container image"
elif [ "$image" = "$OLD_IMAGE_SHA" ]; then
  bad "container still runs the pre-AP-1 image ($OLD_IMAGE_SHA)"
else
  ok "image changed: $image"
fi
if [ -n "$EXPECT_IMAGE_SHA" ]; then
  [ "$image" = "$EXPECT_IMAGE_SHA" ] && ok "image matches expected $EXPECT_IMAGE_SHA" \
    || bad "image $image != expected $EXPECT_IMAGE_SHA"
fi

section "config unchanged (MARKET_* must stay UNSET)"
if [ -f "$ENV_FILE" ]; then
  env_sha="$(sha256sum "$ENV_FILE" | awk '{print $1}')"
  env_lines="$(wc -l < "$ENV_FILE" | tr -d ' ')"
  [ "$env_sha" = "$EXPECT_ENV_SHA" ] && ok ".env.prod sha256 unchanged" \
    || bad ".env.prod sha256 $env_sha != expected $EXPECT_ENV_SHA"
  [ "$env_lines" = 46 ] && ok ".env.prod lines=46" || warn ".env.prod lines=$env_lines (expected 46)"
else
  bad "$ENV_FILE missing"
fi
if [ -f "$COMPOSE_FILE" ]; then
  compose_sha="$(sha256sum "$COMPOSE_FILE" | awk '{print $1}')"
  [ "$compose_sha" = "$EXPECT_COMPOSE_SHA" ] && ok "docker-compose.prod.yml sha256 unchanged" \
    || bad "compose sha256 $compose_sha != expected $EXPECT_COMPOSE_SHA"
else
  bad "$COMPOSE_FILE missing"
fi
market_count="$(docker exec "$GOV" sh -c 'printenv | grep -c "^MARKET_" || true' 2>/dev/null | tr -d '\r')"
[ "$market_count" = 0 ] && ok "container MARKET_* count=0 (UNSET)" \
  || bad "container MARKET_* count=${market_count:-?} (expected 0)"
rim="$(docker exec "$GOV" sh -c 'printenv RUNTIME_IDENTITY_MODE || true' 2>/dev/null | tr -d '\r')"
[ -z "$rim" ] && ok "RUNTIME_IDENTITY_MODE unset (shadow)" || warn "RUNTIME_IDENTITY_MODE=$rim (AP-1 must not change it)"
auth_disabled="$(docker exec "$GOV" sh -c 'printenv AUTH_DISABLED || true' 2>/dev/null | tr -d '\r')"
[ "$auth_disabled" != true ] && ok "AUTH_DISABLED != true" || bad "AUTH_DISABLED=true is not allowed in production"

section "v64 migration / tenant_config"
total="$(psql_q 'SELECT count(*) FROM schema_migrations;')"
v64="$(psql_q "SELECT count(*) FROM schema_migrations WHERE filename='migration-v64-p1-tenant-config.sql';")"
rel="$(psql_q "SELECT COALESCE(to_regclass('public.tenant_config')::text,'NULL');")"
cols="$(psql_q "SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='tenant_config';")"
pk="$(psql_q "SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname='tenant_config' AND c.contype='p';")"
fk="$(psql_q "SELECT count(*) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid WHERE t.relname='tenant_config' AND c.contype='f';")"
idx="$(psql_q "SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='tenant_config' AND indexname='tenant_config_key_idx';")"
rows="$(psql_q 'SELECT count(*) FROM tenant_config;')"
[ "$total" = 70 ] && ok "schema_migrations count=70" || bad "schema_migrations count=${total:-?} (expected 70)"
[ "$v64" = 1 ] && ok "v64 row count=1" || bad "v64 row count=${v64:-?} (expected 1)"
[ "$rel" = tenant_config ] && ok "tenant_config exists" || bad "tenant_config to_regclass=${rel:-?}"
[ "$cols" = 7 ] && ok "tenant_config columns=7" || bad "tenant_config columns=${cols:-?} (expected 7)"
[ "$pk" = 1 ] && ok "tenant_config primary key present" || bad "tenant_config primary key count=${pk:-?}"
[ "$fk" = 1 ] && ok "tenant_config FK present" || bad "tenant_config FK count=${fk:-?}"
[ "$idx" = 1 ] && ok "tenant_config_key_idx present" || bad "tenant_config_key_idx count=${idx:-?}"
[ "$rows" = 0 ] && ok "tenant_config empty (0 rows)" || bad "tenant_config rows=${rows:-?} (expected 0)"

section "migration / startup logs"
migrate_log="$(docker logs --since "$LOG_SINCE" "$GOV" 2>&1 | grep '\[migrate\] 完成' | tail -1 | tr -d '\r')"
case "$migrate_log" in
  *"applied=1 skipped=69 total=70"*) ok "migration log: applied=1 skipped=69 total=70" ;;
  *) bad "migration log missing/other: ${migrate_log:-<none>} (since $LOG_SINCE)" ;;
esac
assert_fail="$(docker logs --since "$LOG_SINCE" "$GOV" 2>&1 | grep -c 'endpoint audience registry is not consistent' || true)"
[ "$assert_fail" = 0 ] && ok "no endpoint-audience-registry assertion failure" \
  || bad "endpoint audience registry assertion failed ($assert_fail lines)"

section "built artifacts (G1-B / G-F2 / D3)"
docker exec "$GOV" sh -c 'test -f /app/dist/runtime-identity/audience-registry.js' 2>/dev/null \
  && ok "dist/runtime-identity/audience-registry.js present (G1-B)" \
  || bad "G1-B audience-registry.js missing"
docker exec "$GOV" sh -c "grep -q 'Application submit creates a UsageGrant' /app/dist/market/application.js" 2>/dev/null \
  && ok "dist/market/application.js contains G-F2 gate" \
  || bad "G-F2 gate text missing from dist/market/application.js"
docker exec "$GOV" sh -c 'test -s /app/dist/config/tenant-config.js' 2>/dev/null \
  && ok "dist/config/tenant-config.js present (D3)" \
  || bad "D3 tenant-config.js missing"

section "row counts before probes (no-write baseline)"
grants_before="$(psql_q 'SELECT count(*) FROM market_grant;')"
approvals_before="$(psql_q 'SELECT count(*) FROM approvals;')"
if [ -n "$grants_before" ] && [ -n "$approvals_before" ]; then
  ok "baseline rows: market_grant=$grants_before approvals=$approvals_before"
else
  bad "cannot read baseline row counts"
fi

section "authentication prerequisite (anonymous 401 does NOT prove the gate)"
if [ -z "$TOKEN" ]; then
  bad "EAAGP_PROBE_TOKEN is missing: authenticated gates/probes are NOT RUN"
  INCOMPLETE=1
else
  anon_code="$(http_noauth GET /api/v1/market/agent-grants)"
  if [ "$anon_code" = 401 ]; then
    ok "anonymous GET /agent-grants -> 401 (expected; insufficient as gate evidence)"
  else
    warn "anonymous GET /agent-grants -> HTTP $anon_code (expected 401)"
  fi
  auth_code="$(http GET "/api/v1/market/agent-grants?tenantId=$TENANT")"
  auth_body_code="$(json_code)"
  if [ "$auth_code" = 401 ]; then
    bad "probe token rejected (401): token invalid/expired"
    INCOMPLETE=1
  else
    ok "probe token accepted (GET /agent-grants -> HTTP $auth_code code=${auth_body_code:-<none>})"
  fi
fi

if [ "$INCOMPLETE" = 0 ]; then
  section "G-F1 closed-window probes (5 write routes -> 403 FEATURE_DISABLED)"
  probe_403 "G-F1 create"   POST /api/v1/market/agent-grants '{}'
  probe_403 "G-F1 submit"   POST /api/v1/market/agent-grants/agr.ap1-probe/submit '{}'
  probe_403 "G-F1 revoke"   POST /api/v1/market/agent-grants/agr.ap1-probe/revoke '{}'
  probe_403 "G-F1 expire"   POST /api/v1/market/agent-grants/agr.ap1-probe/expire '{}'
  probe_403 "G-F1 activate" POST /api/v1/market/agent-grants/agr.ap1-probe/activate '{}'

  section "G-F2 closed-window probe (Application submit -> 403 FEATURE_DISABLED)"
  code="$(http POST /api/v1/market/applications/appl.ap1-probe/submit '{}')"
  body_code="$(json_code)"
  if [ "$code" = 403 ] && [ "$body_code" = FEATURE_DISABLED ] \
     && grep -q '"gate":"market.grant.enabled"' "$BODY" \
     && grep -q '"operation":"market.application.submit"' "$BODY"; then
    ok "G-F2 submit probe -> 403 FEATURE_DISABLED (gate/operation details present)"
  else
    bad "G-F2 submit probe -> HTTP $code code=${body_code:-<none>} body=$(head -c 220 "$BODY")"
  fi

  section "read paths are not blocked by the write gates"
  code="$(http GET "/api/v1/market/agent-grants?tenantId=$TENANT")"
  rcode="$(json_code)"
  if [ "$code" = 200 ]; then
    ok "GET /agent-grants -> 200"
  elif [ "$code" = 403 ] && [ "$rcode" = AUTHZ_DENIED ]; then
    ok "GET /agent-grants -> 403 AUTHZ_DENIED (authorization, not the write gate)"
  else
    bad "GET /agent-grants -> HTTP $code code=${rcode:-<none>}"
  fi
  code="$(http GET "/api/v1/market/agent-grants/agr.ap1-probe?tenantId=$TENANT")"
  rcode="$(json_code)"
  if [ "$code" = 404 ] && [ "$rcode" = GRANT_NOT_FOUND ]; then
    ok "GET /agent-grants/<missing> -> 404 GRANT_NOT_FOUND"
  else
    bad "GET /agent-grants/<missing> -> HTTP $code code=${rcode:-<none>} (expected 404 GRANT_NOT_FOUND)"
  fi
  code="$(http GET "/api/v1/market/applications?tenantId=$TENANT")"
  rcode="$(json_code)"
  if [ "$code" = 200 ]; then
    ok "GET /applications -> 200"
  elif [ "$code" = 403 ] && [ "$rcode" = AUTHZ_DENIED ]; then
    warn "GET /applications -> 403 AUTHZ_DENIED (tenant/action; not the write gate)"
  else
    bad "GET /applications -> HTTP $code code=${rcode:-<none>}"
  fi

  section "no writes from probes"
  grants_after="$(psql_q 'SELECT count(*) FROM market_grant;')"
  approvals_after="$(psql_q 'SELECT count(*) FROM approvals;')"
  probe_grant="$(psql_q "SELECT count(*) FROM market_grant WHERE grant_id='agr.ap1-probe';")"
  probe_appl="$(psql_q "SELECT count(*) FROM market_application WHERE application_id='appl.ap1-probe';")"
  [ -n "$grants_after" ] && [ "$grants_after" = "$grants_before" ] && ok "market_grant count unchanged ($grants_after)" \
    || bad "market_grant count changed/unreadable: ${grants_before:-?} -> ${grants_after:-?}"
  [ -n "$approvals_after" ] && [ "$approvals_after" = "$approvals_before" ] && ok "approvals count unchanged ($approvals_after)" \
    || bad "approvals count changed/unreadable: ${approvals_before:-?} -> ${approvals_after:-?}"
  [ "$probe_grant" = 0 ] && ok "no market_grant row for agr.ap1-probe" || bad "probe wrote a market_grant row"
  [ "$probe_appl" = 0 ] && ok "no market_application row for appl.ap1-probe" || bad "probe wrote a market_application row"
fi

printf '\n== summary ==\n'
printf 'PASS=%d WARN=%d FAIL=%d\n' "$PASS" "$WARN" "$FAIL"
if [ "$INCOMPLETE" = 1 ]; then
  printf 'RESULT=INCOMPLETE (missing/invalid probe token; gate probes NOT RUN)\n'
  exit 3
fi
if [ "$FAIL" -gt 0 ]; then
  printf 'RESULT=FAIL\n'
  exit 1
fi
printf 'RESULT=PASS\n'
exit 0
