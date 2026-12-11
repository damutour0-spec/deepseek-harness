# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re, json, os

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")
out_lines = []
def P(*a):
    s = " ".join(str(x) for x in a)
    out_lines.append(s)
    print(s)

def sha(p):
    b = Path(p).read_bytes()
    return hashlib.sha256(b).hexdigest().upper(), b, len(b)

# ---- hashes of cited files ----
files = {
    "registry": repo/".tasks/review/EAAGP-003/action-registry.json",
    "proxy": repo/"deploy/egress-proxy/gw-egress-proxy.mjs",
    "gwplan": repo/".tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md",
    "retro": repo/".tasks/review/eaagp-001-003-audit-retro-2026-11-13.md",
    "dlog": repo/".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md",
    "dlog_short": repo/".tasks/review/EAAGP-004-v2/decision-log.md",
}
P("======= CITED FILE HASHES =======")
blobs = {}
texts = {}
for k,p in files.items():
    h,b,n = sha(p)
    blobs[k]=b
    texts[k]=b.decode("utf-8")
    # line count
    t=texts[k]
    ls=t.split("\n")
    if ls and ls[-1]=="": ls=ls[:-1]
    P(f"{k}: sha={h} size={n} lines={len(ls)} path={p}")

claimed = {
    "registry": "077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194",
    "proxy": "0E6DC27CF3C15AB252D417BC535C1AAB09D756053D9C65863DBBA87824C94FF7",
    "gwplan": "FB9E132476399AAAA554D66B5497F2A66E1EDE20DCE88EE625DC84C235F709E9",
    "retro": "233EE01A858FBB80A6AC31C31C02771EF899DED9D8EA1B690E6663CC0091C080",
}
P("======= HASH VS CLAIMED =======")
for k,c in claimed.items():
    h = hashlib.sha256(blobs[k]).hexdigest().upper()
    P(k, "MATCH" if h==c else "DRIFT", "got", h, "claimed", c)

# ---- registry :199 execute in ambiguousAliases ----
P("\n======= REGISTRY inspect =======")
reg_text = texts["registry"]
reg_lines = reg_text.split("\n")
if reg_lines and reg_lines[-1]=="": reg_lines=reg_lines[:-1]
# print 50-70, 140-160, 180-210
for start,end in [(50,70),(140,160),(175,210)]:
    P(f"----- registry L{start}-{end} -----")
    for i in range(start, min(end, len(reg_lines))+1):
        P(f"{i}|{reg_lines[i-1]}")

# parse JSON
reg = json.loads(reg_text)
# find execute in aliases and ambiguousAliases
amb = reg.get("ambiguousAliases") or reg.get("ambiguous_aliases")
# maybe nested
P("top_keys", list(reg.keys()) if isinstance(reg, dict) else type(reg))

def walk_find_execute(obj, path="$"):
    hits=[]
    if isinstance(obj, dict):
        for k,v in obj.items():
            if k=="execute" or (isinstance(v,str) and v=="execute") or (isinstance(k,str) and k=="execute"):
                hits.append((path+"."+str(k), v if not isinstance(v,(dict,list)) else type(v).__name__))
            if k=="aliases" and isinstance(v, list) and "execute" in v:
                hits.append((path+".aliases", v))
            hits += walk_find_execute(v, path+"."+str(k))
    elif isinstance(obj, list):
        for i,v in enumerate(obj):
            if v=="execute":
                hits.append((f"{path}[{i}]", v))
            hits += walk_find_execute(v, f"{path}[{i}]")
    return hits

# more precise
P("\n--- exact 'execute' occurrences in registry text ---")
for i,ln in enumerate(reg_lines,1):
    if re.search(r'"execute"', ln) or re.search(r'\bexecute\b', ln):
        P(f"{i}|{ln}")

# ---- mkt.tool.execute at :150 ----
P("\n======= mkt.tool.execute entry =======")

# ---- policy.ts and governance/src execute scan ----
src = repo/"governance/src"
P("\n======= governance/src walk (incl untracked, skip bak) =======")
# collect files
src_files=[]
for p in src.rglob("*"):
    if not p.is_file():
        continue
    if ".bak-" in p.name or p.suffix in {".bak"} or "bak-" in p.name:
        continue
    src_files.append(p)
P("src_file_count", len(src_files))

# patterns for execute
# We need bare 'execute' as a string literal: 'execute', "execute", `execute`
# Also maybe 'execute' in comments
pat_bare = re.compile(r"""(?:'execute'|"execute"|`execute`)""")
pat_word = re.compile(r"\bexecute\b")
bare_hits=[]
word_hits=[]
mkt_hits=[]
for p in src_files:
    try:
        t = p.read_text(encoding="utf-8")
    except Exception as e:
        # try latin
        try:
            t = p.read_bytes().decode("utf-8", "replace")
        except Exception:
            P("READ_FAIL", p, e)
            continue
    rel = str(p.relative_to(repo)).replace("\\","/")
    for i,ln in enumerate(t.splitlines(),1):
        if pat_bare.search(ln):
            bare_hits.append((rel,i,ln))
        if pat_word.search(ln):
            word_hits.append((rel,i,ln))
        if "mkt.tool.execute" in ln:
            mkt_hits.append((rel,i,ln))

P("\n--- bare string literal execute hits ---")
for rel,i,ln in bare_hits:
    P(f"{rel}:{i}: {ln}")
P("bare_count", len(bare_hits))

P("\n--- word-boundary execute hits (all) ---")
for rel,i,ln in word_hits:
    P(f"{rel}:{i}: {ln}")
P("word_count", len(word_hits))

P("\n--- mkt.tool.execute in src ---")
for rel,i,ln in mkt_hits:
    P(f"{rel}:{i}: {ln}")
P("mkt_count", len(mkt_hits))

# also search governance/test? Task says governance/src. Stick to src.
# also search whole governance except test? Task: "governance/src 中裸 'execute'" and "mkt.tool.execute（registry:150）在 src 内无引用"

(ev/"src-execute-hits.txt").write_text("\n".join(
    ["BARE:"]+[f"{a}:{b}: {c}" for a,b,c in bare_hits]+
    ["","WORD:"]+[f"{a}:{b}: {c}" for a,b,c in word_hits]+
    ["","MKT:"]+[f"{a}:{b}: {c}" for a,b,c in mkt_hits]
)+"\n", encoding="utf-8")

(ev/"verify-part1.txt").write_text("\n".join(out_lines)+"\n", encoding="utf-8")