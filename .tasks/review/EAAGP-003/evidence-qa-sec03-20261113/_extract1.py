# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
text = p.read_text(encoding="utf-8")
# print first 250 lines (SEC-05 + start of checklist)
lines = text.splitlines()
print(f"TOTAL LINES {len(lines)}")
# find section headers
for i,l in enumerate(lines,1):
    if l.startswith("=====") or l.startswith("NUMSTAT") or l.startswith("RESULT") or l.startswith("  first differing") or l.startswith("  NOT strict") or l.startswith("  older_lines") or l.startswith("bak-sec05") or l.startswith("  added"):
        print(f"{i}:{l}")