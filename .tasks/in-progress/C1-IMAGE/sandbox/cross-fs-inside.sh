#!/usr/bin/env bash
# Sandbox-only. Runs inside a container with two mounts so rename is not atomic.
set -euo pipefail

EAAGP=/sandbox/eaagp
OTHER=/sandbox/other
d1=$(stat -c %d "$EAAGP")
d2=$(stat -c %d "$OTHER")
echo "DEV_EAAGP=$d1"
echo "DEV_OTHER=$d2"
if [ "$d1" = "$d2" ]; then
  echo "CROSS_FS_FIXTURE_INVALID"
  exit 2
fi

new="$OTHER/srcbuild"
rm -rf "$new"
mkdir -p "$new/governance/src/runtime-identity" "$new/governance/db"
printf '%s\n' 'FROM node:22-slim' 'WORKDIR /app' > "$new/governance/Dockerfile"
printf '%s\n' '{"name":"c1v3lab","private":true}' > "$new/governance/package.json"
printf '%s\n' 'export const marker = "c1-56a231b";' > "$new/governance/src/runtime-identity/audience-registry.ts"
printf '%s\n' keep > "$new/governance/db/.gitkeep"
printf '%s\n' 'c1-56a231b' > "$new/governance/marker.txt"
printf '%s\n' 'console.log("new");' > "$new/governance/server.js"

archive="$OTHER/new.tar"
tar -C "$new" -cf "$archive" governance
expected=$(sha256sum "$archive" | cut -d' ' -f1 | tr -d '\r')
echo "ARCHIVE_SHA256=$expected"

export C1_SANDBOX=1
export EAAGP_ROOT="$EAAGP"
export STAGING_PARENT="$OTHER"
export ARCHIVE="$archive"
export EXPECTED_SHA256="$expected"
export STAMP=crossfs
export EVID="$EAAGP/evidence/c1-image-crossfs"
bash /scripts/switch-source-two-phase.sh
