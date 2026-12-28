#!/usr/bin/env bash
# ============================================================================
# Wave 4 W4-B Local Post-Export Integrity & Redaction Verification
# ============================================================================
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EVIDENCE_DIR="${1:-}"
if [[ -z "$EVIDENCE_DIR" || ! -d "$EVIDENCE_DIR" ]]; then
  echo "Usage: bash w4b-local-redaction-scan.sh <extracted-local-evidence-dir>" >&2
  exit 2
fi

echo "=== [1/3] Verifying inner SHA256SUMS.txt ==="
( cd "$EVIDENCE_DIR" && sha256sum -c SHA256SUMS.txt )

echo "=== [2/3] Running local post-export redaction scan ==="
node "$SCRIPT_DIR/scripts/w4b-redaction-scan.mjs" \
  --dir "$EVIDENCE_DIR" \
  --scope local-post-export \
  --out-json "$EVIDENCE_DIR/local-redaction-scan.json" \
  --out-txt "$EVIDENCE_DIR/local-redaction-scan.txt"

echo "=== [3/3] Checking witness status remains PENDING ==="
node -e '
  const fs = require("node:fs");
  const w = JSON.parse(fs.readFileSync(process.argv[1] + "/operator-witness.json", "utf8"));
  if (w.status !== "PENDING" || w.verdict !== "PENDING") {
    console.error("FATAL: operator-witness.json must remain PENDING before A/C signoff");
    process.exit(1);
  }
  console.log("operator-witness.json verified PENDING");
' "$EVIDENCE_DIR"
