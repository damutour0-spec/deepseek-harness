# -*- coding: utf-8 -*-
"""Resolve permission names in governance/src against action-registry; compare matrix; jsonschema."""
from pathlib import Path
import json, re, hashlib, sys, traceback

base = Path(r"E:\work\deepseek harness")
ev = base / r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113"
reg = json.loads((base/r".tasks/review/EAAGP-003/action-registry.json").read_text(encoding="utf-8"))
schema = json.loads((base/r".tasks/review/EAAGP-003/action-registry.schema.json").read_text(encoding="utf-8"))
out = []
def pr(*a):
    out.append(" ".join(str(x) for x in a))

# build resolver
canon = {}
alias_to = {}
for e in reg["actions"]:
    c = e["action"]
    canon[c] = e
    for a in e.get("aliases") or []:
        alias_to[a] = c

def resolve(name):
    if name in canon:
        return ("canonical", name, canon[name])
    if name in alias_to:
        c = alias_to[name]
        return ("alias", c, canon[c])
    return ("UNRESOLVED", None, None)

# grep names from src (and tests optionally) - quoted strings that look like action/permission names
src = base/"governance"/"src"
pat = re.compile(r"""(?<![A-Za-z0-9_.])['\"]([a-z][a-z0-9]+(?:\.[a-z0-9_/-]+){1,6})['\"]""")
# also requirePermission( / permission: patterns
used = {}  # name -> list of file:line:ctx
for p in src.rglob("*"):
    if not p.is_file() or p.suffix not in {".ts", ".js", ".mjs"}:
        continue
    if ".bak" in p.name:
        continue
    text = p.read_text(encoding="utf-8", errors="replace")
    for i,line in enumerate(text.splitlines(),1):
        # skip comments? keep them but tag
        for m in pat.finditer(line):
            name = m.group(1)
            # filter obvious non-actions (file paths, mime, urls already excluded)
            if name.startswith("application/") or name.startswith("text/"):
                continue
            if any(x in name for x in (".ts", ".js", ".md", ".json", ".sql", "node_modules")):
                continue
            # keep dotted names with at least one dot - already required
            used.setdefault(name, []).append(f"{p.relative_to(base)}:{i}:{line.strip()[:180]}")

pr("===== NAMES FOUND IN governance/src (quoted dotted) =====")
unresolved = []
resolved = []
for name in sorted(used):
    kind, c, e = resolve(name)
    locs = used[name]
    if kind == "UNRESOLVED":
        unresolved.append((name, locs))
        pr(f"UNRESOLVED {name}  ({len(locs)} hits) e.g. {locs[0]}")
    else:
        risk = e.get("risk"); st=e.get("status")
        resolved.append((name, kind, c, risk, st))
        pr(f"OK {name} -> {kind} {c} risk={risk} status={st}  hits={len(locs)} e.g. {locs[0]}")

pr(f"\nSUMMARY resolved={len(resolved)} unresolved={len(unresolved)} unique_names={len(used)}")
pr("unresolved list:", [n for n,_ in unresolved])

# specifically requested names
requested = [
    "gateway.rules.write","sec.security_incident.create","mkt.resource.revoke.request",
    "gateway.dsh-version","auto.dispatch.dispatch","auto.dispatch.retry","auto.dispatch.replay",
    "auto.dispatch.tool-state","auto.dispatch.ttl-sweep","auto.dispatch.list","auto.dispatch.create",
    "task.cancel","task.terminate","task.termination_request","gateway.mcp","gateway.egress",
    "mkt.automation.dispatch.read","sec.resource.revoke.approve","sec.resource.revoke.breakglass",
    "sec.resource.revoke.read","sec.resource.revoke.post_review","sec.securityincident.create",
]
pr("\n===== REQUESTED NAME RESOLUTION =====")
for n in requested:
    kind,c,e = resolve(n)
    pr(f"  {n} -> {kind} {c} risk={e.get('risk') if e else None} status={e.get('status') if e else None}")

# permission-matrix: extract action/risk pairs roughly
matrix = (base/r".tasks/review/EAAGP-003/permission-matrix.md").read_text(encoding="utf-8")
# look for backticked action names and nearby R0-R3
pr("\n===== MATRIX vs REGISTRY RISK (new/changed + any mismatch among all canons) =====")
# find patterns like `sec.foo` ... R3 or table rows
# collect all `action`-like and risk mentions in same line
mismatches=[]
mentioned=set()
line_risk = re.compile(r"`([a-z][a-z0-9]+(?:\.[a-z0-9_-]+){1,6})`")
risk_re = re.compile(r"\b(R[0-3])\b")
for i,line in enumerate(matrix.splitlines(),1):
    names=line_risk.findall(line)
    risks=risk_re.findall(line)
    for n in names:
        mentioned.add(n)
        kind,c,e = resolve(n)
        if kind=="UNRESOLVED":
            continue
        if risks:
            # if exactly one risk on the line, compare
            uniq=set(risks)
            if len(uniq)==1:
                r=uniq.pop()
                if e.get("risk")!=r:
                    mismatches.append((i,n,f"matrix={r} registry={e.get('risk')} canon={c}"))
pr("matrix mentioned names", len(mentioned))
pr("risk mismatches (single-risk lines):")
for m in mismatches:
    pr(" ", m)

# new 9 canons presence in matrix
pr("\n-- new canons in matrix? --")
for c in ['dsh.version.check','mkt.listing.read','mkt.resource.revoke','sec.gatewayrules.manage',
          'sec.resourcerevocation.approve','sec.resourcerevocation.breakglass','sec.resourcerevocation.read',
          'sec.resourcerevocation.review','sec.securityincident.create']:
    # search
    hits=[]
    for i,line in enumerate(matrix.splitlines(),1):
        if c in line or any(al in line for al in (canon[c].get("aliases") or [])):
            hits.append(f"L{i}:{line.strip()[:200]}")
    pr(f"  {c} risk={canon[c]['risk']} hits={len(hits)}")
    for h in hits[:6]:
        pr("   ", h)

# retirements
pr("\n===== retirements / ambiguous =====")
pr("ambiguousAliases=", json.dumps(reg.get("ambiguousAliases"), ensure_ascii=False))
pr("retirements=", json.dumps(reg.get("retirements"), ensure_ascii=False, indent=2)[:5000])

# jsonschema
pr("\n===== JSONSCHEMA 2020-12 =====")
try:
    import jsonschema
    from jsonschema import Draft202012Validator
    pr("jsonschema", jsonschema.__version__)
    Draft202012Validator.check_schema(schema)
    pr("schema itself: valid Draft 2020-12")
    v = Draft202012Validator(schema)
    errs=list(v.iter_errors(reg))
    pr("registry vs schema errors:", len(errs))
    for e in errs[:20]:
        pr("  ", list(e.absolute_path), e.message)
    # positive: already the registry
    # negative: illegal status, illegal owner, frozen status ok?
    import copy
    def try_inst(label, mut):
        inst=copy.deepcopy(reg)
        mut(inst)
        es=list(v.iter_errors(inst))
        pr(f"  {label}: errors={len(es)} first={es[0].message if es else 'NONE'}")
    def set_status(st):
        def m(inst):
            inst["actions"][0]["status"]=st
        return m
    try_inst("positive current registry", lambda inst: None)
    try_inst("status=frozen on an action (should PASS if enum includes frozen)", set_status("frozen"))
    try_inst("status=illegal 'bogus' (should FAIL)", set_status("bogus"))
    def owner_bad(inst):
        inst["actions"][0]["owner"]="NOT_A_TEAM"
    try_inst("owner=NOT_A_TEAM (should FAIL)", owner_bad)
    def owner_sec(inst):
        inst["actions"][0]["owner"]="SEC"
    try_inst("owner=SEC (should PASS)", owner_sec)
    def dup_missing_required(inst):
        inst["actions"][0].pop("action", None)
    try_inst("missing action field (should FAIL)", dup_missing_required)
except Exception:
    pr("JSONSCHEMA ERROR:\n"+traceback.format_exc())

# grep action-registry.json reads in governance src/test
pr("\n===== governance src/test references to action-registry.json =====")
gov=base/"governance"
hits=[]
for p in gov.rglob("*"):
    if not p.is_file() or "node_modules" in p.parts: continue
    if p.suffix not in {".ts",".js",".mjs",".cjs",".md"}: continue
    if ".bak" in p.name: continue
    try:
        t=p.read_text(encoding="utf-8")
    except Exception:
        continue
    if "action-registry.json" in t:
        for i,line in enumerate(t.splitlines(),1):
            if "action-registry.json" in line:
                hits.append(f"{p.relative_to(base)}:{i}:{line.strip()}")
pr("hits", len(hits))
for h in hits:
    pr(" ", h)

dest=ev/"semantics-resolve-schema.txt"
dest.write_text("\n".join(out)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(out))