import hashlib
from pathlib import Path
base=Path(r"E:\work\deepseek harness")
sb=base/r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113/sandbox-wt"
pairs=[
 r".tasks/review/EAAGP-003/action-registry.json",
 r".tasks/review/EAAGP-003/action-registry.schema.json",
 r".tasks/review/EAAGP-003/permission-matrix.md",
 r".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md",
 r".tasks/review/EAAGP-003/t4-cgate-delivery-report.md",
 r".tasks/review/EAAGP-003/human-decision-checklist.md",
 r".tasks/review/EAAGP-003/task-order.md",
 r".tasks/review/validation/run_validation.py",
 r".tasks/review/cross-domain-joint-review-check.py",
 r".tasks/review/EAAGP-003/manager-design-acceptance-check.py",
 r".tasks/review/EAAGP-004/validation/run_validation.py",
]
for rel in pairs:
    a=base/rel; b=sb/rel
    ha=hashlib.sha256(a.read_bytes()).hexdigest().upper() if a.exists() else 'MISSING'
    hb=hashlib.sha256(b.read_bytes()).hexdigest().upper() if b.exists() else 'MISSING'
    print(f"{'OK' if ha==hb else 'DIFF'} {rel} repo={ha[:16]} sb={hb[:16]}")
print("sandbox-wt root listing", [p.name for p in sb.iterdir()])