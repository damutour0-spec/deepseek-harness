"""Manager cross-domain C-01～C-07 design consistency checks.

These checks inspect proposed design artifacts only. They are not production
integration tests, independent QA, or Human acceptance.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
AST = HERE / "EAAGP-001"
RBR = HERE / "EAAGP-002"
SEC = HERE / "EAAGP-003"
VALIDATION = HERE / "validation"


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def text(path: Path):
    return path.read_text(encoding="utf-8")


ast_schema = load(AST / "data-contracts.schema.json")
rbr_schema = load(RBR / "data-contracts.schema.json")
sec_schema = load(SEC / "data-contracts.schema.json")
rbr_example = load(RBR / "data-examples.json")
sec_manager = load(SEC / "manager-design-acceptance-results.json")
sequence = load(HERE / "cross-domain-implementation-sequence.json")
ast_arch = text(AST / "architecture-design-package.md")
ast_adr = text(AST / "adr-contract-drafts.md")
rbr_arch = text(RBR / "architecture-design-package.md")
rbr_data_doc = text(RBR / "data-structures.md")
sec_matrix = text(SEC / "permission-matrix.md")
sec_data_doc = text(SEC / "data-structures.md")
human = text(SEC / "human-decision-checklist.md")
checks = []


def add(cid, title, passed, actual, evidence, exit_gate=True):
    checks.append({
        "id": cid,
        "title": title,
        "status": "PASS" if passed else "FAIL",
        "actual": actual,
        "evidence": evidence,
        "exitGate": exit_gate,
    })


canonical_pattern = re.compile(r"^(?:ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+$")
registry_path = SEC / "action-registry.json"
registry_schema_path = SEC / "action-registry.schema.json"
registry = load(registry_path) if registry_path.is_file() else {"actions": []}
registry_action_list = [item["action"] for item in registry["actions"]]
sec_registered = set(registry_action_list)
ast_action_match = re.search(r"(?ms)^### 4\.7 .*?\n(.*?)(?=^### 4\.8 )", ast_arch)
rbr_action_match = re.search(r"(?ms)^### 9\.1 .*?\n(.*?)(?=^## 10\.)", rbr_arch)
if not ast_action_match or not rbr_action_match:
    raise ValueError("AST 4.7 or RBR 9.1 Action section is missing")
ast_action_section = ast_action_match.group(1)
rbr_action_section = rbr_action_match.group(1)
ast_actions = sorted(set(re.findall(r"\b(?:asset|ast)\.[A-Za-z][A-Za-z0-9-]*\.[A-Za-z][A-Za-z0-9-]*", ast_action_section)))
rbr_actions = set()
for token in re.findall(r"\brbr\.[A-Za-z0-9*-]+(?:\.[A-Za-z0-9*-]+)+(?:/[A-Za-z0-9*-]+)*", rbr_action_section):
    parts = token.split(".")
    if len(parts) == 3 and "/" in parts[2]:
        rbr_actions.update(f"rbr.{parts[1]}.{verb}" for verb in parts[2].split("/"))
    else:
        rbr_actions.add(token)
rbr_actions = sorted(rbr_actions)
ast_invalid = [action for action in ast_actions if not canonical_pattern.fullmatch(action)]
rbr_invalid = [action for action in rbr_actions if not canonical_pattern.fullmatch(action)]
ast_unregistered = [action for action in ast_actions if canonical_pattern.fullmatch(action) and action not in sec_registered]
rbr_unregistered = [action for action in rbr_actions if canonical_pattern.fullmatch(action) and action not in sec_registered]
registry_machine = (
    registry_path.is_file()
    and registry_schema_path.is_file()
    and len(registry_action_list) == len(sec_registered)
    and "action-registry.json" in text(VALIDATION / "sec_scenarios.py")
)
add("C-01", "Action 命名与唯一注册表", not (ast_invalid or rbr_invalid or ast_unregistered or rbr_unregistered) and registry_machine, {
    "registryActionCount": len(sec_registered),
    "registrySchemaPresent": registry_schema_path.is_file(),
    "astActionCount": len(ast_actions),
    "astInvalid": ast_invalid,
    "astUnregistered": ast_unregistered,
    "rbrActionCount": len(rbr_actions),
    "rbrInvalid": rbr_invalid,
    "rbrUnregistered": rbr_unregistered,
    "singleMachineRegistryConsumedByReferenceModel": registry_machine,
}, "AST architecture §4.7；RBR architecture §9.1；SEC action-registry／permission-matrix；SEC manager MGR-SEC-05")

sec_kinds = set(sec_schema["$defs"]["principal"]["properties"]["kind"]["enum"])
rbr_kinds = set(rbr_schema["$defs"]["principalRef"]["properties"]["kind"]["enum"])
ast_legacy_principal = all(token in ast_adr for token in ['"actor"', '"effectiveTenantId"', '"decision": "allow"'])
ast_lowercase_effect = '"effect": "allow"' in ast_arch
authz_mapping_documented = "authzDecisionId" in sec_data_doc and "decisionId" in sec_data_doc
add("C-02", "Principal／Decision 统一 Schema", not (rbr_kinds - sec_kinds) and not ast_legacy_principal and not ast_lowercase_effect and authz_mapping_documented, {
    "secPrincipalKinds": sorted(sec_kinds),
    "rbrPrincipalKinds": sorted(rbr_kinds),
    "unsupportedRbrKinds": sorted(rbr_kinds - sec_kinds),
    "astLegacyActorEffectiveTenantAllow": ast_legacy_principal,
    "astLowercaseEffect": ast_lowercase_effect,
    "authzDecisionIdMappingInSecContract": authz_mapping_documented,
}, "AST ADR §3；AST architecture §4.8；RBR schema principalRef；SEC schema principal/decision")

round_example = rbr_example["approvalRound"]
rbr_request = rbr_example["secApprovalRequest"]
rbr_execution = rbr_example["actionExecution"]
rbr_common_links = (
    round_example["secApprovalRequestId"] == rbr_request["id"]
    and rbr_request["rbrRoundId"] == round_example["id"]
    and rbr_request["round"] == round_example["roundNo"]
    and rbr_request["kind"] == "release"
    and rbr_request["resourceRef"]["id"] == round_example["packageReleaseId"]
    and round_example["canonicalPayload"] == rbr_request["canonicalPayload"]
    and round_example["canonicalPayload"]["releaseId"] == round_example["packageReleaseId"]
    and round_example["payloadHash"] == rbr_request["payloadHash"] == rbr_execution["payloadHash"]
    and round_example["nonceHash"] == rbr_request["nonceHash"] == rbr_execution["nonceHash"]
    and rbr_request["status"] == "CONSUMED"
    and rbr_request["actionExecutionId"] == rbr_execution["id"]
    and rbr_execution["approvalId"] == rbr_request["id"]
    and rbr_execution["action"] == rbr_request["action"]
)
pending_projection = (
    round_example["status"] == "CONSUME_PENDING"
    and round_example["secActionExecutionId"] is None
    and rbr_execution["state"] in {"ACCEPTED", "RUNNING", "UNKNOWN"}
    and rbr_execution["businessReceiptDigest"] is None
)
verified_projection = (
    round_example["status"] == "CONSUMED"
    and round_example["secActionExecutionId"] == rbr_execution["id"]
    and rbr_execution["state"] == "SUCCEEDED"
    and bool(rbr_execution["businessReceiptDigest"])
)
rbr_internal = rbr_common_links and (pending_projection or verified_projection)
sec_required = set(sec_schema["$defs"]["approvalRequest"]["required"])
rbr_request_fields = set(rbr_request)
missing_request_fields = sorted(sec_required - rbr_request_fields)
manager_by_id = {item["id"]: item["status"] for item in sec_manager["checks"]}
sec_approval_examples_ok = manager_by_id.get("MGR-SEC-01") == "PASS" and manager_by_id.get("MGR-SEC-02") == "PASS"
uppercase_states = rbr_request["status"] == rbr_request["status"].upper() and rbr_execution["state"] == rbr_execution["state"].upper()
add("C-03", "审批聚合、状态与一次性消费", rbr_internal and sec_approval_examples_ok and not missing_request_fields and uppercase_states, {
    "rbrInternalRoundRequestExecutionConsistent": rbr_internal,
    "rbrCommonLinksConsistent": rbr_common_links,
    "rbrProjectionMode": "CONSUME_PENDING" if pending_projection else "VERIFIED_CONSUMED" if verified_projection else "INVALID",
    "rbrRoundStatus": round_example["status"],
    "rbrProjectedExecutionId": round_example["secActionExecutionId"],
    "secManagerApprovalExamplesPass": sec_approval_examples_ok,
    "rbrSecRequestMissingCanonicalFields": missing_request_fields,
    "rbrSecRequestStatus": rbr_request["status"],
    "rbrActionExecutionState": rbr_execution["state"],
    "rbrAction": rbr_request["action"],
}, "RBR architecture §18、data-examples；SEC data-contracts；SEC manager MGR-SEC-01/02")

human_direction_approved = "H-SEC-01～08 全部按推荐选项 A 批准" in human
parameter_prefixes = [
    "- 允许共享的 Action／资源范围：",
    "- 最长共享期限：",
    "- 敏感原文是否允许：",
    "- 已部署实例撤权政策：",
]
blank_parameters = []
for prefix in parameter_prefixes:
    line = next((line for line in human.splitlines() if line.startswith(prefix)), "")
    value = line[len(prefix):].strip()
    if not value or ("____" in value and "☒" not in value):
        blank_parameters.append(prefix.removeprefix("- ").rstrip("："))
share_actions = ast_schema["$defs"]["shareGrant"]["properties"]["actions"]["items"]["enum"]
share_actions_canonical = all(canonical_pattern.fullmatch(action) and action in sec_registered for action in share_actions)
mkt_contract_present = (HERE / "EAAGP-004" / "data-contracts.schema.json").is_file()
mkt_manager_result_path = HERE / "EAAGP-004" / "manager-design-acceptance-results.json"
mkt_manager_status = "NOT_RUN"
if mkt_manager_result_path.is_file():
    mkt_manager_status = json.loads(mkt_manager_result_path.read_text(encoding="utf-8")).get("overallStatus", "UNKNOWN")
mkt_contract_reviewed = mkt_contract_present and mkt_manager_status == "PASS"
add("C-04", "ShareGrant 与已部署实例政策", human_direction_approved and not blank_parameters and share_actions_canonical and mkt_contract_reviewed, {
    "humanDirectionApproved": human_direction_approved,
    "blankRequiredPolicyParameters": blank_parameters,
    "astShareActions": share_actions,
    "shareActionsCanonicalAndRegistered": share_actions_canonical,
    "marketplaceContractPresent": mkt_contract_present,
    "marketplaceManagerReviewStatus": mkt_manager_status,
    "marketplaceContractReviewed": mkt_contract_reviewed,
}, "SEC human-decision-checklist H-SEC-02；AST architecture §4.9；AST schema shareGrant；MKT schema 与 Manager 设计评审")

unique_match = re.search(r"唯一键严格为：\s*```text\s*\(([^)]+)\)", sec_data_doc)
sec_key_fields = [item.strip() for item in unique_match.group(1).split(",")] if unique_match else []
sec_design_files = [
    SEC / "architecture-design-package.md",
    SEC / "data-structures.md",
    SEC / "adr-contract-drafts.md",
    SEC / "implementation-slices.md",
    SEC / "gap-analysis.md",
    SEC / "sequence-diagrams.md",
    SEC / "design-optimization-report.md",
]
historical_seven_markers = ("误述", "错误", "修正", "原", "历史", "改为", "六段", "冲突")
seven_declarations = []
seven_historical_mentions = []
for path in sec_design_files:
    for line in text(path).splitlines():
        if "七段" not in line:
            continue
        if any(marker in line for marker in historical_seven_markers):
            seven_historical_mentions.append(path.name)
        else:
            seven_declarations.append(path.name)
seven_declarations = sorted(set(seven_declarations))
seven_historical_mentions = sorted(set(seven_historical_mentions))
ast_actor_kind = "actor_kind" in ast_adr or "actorKind" in ast_adr
rbr_actor_kind = "actor_kind" in rbr_data_doc or "actorKind" in rbr_data_doc
shared_vectors = (VALIDATION / "cross-domain-idempotency-vectors.json").is_file()
add("C-05", "幂等唯一键与 canonical 测试向量", len(sec_key_fields) == 6 and not seven_declarations and ast_actor_kind and rbr_actor_kind and shared_vectors, {
    "secActualKeyFields": sec_key_fields,
    "secActiveSevenSegmentClaims": seven_declarations,
    "secHistoricalSevenSegmentMentions": seven_historical_mentions,
    "astActorKindInUniqueScope": ast_actor_kind,
    "rbrActorKindInUniqueScope": rbr_actor_kind,
    "sharedCrossDomainVectorsPresent": shared_vectors,
}, "SEC data-structures §5；AST ADR D-AST-01；RBR data-structures §6.1；SEC manager MGR-SEC-04")

ast_closure = ast_schema["$defs"]["dependencyClosure"]
ast_closure_fields = set(ast_closure["properties"])
required_rbr_closure_fields = {
    "closureSnapshotId",
    "dependencyDigest",
    "closureSchemaVersion",
    "resolvedAt",
    "knowledgeSnapshots",
    "compatibilityResults",
    "aclDecisions",
}
closure_mapping = AST / "role-closure-contract.json"
missing_closure_fields = sorted(required_rbr_closure_fields - ast_closure_fields)
add("C-06", "权威依赖闭包与 Artifact digest 对接", not missing_closure_fields and closure_mapping.is_file(), {
    "astClosureFields": sorted(ast_closure_fields),
    "missingRbrRequiredFieldsOrExplicitAliases": missing_closure_fields,
    "versionedRoleClosureMappingPresent": closure_mapping.is_file(),
    "rbrDependencyClosureSnapshotId": rbr_example["rolePackage"]["frozenPayload"]["dependencyClosureSnapshotId"],
    "rbrDependencyDigest": rbr_example["rolePackage"]["frozenPayload"]["dependencyDigest"],
}, "AST architecture §4.8；AST schema dependencyClosure；RBR architecture §4.2/§15.1；RBR schema rolePackage/artifactManifest")

wave_ids = {wave["id"] for wave in sequence["waves"]}
sequence_errors = []
file_owners = {}
for wave in sequence["waves"]:
    if wave["id"] not in wave_ids:
        sequence_errors.append(f"missing wave id {wave['id']}")
    for dependency in wave["dependsOn"]:
        if dependency not in wave_ids:
            sequence_errors.append(f"{wave['id']} unknown dependency {dependency}")
    for path in wave["writes"]:
        key = (wave["id"], path)
        if key in file_owners and file_owners[key] != wave["owner"]:
            sequence_errors.append(f"same-wave shared write {wave['id']} {path}: {file_owners[key]} / {wave['owner']}")
        file_owners[key] = wave["owner"]
required_shared_files = {
    "governance/src/approvals.ts",
    "governance/src/asset-production.ts",
    "governance/src/fleet-v1.ts",
    "governance/src/v1.ts",
    "governance/src/index.ts",
    "governance/db/migrations.mjs",
    "console/src/api.ts",
    "console/src/App.tsx",
}
covered_shared_files = {path for wave in sequence["waves"] for path in wave["writes"]}
missing_shared = sorted(required_shared_files - covered_shared_files)
if missing_shared:
    sequence_errors.append(f"uncovered shared files: {missing_shared}")
expected_blockers = {item["id"] for item in checks if item["exitGate"] and item["status"] == "FAIL"}
if set(sequence["globalBlockers"]) != expected_blockers:
    sequence_errors.append(f"global blockers {sorted(sequence['globalBlockers'])} must equal failed gates {sorted(expected_blockers)}")
sequence_ok = not sequence_errors and sequence["status"] == "DESIGN_ALIGNED_NOT_IMPLEMENTATION_AUTHORIZATION"
add("C-07", "共享文件与 Migration 串行顺序", sequence_ok, {
    "waveCount": len(sequence["waves"]),
    "sequenceErrors": sequence_errors,
    "requiredSharedFilesCovered": sorted(required_shared_files & covered_shared_files),
    "remainingGlobalBlockers": sorted(expected_blockers),
    "implementationAuthorized": False,
    "note": "仅共享文件关键链设计对齐；任何跨域 blocker 未关闭时 W00 均不得退出。",
}, "cross-domain-implementation-sequence.json；AST implementation §1；RBR implementation §9；SEC implementation §1", exit_gate=False)

input_paths = [
    AST / "architecture-design-package.md",
    AST / "adr-contract-drafts.md",
    AST / "data-contracts.schema.json",
    RBR / "architecture-design-package.md",
    RBR / "data-structures.md",
    RBR / "data-contracts.schema.json",
    RBR / "data-examples.json",
    SEC / "permission-matrix.md",
    SEC / "data-structures.md",
    SEC / "data-contracts.schema.json",
    SEC / "human-decision-checklist.md",
    SEC / "manager-design-acceptance-results.json",
    HERE / "cross-domain-implementation-sequence.json",
]
payload = {
    "schemaVersion": "eaagp-cross-domain-joint-review-v1",
    "executedAt": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
    "evidenceLevel": "MANAGER-DESIGN-CROSS-DOMAIN-REVIEW",
    "overallStatus": "CHANGES_REQUIRED" if any(item["status"] == "FAIL" and item["exitGate"] for item in checks) else "DESIGN_ALIGNED",
    "closedForImplementation": False,
    "openCount": sum(item["status"] == "FAIL" and item["exitGate"] for item in checks),
    "designAlignedCount": sum(item["status"] == "PASS" for item in checks),
    "checks": checks,
    "inputSha256": {
        str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in input_paths
    },
    "notRun": [
        "production source/API/DB/Migration tests",
        "browser and multi-node integration",
        "independent QA",
        "Human target-design acceptance",
        "implementation Task Order approval",
    ],
    "boundary": "Manager review of proposed cross-domain designs only. C-07 sequence alignment does not authorize implementation.",
}
output = HERE / "cross-domain-joint-review-results.json"
output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"overall={payload['overallStatus']} open={payload['openCount']} designAligned={payload['designAlignedCount']}")
for item in checks:
    print(f"{item['status']} {item['id']} {item['title']}")
print(f"results={output.relative_to(ROOT)}")
raise SystemExit(1 if payload["overallStatus"] == "CHANGES_REQUIRED" else 0)
