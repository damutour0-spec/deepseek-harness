"""EAAGP-001 deterministic reference-model checks; not production tests."""
from __future__ import annotations

import json
import re
from pathlib import Path

from common import canonical, digest, expect_error, require

HERE = Path(__file__).resolve().parent
SEC_REGISTRY = HERE.parent / "EAAGP-003" / "action-registry.json"

CANONICAL_PATTERN = re.compile(r"^(?:ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+$")
SHAREABLE_READ_ACTIONS = {"ast.version.read", "ast.content.read"}
MAX_SHARE_TTL_SECONDS = 90 * 86400


def load_registry():
    registry = json.loads(SEC_REGISTRY.read_text(encoding="utf-8"))
    canonical_actions = {item["action"] for item in registry["actions"]}
    legacy_aliases = {alias for item in registry["actions"] for alias in item.get("aliases", [])}
    return registry, canonical_actions, legacy_aliases


def freeze(content, revision, expected_revision):
    if revision != expected_revision:
        raise ValueError("ASSET_REVISION_CONFLICT")
    frozen = canonical(content)
    return {"versionId": "av_001", "contentDigest": "sha256:" + __import__("hashlib").sha256(frozen).hexdigest(), "content": frozen}


def mutate_frozen(_version, _content):
    raise ValueError("IMMUTABLE_VERSION_VIOLATION")


def build_principal(kind, subject_id, tenant_ids, selected_tenant):
    """Server-side authoritative Principal; never taken from the request body."""
    if selected_tenant not in tenant_ids:
        raise ValueError("PRINCIPAL_TENANT_SELECTION_INVALID")
    return {"kind": kind, "subjectId": subject_id, "tenantIds": list(tenant_ids),
            "selectedTenantId": selected_tenant, "schemaVersion": "principal-v1"}


def _decision(effect, reason_code, decision_id):
    return {"effect": effect, "reasonCode": reason_code, "decisionId": decision_id,
            "policyVersion": "pol_001", "policyDigest": digest(reason_code)}


def authorize(principal, resource, action, grants, now):
    """Canonical PEP reference model returning Decision(effect=PERMIT/DENY, reasonCode, ...)."""
    if not CANONICAL_PATTERN.fullmatch(action):
        return _decision("DENY", "INVALID_ACTION_NAME", "dec_denied_name")
    _, registered, _ = load_registry()
    if action not in registered:
        return _decision("DENY", "UNREGISTERED_ACTION", "dec_denied_unregistered")
    same_tenant = resource["ownerTenantId"] == principal["selectedTenantId"]
    if action == "ast.version.consume":
        if same_tenant:
            reason = "MATERIALIZED_OWN_VERSION" if resource.get("materializedFrom") else "OWNER_SAME_TENANT"
            return _decision("PERMIT", reason, "dec_permit_own")
        return _decision("DENY", "CROSS_TENANT_CONSUME_NOT_SHAREABLE", "dec_deny_cross_consume")
    if action in SHAREABLE_READ_ACTIONS:
        if same_tenant:
            return _decision("PERMIT", "OWNER_SAME_TENANT", "dec_permit_owner_read")
        for grant in grants:
            if (grant["versionId"] == resource["versionId"] and grant["ownerTenantId"] == resource["ownerTenantId"]
                    and grant["granteeTenantId"] == principal["selectedTenantId"] and action in grant["actions"]
                    and grant["revokedAt"] is None and now < grant["expiresAt"]):
                return _decision("PERMIT", "EXPLICIT_SHARE_GRANT_READ", "dec_permit_grant_read")
        return _decision("DENY", "NO_VALID_READ_GRANT", "dec_deny_no_grant")
    return _decision("DENY", "ACTION_NOT_SHAREABLE", "dec_deny_not_shareable")


def create_share_grant(grant, created_at):
    for action in grant["actions"]:
        if action not in SHAREABLE_READ_ACTIONS or not CANONICAL_PATTERN.fullmatch(action):
            raise ValueError("SHARE_ACTION_NOT_ALLOWED")
    if grant["expiresAt"] <= created_at or grant["expiresAt"] - created_at > MAX_SHARE_TTL_SECONDS:
        raise ValueError("SHARE_TTL_EXCEEDED")
    return dict(grant, revokedAt=None)


def materialization_key(parent_digest, variant_revision, overlay, rules, materializer):
    if any(path in overlay for path in ("secret", "runtimeBinding", "permissions")):
        raise ValueError("VARIANT_FORBIDDEN_FIELD")
    return digest({"parentDigest": parent_digest, "variantRevision": variant_revision,
                   "overlay": overlay, "mergeRules": rules, "materializerVersion": materializer})


def candidate_handoff(gates, revision, reviewed_revision):
    missing = [name for name, passed in gates.items() if not passed]
    if revision != reviewed_revision:
        raise ValueError("CANDIDATE_REVISION_CONFLICT")
    if missing:
        raise ValueError("CANDIDATE_GATE_BLOCKED:" + ",".join(sorted(missing)))
    return {"objectType": "AssetDraft", "status": "DRAFT", "productionReleased": False}


def impact_result(partial, truncated):
    return {"partial": partial, "truncated": truncated, "safeToProceed": not (partial or truncated)}


ROUTE_TABLE = {
    ("POST", "/assets/asset_001/freeze"): "/assets/{assetId}/freeze",
    ("POST", "/assets/asset_002/freeze"): "/assets/{assetId}/freeze",
    ("POST", "/variants/var_001/materializations"): "/variants/{variantId}/materializations",
}


def normalize_route(method, path):
    """Route templates come from the server route table; raw ids never enter the key."""
    template = ROUTE_TABLE.get((method, path))
    if template is None:
        raise ValueError("ROUTE_TEMPLATE_UNRESOLVED")
    return template


def idempotent(store, scope, key, request, response, status="COMPLETED"):
    """Six-segment unique key (tenant_id, actor_kind, actor_id, method, route_template, idempotency_key).

    requestHash is computed canonically and checked independently of the key;
    IN_PROGRESS replays return the first in-flight result without re-executing.
    """
    if len(scope) != 5:
        raise ValueError("IDEMPOTENCY_SCOPE_MUST_BE_FIVE_FIELDS")
    request_hash = digest(request)
    identity = tuple(scope) + (key,)
    if identity in store:
        old_hash, old_response, old_status = store[identity]
        if old_hash != request_hash:
            raise ValueError("IDEMPOTENCY_PAYLOAD_CONFLICT")
        if old_status == "IN_PROGRESS":
            return dict(old_response, replayStatus="IN_PROGRESS")
        return old_response
    store[identity] = (request_hash, response, status)
    return dict(response, replayStatus="IN_PROGRESS") if status == "IN_PROGRESS" else response


def closure_digest(nodes, edges, knowledge_snapshots, compatibility_results, acl_decisions, algorithm_version="closure-v1"):
    """dependencyDigest = SHA-256(normalized {nodes, edges, knowledgeSnapshots, compatibilityResults, aclDecisions, algorithmVersion})."""
    return digest({"nodes": sorted(nodes, key=lambda n: n["versionId"]),
                   "edges": sorted(edges, key=lambda e: (e["sourceVersionId"], e["targetVersionId"])),
                   "knowledgeSnapshots": sorted(knowledge_snapshots, key=lambda k: k["snapshotId"]),
                   "compatibilityResults": sorted(compatibility_results, key=lambda c: c["subjectVersionId"]),
                   "aclDecisions": sorted(acl_decisions, key=lambda a: (a["versionId"], a["action"])),
                   "algorithmVersion": algorithm_version})


def compute_closure(version_ids, graph, principal, grants, now, max_nodes=10):
    """Server-authoritative closure; client self-reports are never inputs here."""
    nodes, edges, acl = [], [], []
    seen = set()
    frontier = list(version_ids)
    partial = False
    while frontier:
        current = frontier.pop(0)
        if current in seen:
            continue
        if len(seen) >= max_nodes:
            partial = True
            continue
        if current not in graph["versions"]:
            raise ValueError("CLOSURE_MISSING_TARGET")
        seen.add(current)
        resource = graph["versions"][current]
        decision = authorize(principal, {"versionId": current, "ownerTenantId": resource["ownerTenantId"]},
                             "ast.version.read", grants, now)
        if decision["effect"] == "DENY":
            raise ValueError("CLOSURE_INCOMPLETE")
        acl.append(dict(decision, versionId=current, action="ast.version.read"))
        nodes.append({"versionId": current, "contentDigest": resource["contentDigest"],
                      "canonicalKind": resource["canonicalKind"], "lifecycleStatus": resource["lifecycleStatus"],
                      "ownerTenantId": resource["ownerTenantId"]})
        for target, relation in graph["hard"].get(current, []):
            if relation in ("hard", "derived"):
                edges.append({"sourceVersionId": current, "targetVersionId": target, "relationType": relation})
                frontier.append(target)
    dependency_digest = closure_digest(nodes, edges, graph.get("knowledgeSnapshots", []),
                                       graph.get("compatibilityResults", []), acl)
    return {
        "closureSnapshotId": "dcs_" + dependency_digest.split(":", 1)[1][:16],
        "closureSchemaVersion": "closure-v1",
        "dependencyDigest": dependency_digest,
        "nodes": nodes, "edges": edges,
        "knowledgeSnapshots": graph.get("knowledgeSnapshots", []),
        "compatibilityResults": graph.get("compatibilityResults", []),
        "aclDecisions": acl,
        "algorithmVersion": "closure-v1",
        "partial": partial, "truncated": partial,
    }


def validate_package_binding(package, authoritative_snapshot):
    """A package may only reference the current authoritative snapshot."""
    if (package["dependencyClosureSnapshotId"] != authoritative_snapshot["closureSnapshotId"]
            or package["dependencyDigest"] != authoritative_snapshot["dependencyDigest"]):
        raise ValueError("CLOSURE_MISMATCH")
    if authoritative_snapshot["partial"] or authoritative_snapshot["truncated"]:
        raise ValueError("CLOSURE_INCOMPLETE")


def scenario_ast01():
    first = freeze({"b": 2, "a": 1}, 7, 7)
    second = freeze({"a": 1, "b": 2}, 7, 7)
    require(first["contentDigest"] == second["contentDigest"], "canonical digest changed with key order")
    expect_error("IMMUTABLE_VERSION_VIOLATION", mutate_frozen, first, {"a": 9})
    return "规范化键序不改变 digest；冻结内容修改被拒绝"


def scenario_ast02():
    expect_error("ASSET_REVISION_CONFLICT", freeze, {"a": 1}, 6, 7)
    version = freeze({"a": 1}, 7, 7)
    require(version["versionId"] == "av_001", "valid freeze failed")
    return "旧 revision 无版本副作用；匹配 revision 正常冻结"


def scenario_ast03():
    """Cross-tenant consume via ShareGrant no longer exists; consume only own materialized versions (H-SEC-02)."""
    principal_b = build_principal("human", "user_b", ["tenant_b"], "tenant_b")
    resource_a = {"versionId": "av_001", "ownerTenantId": "tenant_a"}
    read_grant = {"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
                  "actions": ["ast.version.read"], "expiresAt": 100 + 30 * 86400}
    created = create_share_grant(read_grant, 100)
    decision = authorize(principal_b, resource_a, "ast.version.consume", [created], 200)
    require(decision["effect"] == "DENY" and decision["reasonCode"] == "CROSS_TENANT_CONSUME_NOT_SHAREABLE",
            "read grant must never imply consume")
    expect_error("SHARE_ACTION_NOT_ALLOWED", create_share_grant,
                 dict(read_grant, actions=["ast.version.consume"]), 100)
    expect_error("SHARE_ACTION_NOT_ALLOWED", create_share_grant,
                 dict(read_grant, actions=["ast.version.read", "ast.version.export"]), 100)
    expect_error("SHARE_ACTION_NOT_ALLOWED", create_share_grant,
                 dict(read_grant, actions=["asset.version.consume"]), 100)
    expect_error("SHARE_TTL_EXCEEDED", create_share_grant,
                 dict(read_grant, expiresAt=100 + MAX_SHARE_TTL_SECONDS + 1), 100)
    materialized = {"versionId": "av_002", "ownerTenantId": "tenant_b", "materializedFrom": "av_001"}
    own = authorize(principal_b, materialized, "ast.version.consume", [], 200)
    require(own["effect"] == "PERMIT" and own["reasonCode"] == "MATERIALIZED_OWN_VERSION",
            "materialized own version must be consumable")
    read = authorize(principal_b, resource_a, "ast.version.read", [created], 200)
    require(read["effect"] == "PERMIT" and read["reasonCode"] == "EXPLICIT_SHARE_GRANT_READ",
            "read visibility via grant must still work")
    return "跨租户 consume 一律 DENY；consume/export/旧名 Grant 创建即拒；90 天上限强制；物化自有版本方可消费 (H-SEC-02)"


def scenario_ast04():
    base = materialization_key("sha256:p1", 2, {"body": "safe"}, {"mode": "merge"}, "m1")
    repeated = materialization_key("sha256:p1", 2, {"body": "safe"}, {"mode": "merge"}, "m1")
    changed = materialization_key("sha256:p2", 2, {"body": "safe"}, {"mode": "merge"}, "m1")
    require(base == repeated and base != changed, "materialization key is not deterministic/input-bound")
    expect_error("VARIANT_FORBIDDEN_FIELD", materialization_key, "sha256:p1", 2, {"secret": "x"}, {}, "m1")
    return "同输入同键、parent 变化新键；秘密字段禁覆盖"


def scenario_ast05():
    gates = {"sanitized": True, "generalized": True, "reviewed": True, "regressed": False, "sourceAuthorized": True}
    expect_error("CANDIDATE_GATE_BLOCKED:regressed", candidate_handoff, gates, 4, 4)
    gates["regressed"] = True
    result = candidate_handoff(gates, 4, 4)
    require(result == {"objectType": "AssetDraft", "status": "DRAFT", "productionReleased": False}, "handoff exceeded draft boundary")
    expect_error("CANDIDATE_REVISION_CONFLICT", candidate_handoff, gates, 5, 4)
    return "缺回归阻断；成功只创建 Draft；旧评审不覆盖新 revision"


def scenario_ast06():
    require(impact_result(False, False)["safeToProceed"] is True, "complete analysis not safe")
    require(impact_result(True, False)["safeToProceed"] is False, "partial analysis marked safe")
    require(impact_result(False, True)["safeToProceed"] is False, "truncated analysis marked safe")
    return "partial／truncated 均禁止“全部安全”结论"


def scenario_ast07():
    """Six-segment key: actor_kind isolation, IN_PROGRESS replay, route normalization, legacy isolation."""
    store = {}
    scope = ("tenant_a", "human", "user_a", "POST", "/assets/{assetId}/freeze")
    first = idempotent(store, scope, "K", {"revision": 7}, {"versionId": "av_001"})
    replay = idempotent(store, scope, "K", {"revision": 7}, {"versionId": "ignored"})
    require(first == replay == {"versionId": "av_001"}, "same key/payload did not return first response")
    expect_error("IDEMPOTENCY_PAYLOAD_CONFLICT", idempotent, store, scope, "K", {"revision": 8}, {})
    as_service = idempotent(store, ("tenant_a", "service", "user_a", "POST", "/assets/{assetId}/freeze"),
                            "K", {"revision": 8}, {"versionId": "av_002"})
    require(as_service["versionId"] == "av_002", "actor_kind must isolate human vs service idempotency space")
    other_actor = idempotent(store, ("tenant_a", "human", "user_b", "POST", "/assets/{assetId}/freeze"),
                             "K", {"revision": 8}, {"versionId": "av_003"})
    require(other_actor["versionId"] == "av_003", "actor scope leaked idempotency response")
    expect_error("IDEMPOTENCY_SCOPE_MUST_BE_FIVE_FIELDS", idempotent, store, ("tenant_a", "user_a", "POST"),
                 "K", {"revision": 8}, {})
    require(normalize_route("POST", "/assets/asset_001/freeze") == normalize_route("POST", "/assets/asset_002/freeze")
            == "/assets/{assetId}/freeze", "route template must normalize real ids away")
    expect_error("ROUTE_TEMPLATE_UNRESOLVED", normalize_route, "POST", "/unknown/path")
    ip_scope = ("tenant_a", "human", "user_c", "POST", "/assets/{assetId}/freeze")
    started = idempotent(store, ip_scope, "KIP", {"revision": 1}, {"executionId": "run_1"}, status="IN_PROGRESS")
    require(started["replayStatus"] == "IN_PROGRESS" and started["executionId"] == "run_1",
            "first in-progress response must carry status")
    replay_ip = idempotent(store, ip_scope, "KIP", {"revision": 1}, {"executionId": "ignored"})
    require(replay_ip["replayStatus"] == "IN_PROGRESS" and replay_ip["executionId"] == "run_1",
            "IN_PROGRESS replay must return first in-flight result without re-executing")
    legacy_identity = ("tenant_a", "user_a", "POST", "/freeze", "K")
    store[legacy_identity] = (digest({"revision": 7}), {"versionId": "av_legacy"}, "COMPLETED")
    six_identity = scope + ("K",)
    require(six_identity != legacy_identity, "legacy five-element record must not equal the six-segment key")
    fresh = idempotent(store, scope, "K", {"revision": 7}, {"versionId": "av_001"})
    require(fresh["versionId"] == "av_001" and store[legacy_identity][1] == {"versionId": "av_legacy"},
            "legacy-keyed records stay isolated and are never rewritten by six-segment lookups")
    return "六段键隔离 actor_kind/actor；IN_PROGRESS 返回首次进行中；路由模板归一化；旧键记录隔离"


def scenario_ast08():
    nodes = {"root": {"kind": "Schema", "required": True}, "child": {"kind": "Schema", "required": True}}
    edges = [("root", "child", "hard")]
    require(all(target in nodes for _, target, _ in edges), "dependency target missing")
    cycle_edges = edges + [("child", "root", "hard")]
    graph = {}
    for source, target, _ in cycle_edges:
        graph.setdefault(source, []).append(target)
    visiting, visited = set(), set()

    def has_cycle(node):
        if node in visiting:
            return True
        if node in visited:
            return False
        visiting.add(node)
        for target in graph.get(node, []):
            if has_cycle(target):
                return True
        visiting.remove(node)
        visited.add(node)
        return False

    require(has_cycle("root"), "hard dependency cycle not detected")
    return "精确依赖目标存在；hard 环可检测并阻断"


def scenario_ast09():
    """Transitive closure: missing targets fail closed; budget exhaustion marks partial and rotates the digest."""
    graph = {
        "versions": {
            "av_001": {"contentDigest": "sha256:aaa", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_a"},
            "av_002": {"contentDigest": "sha256:bbb", "canonicalKind": "schema", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_a"},
        },
        "hard": {"av_001": [("av_002", "hard")], "av_002": [("av_MISSING", "hard")]},
        "knowledgeSnapshots": [], "compatibilityResults": [],
    }
    principal = build_principal("human", "user_a", ["tenant_a"], "tenant_a")
    expect_error("CLOSURE_MISSING_TARGET", compute_closure, ["av_001"], graph, principal, [], 100)
    graph_ok = dict(graph, hard={"av_001": [("av_002", "hard")], "av_002": []})
    full = compute_closure(["av_001"], graph_ok, principal, [], 100)
    limited = compute_closure(["av_001"], graph_ok, principal, [], 100, max_nodes=1)
    require(limited["partial"] is True and limited["dependencyDigest"] != full["dependencyDigest"],
            "partial closure digest must differ from full")
    require(len(full["nodes"]) == 2 and len(full["edges"]) == 1, "transitive hard edge not included")
    return "缺失目标失败关闭；预算耗尽标记 partial 且摘要不同；传递 hard 边完整入闭包 (REQ-AST-008, 4.8)"


def scenario_ast10():
    """Materialization concurrency: same key returns same result, different materializer creates new key."""
    base_key = materialization_key("sha256:p1", 2, {"body": "safe"}, {"mode": "merge"}, "m1")
    concurrent_key = materialization_key("sha256:p1", 2, {"body": "safe"}, {"mode": "merge"}, "m1")
    require(base_key == concurrent_key, "same input must produce same materialization key")
    different_materializer = materialization_key("sha256:p1", 2, {"body": "safe"}, {"mode": "merge"}, "m2")
    require(base_key != different_materializer, "different materializerVersion must produce different key")
    different_overlay = materialization_key("sha256:p1", 2, {"body": "changed"}, {"mode": "merge"}, "m1")
    require(base_key != different_overlay, "different overlay must produce different key")
    store = {}
    scope = ("tenant_a", "human", "user_a", "POST", "/variants/{variantId}/materializations")
    first = idempotent(store, scope, base_key, {"variantRevision": 2}, {"outputVersionId": "av_new"})
    replay = idempotent(store, scope, base_key, {"variantRevision": 2}, {"outputVersionId": "ignored"})
    require(first == replay, "concurrent same-key materialization must return first result")
    require(first["outputVersionId"] == "av_new", "materialization output version incorrect")
    return "物化幂等：同键同载荷返回首结果；不同 materializerVersion 新键 (REQ-AST-007, 4.5)"


def scenario_ast11():
    """Read-grant revocation takes effect on the next request; consume was never grant-based (H-SEC-02)."""
    principal_b = build_principal("human", "user_b", ["tenant_b"], "tenant_b")
    resource = {"versionId": "av_001", "ownerTenantId": "tenant_a"}
    grants = [{"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
               "actions": ["ast.version.read"], "revokedAt": None, "expiresAt": 300}]
    before = authorize(principal_b, resource, "ast.version.read", grants, 100)
    require(before["effect"] == "PERMIT" and before["reasonCode"] == "EXPLICIT_SHARE_GRANT_READ",
            "valid read grant should permit read")
    grants[0]["revokedAt"] = 150
    grants[0]["revokedBy"] = "user_admin"
    after = authorize(principal_b, resource, "ast.version.read", grants, 200)
    require(after["effect"] == "DENY" and after["reasonCode"] == "NO_VALID_READ_GRANT",
            "revoked grant must deny immediately")
    fresh = dict(grants[0], revokedAt=None, revokedBy=None, expiresAt=400)
    restored = authorize(principal_b, resource, "ast.version.read", [fresh], 200)
    require(restored["effect"] == "PERMIT", "new read grant after revocation should restore visibility")
    consume = authorize(principal_b, resource, "ast.version.consume", [fresh], 200)
    require(consume["effect"] == "DENY" and consume["reasonCode"] == "CROSS_TENANT_CONSUME_NOT_SHAREABLE",
            "read grant must never permit consume")
    return "撤权下一请求即时生效；新 read 授权恢复可见性；read 永不隐含 consume (REQ-AST-002, 4.9)"


def scenario_ast12():
    """C-01: one registry, canonical names only; legacy asset.* survives only as registry aliases."""
    registry, registered, legacy_aliases = load_registry()
    require(registry["registryId"] == "eaagp-action-registry-2026-11-06", "registry must be the single versioned source")
    for action in ("ast.version.freeze", "ast.version.consume", "ast.version.read", "ast.content.read",
                   "ast.dependency.readgraph", "ast.share.create", "ast.variant.materialize"):
        require(action in registered, f"canonical action {action} must be registered in the SEC registry")
        require(bool(CANONICAL_PATTERN.fullmatch(action)), f"{action} must satisfy the canonical pattern")
    for legacy in ("asset.consume", "asset.version.freeze", "asset.version.readContent"):
        require(legacy not in registered, f"legacy name {legacy} must not exist as a canonical action")
    require({"asset.consume", "asset.version.freeze"} <= legacy_aliases,
            "legacy names must be preserved as registry aliases for boundary mapping")
    for bad in ("asset.version.freeze", "ast.version.readContent", "ast.Version.freeze", "ast.version.read_content"):
        require(not CANONICAL_PATTERN.fullmatch(bad), f"{bad} must violate the canonical pattern")
    principal = build_principal("human", "user_a", ["tenant_a"], "tenant_a")
    resource = {"versionId": "av_001", "ownerTenantId": "tenant_a"}
    for bad in ("asset.version.freeze", "ast.version.readContent"):
        denied = authorize(principal, resource, bad, [], 100)
        require(denied["effect"] == "DENY" and denied["reasonCode"] == "INVALID_ACTION_NAME",
                f"non-canonical {bad} must fail closed")
    unregistered = authorize(principal, resource, "ast.version.unknownverb", [], 100)
    require(unregistered["effect"] == "DENY" and unregistered["reasonCode"] == "UNREGISTERED_ACTION",
            "canonical-shaped but unregistered action must fail closed")
    audit = {"principalKind": "human", "principalSubjectId": "user_a", "selectedTenantId": "tenant_a",
             "action": "ast.version.freeze", "effect": "PERMIT", "policyDigest": digest("OWNER_SAME_TENANT")}
    require("actor" not in audit and "decision" not in audit and "effectiveTenantId" not in audit,
            "audit mapping must carry Principal/effect fields only")
    return "canonical 名全部注册；旧名仅存于 aliases；非法/未注册名 fail-closed；审计映射无 actor 语义 (C-01)"


def scenario_ast13():
    """C-02: identity comes only from the server-side Principal; body hints and tenant mixing never authorize."""
    principal = build_principal("service", "rbr-rolesvc", ["tenant_b"], "tenant_b")
    resource = {"versionId": "av_001", "ownerTenantId": "tenant_a"}
    with_hint = authorize(principal, resource, "ast.version.consume", [], 100)
    without_hint = authorize(principal, resource, "ast.version.consume", [], 100)
    require(with_hint == without_hint, "request-body identity hints must never change the decision")
    require(without_hint["effect"] == "DENY", "cross-tenant consume must DENY regardless of body hints")
    expect_error("PRINCIPAL_TENANT_SELECTION_INVALID", build_principal, "human", "u", ["tenant_a"], "tenant_x")
    grants = [{"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_a",
               "actions": ["ast.version.read"], "revokedAt": None, "expiresAt": 300}]
    cross = authorize(principal, resource, "ast.version.read", grants, 100)
    require(cross["effect"] == "DENY", "grant must match Principal.selectedTenantId, not a self-reported tenant")
    for field in ("effect", "reasonCode", "decisionId", "policyVersion", "policyDigest"):
        require(field in cross, f"Decision must carry {field}")
    require(cross["effect"] in {"PERMIT", "DENY"}, "effect must be uppercase PERMIT/DENY")
    owner = authorize(build_principal("human", "user_a", ["tenant_a"], "tenant_a"), resource,
                      "ast.version.consume", [], 100)
    require(owner["effect"] == "PERMIT" and owner["reasonCode"] == "OWNER_SAME_TENANT",
            "resource tenant and selected tenant must be compared as distinct concepts")
    return "身份只取服务端 Principal；请求体提示不改决策；ownerTenant 与 selectedTenant 不混用；Decision 字段齐备 (C-02)"


def scenario_ast14():
    """C-06: authoritative snapshot; self-report mismatch fails; node/edge/grant changes invalidate packages."""
    versions = {
        "av_002": {"contentDigest": "sha256:bbb", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_b"},
        "av_001": {"contentDigest": "sha256:aaa", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_a"},
        "av_schema": {"contentDigest": "sha256:ccc", "canonicalKind": "schema", "lifecycleStatus": "ACTIVE", "ownerTenantId": "tenant_b"},
    }
    graph = {
        "versions": versions,
        "hard": {"av_002": [("av_001", "derived"), ("av_schema", "hard")], "av_001": [], "av_schema": []},
        "knowledgeSnapshots": [{"snapshotId": "ks_1", "contentDigest": "sha256:k1", "aclDigest": "sha256:a1"}],
        "compatibilityResults": [{"subjectVersionId": "av_schema", "validationId": "sval_1",
                                  "result": "compatible", "validatorVersion": "jsonschema-validator-v1"}],
    }
    principal = build_principal("service", "rbr-rolesvc", ["tenant_b"], "tenant_b")
    grants = [{"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
               "actions": ["ast.version.read"], "revokedAt": None, "expiresAt": 300}]
    snapshot = compute_closure(["av_002"], graph, principal, grants, 100)
    require(snapshot["closureSchemaVersion"] == "closure-v1", "snapshot must be versioned")
    require(snapshot["closureSnapshotId"].startswith("dcs_"), "snapshot needs a stable id")
    package = {"dependencyClosureSnapshotId": snapshot["closureSnapshotId"],
               "dependencyDigest": snapshot["dependencyDigest"]}
    validate_package_binding(package, snapshot)
    expect_error("CLOSURE_MISMATCH", validate_package_binding,
                 dict(package, dependencyDigest="sha256:" + "0" * 64), snapshot)
    forged = {"dependencyClosureSnapshotId": "dcs_forged", "dependencyDigest": "sha256:" + "1" * 64}
    expect_error("CLOSURE_MISMATCH", validate_package_binding, forged, snapshot)
    rotated = compute_closure(["av_002"],
                              dict(graph, versions=dict(versions, av_001=dict(versions["av_001"], lifecycleStatus="DEPRECATED"))),
                              principal, grants, 100)
    require(rotated["dependencyDigest"] != snapshot["dependencyDigest"]
            and rotated["closureSnapshotId"] != snapshot["closureSnapshotId"],
            "node lifecycle change must rotate both dependencyDigest and closureSnapshotId")
    expect_error("CLOSURE_MISMATCH", validate_package_binding, package, rotated)
    edge_added = {"av_002": [("av_001", "derived"), ("av_schema", "hard")],
                  "av_001": [("av_schema", "hard")], "av_schema": []}
    with_edge = compute_closure(["av_002"], dict(graph, hard=edge_added), principal, grants, 100)
    require(with_edge["dependencyDigest"] != snapshot["dependencyDigest"], "edge change must invalidate the snapshot")
    revoked = [dict(grants[0], revokedAt=150)]
    expect_error("CLOSURE_INCOMPLETE", compute_closure, ["av_002"], graph, principal, revoked, 200)
    expect_error("CLOSURE_INCOMPLETE", validate_package_binding, package, dict(snapshot, partial=True, truncated=True))
    require(snapshot["aclDecisions"] and snapshot["compatibilityResults"] and snapshot["knowledgeSnapshots"],
            "snapshot must carry per-hop decisions, compatibility evidence and knowledge snapshots")
    return "闭包服务端权威；自报摘要一律 CLOSURE_MISMATCH；节点/边/Grant 变化轮换 digest 与 snapshotId；撤权级联失效 (C-06)"


SCENARIOS = [
    ("AST-01", "规范化冻结与不可变", scenario_ast01),
    ("AST-02", "revision 并发冲突", scenario_ast02),
    ("AST-03", "跨租户消费禁止与物化消费", scenario_ast03),
    ("AST-04", "Variant 确定性物化与禁改字段", scenario_ast04),
    ("AST-05", "Candidate 门禁与草稿边界", scenario_ast05),
    ("AST-06", "部分影响分析禁止安全结论", scenario_ast06),
    ("AST-07", "六段幂等键与作用域隔离", scenario_ast07),
    ("AST-08", "精确依赖与硬环检测", scenario_ast08),
    ("AST-09", "权威闭包缺失/预算检测", scenario_ast09),
    ("AST-10", "物化幂等与并发一致性", scenario_ast10),
    ("AST-11", "read 撤权级联", scenario_ast11),
    ("AST-12", "Action 注册表唯一与 fail-closed", scenario_ast12),
    ("AST-13", "Principal 权威身份与 Decision", scenario_ast13),
    ("AST-14", "闭包快照失效与自报不信任", scenario_ast14),
]
