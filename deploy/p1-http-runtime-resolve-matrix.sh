#!/usr/bin/env bash
# P1 HTTP Runtime Resolve shadow matrix - runs on the governance host.
#
# Why host-side: the resolve audience (`eaagp-runtime-resolve`) is rejected by the
# global Bearer gate, which only accepts `eaagp-gateway`. The only way to reach the
# route is to present the enrolled node mTLS certificate AND a resolve-audience RIT.
# The node certificate lives on the host (/opt/eaagp/secrets/mtls).
#
# Inputs (env):
#   STATE_FILE  prepared fixture state JSON (from MODE=prepare)
#   EVID_DIR    evidence directory
#   STAMP       run stamp
#   MTLS_DIR    directory holding node.win.1.pem/key (default /opt/eaagp/secrets/mtls)
#   CONTAINER   governance container (default deploy-governance-1)
#   SCRIPT_IN_CONTAINER  acceptance script path (default /tmp/p1-http-runtime-resolve-acceptance.mjs)
set -uo pipefail

STATE_FILE=${STATE_FILE:?STATE_FILE required}
EVID_DIR=${EVID_DIR:?EVID_DIR required}
STAMP=${STAMP:?STAMP required}
MTLS_DIR=${MTLS_DIR:-/opt/eaagp/secrets/mtls}
CONTAINER=${CONTAINER:-deploy-governance-1}
SCRIPT_IN_CONTAINER=${SCRIPT_IN_CONTAINER:-/tmp/p1-http-runtime-resolve-acceptance.mjs}
BASE=https://eaagp.lcetron.com:4433
CERT="$MTLS_DIR/node.win.1.pem"
KEY="$MTLS_DIR/node.win.1.key"
BODY_DIR="$EVID_DIR/bodies-$STAMP"
LOG="$EVID_DIR/matrix-$STAMP.log"
FACTS="$EVID_DIR/matrix-facts-$STAMP.json"
PASS=0
FAIL=0

mkdir -p "$BODY_DIR"
log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*" | tee -a "$LOG" >&2; }
fail() { FAIL=$((FAIL+1)); log "ASSERT.FAIL $*"; }
pass() { PASS=$((PASS+1)); log "ASSERT.PASS $*"; }

SESSION_ID=$(jq -r '.sessionId' "$STATE_FILE")
ENTRY_REF=$(jq -r '.entry.ref' "$STATE_FILE")
ASSET_VERSION_ID=$(jq -r '.entry.assetVersionId' "$STATE_FILE")
INDEX_BUILD_ID=$(jq -r '.entry.indexBuildId' "$STATE_FILE")
if [ -z "$SESSION_ID" ] || [ "$SESSION_ID" = "null" ] || [ -z "$ENTRY_REF" ] || [ "$ENTRY_REF" = "null" ]; then
  log "matrix.FAIL invalid state file: $STATE_FILE"; exit 2
fi
log "matrix.start session=$SESSION_ID entry=$ENTRY_REF assetVersion=$ASSET_VERSION_ID indexBuild=$INDEX_BUILD_ID"
log "matrix.mtls cert=$(basename "$CERT") key=$(basename "$KEY")"

issue_rit() {
  local audience=$1 scope=$2
  local json
  json=$(curl -sk --cert "$CERT" --key "$KEY" --resolve eaagp.lcetron.com:4433:127.0.0.1 \
    -H 'content-type: application/json' \
    -d "{\"nodeId\":\"node.win.1\",\"resourceId\":\"dshres.tenant-a.node.win.1.dsh.win.1\",\"requestedScope\":[\"$scope\"],\"ttlSeconds\":180,\"audience\":\"$audience\"}" \
    "$BASE/api/v1/runtime/identity/token")
  local token
  token=$(printf '%s' "$json" | jq -r '.token // empty')
  if [ -z "$token" ]; then
    log "rit.issue.FAIL audience=$audience scope=$scope response=$(printf '%s' "$json" | jq -c '{error:.error}' 2>/dev/null)"; exit 3
  fi
  log "rit.issue audience=$audience scope=$scope facts=$(printf '%s' "$json" | jq -c '{jti,audience,scope,tenantId,expiresAt,kid}')"
  printf '%s' "$token"
}

resolve_body() {
  jq -cn --arg s "$SESSION_ID" --arg r "$ENTRY_REF" --arg av "$ASSET_VERSION_ID" --arg ib "$INDEX_BUILD_ID" \
    '{schemaVersion:"eaagp.runtime-resolve/v1",sessionId:$s,taskId:null,entryRef:$r,assetVersionId:$av,indexBuildId:$ib,kind:"KNOWLEDGE_SEARCH",request:{query:"不合格品 宽度不良 划伤 位置度 返工 处置 质量流程",topK:3}}'
}

# hit <label> <use_mtls 0|1> <token-or-empty>
hit() {
  local label=$1 use_mtls=$2 token=$3
  local body_file="$BODY_DIR/$label.json" status_file="$BODY_DIR/$label.status"
  local -a args=(-sk --resolve eaagp.lcetron.com:4433:127.0.0.1 -o "$body_file" -w '%{http_code}' -H 'content-type: application/json')
  if [ "$use_mtls" = "1" ]; then args+=(--cert "$CERT" --key "$KEY"); fi
  if [ -n "$token" ]; then args+=(-H "authorization: Bearer $token"); fi
  local status
  status=$(curl "${args[@]}" -d "$(resolve_body)" "$BASE/api/v1/runtime/resolve")
  printf '%s' "$status" > "$status_file"
  local code
  code=$(jq -r 'if (.error|type)=="object" then (.error.code // "") else (.error // "") end' "$body_file" 2>/dev/null)
  log "matrix.case label=$label mtls=$use_mtls http=$status code=$code"
}

# expect <label> <status> <code>
expect() {
  local label=$1 want_status=$2 want_code=$3
  local status code
  status=$(cat "$BODY_DIR/$label.status")
  code=$(jq -r 'if (.error|type)=="object" then (.error.code // "") else (.error // "") end' "$BODY_DIR/$label.json" 2>/dev/null)
  if [ "$status" = "$want_status" ] && [ "$code" = "$want_code" ]; then
    pass "$label http=$status code=${code:-<empty>}"
  else
    fail "$label expected http=$want_status code=$want_code actual http=$status code=${code:-<empty>}"
  fi
}

POSITIVE_TOKEN=$(issue_rit eaagp-runtime-resolve knowledge.retrieve)
WRONG_AUD_TOKEN=$(issue_rit eaagp-gateway knowledge.retrieve)
WRONG_SCOPE_TOKEN=$(issue_rit eaagp-runtime-resolve qms.tool.invoke)
CROSS_TOKEN=$(docker exec -e MODE=issue-cross-tenant "$CONTAINER" node "$SCRIPT_IN_CONTAINER")
ADMIN_JWT=$(docker exec -e MODE=print-admin-jwt "$CONTAINER" node "$SCRIPT_IN_CONTAINER")
for pair in "positive:$POSITIVE_TOKEN" "wrong_audience:$WRONG_AUD_TOKEN" "wrong_scope:$WRONG_SCOPE_TOKEN" "cross_tenant:$CROSS_TOKEN" "admin_jwt:$ADMIN_JWT"; do
  name=${pair%%:*}; value=${pair#*:}
  if [ -z "$value" ]; then log "matrix.FAIL missing token: $name"; exit 4; fi
done
log "matrix.tokens ready positive=1 wrong_aud=1 wrong_scope=1 cross_tenant=1 admin_jwt=1"

hit gate-no-auth 0 ""
hit gate-rit-no-mtls 0 "$POSITIVE_TOKEN"
hit mtls-no-credential 1 ""
hit mtls-admin-jwt 1 "$ADMIN_JWT"
hit mtls-wrong-audience 1 "$WRONG_AUD_TOKEN"
hit mtls-wrong-scope 1 "$WRONG_SCOPE_TOKEN"
hit mtls-cross-tenant 1 "$CROSS_TOKEN"
hit mtls-positive 1 "$POSITIVE_TOKEN"

expect gate-no-auth 401 unauthorized
expect gate-rit-no-mtls 401 RUNTIME_IDENTITY_AUDIENCE_MISMATCH
expect mtls-no-credential 401 RUNTIME_IDENTITY_REQUIRED
expect mtls-admin-jwt 401 RUNTIME_LEGACY_JWT_FORBIDDEN
expect mtls-wrong-audience 401 RUNTIME_IDENTITY_REQUIRED
expect mtls-wrong-scope 401 RUNTIME_IDENTITY_REQUIRED
expect mtls-cross-tenant 401 RUNTIME_IDENTITY_REQUIRED
expect mtls-positive 200 ""

# positive response assertions
POS_STATUS=$(cat "$BODY_DIR/mtls-positive.status")
if [ "$POS_STATUS" = "200" ]; then
  pos_schema=$(jq -r '.schemaVersion // ""' "$BODY_DIR/mtls-positive.json")
  pos_delivery=$(jq -r '.delivery // ""' "$BODY_DIR/mtls-positive.json")
  pos_decision=$(jq -r '.decisionId // ""' "$BODY_DIR/mtls-positive.json")
  pos_audit=$(jq -r '.auditId // ""' "$BODY_DIR/mtls-positive.json")
  pos_items=$(jq -r '.items | length' "$BODY_DIR/mtls-positive.json")
  [ "$pos_schema" = "eaagp.runtime-resolve-result/v1" ] && pass "positive.schemaVersion" || fail "positive.schemaVersion=$pos_schema"
  [ "$pos_delivery" = "REFERENCE" ] && pass "positive.delivery" || fail "positive.delivery=$pos_delivery"
  case "$pos_decision" in dec_*) pass "positive.decisionId" ;; *) fail "positive.decisionId=$pos_decision" ;; esac
  case "$pos_audit" in ra_*) pass "positive.auditId" ;; *) fail "positive.auditId=$pos_audit" ;; esac
  log "positive.facts items=$pos_items dataComplete=$(jq -r '.dataComplete' "$BODY_DIR/mtls-positive.json") providerRef=$(jq -r '.providerRef' "$BODY_DIR/mtls-positive.json")"
  jq -n --arg decision "$pos_decision" --arg audit "$pos_audit" --argjson items "$pos_items" \
    --arg schema "$pos_schema" --arg delivery "$pos_delivery" \
    '{decisionId:$decision,auditId:$audit,itemCount:$items,schemaVersion:$schema,delivery:$delivery}' > "$FACTS"
else
  fail "positive did not return 200"
fi

log "matrix.summary pass=$PASS fail=$FAIL facts=$FACTS"
if [ "$FAIL" != "0" ]; then exit 5; fi
exit 0
