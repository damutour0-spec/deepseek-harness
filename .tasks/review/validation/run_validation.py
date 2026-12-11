from __future__ import annotations

import argparse
import copy
import hashlib
import json
import platform
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from common import canonical  # noqa: E402

MODULES = {"EAAGP-001": "ast_scenarios", "EAAGP-002": "rbr_scenarios", "EAAGP-003": "sec_scenarios"}
NAMES = {"EAAGP-001": "数字资产中心", "EAAGP-002": "岗位和发布中心", "EAAGP-003": "权限与审计"}


def resolve_ref(schema, root):
    if "$ref" not in schema:
        return schema
    ref = schema["$ref"]
    if not ref.startswith("#/"):
        raise ValueError(f"unsupported ref: {ref}")
    value = root
    for part in ref[2:].split("/"):
        value = value[part.replace("~1", "/").replace("~0", "~")]
    return value


def validate(instance, schema, root, path="$", errors=None):
    errors = [] if errors is None else errors
    schema = resolve_ref(schema, root)
    if "type" in schema:
        expected = schema["type"]
        expected_types = expected if isinstance(expected, list) else [expected]
        type_map = {"object": dict, "array": list, "string": str, "boolean": bool, "integer": int, "number": (int, float), "null": type(None)}
        valid = False
        for kind in expected_types:
            if kind == "integer":
                valid = valid or (isinstance(instance, int) and not isinstance(instance, bool))
            elif kind == "number":
                valid = valid or (isinstance(instance, (int, float)) and not isinstance(instance, bool))
            else:
                valid = valid or isinstance(instance, type_map[kind])
        if not valid:
            errors.append(f"{path}: expected type {expected}, got {type(instance).__name__}")
            return errors
    if "const" in schema and instance != schema["const"]:
        errors.append(f"{path}: expected const {schema['const']!r}")
    if "enum" in schema and instance not in schema["enum"]:
        errors.append(f"{path}: {instance!r} not in enum")
    if isinstance(instance, str) and "pattern" in schema and not re.search(schema["pattern"], instance):
        errors.append(f"{path}: string does not match {schema['pattern']}")
    if isinstance(instance, (int, float)) and not isinstance(instance, bool) and "minimum" in schema and instance < schema["minimum"]:
        errors.append(f"{path}: below minimum {schema['minimum']}")
    if isinstance(instance, list):
        if "minItems" in schema and len(instance) < schema["minItems"]:
            errors.append(f"{path}: fewer than minItems {schema['minItems']}")
        if schema.get("uniqueItems") and len({canonical(item) for item in instance}) != len(instance):
            errors.append(f"{path}: items are not unique")
        if "items" in schema:
            for index, item in enumerate(instance):
                validate(item, schema["items"], root, f"{path}[{index}]", errors)
    if isinstance(instance, dict):
        for name in schema.get("required", []):
            if name not in instance:
                errors.append(f"{path}: required property {name!r} is missing")
        properties = schema.get("properties", {})
        if schema.get("additionalProperties") is False:
            for name in instance:
                if name not in properties:
                    errors.append(f"{path}: unexpected property {name!r}")
        for name, child in instance.items():
            if name in properties:
                validate(child, properties[name], root, f"{path}.{name}", errors)
    return errors


def schema_checks(task):
    task_dir = ROOT / ".tasks" / "review" / task
    schema = json.loads((task_dir / "data-contracts.schema.json").read_text(encoding="utf-8"))
    example = json.loads((task_dir / "data-examples.json").read_text(encoding="utf-8"))
    positive_errors = validate(example, schema, schema)
    missing = copy.deepcopy(example)
    # Deterministic negative probes: remove a known required identity field and add an unknown field.
    identity_field = {"EAAGP-001": "id", "EAAGP-002": "id", "EAAGP-003": "kind"}[task]
    first_key = next(iter(missing))
    del missing[first_key][identity_field]
    missing_errors = validate(missing, schema, schema)
    extra = copy.deepcopy(example)
    extra[first_key]["unexpectedField"] = True
    extra_errors = validate(extra, schema, schema)
    semantic_errors = []
    d = lambda value: "sha256:" + hashlib.sha256(canonical(value)).hexdigest()
    if task == "EAAGP-001":
        if example["assetVersion"]["contentDigest"] != d(example["assetVersion"]["frozenContent"]):
            semantic_errors.append("assetVersion.contentDigest does not match frozenContent")
        if example["variant"]["parentDigest"] != example["assetVersion"]["contentDigest"]:
            semantic_errors.append("variant.parentDigest does not match parent version")
        impact = example["impactAnalysis"]
        if impact["safeToProceed"] == (impact["partial"] or impact["truncated"]):
            semantic_errors.append("impact safety conflicts with partial/truncated")
    elif task == "EAAGP-002":
        manifest = copy.deepcopy(example["artifactManifest"])
        supplied_content = manifest.pop("contentDigest")
        manifest["files"] = sorted(manifest["files"], key=lambda item: item["path"])
        computed_content = d(manifest)
        if supplied_content != computed_content:
            semantic_errors.append("artifactManifest.contentDigest is inconsistent")
        evaluation = example["evaluationRun"]
        if evaluation["contentDigest"] != computed_content:
            semantic_errors.append("evaluationRun.contentDigest does not match manifest")
        binding = d({"artifactId": evaluation["artifactId"], "contentDigest": computed_content,
                     "datasetDigest": evaluation["datasetDigest"], "gateDigest": evaluation["gateDigest"],
                     "runtimeVersion": evaluation["runtimeVersion"], "baselineDigest": None})
        if evaluation["evaluationBindingDigest"] != binding:
            semantic_errors.append("evaluationBindingDigest is inconsistent")
        release = example["packageRelease"]
        if release["contentDigest"] != computed_content or release["evaluationBindingDigest"] != binding:
            semantic_errors.append("packageRelease bindings are inconsistent")
        target = example["releaseTarget"]
        if target["desiredDigest"] != computed_content or target["observedDigest"] != computed_content:
            semantic_errors.append("releaseTarget digest does not match artifact")
        # C-03 两阶段投影：CONSUME_PENDING 必须没有任何未核实的 Execution/receipt，CONSUMED 必须有核实过的 receipt。
        round_projection = example["approvalRound"]
        execution = example["actionExecution"]
        if round_projection["status"] == "CONSUME_PENDING":
            if round_projection["secActionExecutionId"] is not None:
                semantic_errors.append("approvalRound CONSUME_PENDING exposed secActionExecutionId")
            if execution["state"] == "SUCCEEDED" or execution["businessReceiptDigest"]:
                semantic_errors.append("approvalRound CONSUME_PENDING conflicts with a verified receipt")
        elif round_projection["status"] == "CONSUMED":
            if (round_projection["secActionExecutionId"] != execution["id"]
                    or execution["state"] != "SUCCEEDED" or not execution["businessReceiptDigest"]):
                semantic_errors.append("approvalRound CONSUMED without a verified receipt")
    else:
        approval = example["approvalRequest"]
        if approval["payloadHash"] != d(approval["canonicalPayload"]):
            semantic_errors.append("approvalRequest.payloadHash is inconsistent")
        event = copy.deepcopy(example["auditEvent"])
        supplied_event_hash = event.pop("eventHash")
        if supplied_event_hash != d(event):
            semantic_errors.append("auditEvent.eventHash is inconsistent")
        if event["payloadHash"] != approval["payloadHash"]:
            semantic_errors.append("auditEvent and approval payload hashes differ")
        lease = example["offlineLease"]
        if lease["usedRuns"] > lease["maxRuns"] or lease["riskCeiling"] == "R3" or "*" in lease["allowedActions"]:
            semantic_errors.append("offlineLease violates quota/risk/action constraints")
        # C-03 两阶段投影：SEC Request 已消费而业务 receipt 未核实，Round 只能是 CONSUME_PENDING。
        round_projection = example["rbrApprovalRound"]
        execution = example["actionExecution"]
        if round_projection["status"] == "CONSUME_PENDING":
            if execution["state"] == "SUCCEEDED" or execution["businessReceiptDigest"]:
                semantic_errors.append("rbrApprovalRound CONSUME_PENDING conflicts with a verified receipt")
        elif round_projection["status"] == "CONSUMED":
            if execution["state"] != "SUCCEEDED" or not execution["businessReceiptDigest"]:
                semantic_errors.append("rbrApprovalRound CONSUMED without a verified receipt")
    checks = [
        {"id": "SCHEMA-POSITIVE", "status": "PASS" if not positive_errors else "FAIL", "details": positive_errors or "正例符合 JSON Schema"},
        {"id": "SCHEMA-NEG-REQUIRED", "status": "PASS" if missing_errors else "FAIL", "details": missing_errors or "缺少必填字段未被识别"},
        {"id": "SCHEMA-NEG-ADDITIONAL", "status": "PASS" if extra_errors else "FAIL", "details": extra_errors or "未知字段未被识别"},
        {"id": "SCHEMA-SEMANTIC", "status": "PASS" if not semantic_errors else "FAIL", "details": semantic_errors or "示例 digest、跨对象绑定和业务不变量一致"},
    ]
    return checks


def run_domain(task):
    started = time.perf_counter()
    now = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    module = __import__(MODULES[task])
    schema_results = schema_checks(task)
    scenario_results = []
    for scenario_id, title, function in module.SCENARIOS:
        try:
            details = function()
            scenario_results.append({"id": scenario_id, "title": title, "status": "PASS", "actual": details})
        except Exception as error:  # report every scenario instead of stopping at first failure
            scenario_results.append({"id": scenario_id, "title": title, "status": "FAIL", "actual": f"{type(error).__name__}: {error}"})
    all_results = schema_results + scenario_results
    passed = all(item["status"] == "PASS" for item in all_results)
    command = f"python .tasks/review/validation/run_validation.py --domain {task}"
    scripts = {}
    for name in ("common.py", "run_validation.py", f"{MODULES[task]}.py"):
        scripts[name] = hashlib.sha256((HERE / name).read_bytes()).hexdigest()
    payload = {
        "schemaVersion": "eaagp-design-e0-result-v1",
        "taskId": task,
        "domain": NAMES[task],
        "evidenceLevel": "DESIGN-E0",
        "executedAt": now,
        "durationMs": round((time.perf_counter() - started) * 1000, 3),
        "workingDirectory": str(ROOT),
        "command": command,
        "python": platform.python_version(),
        "scriptSha256": scripts,
        "overallStatus": "PASS" if passed else "FAIL",
        "schemaChecks": schema_results,
        "scenarioCount": len(scenario_results),
        "scenarioPassed": sum(item["status"] == "PASS" for item in scenario_results),
        "scenarios": scenario_results,
        "notRun": ["production source tests", "PostgreSQL and migration", "Fastify/API integration", "browser interaction", "DSH/multi-node/connector", "enterprise WeCom/CA/external business", "independent QA", "Human design acceptance"],
        "boundary": "Deterministic JSON Schema and reference-model checks only. This is not an implementation or production acceptance result.",
    }
    result_dir = HERE / "results"
    result_dir.mkdir(exist_ok=True)
    (result_dir / f"{task}.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    lines = [
        f"# {NAMES[task]}核心场景验证报告", "",
        f"- 任务：`{task}`", f"- 实际执行时间：{now}",
        f"- 证据级别：**DESIGN-E0（目标契约参考模型，不是生产实现测试）**",
        f"- 执行命令：`{command}`", f"- 总体结果：**{payload['overallStatus']}**",
        f"- 场景结果：{payload['scenarioPassed']}/{payload['scenarioCount']} PASS",
        f"- 结构化原始结果：[{task}.json](../validation/results/{task}.json)", "",
        "## 1. JSON Schema 检查", "",
        "| 检查 | 结果 | 实际输出 |", "|---|---|---|",
    ]
    for item in schema_results:
        details = item["details"] if isinstance(item["details"], str) else "；".join(item["details"])
        lines.append(f"| {item['id']} | {item['status']} | {details} |")
    lines += ["", "## 2. 核心场景实际结果", "", "| 场景 | 验证内容 | 结果 | 实际断言摘要 |", "|---|---|---|---|"]
    for item in scenario_results:
        lines.append(f"| {item['id']} | {item['title']} | {item['status']} | {item['actual']} |")
    lines += ["", "## 3. 证据边界", "",
              "本报告由上述命令实际生成，断言针对本任务目录中的 JSON 示例和 `validation/` 中的目标契约参考模型。它可以帮助评审者反证设计规则，但不连接现有数据库、API、浏览器、节点或外部系统。", "",
              "以下均为 **NOT RUN**：生产源码测试、PostgreSQL／Migration、Fastify／API 集成、浏览器交互、真实 DSH／多节点／Connector、企业微信／企业 CA／真实业务系统、独立 QA 和 Human 目标设计验收。", "",
              "因此，即使本报告全部为 PASS，任务也只能保持 `REVIEW`，不得据此标记 `INTEGRATION`、`ACCEPTED` 或生产就绪。", ""]
    (ROOT / ".tasks" / "review" / task / "scenario-validation-report.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"{task}: schema={sum(i['status']=='PASS' for i in schema_results)}/{len(schema_results)} scenarios={payload['scenarioPassed']}/{payload['scenarioCount']} overall={payload['overallStatus']}")
    for item in scenario_results:
        print(f"  {item['status']} {item['id']} {item['title']} — {item['actual']}")
    return passed


def main():
    parser = argparse.ArgumentParser(description="Run EAAGP DESIGN-E0 contract checks; no production services are contacted.")
    parser.add_argument("--domain", choices=[*MODULES, "all"], required=True)
    args = parser.parse_args()
    tasks = list(MODULES) if args.domain == "all" else [args.domain]
    passed = all(run_domain(task) for task in tasks)
    raise SystemExit(0 if passed else 1)


if __name__ == "__main__":
    main()
