# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gwp102-and-gateway.txt")
lines = p.read_text(encoding="utf-8").splitlines()
print("TOTAL", len(lines))
for i,l in enumerate(lines,1):
    if l.startswith("=====") or l.startswith("NUMSTAT") or l.startswith("  RESULT") or l.startswith("  added") or l.startswith("bak-") or l.startswith(".tasks") or l.startswith("governance") or l.startswith("SHA") or l.startswith("starts") or l.startswith("lines=") or l.startswith("split") or l.startswith("  NOT"):
        print(f"{i}:{l}")