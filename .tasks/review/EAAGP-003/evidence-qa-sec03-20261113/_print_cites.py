# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\code-and-doc-citations.txt")
text = p.read_text(encoding="utf-8")
# print to a compact key file: 17:37 hits + decision-log slice + checklist 266-331 + task-order 140-176 + code slices headers
lines = text.splitlines()
print("TOTAL", len(lines))
for i,l in enumerate(lines,1):
    if l.startswith("====="):
        print(f"{i}:{l}")