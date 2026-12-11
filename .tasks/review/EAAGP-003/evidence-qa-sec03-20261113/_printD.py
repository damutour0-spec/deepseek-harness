# -*- coding: utf-8 -*-
from pathlib import Path
# citations: code slices + checklist 260-331 + task-order 140-176
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\code-and-doc-citations.txt")
lines = p.read_text(encoding="utf-8").splitlines()
print("======= CODE fleet/state/review =======")
for i in range(1, 205):
    print(lines[i-1])