from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\semantics-resolve-schema.txt")
lines = p.read_text(encoding="utf-8").splitlines()
# print from SUMMARY or REQUESTED or UNRESOLVED-only and matrix
for i,l in enumerate(lines,1):
    if l.startswith("UNRESOLVED") or l.startswith("OK gateway") or l.startswith("OK task.") or l.startswith("OK sec.") or l.startswith("OK mkt.resource") or l.startswith("OK run.") or "SUMMARY" in l or l.startswith("=====") or l.startswith("  gateway") or l.startswith("  task.") or l.startswith("  sec.") or l.startswith("  mkt.resource") or l.startswith("  auto.") or "mismatch" in l.lower() or l.startswith("matrix") or l.startswith("  dsh.") or "hits=" in l and ("sec." in l or "mkt.listing" in l or "gateway" in l) or l.startswith("hits "):
        print(f"{i}:{l}")