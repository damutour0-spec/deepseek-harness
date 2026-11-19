# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\code-and-doc-citations.txt")
lines = p.read_text(encoding="utf-8").splitlines()
# 205-264 decision log + 17:37
for i in range(205, 265):
    print(f"{lines[i-1]}")