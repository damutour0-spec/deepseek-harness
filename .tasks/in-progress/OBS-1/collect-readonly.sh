#!/bin/bash
# OBS-1 readonly production check. Prints fingerprints and log markers only.
# Does not print env values, secrets, or shell history.
set -u
echo "=== WHEN ==="
date -u +%Y-%m-%dT%H:%M:%SZ
echo "host=$(hostname) user=$(whoami) tz=$(date +%z)"

echo "=== ENV.PROD FINGERPRINT ==="
stat -c 'path=%n inode=%i mode=%a owner=%U:%G size=%s mtime=%y ctime=%z birth=%w' /opt/eaagp/deploy/.env.prod
echo "SHA=$(sha256sum /opt/eaagp/deploy/.env.prod | awk '{print $1}')"
echo "LINES=$(wc -l < /opt/eaagp/deploy/.env.prod | tr -d ' ')"
echo "KEYS=$(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' /opt/eaagp/deploy/.env.prod || true)"
echo "MARKET=$(grep -c '^MARKET_' /opt/eaagp/deploy/.env.prod || true)"
echo "PG_PASSWORD_LINES=$(grep -cE '^POSTGRES_PASSWORD=' /opt/eaagp/deploy/.env.prod || true)"
echo "DATABASE_URL_LINES=$(grep -cE '^DATABASE_URL=' /opt/eaagp/deploy/.env.prod || true)"

echo "=== V2 BASELINE BACKUP ==="
B=/opt/eaagp/evidence/p1-ba-kd-v2/env.prod.baseline-20261201T014504Z
if [ -f "$B" ]; then
  stat -c 'path=%n inode=%i mode=%a owner=%U:%G size=%s mtime=%y ctime=%z birth=%w' "$B"
  echo "BACKUP_SHA=$(sha256sum "$B" | awk '{print $1}')"
  if cmp -s /opt/eaagp/deploy/.env.prod "$B"; then echo BYTE_IDENTICAL_TO_V2_BASELINE=true; else echo BYTE_IDENTICAL_TO_V2_BASELINE=false; fi
else
  echo "MISSING $B"
fi

echo "=== EVIDENCE DIR LISTING ==="
ls -l --time-style=full-iso /opt/eaagp/evidence/p1-ba-kd-v2/ 2>/dev/null | awk '{print $1,$3,$4,$5,$6,$7,$9}'

echo "=== WINDOW LOG MARKERS 014504 ==="
LOG=/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014504Z.log
if [ -f "$LOG" ]; then
  stat -c 'path=%n size=%s mtime=%y' "$LOG"
  grep -E 'window\.start|backup=|open\.append|open\.health|probe\.exit|window\.done|close\.start|close\.verify env_sha|close\.BYTE|close\.write_probe|window\.summary' "$LOG" \
    | grep -vE 'PASSWORD|SECRET|TOKEN|PRIVATE|KEY=' || true
else
  echo "MISSING $LOG"
fi

echo "=== FAILED WINDOW LOG MARKERS 014434 ==="
F=/opt/eaagp/evidence/p1-ba-kd-v2/window-20261201T014434Z.log
if [ -f "$F" ]; then
  stat -c 'path=%n size=%s mtime=%y' "$F"
  grep -E 'window\.start|preflight|backup|open\.append|close\.|FAIL|refusing|summary' "$F" \
    | grep -vE 'PASSWORD|SECRET|TOKEN|PRIVATE|KEY=' || true
else
  echo "MISSING $F"
fi

echo "=== GOVERNANCE CONTAINER / IMAGE ==="
docker inspect -f 'name={{.Name}} image={{.Image}} container_created={{.Created}} started={{.State.StartedAt}} finished={{.State.FinishedAt}} status={{.State.Status}} restarts={{.RestartCount}}' deploy-governance-1
IMG=$(docker inspect -f '{{.Image}}' deploy-governance-1)
docker image inspect -f 'image_id={{.Id}} image_created={{.Created}}' "$IMG"

echo "=== ENV BAK FINGERPRINTS ==="
shopt -s nullglob
for f in /opt/eaagp/deploy/.env.prod.bak-* /opt/eaagp/deploy/.env.prod.bak.*; do
  [ -f "$f" ] || continue
  stat -c 'path=%n mode=%a owner=%U:%G size=%s mtime=%y' "$f"
  echo "SHA12=$(sha256sum "$f" | awk '{print substr($1,1,12)}')"
done

echo "=== FOUR-EYE BACKUP FINGERPRINT ==="
FB=/opt/eaagp/deploy/.env.prod.bak-four-eye-window-20261202T023917Z
if [ -f "$FB" ]; then
  stat -c 'path=%n mode=%a owner=%U:%G size=%s mtime=%y ctime=%z' "$FB"
  echo "SHA=$(sha256sum "$FB" | awk '{print $1}')"
  if cmp -s /opt/eaagp/deploy/.env.prod "$FB"; then echo BYTE_IDENTICAL_TO_FOUR_EYE_BAK=true; else echo BYTE_IDENTICAL_TO_FOUR_EYE_BAK=false; fi
else
  echo "MISSING $FB"
fi

echo "=== FOUR-EYE CLOSE FILE STAT ==="
FC=/opt/eaagp/evidence/four-eye-real-acceptance/20261202T023917Z/07-window-close.txt
if [ -f "$FC" ]; then
  stat -c 'path=%n size=%s mtime=%y' "$FC"
else
  echo "MISSING $FC"
fi

echo "=== SSH ACCEPTED AROUND 01:40-01:55Z (no history) ==="
journalctl --since '2026-12-01 01:40:00 UTC' --until '2026-12-01 01:55:00 UTC' -u ssh -o short-iso --no-pager 2>&1 \
  | grep -E 'Accepted|Disconnected|session opened|session closed' \
  | head -40 || true

echo "=== DONE ==="
