# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")
dlog = repo/".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md"
b = dlog.read_bytes()
t = b.decode("utf-8")
ls = t.split("\n")
if ls and ls[-1]=="":
    ls = ls[:-1]
print("sha", hashlib.sha256(b).hexdigest().upper(), "lines", len(ls), "size", len(b))

# find section starts
for i,ln in enumerate(ls,1):
    if ln.startswith("#") or ln.startswith("##") or "补记" in ln or "17:32" in ln or "18:11" in ln or "18:14" in ln:
        print(f"MARK {i}|{ln}")

print("\n======= L220-300 =======")
out=[]
for i in range(220, len(ls)+1):
    s=f"{i}|{ls[i-1]}"
    out.append(s)
    print(s)
(ev/"decision-log-L220-end.txt").write_text("\n".join(out)+"\n", encoding="utf-8")

# explicit 18:14 search in whole .tasks/review except evidence/tmp
print("\n======= search 18:14 / 18:11 in review docs (no evidence/sandbox/bak) =======")
root = repo/".tasks/review"
for p in root.rglob("*"):
    if not p.is_file():
        continue
    if any(x in p.as_posix() for x in ("/evidence", "\\evidence", "sandbox", "tmp-tree", ".bak-")):
        continue
    if p.suffix.lower() not in {".md",".txt",".json"}:
        continue
    try:
        txt = p.read_text(encoding="utf-8")
    except Exception:
        continue
    hits = []
    for i,ln in enumerate(txt.splitlines(),1):
        if "18:14" in ln or "18:11" in ln:
            hits.append(f"{i}|{ln}")
    if hits:
        rel = str(p.relative_to(repo)).replace("\\","/")
        print(f"FILE {rel}")
        for h in hits:
            print(" ", h)