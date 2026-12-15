# AC-M3 对接夹具样本（P0-06 / P0-07 / TD-02 · LEASE-M3）

> 用途：仅供 B / RUN 确认接口字段、时序与负向期望。**不是测试运行记录，不是 S4 验收，不是生产准入。** 所有 `sha256:...` 与 `rel./rpkg./asg./run./trlb.` ID 均为说明用占位符，不代表真实签名、真实发布或真实数据库写入。夹具落地时须在 LAB 中用真实身份与策略重建，不得直接回填生产。

## F1 正向主链：A Release → RolePackage → Grant → Assignment → Task Definition → TaskRun + Lease Binding → Decision

### F1.1 A Release 只读引用（A 提供，不作 Task Definition 权威）

```json
{
  "fixture": "F1.1-A-RELEASE",
  "tenantId": "tenant-a",
  "aReleaseId": "rel.a.skill.quality-anomaly.20261215",
  "versionIds": ["av.skill.quality-anomaly@1.4.0"],
  "contentDigest": "sha256:aaaa000000000000000000000000000000000000000000000000000000000001",
  "versionSetDigest": "sha256:aaaa000000000000000000000000000000000000000000000000000000000002",
  "releaseState": "release.CONSUMABLE",
  "frozen": true,
  "objectUri": "fixture://lab/objects/tenant-a/release/a-001"
}
```

### F1.2 C RolePackage Release 与 Grant（均为 C 权威行快照）

```json
{
  "fixture": "F1.2-C-ROLE-PACKAGE-AND-GRANT",
  "tenantId": "tenant-a",
  "rolePackageRelease": {
    "id": "rpkg.quality-analyst@1.4.0",
    "roleId": "role.quality.analyst",
    "versionLabel": "1.4.0",
    "contentDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "dependencyManifest": {
      "skills": [{"releaseId": "rel.a.skill.quality-anomaly.20261215", "contentDigest": "sha256:aaaa000000000000000000000000000000000000000000000000000000000001"}],
      "tools": [{"releaseId": "rel.a.tool.read-workorder.20261215", "contentDigest": "sha256:aaaa000000000000000000000000000000000000000000000000000000000003"}],
      "knowledge": [],
      "contexts": [],
      "ontology": [{"releaseId": "rel.a.ontology.qms.20261215", "contentDigest": "sha256:aaaa000000000000000000000000000000000000000000000000000000000004"}],
      "closureDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000002"
    }
  },
  "listingRevision": {
    "listingId": "lst.quality-analyst",
    "revisionNo": 3,
    "releaseId": "rpkg.quality-analyst@1.4.0",
    "releaseContentDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "authorityReconciled": true
  },
  "grant": {
    "grantId": "agr.quality-analyst.0001",
    "tenantId": "tenant-a",
    "status": "ACTIVE",
    "subjectType": "ORG_POSITION",
    "subjectId": "pos.quality.analyst",
    "subjectDigest": "sha256:cccc0000000000000000000000000000000000000000000000000000000001",
    "releaseId": "rpkg.quality-analyst@1.4.0",
    "releaseContentDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "revision": 7,
    "revocationEpoch": 3,
    "effectiveAt": "2026-12-15T00:00:00Z",
    "expiresAt": "2027-03-15T00:00:00Z",
    "allowedCapabilities": {
      "skills": ["skill.quality.anomaly-analysis@1.4.0"],
      "tools": ["tool.mes.read_workorder@2.1.0"],
      "contexts": [],
      "dataScopes": ["QMS-READ"]
    },
    "capabilityDigest": "sha256:cccc0000000000000000000000000000000000000000000000000000000002"
  }
}
```

### F1.3 P0-06 Assignment 快照（对应 §1.1；新写入路径全部非空）

```json
{
  "fixture": "F1.3-ASSIGNMENT-SNAPSHOT",
  "id": "asg.quality.analyst.0001",
  "runtimeInstanceId": "rin.quality-analyst-01",
  "roleId": "role.quality.analyst",
  "desiredReleaseId": "rpkg.quality-analyst@1.4.0",
  "acceptNewTasks": true,
  "state": "ready",
  "observedArtifactId": "art.quality-analyst.0001",
  "observedDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
  "observedGrantStatus": "ACTIVE",
  "observedGrantEpoch": 3,
  "snapshot": {
    "grant_id": "agr.quality-analyst.0001",
    "grant_revision_at_create": 7,
    "grant_epoch_at_create": 3,
    "release_id": "rpkg.quality-analyst@1.4.0",
    "release_content_digest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "tenant_id": "tenant-a",
    "subject_type": "ORG_POSITION",
    "subject_id": "pos.quality.analyst",
    "subject_digest": "sha256:cccc0000000000000000000000000000000000000000000000000000000001",
    "scope_digest": "sha256:dddd0000000000000000000000000000000000000000000000000000000001"
  },
  "relationNotes": {
    "uniqueKeyTarget": ["runtime_instance_id", "grant_id", "subject_id"],
    "readiness": "observed_digest 等于 release_content_digest 且 Grant 当前有效 ACTIVE（且 scope 匹配）后，state 才为 ready/可接任务",
    "observedGrantEpoch": "只读观察列（可空），仅用于观察/READY/漂移展示；不写 Grant、不作为授权来源",
    "immutability": "snapshot 列创建后不改；换 Grant 或换岗位新建 Assignment 行"
  }
}
```

### F1.4 TD-02 装配输出与 TaskRun 固定事实 + Lease Binding

```json
{
  "fixture": "F1.4-ASSEMBLED-TASKRUN-LEASE",
  "taskDefinition": {
    "taskDefinitionId": "td.quality.anomaly-review",
    "taskDefinitionVersion": "v1",
    "status": "ASSEMBLED",
    "tenantId": "tenant-a",
    "assignmentId": "asg.quality.analyst.0001",
    "rolePackageReleaseId": "rpkg.quality-analyst@1.4.0",
    "releaseContentDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "artifactId": "art.quality-analyst.0001",
    "artifactContentDigest": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001",
    "resourceBinding": {"runtimeInstanceId": "rin.quality-analyst-01", "nodeId": "node.lab-01"},
    "policySnapshot": {
      "policyIds": ["pol.tool.read_workorder"],
      "policyVersion": "2026-12-15",
      "policyDigest": "sha256:eeee0000000000000000000000000000000000000000000000000000000001",
      "actionRegistry": ["run.tool.invoke"]
    },
    "grantSnapshotRef": {
      "grantId": "agr.quality-analyst.0001",
      "revocationEpochAtCreate": 3,
      "scopeDigest": "sha256:dddd0000000000000000000000000000000000000000000000000000000001"
    },
    "assemblyDigest": "sha256:ffff0000000000000000000000000000000000000000000000000000000001"
  },
  "taskRun": {
    "id": "run.quality.0001",
    "runtimeInstanceId": "rin.quality-analyst-01",
    "assignmentId": "asg.quality.analyst.0001",
    "packageReleaseId": "rpkg.quality-analyst@1.4.0",
    "rolePackageId": "rpkg.quality-analyst",
    "artifactId": "art.quality-analyst.0001",
    "runtimeType": "dsh",
    "runtimeVersion": "fixture-runtime",
    "taskDefinitionVersionId": "td.quality.anomaly-review@v1",
    "contextSnapshotId": "ctx.run.quality.0001",
    "input": {"businessGoal": "核对工单 AEMF-21120001 质量异常", "priority": "P2", "dataScope": ["QMS-READ"]},
    "status": "PENDING",
    "sessionId": "ses.lab.0001"
  },
  "leaseBinding": {
    "bindingId": "trlb.fixture.0001",
    "taskRunId": "run.quality.0001",
    "leaseId": "lease.lab.0001",
    "tenantId": "tenant-a",
    "sessionId": "ses.lab.0001",
    "leaseGeneration": 2,
    "status": "ACTIVE",
    "boundAt": "2026-12-15T08:00:00Z"
  }
}
```

### F1.5 受保护调用 Decision（P0-05.IMPL 字段面）

```json
{
  "fixture": "F1.5-DECISION-ALLOW",
  "decisionId": "dec.fixture.0001",
  "policyId": "pol.tool.read_workorder",
  "grantId": "agr.quality-analyst.0001",
  "revocationEpoch": 3,
  "tenantId": "tenant-a",
  "taskRunId": "run.quality.0001",
  "assignmentId": "asg.quality.analyst.0001",
  "action": "run.tool.invoke",
  "effect": "PERMIT",
  "reasonCode": "POLICY_PERMIT",
  "digestIn": "sha256:bbbb0000000000000000000000000000000000000000000000000000000001"
}
```

## F2 Assignment 负向夹具（期望：新 Assignment 行数增量为 0）

| case | 变异（相对 F1） | 期望拒绝/结果 |
|---|---|---|
| F2-01 | Grant.status = `DRAFT` / `PENDING_APPROVAL` / `REVOKED` / `EXPIRED` / `SUPERSEDED` / `REJECTED` | 拒绝，0 新行 |
| F2-02 | Grant.status=`ACTIVE`，但 `expiresAt = 2026-12-14T00:00:00Z`（或 `effectiveAt` 晚于 now） | 按时间判无效，0 新行 |
| F2-03 | Grant.tenantId=`tenant-a`，目标实例/节点或调用租户=`tenant-b` | 拒绝，0 新行，不泄露另一租户对象 |
| F2-04 | Grant.releaseContentDigest ≠ C Release digest 或 ≠ A Release 闭包 digest（或请求自报 digest） | 拒绝，0 新行，不降级继续 |
| F2-05 | Grant.subjectId=`pos.quality.analyst`，服务器主体快照为 `pos.other`（或请求自报岗位） | 拒绝，0 新行 |
| F2-06 | Assignment 能力含 `tool.mes.write_workorder@2.1.0`，不在 Grant.allowedCapabilities | 拒绝，0 新行 |
| F2-07 | 旧约束仍在（v77 状态）：同 `runtimeInstanceId` + 同 `roleId` 再插第二行（不同 grant/subject） | 失败（旧唯一约束冲突）；仅证明旧约束仍在，不算目标多行模型通过 |
| F2-08 | 唯一键替换后：同实例不同 `grant_id` 或不同 `subject_id` 第二行 | 成功；同 `(runtimeInstanceId, grantId, subjectId)` 重复被拒 |
| F2-09 | 多岗位 Grant `orgPositionIds=["pos.quality.analyst","pos.quality.reviewer"]` | 成功时为每个岗位各一行，各行 `subject_id` 为该岗位 ID，各有主体快照 |
| F2-10 | 旧 Assignment 无 `grant_id`（迁移前历史行）尝试创建/派发新 TaskRun | 拒绝（未授权/未就绪），不回填、不猜测 |

## F3 P0-07 撤权拆分夹具

```json
{
  "fixture": "F3-REVOCATION-SPLIT",
  "before": {
    "grant": {"grantId": "agr.quality-analyst.0001", "status": "ACTIVE", "revocationEpoch": 3, "revision": 7},
    "assignments": [
      {"id": "asg.quality.analyst.0001", "grantId": "agr.quality-analyst.0001", "state": "ready", "acceptNewTasks": true},
      {"id": "asg.quality.other-grant.0001", "grantId": "agr.quality.analyst.0002", "state": "ready", "acceptNewTasks": true}
    ],
    "inFlightTaskRun": {"id": "run.quality.0001", "assignmentId": "asg.quality.analyst.0001", "status": "RUNNING", "resultDigest": "sha256:1111"},
    "previousDecision": {"decisionId": "dec.fixture.0001", "grantId": "agr.quality-analyst.0001", "revocationEpoch": 3, "effect": "PERMIT"}
  },
  "revokeAction": {
    "actor": "C 域撤权接口",
    "input": {"tenantId": "tenant-a", "grantId": "agr.quality-analyst.0001", "reason": "fixture revoke"},
    "cTransactionWrites": ["market_grant.status=REVOKED", "revocation_epoch=4", "revision=8", "audit", "outbox market.grant.revoked.v1"],
    "cTransactionMustNotWrite": ["market_session", "market_lease", "task_run", "runtime_assignments"]
  },
  "after": {
    "grant": {"grantId": "agr.quality-analyst.0001", "status": "REVOKED", "revocationEpoch": 4, "revision": 8},
    "affectedAssignment": {"id": "asg.quality.analyst.0001", "state": "DRAINING", "acceptNewTasks": false},
    "otherGrantAssignment": {"id": "asg.quality.other-grant.0001", "state": "ready", "acceptNewTasks": true},
    "newTaskRunOnAffectedGrant": {"result": "DENIED", "expectedNewTaskRunRows": 0},
    "newTaskRunOnOtherGrant": {"result": "ALLOWED", "expectedNewTaskRunRows": 1},
    "inFlightNextProtectedCall": {
      "requestEpochObserved": 4,
      "replayedOldAllow": false,
      "decision": {
        "decisionId": "dec.fixture.0002",
        "policyId": "pol.grant.revoked.stop",
        "grantId": "agr.quality-analyst.0001",
        "revocationEpoch": 4,
        "effect": "DENY",
        "reasonCode": "GRANT_REVOKED",
        "referencedPolicyId": "pol.grant.revoked.stop"
      }
    },
    "historicalTaskRun": {"id": "run.quality.0001", "rowStillExists": true, "resultDigestUnchanged": "sha256:1111", "releaseDigestUnchanged": true},
    "lease": {"statusAfterDecisionTermination": "REVOKED", "newTaskRunOnInvalidLease": 0},
    "leaseWithoutNewDecision": {"protectedToolExecuted": false},
    "pdpUnreachable": {"executed": false, "outcome": "fail-closed"}
  }
}
```

撤权验收逐项对应：① 受影响 Assignment `DRAINING` 不接新任务；② 在途 TaskRun 下一次受保护调用新 DENY Decision；③ Lease 失效不启动新 TaskRun，且 Lease 不替代 Decision；④ 另一 Grant 仍可接新任务；⑤ 历史 TaskRun/Release/Digest 行保留且未改写，C 不再更新 TaskRun/session/lease。

## F4 TD-02 / LEASE-M3 夹具

| case | 输入/状态 | 期望 |
|---|---|---|
| F4-01 未装配 | Task Definition 版本缺失/未 `ASSEMBLED` | 调度（建议 create/dispatch）失败关闭，无 RUNNING TaskRun；`TASK_DEFINITION_NOT_ASSEMBLED`（待 RUN 确认码名） |
| F4-02 装配完成但未派发 | F1.4 创建成功 | `task_run.status=PENDING`，`task_run_lease_binding.status=ACTIVE` 且 `lease_generation` 为绑定时快照；同 TaskRun 仅一条 ACTIVE binding |
| F4-03 进入 RUNNING 前 Lease 无效 | Lease 过期/撤销/generation 不匹配/无 binding | 拒绝进入 RUNNING，状态不变；沿用现有 `LEASE_*`/`TASK_LEASE_BINDING_REQUIRED` 语义 |
| F4-04 续租失败宽限 | 续租失败 → `renewal_grace_until` 写入；宽限结束仍失败 | 宽限内按既有契约；宽限结束清扫 `EXPIRED` + generation+1 并走终止链，旧 generation 回传被拒 |
| F4-05 Lease 失效后新 TaskRun | Lease/session 已失效 | 新 TaskRun 被拒，0 新行 |
| F4-06 有 Lease 无新 Decision | Lease 有效，但没有本次受保护调用的新 Decision | 受保护 Tool 不执行 |
| F4-07 后续 Release 变化 | 新 Release 发布后重读旧 TaskRun | 旧 TaskRun 的 Assignment/Release/Artifact/Digest 快照不被改写（REQ-RUN-002） |

## F5 A / C 侧夹具字段核对清单（供 B/RUN 勾选）

- **A**：`aReleaseId`、`versionIds`、`contentDigest`、`versionSetDigest`、`releaseState`、`frozen`、对象/闭包引用；确认仅提供引用，不提供 Task Definition 权威。
- **C**：`rolePackageRelease.id`、`versionLabel`、`contentDigest`、`dependencyManifest`（Skill/Tool/Knowledge/Context/Ontology 精确版本 + digest + closure）、`listingRevision.authorityReconciled`、Grant 全量字段（§1.1 对应来源 + `allowedCapabilities`/`capabilityDigest`/`revision`/`revocationEpoch`/`effectiveAt`/`expiresAt`/`subjectType`/`subjectId`/`subjectDigest`）。
- **夹具标注**：所有样本标记 `fixture`，不得被引用为 S4 证据、生产验收或 M3 门禁通过；真实验收须按 GAP-C §8 的 E1–E9 在 LAB 用真实身份与策略重跑（NOT RUN）。
