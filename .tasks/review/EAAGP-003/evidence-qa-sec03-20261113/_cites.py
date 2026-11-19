# -*- coding: utf-8 -*-
from pathlib import Path
base = Path(r"E:\work\deepseek harness")
ev = base/r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113"
buf = []
def show(path, a, b, title=None):
    p = base/path
    lines = p.read_text(encoding="utf-8").splitlines()
    buf.append(f"\n===== {path} L{a}-{b} (total {len(lines)}) =====")
    for i in range(a, min(b,len(lines))+1):
        buf.append(f"{i}:{lines[i-1]}")

show(r"governance/src/fleet-v1.ts", 510, 575)
show(r"governance/src/task-run-state.ts", 1, 80)
show(r"governance/src/task-run-review.ts", 470, 520)
# decision log around 270-289
show(r".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md", 250, 289)
# search 17:37
dl = (base/r".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md").read_text(encoding="utf-8")
buf.append("\n===== decision-log mentions of 17:37 / SEC-05 / auth.permissions =====")
for i,l in enumerate(dl.splitlines(),1):
    if "17:37" in l or "SEC-05" in l or "auth.permissions" in l or "tenant-gateway-admin" in l:
        buf.append(f"{i}:{l}")

# search all review docs for 17:37
buf.append("\n===== files mentioning 17:37 =====")
root = base/".tasks/review"
for p in root.rglob("*"):
    if not p.is_file():
        continue
    if p.suffix.lower() not in {".md",".txt",".json"}:
        continue
    if "evidence" in p.parts or "node_modules" in p.parts:
        continue
    try:
        text = p.read_text(encoding="utf-8")
    except Exception:
        continue
    if "17:37" in text or "17:37" in text.replace("：", ":"):
        rel = p.relative_to(base)
        hits = [f"  {i}:{l}" for i,l in enumerate(text.splitlines(),1) if "17:37" in l]
        buf.append(f"{rel}:")
        buf.extend(hits[:20])

# checklist 260-280 and 265-282 for "只适用 SP3"
show(r".tasks/review/EAAGP-003/human-decision-checklist.md", 260, 331)
show(r".tasks/review/EAAGP-003/task-order.md", 140, 176)

dest = ev/"code-and-doc-citations.txt"
dest.write_text("\n".join(buf)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(buf))