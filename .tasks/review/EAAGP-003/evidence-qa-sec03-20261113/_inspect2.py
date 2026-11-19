# -*- coding: utf-8 -*-
from pathlib import Path
base = Path(r"E:\work\deepseek harness")
ev = base/r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113"

for rel in [
    r".tasks/review/validation/run_validation.py",
    r".tasks/review/cross-domain-joint-review-check.py",
    r".tasks/review/EAAGP-003/manager-design-acceptance-check.py",
    r".tasks/review/EAAGP-004/validation/run_validation.py",
]:
    p = base/rel
    lines = p.read_text(encoding="utf-8").splitlines()
    print(f"\n===== {rel} first 50 =====")
    for i,l in enumerate(lines[:50],1):
        print(f"{i}:{l}")

# MGR-SEC-08 in 003 check
p = base/r".tasks/review/EAAGP-003/manager-design-acceptance-check.py"
text = p.read_text(encoding="utf-8")
print("\n===== MGR-SEC / docs mentions in 003 check =====")
for i,l in enumerate(text.splitlines(),1):
    if "SEC-08" in l or "MGR-SEC-08" in l or "docs/" in l or "docs\\" in l or "INFO" in l:
        print(f"{i}:{l}")

# print retirements from previous inspect file
ins = (ev/"scripts-inspect-and-registry-meta.txt").read_text(encoding="utf-8")
# find registry meta
idx = ins.find("===== registry meta")
print("\n===== registry meta + schema excerpt =====")
print(ins[idx:idx+8000])