# -*- coding: utf-8 -*-
from pathlib import Path
logdir = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\script-logs")
for name in ["wt-validation-all.stdout.log","wt-mgr-sec-003.stdout.log","wt-mgr-sec-003.stderr.log","wt-validation-004.stdout.log","wt-validation-004.stderr.log","wt-cross-domain.stdout.log"]:
    p=logdir/name
    print(f"\n======== {name} exists={p.exists()} size={p.stat().st_size if p.exists() else 0} ========")
    if not p.exists():
        continue
    lines=p.read_text(encoding="utf-8", errors="replace").splitlines()
    print(f"lines={len(lines)}")
    # for validation-all print EAAGP-003 section and summaries
    if "validation-all" in name:
        for i,l in enumerate(lines,1):
            if l.startswith("EAAGP-") or l.startswith("  PASS SEC") or l.startswith("  FAIL") or "SEC-19" in l or "overall=" in l or "schema=" in l:
                print(f"{i}:{l}")
    else:
        for l in lines:
            print(l[:400])

gw=Path(r"E:\work\deepseek harness\governance\src\gateway.ts").read_text(encoding="utf-8").splitlines()
print("\n======= L258-273 =======")
for i in range(258,274):
    print(f"{i}:{gw[i-1]}")

# matrix 59 and 313
pm=Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\permission-matrix.md").read_text(encoding="utf-8").splitlines()
print("\n======= matrix L59 and nearby / L313 =======")
for i in range(54,66):
    print(f"{i}:{pm[i-1]}")
print("---")
for i in range(308,316):
    print(f"{i}:{pm[i-1]}")

# wt vs head MGR-SEC-08 broken count
import json,re
def broken_count(log):
    t=Path(log).read_text(encoding="utf-8", errors="replace")
    m=re.search(r"checkedLinks': (\d+)", t)
    # count broken items roughly
    return t