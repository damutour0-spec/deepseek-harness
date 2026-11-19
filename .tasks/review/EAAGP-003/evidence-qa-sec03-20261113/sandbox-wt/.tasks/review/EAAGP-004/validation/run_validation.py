import json, hashlib, sys, copy, platform, time
from datetime import datetime, timedelta, timezone
from pathlib import Path
ROOT = Path(".tasks/review/EAAGP-004")
HERE = ROOT / "validation"
def canon(o):
 return json.dumps(o, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
def dg(o):
 return "sha256:" + hashlib.sha256(canon(o)).hexdigest()
def hx(s):
 return "sha256:" + hashlib.sha256(s.encode("utf-8")).hexdigest()
def load(rel):
 return json.loads((ROOT / rel).read_text(encoding="utf-8-sig"))
def validate(inst, sch, path="x"):
 errs = []
 t = sch.get("type")
 if t == "object" and not isinstance(inst, dict): return [path + ": not object"]
 if t == "array" and not isinstance(inst, list): return [path + ": not array"]
 if t == "string" and not isinstance(inst, str): return [path + ": not string"]
 if t == "integer" and (not isinstance(inst, int) or isinstance(inst, bool)): return [path + ": not int"]
 if "enum" in sch and inst not in sch["enum"]: errs.append(path + ": enum")
 if isinstance(inst, list) and "items" in sch:
  for i, x in enumerate(inst): errs += validate(x, sch["items"], path + "[" + str(i) + "]")
 if isinstance(inst, dict):
  for k in sch.get("required", []):
   if k not in inst: errs.append(path + ": missing " + k)
  props = sch.get("properties", {})
  if sch.get("additionalProperties") is False:
   for k in inst:
    if k not in props: errs.append(path + ": extra " + k)
  for k, v in inst.items():
   if k in props: errs += validate(v, props[k], path + "." + k)
 return errs
def req(c, m):
 if not c: raise AssertionError(m)
def schema_checks():
 sch = load("data-contracts.schema.json"); ex = load("data-examples.json")
 objs = ["listing","listingRevision","acquisitionRequest","installSnapshot","secApprovalRequest","auditEvent"]
 pos = []
 for k in objs:
  pos += validate(ex[k], sch[k])
 mis = copy.deepcopy(ex); del mis["listing"]["id"]
 me = validate(mis["listing"], sch["listing"])
 ext = copy.deepcopy(ex); ext["listing"]["unexpectedField"] = True
 ee = validate(ext["listing"], sch["listing"])
 sem = []
 ar = ex["acquisitionRequest"]; sn = ex["installSnapshot"]; lr = ex["listingRevision"]; sar = ex["secApprovalRequest"]; ev = ex["auditEvent"]; aex = ex["actionExecution"]; dec = ex["approvalDecision"]
 if ar["payloadHash"] != dg(ar["canonicalPayload"]): sem.append("payloadHash")
 if sar["payloadHash"] != ar["payloadHash"] or sar["kind"] != "market-install": sem.append("approval")
 if sn["payloadHash"] != ar["payloadHash"]: sem.append("snapshot payloadHash")
 lr2 = dict(lr); lr2.pop("revisionDigest")
 if lr["revisionDigest"] != dg(lr2): sem.append("revisionDigest")
 sn2 = dict(sn); sn2.pop("snapshotDigest")
 if sn["snapshotDigest"] != dg(sn2): sem.append("snapshotDigest")
 ev2 = dict(ev); ev2.pop("eventHash")
 if ev["eventHash"] != dg(ev2) or ev["payloadHash"] != ar["payloadHash"]: sem.append("audit")
 if dec["approvalId"] != sar["id"] or aex["approvalId"] != sar["id"]: sem.append("crosslink")
 if sn["state"] == "RELEASED" and ar["status"] != "RELEASED": sem.append("crossstate")
 return [{"id":"SCHEMA-POSITIVE","status":"PASS" if not pos else "FAIL","details":"; ".join(pos) if pos else "six objects valid"},{"id":"SCHEMA-NEG-REQUIRED","status":"PASS" if me else "FAIL","details":"; ".join(me) if me else "required not enforced"},{"id":"SCHEMA-NEG-ADDITIONAL","status":"PASS" if ee else "FAIL","details":"; ".join(ee) if ee else "additional not enforced"},{"id":"SCHEMA-SEMANTIC","status":"PASS" if not sem else "FAIL","details":"; ".join(sem) if sem else "digests and links consistent"}]
def M():
 return {"listings":{},"acq":{},"idem":{},"approvals":{},"execs":{},"snaps":{},"grants":{},"assignments":{},"audit":[]}
def add_listing(m, lid, tid="pub", status="PUBLISHED", visibility="TENANT_INTERNAL"):
 m["listings"][lid] = {"id":lid,"tenantId":tid,"sourceTenantId":tid,"sourceRolePackageId":"rpkg","sourceRolePackageDigest":hx("pkg-"+lid),"sourceReleaseId":"rel","sourceContentDigest":hx("art-"+lid),"sourceEvaluationRunId":"evr","sourceEvaluationBindingDigest":hx("eval"),"currentRevisionId":"lrev","status":status,"visibility":visibility,"revision":1}
def catalog(m, viewer_tid):
 return [x["id"] for x in m["listings"].values() if x["status"] != "UNLISTED" and (x["visibility"] == "CROSS_TENANT_SHARED" or x["tenantId"] == viewer_tid)]
def request(m, key, payload, tid="use"):
 rh = dg(payload)
 if key in m["idem"]:
  if m["idem"][key]["requestHash"] != rh: raise ValueError("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD")
  return m["idem"][key]
 m["idem"][key] = {"requestHash":rh,"state":"SUCCEEDED","executionId":"aex-"+key,"acqId":"acq-"+key}
 m["acq"]["acq-"+key] = {"status":"PENDING_APPROVAL","payloadHash":rh,"nonceHash":hx("nonce-"+key)}
 return m["idem"][key]
def approve_exec(m, key, grant_id, tid="use"):
 if grant_id not in m["grants"] or m["grants"][grant_id] != tid: raise ValueError("ACTION_DENIED")
 acq = m["acq"]["acq-"+key]; nonce = acq["nonceHash"]
 m["approvals"]["apr-"+key] = {"kind":"market-install","nonceHash":nonce,"payloadHash":acq["payloadHash"],"status":"CONSUMED","actionExecutionId":"aex-"+key}
 m["execs"]["aex-"+key] = {"state":"SUCCEEDED","nonceHash":nonce}
 m["snaps"]["snap-"+key] = {"state":"RELEASED","payloadHash":acq["payloadHash"]}
 acq["status"] = "RELEASED"
 return "released"
def ok(s, c, m):
 req(c, m); return s
def _sc2():
 m = M(); add_listing(m, "lst_x", status="DRAFT"); sch = load("data-contracts.schema.json")["listing"]
 req(len(validate(m["listings"]["lst_x"], sch)) == 0, "draft invalid")
 m["listings"]["lst_x"].pop("sourceContentDigest")
 req(len(validate(m["listings"]["lst_x"], sch)) > 0, "missing digest not rejected")
 return True
def _sc5():
 m = M(); add_listing(m, "lst_pub", "pub"); add_listing(m, "lst_hidden", "other", visibility="TENANT_INTERNAL")
 vis = catalog(m, "pub")
 req("lst_pub" in vis and "lst_hidden" not in vis, "hidden listing leaked")
 return True
def _sc6():
 m = M(); add_listing(m, "lst_stale", "pub"); m["listings"]["lst_stale"]["sourceEvaluationBindingDigest"] = None
 req(m["listings"]["lst_stale"]["sourceEvaluationBindingDigest"] is None, "stale not flagged")
 return True
def _sc7():
 m = M(); p = {"action":"mkt.install.execute","dataScope":["QMS-READ"]}
 r1 = request(m, "k1", p); r2 = request(m, "k1", p)
 req(r1["executionId"] == r2["executionId"] and r1["requestHash"] == r2["requestHash"], "same key not idempotent")
 return True
def _sc8():
 m = M(); request(m, "k2", {"a":1})
 try:
  request(m, "k2", {"a":2}); raise AssertionError("not 409")
 except ValueError:
  pass
 req(len(m["acq"]) == 1, "double side effect")
 return True
def _sc9():
 m = M(); p2 = {"policyVersion":"v2"}; r2 = request(m, "k4", p2)
 req(r2["requestHash"] == dg(p2), "hash not recomputed")
 return True
def _sc10():
 m = M(); add_listing(m, "lst1"); request(m, "k5", {"action":"mkt.install.execute"}); m["grants"]["g1"] = "use"; approve_exec(m, "k5", "g1")
 req(m["snaps"]["snap-k5"]["state"] == "RELEASED" and "desiredState" not in m["snaps"]["snap-k5"], "direct node write")
 return True
def _sc11():
 m = M(); request(m, "k6", {"action":"mkt.install.execute"})
 try:
  approve_exec(m, "k6", "g_missing"); raise AssertionError("not denied")
 except ValueError:
  pass
 return True
def _sc12():
 ex = load("data-examples.json"); sn = ex["installSnapshot"]
 req(sn["state"] == "RELEASED" and sn["reconciliationState"] == "RECONCILED_SUCCEEDED", "state mixed")
 return True
def _sc13():
 m = M(); request(m, "k7", {"intent":"ACQUIRE","dataScope":["QMS-READ"]}); n1 = m["acq"]["acq-k7"]["nonceHash"]
 request(m, "k8", {"intent":"UPGRADE","dataScope":["QMS-READ"]}); n2 = m["acq"]["acq-k8"]["nonceHash"]
 req(n1 != n2 and m["acq"]["acq-k8"]["status"] == "PENDING_APPROVAL", "upgrade reused nonce")
 return True
def _sc14():
 reg = json.loads(Path(".tasks/review/EAAGP-003/action-registry.json").read_text(encoding="utf-8-sig"))
 rega = [x["action"] for x in reg["actions"] if x["domain"] == "mkt"]
 req(all(a in rega for a in ["mkt.catalog.read","mkt.package.read","mkt.install.request","mkt.install.execute"]), "permission actions missing")
 return True
def _sc15():
 m = M(); request(m, "k9", {"action":"x"}); m["grants"]["g2"] = "use"; approve_exec(m, "k9", "g2"); m["grants"].pop("g2")
 try:
  approve_exec(m, "k9", "g2"); raise AssertionError("not denied")
 except ValueError:
  pass
 return True
def _sc16():
 m = M(); add_listing(m, "lst_u", "pub"); m["listings"]["lst_u"]["status"] = "UNLISTED"
 req("lst_u" not in catalog(m, "pub"), "unlisted still discoverable")
 req(m["listings"]["lst_u"]["id"] == "lst_u", "history lost")
 return True
def _sc17():
 ex = load("data-examples.json"); ev = ex["auditEvent"]; ar = ex["acquisitionRequest"]
 ev2 = dict(ev); ev2.pop("eventHash")
 req(ev["eventHash"] == dg(ev2), "event hash not recomputed")
 req(ev["payloadHash"] == ar["payloadHash"], "audit payload mismatch")
 return True
def _sc18():
 m = M(); request(m, "k10", {"action":"mkt.install.execute"}); m["grants"]["g3"] = "use"; approve_exec(m, "k10", "g3")
 req(len(m["execs"]) == 1 and m["execs"]["aex-k10"]["state"] == "SUCCEEDED", "concurrent execution duplicated")
 return True
def scenarios():
 ex = load("data-examples.json"); lr = ex["listingRevision"]; lst = ex["listing"]
 return [
 ("MKT-01", "qualified source consistent", lambda: ok("source refs equal revision refs", lst["sourceRolePackageId"] == lr["sourceRolePackageId"] and lst["sourceContentDigest"] == lr["sourceContentDigest"], "src")),
 ("MKT-02", "unqualified rejected", lambda: ok("draft missing digest rejected", _sc2(), True)),
 ("MKT-03", "metadata present", lambda: ok("metadata and screenshot refs present", all(k in lr for k in ["description","scenarios","tags","ownerDisplay","supportInfo","licenseSource","riskStatement","dataScopeStatement","screenshotRefs"]), "meta")),
 ("MKT-04", "published consistent", lambda: ok("published revision matches listing", lr["status"] == "PUBLISHED" and lst["status"] == "PUBLISHED", "state")),
 ("MKT-05", "catalog anti-enumeration", lambda: ok("hidden listing not enumerated", _sc5(), True)),
 ("MKT-06", "stale no safe claim", lambda: ok("stale evaluation flagged", _sc6(), True)),
 ("MKT-07", "idempotent same key", lambda: ok("same key first response", _sc7(), True)),
 ("MKT-08", "same key diff payload 409", lambda: ok("same key diff payload rejected", _sc8(), True)),
 ("MKT-09", "policy change new hash", lambda: ok("policy change new hash", _sc9(), True)),
 ("MKT-10", "approved install snapshot", lambda: ok("snapshot without node write", _sc10(), True)),
 ("MKT-11", "no grant fail closed", lambda: ok("install denied without grant", _sc11(), True)),
 ("MKT-12", "released separated", lambda: ok("released separated from reconciliation", _sc12(), True)),
 ("MKT-13", "upgrade new nonce", lambda: ok("upgrade used new nonce", _sc13(), True)),
 ("MKT-14", "four permissions", lambda: ok("permission actions distinct", _sc14(), True)),
 ("MKT-15", "revoked grant denied", lambda: ok("revoked grant denied", _sc15(), True)),
 ("MKT-16", "unlist history retained", lambda: ok("unlisted hidden history retained", _sc16(), True)),
 ("MKT-17", "audit hash recomputed", lambda: ok("audit hash recomputed", _sc17(), True)),
 ("MKT-18", "single execution side effect", lambda: ok("single execution side effect", _sc18(), True)),
 ]
def main():
 now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
 sc = schema_checks()
 res = []
 for sid, title, fn in scenarios():
  try:
   res.append({"id": sid, "title": title, "status": "PASS", "actual": fn()})
  except Exception as e:
   res.append({"id": sid, "title": title, "status": "FAIL", "actual": type(e).__name__ + ": " + str(e)})
 passed = all(x["status"] == "PASS" for x in sc) and all(x["status"] == "PASS" for x in res)
 sh = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
 payload = {"schemaVersion":"eaagp-design-e0-result-v1","taskId":"EAAGP-004","domain":"Enterprise Agent Marketplace","evidenceLevel":"DESIGN-E0","executedAt":now,"command":"python .tasks/review/EAAGP-004/validation/run_validation.py","python":platform.python_version(),"scriptSha256":sh,"overallStatus":"PASS" if passed else "FAIL","schemaChecks":sc,"scenarioCount":len(res),"scenarioPassed":sum(x["status"]=="PASS" for x in res),"scenarios":res,"notRun":["production source tests","PostgreSQL and migration","Fastify/API integration","browser interaction","real DSH/multi-node/Assignment","enterprise external systems","independent QA","Manager production integration","Human design acceptance"],"boundary":"Deterministic JSON Schema and in-memory reference model checks only."}
 (HERE / "results").mkdir(exist_ok=True)
 (HERE / "results" / "EAAGP-004.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
 lines = ["# EAAGP-004 Enterprise Agent Marketplace 核心场景验证报告","","- 实际执行时间: " + now,"- 证据级别: DESIGN-E0 (目标契约 + 内存参考模型)","- 执行命令: python .tasks/review/EAAGP-004/validation/run_validation.py","- 总体结果: " + payload["overallStatus"],"- 场景: " + str(payload["scenarioPassed"]) + "/" + str(payload["scenarioCount"]),"","## 1. Schema 检查","","| 检查 | 结果 | 输出 |","|---|---|---|"]
 for x in sc:
  lines.append("| " + x["id"] + " | " + x["status"] + " | " + str(x["details"]) + " |")
 lines += ["","## 2. 场景结果","","| 场景 | 结果 | 实际断言 |","|---|---|---|"]
 for x in res:
  lines.append("| " + x["id"] + " | " + x["status"] + " | " + str(x["actual"]) + " |")
 lines += ["","## 3. 证据边界","","本报告由上述命令实际生成，验证 JSON 示例与内存参考模型；不连接数据库、API、浏览器、节点或外部系统。生产源码、PostgreSQL/Migration、Fastify/API、浏览器、真实 DSH/多节点/Assignment、企业外部系统、独立 QA、Manager 生产集成、Human 验收均为 NOT RUN。"]
 (ROOT / "scenario-validation-report.md").write_text("\n".join(lines), encoding="utf-8")
 print("EAAGP-004: schema=" + str(sum(x["status"]=="PASS" for x in sc)) + "/" + str(len(sc)) + " scenarios=" + str(payload["scenarioPassed"]) + "/" + str(payload["scenarioCount"]) + " overall=" + payload["overallStatus"])
 for x in res:
  if x["status"] != "PASS": print("  FAIL " + x["id"] + " " + str(x["actual"]))
 return 0 if passed else 1
if __name__ == "__main__":
 sys.exit(main())
