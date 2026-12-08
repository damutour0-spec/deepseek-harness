#!/usr/bin/env bash
# Sandbox-only failure injection for C1-IMAGE v3.
# Refuses production paths and production Docker names. Does not SSH.
set -euo pipefail

PKG=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
# shellcheck source=../c1-v3-lib.sh
. "$PKG/c1-v3-lib.sh"

OUT="$PKG/logs/v3-failure-injection"
rm -rf "$OUT"
mkdir -p "$OUT"
LAB=$(mktemp -d "${TMPDIR:-/tmp}/c1v3-XXXXXX")
echo "LAB=$LAB" | tee "$OUT/lab-path.txt"
fail_count=0
RUN_RC=0
cleaned=0

record() {
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" "$6" "$7" >> "$OUT/results.tsv"
}

note_result() {
  local id="$1" before="$2" after="$3" ib="$4" ia="$5" detail="$6"
  local status=PASS
  if [ "$RUN_RC" -ne 0 ]; then
    status=FAIL
    fail_count=$((fail_count + 1))
  fi
  record "$id" "$status" "$before" "$after" "$ib" "$ia" "$detail"
  echo "$id $status rc=$RUN_RC"
}

run_logged() {
  local id="$1"
  shift
  echo "RUN $id"
  set +e
  (
    set -euo pipefail
    "$@"
  ) > "$OUT/$id.log" 2>&1
  RUN_RC=$?
  set -e
  echo "RC=$RUN_RC" >> "$OUT/$id.log"
}

sha_line() {
  local key="$1" file="$2" val
  val=$(grep "^${key}=" "$file" | tail -n 1 | cut -d= -f2- | tr -d '\r' || true)
  printf '%s' "$val"
}

write_server() {
  local dest="$1" code="$2"
  cat > "$dest/server.js" <<EOF
const http = require('http');
const fs = require('fs');
const marker = fs.readFileSync('/app/marker.txt', 'utf8').trim();
http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(${code}, {'content-type': 'text/plain'});
    res.end(marker + '\\n');
    return;
  }
  res.writeHead(404);
  res.end();
}).listen(3000, '0.0.0.0');
EOF
}

write_good_dockerfile() {
  cat > "$1/Dockerfile" <<'EOF'
FROM node:22-slim
LABEL c1v3lab=1
WORKDIR /app
COPY package.json /app/package.json
COPY marker.txt /app/marker.txt
COPY server.js /app/server.js
COPY src /app/src
RUN mkdir -p /app/dist/runtime-identity \
 && cp /app/src/runtime-identity/audience-registry.ts /app/dist/runtime-identity/audience-registry.js \
 && test -s /app/dist/runtime-identity/audience-registry.js
EXPOSE 3000
CMD ["node", "/app/server.js"]
EOF
}

write_tree() {
  local dest="$1" marker="$2" kind="$3"
  mkdir -p "$dest/src/runtime-identity" "$dest/db"
  printf '%s\n' '{"name":"c1v3lab","private":true}' > "$dest/package.json"
  printf '%s\n' "export const marker = \"${marker}\";" > "$dest/src/runtime-identity/audience-registry.ts"
  printf '%s\n' keep > "$dest/db/.gitkeep"
  printf '%s\n' "$marker" > "$dest/marker.txt"
  case "$kind" in
    old)
      write_server "$dest" 200
      write_good_dockerfile "$dest"
      ;;
    new)
      write_server "$dest" 500
      write_good_dockerfile "$dest"
      ;;
    buildfail)
      write_server "$dest" 500
      cat > "$dest/Dockerfile" <<'EOF'
FROM node:22-slim
LABEL c1v3lab=1
WORKDIR /app
COPY package.json /app/package.json
COPY marker.txt /app/marker.txt
COPY server.js /app/server.js
COPY src /app/src
RUN echo c1v3lab-build-fail && exit 1
EOF
      ;;
    nofile)
      write_server "$dest" 200
      cat > "$dest/Dockerfile" <<'EOF'
FROM node:22-slim
LABEL c1v3lab=1
WORKDIR /app
COPY package.json /app/package.json
COPY marker.txt /app/marker.txt
COPY server.js /app/server.js
COPY src /app/src
RUN echo 'no registry js' > /tmp/no-registry.txt
EXPOSE 3000
CMD ["node", "/app/server.js"]
EOF
      ;;
    *)
      echo "unknown tree kind $kind" >&2
      return 1
      ;;
  esac
}

prepare_archive() {
  local kind="$1" marker="$2" parent="$3" archive="$4"
  rm -rf "$parent"
  mkdir -p "$parent"
  write_tree "$parent/governance" "$marker" "$kind"
  tar -C "$parent" -cf "$archive" governance
  c1_sha256_file "$archive"
}

switch_common() {
  local root="$1" archive="$2" expected="$3" stamp="$4"
  export C1_SANDBOX=1
  export EAAGP_ROOT="$root"
  export ARCHIVE="$archive"
  export EXPECTED_SHA256="$expected"
  export STAMP="$stamp"
  export EVID="$root/evidence/c1-image-$stamp"
  unset CONTAINER POSTGRES_CONTAINER LATEST_TAG ROLLBACK_TAG DEPLOY_UP_COMPOSE_FILE || true
}

write_mv_shim() {
  local dir="$1"
  mkdir -p "$dir"
  cat > "$dir/mv" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
real=/usr/bin/mv
if [ -n "${FAIL_MV_IF_SRC_BASE:-}" ]; then
  base=$(basename -- "$1")
  case "$base" in
    $FAIL_MV_IF_SRC_BASE)
      echo "INJECT_MV_FAIL src=$1 dest=${2:-}" >&2
      exit 1
      ;;
  esac
fi
if [ -n "${FAIL_MV_IF_DEST_BASE:-}" ]; then
  base=$(basename -- "$2")
  case "$base" in
    $FAIL_MV_IF_DEST_BASE)
      echo "INJECT_MV_FAIL src=$1 dest=${2:-}" >&2
      exit 1
      ;;
  esac
fi
exec "$real" "$@"
EOF
  chmod +x "$dir/mv"
}

fi01() {
  local root="$LAB/fi01" parent="$LAB/fi01-src" archive="$LAB/fi01.tar" before after
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  prepare_archive old "pre-deploy-92f05d7" "$parent" "$archive" >/dev/null
  switch_common "$root" "$archive" "0000000000000000000000000000000000000000000000000000000000000000" fi01
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 10 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -d "$root/governance.new-fi01" ]
  echo "MARKER=$(head -n 1 "$root/governance/marker.txt")"
}

fi02() {
  local root="$LAB/fi02" archive="$LAB/fi02.tar" before after
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  printf 'this is not a tar\n' > "$archive"
  switch_common "$root" "$archive" "$(c1_sha256_file "$archive")" fi02
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 10 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -d "$root/extract-fi02" ]
  [ ! -d "$root/governance.new-fi02" ]
}

fi03() {
  local root="$LAB/fi03" parent="$LAB/fi03-src" archive="$LAB/fi03.tar" before after expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  rm -rf "$parent"
  mkdir -p "$parent"
  write_tree "$parent/governance" "c1-56a231b" new
  rm -f "$parent/governance/src/runtime-identity/audience-registry.ts"
  tar -C "$parent" -cf "$archive" governance
  expected=$(c1_sha256_file "$archive")
  switch_common "$root" "$archive" "$expected" fi03
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 10 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -d "$root/governance.new-fi03" ]
  [ -d "$root/quarantine" ]
}

fi04() {
  local root="$LAB/fi04" parent="$LAB/fi04-src" archive="$LAB/fi04.tar" before after expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  rm -rf "$parent"
  mkdir -p "$parent"
  write_tree "$parent/governance" "c1-56a231b" new
  printf 'leak\n' > "$parent/leak.txt"
  tar -C "$parent" -cf "$archive" governance leak.txt
  expected=$(c1_sha256_file "$archive")
  switch_common "$root" "$archive" "$expected" fi04
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 10 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -d "$root/extract-fi04" ]
  [ ! -d "$root/governance" ] || [ "$before" = "$after" ]
  echo "MARKER=$(head -n 1 "$root/governance/marker.txt")"
}

fi05() {
  local root="$LAB/fi05" parent="$LAB/fi05-src" archive="$LAB/fi05.tar" before after expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  expected=$(prepare_archive new "c1-56a231b" "$parent" "$archive")
  printf 'block\n' > "$root/governance.bak-c1-image-fi05"
  switch_common "$root" "$archive" "$expected" fi05
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 20 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ -f "$root/governance.bak-c1-image-fi05" ]
  [ ! -d "$root/governance.bak-c1-image-fi05" ]
}

fi05b() {
  local root="$LAB/fi05b" parent="$LAB/fi05b-src" archive="$LAB/fi05b.tar" shim="$LAB/shim05" before after expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  expected=$(prepare_archive new "c1-56a231b" "$parent" "$archive")
  write_mv_shim "$shim"
  switch_common "$root" "$archive" "$expected" fi05b
  export PATH="$shim:$PATH"
  export FAIL_MV_IF_DEST_BASE='governance.bak-*'
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 20 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -e "$root/governance.bak-c1-image-fi05b" ]
}

fi06() {
  local root="$LAB/fi06" parent="$LAB/fi06-src" archive="$LAB/fi06.tar" shim="$LAB/shim06" before after expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  expected=$(prepare_archive new "c1-56a231b" "$parent" "$archive")
  write_mv_shim "$shim"
  switch_common "$root" "$archive" "$expected" fi06
  export PATH="$shim:$PATH"
  export FAIL_MV_IF_SRC_BASE='governance.new-*'
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 30 ]
  after=$(c1_tree_sha256 "$root/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  [ ! -d "$root/governance.bak-c1-image-fi06" ]
  [ "$(head -n 1 "$root/governance/marker.txt" | tr -d '\r')" = "pre-deploy-92f05d7" ]
  [ -d "$root/governance.new-fi06" ]
  [ "$(head -n 1 "$root/governance.new-fi06/marker.txt" | tr -d '\r')" = "c1-56a231b" ]
}

fi06b() {
  local root="$LAB/fi06b" parent="$LAB/fi06b-src" archive="$LAB/fi06b.tar" shim="$LAB/shim06b" before bak expected
  mkdir -p "$root"
  write_tree "$root/governance" "pre-deploy-92f05d7" old
  before=$(c1_tree_sha256 "$root/governance")
  echo "SHA_BEFORE=$before"
  expected=$(prepare_archive new "c1-56a231b" "$parent" "$archive")
  write_mv_shim "$shim"
  switch_common "$root" "$archive" "$expected" fi06b
  export PATH="$shim:$PATH"
  export FAIL_MV_IF_DEST_BASE='governance'
  set +e
  bash "$PKG/switch-source-two-phase.sh"
  local rc=$?
  set -e
  echo "SWITCH_RC=$rc"
  [ "$rc" -eq 99 ]
  [ ! -d "$root/governance" ]
  echo "SHA_AFTER=MISSING"
  bak=$(c1_tree_sha256 "$root/governance.bak-c1-image-fi06b")
  echo "SHA_BACKUP=$bak"
  [ "$bak" = "$before" ]
  [ -d "$root/governance.new-fi06b" ]
  [ -f "$root/evidence/c1-image-fi06b/MANUAL_STOP.txt" ]
}

fi14() {
  local host_root="$LAB/cross/eaagp" win_ea win_scripts
  mkdir -p "$host_root"
  write_tree "$host_root/governance" "pre-deploy-92f05d7" old
  local before
  before=$(c1_tree_sha256 "$host_root/governance")
  echo "SHA_BEFORE=$before"
  win_ea=$(cygpath -m "$host_root")
  win_scripts=$(cygpath -m "$PKG")
  # The script path stays inside -lc so Git Bash does not rewrite it to a Windows executable.
  MSYS_NO_PATHCONV=1 docker run --rm --pull never --network none \
    --tmpfs /sandbox/other \
    -v "${win_ea}:/sandbox/eaagp" \
    -v "${win_scripts}:/scripts:ro" \
    --entrypoint bash \
    postgres:16 \
    -lc "bash /scripts/sandbox/cross-fs-inside.sh"
  local after
  after=$(c1_tree_sha256 "$host_root/governance")
  echo "SHA_AFTER=$after"
  [ -d "$host_root/governance.bak-c1-image-crossfs" ]
  [ "$(head -n 1 "$host_root/governance/marker.txt" | tr -d '\r')" = "c1-56a231b" ]
  [ "$(head -n 1 "$host_root/governance.bak-c1-image-crossfs/marker.txt" | tr -d '\r')" = "pre-deploy-92f05d7" ]
  grep -q 'CROSS_DEVICE_COPY=yes' "$OUT/FI-14.log" || true
}

snapshot_others() {
  local out="$1" name id
  : > "$out"
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    case "$name" in
      c1v3lab*) continue ;;
    esac
    docker inspect -f '{{.Name}} id={{.Id}} status={{.State.Status}} image={{.Image}}' "$name"
  done < <(docker ps -aq --format '{{.Names}}') | sort > "$out.containers"
  {
    docker image inspect -f 'deploy-governance:latest {{.Id}}' deploy-governance:latest
    docker image inspect -f 'eaagp-governance:c1-56a231b {{.Id}}' eaagp-governance:c1-56a231b
    if docker image inspect deploy-governance:pre-c1-56a231b >/dev/null 2>&1; then
      echo 'deploy-governance:pre-c1-56a231b PRESENT'
    else
      echo 'deploy-governance:pre-c1-56a231b ABSENT'
    fi
  } | sort > "$out.images"
  cat "$out.containers" "$out.images" > "$out"
}

cleanup_lab() {
  if [ "$cleaned" -eq 1 ]; then
    return 0
  fi
  cleaned=1
  docker rm -f c1v3lab-governance-1 c1v3lab-pg >/dev/null 2>&1 || true
  if [ -n "${COMPOSE_FILE:-}" ] && [ -f "${COMPOSE_FILE:-}" ]; then
    docker compose --project-name c1v3lab -f "$COMPOSE_FILE" down --remove-orphans >/dev/null 2>&1 || true
  fi
  local id repo base
  base=$(docker image inspect -f '{{.Id}}' node:22-slim 2>/dev/null || true)
  while IFS= read -r id; do
    [ -n "$id" ] || continue
    if [ -n "$base" ] && [ "$id" = "$base" ]; then
      echo "REFUSED_RMI=$id" >> "$OUT/cleanup.txt"
      continue
    fi
    repo=$(docker image inspect -f '{{if .RepoTags}}{{index .RepoTags 0}}{{end}}' "$id" 2>/dev/null || true)
    case "$repo" in
      c1v3lab-governance|c1v3lab-governance:*)
        docker rmi -f "$id" >/dev/null 2>&1 || true
        ;;
      "")
        docker rmi -f "$id" >/dev/null 2>&1 || true
        ;;
      *)
        echo "REFUSED_RMI=$repo" >> "$OUT/cleanup.txt"
        ;;
    esac
  done < <(docker images --filter label=c1v3lab=1 -q | sort -u)
  docker network rm c1v3lab-net >/dev/null 2>&1 || true
}
trap cleanup_lab EXIT

write_env_file() {
  local i
  : > "$ROOT/deploy/.env.prod"
  i=1
  while [ "$i" -le 46 ]; do
    printf 'LAB_%02d=placeholder\n' "$i" >> "$ROOT/deploy/.env.prod"
    i=$((i + 1))
  done
}

write_compose() {
  local dest="$1" port="$2"
  cat > "$dest" <<EOF
services:
  governance:
    image: c1v3lab-governance:latest
    container_name: c1v3lab-governance-1
    build:
      context: ../governance
      dockerfile: Dockerfile
    ports:
      - "127.0.0.1:${port}:3000"
    restart: "no"
EOF
}

init_db() {
  local sql="$LAB/init.sql" i name
  cat > "$sql" <<'EOF'
CREATE TABLE schema_migrations (filename text PRIMARY KEY);
CREATE TABLE tenant_config (id integer PRIMARY KEY);
INSERT INTO tenant_config (id) VALUES (1);
EOF
  i=1
  while [ "$i" -le 69 ]; do
    name=$(printf 'migration-a%02d.sql' "$i")
    printf "INSERT INTO schema_migrations (filename) VALUES ('%s');\n" "$name" >> "$sql"
    i=$((i + 1))
  done
  printf "INSERT INTO schema_migrations (filename) VALUES ('migration-v64-p1-tenant-config.sql');\n" >> "$sql"
  docker exec -i c1v3lab-pg psql -U mfg -d mfg_governance -v ON_ERROR_STOP=1 < "$sql" > "$OUT/db-init.txt"
}

wait_http() {
  local url="$1" i code
  for i in $(seq 1 40); do
    code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 3 "$url" || true)
    code=$(printf '%s' "$code" | tr -d '\r')
    if [ "$code" = "200" ]; then
      echo "WAIT_HTTP=200 try=$i"
      return 0
    fi
    sleep 1
  done
  echo "WAIT_HTTP_FAIL=$code"
  return 1
}

export_lab() {
  export C1_SANDBOX=1
  export EAAGP_ROOT="$ROOT"
  export CONTAINER=c1v3lab-governance-1
  export POSTGRES_CONTAINER=c1v3lab-pg
  export LATEST_TAG=c1v3lab-governance:latest
  export ROLLBACK_TAG=c1v3lab-governance:pre-c1-56a231b
  export HEALTHZ_URL=http://127.0.0.1:18791/healthz
  export COMPOSE_PROJECT=c1v3lab
  export COMPOSE_DIR="$ROOT/deploy"
  export COMPOSE_FILE="$ROOT/deploy/docker-compose.yml"
  export COMPOSE_ENV_FILE="$ROOT/deploy/.env.prod"
  export ENV_PROD_PATH="$ROOT/deploy/.env.prod"
  export ENV_PROD_SHA256="$ENV_SHA"
  export ENV_PROD_LINES=46
  export DB_USER=mfg
  export DB_NAME=mfg_governance
  export NEW_MARKER_REL=marker.txt
  export FORBIDDEN_MARKER=c1-56a231b
  export REQUIRED_MARKER=pre-deploy-92f05d7
  export C1_REQUIRE_WITNESS_FILE=1
  export WITNESS_OLD_ID_FILE="$ROOT/witness-old-image.txt"
  export EXPECTED_OLD_ID="$OLD_ID"
  unset DEPLOY_UP_COMPOSE_FILE || true
}

setup_docker() {
  ROOT="$LAB/docker-root"
  mkdir -p "$ROOT/deploy"
  write_tree "$ROOT/governance" "pre-deploy-92f05d7" old
  write_env_file
  write_compose "$ROOT/deploy/docker-compose.yml" 18791
  write_compose "$ROOT/deploy/docker-compose.bad-port.yml" 70000
  ENV_SHA=$(c1_sha256_file "$ROOT/deploy/.env.prod")
  ENV_LINES=$(c1_line_count "$ROOT/deploy/.env.prod")
  echo "ENV_SHA=$ENV_SHA" | tee "$OUT/env-sha.txt"
  echo "ENV_LINES=$ENV_LINES" | tee -a "$OUT/env-sha.txt"
  [ "$ENV_LINES" = "46" ]
  OLD_TREE=$(c1_tree_sha256 "$ROOT/governance")
  echo "OLD_TREE=$OLD_TREE" | tee "$OUT/old-tree.txt"
  COMPOSE_DIR="$ROOT/deploy"
  COMPOSE_FILE="$ROOT/deploy/docker-compose.yml"
  COMPOSE_ENV_FILE="$ROOT/deploy/.env.prod"
  docker network create c1v3lab-net >/dev/null
  docker run -d --name c1v3lab-pg --pull never --network c1v3lab-net \
    -e POSTGRES_HOST_AUTH_METHOD=trust \
    -e POSTGRES_USER=mfg \
    -e POSTGRES_PASSWORD=c1v3lab-not-production \
    -e POSTGRES_DB=mfg_governance \
    postgres:16 > "$OUT/pg-cid.txt"
  local i ready=0
  for i in $(seq 1 40); do
    if docker exec c1v3lab-pg pg_isready -U mfg -d mfg_governance >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  [ "$ready" -eq 1 ]
  init_db
  docker compose --project-name c1v3lab --project-directory "$COMPOSE_DIR" \
    --env-file "$COMPOSE_ENV_FILE" -f "$COMPOSE_FILE" \
    up -d --build --pull never --force-recreate governance > "$OUT/setup-up.txt" 2>&1
  HEALTHZ_URL=http://127.0.0.1:18791/healthz
  wait_http "$HEALTHZ_URL" | tee "$OUT/setup-health.txt"
  OLD_ID=$(docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r')
  OLD_CID=$(docker inspect -f '{{.Id}}' c1v3lab-governance-1 | tr -d '\r')
  printf '%s\n' "$OLD_ID" > "$ROOT/witness-old-image.txt"
  echo "OLD_ID=$OLD_ID" | tee "$OUT/old-id.txt"
  echo "OLD_CID=$OLD_CID" | tee -a "$OUT/old-id.txt"
  export_lab
}

fi15() {
  export_lab
  unset WITNESS_OLD_ID_FILE
  export C1_REQUIRE_WITNESS_FILE=1
  export STAMP=fi15
  export EVID="$ROOT/evidence/c1-image-fi15"
  export ARCHIVE="$LAB/unused.tar"
  export EXPECTED_SHA256=0000000000000000000000000000000000000000000000000000000000000000
  local before
  before=$(c1_tree_sha256 "$ROOT/governance")
  echo "SHA_BEFORE=$before"
  set +e
  bash "$PKG/deploy-governance-v3.sh"
  local rc=$?
  set -e
  echo "DEPLOY_RC=$rc"
  [ "$rc" -eq 1 ]
  local after
  after=$(c1_tree_sha256 "$ROOT/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
  local cid
  cid=$(docker inspect -f '{{.Id}}' c1v3lab-governance-1 | tr -d '\r')
  echo "CID_AFTER=$cid"
  [ "$cid" = "$OLD_CID" ]
}

fi16() {
  export_lab
  printf '%s\n' 'sha256:0000000000000000000000000000000000000000000000000000000000000000' > "$LAB/witness-wrong.txt"
  export WITNESS_OLD_ID_FILE="$LAB/witness-wrong.txt"
  export STAMP=fi16
  export EVID="$ROOT/evidence/c1-image-fi16"
  export ARCHIVE="$LAB/unused.tar"
  export EXPECTED_SHA256=0000000000000000000000000000000000000000000000000000000000000000
  local before
  before=$(c1_tree_sha256 "$ROOT/governance")
  echo "SHA_BEFORE=$before"
  set +e
  bash "$PKG/deploy-governance-v3.sh"
  local rc=$?
  set -e
  echo "DEPLOY_RC=$rc"
  [ "$rc" -eq 1 ]
  local after
  after=$(c1_tree_sha256 "$ROOT/governance")
  echo "SHA_AFTER=$after"
  [ "$before" = "$after" ]
}

fi11() {
  export_lab
  local parent="$LAB/fi11-src" archive="$LAB/fi11.tar" expected
  expected=$(prepare_archive new "c1-56a231b" "$parent" "$archive")
  export STAMP=fi11
  export EVID="$ROOT/evidence/c1-image-fi11"
  export ARCHIVE="$archive"
  export EXPECTED_SHA256="$expected"
  mkdir -p "$EVID"
  docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r' > "$EVID/old-image.txt"
  docker tag "$(tr -d '\r' < "$EVID/old-image.txt")" "$ROLLBACK_TAG"
  bash "$PKG/switch-source-two-phase.sh"
  docker compose --project-name "$COMPOSE_PROJECT" --project-directory "$COMPOSE_DIR" \
    --env-file "$COMPOSE_ENV_FILE" -f "$COMPOSE_FILE" build governance
  docker compose --project-name "$COMPOSE_PROJECT" --project-directory "$COMPOSE_DIR" \
    --env-file "$COMPOSE_ENV_FILE" -f "$COMPOSE_FILE" \
    up -d --no-deps --no-build --pull never --force-recreate governance
  local code
  local i
  code=""
  for i in $(seq 1 20); do
    code=$(curl --noproxy '*' -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTHZ_URL" || true)
    code=$(printf '%s' "$code" | tr -d '\r')
    if [ "$code" = "500" ]; then
      break
    fi
    sleep 1
  done
  echo "HEALTH_BEFORE_R4=$code"
  [ "$code" = "500" ]
  local new_image
  new_image=$(docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r')
  echo "IMAGE_BEFORE_R4=$new_image"
  [ "$new_image" != "$OLD_ID" ]
  bash "$PKG/rollback-r4.sh"
  echo "DIRECT_R4_DONE=1"
  local after
  after=$(c1_tree_sha256 "$ROOT/governance")
  echo "SHA_AFTER=$after"
  [ "$after" = "$OLD_TREE" ]
  [ "$(head -n 1 "$ROOT/governance/marker.txt" | tr -d '\r')" = "pre-deploy-92f05d7" ]
  [ -d "$ROOT/governance.rolled-new-fi11" ]
  [ "$(head -n 1 "$ROOT/governance.rolled-new-fi11/marker.txt" | tr -d '\r')" = "c1-56a231b" ]
  local img status restarts
  img=$(docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r')
  status=$(docker inspect -f '{{.State.Status}}' c1v3lab-governance-1 | tr -d '\r')
  restarts=$(docker inspect -f '{{.RestartCount}}' c1v3lab-governance-1 | tr -d '\r')
  echo "IMAGE_AFTER_R4=$img"
  echo "STATUS_AFTER_R4=$status"
  echo "RESTARTS_AFTER_R4=$restarts"
  [ "$img" = "$OLD_ID" ]
  [ "$status" = "running" ]
  [ "$restarts" = "0" ]
}

deploy_case() {
  local stamp="$1" kind="$2" marker="$3"
  export_lab
  if [ -n "${CASE_UP_FILE:-}" ]; then
    export DEPLOY_UP_COMPOSE_FILE="$CASE_UP_FILE"
  fi
  local parent="$LAB/${stamp}-src" archive="$LAB/${stamp}.tar" expected
  expected=$(prepare_archive "$kind" "$marker" "$parent" "$archive")
  export STAMP="$stamp"
  export EVID="$ROOT/evidence/c1-image-$stamp"
  export ARCHIVE="$archive"
  export EXPECTED_SHA256="$expected"
  echo "SHA_BEFORE=$OLD_TREE"
  set +e
  bash "$PKG/deploy-governance-v3.sh"
  local rc=$?
  set -e
  echo "DEPLOY_RC=$rc"
  local after img cid
  after=$(c1_tree_sha256 "$ROOT/governance")
  img=$(docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r')
  cid=$(docker inspect -f '{{.Id}}' c1v3lab-governance-1 | tr -d '\r')
  echo "SHA_AFTER=$after"
  echo "IMAGE_AFTER=$img"
  echo "CID_AFTER=$cid"
  echo "MARKER_AFTER=$(head -n 1 "$ROOT/governance/marker.txt" | tr -d '\r')"
  printf '%s\n' "$rc"
}

assert_deploy_file() {
  local file="$1" rc_want="$2"
  local rc before_cid after_cid
  rc=$(tail -n 1 "$file" | tr -d '\r')
  echo "PARSED_RC=$rc"
  [ "$rc" = "$rc_want" ]
  [ "$(sha_line SHA_AFTER "$file")" = "$OLD_TREE" ]
  [ "$(sha_line IMAGE_AFTER "$file")" = "$OLD_ID" ]
  [ "$(sha_line MARKER_AFTER "$file")" = "pre-deploy-92f05d7" ]
  before_cid=$(sha_line CONTAINER_ID_BEFORE "$file")
  after_cid=$(sha_line CID_AFTER "$file")
  echo "CID_BEFORE=$before_cid"
  echo "CID_CHECK=$after_cid"
}

fi07() {
  deploy_case fi07 buildfail "c1-56a231b" > "$OUT/FI-07.deploy.txt"
  cat "$OUT/FI-07.deploy.txt"
  assert_deploy_file "$OUT/FI-07.deploy.txt" 40
  [ "$(sha_line CONTAINER_ID_BEFORE "$OUT/FI-07.deploy.txt")" = "$(sha_line CID_AFTER "$OUT/FI-07.deploy.txt")" ]
  [ -d "$ROOT/governance.failed-fi07" ]
  [ "$(head -n 1 "$ROOT/governance.failed-fi07/marker.txt" | tr -d '\r')" = "c1-56a231b" ]
  grep -q 'ABORT_BEFORE_REPLACE=build_failed' "$OUT/FI-07.deploy.txt"
}

fi08() {
  deploy_case fi08 nofile "c1-56a231b" > "$OUT/FI-08.deploy.txt"
  cat "$OUT/FI-08.deploy.txt"
  assert_deploy_file "$OUT/FI-08.deploy.txt" 40
  [ "$(sha_line CONTAINER_ID_BEFORE "$OUT/FI-08.deploy.txt")" = "$(sha_line CID_AFTER "$OUT/FI-08.deploy.txt")" ]
  [ -d "$ROOT/governance.failed-fi08" ]
  grep -q 'ABORT_BEFORE_REPLACE=image_file_missing' "$OUT/FI-08.deploy.txt"
}

fi09() {
  CASE_UP_FILE="$ROOT/deploy/docker-compose.bad-port.yml"
  deploy_case fi09 new "c1-56a231b" > "$OUT/FI-09.deploy.txt"
  unset CASE_UP_FILE || true
  cat "$OUT/FI-09.deploy.txt"
  local rc
  rc=$(tail -n 1 "$OUT/FI-09.deploy.txt" | tr -d '\r')
  echo "PARSED_RC=$rc"
  [ "$rc" = "1" ]
  grep -q 'DEPLOY_FAILED_R4_PASS=1' "$OUT/FI-09.deploy.txt"
  grep -q 'R4_RESULT=PASS' "$OUT/FI-09.deploy.txt"
  [ "$(sha_line SHA_AFTER "$OUT/FI-09.deploy.txt")" = "$OLD_TREE" ]
  [ "$(sha_line IMAGE_AFTER "$OUT/FI-09.deploy.txt")" = "$OLD_ID" ]
  [ -d "$ROOT/governance.rolled-new-fi09" ]
}

fi10() {
  deploy_case fi10 new "c1-56a231b" > "$OUT/FI-10.deploy.txt"
  cat "$OUT/FI-10.deploy.txt"
  local rc
  rc=$(tail -n 1 "$OUT/FI-10.deploy.txt" | tr -d '\r')
  echo "PARSED_RC=$rc"
  [ "$rc" = "1" ]
  grep -q 'ACCEPT_FAIL=healthz' "$OUT/FI-10.deploy.txt"
  grep -q 'R4_RESULT=PASS' "$OUT/FI-10.deploy.txt"
  [ "$(sha_line SHA_AFTER "$OUT/FI-10.deploy.txt")" = "$OLD_TREE" ]
  [ "$(sha_line IMAGE_AFTER "$OUT/FI-10.deploy.txt")" = "$OLD_ID" ]
  [ "$(sha_line MARKER_AFTER "$OUT/FI-10.deploy.txt")" = "pre-deploy-92f05d7" ]
}

fi13() {
  export_lab
  echo "SHA_BEFORE=$OLD_TREE"
  [ "$(c1_tree_sha256 "$ROOT/governance")" = "$OLD_TREE" ]
  [ "$(head -n 1 "$ROOT/governance/marker.txt" | tr -d '\r')" = "pre-deploy-92f05d7" ]
  docker compose --project-name "$COMPOSE_PROJECT" --project-directory "$COMPOSE_DIR" \
    --env-file "$COMPOSE_ENV_FILE" -f "$COMPOSE_FILE" \
    up -d --build --pull never --force-recreate --no-deps governance
  local img marker js tag
  img=$(docker inspect -f '{{.Image}}' c1v3lab-governance-1 | tr -d '\r')
  marker=$(docker exec c1v3lab-governance-1 sh -c 'cat /app/marker.txt' | tr -d '\r')
  js=$(docker exec c1v3lab-governance-1 sh -c 'cat /app/dist/runtime-identity/audience-registry.js' | tr -d '\r')
  tag=$(docker image inspect -f '{{.Id}}' "$ROLLBACK_TAG" | tr -d '\r')
  echo "IMAGE_AFTER_REBUILD=$img"
  echo "MARKER_IN_CONTAINER=$marker"
  echo "JS_IN_CONTAINER=$js"
  echo "ROLLBACK_TAG_ID=$tag"
  echo "SHA_AFTER=$(c1_tree_sha256 "$ROOT/governance")"
  [ "$marker" = "pre-deploy-92f05d7" ]
  case "$js" in
    *c1-56a231b*) echo "NEW_MARKER_PRESENT_IN_JS"; exit 1 ;;
  esac
  case "$js" in
    *pre-deploy-92f05d7*) ;;
    *) echo "OLD_MARKER_MISSING_IN_JS"; exit 1 ;;
  esac
  [ "$(c1_tree_sha256 "$ROOT/governance")" = "$OLD_TREE" ]
  [ "$tag" = "$OLD_ID" ]
}

logic_one() {
  local id="$1" fn="$2"
  run_logged "$id" "$fn"
  local before after
  before=$(sha_line SHA_BEFORE "$OUT/$id.log")
  after=$(sha_line SHA_AFTER "$OUT/$id.log")
  note_result "$id" "$before" "$after" "-" "-" "see log"
}

snapshot_others "$OUT/prod-objects-before.txt"

logic_one FI-01 fi01
logic_one FI-02 fi02
logic_one FI-03 fi03
logic_one FI-04 fi04
logic_one FI-05 fi05
logic_one FI-05b fi05b
logic_one FI-06 fi06
logic_one FI-06b fi06b

if [ "$fail_count" -ne 0 ]; then
  echo "LOGIC_FAIL count=$fail_count"
  echo "SKIP docker phase because directory tests failed" | tee "$OUT/docker-skipped.txt"
else
  run_logged FI-14 fi14
  before=$(sha_line SHA_BEFORE "$OUT/FI-14.log")
  after=$(sha_line SHA_AFTER "$OUT/FI-14.log")
  if ! grep -q 'CROSS_DEVICE_COPY=yes' "$OUT/FI-14.log"; then
    RUN_RC=1
  fi
  note_result FI-14 "$before" "$after" "-" "-" "cross-device copy"
  if [ "$fail_count" -eq 0 ]; then
    setup_docker
    run_logged FI-15 fi15
    note_result FI-15 "$(sha_line SHA_BEFORE "$OUT/FI-15.log")" "$(sha_line SHA_AFTER "$OUT/FI-15.log")" "$OLD_ID" "$(sha_line CID_AFTER "$OUT/FI-15.log")" "witness file missing"
    run_logged FI-16 fi16
    note_result FI-16 "$(sha_line SHA_BEFORE "$OUT/FI-16.log")" "$(sha_line SHA_AFTER "$OUT/FI-16.log")" "$OLD_ID" "$OLD_ID" "witness file mismatch"
    run_logged FI-11 fi11
    note_result FI-11 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-11.log")" "$(sha_line IMAGE_BEFORE_R4 "$OUT/FI-11.log")" "$(sha_line IMAGE_AFTER_R4 "$OUT/FI-11.log")" "source restore"
    if [ "$RUN_RC" -eq 0 ]; then
      record FI-12 PASS "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-11.log")" "$(sha_line IMAGE_BEFORE_R4 "$OUT/FI-11.log")" "$(sha_line IMAGE_AFTER_R4 "$OUT/FI-11.log")" "image restore same execution as FI-11"
      cp "$OUT/FI-11.log" "$OUT/FI-12.log"
      echo "FI-12 PASS same execution as FI-11"
    else
      record FI-12 FAIL "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-11.log")" "$(sha_line IMAGE_BEFORE_R4 "$OUT/FI-11.log")" "$(sha_line IMAGE_AFTER_R4 "$OUT/FI-11.log")" "image restore same execution as FI-11"
      cp "$OUT/FI-11.log" "$OUT/FI-12.log"
      echo "FI-12 FAIL same execution as FI-11"
    fi
    run_logged FI-07 fi07
    note_result FI-07 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-07.log")" "$OLD_ID" "$(sha_line IMAGE_AFTER "$OUT/FI-07.log")" "build failed"
    run_logged FI-08 fi08
    note_result FI-08 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-08.log")" "$OLD_ID" "$(sha_line IMAGE_AFTER "$OUT/FI-08.log")" "image file check failed"
    run_logged FI-09 fi09
    note_result FI-09 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-09.log")" "$OLD_ID" "$(sha_line IMAGE_AFTER "$OUT/FI-09.log")" "compose up failed"
    run_logged FI-10 fi10
    note_result FI-10 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-10.log")" "$OLD_ID" "$(sha_line IMAGE_AFTER "$OUT/FI-10.log")" "acceptance healthz failed"
    run_logged FI-13 fi13
    note_result FI-13 "$OLD_TREE" "$(sha_line SHA_AFTER "$OUT/FI-13.log")" "$OLD_ID" "$(sha_line IMAGE_AFTER_REBUILD "$OUT/FI-13.log")" "up --build after rollback"
  fi
fi

cleanup_lab
snapshot_others "$OUT/prod-objects-after.txt"
if cmp -s "$OUT/prod-objects-before.txt" "$OUT/prod-objects-after.txt"; then
  echo "PROD_OBJECTS=UNCHANGED" | tee "$OUT/prod-objects-compare.txt"
else
  echo "PROD_OBJECTS=CHANGED" | tee "$OUT/prod-objects-compare.txt"
  diff -u "$OUT/prod-objects-before.txt" "$OUT/prod-objects-after.txt" | tee -a "$OUT/prod-objects-compare.txt" || true
  fail_count=$((fail_count + 1))
fi

(
  cd "$OUT"
  sha256sum -- *.log *.txt *.tsv > sha256-logs.txt || true
)
echo "FAIL_COUNT=$fail_count"
echo "LAB_LEFT=$LAB"
if [ "$fail_count" -ne 0 ]; then
  exit 1
fi
exit 0
