# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")

def lines_of(p):
    b = Path(p).read_bytes()
    t = b.decode("utf-8")
    ls = t.split("\n")
    if ls and ls[-1]=="":
        ls = ls[:-1]
    return ls, hashlib.sha256(b).hexdigest().upper(), len(b)

plan = repo/".tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md"
pl, ph, pn = lines_of(plan)
print("======= GW plan L78, L90, L136, L173-196 =======")
for i in [78,90,136]:
    if i<=len(pl):
        print(f"{i}|{pl[i-1]}")
print("---")
for i in range(173, min(len(pl)+1, 197)):
    print(f"{i}|{pl[i-1]}")

# save 8.2 block
(ev/"gw-d15-s8.2.txt").write_text("\n".join(f"{i}|{pl[i-1]}" for i in range(173, min(len(pl)+1,197)))+"\n", encoding="utf-8")

dlog = repo/".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md"
dl, dh, dn = lines_of(dlog)
print("\n======= decision-log", dh, "size", dn, "lines", len(dl), "=======")
keys = re.compile(r"18:11|18:14|18:03|17:32|17:37|17:47|ambiguousAliases|\bexecute\b|GW_EGRESS|有条件接受|mkt\.tool\.execute|SEC-05|D-15|S6")
hits=[]
for i,ln in enumerate(dl,1):
    if keys.search(ln):
        hits.append(i)
        print(f"HIT {i}|{ln}")
print("hit_count", len(hits))

# also 18:xx times more broadly
print("\n--- all time-like stamps ---")
for i,ln in enumerate(dl,1):
    if re.search(r"1[7-9]:\d{2}", ln) or re.search(r"18[:：]\d{2}", ln):
        print(f"TIME {i}|{ln}")

print("\n----- last 80 lines -----")
start = max(1, len(dl)-79)
block=[]
for i in range(start, len(dl)+1):
    block.append(f"{i}|{dl[i-1]}")
    print(f"{i}|{dl[i-1]}")
(ev/"decision-log-tail.txt").write_text("\n".join(block)+"\n", encoding="utf-8")
(ev/"decision-log-meta.txt").write_text(f"sha={dh}\nsize={dn}\nlines={len(dl)}\n", encoding="utf-8")

# short log times
dshort = repo/".tasks/review/EAAGP-004-v2/decision-log.md"
sl, sh, sn = lines_of(dshort)
print("\n======= short decision-log.md", sh, "lines", len(sl), "=======")
for i,ln in enumerate(sl,1):
    if re.search(r"18:11|18:14|17:37|17:47|SEC-05|execute|GW_EGRESS", ln):
        print(f"{i}|{ln}")

# any other decision logs in review (not evidence/tmp)
print("\n======= other decision-log files in .tasks/review (exclude evidence/sandbox) =======")
root = repo/".tasks/review"
for p in root.rglob("*decision-log*"):
    if not p.is_file():
        continue
    if any(x in p.as_posix() for x in ("evidence", "sandbox", "tmp-tree", ".bak-")):
        continue
    print(p.relative_to(repo), p.stat().st_size)