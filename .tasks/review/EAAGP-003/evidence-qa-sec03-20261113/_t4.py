from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\t4-cgate-delivery-report.md")
lines = p.read_text(encoding="utf-8").splitlines()
print(f"total {len(lines)}")
# find §7
for i,l in enumerate(lines,1):
    if "§7" in l or l.startswith("## 7") or l.startswith("# 7") or "MKT-IDEM" in l or l.startswith("## "):
        print(f"{i}:{l}")