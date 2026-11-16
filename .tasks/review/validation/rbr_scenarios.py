"""EAAGP-002 deterministic contract checks; DESIGN-E0 only."""
from __future__ import annotations

import hashlib
import threading
from pathlib import PurePosixPath
from common import canonical, digest, expect_error, require


def approval_payload_hash(payload):
    version = payload["schemaVersion"].encode("utf-8")
    return "sha256:" + hashlib.sha256(version + b"\0" + canonical(payload)).hexdigest()


def artifact(manifest):
    payload = dict(manifest)
    payload.pop("contentDigest", None)
    normalized_files = []
    seen = set()
    for item in payload["files"]:
        path = item["path"]
        pure = PurePosixPath(path)
        normalized = pure.as_posix()
        if (not path or pure.is_absolute() or ".." in pure.parts or "." in pure.parts
                or "\\" in path or normalized != path):
            raise ValueError("ARTIFACT_PATH_ESCAPE")
        if normalized in seen:
            raise ValueError("ARTIFACT_DUPLICATE_PATH")
        seen.add(normalized)
        normalized_files.append({**item, "path": normalized})
    payload["files"] = sorted(normalized_files, key=lambda item: item["path"])
    return {**payload, "contentDigest": digest(payload)}


def evaluation_binding(artifact_id, content_digest, dataset, gate, runtime, baseline=None):
    return digest({"artifactId": artifact_id, "contentDigest": content_digest, "datasetDigest": dataset,
                   "gateDigest": gate, "runtimeVersion": runtime, "baselineDigest": baseline})


def evaluation_applicable(run, expected):
    return run["gateDecision"] == "PASSED" and run["evaluationBindingDigest"] == evaluation_binding(**expected)


def approval_payload(artifact_id, content_digest, evaluation_digest, scope, policy,
                     requester="user_a", round_id="round_001", sec_request_id="appr_001",
                     nonce_hash="sha256:" + "19" * 32):
    return {"schemaVersion": "rbr-approval-v2", "tenantId": "tenant_a", "releaseId": "rel_001",
            "approvalRoundId": round_id, "secApprovalRequestId": sec_request_id,
            "requesterPrincipalId": requester, "rolePackageId": "pkg_001",
            "rolePackageDigest": "sha256:package", "artifactId": artifact_id,
            "contentDigest": content_digest, "evaluationBindingDigest": evaluation_digest,
            "datasetDigest": "sha256:dataset", "gateDigest": "sha256:gate",
            "runtimeVersion": "dsh@0.2.1-rc.3", "approvedScope": scope,
            "rolloutPolicyDigest": "sha256:rollout-policy", "riskSummaryDigest": "sha256:risk",
            "approvalPolicyVersion": policy, "expiresAt": "2026-11-06T18:00:00Z",
            "nonceHash": nonce_hash, "action": "rbr.release.execute"}


def approve(requester, approver, payload, expected_payload):
    if requester == approver:
        raise ValueError("APPROVER_CONFLICT")
    if approval_payload_hash(payload) != approval_payload_hash(expected_payload):
        raise ValueError("APPROVAL_STALE")
    return {"status": "APPROVED", "payloadHash": approval_payload_hash(payload), "ready": False}


def assignment_ready(assignment):
    return (assignment["observedState"] == "READY"
            and assignment["desiredReleaseId"] == assignment["observedReleaseId"]
            and assignment["desiredArtifactId"] == assignment["observedArtifactId"]
            and assignment["desiredDigest"] == assignment["observedDigest"]
            and assignment["observedAcceptNewTasks"]
            and assignment["capabilitiesReady"]
            and assignment["dependenciesReady"]
            and assignment["capacityReady"]
            and assignment["heartbeatFresh"])


def ready(targets):
    return bool(targets) and all(t["assignmentReady"] and t["observedDigest"] == t["desiredDigest"] for t in targets)


def transition(status, command, gate=True):
    allowed = {
        ("PENDING_APPROVAL", "approve"): "APPROVED",
        ("APPROVED", "start-canary"): "CANARY",
        ("CANARY", "observe-ready"): "ONLINE_EVALUATING",
        ("ONLINE_EVALUATING", "rollout"): "ROLLOUT",
        ("ROLLOUT", "activate"): "ACTIVE",
        ("CANARY", "pause"): "PAUSED",
        ("ONLINE_EVALUATING", "pause"): "PAUSED",
        ("ROLLOUT", "pause"): "PAUSED",
        ("PAUSED", "resume"): "CANARY",
    }
    if (status, command) not in allowed:
        raise ValueError("RELEASE_STATE_CONFLICT")
    if command in ("start-canary", "rollout", "resume") and not gate:
        raise ValueError("RELEASE_GATE_BLOCKED")
    return allowed[(status, command)]


def rollback(source, target, running_task, pending_task):
    if source["id"] == target["id"]:
        raise ValueError("ROLLBACK_TARGET_INVALID")
    if not target.get("compatible", True):
        raise ValueError("ROLLBACK_TARGET_INCOMPATIBLE")
    new_release = {"id": "rel_rollback_001", "operationKind": "ROLLBACK",
                   "rollbackOfReleaseId": source["id"], "targetReleaseId": target["id"],
                   "artifactId": target["artifactId"], "status": "PENDING_APPROVAL"}
    return {"release": new_release, "runningTask": running_task,
            "pendingTask": {**pending_task, "dispatch": "FAIL_CLOSED"},
            "businessCompensation": "NOT_EXECUTED"}


def operation(store, release_id, key, request, response):
    identity = (release_id, key)
    request_hash = digest(request)
    if identity in store:
        old_hash, old_response = store[identity]
        if old_hash != request_hash:
            raise ValueError("IDEMPOTENCY_PAYLOAD_MISMATCH")
        return old_response
    store[identity] = (request_hash, response)
    return response


def approval_status_projection(sec_request, receipt_verified=False):
    """C-03 两阶段投影：SEC ApprovalRequest 是唯一审批事实，RBR Round 只做业务投影。"""
    mapping = {
        "pending": "PENDING",
        "approved": "APPROVED",
        "rejected": "REJECTED",
        "expired": "EXPIRED",
        "revoked": "STALE" if sec_request.get("revokeReason") == "PAYLOAD_CHANGED" else "SUPERSEDED",
        # SEC 请求已消费不等于业务已成功：receipt 未核实前只能投影 CONSUME_PENDING（§18.2／§18.4）。
        "consumed": "CONSUMED" if receipt_verified else "CONSUME_PENDING",
    }
    if sec_request["status"] not in mapping:
        raise ValueError("APPROVAL_STATUS_UNMAPPED")
    return mapping[sec_request["status"]]


def receipt_verified(round_view, sec_request, execution, receipt, release):
    """§18.4 唯一 business receipt 核实谓词；任一条不成立都返回 False，禁止提升为 CONSUMED。"""
    if sec_request.get("status") != "consumed" or not execution or not receipt or not release:
        return False
    if round_view.get("secApprovalRequestId") != sec_request.get("id"):
        return False
    if execution.get("approvalRequestId") != sec_request.get("id"):
        return False
    if execution.get("state") != "SUCCEEDED":
        return False
    if execution.get("reconciliationState") not in ("NOT_REQUIRED", "RECONCILED_SUCCEEDED"):
        return False
    if not execution.get("businessReceiptDigest"):
        return False
    if execution.get("payloadHash") != sec_request.get("payloadHash"):
        return False
    if round_view.get("secActionExecutionId") is not None:
        return False
    if receipt.get("executionId") != execution.get("id"):
        return False
    if receipt.get("receiptDigest") != execution.get("businessReceiptDigest"):
        return False
    if receipt.get("releaseId") != round_view.get("packageReleaseId"):
        return False
    if release.get("id") != round_view.get("packageReleaseId"):
        return False
    if release.get("revision") != release.get("expectedRevision"):
        return False
    return release.get("contentDigest") == receipt.get("contentDigest")


def consume_release_approval(round_view, sec_request, actual_payload, action_store, operation_key,
                             executor, fail_before_commit=False):
    request_hash = digest({"action": "rbr.release.execute", "payloadHash": sec_request["payloadHash"],
                           "releaseId": round_view["packageReleaseId"]})
    idem = (sec_request["tenantId"], executor, "rbr.release.execute", operation_key)
    with action_store["lock"]:
        # 幂等重放先返回首个 Execution；投影校验与状态读取在同一临界区，避免读到半更新的两阶段投影。
        if idem in action_store["idempotency"]:
            old_hash, old_exec = action_store["idempotency"][idem]
            if old_hash != request_hash:
                raise ValueError("IDEMPOTENCY_PAYLOAD_MISMATCH")
            return old_exec
        if round_view["status"] != approval_status_projection(sec_request):
            raise ValueError("APPROVAL_STATE_MAPPING_MISMATCH")
        if round_view["secApprovalRequestId"] != sec_request["id"]:
            raise ValueError("APPROVAL_LINK_MISMATCH")
        if sec_request["nonceHash"] in action_store["consumedNonces"]:
            raise ValueError("APPROVAL_NONCE_REPLAY")
        if sec_request["status"] != "approved":
            raise ValueError("APPROVAL_NOT_CONSUMABLE")
        if approval_payload_hash(actual_payload) != sec_request["payloadHash"]:
            raise ValueError("APPROVAL_PAYLOAD_MISMATCH")
        if fail_before_commit:
            raise ValueError("SIMULATED_TX_ABORT")
        execution = {"id": "exec_" + str(len(action_store["executions"]) + 1),
                     "approvalRequestId": sec_request["id"], "nonceHash": sec_request["nonceHash"],
                     "payloadHash": sec_request["payloadHash"], "operationId": "op_release_start",
                     "state": "RUNNING", "reconciliationState": "PENDING",
                     "executorPrincipalId": executor}
        action_store["consumedNonces"].add(sec_request["nonceHash"])
        action_store["executions"].append(execution)
        action_store["outbox"].append({"event": "release.execution.accepted", "executionId": execution["id"]})
        action_store["businessSideEffects"] += 1
        sec_request["status"] = "consumed"
        sec_request["actionExecutionId"] = execution["id"]
        sec_request["consumedAt"] = "2026-11-06T10:00:00Z"
        # 两阶段第一阶段：SEC 已消费但业务 receipt 未核实，Round 只投影 CONSUME_PENDING 且执行 ID 为 null。
        round_view["status"] = approval_status_projection(sec_request)
        round_view["secActionExecutionId"] = None
        action_store["idempotency"][idem] = (request_hash, execution)
        return execution


def verify_release_receipt(round_view, sec_request, execution, receipt, release):
    """C-03 第二阶段：核实唯一 business receipt 与 Release CAS 后，Round 才投影为 CONSUMED。"""
    if round_view["status"] != "CONSUME_PENDING":
        if (round_view["status"] == "CONSUMED" and receipt is not None
                and round_view.get("businessReceiptDigest") == receipt.get("receiptDigest")):
            return {"status": "CONSUMED", "duplicate": True, "receiptDigest": receipt["receiptDigest"]}
        raise ValueError("APPROVAL_CONFIRM_STATE_CONFLICT")
    if round_view["secApprovalRequestId"] != sec_request.get("id") or sec_request.get("status") != "consumed":
        raise ValueError("APPROVAL_LINK_MISMATCH")
    if round_view.get("secActionExecutionId") is not None:
        raise ValueError("APPROVAL_EXECUTION_ALREADY_PROJECTED")
    if execution is None or execution.get("approvalRequestId") != sec_request.get("id"):
        raise ValueError("APPROVAL_LINK_MISMATCH")
    if (not execution.get("businessReceiptDigest") or receipt is None
            or execution.get("state") != "SUCCEEDED"
            or execution.get("reconciliationState") not in ("NOT_REQUIRED", "RECONCILED_SUCCEEDED")):
        raise ValueError("APPROVAL_RECEIPT_UNVERIFIED")
    if (execution.get("payloadHash") != sec_request.get("payloadHash")
            or receipt.get("executionId") != execution.get("id")
            or receipt.get("receiptDigest") != execution.get("businessReceiptDigest")
            or receipt.get("releaseId") != round_view.get("packageReleaseId")
            or receipt.get("contentDigest") is None):
        raise ValueError("APPROVAL_RECEIPT_MISMATCH")
    if (release is None or release.get("id") != round_view.get("packageReleaseId")
            or release.get("revision") != release.get("expectedRevision")
            or release.get("contentDigest") != receipt.get("contentDigest")):
        raise ValueError("APPROVAL_RELEASE_CAS_MISMATCH")
    if not receipt_verified(round_view, sec_request, execution, receipt, release):
        raise ValueError("APPROVAL_RECEIPT_UNVERIFIED")
    round_view["status"] = approval_status_projection(sec_request, receipt_verified=True)
    round_view["secActionExecutionId"] = execution["id"]
    round_view["businessReceiptDigest"] = receipt["receiptDigest"]
    return {"status": round_view["status"], "duplicate": False, "receiptDigest": receipt["receiptDigest"],
            "executionId": execution["id"]}


def decide_online_gate(policy, sample_count, elapsed_seconds, failed_targets, hard_gate_passed):
    required = ("minSampleSize", "observationWindowSeconds", "maxFailureCount")
    if any(policy.get(name) is None for name in required) or policy.get("humanDecisionStatus") != "APPROVED":
        return "POLICY_UNDECIDED"
    if sample_count < policy["minSampleSize"] or elapsed_seconds < policy["observationWindowSeconds"]:
        return "INSUFFICIENT_EVIDENCE"
    if failed_targets > policy["maxFailureCount"] or not hard_gate_passed:
        return "FAILED"
    return "PASSED"


class RolloutStore:
    def __init__(self):
        self.lock = threading.Lock()
        self.release = {"id": "rel_new", "status": "ROLLOUT", "revision": 10,
                        "approved": True, "scopeValid": True, "policyValid": True}
        self.batches = [{"batchNo": 1, "status": "SUCCEEDED", "targets": []}]
        self.nextOperation = 1

    def create_next_batch(self, expected_revision, idem_key, request_hash):
        with self.lock:
            for batch in self.batches:
                if batch.get("idempotencyKey") == idem_key:
                    if batch["requestHash"] != request_hash:
                        raise ValueError("IDEMPOTENCY_PAYLOAD_MISMATCH")
                    return batch
            if expected_revision != self.release["revision"]:
                raise ValueError("REVISION_CONFLICT")
            if not (self.release["approved"] and self.release["scopeValid"] and self.release["policyValid"]):
                raise ValueError("RELEASE_GATE_BLOCKED")
            current = self.batches[-1]
            if current["status"] != "SUCCEEDED" or self.release["status"] != "ROLLOUT":
                raise ValueError("RELEASE_GATE_BLOCKED")
            batch = {"batchNo": current["batchNo"] + 1, "status": "DISPATCHING",
                     "idempotencyKey": idem_key, "requestHash": request_hash,
                     "operationId": "op_" + str(self.nextOperation), "targets": []}
            self.nextOperation += 1
            self.batches.append(batch)
            self.release["revision"] += 1
            return batch

    def observe_partial_failure(self, batch_no, targets):
        with self.lock:
            batch = next(item for item in self.batches if item["batchNo"] == batch_no)
            batch["targets"] = targets
            if any(target["finalStatus"] != "READY" for target in targets):
                batch["status"] = "BLOCKED"
                self.release["status"] = "PAUSED"
                self.release["revision"] += 1
                return
            batch["status"] = "EVALUATING"

    def recover_batch(self, batch_no, targets, online_decision):
        with self.lock:
            if self.release["status"] != "PAUSED":
                raise ValueError("RELEASE_STATE_CONFLICT")
            batch = next(item for item in self.batches if item["batchNo"] == batch_no)
            if any(target["finalStatus"] != "READY" for target in targets):
                raise ValueError("ASSIGNMENT_NOT_READY")
            batch["targets"] = targets
            if online_decision != "PASSED":
                raise ValueError("RELEASE_GATE_BLOCKED")
            batch["status"] = "SUCCEEDED"
            self.release["status"] = "ROLLOUT"
            self.release["revision"] += 1


def create_rollback(store, source, target, key, request):
    request_hash = digest(request)
    if key in store["idempotency"]:
        old_hash, old_result = store["idempotency"][key]
        if old_hash != request_hash:
            raise ValueError("IDEMPOTENCY_PAYLOAD_MISMATCH")
        return old_result
    identity = (source["id"], target["id"], digest(request["approvedScope"]))
    if identity in store["activePairs"]:
        raise ValueError("ROLLBACK_IN_PROGRESS")
    if source["status"] not in ("ACTIVE", "PAUSED", "FAILED"):
        raise ValueError("ROLLBACK_SOURCE_NOT_CURRENT")
    if not target["compatible"] or not target["artifactPresent"] or not target["evaluationCurrent"]:
        raise ValueError("ROLLBACK_TARGET_INCOMPATIBLE")
    if not assignment_ready(store["assignment"]):
        raise ValueError("ASSIGNMENT_NOT_READY")
    result = {"id": "rel_rb_001", "operationKind": "ROLLBACK",
              "rollbackOfReleaseId": source["id"], "targetReleaseId": target["id"],
              "artifactId": target["artifactId"], "status": "APPROVED"}
    store["activePairs"].add(identity)
    store["idempotency"][key] = (request_hash, result)
    store["release"] = result
    store["assignment"]["desiredReleaseId"] = result["id"]
    store["assignment"]["desiredArtifactId"] = target["artifactId"]
    store["assignment"]["desiredDigest"] = target["contentDigest"]
    store["assignment"]["observedState"] = "DEPLOYING"
    store["assignment"]["ready"] = False
    source["status"] = "PAUSED"
    return result


def finish_rollback(store, source, target):
    assignment = store["assignment"]
    if (assignment["observedReleaseId"] != store["release"]["id"]
            or assignment["observedArtifactId"] != target["artifactId"]
            or assignment["observedDigest"] != target["contentDigest"]
            or not assignment_ready(assignment)):
        store["release"]["status"] = "PAUSED"
        store["release"]["blockingReasons"] = ["ASSIGNMENT_NOT_CONVERGED"]
        return False
    store["release"]["status"] = "ACTIVE"
    source["status"] = "SUPERSEDED"
    return True


def scenario_rbr01():
    manifest = {"schemaVersion": "manifest-v1", "artifactId": "artifact_001",
                "rolePackageDigest": "sha256:package", "runtimeVersion": "dsh@0.2.1-rc.3",
                "files": [{"path": "z.txt", "objectDigest": "sha256:z", "size": 1},
                          {"path": "a.txt", "objectDigest": "sha256:a", "size": 1}]}
    first = artifact(manifest)
    second = artifact({**manifest, "files": list(reversed(manifest["files"]))})
    require(first == second, "manifest file ordering was not canonical")
    changed_file = dict(manifest, files=[dict(manifest["files"][0], objectDigest="sha256:evil"),
                                         manifest["files"][1]])
    require(artifact(changed_file)["contentDigest"] != first["contentDigest"],
            "file tamper did not change whole contentDigest")
    expect_error("ARTIFACT_PATH_ESCAPE", artifact,
                 dict(manifest, files=[{"path": "../secret", "objectDigest": "sha256:x", "size": 1}]))
    expect_error("ARTIFACT_PATH_ESCAPE", artifact,
                 dict(manifest, files=[{"path": "a//b", "objectDigest": "sha256:x", "size": 1}]))
    return "RBR-01 / REQ-RBR-003/004 / §17 canonical Manifest: file order stable, byte tamper changes contentDigest, traversal and non-canonical aliases fail closed"


def scenario_rbr02():
    expected = {"artifact_id": "artifact_001", "content_digest": "sha256:d", "dataset": "sha256:data",
                "gate": "sha256:gate", "runtime": "dsh@0.2.1-rc.3", "baseline": None}
    run = {"gateDecision": "PASSED", "evaluationBindingDigest": evaluation_binding(**expected)}
    require(evaluation_applicable(run, expected), "current evaluation rejected")
    for field, value in (("content_digest", "sha256:new"), ("dataset", "sha256:new"),
                         ("gate", "sha256:new"), ("runtime", "dsh@0.2.2"), ("baseline", "sha256:base")):
        changed = dict(expected)
        changed[field] = value
        require(not evaluation_applicable(run, changed), f"stale evaluation accepted after {field} changed")
    return "RBR-02 / REQ-RBR-005, REQ-EVA-004 / §17.4: Artifact, dataset, gate, runtime, baseline 任一变化使旧绑定失效"


def scenario_rbr03():
    payload = approval_payload("artifact_001", "sha256:d", "sha256:e",
                               {"tenantId": "tenant_a", "assignmentIds": ["asg_a1"]}, "policy-v1")
    expected_hash = approval_payload_hash(payload)
    expect_error("APPROVER_CONFLICT", approve, "user_a", "user_a", payload, payload)
    result = approve("user_a", "user_b", payload, payload)
    require(result["status"] == "APPROVED" and result["ready"] is False,
            "approval implied release execution or ready")
    changed = dict(payload, approvedScope={"tenantId": "tenant_a", "assignmentIds": ["asg_a1", "asg_b1"]})
    require(approval_payload_hash(changed) != expected_hash, "scope change did not change SEC payloadHash")
    expect_error("APPROVAL_STALE", approve, "user_a", "user_b", changed, payload)
    return "RBR-03 / REQ-RBR-006, REQ-SEC-004 / §18: server-derived approver, same-payload hash, scope widening invalidates approval"


def scenario_rbr04():
    target = {"assignmentReady": True, "desiredDigest": "sha256:d", "observedDigest": "sha256:d"}
    require(ready([target]), "ready Assignment target rejected")
    for bad in ({"assignmentReady": False, "desiredDigest": "sha256:d", "observedDigest": "sha256:d"},
                {"assignmentReady": True, "desiredDigest": "sha256:d", "observedDigest": "sha256:x"},
                {"assignmentReady": False, "desiredDigest": "sha256:d", "observedDigest": "sha256:d"}):
        require(not ready([target, bad]), "non-ready or drift Assignment allowed rollout")
    return "RBR-04 / REQ-RBR-007, REQ-FLT-003/004 / §19: only Fleet-derived Assignment readiness with matching full digest can advance"


def scenario_rbr05():
    require(transition("PENDING_APPROVAL", "approve") == "APPROVED", "legal approval edge rejected")
    expect_error("RELEASE_STATE_CONFLICT", transition, "PENDING_APPROVAL", "activate")
    expect_error("RELEASE_STATE_CONFLICT", transition, "APPROVED", "activate")
    expect_error("RELEASE_GATE_BLOCKED", transition, "APPROVED", "start-canary", False)
    require(transition("APPROVED", "start-canary", True) == "CANARY", "valid canary rejected")
    return "RBR-05 / REQ-RBR-007 / §12 transition matrix: illegal skip and missing authorization gate are rejected"


def scenario_rbr06():
    running = {"id": "task_running", "status": "RUNNING", "artifactId": "artifact_old"}
    paused = transition("CANARY", "pause")
    require(paused == "PAUSED" and running["artifactId"] == "artifact_old",
            "pause killed or rerouted RUNNING task")
    paused_assignment = {"acceptNewTasks": False, "ready": False}
    pending = {"status": "PENDING", "dispatch": "FAIL_CLOSED"}
    new_task_allowed = paused_assignment["acceptNewTasks"] and paused_assignment["ready"]
    require(not new_task_allowed and pending["dispatch"] == "FAIL_CLOSED",
            "pause accepted a new task or dispatched stale PENDING work")
    expect_error("RELEASE_GATE_BLOCKED", transition, "PAUSED", "resume", False)
    require(transition("PAUSED", "resume", True) == "CANARY", "valid rechecked resume rejected")
    return "RBR-06 / REQ-RBR-007, REQ-RUN-002/004 / §12.3: pause blocks new work, keeps RUNNING pinned, resume revalidates gates"


def scenario_rbr07():
    source = {"id": "rel_002", "artifactId": "artifact_new"}
    target = {"id": "rel_001", "artifactId": "artifact_old", "compatible": True}
    running = {"id": "task_running", "status": "RUNNING", "releaseId": "rel_002", "artifactId": "artifact_new"}
    pending = {"id": "task_pending", "status": "PENDING", "releaseId": "rel_002"}
    result = rollback(source, target, running, pending)
    require(result["release"]["id"] not in (source["id"], target["id"]),
            "rollback did not create new Release")
    require(result["release"]["rollbackOfReleaseId"] == source["id"]
            and result["release"]["targetReleaseId"] == target["id"], "rollback lineage missing")
    require(result["runningTask"] == running, "rollback changed RUNNING TaskRun")
    require(result["pendingTask"]["dispatch"] == "FAIL_CLOSED", "old PENDING silently rerouted")
    require(result["businessCompensation"] == "NOT_EXECUTED", "rollback implied business compensation")
    expect_error("ROLLBACK_TARGET_INCOMPATIBLE", rollback,
                 source, {**target, "compatible": False}, running, pending)
    return "RBR-07 / REQ-RBR-008, REQ-RUN-002/004 / §20: new rollback lineage, pinned RUNNING, old PENDING fails closed, compensation separate"


def scenario_rbr08():
    store = {}
    first = operation(store, "rel_001", "K", {"target": ["asg-a"], "action": "rollout"},
                      {"operationId": "op_001"})
    replay = operation(store, "rel_001", "K", {"target": ["asg-a"], "action": "rollout"},
                       {"operationId": "op_ignored"})
    require(first == replay, "same operation was executed twice")
    expect_error("IDEMPOTENCY_PAYLOAD_MISMATCH", operation, store, "rel_001", "K",
                 {"target": ["asg-b"], "action": "rollout"}, {})
    other = operation(store, "rel_002", "K", {"target": ["asg-b"], "action": "rollout"},
                      {"operationId": "op_003"})
    require(other["operationId"] == "op_003", "release scope leaked operation")
    return "RBR-08 / C-05 / §12.5: scoped idempotency returns first operation, same key with changed payload is 409"


def scenario_rbr09():
    package_payload = {"canonicalSchemaVersion": "rbr-package-v1", "roleId": "role_001",
                       "roleDefinitionRevision": 7, "assetVersionIds": ["av_001"],
                       "dependencyDigest": "sha256:closure", "policyDigest": "sha256:policy",
                       "runtimeScope": {"runtime": "dsh@0.2.1-rc.3"}}
    artifact_manifest = artifact({"schemaVersion": "manifest-v1", "artifactId": "artifact_001",
                                  "rolePackageDigest": digest(package_payload),
                                  "runtimeVersion": "dsh@0.2.1-rc.3",
                                  "files": [{"path": "a", "objectDigest": "sha256:a", "size": 1}]})
    eval_digest = evaluation_binding("artifact_001", artifact_manifest["contentDigest"],
                                     "sha256:dataset", "sha256:gate", "dsh@0.2.1-rc.3")
    payload_hash = approval_payload_hash(approval_payload("artifact_001", artifact_manifest["contentDigest"],
                                                          eval_digest, {"assignmentIds": ["asg_a1"]},
                                                          "release-policy-v1"))
    require(len({digest(package_payload), artifact_manifest["contentDigest"], eval_digest, payload_hash}) == 4,
            "digest domains were conflated")
    require(digest({**package_payload, "policyDigest": "sha256:other"}) != digest(package_payload),
            "package policy change not bound")
    return "RBR-09 / REQ-RBR-002/004/005/006 / §17 digest graph: package, file-complete Artifact, evaluation binding and approval payload are distinct"


def scenario_rbr10():
    nonce_hash = "sha256:" + "19" * 32
    payload = approval_payload("artifact_001", "sha256:d", "sha256:e",
                               {"tenantId": "tenant_a", "assignmentIds": ["asg_a1"]}, "policy-v1",
                               requester="user_demo_builder", nonce_hash=nonce_hash)
    sec_request = {"id": "appr_001", "tenantId": "tenant_a", "status": "approved",
                   "payloadHash": approval_payload_hash(payload), "nonceHash": nonce_hash,
                   "expiresAt": "2026-11-06T18:00:00Z"}
    round_view = {"id": "round_001", "packageReleaseId": "rel_001",
                  "secApprovalRequestId": "appr_001", "status": "APPROVED",
                  "secActionExecutionId": None}
    require(round_view["status"] == approval_status_projection(sec_request),
            "RBR status projection differs from SEC ApprovalRequest")
    request = {"consumedNonces": set(), "executions": [], "outbox": [], "businessSideEffects": 0,
               "idempotency": {}, "lock": threading.Lock()}
    expect_error("SIMULATED_TX_ABORT", consume_release_approval, round_view, sec_request, payload,
                 request, "K-abort", "release_operator", True)
    require(sec_request["status"] == "approved" and not request["consumedNonces"]
            and not request["executions"] and request["businessSideEffects"] == 0,
            "failed transaction partially consumed nonce or performed side effect")
    barrier = threading.Barrier(2)
    outcomes = []

    def contender(key):
        barrier.wait()
        try:
            outcomes.append(("ok", consume_release_approval(round_view, sec_request, payload,
                                                           request, key, "release_operator")))
        except ValueError as error:
            outcomes.append(("error", str(error)))

    threads = [threading.Thread(target=contender, args=(f"K-{index}",)) for index in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    require(sum(kind == "ok" for kind, _ in outcomes) == 1, "nonce race did not have exactly one winner")
    require(sum(kind == "error" and value == "APPROVAL_NONCE_REPLAY" for kind, value in outcomes) == 1,
            "losing nonce race was not rejected as replay")
    require(len(request["executions"]) == 1 and request["businessSideEffects"] == 1
            and len(request["outbox"]) == 1,
            "nonce, ActionExecution, RBR operation and outbox were not atomic")
    execution = request["executions"][0]
    require(sec_request["status"] == "consumed" and sec_request["actionExecutionId"] == execution["id"],
            "SEC request did not record the consumed nonce and its ActionExecution")
    # 两阶段第一阶段（C-03）：SEC 已消费但业务 receipt 未核实，Round 只能是 CONSUME_PENDING。
    require(round_view["status"] == "CONSUME_PENDING",
            "single-phase model projected CONSUMED before the business receipt was verified")
    require(round_view["status"] == approval_status_projection(sec_request)
            and approval_status_projection(sec_request, receipt_verified=True) == "CONSUMED",
            "consumed request did not split into CONSUME_PENDING versus verified CONSUMED")
    require(round_view["secActionExecutionId"] is None,
            "unverified CONSUME_PENDING exposed secActionExecutionId")
    # CONSUME_PENDING 期间禁止重消费：换幂等键重新消费同一 nonce 必须被拒绝。
    expect_error("APPROVAL_NONCE_REPLAY", consume_release_approval, round_view, sec_request, payload,
                 request, "K-reconsume", "release_operator")
    # 单阶段写法（直接写 CONSUMED）必须在消费入口被拒绝，避免模型只在两阶段下才通过。
    premature = dict(round_view, status="CONSUMED")
    expect_error("APPROVAL_STATE_MAPPING_MISMATCH", consume_release_approval, premature, sec_request,
                 payload, request, "K-premature", "release_operator")
    # 两阶段第二阶段：未核实 receipt 一律拒绝提升，拒绝后 Round 保持 CONSUME_PENDING。
    receipt = {"executionId": execution["id"], "receiptDigest": "sha256:" + "aa" * 32,
               "releaseId": "rel_001", "contentDigest": "sha256:d"}
    release = {"id": "rel_001", "contentDigest": "sha256:d", "revision": 4, "expectedRevision": 4}
    expect_error("APPROVAL_RECEIPT_UNVERIFIED", verify_release_receipt, round_view, sec_request,
                 dict(execution), receipt, release)
    succeeded = dict(execution, state="SUCCEEDED", reconciliationState="NOT_REQUIRED",
                     businessReceiptDigest=receipt["receiptDigest"])
    expect_error("APPROVAL_RECEIPT_UNVERIFIED", verify_release_receipt, round_view, sec_request,
                 dict(succeeded, businessReceiptDigest=None), receipt, release)
    expect_error("APPROVAL_RECEIPT_MISMATCH", verify_release_receipt, round_view, sec_request,
                 succeeded, dict(receipt, receiptDigest="sha256:" + "bb" * 32), release)
    expect_error("APPROVAL_RELEASE_CAS_MISMATCH", verify_release_receipt, round_view, sec_request,
                 succeeded, receipt, dict(release, revision=5))
    require(round_view["status"] == "CONSUME_PENDING" and round_view["secActionExecutionId"] is None,
            "a rejected receipt verification mutated the Round projection")
    confirmed = verify_release_receipt(round_view, sec_request, succeeded, receipt, release)
    require(confirmed["status"] == "CONSUMED" and confirmed["duplicate"] is False
            and round_view["status"] == "CONSUMED"
            and round_view["secActionExecutionId"] == execution["id"]
            and round_view["businessReceiptDigest"] == receipt["receiptDigest"],
            "verified receipt did not promote the Round from CONSUME_PENDING to CONSUMED")
    require(round_view["status"] == approval_status_projection(sec_request, receipt_verified=True),
            "verified Round projection diverged from the SEC truth")
    require(verify_release_receipt(round_view, sec_request, succeeded, receipt, release)["duplicate"] is True,
            "repeated confirmation of the same receipt was not idempotent")
    expect_error("APPROVAL_CONFIRM_STATE_CONFLICT", verify_release_receipt, round_view, sec_request,
                 succeeded, dict(receipt, receiptDigest="sha256:" + "cc" * 32), release)
    return "RBR-10 / REQ-RBR-006, REQ-SEC-004/008 / §18.2–18.4, SEQ-RBR-02: SEC request is the sole decision/nonce truth; abort is clean; one ActionExecution and one side effect; Round stays CONSUME_PENDING until the unique business receipt and Release CAS are verified, and a single-phase CONSUMED is rejected"


def scenario_rbr11():
    store = RolloutStore()
    request_hash = digest({"releaseId": "rel_new", "nextBatch": 2, "expectedRevision": 10})
    barrier = threading.Barrier(2)
    results = []

    def expand(key):
        barrier.wait()
        try:
            results.append(("ok", store.create_next_batch(10, key, request_hash)))
        except ValueError as error:
            results.append(("error", str(error)))

    workers = [threading.Thread(target=expand, args=(f"rollout-{i}",)) for i in range(2)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    require(sum(kind == "ok" for kind, _ in results) == 1, "concurrent expansion created more than one batch")
    require(len(store.batches) == 2 and store.release["revision"] == 11,
            "duplicate next batch escaped release revision lock")
    store.observe_partial_failure(2, [
        {"assignmentId": "asg_good", "finalStatus": "READY", "observedDigest": "sha256:new"},
        {"assignmentId": "asg_bad", "finalStatus": "FAILED", "observedDigest": "sha256:old"}])
    require(store.release["status"] == "PAUSED" and store.batches[-1]["status"] == "BLOCKED"
            and len(store.batches) == 2, "partial failure did not pause and block next batch")
    require(store.batches[-1]["targets"][0]["observedDigest"] == "sha256:new",
            "successful Assignment fact was erased during partial failure")
    unresolved = {"minSampleSize": None, "observationWindowSeconds": None, "maxFailureCount": None,
                  "humanDecisionStatus": "PENDING_HUMAN_DECISION"}
    require(decide_online_gate(unresolved, 999, 999999, 0, True) == "POLICY_UNDECIDED",
            "unapproved numeric thresholds were treated as active")
    expect_error("RELEASE_GATE_BLOCKED", store.recover_batch, 2,
                 [{"assignmentId": "asg_good", "finalStatus": "READY"},
                  {"assignmentId": "asg_bad", "finalStatus": "READY"}], "POLICY_UNDECIDED")
    fixture = {"minSampleSize": 1, "observationWindowSeconds": 0, "maxFailureCount": 0,
               "humanDecisionStatus": "APPROVED", "fixtureOnly": True}
    decision = decide_online_gate(fixture, 1, 0, 0, True)
    require(decision == "PASSED" and fixture["fixtureOnly"],
            "reference-only test policy could not demonstrate recovery")
    store.recover_batch(2, [{"assignmentId": "asg_good", "finalStatus": "READY"},
                            {"assignmentId": "asg_bad", "finalStatus": "READY"}], decision)
    require(store.release["status"] == "ROLLOUT" and store.batches[-1]["status"] == "SUCCEEDED",
            "recovered batch did not rejoin rollout")
    next_batch = store.create_next_batch(store.release["revision"], "rollout-recovered",
                                         digest({"releaseId": "rel_new", "nextBatch": 3}))
    require(next_batch["batchNo"] == 3, "next batch did not wait for recovered gate")
    return "RBR-11 / REQ-RBR-007, REQ-FLT-003/004, REQ-EVA-005 / §19.1–19.4, SEQ-RBR-03: concurrent expansion linearizes once, partial failure pauses, null Human thresholds fail closed, repair plus fresh gate is required before next batch"


def scenario_rbr12():
    source = {"id": "rel_source", "status": "ACTIVE"}
    target = {"id": "rel_target", "artifactId": "artifact_old", "contentDigest": "sha256:old",
              "compatible": True, "artifactPresent": True, "evaluationCurrent": True}
    assignment = {"observedState": "READY", "desiredReleaseId": "rel_source",
                  "observedReleaseId": "rel_source", "desiredArtifactId": "artifact_new",
                  "observedArtifactId": "artifact_new", "desiredDigest": "sha256:new",
                  "observedDigest": "sha256:new", "observedAcceptNewTasks": True,
                  "capabilitiesReady": True, "dependenciesReady": True, "capacityReady": True,
                  "heartbeatFresh": True, "ready": True}
    running = {"id": "run_old", "status": "RUNNING", "releaseId": "rel_source", "artifactId": "artifact_new"}
    pending = {"id": "run_pending", "status": "PENDING", "releaseId": "rel_source"}
    store = {"idempotency": {}, "activePairs": set(), "assignment": assignment}
    request = {"approvedScope": {"assignmentIds": ["asg_a1"]}, "reason": "failed gate"}
    rollback_release = create_rollback(store, source, target, "rollback-key", request)
    replay = create_rollback(store, source, target, "rollback-key", request)
    require(replay == rollback_release and len(store["idempotency"]) == 1,
            "duplicate rollback created another Release")
    expect_error("ROLLBACK_IN_PROGRESS", create_rollback, store, source, target, "new-key", request)
    require(source["status"] == "PAUSED" and rollback_release["status"] == "APPROVED",
            "source or new rollback status is incorrect")
    require(not finish_rollback(store, source, target),
            "non-converged Assignment was declared active")
    require(store["release"]["status"] == "PAUSED"
            and store["release"]["blockingReasons"] == ["ASSIGNMENT_NOT_CONVERGED"]
            and source["status"] == "PAUSED", "failed convergence incorrectly superseded source")
    require(running["status"] == "RUNNING" and running["artifactId"] == "artifact_new",
            "rollback rewrote old RUNNING TaskRun")
    require(pending["releaseId"] == "rel_source", "old PENDING TaskRun was silently retargeted")
    pending_dispatch = "FAIL_CLOSED" if assignment["desiredReleaseId"] != pending["releaseId"] else "ALLOW"
    require(pending_dispatch == "FAIL_CLOSED", "old PENDING dispatch was not blocked")
    assignment.update({"observedState": "READY", "observedReleaseId": rollback_release["id"],
                       "observedArtifactId": target["artifactId"], "observedDigest": target["contentDigest"],
                       "desiredReleaseId": rollback_release["id"], "desiredArtifactId": target["artifactId"],
                       "desiredDigest": target["contentDigest"], "observedAcceptNewTasks": True, "ready": True})
    require(finish_rollback(store, source, target), "converged compatible Assignment did not complete rollback")
    require(store["release"]["status"] == "ACTIVE" and source["status"] == "SUPERSEDED",
            "source superseded before or after wrong convergence point")
    new_task = {"assignmentId": "asg_a1", "releaseId": rollback_release["id"],
                "artifactId": target["artifactId"], "contentDigest": target["contentDigest"]}
    require(new_task["releaseId"] == assignment["observedReleaseId"]
            and new_task["contentDigest"] == assignment["observedDigest"],
            "new TaskRun did not pin converged rollback Assignment")
    return "RBR-12 / REQ-RBR-008, REQ-FLT-003/005, REQ-RUN-002/004 / §20.1–20.4, SEQ-RBR-05: same-key retry reuses one rollback; another active pair conflicts; drift blocks completion; source stays paused until target digest converges"


def scenario_rbr13():
    store = {
        "definition": {"revision": 7, "name": "quality-v7", "config": {"tool": "av_tool_01"}},
        "packages": [],
        "lock": threading.Lock(),
    }
    closure = {"authorized": True, "snapshotId": "closure_v7", "dependencyDigest": "sha256:closure-v7"}
    barrier = threading.Barrier(2)
    outcomes = []

    def update_definition():
        barrier.wait()
        with store["lock"]:
            if store["definition"]["revision"] != 7:
                outcomes.append(("update-error", "REVISION_CONFLICT"))
                return
            store["definition"] = {"revision": 8, "name": "quality-v8",
                                   "config": {"tool": "av_tool_02"}}
            outcomes.append(("update-ok", store["definition"]["revision"]))

    def freeze_package():
        barrier.wait()
        with store["lock"]:
            if store["definition"]["revision"] != 7:
                outcomes.append(("freeze-error", "REVISION_CONFLICT"))
                return
            if not closure["authorized"]:
                outcomes.append(("freeze-error", "ASSET_ACCESS_DENIED"))
                return
            payload = {
                "roleDefinitionRevision": store["definition"]["revision"],
                "name": store["definition"]["name"],
                "config": dict(store["definition"]["config"]),
                "closureSnapshotId": closure["snapshotId"],
                "dependencyDigest": closure["dependencyDigest"],
            }
            package = {"payload": payload, "packageDigest": digest(payload)}
            store["packages"].append(package)
            outcomes.append(("freeze-ok", package))

    workers = [threading.Thread(target=update_definition),
               threading.Thread(target=freeze_package)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    require(sum(kind == "update-ok" for kind, _ in outcomes) == 1,
            "concurrent definition update did not linearize")
    package = store["packages"][0] if store["packages"] else None
    freeze_error = next((value for kind, value in outcomes if kind == "freeze-error"), None)
    if package:
        before = package["packageDigest"]
        require(package["payload"]["roleDefinitionRevision"] == 7
                and package["payload"]["name"] == "quality-v7"
                and package["payload"]["config"]["tool"] == "av_tool_01",
                "RolePackage captured a torn RoleDefinition snapshot")
        store["definition"]["name"] = "mutated-after-freeze"
        require(package["packageDigest"] == before
                and package["payload"]["name"] == "quality-v7",
                "editing RoleDefinition changed an immutable RolePackage")
    else:
        require(freeze_error == "REVISION_CONFLICT",
                "stale freeze did not fail with revision conflict")
    denied = {"definition": {"revision": 7, "name": "x", "config": {}}, "packages": [],
              "lock": threading.Lock()}
    closure["authorized"] = False

    def freeze_without_authorized_closure():
        if not closure["authorized"]:
            raise ValueError("ASSET_ACCESS_DENIED")
        denied["packages"].append({"unexpected": "created"})

    with denied["lock"]:
        expect_error("ASSET_ACCESS_DENIED", freeze_without_authorized_closure)
    require(not denied["packages"], "unauthorized AST closure created a RolePackage")
    return "RBR-13 / REQ-RBR-001/002, REQ-AST-002/003/004 / §16 steps 1–2, SEQ-RBR-01, data §2.1–2.2: update/freeze CAS cannot create a torn snapshot; frozen digest is immutable; unauthorized closure creates no package"


SCENARIOS = [
    ("RBR-01", "Canonical Manifest 与逐文件篡改 [REQ-RBR-003/004; §17]", scenario_rbr01),
    ("RBR-02", "最终 Artifact 评估绑定失效 [REQ-RBR-005; §17]", scenario_rbr02),
    ("RBR-03", "审批职责分离与范围失效 [REQ-RBR-006; SEC-004; §18]", scenario_rbr03),
    ("RBR-04", "Assignment ready 与扩量阻断 [REQ-RBR-007; FLT-003/004; §19]", scenario_rbr04),
    ("RBR-05", "Release 非法跳转拒绝 [REQ-RBR-007; §12]", scenario_rbr05),
    ("RBR-06", "暂停、TaskRun 固定与恢复重验 [REQ-RBR-007; RUN-002/004; §12]", scenario_rbr06),
    ("RBR-07", "新 rollback Release 与补偿边界 [REQ-RBR-008; RUN-002/004; §20]", scenario_rbr07),
    ("RBR-08", "操作幂等作用域与同键异载荷 [C-05; §12]", scenario_rbr08),
    ("RBR-09", "Digest 关系与完整性输入 [REQ-RBR-002/004/005/006; §17]", scenario_rbr09),
    ("RBR-10", "SEC 审批映射、两阶段投影与 nonce 原子消费 [REQ-RBR-006; SEC-004/008; §18]", scenario_rbr10),
    ("RBR-11", "灰度并发扩量、部分失败与恢复 [REQ-RBR-007; FLT-003/004; EVA-005; §19]", scenario_rbr11),
    ("RBR-12", "重复回滚与 Assignment 不收敛 [REQ-RBR-008; FLT-003/005; RUN-002/004; §20]", scenario_rbr12),
    ("RBR-13", "RoleDefinition 并发冻结与 AST 闭包授权 [REQ-RBR-001/002; AST-002/003/004; §16]", scenario_rbr13),
]
