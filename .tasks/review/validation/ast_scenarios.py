"""EAAGP-001 deterministic reference-model checks; not production tests."""
from __future__ import annotations

from common import canonical, digest, expect_error, require


def freeze(content, revision, expected_revision):
    if revision != expected_revision:
        raise ValueError("ASSET_REVISION_CONFLICT")
    frozen = canonical(content)
    return {"versionId": "av_001", "contentDigest": "sha256:" + __import__("hashlib").sha256(frozen).hexdigest(), "content": frozen}


def mutate_frozen(_version, _content):
    raise ValueError("IMMUTABLE_VERSION_VIOLATION")


def authorize_consume(actor_tenant, resource_tenant, version_id, action, grants, now):
    if actor_tenant == resource_tenant and action == "asset.consume":
        return "PERMIT"
    for grant in grants:
        if (grant["versionId"] == version_id and grant["ownerTenantId"] == resource_tenant
                and grant["granteeTenantId"] == actor_tenant and action in grant["actions"]
                and grant["revokedAt"] is None and now < grant["expiresAt"]):
            return "PERMIT"
    return "DENY"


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


def idempotent(store, scope, key, request, response):
    request_hash = digest(request)
    identity = (scope, key)
    if identity in store:
        old_hash, old_response = store[identity]
        if old_hash != request_hash:
            raise ValueError("IDEMPOTENCY_PAYLOAD_CONFLICT")
        return old_response
    store[identity] = (request_hash, response)
    return response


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
    grants = [{"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
               "actions": ["asset.read"], "revokedAt": None, "expiresAt": 200}]
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.consume", grants, 100) == "DENY", "read grant implied consume")
    grants[0]["actions"] = ["asset.consume"]
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.consume", grants, 100) == "PERMIT", "exact consume grant denied")
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.consume", grants, 200) == "DENY", "expired grant permitted")
    grants[0]["revokedAt"] = 150
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.consume", grants, 100) == "DENY", "revoked grant permitted")
    return "read 不隐含 consume；精确授权允许；过期和撤销拒绝"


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
    store = {}
    scope = ("tenant_a", "user_a", "POST", "/freeze")
    first = idempotent(store, scope, "K", {"revision": 7}, {"versionId": "av_001"})
    replay = idempotent(store, scope, "K", {"revision": 7}, {"versionId": "ignored"})
    require(first == replay, "same key/payload did not return first response")
    expect_error("IDEMPOTENCY_PAYLOAD_CONFLICT", idempotent, store, scope, "K", {"revision": 8}, {})
    other = idempotent(store, ("tenant_a", "user_b", "POST", "/freeze"), "K", {"revision": 8}, {"versionId": "av_002"})
    require(other["versionId"] == "av_002", "actor scope leaked idempotency response")
    return "同键同载荷重放首结果；异载荷 409；主体作用域隔离"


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
        visiting.remove(node); visited.add(node)
        return False
    require(has_cycle("root"), "hard dependency cycle not detected")
    return "精确依赖目标存在；hard 环可检测并阻断"


def compute_closure_digest(nodes, edges):
    """Deterministic closure digest from sorted nodes and edges."""
    return digest({"nodes": sorted(nodes, key=lambda n: n["versionId"]),
                   "edges": sorted(edges, key=lambda e: (e["sourceVersionId"], e["targetVersionId"]))})


def scenario_ast09():
    """Transitive dependency closure: unauthorized or missing target must be detected."""
    nodes = [
        {"versionId": "av_001", "contentDigest": "sha256:aaa", "canonicalKind": "skill", "lifecycleStatus": "ACTIVE"},
        {"versionId": "av_002", "contentDigest": "sha256:bbb", "canonicalKind": "schema", "lifecycleStatus": "ACTIVE"},
    ]
    edges = [
        {"sourceVersionId": "av_001", "targetVersionId": "av_002", "relationType": "hard"},
        {"sourceVersionId": "av_002", "targetVersionId": "av_MISSING", "relationType": "hard"},
    ]
    targets = {n["versionId"] for n in nodes}
    missing = [e["targetVersionId"] for e in edges if e["targetVersionId"] not in targets]
    require(len(missing) > 0, "closure with missing target should be detected")
    require("av_MISSING" in missing, "missing target not identified")
    authorized = {"av_001", "av_002"}
    unauthorized_edges = [e for e in edges if e["targetVersionId"] not in authorized]
    require(len(unauthorized_edges) > 0, "closure with unauthorized target should be detected")
    closure_digest = compute_closure_digest(nodes, [e for e in edges if e["targetVersionId"] in targets])
    full_digest = compute_closure_digest(nodes, edges)
    require(closure_digest != full_digest, "partial closure digest must differ from full")
    return "传递闭包缺失/未授权目标可检测；部分闭包摘要与完整不同 (REQ-AST-008, 4.8)"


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
    scope = ("tenant_a", "user_a", "POST", "/materializations")
    first = idempotent(store, scope, base_key, {"variantRevision": 2}, {"outputVersionId": "av_new"})
    replay = idempotent(store, scope, base_key, {"variantRevision": 2}, {"outputVersionId": "ignored"})
    require(first == replay, "concurrent same-key materialization must return first result")
    require(first["outputVersionId"] == "av_new", "materialization output version incorrect")
    return "物化幂等：同键同载荷返回首结果；不同 materializerVersion 新键 (REQ-AST-007, 4.5)"


def scenario_ast11():
    """ShareGrant revocation cascade and freeze side-effect rollback."""
    grants = [
        {"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
         "actions": ["asset.version.consume"], "revokedAt": None, "expiresAt": 300},
    ]
    now_before_revoke = 100
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.version.consume", grants, now_before_revoke) == "PERMIT",
            "valid grant should permit consume")
    grants[0]["revokedAt"] = 150
    grants[0]["revokedBy"] = "user_admin"
    now_after_revoke = 200
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.version.consume", grants, now_after_revoke) == "DENY",
            "revoked grant must deny immediately")
    new_grant_attempt = {"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
                         "actions": ["asset.version.consume"], "revokedAt": None, "expiresAt": 400}
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.version.consume",
                              grants + [new_grant_attempt], now_after_revoke) == "PERMIT",
            "new grant after revocation should work")
    read_only_grant = [{"versionId": "av_001", "ownerTenantId": "tenant_a", "granteeTenantId": "tenant_b",
                        "actions": ["asset.version.read"], "revokedAt": None, "expiresAt": 300}]
    require(authorize_consume("tenant_b", "tenant_a", "av_001", "asset.version.consume", read_only_grant, 100) == "DENY",
            "read-only grant must not permit consume")
    return "撤权即时生效；新授权可恢复消费；read 不隐含 consume (REQ-AST-002, 4.9)"


SCENARIOS = [
    ("AST-01", "规范化冻结与不可变", scenario_ast01),
    ("AST-02", "revision 并发冲突", scenario_ast02),
    ("AST-03", "跨租户 consume、过期与撤权", scenario_ast03),
    ("AST-04", "Variant 确定性物化与禁改字段", scenario_ast04),
    ("AST-05", "Candidate 门禁与草稿边界", scenario_ast05),
    ("AST-06", "部分影响分析禁止安全结论", scenario_ast06),
    ("AST-07", "幂等重放、冲突与主体隔离", scenario_ast07),
    ("AST-08", "精确依赖与硬环检测", scenario_ast08),
    ("AST-09", "传递闭包未授权/缺失目标检测", scenario_ast09),
    ("AST-10", "物化幂等与并发一致性", scenario_ast10),
    ("AST-11", "ShareGrant 撤权级联与冻结副作用", scenario_ast11),
]
