"""Manager-only EAAGP-003 design acceptance cross-checks.

These checks intentionally test cross-object invariants omitted by DESIGN-E0.
They do not execute production code and are not an independent QA result.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
VALIDATION = ROOT / ".tasks" / "review" / "validation"
sys.path.insert(0, str(VALIDATION))
from run_validation import validate  # noqa: E402

example = json.loads((HERE / "data-examples.json").read_text(encoding="utf-8"))
schema = json.loads((HERE / "data-contracts.schema.json").read_text(encoding="utf-8"))
data_doc = (HERE / "data-structures.md").read_text(encoding="utf-8")
results = []


def add(check_id, severity, expected, actual, evidence, passed=False):
    results.append({
        "id": check_id,
        "severity": severity,
        "status": "PASS" if passed else "FAIL",
        "expected": expected,
        "actual": actual,
        "evidence": evidence,
    })


schema_errors = validate(example, schema, schema)
add(
    "MGR-SEC-00", "INFO",
    "完整正例符合现有 JSON Schema。",
    schema_errors or "现有结构校验通过；以下交叉对象检查仍需单独执行。",
    "data-contracts.schema.json；data-examples.json",
    not schema_errors,
)

approval = example["approvalRequest"]
execution = example["actionExecution"]
linked = execution["approvalId"] == approval["id"]
projection_ok = (
    linked
    and approval["status"] == "CONSUMED"
    and approval["actionExecutionId"] == execution["id"]
    and approval["consumedAt"] is not None
)
add(
    "MGR-SEC-01", "P1",
    "ActionExecution 已接受时，对应 ApprovalRequest 必须同事务投影为 CONSUMED，并回填 executionId／consumedAt。",
    {
        "approvalId": approval["id"],
        "approvalStatus": approval["status"],
        "approvalActionExecutionId": approval["actionExecutionId"],
        "approvalConsumedAt": approval["consumedAt"],
        "executionId": execution["id"],
        "executionApprovalId": execution["approvalId"],
        "executionState": execution["state"],
    },
    "data-structures.md §3～4；data-examples.json approvalRequest／actionExecution",
    projection_ok,
)

round_example = example["rbrApprovalRound"]
round_ok = (
    round_example["approvalRequestId"] == approval["id"]
    and approval["rbrRoundId"] == round_example["rbrRoundId"]
)
add(
    "MGR-SEC-02", "P1",
    "完整正例必须展示 RBR Round 与 ApprovalRequest 的一对一双向引用，且 digest／kind 可对账。",
    {
        "rbrRoundId": round_example["rbrRoundId"],
        "roundApprovalRequestId": round_example["approvalRequestId"],
        "exampleApprovalRequestId": approval["id"],
        "exampleApprovalRbrRoundId": approval["rbrRoundId"],
        "exampleApprovalKind": approval["kind"],
    },
    "data-structures.md §3.2；data-examples.json approvalRequest／rbrApprovalRound",
    round_ok,
)

lease = example["offlineLease"]
usages = [example["leaseUsage"]]
related_usage = [item for item in usages if item["leaseId"] == lease["leaseId"]]
used_runs = sum(item["quotaDelta"].get("runs", 0) for item in related_usage)
add(
    "MGR-SEC-03", "P1",
    "LeaseUsage 与 OfflineLease 的本地验证视图必须一致；一条 runs=1 的用量应对应 usedRuns=1。",
    {"leaseId": lease["leaseId"], "usedRuns": lease["usedRuns"], "leaseUsageRuns": used_runs},
    "data-structures.md §6；data-examples.json offlineLease／leaseUsage",
    used_runs == lease["usedRuns"],
)

match = re.search(r"唯一键严格为：\s*```text\s*\(([^)]+)\)", data_doc)
fields = [item.strip() for item in match.group(1).split(",")] if match else []
declared_seven = "七段唯一键" in data_doc
declared_six = "六段唯一键" in data_doc
add(
    "MGR-SEC-04", "P1",
    "文档声明的幂等唯一键段数必须与实际字段一致，且不得把 requestHash 错当唯一键第七段。",
    {"declaredSegments": 7 if declared_seven else 6 if declared_six else None, "actualSegments": len(fields), "fields": fields},
    "data-structures.md §5；architecture-design-package.md FLOW-04；adr-contract-drafts.md §10",
    declared_six and not declared_seven and len(fields) == 6 and "request_hash" not in fields,
)

registry_json = HERE / "action-registry.json"
registry_schema = HERE / "action-registry.schema.json"
scenario_source = (VALIDATION / "sec_scenarios.py").read_text(encoding="utf-8")
registry_ok = registry_json.is_file() and registry_schema.is_file() and "action-registry.json" in scenario_source
add(
    "MGR-SEC-05", "P2",
    "启动加载所需的权威 Action 注册表应有单一机读来源，并与参考模型共用，避免 Markdown 与 Python 各自维护子集。",
    {
        "registryJsonPresent": registry_json.is_file(),
        "registrySchemaPresent": registry_schema.is_file(),
        "referenceModelLoadsRegistry": "action-registry.json" in scenario_source,
    },
    "action-registry.json／schema；permission-matrix.md §1～3；sec_scenarios.py SEC-10／19",
    registry_ok,
)

execution_states = schema["$defs"]["actionExecution"]["properties"]["state"]["enum"]
reconciled_documented = "UNKNOWN → RECONCILED_SUCCEEDED / RECONCILED_FAILED" in data_doc
reconciled_in_state = {"RECONCILED_SUCCEEDED", "RECONCILED_FAILED"}.issubset(execution_states)
add(
    "MGR-SEC-06", "P2",
    "文档与 Schema 对 RECONCILED 的位置必须一致：要么属于 state，要么明确只属于 reconciliationState 的追加事实。",
    {"documentedStateTransition": reconciled_documented, "schemaStateEnum": execution_states},
    "data-structures.md §4；data-contracts.schema.json actionExecution",
    (not reconciled_documented) or reconciled_in_state,
)

resource_ref_schema = schema["$defs"]["approvalRequest"]["properties"]["resourceRef"]
add(
    "MGR-SEC-07", "P2",
    "ApprovalRequest.resourceRef 应引用统一 ResourceRef 定义，机读校验 tenant／parent／digest 等必填字段。",
    resource_ref_schema,
    "data-structures.md §2～3；data-contracts.schema.json approvalRequest.resourceRef",
    resource_ref_schema == {"$ref": "#/$defs/resourceRef"},
)

scenario_source = (VALIDATION / "sec_scenarios.py").read_text(encoding="utf-8")
ineffective_patterns = []
if 'require(approved_destination == "soc-test"' in scenario_source:
    ineffective_patterns.append("SEC-07 用同一常量自证目的地获批，未执行未批准目的地反例")
if 'high_risk_decision = "DENY"' in scenario_source and 'if high_risk_decision == "PERMIT"' in scenario_source:
    ineffective_patterns.append("SEC-12 将高风险 Decision 固定为 DENY，未实际重评策略")
add(
    "MGR-SEC-09", "P2",
    "反例必须实际计算允许／拒绝路径，不能用常量自证或固定结果代替高风险重评。",
    ineffective_patterns or "未发现登记的常量自证模式。",
    "sec_scenarios.py scenario_sec07／scenario_sec12",
    not ineffective_patterns,
)

# Check links in Architect delivery documents, excluding Manager acceptance artifacts.
link_pattern = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")
markdown_files = sorted(
    path for path in HERE.glob("*.md")
    if not path.name.startswith("manager-")
)
links = 0
broken = []
for markdown in markdown_files:
    for match in link_pattern.finditer(markdown.read_text(encoding="utf-8")):
        destination = match.group(1).strip()
        if not destination or destination.startswith(("#", "http://", "https://", "mailto:")):
            continue
        target_text = unquote(destination.split("#", 1)[0])
        if not target_text:
            continue
        links += 1
        if not (markdown.parent / target_text).resolve().exists():
            broken.append(f"{markdown.name} -> {destination}")
add(
    "MGR-SEC-08", "INFO",
    "Architect 交付文档的相对链接全部有效。",
    {"checkedLinks": links, "broken": broken},
    ".tasks/review/EAAGP-003/*.md（不含 Manager 验收文件）",
    not broken,
)

payload = {
    "schemaVersion": "eaagp-manager-design-acceptance-v1",
    "taskId": "EAAGP-003",
    "executedAt": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
    "evidenceLevel": "MANAGER-DESIGN-CROSS-CHECK",
    "overallStatus": "PASS" if all(item["status"] == "PASS" for item in results) else "CHANGES_REQUIRED",
    "p1Failed": sum(item["severity"] == "P1" and item["status"] == "FAIL" for item in results),
    "p2Failed": sum(item["severity"] == "P2" and item["status"] == "FAIL" for item in results),
    "checks": results,
    "boundary": "Cross-checks of proposed design artifacts only; not production tests, independent QA, integration, or Human acceptance.",
}
output = HERE / "manager-design-acceptance-results.json"
output.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"overall={payload['overallStatus']} P1={payload['p1Failed']} P2={payload['p2Failed']}")
for item in results:
    print(f"{item['status']} {item['id']} {item['severity']} — {item['actual']}")
print(f"results={output.relative_to(ROOT)}")
raise SystemExit(0 if payload["overallStatus"] == "PASS" else 1)
