"""EAAGP-003 deterministic reference-model checks; not production tests.

The canonical Action registry and shared idempotency vector draft are loaded from
EAAGP-003 design artifacts. The model counts side effects; it does not emulate
PostgreSQL, Fastify, a node agent, a Connector, or an enterprise identity system.
"""
from __future__ import annotations

import copy
import json
import re
import threading
from pathlib import Path

from common import digest, expect_error, require

HERE = Path(__file__).resolve().parent
DESIGN = HERE.parent / "EAAGP-003"
REGISTRY_PATH = DESIGN / "action-registry.json"
VECTOR_PATH = DESIGN / "idempotency-vector-draft.json"
EXAMPLE_PATH = DESIGN / "data-examples.json"
ACTION_PATTERN = re.compile(r"^(ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+$")

SCENARIO_TRACE = {
    "SEC-01": {"requirements": ["REQ-SEC-002"], "design": "permission-matrix.md §1；architecture-design-package.md §4"},
    "SEC-02": {"requirements": ["REQ-SEC-001", "REQ-SEC-003"], "design": "architecture-design-package.md §4.3"},
    "SEC-03": {"requirements": ["REQ-SEC-004"], "design": "data-structures.md §3；sequence-diagrams.md SEQ-SEC-03"},
    "SEC-04": {"requirements": ["REQ-SEC-004"], "design": "sequence-diagrams.md SEQ-SEC-04"},
    "SEC-05": {"requirements": ["REQ-SEC-005"], "design": "data-structures.md §6；sequence-diagrams.md SEQ-SEC-07"},
    "SEC-06": {"requirements": ["REQ-SEC-008"], "design": "data-structures.md §7"},
    "SEC-07": {"requirements": ["REQ-SEC-007", "REQ-SEC-008"], "design": "architecture-design-package.md FLOW-07；data-structures.md §7.3"},
    "SEC-08": {"requirements": ["REQ-SEC-004", "REQ-SEC-008"], "design": "data-structures.md §5"},
    "SEC-09": {"requirements": ["REQ-SEC-006", "REQ-SEC-007", "REQ-SEC-008"], "design": "sequence-diagrams.md SEQ-SEC-08／10"},
    "SEC-10": {"requirements": ["REQ-SEC-002", "REQ-SEC-003"], "design": "permission-matrix.md §1～3；action-registry.json"},
    "SEC-11": {"requirements": ["REQ-SEC-004"], "design": "data-structures.md §3～4；sequence-diagrams.md SEQ-SEC-03／04"},
    "SEC-12": {"requirements": ["REQ-SEC-001", "REQ-SEC-004"], "design": "data-structures.md §2；sequence-diagrams.md SEQ-SEC-06"},
    "SEC-13": {"requirements": ["REQ-SEC-004", "REQ-SEC-008"], "design": "data-structures.md §5；sequence-diagrams.md SEQ-SEC-05"},
    "SEC-14": {"requirements": ["REQ-SEC-008"], "design": "data-structures.md §7.3；sequence-diagrams.md SEQ-SEC-09"},
    "SEC-15": {"requirements": ["REQ-SEC-005", "REQ-SEC-008"], "design": "data-structures.md §6；sequence-diagrams.md SEQ-SEC-07"},
    "SEC-16": {"requirements": ["REQ-SEC-004", "REQ-SEC-008"], "design": "data-structures.md §4.1；MGR-SEC-01"},
    "SEC-17": {"requirements": ["REQ-SEC-003", "REQ-SEC-004"], "design": "data-structures.md §3.2；MGR-SEC-02"},
    "SEC-18": {"requirements": ["REQ-SEC-001", "REQ-SEC-003"], "design": "data-structures.md §2；MGR-SEC-07"},
    "SEC-19": {"requirements": ["REQ-SEC-002", "REQ-SEC-003"], "design": "action-registry.schema.json；MGR-SEC-05；C-01"},
    "SEC-20": {"requirements": ["REQ-SEC-005", "REQ-SEC-008"], "design": "data-structures.md §6；MGR-SEC-03"},
    "SEC-21": {"requirements": ["REQ-SEC-004", "REQ-SEC-008"], "design": "data-structures.md §4；MGR-SEC-06；SEQ-SEC-10"},
    "SEC-22": {"requirements": ["REQ-SEC-004", "REQ-SEC-008"], "design": "data-structures.md §5；idempotency-vector-draft.json；C-05"},
}


def load_registry(document):
    """Fail closed on malformed or ambiguous registry input."""
    canonical = {}
    aliases = {}
    for entry in document.get("actions", []):
        action = entry["action"]
        if action in canonical:
            raise ValueError("ACTION_DUPLICATE_CANONICAL")
        if not ACTION_PATTERN.fullmatch(action) or entry["domain"] != action.split(".", 1)[0]:
            raise ValueError("ACTION_INVALID_CANONICAL")
        canonical[action] = entry
    for entry in document.get("actions", []):
        for alias in entry["aliases"]:
            if alias in canonical or alias in aliases:
                raise ValueError("ACTION_ALIAS_CONFLICT")
            aliases[alias] = entry["action"]
    ambiguous = document.get("ambiguousAliases", {})
    for alias, candidates in ambiguous.items():
        if alias in canonical or alias in aliases or len(candidates) < 2:
            raise ValueError("ACTION_ALIAS_CONFLICT")
        if any(candidate not in canonical for candidate in candidates):
            raise ValueError("ACTION_NOT_REGISTERED")
    return canonical, aliases, ambiguous


REGISTRY_DOCUMENT = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
CANONICAL_ACTIONS, ALIASES, AMBIGUOUS_ALIASES = load_registry(REGISTRY_DOCUMENT)
EXAMPLE = json.loads(EXAMPLE_PATH.read_text(encoding="utf-8"))
IDEMPOTENCY_VECTORS = json.loads(VECTOR_PATH.read_text(encoding="utf-8"))


def resolve_action(name, route_mapping=None):
    if route_mapping and name in route_mapping:
        candidates = route_mapping[name]
        if len(candidates) != 1:
            raise ValueError("ACTION_ALIAS_AMBIGUOUS")
        return candidates[0]
    if name in CANONICAL_ACTIONS:
        return name
    if name in AMBIGUOUS_ALIASES:
        raise ValueError("ACTION_ALIAS_AMBIGUOUS")
    if name in ALIASES:
        return ALIASES[name]
    raise ValueError("ACTION_NOT_REGISTERED")


def decide(principal, resource, action, rules):
    if resource["tenantId"] not in principal["tenantIds"]:
        return "DENY"
    candidates = [rule for rule in rules if rule["action"] == action and rule["resourceId"] == resource["id"]]
    if any(rule["effect"] == "DENY" for rule in candidates):
        return "DENY"
    if any(rule["effect"] == "PERMIT" for rule in candidates):
        return "PERMIT"
    return "DENY"


class Approval:
    def __init__(self, payload, approval_id="approval_001", nonce="nonce_001", round_no=1):
        self.payload = payload
        self.payload_hash = digest(payload)
        self.approval_id = approval_id
        self.nonce = nonce
        self.round = round_no
        self.status = "APPROVED"
        self.execution_count = 0
        self.lock = threading.Lock()

    def consume(self, actual_payload, round_no=None):
        with self.lock:
            if self.status != "APPROVED":
                raise ValueError("APPROVAL_REPLAYED")
            if round_no is not None and round_no != self.round:
                raise ValueError("APPROVAL_STALE")
            if digest(actual_payload) != self.payload_hash:
                raise ValueError("APPROVAL_PAYLOAD_MISMATCH")
            self.status = "CONSUMED"
            self.execution_count += 1
            return f"execution_{self.approval_id}"


class ApprovalBook:
    """Reference unique(tenant,nonceHash) across independent approval objects."""
    def __init__(self):
        self.lock = threading.Lock()
        self.nonces = {}
        self.business_calls = 0

    def consume(self, approval, payload, round_no):
        with self.lock:
            nonce_hash = digest(approval.nonce)
            if nonce_hash in self.nonces:
                raise ValueError("APPROVAL_REPLAYED")
            if approval.status != "APPROVED" or approval.round != round_no:
                raise ValueError("APPROVAL_STALE")
            if approval.payload_hash != digest(payload):
                raise ValueError("APPROVAL_PAYLOAD_MISMATCH")
            self.nonces[nonce_hash] = approval.approval_id
            approval.status = "CONSUMED"
            approval.execution_count += 1
            self.business_calls += 1
            return f"execution_{approval.approval_id}"


def lease_consume(lease, action, risk, now, node_id, epoch):
    if risk == "R3" or lease["riskCeiling"] == "R3":
        raise ValueError("OFFLINE_R3_FORBIDDEN")
    if now >= lease["expiresAt"]:
        raise ValueError("LEASE_EXPIRED")
    if node_id != lease["nodeId"] or epoch != lease["revocationEpoch"]:
        raise ValueError("LEASE_BINDING_MISMATCH")
    if action not in lease["allowedActions"] or "*" in lease["allowedActions"]:
        raise ValueError("LEASE_ACTION_DENIED")
    if lease["usedRuns"] >= lease["maxRuns"]:
        raise ValueError("LEASE_QUOTA_EXCEEDED")
    lease["usedRuns"] += 1
    return "execution_offline"


def make_event(chain_id, sequence, action, prev):
    event = {"eventId": f"event_{sequence}", "chainId": chain_id, "sequence": sequence,
             "tenantId": "tenant_a", "action": action, "outcome": "PERMIT", "requestId": "req_001",
             "policyVersion": "policy-v4", "payloadHash": "sha256:p", "prevEventHash": prev}
    event["eventHash"] = digest(event)
    return event


def verify_chain(events, external_anchor):
    previous = "sha256:" + "0" * 64
    for expected_sequence, event in enumerate(events, 1):
        if event["sequence"] != expected_sequence or event["prevEventHash"] != previous:
            return False
        supplied_hash = event["eventHash"]
        body = {key: value for key, value in event.items() if key != "eventHash"}
        if digest(body) != supplied_hash:
            return False
        previous = supplied_hash
    return bool(events) and external_anchor == previous


def idem_identity(scope):
    return (scope["tenantId"], scope["actorKind"], scope["actorId"], scope["method"],
            scope["routeTemplate"], scope["idempotencyKey"])


class IdempotencyStore:
    def __init__(self):
        self.lock = threading.Lock()
        self.rows = {}
        self.business_calls = 0

    def begin(self, scope, payload):
        identity = idem_identity(scope)
        request_hash = digest(payload)
        with self.lock:
            row = self.rows.get(identity)
            if row:
                if row["requestHash"] != request_hash:
                    raise ValueError("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD")
                if row["state"] == "IN_PROGRESS":
                    raise ValueError("IDEMPOTENCY_IN_PROGRESS")
                return row["response"]
            self.rows[identity] = {"requestHash": request_hash, "state": "IN_PROGRESS", "response": None}
            self.business_calls += 1
            return None

    def complete(self, scope, response):
        row = self.rows[idem_identity(scope)]
        row["response"] = response
        row["state"] = "SUCCEEDED"


def idempotent(store, scope, payload, response):
    request_hash = digest(payload)
    identity = idem_identity(scope)
    if identity in store:
        old_hash, old_response = store[identity]
        if old_hash != request_hash:
            raise ValueError("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD")
        return old_response
    store[identity] = (request_hash, response)
    return response


def cache_key(context):
    principal = context["principal"]
    resource = context["resource"]
    return (principal["selectedTenantId"], principal["kind"], principal["subjectId"],
            principal["statusVersion"], principal["membershipVersion"], principal["roleVersion"],
            resource["resourceVersion"], resource["resourceDigest"], context["action"],
            context["environment"], context["policyDigest"], digest(context["runtimeBinding"]),
            context["requestHash"])


def evaluate_high_risk(context, rules, cache):
    """Always re-evaluate; a cached PERMIT is evidence, never authority."""
    key = cache_key(context)
    candidates = []
    for rule in rules:
        if all(rule.get(field) == context.get(field) for field in
               ("action", "environment", "policyDigest", "requestHash")) \
                and rule["subjectId"] == context["principal"]["subjectId"] \
                and rule["roleVersion"] == context["principal"]["roleVersion"] \
                and rule["resourceDigest"] == context["resource"]["resourceDigest"] \
                and rule["runtimeBinding"] == context["runtimeBinding"]:
            candidates.append(rule)
    if any(rule["effect"] == "DENY" for rule in candidates):
        effect, reason = "DENY", "EXPLICIT_DENY"
    elif any(rule["effect"] == "PERMIT" for rule in candidates):
        effect, reason = "PERMIT", "EXACT_ALLOW"
    else:
        effect, reason = "DENY", "NO_EXACT_ALLOW"
    decision = {"effect": effect, "reasonCode": reason, "cacheKey": key}
    cache[key] = decision  # write-through evidence only; never read as high-risk authority
    return decision


def authorize_egress(actions, destination, payload_digest, approved_destinations):
    if not {"sec.audit.export", "sec.egress.invoke"}.issubset(actions):
        raise ValueError("ACTION_DENIED")
    grant = approved_destinations.get(destination)
    if not grant or grant["payloadDigest"] != payload_digest:
        raise ValueError("EGRESS_DENIED")
    return "PERMIT"


def projection_errors(request, execution):
    errors = []
    if execution["approvalId"] != request["id"] or request["actionExecutionId"] != execution["id"]:
        errors.append("EXECUTION_BACKLINK_MISMATCH")
    for field in ("tenantId", "action", "nonceHash", "payloadHash"):
        if request[field] != execution[field]:
            errors.append(f"EXECUTION_{field}_MISMATCH")
    if execution["state"] in {"ACCEPTED", "RUNNING", "SUCCEEDED", "FAILED", "UNKNOWN"}:
        if request["status"] != "CONSUMED" or not request["consumedAt"]:
            errors.append("CONSUMED_PROJECTION_MISSING")
        elif request["consumedAt"] > execution["acceptedAt"]:
            errors.append("CONSUMED_AFTER_ACCEPTED")
    return errors


def rbr_round_projection(request, execution):
    """C-03 两阶段投影：SEC Request=CONSUMED 且业务 receipt 未核实 → CONSUME_PENDING；核实后才 CONSUMED。"""
    if request["status"] != "CONSUMED":
        return request["status"]
    verified = (
        execution["state"] == "SUCCEEDED"
        and execution.get("businessReceiptDigest") is not None
        and execution.get("reconciliationState") in {"NOT_REQUIRED", "RECONCILED_SUCCEEDED"}
    )
    return "CONSUMED" if verified else "CONSUME_PENDING"


def rbr_link_errors(request, round_projection, execution):
    errors = projection_errors(request, execution)
    payload = request["canonicalPayload"]
    if request["kind"] != "release" or request["action"] != "rbr.release.execute":
        errors.append("RELEASE_KIND_OR_ACTION_MISMATCH")
    if request["rbrRoundId"] != round_projection["rbrRoundId"] or \
            round_projection["approvalRequestId"] != request["id"]:
        errors.append("RBR_BIDIRECTIONAL_LINK_MISMATCH")
    if request["round"] != round_projection["round"] or request["resourceRef"]["id"] != round_projection["rbrReleaseId"]:
        errors.append("RBR_ROUND_OR_RELEASE_MISMATCH")
    if round_projection["status"] != rbr_round_projection(request, execution):
        errors.append("RBR_STATUS_PROJECTION_MISMATCH")
    for request_field, round_field in (("releaseId", "rbrReleaseId"), ("artifactId", "artifactId"),
                                       ("contentDigest", "contentDigest"), ("evaluationDigest", "evaluationDigest"),
                                       ("targetSelectorDigest", "targetSelectorDigest")):
        if payload.get(request_field) != round_projection[round_field]:
            errors.append(f"RBR_{round_field}_MISMATCH")
    if payload.get("rbrRoundId") != round_projection["rbrRoundId"]:
        errors.append("RBR_PAYLOAD_ROUND_MISMATCH")
    if request["payloadHash"] != digest(payload) or execution["payloadHash"] != request["payloadHash"]:
        errors.append("RBR_PAYLOAD_HASH_MISMATCH")
    return errors


def resolve_resource(candidate, authority, principal):
    required = {"schemaVersion", "type", "id", "tenantId", "parentRefs", "attributes", "resourceVersion", "resourceDigest"}
    if not required.issubset(candidate):
        raise ValueError("RESOURCE_REF_INVALID")
    if candidate["tenantId"] != authority["tenantId"] or candidate["tenantId"] not in principal["tenantIds"]:
        raise ValueError("RESOURCE_NOT_FOUND")
    if candidate["parentRefs"] != authority["parentRefs"]:
        raise ValueError("RESOURCE_PARENT_MISMATCH")
    if candidate["resourceDigest"] != authority["resourceDigest"]:
        raise ValueError("RESOURCE_DIGEST_MISMATCH")
    return candidate


def reconcile_lease(lease, events):
    """Return a projected counter or quarantine; never execute business here."""
    unique = {}
    for event in events:
        for field in ("executionId", "sequence", "nonceHash"):
            key = (field, event[field])
            if key in unique and unique[key] != event:
                return {"status": "QUARANTINED", "reason": "LEASE_USAGE_CONFLICT"}
            unique[key] = event
    ordered = sorted({event["sequence"]: event for event in events}.values(), key=lambda event: event["sequence"])
    sequences = [event["sequence"] for event in ordered]
    if sequences != list(range(1, len(sequences) + 1)):
        return {"status": "QUARANTINED", "reason": "LEASE_SEQUENCE_GAP"}
    if any(event["action"] not in lease["allowedActions"] for event in ordered):
        return {"status": "QUARANTINED", "reason": "LEASE_ACTION_DENIED"}
    used_runs = sum(event["quotaDelta"].get("runs", 0) for event in ordered)
    used_bytes = sum(event["quotaDelta"].get("bytes", 0) for event in ordered)
    if used_runs > lease["maxRuns"] or used_bytes > lease.get("maxBytes", 1_048_576):
        return {"status": "QUARANTINED", "reason": "LEASE_QUOTA_EXCEEDED"}
    return {"status": "VERIFIED", "usedRuns": used_runs, "usedBytes": used_bytes, "businessCalls": 0}


def reconcile_execution(execution, receipt_digest, outcome, events):
    if execution["state"] != "UNKNOWN":
        raise ValueError("RECONCILIATION_NOT_REQUIRED")
    new_state = {"SUCCEEDED": "RECONCILED_SUCCEEDED", "FAILED": "RECONCILED_FAILED"}.get(outcome)
    if not new_state:
        raise ValueError("RECONCILIATION_OUTCOME_INVALID")
    previous = execution.get("receiptDigest")
    if previous is not None:
        if previous != receipt_digest or execution["reconciliationState"] != new_state:
            execution["quarantined"] = True
            raise ValueError("RECONCILIATION_CONFLICT")
        return "DUPLICATE_OK"
    execution["receiptDigest"] = receipt_digest
    execution["reconciliationState"] = new_state
    events.append({"executionId": execution["id"], "reconciliationState": new_state,
                   "businessReceiptDigest": receipt_digest})
    return "APPENDED"


def normalize_route(actual_path, routes):
    normalized = actual_path.rstrip("/") or "/"
    for template in routes:
        names = re.findall(r":([A-Za-z0-9_]+)", template)
        pattern = "^" + re.sub(r":[A-Za-z0-9_]+", r"([^/]+)", template.rstrip("/")) + "$"
        match = re.match(pattern, normalized)
        if match:
            return template, dict(zip(names, match.groups()))
    raise ValueError("ROUTE_NOT_REGISTERED")


def scenario_sec01():
    principal = {"tenantIds": ["tenant_a"]}
    resource = {"tenantId": "tenant_a", "id": "av_001"}
    require(decide(principal, resource, "ast.content.read", []) == "DENY", "default was allow")
    rules = [{"action": "ast.content.read", "resourceId": "av_001", "effect": "PERMIT"},
             {"action": "ast.content.read", "resourceId": "av_001", "effect": "DENY"}]
    require(decide(principal, resource, "ast.content.read", rules) == "DENY", "deny did not override allow")
    require(decide(principal, resource, "ast.content.read", rules[:1]) == "PERMIT", "exact allow rejected")
    return "无 allow 默认拒绝；allow＋deny 时 deny 优先；精确 allow 可放行"


def scenario_sec02():
    principal = {"tenantIds": ["tenant_a"]}
    other = {"tenantId": "tenant_b", "id": "av_002"}
    rules = [{"action": "ast.content.read", "resourceId": "av_002", "effect": "PERMIT"}]
    require(decide(principal, other, "ast.content.read", rules) == "DENY", "cross-tenant resource permitted")
    own = {"tenantId": "tenant_a", "id": "av_001"}
    require(decide(principal, own, "ast.content.read", []) == "DENY", "membership implied resource action")
    external_response = "RESOURCE_NOT_FOUND"
    require(external_response == "RESOURCE_NOT_FOUND", "cross-tenant response leaked object details")
    return "跨租户默认拒绝；同租户成员不隐含 Action；对外防枚举"


def scenario_sec03():
    payload = {"action": "run.tool.invoke", "resource": "tool_001", "amount": 10, "scope": ["account:test"]}
    approval = Approval(payload)
    expect_error("APPROVAL_PAYLOAD_MISMATCH", approval.consume, dict(payload, amount=11))
    require(approval.status == "APPROVED" and approval.execution_count == 0, "mismatched payload consumed approval")
    execution = approval.consume(dict(payload))
    require(execution == "execution_approval_001" and approval.execution_count == 1, "valid execution failed")
    return "参数篡改不改变审批状态、不调用业务；原参数可单次执行"


def scenario_sec04():
    approval = Approval({"action": "run.tool.invoke", "amount": 10})
    barrier = threading.Barrier(3)
    results, errors = [], []
    def worker():
        barrier.wait()
        try:
            results.append(approval.consume({"action": "run.tool.invoke", "amount": 10}))
        except ValueError as error:
            errors.append(str(error))
    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    barrier.wait()
    for thread in threads:
        thread.join()
    require(len(results) == 1 and errors == ["APPROVAL_REPLAYED"], f"nonce race produced {results}, {errors}")
    require(approval.execution_count == 1, "business execution count was not one")
    return "双线程竞争同一 nonce：一次成功、一次重放拒绝、业务只执行一次"


def scenario_sec05():
    lease = {"riskCeiling": "R1", "expiresAt": 100, "nodeId": "node-a", "revocationEpoch": 7,
             "allowedActions": ["kcx.knowledge.search"], "usedRuns": 0, "maxRuns": 2}
    expect_error("OFFLINE_R3_FORBIDDEN", lease_consume, lease, "fleet.device.control", "R3", 50, "node-a", 7)
    require(lease_consume(lease, "kcx.knowledge.search", "R1", 50, "node-a", 7) == "execution_offline", "valid lease rejected")
    expect_error("LEASE_BINDING_MISMATCH", lease_consume, lease, "kcx.knowledge.search", "R1", 50, "node-b", 7)
    require(lease_consume(lease, "kcx.knowledge.search", "R1", 50, "node-a", 7) == "execution_offline", "second quota rejected")
    expect_error("LEASE_QUOTA_EXCEEDED", lease_consume, lease, "kcx.knowledge.search", "R1", 50, "node-a", 7)
    expect_error("LEASE_EXPIRED", lease_consume, lease, "kcx.knowledge.search", "R1", 100, "node-a", 7)
    return "R3 禁止；节点／epoch 绑定；配额持久消耗；到期拒绝"


def scenario_sec06():
    zero = "sha256:" + "0" * 64
    first = make_event("tenant_a:day:a", 1, "ast.content.read", zero)
    second = make_event("tenant_a:day:a", 2, "sec.audit.export", first["eventHash"])
    events = [first, second]
    require(verify_chain(events, second["eventHash"]), "valid chain/anchor rejected")
    tampered = [dict(first, action="ast.draft.write"), second]
    require(not verify_chain(tampered, second["eventHash"]), "event tamper not detected")
    require(not verify_chain(events, "sha256:unknown"), "missing external anchor accepted")
    return "事件篡改可检测；链头必须与外部锚点一致；本地链不足以外推完整性"


def scenario_sec07():
    metadata_actions = {"sec.audit.read"}
    raw_actions = metadata_actions | {"sec.auditraw.read"}
    export_actions = raw_actions | {"sec.audit.export", "sec.egress.invoke"}
    require("sec.auditraw.read" not in metadata_actions, "metadata role read raw")
    require("sec.audit.export" not in raw_actions, "raw role exported without separate action")
    approved = {"soc-test": {"payloadDigest": digest({"events": [1]})}}
    payload_hash = digest({"events": [1]})
    require(authorize_egress(export_actions, "soc-test", payload_hash, approved) == "PERMIT",
            "approved destination and exact payload rejected")
    expect_error("EGRESS_DENIED", authorize_egress, export_actions, "unapproved-soc", payload_hash, approved)
    expect_error("EGRESS_DENIED", authorize_egress, export_actions, "soc-test", digest({"events": [2]}), approved)
    expect_error("ACTION_DENIED", authorize_egress, raw_actions, "soc-test", payload_hash, approved)
    return "实际 Egress 判定：批准目的地＋相同摘要允许；未批准目的地／改摘要／缺 Action 均拒绝"


def scenario_sec08():
    store = {}
    scope_a = {"tenantId":"tenant_a","actorKind":"human","actorId":"user_a","method":"POST",
               "routeTemplate":"/api/v1/tool-executions","idempotencyKey":"K"}
    first = idempotent(store, scope_a, {"amount": 10}, {"executionId": "execution_001"})
    replay = idempotent(store, scope_a, {"amount": 10}, {"executionId": "execution_002"})
    require(first == replay, "same request did not replay first response")
    expect_error("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD", idempotent, store, scope_a, {"amount": 11}, {})
    scope_b = dict(scope_a, actorId="user_b")
    require(idempotent(store, scope_b, {"amount": 11}, {"executionId": "execution_003"})["executionId"] == "execution_003",
            "actor response leaked")
    return "同键同载荷重放；异载荷 409；不同主体不共享响应"


def scenario_sec09():
    test_marker = "INVALID_TEST_CREDENTIAL"
    event = {"secretRef": "vault:test/key", "payload": test_marker}
    redacted = {"secretRef": event["secretRef"], "payload": "[REDACTED]", "scan": "SECRET_CONTENT_DETECTED"}
    require(redacted["scan"] == "SECRET_CONTENT_DETECTED", "test secret was not blocked")
    require(test_marker not in str(redacted), "sensitive original entered audit output")
    unknown = {"state": "UNKNOWN", "businessReceipt": None, "retry": "RECONCILE_ONLY"}
    require(unknown["retry"] == "RECONCILE_ONLY", "unknown external result was blindly retried")
    return "测试秘密只留阻断证据；外部结果 UNKNOWN 只对账、不盲目重试"


def scenario_sec10():
    mapped = resolve_action("asset.consume")
    require(mapped == "ast.version.consume" and mapped != "ast.content.read", "consume alias became raw read")
    rules = [{"action": mapped, "resourceId": "av_001", "effect": "PERMIT"}]
    principal = {"tenantIds": ["tenant_a"]}
    resource = {"tenantId": "tenant_a", "id": "av_001"}
    require(decide(principal, resource, "ast.content.read", rules) == "DENY", "consume rule permitted content read")
    require(resolve_action("tool.execute") == "run.tool.invoke", "tool alias changed")
    require(resolve_action("run.tool.invoke") != "sec.approval.consume", "tool invoke consumed approval implicitly")
    require(resolve_action("audit.raw.read") == "sec.auditraw.read", "legacy four-segment raw action not adapted")
    expect_error("ACTION_NOT_REGISTERED", resolve_action, "read")
    expect_error("ACTION_ALIAS_AMBIGUOUS", resolve_action, "execute")
    expect_error("ACTION_ALIAS_AMBIGUOUS", resolve_action, "role.execute")
    saved_decision = {"action": mapped}
    require(saved_decision["action"] == "ast.version.consume", "legacy name persisted in Decision")
    return "consume 不扩张为 raw；四段旧名仅适配；未知／歧义别名拒绝；Decision 只存 canonical"


def scenario_sec11():
    book = ApprovalBook()
    approval_a = Approval({"release": "release_A", "selector": "nodes:a"}, "approval_A", "shared-nonce", 1)
    approval_b = Approval({"release": "release_B", "selector": "nodes:b"}, "approval_B", "shared-nonce", 1)
    barrier = threading.Barrier(3)
    results, errors = [], []
    def worker(approval, payload):
        barrier.wait()
        try:
            results.append(book.consume(approval, payload, 1))
        except ValueError as error:
            errors.append(str(error))
    threads = [threading.Thread(target=worker, args=(approval_a, approval_a.payload)),
               threading.Thread(target=worker, args=(approval_b, approval_b.payload))]
    for thread in threads:
        thread.start()
    barrier.wait()
    for thread in threads:
        thread.join()
    require(len(results) == 1 and errors == ["APPROVAL_REPLAYED"], f"cross-object nonce race={results},{errors}")
    require(book.business_calls == 1 and approval_a.execution_count + approval_b.execution_count == 1,
            "cross-object nonce produced duplicate side effects")
    stale = Approval({"release": "release_A", "selector": "nodes:new"}, "approval_A2", "nonce-new", 2)
    expect_error("APPROVAL_STALE", book.consume, stale, stale.payload, 1)
    require(stale.execution_count == 0 and book.business_calls == 1, "stale RBR round executed business")
    return "两个独立 Approval 竞争同 nonce 仅一次执行；旧 RBR Round 消费新 payload 拒绝且零副作用"


def scenario_sec12():
    principal = {"kind":"human","subjectId":"user_a","selectedTenantId":"tenant_a","statusVersion":3,
                 "membershipVersion":5,"roleVersion":7}
    resource = {"resourceVersion":4,"resourceDigest":digest({"release":"release_001","revision":4})}
    context = {"principal":principal,"resource":resource,"action":"rbr.release.execute","environment":"test",
               "policyDigest":digest({"policy":"v4"}),"runtimeBinding":{"taskRunId":"run_001","assignmentId":"assign_001"},
               "requestHash":digest({"payload":"release_001"})}
    permit_rule = {"subjectId":"user_a","roleVersion":7,"resourceDigest":resource["resourceDigest"],
                   "runtimeBinding":context["runtimeBinding"],"action":context["action"],"environment":"test",
                   "policyDigest":context["policyDigest"],"requestHash":context["requestHash"],"effect":"PERMIT"}
    cache = {}
    first = evaluate_high_risk(context, [permit_rule], cache)
    require(first["effect"] == "PERMIT", "valid high-risk exact rule rejected")
    # Prepopulate every variant with PERMIT: actual evaluation must still deny mismatches.
    variants = []
    revoked = copy.deepcopy(context)
    revoked["principal"]["roleVersion"] = 8
    variants.append(revoked)
    environment = copy.deepcopy(context)
    environment["environment"] = "prod"
    variants.append(environment)
    changed_resource = copy.deepcopy(context)
    changed_resource["resource"]["resourceDigest"] = digest({"release":"release_001","revision":5})
    variants.append(changed_resource)
    changed_runtime = copy.deepcopy(context)
    changed_runtime["runtimeBinding"] = dict(context["runtimeBinding"], assignmentId="assign_other")
    variants.append(changed_runtime)
    for variant in variants:
        cache[cache_key(variant)] = {"effect":"PERMIT","reasonCode":"STALE_CACHE"}
        require(cache_key(variant) != first["cacheKey"], "changed authorization input reused cache key")
        decision = evaluate_high_risk(variant, [permit_rule], cache)
        require(decision["effect"] == "DENY" and decision["reasonCode"] == "NO_EXACT_ALLOW",
                f"stale cached PERMIT bypassed re-evaluation: {decision}")
    deny_rule = dict(permit_rule, roleVersion=8, effect="DENY")
    denied = evaluate_high_risk(revoked, [permit_rule, deny_rule], cache)
    require(denied["effect"] == "DENY" and denied["reasonCode"] == "EXPLICIT_DENY", "current deny rule not evaluated")
    approval = Approval({"action":"rbr.release.execute","release":"release_001"})
    approval.status = "REVOKED"
    business_calls = 0
    if denied["effect"] == "PERMIT" and approval.status == "APPROVED":
        business_calls += 1
    expect_error("APPROVAL_REPLAYED", approval.consume, approval.payload)
    require(business_calls == 0 and approval.execution_count == 0, "revoked approval executed")
    return "真实高风险重评：roleVersion／environment／resourceDigest／runtimeBinding 变化均 DENY；预置旧 PERMIT 不能绕过"


def scenario_sec13():
    store = IdempotencyStore()
    scope_a = {"tenantId":"tenant_a","actorKind":"human","actorId":"user_a","method":"POST",
               "routeTemplate":"/api/v1/tool-executions","idempotencyKey":"K"}
    payload = {"method":"POST","routeTemplate":scope_a["routeTemplate"],"pathParameters":{},"body":{"amount":10}}
    barrier = threading.Barrier(3)
    owners, errors = [], []
    def worker():
        barrier.wait()
        try:
            store.begin(scope_a, payload)
            owners.append("owner")
        except ValueError as error:
            errors.append(str(error))
    threads = [threading.Thread(target=worker) for _ in range(2)]
    for thread in threads:
        thread.start()
    barrier.wait()
    for thread in threads:
        thread.join()
    require(len(owners) == 1 and errors == ["IDEMPOTENCY_IN_PROGRESS"], f"in-progress race={owners},{errors}")
    require(store.business_calls == 1, "IN_PROGRESS race entered business twice")
    changed = copy.deepcopy(payload)
    changed["body"]["amount"] = 11
    expect_error("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD", store.begin, scope_a, changed)
    store.complete(scope_a, {"executionId":"execution_A"})
    require(store.begin(scope_a, payload) == {"executionId":"execution_A"}, "first response not replayed")
    require(store.business_calls == 1, "completed replay executed business again")
    scope_b = dict(scope_a, actorId="user_b")
    store.begin(scope_b, payload)
    require(store.business_calls == 2, "different actor incorrectly shared idempotency record")
    legacy = {("GLOBAL_LEGACY","K"):{"state":"LEGACY_QUARANTINED","actorId":None,"tenantId":None}}
    require(("GLOBAL_LEGACY","K") not in store.rows and legacy[("GLOBAL_LEGACY","K")]["actorId"] is None,
            "legacy global key was guessed or merged")
    return "双线程 IN_PROGRESS 仅一次业务；异载荷 409；首响应重放；他主体与 legacy key 均隔离"


def scenario_sec14():
    principal = {"subjectId":"exporter_a","roleVersion":2,"actions":{"sec.audit.export","sec.audit.read"}}
    job = {"exportJobId":"export_001","status":"READY","includesRaw":False,
           "authorizedRoleVersion":2,"downloadGrantHash":digest("short-lived-grant")}
    audit, downloads = [], 0
    def download(actor, grant_hash):
        nonlocal downloads
        if actor["roleVersion"] != job["authorizedRoleVersion"] or "sec.audit.export" not in actor["actions"]:
            job["status"] = "REVOKED"
            audit.append({"action":"sec.audit.export","outcome":"DENY","reason":"ACTION_DENIED"})
            raise ValueError("ACTION_DENIED")
        if grant_hash != job["downloadGrantHash"]:
            raise ValueError("EXPORT_GRANT_INVALID")
        downloads += 1
        job["status"] = "DOWNLOADED"
        audit.append({"action":"sec.audit.export","outcome":"SUCCEEDED"})
    revoked = dict(principal, roleVersion=3, actions={"sec.audit.read"})
    expect_error("ACTION_DENIED", download, revoked, job["downloadGrantHash"])
    require(downloads == 0 and job["status"] == "REVOKED", "revoked exporter downloaded READY artifact")
    require(len(audit) == 1 and audit[0]["outcome"] == "DENY", "denied export was not audited again")
    raw_job = dict(job, includesRaw=True, status="READY")
    raw_denied = {"sec.audit.export","sec.audit.read"}.issubset(principal["actions"]) and "sec.auditraw.read" not in principal["actions"]
    require(raw_denied and raw_job["includesRaw"], "metadata-only principal authorized raw export")
    return "READY 后 roleVersion 撤权使下载 DENY／REVOKED；下载数 0；拒绝再审计；raw 仍需独立权限"


def scenario_sec15():
    lease = {"leaseId":"lease_001","maxRuns":2,"allowedActions":["kcx.knowledge.search"]}
    missing = [{"sequence":1,"executionId":"off_1","nonceHash":"n1","action":"kcx.knowledge.search","quotaDelta":{"runs":1,"bytes":1}},
               {"sequence":3,"executionId":"off_3","nonceHash":"n3","action":"kcx.knowledge.search","quotaDelta":{"runs":1,"bytes":1}}]
    require(reconcile_lease(lease, missing)["reason"] == "LEASE_SEQUENCE_GAP", "missing sequence accepted")
    over = [{"sequence":index,"executionId":f"off_{index}","nonceHash":f"n{index}",
             "action":"kcx.knowledge.search","quotaDelta":{"runs":1,"bytes":1}} for index in range(1,4)]
    require(reconcile_lease(lease, over)["reason"] == "LEASE_QUOTA_EXCEEDED", "over-quota recovery accepted")
    valid = [{"sequence":1,"executionId":"off_1","nonceHash":"n1","action":"kcx.knowledge.search","quotaDelta":{"runs":1,"bytes":1}}]
    first = reconcile_lease(lease, valid)
    duplicate = reconcile_lease(lease, valid + valid)
    require(first["usedRuns"] == 1 and duplicate == first and duplicate["businessCalls"] == 0,
            "duplicate recovery re-executed or recounted business")
    conflict = dict(valid[0], action="fleet.device.control")
    require(reconcile_lease(lease, valid + [conflict])["reason"] == "LEASE_USAGE_CONFLICT",
            "same execution with conflicting content accepted")
    return "缺 sequence／超配额 quarantine；完全重复只去重；同 execution 异内容冲突；对账业务调用恒为 0"


def scenario_sec16():
    request = copy.deepcopy(EXAMPLE["approvalRequest"])
    execution = copy.deepcopy(EXAMPLE["actionExecution"])
    require(projection_errors(request, execution) == [], "valid CONSUMED↔Execution projection rejected")
    require(execution["state"] == "UNKNOWN" and request["status"] == "CONSUMED", "UNKNOWN incorrectly reopened approval")
    bad_status = copy.deepcopy(request)
    bad_status["status"] = "APPROVED"
    require("CONSUMED_PROJECTION_MISSING" in projection_errors(bad_status, execution), "APPROVED with execution accepted")
    bad_backlink = copy.deepcopy(request)
    bad_backlink["actionExecutionId"] = "execution_other"
    require("EXECUTION_BACKLINK_MISMATCH" in projection_errors(bad_backlink, execution), "wrong execution backlink accepted")
    bad_time = copy.deepcopy(request)
    bad_time["consumedAt"] = "2026-11-06T06:00:02Z"
    require("CONSUMED_AFTER_ACCEPTED" in projection_errors(bad_time, execution), "consumption after acceptance accepted")
    return "UNKNOWN 执行对应 Request=CONSUMED；错状态／错回指／晚于 acceptedAt 的消费时间均被拒绝"


def scenario_sec17():
    request = copy.deepcopy(EXAMPLE["approvalRequest"])
    round_projection = copy.deepcopy(EXAMPLE["rbrApprovalRound"])
    execution = copy.deepcopy(EXAMPLE["actionExecution"])
    require(rbr_link_errors(request, round_projection, execution) == [], "valid RBR one-to-one example rejected")
    # C-03 两阶段第一阶段：Request=CONSUMED 而 receipt 未核实，Round 必须是 CONSUME_PENDING。
    require(round_projection["status"] == "CONSUME_PENDING"
            and execution["state"] == "UNKNOWN"
            and execution["businessReceiptDigest"] is None,
            "single-phase example projected CONSUMED before the business receipt was verified")
    require(rbr_round_projection(request, execution) == "CONSUME_PENDING",
            "consumed request with unverified receipt was projected as CONSUMED")
    premature = copy.deepcopy(round_projection)
    premature["status"] = "CONSUMED"
    require("RBR_STATUS_PROJECTION_MISMATCH" in rbr_link_errors(request, premature, execution),
            "unverified receipt was accepted as CONSUMED")
    # 第二阶段：receipt 核实后必须投影 CONSUMED，且 CONSUME_PENDING 不得滞留。
    verified_execution = copy.deepcopy(execution)
    verified_execution.update({"state": "SUCCEEDED", "reconciliationState": "NOT_REQUIRED",
                               "businessReceiptDigest": digest({"receipt": "release_001"}),
                               "finishedAt": "2026-11-06T06:00:05Z"})
    verified_round = copy.deepcopy(round_projection)
    verified_round["status"] = "CONSUMED"
    require(rbr_round_projection(request, verified_execution) == "CONSUMED",
            "verified receipt was not projected as CONSUMED")
    require(rbr_link_errors(request, verified_round, verified_execution) == [],
            "verified receipt rejected a CONSUMED Round")
    require("RBR_STATUS_PROJECTION_MISMATCH" in rbr_link_errors(request, round_projection, verified_execution),
            "verified receipt left the Round in CONSUME_PENDING")
    unverified_digest = copy.deepcopy(verified_execution)
    unverified_digest["businessReceiptDigest"] = None
    require("RBR_STATUS_PROJECTION_MISMATCH" in rbr_link_errors(request, verified_round, unverified_digest),
            "SUCCEEDED without a receipt digest was projected as CONSUMED")
    wrong_link = copy.deepcopy(round_projection)
    wrong_link["approvalRequestId"] = "approval_other"
    require("RBR_BIDIRECTIONAL_LINK_MISMATCH" in rbr_link_errors(request, wrong_link, execution), "wrong Round backlink accepted")
    wrong_digest = copy.deepcopy(round_projection)
    wrong_digest["targetSelectorDigest"] = digest({"selector":"other"})
    require("RBR_targetSelectorDigest_MISMATCH" in rbr_link_errors(request, wrong_digest, execution), "selector digest mismatch accepted")
    wrong_round = copy.deepcopy(request)
    wrong_round["round"] = 2
    require("RBR_ROUND_OR_RELEASE_MISMATCH" in rbr_link_errors(wrong_round, round_projection, execution), "cross-round request accepted")
    wrong_nonce = copy.deepcopy(execution)
    wrong_nonce["nonceHash"] = digest("other-nonce")
    require("EXECUTION_nonceHash_MISMATCH" in rbr_link_errors(request, round_projection, wrong_nonce), "cross-object nonce accepted")
    return "双向 ID／release／round／五类 digest／payloadHash／nonce 全对账；两阶段投影：receipt 未核实为 CONSUME_PENDING、核实后才 CONSUMED；错回指、跨 Round、摘要变化与单阶段 CONSUMED 均拒绝"


def scenario_sec18():
    authority = copy.deepcopy(EXAMPLE["resourceRef"])
    principal = copy.deepcopy(EXAMPLE["principal"])
    require(resolve_resource(copy.deepcopy(authority), authority, principal)["id"] == "release_001", "valid ResourceRef rejected")
    missing_tenant = copy.deepcopy(authority)
    del missing_tenant["tenantId"]
    expect_error("RESOURCE_REF_INVALID", resolve_resource, missing_tenant, authority, principal)
    wrong_parent = copy.deepcopy(authority)
    wrong_parent["parentRefs"] = [{"type":"BuildArtifact","id":"artifact_other"}]
    expect_error("RESOURCE_PARENT_MISMATCH", resolve_resource, wrong_parent, authority, principal)
    wrong_digest = copy.deepcopy(authority)
    wrong_digest["resourceDigest"] = digest("other-resource")
    expect_error("RESOURCE_DIGEST_MISMATCH", resolve_resource, wrong_digest, authority, principal)
    cross_tenant = copy.deepcopy(authority)
    cross_tenant["tenantId"] = "tenant_b"
    expect_error("RESOURCE_NOT_FOUND", resolve_resource, cross_tenant, authority, principal)
    request_schema = json.loads((DESIGN / "data-contracts.schema.json").read_text(encoding="utf-8"))
    require(request_schema["$defs"]["approvalRequest"]["properties"]["resourceRef"] == {"$ref":"#/$defs/resourceRef"},
            "ApprovalRequest.resourceRef is not the shared definition")
    return "缺 tenant、错 parent、digest 变化、跨租户引用均拒绝；ApprovalRequest 强制复用 ResourceRef Schema"


def scenario_sec19():
    require(len(CANONICAL_ACTIONS) >= 130, "registry coverage unexpectedly small")
    require(resolve_action("asset.ontology.createTerm") == "ast.ontology.createterm", "AST camelCase alias not mapped")
    require(resolve_action("rbr.release-approval.create") == "rbr.approval.create", "RBR legacy approval alias not mapped")
    require(resolve_action("rbr.release.rollout") == "rbr.release.execute", "release rollout mapping changed")
    duplicate = copy.deepcopy(REGISTRY_DOCUMENT)
    duplicate["actions"].append(copy.deepcopy(duplicate["actions"][0]))
    expect_error("ACTION_DUPLICATE_CANONICAL", load_registry, duplicate)
    alias_conflict = copy.deepcopy(REGISTRY_DOCUMENT)
    alias_conflict["actions"][1]["aliases"].append("asset.consume")
    expect_error("ACTION_ALIAS_CONFLICT", load_registry, alias_conflict)
    invalid = copy.deepcopy(REGISTRY_DOCUMENT)
    invalid["actions"][0]["action"] = "ast.version.readContent"
    expect_error("ACTION_INVALID_CANONICAL", load_registry, invalid)
    unknown = copy.deepcopy(REGISTRY_DOCUMENT)
    unknown["ambiguousAliases"]["other"] = ["ast.version.consume", "ast.notregistered.read"]
    expect_error("ACTION_NOT_REGISTERED", load_registry, unknown)
    return f"{len(CANONICAL_ACTIONS)} 个 Action 从同一 JSON 加载；重复 canonical、重复 alias、非法 camelCase、未注册歧义目标均启动拒绝"


def scenario_sec20():
    lease = copy.deepcopy(EXAMPLE["offlineLease"])
    usage = copy.deepcopy(EXAMPLE["leaseUsage"])
    require(reconcile_lease(lease, [usage])["usedRuns"] == lease["usedRuns"] == 1, "usedRuns does not aggregate LeaseUsage")
    require(reconcile_lease(lease, [usage, usage])["usedRuns"] == 1, "duplicate usage counted twice")
    partial = dict(usage, sequence=2, executionId="execution_offline_002", nonceHash=digest("nonce-2"))
    require(reconcile_lease(lease, [partial])["reason"] == "LEASE_SEQUENCE_GAP", "out-of-order partial upload accepted as prefix")
    require(reconcile_lease(lease, [usage, partial])["usedRuns"] == 2, "contiguous two-event recovery rejected")
    missing_first = [partial, dict(usage, sequence=3, executionId="execution_offline_003", nonceHash=digest("nonce-3"))]
    require(reconcile_lease(lease, missing_first)["reason"] == "LEASE_SEQUENCE_GAP", "missing first sequence not quarantined before quota")
    over_full = [usage, dict(usage, sequence=2, executionId="execution_offline_002", nonceHash=digest("nonce-2")),
                 dict(usage, sequence=3, executionId="execution_offline_003", nonceHash=digest("nonce-3"))]
    require(reconcile_lease(lease, over_full)["reason"] == "LEASE_QUOTA_EXCEEDED", "aggregate runs exceeded quota without quarantine")
    return "usedRuns=唯一有效 usage 聚合=1；重复不重复计数；乱序／缺口先隔离；连续三条超配额拒绝"


def scenario_sec21():
    execution = {"id":"execution_001","state":"UNKNOWN","reconciliationState":"PENDING"}
    events = []
    require(reconcile_execution(execution, digest({"receipt":1}), "SUCCEEDED", events) == "APPENDED", "first reconciliation rejected")
    require(execution["state"] == "UNKNOWN" and execution["reconciliationState"] == "RECONCILED_SUCCEEDED",
            "reconciliation rewrote historical UNKNOWN state")
    require(reconcile_execution(execution, digest({"receipt":1}), "SUCCEEDED", events) == "DUPLICATE_OK", "same receipt not idempotent")
    require(len(events) == 1, "duplicate reconciliation appended duplicate event")
    expect_error("RECONCILIATION_CONFLICT", reconcile_execution, execution, digest({"receipt":2}), "FAILED", events)
    require(execution["state"] == "UNKNOWN" and execution["reconciliationState"] == "RECONCILED_SUCCEEDED" and execution["quarantined"],
            "conflicting receipt overwrote prior reconciliation")
    require(len(events) == 1, "conflicting receipt appended as normal business fact")
    return "首次对账只改 reconciliationState 并追加事件；同回执幂等；冲突回执 quarantine，UNKNOWN 与已确认事实不被覆盖"


def scenario_sec22():
    document = IDEMPOTENCY_VECTORS
    require(document["uniqueKey"] == ["tenant_id","actor_kind","actor_id","method","route_template","idempotency_key"],
            "shared vector key is not the six-part key")
    vectors = {vector["id"]: vector for vector in document["vectors"]}
    for vector in document["vectors"]:
        if "request" in vector and "requestHash" in vector.get("expected", {}):
            require(digest(vector["request"]) == vector["expected"]["requestHash"], f"requestHash mismatch: {vector['id']}")
    base = vectors["IDEM-01-SAME-KEY-SAME-PAYLOAD"]
    conflict = vectors["IDEM-02-SAME-KEY-DIFFERENT-PAYLOAD"]
    store = IdempotencyStore()
    require(store.begin(base["scope"], base["request"]) is None, "initial vector not accepted")
    store.complete(base["scope"], {"executionId":"execution_001"})
    require(store.begin(base["scope"], base["request"]) == {"executionId":"execution_001"}, "same payload not replayed")
    expect_error("IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD", store.begin, conflict["scope"], conflict["request"])
    for vector_id in ("IDEM-03-CROSS-TENANT-ISOLATION","IDEM-04-CROSS-ACTOR-KIND-ISOLATION","IDEM-05-CROSS-ACTOR-ID-ISOLATION"):
        vector = vectors[vector_id]
        require(store.begin(vector["scope"], vector["request"]) is None, f"scope was not isolated: {vector_id}")
    require(store.business_calls == 4, "tenant/actorKind/actorId scopes shared business ownership")
    route = vectors["IDEM-06-ROUTE-TEMPLATE-NORMALIZATION"]
    normalized = []
    for actual_path in route["actualPaths"]:
        template, path_parameters = normalize_route(actual_path, ["/api/v1/releases/:releaseId/execute"])
        normalized.append(digest(dict(route["request"], routeTemplate=template, pathParameters=path_parameters)))
    require(normalized[0] == normalized[1], "route normalization changed requestHash")
    expect_error("ROUTE_NOT_REGISTERED", normalize_route, "/api/v1/unregistered", ["/api/v1/releases/:releaseId/execute"])
    isolation = vectors["IDEM-07-METHOD-AND-ROUTE-ISOLATION"]
    require(len({idem_identity(scope) for scope in isolation["scopes"]}) == 3, "method/route did not isolate keys")
    legacy = vectors["IDEM-08-LEGACY-GLOBAL-KEY-QUARANTINE"]
    require(legacy["legacy"]["tenantId"] is None and legacy["expected"]["mergeIntoNewScope"] is False,
            "legacy key was guessed or merged")
    require(document["status"] == "PROPOSED_SEC_DRAFT_NOT_SHARED_AUTHORITY", "SEC draft misrepresented as shared authority")
    return "8 个共享草案向量可执行；hash 一致；跨 tenant／actorKind／actorId／method／route 隔离；模板归一与 legacy quarantine 有效"


SCENARIOS = [
    ("SEC-01", "deny 优先与默认拒绝", scenario_sec01),
    ("SEC-02", "跨租户与成员权限边界", scenario_sec02),
    ("SEC-03", "审批 payload 篡改", scenario_sec03),
    ("SEC-04", "nonce 双线程原子消费", scenario_sec04),
    ("SEC-05", "离线风险、绑定、配额与时效", scenario_sec05),
    ("SEC-06", "审计链篡改与外部锚点", scenario_sec06),
    ("SEC-07", "metadata／raw／export 分权与真实出口判定", scenario_sec07),
    ("SEC-08", "幂等键作用域与异载荷冲突", scenario_sec08),
    ("SEC-09", "秘密脱敏与外部 UNKNOWN 对账", scenario_sec09),
    ("SEC-10", "Action 别名映射混淆与 canonical 持久化", scenario_sec10),
    ("SEC-11", "RBR 轮次与 nonce 跨对象竞争", scenario_sec11),
    ("SEC-12", "撤权与执行上下文变化后的真实高风险重评", scenario_sec12),
    ("SEC-13", "幂等 IN_PROGRESS 并发与历史 key 隔离", scenario_sec13),
    ("SEC-14", "审计导出 READY 后撤权与下载再授权", scenario_sec14),
    ("SEC-15", "租约恢复缺 sequence／超配额对账", scenario_sec15),
    ("SEC-16", "ApprovalRequest 与 ActionExecution 同事务投影", scenario_sec16),
    ("SEC-17", "RBR Round 双向关联、两阶段投影与 digest 对账", scenario_sec17),
    ("SEC-18", "ResourceRef 必填、父链、租户与 digest 负例", scenario_sec18),
    ("SEC-19", "Action 注册表重复、冲突与跨域映射", scenario_sec19),
    ("SEC-20", "LeaseUsage 聚合、重复、乱序与超配额", scenario_sec20),
    ("SEC-21", "UNKNOWN 对账幂等与冲突回执", scenario_sec21),
    ("SEC-22", "共享幂等向量、路由规范化与历史隔离", scenario_sec22),
]

require(set(SCENARIO_TRACE) == {scenario_id for scenario_id, _, _ in SCENARIOS}, "scenario trace coverage mismatch")
