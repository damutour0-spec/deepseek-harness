# -*- coding: utf-8 -*-
from pathlib import Path
import re

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")
dlog = repo/".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md"
ls = dlog.read_text(encoding="utf-8").split("\n")
if ls and ls[-1]=="": ls=ls[:-1]
print("======= L231-248 =======")
for i in range(231, 249):
    print(f"{i}|{ls[i-1]}")
print("\n======= L291-300 =======")
for i in range(291, 301):
    print(f"{i}|{ls[i-1]}")

# search 17:37 line
print("\n======= 17:37 context =======")
for i,ln in enumerate(ls,1):
    if "17:37" in ln or "retirements" in ln:
        print(f"{i}|{ln}")

# search for GW card about proxy logs
print("\n======= search open-card / 开卡 / egress log fields in .tasks/review (no evidence) =======")
root = repo/".tasks/review"
pats = re.compile(r"开卡|tenant.*principal.*requestId|代理日志.*(tenant|principal)|TC-GW-.*EGRESS|补齐代理日志", re.I)
for p in root.rglob("*"):
    if not p.is_file(): continue
    if any(x in p.as_posix() for x in ("/evidence", "\\evidence", "sandbox", "tmp-tree", ".bak-")): continue
    if p.suffix.lower() not in {".md",".txt"}: continue
    try:
        txt = p.read_text(encoding="utf-8")
    except Exception:
        continue
    hits=[]
    for i,ln in enumerate(txt.splitlines(),1):
        if pats.search(ln) and ("egress" in ln.lower() or "代理日志" in ln or "开卡" in ln or "GW_EGRESS" in ln):
            hits.append(f"{i}|{ln[:240]}")
    if hits:
        print("FILE", str(p.relative_to(repo)).replace("\\","/"))
        for h in hits[:20]:
            print(" ", h)