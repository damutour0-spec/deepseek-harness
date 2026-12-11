# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
lines = p.read_text(encoding="utf-8").splitlines()
# write focused slices to separate files
ev = p.parent

def dump(name, a, b):
    dest = ev / name
    chunk = "\n".join(f"{i}:{lines[i-1]}" for i in range(a, min(b,len(lines))+1))
    dest.write_text(chunk+"\n", encoding="utf-8")
    print(f"WROTE {dest.name} {a}-{min(b,len(lines))}")

dump("slice-checklist-added.txt", 90, 342)
dump("slice-mojibake.txt", 343, 425)
dump("slice-taskorder-added.txt", 497, 556)
dump("slice-registry-sem.txt", 831, 1183)
dump("slice-sec05-added.txt", 1, 55)
print("done")