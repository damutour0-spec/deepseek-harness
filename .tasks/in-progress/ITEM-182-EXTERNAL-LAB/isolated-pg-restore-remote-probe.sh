#!/bin/bash
# DRAFT. B/ops may run this only after B forwards an explicit A/C Go.
# Host may be 10.0.6.185, but only this temporary project. Not item 182 LAB, not G1.
# Synthetic rows only. No production dump, no production password, no image pull.
# Default without LAB182_D4_AC_GO is NOT RUN.
set -euo pipefail

CONFIRM_VALUE="AC-GO-SYNTHETIC-PGRESTORE-20261227"
ROOT="/tmp/eaagp-pgrestore-test-20261227"
PROJECT="eaagp-pgrestore-test-20261227"
NETWORK="eaagp-pgrestore-test-20261227-net"
VOLUME="eaagp-pgrestore-test-20261227-pgdata"
IMAGE="postgres:16"
DB_NAME="synthetic_probe"
DB_USER="probe"
NATS_IMAGE="sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f"
NATS_TAG="nats:2.10"
NATS_STARTED="2026-11-24T07:55:08.264819863Z"
GOV_IMAGE="sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917"

if [[ "${LAB182_D4_AC_GO:-}" != "$CONFIRM_VALUE" ]]; then
  printf '%s\n' '{"runStatus":"NOT RUN","measured":false,"reason":"waiting for B to forward an explicit A/C Go","claim":{"notItem182Verified":true}}'
  exit 2
fi

case "$ROOT" in
  /tmp/eaagp-lab182*|/opt/eaagp*|/run/secrets*)
    printf '%s\n' '{"runStatus":"NOT RUN","measured":false,"reason":"refusing a forbidden path"}'
    exit 2
    ;;
esac

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  printf '%s\n' '{"runStatus":"NOT RUN","measured":false,"reason":"postgres:16 is not already present; refusing to pull"}'
  exit 2
fi

cleanup() {
  if [[ -f "$ROOT/compose.yml" ]]; then
    docker compose -p "$PROJECT" -f "$ROOT/compose.yml" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  docker rm -f "${PROJECT}-pg" "${PROJECT}-restore" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" >/dev/null 2>&1 || true
  docker network rm "$NETWORK" >/dev/null 2>&1 || true
  if [[ -d "$ROOT" ]]; then
    local resolved
    resolved="$(realpath "$ROOT")"
    if [[ "$resolved" == "$ROOT" ]]; then
      rm -f -- "$ROOT/pw" "$ROOT/restore.env" "$ROOT/synthetic.dump" "$ROOT/compose.yml"
      rm -rf -- "$ROOT"
    fi
  fi
  sudo -k || true
}
trap cleanup EXIT

install -d -m 0700 "$ROOT"
umask 077
openssl rand -base64 24 | tr -d '\n' > "$ROOT/pw"
chmod 600 "$ROOT/pw"
printf 'PGPASSWORD=%s\n' "$(cat "$ROOT/pw")" > "$ROOT/restore.env"
chmod 600 "$ROOT/restore.env"

cat > "$ROOT/compose.yml" <<'EOF'
name: eaagp-pgrestore-test-20261227
services:
  lab-postgres:
    image: postgres:16
    pull_policy: never
    restart: "no"
    environment:
      POSTGRES_USER: probe
      POSTGRES_PASSWORD_FILE: /run/pgpass
      POSTGRES_DB: synthetic_probe
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./pw:/run/pgpass:ro
    networks: [probe]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U probe -d synthetic_probe"]
      interval: 5s
      timeout: 3s
      retries: 20
  lab-pg-restore:
    image: postgres:16
    pull_policy: never
    profiles: ["restore"]
    restart: "no"
    depends_on:
      lab-postgres:
        condition: service_healthy
    environment:
      PGHOST: lab-postgres
      PGPORT: "5432"
      PGUSER: probe
      PGDATABASE: synthetic_probe
    env_file:
      - ./restore.env
    entrypoint: ["/bin/sh", "-eu", "-c"]
    command:
      - 'exec /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error -d "$$PGDATABASE" /backup/current-20261225.dump'
    volumes:
      - ./synthetic.dump:/backup/current-20261225.dump:ro
    networks: [probe]
networks:
  probe:
    name: eaagp-pgrestore-test-20261227-net
    driver: bridge
volumes:
  pgdata:
    name: eaagp-pgrestore-test-20261227-pgdata
EOF

docker compose -p "$PROJECT" -f "$ROOT/compose.yml" up -d --pull never lab-postgres >/dev/null
ready=0
for _ in $(seq 1 30); do
  if docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 2
done
if [[ "$ready" != "1" ]]; then
  printf '%s\n' '{"runStatus":"ISOLATED_PROBE_FAIL","measured":false,"reason":"postgres did not become ready"}'
  exit 1
fi

docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres \
  psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 \
  -c "CREATE TABLE d4_probe(id integer primary key); INSERT INTO d4_probe(id) VALUES (1),(2);" >/dev/null
docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres \
  pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -f /tmp/synthetic.dump >/dev/null
cid="$(docker compose -p "$PROJECT" -f "$ROOT/compose.yml" ps -q lab-postgres)"
docker cp "$cid:/tmp/synthetic.dump" "$ROOT/synthetic.dump" >/dev/null
chmod 600 "$ROOT/synthetic.dump"
docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres \
  psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -c "DROP TABLE d4_probe;" >/dev/null

set +e
negative_out="$(docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres \
  /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error /tmp/synthetic.dump 2>&1)"
negative_status=$?
set -e
if [[ "$negative_status" -eq 0 ]] || [[ "$negative_out" != *"one of -d/--dbname and -f/--file must be specified"* ]]; then
  printf '%s\n' '{"runStatus":"ISOLATED_PROBE_FAIL","measured":true,"reason":"negative pg_restore did not fail closed"}'
  exit 1
fi

docker compose -p "$PROJECT" --profile restore -f "$ROOT/compose.yml" run --rm --no-deps lab-pg-restore >/dev/null
restored="$(docker compose -p "$PROJECT" -f "$ROOT/compose.yml" exec -T lab-postgres \
  psql -U "$DB_USER" -d "$DB_NAME" -tA -c "SELECT count(*) FROM d4_probe;")"
restored="$(printf '%s' "$restored" | tr -d '[:space:]')"
if [[ "$restored" != "2" ]]; then
  printf '%s\n' '{"runStatus":"ISOLATED_PROBE_FAIL","measured":true,"reason":"restored row count mismatch"}'
  exit 1
fi

inspect="$(docker inspect deploy-governance-1 deploy-postgres-1 deploy-caddy-1 deploy-nats-1 \
  --format '{{.Name}} image={{.Image}} tag={{.Config.Image}} status={{.State.Status}} restart={{.RestartCount}} started={{.State.StartedAt}}')"
nats_line="$(printf '%s\n' "$inspect" | grep 'deploy-nats-1' || true)"
gov_line="$(printf '%s\n' "$inspect" | grep 'deploy-governance-1' || true)"
if [[ "$nats_line" != *"image=${NATS_IMAGE}"* ]] || [[ "$nats_line" != *"tag=${NATS_TAG}"* ]] \
  || [[ "$nats_line" != *"started=${NATS_STARTED}"* ]] || [[ "$nats_line" != *"restart=0"* ]] \
  || [[ "$gov_line" != *"image=${GOV_IMAGE}"* ]]; then
  printf '%s\n' '{"runStatus":"ISOLATED_PROBE_FAIL","measured":true,"reason":"production anchor mismatch after probe"}'
  exit 1
fi

printf '%s\n' '{"runStatus":"ISOLATED_PROBE_PASS","measured":true,"path":"docker compose run lab-pg-restore","negativeExitNonZero":true,"restoreExitCode":0,"restoredRowCount":2,"image":"postgres:16","project":"eaagp-pgrestore-test-20261227","claim":{"notItem182Verified":true,"notProduction":true,"notM4Pass":true,"notAdmission":true}}'
rm -f -- "$ROOT/pw" "$ROOT/restore.env"
