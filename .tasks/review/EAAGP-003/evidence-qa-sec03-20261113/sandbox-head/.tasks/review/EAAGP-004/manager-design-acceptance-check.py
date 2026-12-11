"""Manager review of EAAGP-004 design evidence; does not modify target design."""
from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
TASK = ROOT / ".tasks" / "review" / "EAAGP-004"
RESULT = TASK / "manager-design-acceptance-results.json"
REPORT = TASK / "manager-design-acceptance.md"


def read(name: str) -> str:
    return (TASK / name).read_text(encoding="utf-8-sig")


def load(name: str):
    return json.loads(read(name))


def run(command: list[str]) -> subprocess.CompletedProcess[str]:
    return subprocess.run(command, cwd=ROOT, text=True, capture_output=True, check=False)


def main() -> int:
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    checks: list[dict] = []

    def add(check_id: str, title: str, severity: str, passed: bool, actual, evidence: str) -> None:
        checks.append({
            "id": check_id,
            "title": title,
            "severity": severity,
            "status": "PASS" if passed else "FAIL",
            "actual": actual,
            "evidence": evidence,
        })

    required = [
        "current-state-matrix.md", "reuse-and-gap-analysis.md", "architecture-design-package.md",
        "cross-domain-contract-map.md", "marketplace-state-machines.md", "permission-matrix.md",
        "action-contract-proposals.json", "adr-contract-drafts.md", "sequence-diagrams.md",
        "data-structures.md", "data-contracts.schema.json", "data-examples.json", "ui-preview.md",
        "ui-preview.png", "implementation-slices.md", "acceptance-plan.md", "verification-guide.md",
        "human-decision-checklist.md", "validation/run_validation.py", "validation/mkt_scenarios.py",
        "scenario-validation-report.md", "validation/results/EAAGP-004.json", "task-completion-report.md",
    ]
    missing_files = [name for name in required if not (TASK / name).is_file()]
    add("MGR-MKT-01", "标准交付文件存在", "P1", not missing_files,
        {"required": len(required), "missing": missing_files}, "启动包 §5；任务目录实际文件")

    head = run(["git", "rev-parse", "HEAD"]).stdout.strip()
    head_subject = run(["git", "show", "-s", "--format=%s", "HEAD"]).stdout.strip()
    completion = read("task-completion-report.md")
    baseline_match = head in completion
    add("MGR-MKT-02", "交付基线与当前 HEAD 一致", "P2", baseline_match,
        {"currentHead": head, "completionHeadRecorded": baseline_match,
         "latestCommitSubject": head_subject,
         "required": "重新登记实际 HEAD，并核对最新提交中的上游设计输入是否影响 MKT"},
        "task-completion-report.md；git rev-parse HEAD；git show --stat HEAD")

    e0 = run(["python", ".tasks/review/EAAGP-004/validation/run_validation.py"])
    e0_result = load("validation/results/EAAGP-004.json")
    e0_pass = e0.returncode == 0 and e0_result.get("overallStatus") == "PASS"
    add("MGR-MKT-03", "原 DESIGN-E0 脚本可重复执行", "INFO", e0_pass,
        {"exitCode": e0.returncode, "stdout": e0.stdout.strip(),
         "schemaPassed": sum(x["status"] == "PASS" for x in e0_result["schemaChecks"]),
         "scenarioPassed": e0_result["scenarioPassed"], "scenarioCount": e0_result["scenarioCount"],
         "evidenceLimit": "只证明当前脚本返回 PASS，不证明场景充分"},
        "独立执行原 runner；validation/results/EAAGP-004.json")

    runner = read("validation/run_validation.py")
    scenario_actuals = [x.get("actual") for x in e0_result["scenarios"]]
    constant_probes = {
        "MKT-13": 'req("UPGRADE" in ["ACQUIRE","UPGRADE"]' in runner,
        "MKT-16": 'req("UNLISTED" in ["DRAFT","IN_REVIEW","PUBLISHED","UNLISTED","ARCHIVED","REJECTED"]' in runner,
    }
    shallow_markers = {
        "MKT-03_onlyClassification": 'ev["classification"] in ("R0","R1","R2","R3")' in runner,
        "MKT-05_onlyVisibility": 'lst["visibility"] in ("TENANT_INTERNAL","CROSS_TENANT_SHARED")' in runner,
        "MKT-09_onlyPolicyFields": 'req("policyVersion" in ar and "policyDigest" in ar' in runner,
        "MKT-15_onlyRegistryAbsence": 'req("mkt.install.revoke" not in rega' in runner,
        "MKT-18_onlyStatesDiffer": 'req("reconciliationState" in sn and sn["state"] != sn["reconciliationState"]' in runner,
    }
    scenario_depth_fail = (
        len(scenario_actuals) != 18
        or any(value == "ok" for value in scenario_actuals)
        or any(constant_probes.values())
        or any(shallow_markers.values())
    )
    add("MGR-MKT-04", "18 个场景包含其声明风险的有效反例", "P1", not scenario_depth_fail,
        {"allActualValuesOk": all(value == "ok" for value in scenario_actuals),
         "constantProbes": constant_probes, "shallowMarkers": shallow_markers,
         "missingBehaviorClasses": ["隐藏条目分页／计数／错误防枚举", "同键首响应与 IN_PROGRESS 唯一副作用",
                                    "并发审批／升级", "实际 PEP 撤权", "下架历史保留", "raw／export 再授权"]},
        "validation/run_validation.py §scenarios；结果中 MKT-01～18 actual；启动包 §8.3")

    sec_schema = json.loads((ROOT / ".tasks/review/EAAGP-003/data-contracts.schema.json").read_text(encoding="utf-8"))
    sec_required = set(sec_schema["$defs"]["approvalRequest"]["required"])
    resource_required = set(sec_schema["$defs"]["resourceRef"]["required"])
    mkt_schema = load("data-contracts.schema.json")
    examples = load("data-examples.json")
    mkt_approval = examples["secApprovalRequest"]
    missing_approval = sorted(sec_required - set(mkt_approval))
    missing_resource = sorted(resource_required - set(mkt_approval["resourceRef"]))
    sec_contract_ok = not missing_approval and not missing_resource and mkt_approval.get("kind") == "market-install"
    add("MGR-MKT-05", "MKT 审批采用 SEC 完整 ApprovalRequest／ResourceRef 契约", "P1", sec_contract_ok,
        {"missingApprovalFields": missing_approval, "missingResourceRefFields": missing_resource,
         "actualKind": mkt_approval.get("kind"), "expectedKind": "market-install",
         "actionExecutionExamplePresent": "actionExecution" in examples,
         "approvalDecisionExamplePresent": "approvalDecision" in examples},
        "MKT data-examples.json secApprovalRequest；SEC data-contracts.schema.json approvalRequest／resourceRef")

    invalid_hashes: list[str] = []

    def walk(value, path="$"):
        if isinstance(value, dict):
            for key, child in value.items():
                child_path = f"{path}.{key}"
                if isinstance(child, str) and child.startswith("sha256:") and (
                    key.lower().endswith("digest") or key.lower().endswith("hash") or key == "prevEventHash"
                ) and not re.fullmatch(r"sha256:[0-9a-f]{64}", child):
                    invalid_hashes.append(child_path)
                walk(child, child_path)
        elif isinstance(value, list):
            for index, child in enumerate(value):
                walk(child, f"{path}[{index}]")

    walk(examples)
    acquisition = examples["acquisitionRequest"]
    snapshot = examples["installSnapshot"]
    cross_state_ok = not (snapshot["state"] == "RELEASED" and acquisition["status"] != "RELEASED")
    hash_and_state_ok = not invalid_hashes and cross_state_ok
    add("MGR-MKT-06", "示例 digest 格式及跨对象状态一致", "P1", hash_and_state_ok,
        {"invalidHashFields": invalid_hashes, "acquisitionStatus": acquisition["status"],
         "snapshotState": snapshot["state"], "installSnapshotId": acquisition.get("installSnapshotId"),
         "expectedWhenSnapshotReleased": "AcquisitionRequest.status=RELEASED"},
        "data-examples.json；marketplace-state-machines.md §3～4；SEC hash Schema")

    ui = read("ui-preview.md")
    schema_properties = set()
    for definition in mkt_schema.values():
        if isinstance(definition, dict):
            schema_properties.update(definition.get("properties", {}))
    ui_bound_fields = [
        "description", "scenarios", "tags", "ownerDisplay", "supportInfo", "licenseSource",
        "riskStatement", "dataScopeStatement", "screenshotRefs", "reviewerNote", "publishedAt",
        "compatibilityEvidence", "evaluationEvidence", "assignmentReady",
    ]
    missing_ui_fields = [name for name in ui_bound_fields if name not in schema_properties]
    add("MGR-MKT-07", "界面绑定字段具有可机读数据契约", "P1", not missing_ui_fields,
        {"missingFromAllObjectSchemas": missing_ui_fields,
         "note": "Fleet／评估外部投影也必须有版本化 read model 或明确引用 Schema，不能只出现在 UI 文案"},
        "ui-preview.md §2～3；data-contracts.schema.json")

    sequences = read("sequence-diagrams.md")
    sequence_tokens = ["sequenceDiagram", "participant", "前置条件", "失败分支", "恢复步骤"]
    missing_sequence_tokens = [token for token in sequence_tokens if token not in sequences]
    sequence_ok = len(sequences.splitlines()) >= 40 and not missing_sequence_tokens
    add("MGR-MKT-08", "十条时序可逐步走查", "P1", sequence_ok,
        {"lineCount": len(sequences.splitlines()), "missingStructureTokens": missing_sequence_tokens,
         "observed": "当前为十条单行摘要和一条通用尾注，未逐消息展开事务、副作用、错误与恢复"},
        "sequence-diagrams.md；启动包 §8.1")

    states = read("marketplace-state-machines.md")
    state_tokens = ["进入条件", "退出条件", "actor", "守卫", "原子写入", "非法流转", "并发", "恢复"]
    missing_state_tokens = [token for token in state_tokens if token not in states]
    state_ok = "| 状态 |" in states and not missing_state_tokens
    add("MGR-MKT-09", "状态机包含逐边守卫、副作用和恢复", "P1", state_ok,
        {"lineCount": len(states.splitlines()), "missingStructureTokens": missing_state_tokens,
         "observed": "当前只有箭头摘要，未定义命令与事实、逐边 PEP、CAS／事务、Outbox、审计和恢复"},
        "marketplace-state-machines.md；启动包 §5")

    architecture = read("architecture-design-package.md")
    architecture_tokens = ["/api/", "Migration", "错误码", "并发", "容量", "降级", "回滚"]
    missing_architecture_tokens = [token for token in architecture_tokens if token not in architecture]
    architecture_ok = len(architecture.splitlines()) >= 80 and not missing_architecture_tokens
    add("MGR-MKT-10", "架构与数据设计达到可实施字段／接口／事务深度", "P1", architecture_ok,
        {"architectureLineCount": len(architecture.splitlines()),
         "dataStructuresLineCount": len(read("data-structures.md").splitlines()),
         "missingArchitectureTokens": missing_architecture_tokens,
         "observed": "无逐路由请求／响应／错误契约、表约束／索引／事务隔离、闭包快照字段和完整恢复设计"},
        "architecture-design-package.md；data-structures.md；data-contracts.schema.json")

    slices = read("implementation-slices.md")
    slice_tokens = [".ts", ".tsx", ".sql", "MKT-S", "唯一 Developer", "输入契约", "依赖顺序", "回滚步骤"]
    missing_slice_tokens = [token for token in slice_tokens if token not in slices]
    slices_ok = not missing_slice_tokens
    add("MGR-MKT-11", "Full-stack 切片具备精确边界和交付责任", "P1", slices_ok,
        {"missingStructureTokens": missing_slice_tokens,
         "observed": "五条摘要重复‘应列’要求，但未实际给出逐片文件、输入、依赖、Demo、Migration 和回滚"},
        "implementation-slices.md；启动包 §10.1")

    proposals = load("action-contract-proposals.json")
    current_matrix = read("current-state-matrix.md")
    redefines_package = "指 MKT 侧 Listing/ListingRevision 投影" in current_matrix
    package_change_proposal = any(
        item.get("action", "").startswith("mkt.package.") for item in proposals.get("proposedActions", [])
    )
    action_semantics_ok = not redefines_package or package_change_proposal
    add("MGR-MKT-12", "既有 mkt.package.* 未被单方改义", "P1", action_semantics_ok,
        {"listingProjectionRedefinitionPresent": redefines_package,
         "packageChangeProposalPresent": package_change_proposal,
         "required": "保持 SEC 语义或提交显式改义提案供 SEC／Manager 联合评审，不能用‘语义澄清’直接生效"},
        "current-state-matrix.md §2；cross-domain-contract-map.md；action-contract-proposals.json")

    scenario_metadata = read("validation/mkt_scenarios.py")
    req_ids = [f"REQ-MKT-{index:03d}" for index in range(1, 11)]
    missing_req_in_matrix = [req for req in req_ids if req not in current_matrix]
    matrix_scenario_ids = re.findall(r"(?<![A-Z0-9-])MKT-(?:0[1-9]|1[0-8])(?!\d)", current_matrix)
    trace_ok = (
        not missing_req_in_matrix
        and "REQ-MKT-" in scenario_metadata
        and bool(matrix_scenario_ids)
    )
    add("MGR-MKT-13", "REQ—场景—页面—验收可逐项追踪", "P1", trace_ok,
        {"requirementIdsInCurrentMatrix": 10 - len(missing_req_in_matrix),
         "scenarioMetadataContainsRequirementIds": "REQ-MKT-" in scenario_metadata,
         "currentMatrixScenarioIds": matrix_scenario_ids,
         "observed": "10 条需求仅有一段摘要和差分表，未逐条映射到 MKT 场景、UI 与后续验收用例"},
        "current-state-matrix.md；validation/mkt_scenarios.py；task-completion-report.md")

    renderer = read("render-ui-preview.py")
    png_count = len(list(TASK.glob("ui-preview*.png")))
    route_count = len(re.findall(r"\| /marketplace/", ui))
    preview_ok = not (
        "d.text(" in renderer
        and "textbbox" not in renderer
        and "multiline_text" not in renderer
        and png_count == 1
        and route_count >= 8
    )
    add("MGR-MKT-14", "静态预览清晰且覆盖关键页面状态", "P1", preview_ok,
        {"routeCount": route_count, "previewImageCount": png_count,
         "rendererUsesSingleLineTextWithoutMeasurement": "d.text(" in renderer and "textbbox" not in renderer,
         "managerVisualInspection": "2026-11-09 实际读取 1200×700 PNG：多处文字重叠、越框和右侧裁切；图为流程框，不是关键页面及异常状态预览"},
        "ui-preview.png 实际视觉检查；render-ui-preview.py；ui-preview.md §1")

    adr = read("adr-contract-drafts.md")
    adr_ok = "全部 proposed" in adr and "accepted" not in adr.lower().replace("未改共享 docs/adr 或接受状态", "")
    add("MGR-MKT-15", "ADR 未越级接受", "INFO", adr_ok,
        {"allProposedDeclared": "全部 proposed" in adr}, "adr-contract-drafts.md；human-decision-checklist.md")

    links = run(["python", ".tasks/review/check-design-document-links.py"])
    link_output = (links.stdout + links.stderr).strip()
    add("MGR-MKT-16", "任务与评审文档相对链接有效", "P1", links.returncode == 0,
        {"exitCode": links.returncode, "output": link_output}, "独立执行 check-design-document-links.py")

    p1 = sum(item["status"] == "FAIL" and item["severity"] == "P1" for item in checks)
    p2 = sum(item["status"] == "FAIL" and item["severity"] == "P2" for item in checks)
    overall = "PASS" if p1 == 0 and p2 == 0 else "CHANGES_REQUIRED"
    payload = {
        "schemaVersion": "eaagp-mkt-manager-design-review-v1",
        "taskId": "EAAGP-004",
        "executedAt": now,
        "actualHead": head,
        "evidenceLevel": "MANAGER-DESIGN-REVIEW",
        "overallStatus": overall,
        "p1Count": p1,
        "p2Count": p2,
        "implementationAuthorized": False,
        "independentQaExecuted": False,
        "humanAccepted": False,
        "checks": checks,
        "notRun": [
            "production source tests", "PostgreSQL and migration", "Fastify/API integration",
            "browser interaction", "real DSH/multi-node/Assignment", "enterprise external systems",
            "independent QA", "Manager production integration acceptance", "Human design acceptance",
        ],
    }
    RESULT.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    lines = [
        "# EAAGP-004 Manager 设计评审", "",
        f"- 评审时间：{now}",
        f"- 实际 HEAD：`{head}`",
        "- 评审角色：Manager Agent；不是独立 QA、生产集成或 Human 验收",
        f"- 总体结论：**{overall}**",
        f"- 缺陷：**P1={p1}、P2={p2}**",
        "- 实施授权：**无；任务保持 REVIEW，不启动 Developer 可实施性终审或生产实施**", "",
        "## 1. 检查结果", "",
        "| ID | 检查 | 严重度 | 结果 | 实际证据摘要 |",
        "|---|---|---|---|---|",
    ]
    for item in checks:
        actual = json.dumps(item["actual"], ensure_ascii=False).replace("|", "／")
        lines.append(f"| {item['id']} | {item['title']} | {item['severity']} | {item['status']} | {actual} |")
    lines += [
        "", "## 2. 结论说明", "",
        "原 runner 的 4/4 Schema 与 18/18 场景确实由 Manager 独立复跑并返回 PASS，但该 PASS 不能抵消 MGR-MKT-04 证明的断言充分性缺陷，也不能抵消 SEC 契约、数据一致性、页面、时序和实施切片缺陷。", "",
        "本次未修改 Architect 的目标设计正文。新增 Manager 检查脚本、结构化结果和本报告；原 runner 仅按既有行为重新生成其验证报告与结果。", "",
        "## 3. 返工与复审门禁", "",
        "1. Architect D 按 Manager 返工包直接修改 EAAGP-004 全设计包，不得只回复评审意见或仅提高场景数量。",
        "2. 重写有效反例与参考模型，逐条输出具体实际断言；篡改、越权、并发、撤权和恢复失败必须真实非零。",
        "3. 采用 SEC 完整审批／执行／资源／审计契约，修正示例 digest 和跨对象状态；mkt.package.* 改义提交联合评审。",
        "4. 补齐逐消息时序、逐边状态机、字段级数据／API／DB 设计、精确 Full-stack 切片和清晰关键页面预览。",
        "5. 复审时重跑原 DESIGN-E0、本 Manager 检查、文档链接及基线校验；所有 P1／P2 关闭后才提交 Developer 和独立 QA。",
        "6. C-01、C-02、C-04～C-06 上游门禁仍需单独关闭；本评审不授权生产实施。", "",
        "## 4. NOT RUN", "",
        "生产源码、PostgreSQL／Migration、Fastify／API、真实浏览器、真实 DSH／多节点／Assignment、企业外部系统、独立 QA、Manager 生产集成和 Human 验收均未执行。", "",
        f"结构化结果：[manager-design-acceptance-results.json](./manager-design-acceptance-results.json)",
    ]
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"EAAGP-004 Manager review: overall={overall} P1={p1} P2={p2} checks={len(checks)}")
    for item in checks:
        if item["status"] == "FAIL":
            print(f"  {item['severity']} {item['id']} {item['title']}")
    print(f"result={RESULT.relative_to(ROOT).as_posix()}")
    return 1 if overall != "PASS" else 0


if __name__ == "__main__":
    raise SystemExit(main())
