#!/bin/bash
# PG-PREP T-0 read-only collector. Prints hashes, counts, modes, and timestamps only.
# Does not print .env.prod or any secret value, and does not modify the host.
set -u
ENV=/opt/eaagp/deploy/.env.prod
HC=/opt/eaagp/deploy/healthcheck.sh
LOG=/opt/eaagp/logs/health.log
EXPECT=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2

echo "=== META ==="
echo "collector=pg-prep-t0-readonly"
date -Is
date -u -Is
echo "hostname=$(hostname)"
echo "whoami=$(whoami)"
id
echo "local_hm=$(date +%H:%M:%S) tz=$(date +%Z)"
HOUR=$(date +%H)
if [ "$HOUR" = "09" ]; then
  echo "WINDOW_VS_0900=INSIDE_09_HOUR"
else
  echo "WINDOW_VS_0900=OUTSIDE_09_HOUR"
fi

echo "=== T0 ENV START ==="
if [ ! -f "$ENV" ]; then
  echo "ENV_PRESENT=no"
  exit 0
fi
echo "ENV_PRESENT=yes"
sha256sum "$ENV"
ACTUAL=$(sha256sum "$ENV" | awk '{print $1}')
LINES=$(wc -l < "$ENV" | tr -d ' ')
echo "sha256=$ACTUAL"
echo "lines=$LINES"
echo "expect_sha=$EXPECT"
echo "expect_lines=46"
if [ "$ACTUAL" = "$EXPECT" ]; then echo "SHA_MATCH=yes"; else echo "SHA_MATCH=no"; fi
if [ "$LINES" = "46" ]; then echo "LINE_MATCH=yes"; else echo "LINE_MATCH=no"; fi
echo -n "POSTGRES_PASSWORD_LINES="
grep -cE '^POSTGRES_PASSWORD=' "$ENV" || true
echo -n "DATABASE_URL_LINES="
grep -cE '^DATABASE_URL=' "$ENV" || true
echo -n "MARKET_LINES="
grep -cE '^MARKET_' "$ENV" || true
echo -n "KEY_LINES="
grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$ENV" || true
if [ -r "$ENV" ]; then echo "COCOMAO_CAN_READ=yes"; else echo "COCOMAO_CAN_READ=no"; fi

echo "=== STAT ==="
stat "$ENV"
stat -c 'mode=%a owner=%U:%G uid=%u gid=%g size=%s inode=%i mtime=%y ctime=%z atime=%x mtime_sec=%Y ctime_sec=%Z' "$ENV"
python3 - <<'PY'
import os
p = "/opt/eaagp/deploy/.env.prod"
s = os.stat(p)
print(f"mtime_ns={s.st_mtime_ns}")
print(f"ctime_ns={s.st_ctime_ns}")
print(f"atime_ns={s.st_atime_ns}")
print(f"mode_oct={oct(s.st_mode & 0o777)}")
print(f"uid={s.st_uid} gid={s.st_gid} size={s.st_size}")
PY
echo "=== PATH MODE ==="
ls -ld /opt /opt/eaagp /opt/eaagp/deploy "$ENV"
getfacl -p "$ENV" 2>/dev/null || echo "getfacl=unavailable"

echo "=== CRON ==="
echo "--- cocomao crontab ---"
crontab -l 2>&1 || true
echo "--- cron.d names ---"
ls -la /etc/cron.d 2>&1 || true
echo "--- healthcheck mentions in system cron ---"
grep -nH healthcheck /etc/crontab /etc/cron.d/* 2>/dev/null || echo "system_cron_healthcheck=none_or_unreadable"

echo "=== HEALTHCHECK FILE ==="
if [ -f "$HC" ]; then
  sha256sum "$HC"
  stat -c 'mode=%a owner=%U:%G size=%s mtime=%y ctime=%z name=%n' "$HC"
  echo -n "ENV_FILE_REFS="
  grep -cF -- '--env-file' "$HC" || true
  echo -n "PSQL_OR_PASSWORD_REFS="
  grep -cE 'psql|POSTGRES_PASSWORD|DATABASE_URL' "$HC" || true
else
  echo "HEALTHCHECK_PRESENT=no"
fi

echo "=== HEALTHCHECK RUNNING ==="
ps -eo user,pid,lstart,cmd | grep -F healthcheck | grep -v grep || echo "healthcheck_process=none"
ps -eo user,pid,lstart,cmd | grep -E '[c]ron' || echo "cron_process=none"
if [ -f "$LOG" ]; then
  stat -c 'healthlog mode=%a owner=%U:%G size=%s mtime=%y ctime=%z' "$LOG"
  SZ1=$(stat -c %s "$LOG")
  sleep 2
  SZ2=$(stat -c %s "$LOG")
  echo "healthlog_size_before=$SZ1"
  echo "healthlog_size_after=$SZ2"
  if [ "$SZ1" = "$SZ2" ]; then echo "healthlog_growing=no"; else echo "healthlog_growing=yes"; fi
  echo "--- health.log tail ---"
  tail -n 40 "$LOG"
else
  echo "healthlog=missing"
fi

echo "=== V2 BASELINE CMP ==="
V2=/opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z
if [ -f "$V2" ]; then
  sha256sum "$V2"
  stat -c 'mode=%a owner=%U:%G size=%s mtime=%y ctime=%z name=%n' "$V2"
  if cmp -s "$ENV" "$V2"; then echo "BYTE_IDENTICAL_TO_V2_BASELINE=true"; else echo "BYTE_IDENTICAL_TO_V2_BASELINE=false"; fi
  echo "--- window log safe lines ---"
  grep -E 'BYTE_IDENTICAL|044eb636|cp |sha256|lines=|MARKET_' /opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014504Z.log 2>/dev/null | head -n 40 || echo "window_log_grep=none"
else
  echo "V2_BASELINE_PRESENT=no"
fi

echo "=== BACKUPS INVENTORY ==="
ls -ld /opt/eaagp/backups 2>&1 || true
find /opt/eaagp/backups -maxdepth 3 \( -type d -o -type f \) -printf '%M %u:%g %s %TY-%Tm-%TdT%TH:%TM:%TS %p\n' 2>&1 || true

echo "=== D3 NAME SCAN ==="
find /opt/eaagp/backups /opt/eaagp/evidence -maxdepth 3 \( -iname '*d3*' -o -iname '*tenant-config*' -o -iname '*pg-rotation*' \) -printf '%M %u:%g %s %p\n' 2>&1 || true

verify_dir() {
  dir="$1"
  echo "=== VERIFY $dir ==="
  if [ ! -d "$dir" ]; then
    echo "DIR_PRESENT=no"
    return
  fi
  echo "DIR_PRESENT=yes"
  if [ -r "$dir" ]; then echo "DIR_READABLE=yes"; else echo "DIR_READABLE=no"; fi
  ls -la "$dir" 2>&1 || true
  if [ -f "$dir/SHA256SUMS" ]; then
    echo "--- sha256sum -c SHA256SUMS ---"
    (cd "$dir" && sha256sum -c SHA256SUMS) 2>&1 || true
  else
    echo "SHA256SUMS=absent"
  fi
  if [ -f "$dir/dump.sha256" ]; then
    echo "--- sha256sum -c dump.sha256 ---"
    (cd "$dir" && sha256sum -c dump.sha256) 2>&1 || true
  fi
  for f in "$dir"/*.dump; do
    if [ -f "$f" ]; then
      echo -n "magic $(basename "$f")="
      head -c 5 "$f"; echo
      stat -c 'mode=%a owner=%U:%G size=%s mtime=%y name=%n' "$f"
      sha256sum "$f"
    fi
  done
  if [ -f "$dir/toc.txt" ]; then
    echo "TOC_LINES=$(wc -l < "$dir/toc.txt" | tr -d ' ')"
  else
    echo "TOC_FILE=absent"
  fi
}

verify_dir /opt/eaagp/backups/ap1-b0-20261202T045549Z
verify_dir /opt/eaagp/backups/ap1-b1-20261202T055745Z

echo "=== R1 R2 EVIDENCE FILES ==="
EV=/opt/eaagp/evidence/ap-1-window/20261202T055745Z
if [ -d "$EV" ]; then
  ls -la "$EV" 2>&1 || true
  for f in b1-r2.txt b1-r2-output.log r2-restore.log evidence-inventory.txt post-window-recheck.txt; do
    if [ -f "$EV/$f" ]; then
      sha256sum "$EV/$f"
      stat -c 'mode=%a owner=%U:%G size=%s mtime=%y name=%n' "$EV/$f"
    else
      echo "MISSING $EV/$f"
    fi
  done
  echo "--- b1-r2 safe lines ---"
  grep -E 'rc=|PASS|FAIL|warning|error|sha256|PGDMP|migration|removed|tenant_config|RESULT' "$EV/b1-r2.txt" 2>/dev/null | head -n 60 || true
  echo "--- r2-restore warning/error counts ---"
  if [ -f "$EV/r2-restore.log" ]; then
    echo -n "restore_warning_lines="
    grep -ci warning "$EV/r2-restore.log" || true
    echo -n "restore_error_lines="
    grep -ci error "$EV/r2-restore.log" || true
  fi
else
  echo "AP1_EVIDENCE_DIR=absent"
fi

echo "=== T0 ENV END ==="
END=$(sha256sum "$ENV" | awk '{print $1}')
echo "sha256_end=$END"
if [ "$END" = "$ACTUAL" ]; then echo "SHA_STABLE_DURING_COLLECT=yes"; else echo "SHA_STABLE_DURING_COLLECT=no"; fi
echo "COLLECTOR_DONE=yes"
