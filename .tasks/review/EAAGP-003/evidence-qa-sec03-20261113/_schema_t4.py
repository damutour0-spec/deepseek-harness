# -*- coding: utf-8 -*-
import json, copy, hashlib, sys, traceback
from pathlib import Path
from jsonschema import Draft202012Validator
import jsonschema
from importlib.metadata import version as pkg_version

base = Path(r"E:\work\deepseek harness")
ev = base/r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113"
reg = json.loads((base/r".tasks/review/EAAGP-003/action-registry.json").read_text(encoding="utf-8"))
schema = json.loads((base/r".tasks/review/EAAGP-003/action-registry.schema.json").read_text(encoding="utf-8"))
buf=[]
def pr(*a):
    buf.append(" ".join(str(x) for x in a))

pr("jsonschema", pkg_version("jsonschema"))
pr("schema $schema=", schema.get("$schema"))
Draft202012Validator.check_schema(schema)
pr("schema meta: valid Draft202012")
v = Draft202012Validator(schema)
errs=list(v.iter_errors(reg))
pr("current registry errors:", len(errs))
for e in errs[:20]:
    pr(" ", list(e.absolute_path), e.message)

def try_inst(label, mut):
    inst=copy.deepcopy(reg)
    mut(inst)
    es=list(v.iter_errors(inst))
    pr(f"{label}: errors={len(es)} first={es[0].message if es else 'NONE'}")

try_inst("positive current registry", lambda inst: None)
try_inst("status=frozen on action[0]", lambda inst: inst["actions"][0].__setitem__("status","frozen"))
try_inst("status=proposed on action[0]", lambda inst: inst["actions"][0].__setitem__("status","proposed"))
try_inst("status=bogus", lambda inst: inst["actions"][0].__setitem__("status","bogus"))
try_inst("owner=NOT_A_TEAM", lambda inst: inst["actions"][0].__setitem__("owner","NOT_A_TEAM"))
try_inst("owner=SEC", lambda inst: inst["actions"][0].__setitem__("owner","SEC"))
try_inst("missing action field", lambda inst: inst["actions"][0].pop("action", None))
try_inst("top-level status=frozen", lambda inst: inst.__setitem__("status","frozen"))
try_inst("top-level status=bogus", lambda inst: inst.__setitem__("status","bogus"))
pr("SCHEMA_JSON:")
pr(json.dumps(schema, ensure_ascii=False, indent=2))

# t4 digest reproduction (read-only)
pr("\n===== T4-CGATE §7 digest =====")
sys.path.insert(0, str(base/r".tasks/review/validation"))
from common import digest
vec = base/r".tasks/review/EAAGP-003/idempotency-vector-mkt-draft.json"
common = base/r".tasks/review/validation/common.py"
pr("vector_sha", hashlib.sha256(vec.read_bytes()).hexdigest())
pr("common_sha", hashlib.sha256(common.read_bytes()).hexdigest())
j = json.loads(vec.read_text(encoding="utf-8"))
pr("vector_count", len(j.get("vectors") or []))
for vct in j["vectors"]:
    if "request" in vct and "requestHash" in vct.get("expected", {}):
        ok = digest(vct["request"]) == vct["expected"]["requestHash"]
        pr(vct["id"], ok)
    else:
        pr(vct["id"], "NO request/requestHash")

dest=ev/"schema-and-t4-digest.txt"
dest.write_text("\n".join(buf)+"\n", encoding="utf-8")
print("WROTE", dest)
print("\n".join(buf[:80]))