# -*- coding: utf-8 -*-
import hashlib, json, os, re, subprocess, sys
from pathlib import Path

BASE = Path(r"E:\work\deepseek harness")
EV = BASE / r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113"
OUT = EV / "static-analysis.txt"
chk = BASE / r".tasks\review\EAAGP-003"

def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest().upper()

def read_bytes(p):
    return Path(p).read_bytes()

def file_attrs(p):
    b = Path(p).read_bytes()
    bom = b.startswith(b"\xef\xbb\xbf")
    crlf = b.count(b"\r\n")
    lf = b.count(b"\n") - crlf
    cr = b.count(b"\r") - crlf
    if crlf and not lf and not cr:
        style = "CRLF"
    elif lf and not crlf and not cr:
        style = "LF"
    elif crlf and lf:
        style = "MIXED-CRLF+LF"
    elif cr:
        style = "HAS-CR"
    else:
        style = "NO-NL"
    try:
        b.decode("utf-8")
        inv = False
    except UnicodeDecodeError:
        inv = True
    lines = b.count(b"\n")
    if b and not b.endswith(b"\n"):
        lines += 1
    return dict(sha=sha256_bytes(b), size=len(b), bom=bom, style=style, crlf=crlf, lf=lf, cr=cr, invalid=inv, lines=lines)

def lines_raw(data):
    parts = re.split(b"(?<=\n)", data)
    if parts and parts[-1] == b"":
        parts = parts[:-1]
    return parts

def decode_line(b):
    if b.endswith(b"\r\n"):
        body, ending = b[:-2], "CRLF"
    elif b.endswith(b"\n"):
        body, ending = b[:-1], "LF"
    else:
        body, ending = b, "NONE"
    invalid = False
    try:
        s = body.decode("utf-8")
    except UnicodeDecodeError:
        invalid = True
        s = body.decode("utf-8", errors="replace")
    return ending, invalid, s, body

buf = []
def pr(*a):
    buf.append(" ".join(str(x) for x in a))

def compare_prefix(name, older, newer):
    a, b = read_bytes(older), read_bytes(newer)
    pr(f"\n===== PREFIX CHECK: {name} =====")
    pr(f"  older size={len(a)} sha={sha256_bytes(a)}")
    pr(f"  newer size={len(b)} sha={sha256_bytes(b)}")
    if b.startswith(a):
        pr("  RESULT: STRICT APPEND")
        pr(f"  suffix bytes={len(b)-len(a)}")
        return "APPEND", a, b
    n = min(len(a), len(b))
    i = 0
    while i < n and a[i] == b[i]:
        i += 1
    pr(f"  NOT strict append. common_prefix_bytes={i} older_tail={len(a)-i} newer_tail={len(b)-i}")
    la, lb = lines_raw(a), lines_raw(b)
    pr(f"  older_lines={len(la)} newer_lines={len(lb)}")
    first_diff = None
    for j in range(min(len(la), len(lb))):
        if la[j] != lb[j]:
            first_diff = j
            break
    if first_diff is None:
        if len(lb) >= len(la):
            pr("  LINE-APPEND: all older lines identical")
            return "LINE-APPEND", a, b
        pr("  LINE-TRUNCATE")
        return "TRUNCATE", a, b
    pr(f"  first differing line 1-based={first_diff+1}")
    e1, inv1, s1, body1 = decode_line(la[first_diff])
    e2, inv2, s2, body2 = decode_line(lb[first_diff])
    pr(f"  older[{first_diff+1}] {e1} inv={inv1} {s1!r}")
    pr(f"  newer[{first_diff+1}] {e2} inv={inv2} {s2!r}")
    # insertion? remainder of older in newer?
    return "MODIFIED", a, b

def added_lines(older, newer):
    la, lb = lines_raw(read_bytes(older)), lines_raw(read_bytes(newer))
    if len(lb) >= len(la) and all(la[i] == lb[i] for i in range(len(la))):
        return [(len(la) + 1 + k, lb[len(la) + k]) for k in range(len(lb) - len(la))]
    return None

def dump_tail(label, path, start):
    ls = lines_raw(read_bytes(path))
    pr(f"\n----- {label} L{start}-{len(ls)} total={len(ls)} -----")
    for i, line in enumerate(ls, 1):
        if i < start:
            continue
        ending, invalid, s, body = decode_line(line)
        flags = [ending]
        if invalid:
            flags.append("INVALID_UTF8")
        if "\ufffd" in s:
            flags.append("REPLACEMENT")
        pr(f"  L{i} [{' '.join(flags)}] {s}")

def git_numstat(a, b):
    r = subprocess.run(
        ["git", "-c", "core.autocrlf=false", "diff", "--no-index", "--numstat", "--", str(a), str(b)],
        cwd=str(BASE), capture_output=True,
    )
    return (r.stdout or b"").decode("utf-8", "replace").strip()

def git_diff(a, b, outname, u=20):
    r = subprocess.run(
        ["git", "-c", "core.autocrlf=false", "diff", "--no-index", f"-U{u}", "--", str(a), str(b)],
        cwd=str(BASE), capture_output=True,
    )
    s = (r.stdout or b"").decode("utf-8", "replace")
    (EV / outname).write_text(s, encoding="utf-8")
    return s

# ---- SEC-05 attrs ----
pr("========== SEC-05 FILE ATTRS ==========")
sec05_files = [
    chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05",
    chk / "sec-03-reconcile-2026-11-13.md",
    chk / "permission-matrix.md.bak-20261113-sec05",
    chk / "permission-matrix.md",
]
for pth in sec05_files:
    a = file_attrs(pth)
    pr(f"{pth.name}: SHA256={a['sha']} Size={a['size']} BOM={a['bom']} Style={a['style']} CRLF={a['crlf']} LF={a['lf']} CR={a['cr']} InvalidUTF8={a['invalid']} Lines={a['lines']}")

pr("\n========== SEC-05 NUMSTAT / PREFIX ==========")
pairs = [
    ("reconcile bak-sec05 -> current", chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05", chk / "sec-03-reconcile-2026-11-13.md"),
    ("perm-matrix bak-sec05 -> current", chk / "permission-matrix.md.bak-20261113-sec05", chk / "permission-matrix.md"),
    # bak-sec05 should equal previous current (post-1735 SEC-03)
    ("reconcile bak-1735-current-was vs bak-sec05", chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-1735", chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05"),
]
# Also confirm bak-sec05 == previous SHA A14B8919 / D8B0C118
for name, a, b in pairs[:2]:
    pr(f"NUMSTAT {name}: {git_numstat(a,b)}")
    compare_prefix(name, a, b)
    add = added_lines(a, b)
    if add:
        pr(f"  added {len(add)} lines L{add[0][0]}-L{add[-1][0]}")
        for i, line in add:
            ending, invalid, s, body = decode_line(line)
            pr(f"    +L{i} [{ending}{' INVALID' if invalid else ''}] {s}")

# compare bak-sec05 with earlier current hashes already known
rec_sec05 = file_attrs(chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05")
pm_sec05 = file_attrs(chk / "permission-matrix.md.bak-20261113-sec05")
pr(f"\nbak-sec05 reconcile equals prior current A14B8919...1A0C? {rec_sec05['sha']}")
pr(f"bak-sec05 perm-matrix equals prior current D8B0C118...661D? {pm_sec05['sha']}")

# ---- checklist chain ----
pr("\n========== CHECKLIST CHAIN ==========")
chain = [
    ("bak-1703", chk / "human-decision-checklist.md.bak-20261113-1703"),
    ("bak-1711", chk / "human-decision-checklist.md.bak-20261113-1711"),
    ("bak-1729", chk / "human-decision-checklist.md.bak-20261113-1729"),
    ("bak-cancelscope", chk / "human-decision-checklist.md.bak-20261113-cancelscope"),
    ("bak-1733", chk / "human-decision-checklist.md.bak-20261113-1733"),
    ("current", chk / "human-decision-checklist.md"),
]
for (n1, p1), (n2, p2) in zip(chain, chain[1:]):
    pr(f"NUMSTAT {n1}->{n2}: {git_numstat(p1,p2)}")
    compare_prefix(f"{n1} -> {n2}", p1, p2)
    add = added_lines(p1, p2)
    if add:
        pr(f"  added {len(add)} lines L{add[0][0]}-L{add[-1][0]}")
        for i, line in add:
            ending, invalid, s, body = decode_line(line)
            pr(f"    +L{i} [{ending}{' INVALID' if invalid else ''}] {s}")

dump_tail("bak-1729 tail", chain[2][1], 260)
dump_tail("bak-cancelscope from 270", chain[3][1], 270)
dump_tail("bak-1733 from 270", chain[4][1], 270)
dump_tail("current checklist from 270", chain[5][1], 270)

pr("\n========== CHECKLIST SUSPICIOUS / MOJIBAKE ==========")
for name, path in chain:
    data = path.read_bytes()
    ls = lines_raw(data)
    try:
        data.decode("utf-8")
    except UnicodeDecodeError as e:
        pr(f"  {name} FILE-LEVEL UTF8 ERROR: {e}")
    for i, line in enumerate(ls, 1):
        ending, invalid, s, body = decode_line(line)
        if invalid or "\ufffd" in s:
            pr(f"  {name} L{i} INVALID/FFFD {ending} {s!r} hex={body.hex()}")
        elif any(c >= 0x80 for c in body):
            u = body.decode("utf-8", errors="replace")
            cjk_u = len(re.findall(r"[\u4e00-\u9fff]", u))
            try:
                g = body.decode("gbk")
                cjk_g = len(re.findall(r"[\u4e00-\u9fff]", g))
            except Exception:
                g, cjk_g = None, 0
            # flag control/private or unusual latin+high
            if "\ufffd" in u or (g and cjk_g > cjk_u + 2):
                pr(f"  {name} L{i} possible-mojibake utf8={u!r} gbk={g!r}")
            # also flag non-printable except tab
            if any(ch < 32 and ch not in (9,) for ch in body):
                pr(f"  {name} L{i} control-bytes {s!r} hex={body.hex()}")

# ---- task-order ----
pr("\n========== TASK-ORDER CHAIN ==========")
to = [
    ("bak-1659", chk / "task-order.md.bak-20261113-1659"),
    ("bak-1715", chk / "task-order.md.bak-20261113-1715"),
    ("bak-cancelscope", chk / "task-order.md.bak-20261113-cancelscope"),
    ("current", chk / "task-order.md"),
]
for (n1, p1), (n2, p2) in zip(to, to[1:]):
    pr(f"NUMSTAT {n1}->{n2}: {git_numstat(p1,p2)}")
    compare_prefix(f"task-order {n1}->{n2}", p1, p2)
    add = added_lines(p1, p2)
    if add:
        pr(f"  added {len(add)} lines L{add[0][0]}-L{add[-1][0]}")
        for i, line in add:
            ending, invalid, s, body = decode_line(line)
            pr(f"    +L{i} [{ending}] {s}")
dump_tail("task-order current from 140", to[3][1], 140)

# ---- SEC-03 md append ----
pr("\n========== SEC-03 MD APPEND (up to pre-sec05 baseline) ==========")
# For permission-matrix and reconcile, "current" at SEC-03 time is now bak-sec05
md_pairs = [
    ("permission-matrix 1725->1735", chk / "permission-matrix.md.bak-20261113-1725", chk / "permission-matrix.md.bak-20261113-1735"),
    ("permission-matrix 1735->bak-sec05 (SEC-03 final before SEC-05)", chk / "permission-matrix.md.bak-20261113-1735", chk / "permission-matrix.md.bak-20261113-sec05"),
    ("p1-review-gate 1725->current", BASE / r".tasks\review\EAAGP-004-v2\architect\contract-rework\final-round\p1-review-gate.md.bak-20261113-1725", BASE / r".tasks\review\EAAGP-004-v2\architect\contract-rework\final-round\p1-review-gate.md"),
    ("t4-cgate 1725->current", chk / "t4-cgate-delivery-report.md.bak-20261113-1725", chk / "t4-cgate-delivery-report.md"),
    ("sec-03-reconcile 1735->bak-sec05 (SEC-03 final before SEC-05)", chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-1735", chk / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05"),
]
for name, a, b in md_pairs:
    pr(f"NUMSTAT {name}: {git_numstat(a,b)}")
    kind, oa, ob = compare_prefix(name, a, b)
    add = added_lines(a, b)
    if add:
        pr(f"  added {len(add)} lines L{add[0][0]}-L{add[-1][0]}")
        for i, line in add[:10]:
            ending, invalid, s, body = decode_line(line)
            pr(f"    +L{i} [{ending}] {s[:240]}")
        if len(add) > 10:
            pr(f"    ... {len(add)-10} more ...")
            for i, line in add[-4:]:
                ending, invalid, s, body = decode_line(line)
                pr(f"    +L{i} [{ending}] {s[:240]}")

# permission-matrix L279 area in bak-sec05 vs current (SEC says correction of L279)
pr("\n========== PERM-MATRIX AROUND L279 / TAIL ==========")
dump_tail("perm bak-sec05 from 270", chk / "permission-matrix.md.bak-20261113-sec05", 270)
dump_tail("perm current from 270", chk / "permission-matrix.md", 270)

# If L279 changed, prefix check would have failed - already checked. If SEC said "更正 L279" that may be a mid-file edit!
# Re-read: 新增 L342–348（§5 定案注），更正 L279「也可以通过 auth.permissions 显式授予」
# This could mean the new note corrects the wording that appears at L279, not that L279 itself was edited.
# Confirm whether L279 body changed.

def line_at(path, n):
    ls = lines_raw(read_bytes(path))
    if 1 <= n <= len(ls):
        return decode_line(ls[n-1])
    return None

for n in range(270, 290):
    old = line_at(chk / "permission-matrix.md.bak-20261113-sec05", n)
    new = line_at(chk / "permission-matrix.md", n)
    if old and new and old[3] != new[3]:
        pr(f"  CHANGED L{n}: old={old[2]!r} new={new[2]!r}")

# ---- action-registry diffs ----
pr("\n========== ACTION-REGISTRY DIFFS ==========")
d1 = git_diff(chk / "action-registry.json.bak-20261113-1725", chk / "action-registry.json.bak-20261113-1735", "diff-action-registry-1725-1735.diff", 8)
d2 = git_diff(chk / "action-registry.json.bak-20261113-1735", chk / "action-registry.json", "diff-action-registry-1735-current.diff", 8)
d3 = git_diff(chk / "action-registry.schema.json.bak-20261113-1725", chk / "action-registry.schema.json", "diff-schema-1725-current.diff", 20)
pr("NUMSTAT 1725->1735:", git_numstat(chk / "action-registry.json.bak-20261113-1725", chk / "action-registry.json.bak-20261113-1735"))
pr("NUMSTAT 1735->current:", git_numstat(chk / "action-registry.json.bak-20261113-1735", chk / "action-registry.json"))
pr("1735->current FULL DIFF:\n" + d2)
pr("schema FULL DIFF:\n" + d3)

# HEAD vs bak-1725 for registry (pre-existing dirty tree)
head_tmp = EV / "head-action-registry.json"
# extract via git cat-file already done earlier; compare numstat if file exists
# write HEAD blobs
def save_head(gitpath, dest):
    r = subprocess.run(["git", "cat-file", "-p", f"HEAD:{gitpath}"], cwd=str(BASE), capture_output=True)
    dest.write_bytes(r.stdout)
    return sha256_bytes(r.stdout)

for gitpath, name in [
    (".tasks/review/EAAGP-003/action-registry.json", "head-action-registry.json"),
    (".tasks/review/EAAGP-003/action-registry.schema.json", "head-action-registry.schema.json"),
    (".tasks/review/EAAGP-003/permission-matrix.md", "head-permission-matrix.md"),
]:
    dest = EV / name
    h = save_head(gitpath, dest)
    pr(f"HEAD {gitpath} sha={h} size={dest.stat().st_size}")

pr("NUMSTAT HEAD vs bak-1725 action-registry:", git_numstat(EV / "head-action-registry.json", chk / "action-registry.json.bak-20261113-1725"))
pr("NUMSTAT HEAD vs bak-1725 schema:", git_numstat(EV / "head-action-registry.schema.json", chk / "action-registry.schema.json.bak-20261113-1725"))
pr("NUMSTAT HEAD vs bak-1725 perm-matrix:", git_numstat(EV / "head-permission-matrix.md", chk / "permission-matrix.md.bak-20261113-1725"))
git_diff(EV / "head-action-registry.json", chk / "action-registry.json.bak-20261113-1725", "diff-HEAD-vs-bak1725-action-registry.diff", 5)
git_diff(EV / "head-action-registry.schema.json", chk / "action-registry.schema.json.bak-20261113-1725", "diff-HEAD-vs-bak1725-schema.diff", 8)
git_diff(EV / "head-permission-matrix.md", chk / "permission-matrix.md.bak-20261113-1725", "diff-HEAD-vs-bak1725-perm-matrix.diff", 3)

# ---- JSON semantics ----
pr("\n========== ACTION-REGISTRY SEMANTICS ==========")
def loadj(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))

old = loadj(chk / "action-registry.json.bak-20261113-1725")
mid = loadj(chk / "action-registry.json.bak-20261113-1735")
new = loadj(chk / "action-registry.json")
schema = loadj(chk / "action-registry.schema.json")
pr(f"types old/mid/new: {type(old).__name__}/{type(mid).__name__}/{type(new).__name__}")

def get_actions(reg):
    if isinstance(reg, list):
        return reg
    for k in ("actions", "items", "registry", "data"):
        if isinstance(reg, dict) and k in reg and isinstance(reg[k], list):
            return reg[k]
    return reg

oa, ma, na = get_actions(old), get_actions(mid), get_actions(new)
pr(f"counts old/mid/new: {len(oa)}/{len(ma)}/{len(na)}")
pr(f"registry top-level keys: {list(old.keys()) if isinstance(old, dict) and not isinstance(oa, dict) else 'n/a or actions-is-dict'}")
if isinstance(old, dict) and oa is not old:
    pr(f"parent keys={list(old.keys())}")

# print first entry keys
if isinstance(na, list) and na:
    pr(f"entry keys: {sorted(na[0].keys())}")
    pr(f"sample entry: {json.dumps(na[0], ensure_ascii=False)[:500]}")

def canon_of(e):
    return e.get("id") or e.get("canonical") or e.get("name") or e.get("action") or e.get("key")

def aliases_of(e):
    a = e.get("aliases") or e.get("alias") or []
    if isinstance(a, str):
        return [a]
    return list(a)

def risk_of(e):
    return e.get("risk") or e.get("riskLevel") or e.get("level") or e.get("r")

def status_of(e):
    return e.get("status")

def replaced_by(e):
    return e.get("replacedBy") or e.get("replaced_by") or e.get("successor") or e.get("deprecatedInFavorOf") or e.get("supersededBy")

pr("\n-- uniqueness --")
def index_reg(actions, label):
    canons, alias_map, dups = {}, {}, []
    for e in actions:
        c = canon_of(e)
        if c in canons:
            dups.append(("canonical-dup", c))
        canons[c] = e
        for al in aliases_of(e):
            if al in alias_map or al in canons:
                dups.append(("alias-conflict", al, "owner", alias_map.get(al) or ("canonical", canons.get(al) and c)))
            alias_map[al] = c
    pr(f"{label}: entries={len(actions)} canons={len(canons)} aliases={len(alias_map)} dups={dups}")
    return canons, alias_map, dups

ic_old, ia_old, d_old = index_reg(oa, "old-1725")
ic_mid, ia_mid, d_mid = index_reg(ma, "mid-1735")
ic_new, ia_new, d_new = index_reg(na, "new-current")

# added/removed/changed canons
old_ids, new_ids = set(ic_old), set(ic_new)
pr(f"added canons ({len(new_ids-old_ids)}): {sorted(new_ids-old_ids)}")
pr(f"removed canons ({len(old_ids-new_ids)}): {sorted(old_ids-new_ids)}")

# mid vs new one-line change
mid_ids = set(ic_mid)
pr(f"mid->new added: {sorted(new_ids-mid_ids)} removed: {sorted(mid_ids-new_ids)}")
for c in sorted(set(ic_mid) & set(ic_new)):
    if ic_mid[c] != ic_new[c]:
        pr(f"mid->new CHANGED {c}:")
        pr("  mid="+json.dumps(ic_mid[c], ensure_ascii=False))
        pr("  new="+json.dumps(ic_new[c], ensure_ascii=False))

# print all new entries and changed old entries
pr("\n-- new entries (full) --")
for c in sorted(new_ids - old_ids):
    pr("NEW " + json.dumps(ic_new[c], ensure_ascii=False))

pr("\n-- changed entries 1725->current --")
for c in sorted(old_ids & new_ids):
    if ic_old[c] != ic_new[c]:
        pr(f"CHANGED {c}")
        pr("  old="+json.dumps(ic_old[c], ensure_ascii=False))
        pr("  new="+json.dumps(ic_new[c], ensure_ascii=False))

pr("\n-- deprecated without replacement --")
for c, e in ic_new.items():
    st = (status_of(e) or "")
    if str(st).lower() == "deprecated" or e.get("deprecated") is True:
        pr(f"  DEPRECATED {c} replacedBy={replaced_by(e)} status={st} full={json.dumps(e, ensure_ascii=False)}")

pr("\n-- all entries risk/status/aliases --")
for e in na:
    pr(f"  {canon_of(e)} risk={risk_of(e)} status={status_of(e)} aliases={aliases_of(e)} owner={e.get('owner')}")

OUT.write_text("\n".join(buf) + "\n", encoding="utf-8")
print("WROTE", OUT, "size", OUT.stat().st_size)