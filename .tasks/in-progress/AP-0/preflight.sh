#!/bin/bash
# AP-0 T-0 preflight. Prints metadata only. Never prints secret values.
# Archived copy: length bucket only, and it does not dump .env.prod key names.
# The 2026-12-04T03:01:11Z run printed the exact length and the key-name list
# to the operator session. Those lines are not kept in preflight-raw.txt.
set -u
echo "=== TIME ==="
date -u +%Y-%m-%dT%H:%M:%SZ
date '+%Y-%m-%d %H:%M:%S %Z'
echo "=== ID ==="
id
echo "=== SUDO ==="
if sudo -n true 2>/tmp/ap0-sudo.err; then
  echo "sudo_n=ok"
else
  echo "sudo_n=fail"
  # error text only; sudo -n does not echo a password
  sed -n '1,5p' /tmp/ap0-sudo.err 2>/dev/null || true
fi
rm -f /tmp/ap0-sudo.err
echo "=== HEALTHCHECK PROC ==="
if pgrep -af 'healthcheck\.sh' >/dev/null 2>&1; then
  echo "healthcheck_running=yes"
  pgrep -af 'healthcheck\.sh' | awk '{print $1, $2}'
else
  echo "healthcheck_running=no"
fi
echo "=== CRONTAB ==="
crontab -l 2>&1 || true
echo "=== HEALTH LOG STAT ==="
if [ -f /opt/eaagp/logs/health.log ]; then
  stat -c 'health_log mtime=%y size=%s' /opt/eaagp/logs/health.log
else
  echo "health_log=missing"
fi
echo "=== DISK ==="
df -h / | awk 'NR==1 || NR==2'
echo "=== ENV STAT ==="
stat -c '%n mode=%a owner=%U:%G size=%s mtime=%y' /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml
echo "=== ENV SHA ==="
sha256sum /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml
echo "=== ENV SHAPE ==="
python3 - <<'PY'
import re
p = "/opt/eaagp/deploy/.env.prod"
text = open(p, encoding="utf-8").read()
lines = text.splitlines()
keys = []
for line in lines:
    m = re.match(r"^([A-Za-z_][A-Za-z0-9_]*)=", line)
    if m:
        keys.append(m.group(1))
pw = [line.split("=", 1)[1] for line in lines if line.startswith("POSTGRES_PASSWORD=")]
print("env_lines", len(lines))
print("key_count", len(keys))
print("postgres_password_lines", len(pw))
print("database_url_in_env", "yes" if "DATABASE_URL" in keys else "no")
if len(pw) == 1:
    v = pw[0]
    # Length bucket only. Do not print the exact length.
    print("pw_len_ge32", "yes" if len(v) >= 32 else "no")
    print("pw_charset", "url_safe_only" if re.fullmatch(r"[A-Za-z0-9_-]+", v) else "has_special")
else:
    print("pw_shape", "unexpected_count")
print("key_count_check", len(keys))
PY
echo "=== DOCKER PS ==="
if docker ps --format '{{.Names}} {{.Status}}' > /tmp/ap0-ps.txt 2>/tmp/ap0-ps.err; then
  grep -E 'deploy-(postgres|governance|nats|caddy)-1' /tmp/ap0-ps.txt || echo "expected_containers_missing"
else
  echo "docker_ps_failed"
  sed -n '1,8p' /tmp/ap0-ps.err
fi
rm -f /tmp/ap0-ps.txt /tmp/ap0-ps.err
echo "=== INSPECT ==="
docker inspect -f 'governance status={{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}}' deploy-governance-1
docker inspect -f 'postgres status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}} restarts={{.RestartCount}} started={{.State.StartedAt}}' deploy-postgres-1
docker inspect -f 'nats status={{.State.Status}} restarts={{.RestartCount}}' deploy-nats-1
docker inspect -f 'caddy status={{.State.Status}} restarts={{.RestartCount}}' deploy-caddy-1
echo "=== ENV KEYS ==="
docker inspect -f '{{json .Config.Env}}' deploy-postgres-1 | python3 -c 'import json,sys; print("postgres_env_keys", sorted(e.split("=",1)[0] for e in json.load(sys.stdin)))'
docker inspect -f '{{json .Config.Env}}' deploy-governance-1 | python3 -c 'import json,sys; print("governance_env_keys", sorted(e.split("=",1)[0] for e in json.load(sys.stdin)))'
echo "=== MOUNTS PORTS NET ==="
docker inspect -f 'postgres_mounts={{json .Mounts}}' deploy-postgres-1
docker inspect -f 'postgres_ports={{json .HostConfig.PortBindings}}' deploy-postgres-1
docker inspect -f 'postgres_mode={{.HostConfig.NetworkMode}} binds={{json .HostConfig.Binds}}' deploy-postgres-1
docker inspect -f 'governance_cmd={{json .Config.Entrypoint}} {{json .Config.Cmd}}' deploy-governance-1
echo "=== HEALTHZ ==="
curl -s -o /dev/null -w 'healthz=%{http_code}\n' --max-time 10 http://127.0.0.1:8080/healthz || echo healthz_curl_failed
curl -s -o /dev/null -w 'audit_events=%{http_code}\n' --max-time 10 http://127.0.0.1:8080/audit/events || echo audit_curl_failed
echo "=== PG BASELINE ==="
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'latest='||filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT 'dbsize='||pg_size_pretty(pg_database_size('mfg_governance'));
SELECT 'sessions='||count(*) FROM pg_stat_activity WHERE datname='mfg_governance';
SELECT 'long_tx='||count(*) FROM pg_stat_activity WHERE datname='mfg_governance' AND state='active' AND now()-query_start > interval '5 min';
SELECT 'lock_waiters='||count(*) FROM pg_stat_activity WHERE wait_event_type='Lock';
SELECT 'tables='||count(*) FROM information_schema.tables WHERE table_schema='public';
SELECT 'pw_hash_fp='||substr(encode(sha256(rolpassword::bytea),'hex'),1,12) FROM pg_authid WHERE rolname='mfg';
SELECT 'role='||rolname||' super='||rolsuper||' login='||rolcanlogin||' validuntil='||COALESCE(rolvaliduntil::text,'empty') FROM pg_roles WHERE rolname='mfg';
SELECT 'login_roles='||count(*) FROM pg_roles WHERE rolcanlogin AND rolname NOT LIKE 'pg_%';
"
echo "=== MARKET ==="
docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c "SELECT 'market_session_rows='||count(*) FROM market_session;" || echo market_session_query_failed
echo "=== PG HBA ==="
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c "SELECT rule_number, type, database, user_name, address, auth_method FROM pg_hba_file_rules ORDER BY rule_number;"
echo "=== ENCRYPTION ==="
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c "SHOW password_encryption;"
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c "SHOW server_version;"
echo "=== G5 ==="
docker image inspect postgres:16 --format 'postgres16={{.Id}}' 
docker exec deploy-governance-1 node -e 'try{require("pg"); console.log("pg_module=ok")}catch(e){console.log("pg_module=FAIL", e.code||""); process.exit(1)}'
echo "=== TOOLS ==="
command -v openssl || echo openssl_missing
command -v python3 || echo python3_missing
command -v expect || echo expect_missing
openssl version
python3 --version
echo "=== BACKUPS ==="
ls -ld /opt/eaagp/backups 2>&1 || true
ls -ld /opt/eaagp/backups/pg-rotation-* 2>&1 || echo no_pg_rotation_backups
echo "=== COMPOSE FILE PRESENT ==="
test -f /opt/eaagp/deploy/docker-compose.prod.yml && echo compose=present || echo compose=missing
test -f /opt/eaagp/deploy/docker-compose.override.yml && echo override=present || echo override=absent
echo "=== END ==="
