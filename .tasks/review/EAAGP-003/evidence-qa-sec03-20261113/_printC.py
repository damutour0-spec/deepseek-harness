# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
lines = p.read_text(encoding="utf-8").splitlines()
print("======= ANALYSIS 123-180 (更正注二 + D-20 start) =======")
for i in range(123, 181):
    print(f"{i}:{lines[i-1]}")
print("\n======= MOJIBAKE 343-425 =======")
for i in range(343, min(426, len(lines)+1)):
    print(f"{i}:{lines[i-1]}")