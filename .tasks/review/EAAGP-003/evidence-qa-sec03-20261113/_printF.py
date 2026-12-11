# -*- coding: utf-8 -*-
from pathlib import Path
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113")
lines = (ev/"static-analysis.txt").read_text(encoding="utf-8").splitlines()
print("======= REGISTRY SEMANTICS 932-1160 =======")
for i in range(932, 1161):
    print(f"{i}:{lines[i-1]}")