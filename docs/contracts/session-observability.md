# 治理会话可观测性契约（OBS-1）

- 文档状态：`proposed`（EAAGP-P1E305-OBSERVABILITY 前置契约；**未授权实施**，代码卡 task-21~23 在契约落地前不动）
- 日期：2026-11-23
- 任务：task-20；下游：task-21（模型 v51）、task-22（只读接口）、task-23（控制台页面）
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待派发（DELIV/RUN + FLT）
- 依据：`.tasks/approved/EAAGP-C2-LEASE/task-order.md`、[lease-generation.md](./lease-generation.md)、[session-artifact-content.md](./session-artifact-content.md)、EAAGP-003 §6.2（17 个目标错误码）
- 代码/数据事实基线：HEAD `755b0eb`；`governance/db/migration-v32-deliv-session.sql`（`market_session*`/`market_lease`/`market_ready_evidence`）、`migration-v50-task-run-lease-binding.sql`、`migration-v31-node.sql`（`task_run`）、`flt_dsh_resource`/`runtime_assignments`；已核实数据事实见 §2.2
- 边界：只写 `docs/contracts/`；不改代码/Migration/注册表；不 commit/push（lead 统一推送）。

## 1. 目标与范围

为控制台「会话」列表页与详情页提供**人类只读**的治理会话可观测性契约：

1. 两个只读端点 DTO（列表 / 详情）；
2. 页面 **9 类信息**的字段来源矩阵（以 EAAGP DB 为主数据源，节点回报仅作执行证据）；
3. 缺失语义：不可得字段返回 `null + reason`，**不得 500**；
4. 执行证据 DTO：来自 `task_run.result.events` 的摘要；
5. 权限与租户隔离；
6. 路径偏差登记：Human 建议 `/api/tenants/...` vs 项目约定 `/api/v1/**`。

**非目标**：不新增写操作；不触发 LOADING/不改变状态机；不读取节点本地文件；不引入 DSH runtime 的实时控制面；不替代 PDP/PEP/Lease（只读观测）。

## 2. 数据源原则（硬约束）

### 2.1 原则

1. **EAAGP DB 为主数据源**：`market_session*`、`market_lease`、`market_ready_evidence`、`task_run`、`task_run_lease_binding`、`flt_dsh_resource`、`runtime_assignments`、`role_package*`、`package_release`、`build_artifact` 等治理面表是权威。
2. **节点回报仅作执行证据**：Ready 证据（`market_ready_evidence`）与任务结果事件（`task_run.result.events`）由节点上报，服务端**持久化后**作为只读证据返回；不因节点上报而改变治理状态。
3. **禁止以节点本地文件为唯一来源**：任何字段不得通过读取节点文件系统/本地路径/agent 日志获得；Ready 证据中的 `loaded[].path`（现网落库为 `evidence.loaded[]`，历史/契约形状为 `evidence.loadReport.loaded[]`，见 §4.2 #6）是**节点本地路径**，只能作为「证据附注」折叠展示（`localPathNote`），不得据此读取、校验或拼接 URL。
4. **不得推断**：DSH runtime session 标识**不得**从事件中的 `sessionId` 推断（实测 `task_run.result.events[*].sessionId` 实为 **taskId**，不是 DSH runtime session）；只能使用显式上报/持久化字段，缺失即 `null + reason`。
5. **零业务副作用（允许写审计）**：查询前后 `market_session.status`、`market_lease.status`、`task_run.status` 不变；**不得修改任何业务状态表**。只读接口**允许**写审计记录（如平台 route-PEP 在 `authorization_decisions` 写入的只读决策行），这不是“零写入”，而是“零业务副作用”。

### 2.2 已核实的数据事实（可直接引用）

| # | 事实 | 证据 |
|---|---|---|
| F1 | `task_run.result.events` 已持久化完整事件流（实测 46 events：assistant/message 6、tool/call 5、tool/result 5、PEP decision、turn/start/end） | `deploy/q-runtime-evidence.sh` 第 6/8 节；实测样本 `run.1795409357754` |
| F2 | 事件中的 `sessionId` 实为 **taskId**，**无 DSH runtime session 标识** | 同上第 7 节；DISTINCT 值 = taskId |
| F3 | `task_run.session_id` 历史为 NULL；C2-1 起新任务强制绑定（`task_run_lease_binding`） | `migration-v50-task-run-lease-binding.sql`；C2-1 验收 |
| F4 | `market_ready_evidence.evidence` 已持久化装载报告（实测 loaded=4，含 SKILL LOADED/materialized=true）。**现网落库为 `evidence.loaded/degraded/failures` 顶层字段**；历史/契约形状为 `evidence.loadReport.{loaded,degraded,failures}`；实现读取时 `asObject(evidence.loadReport) ?? evidence` 兼容两者。其中 `path` 为节点本地路径 | `q-runtime-evidence.sh` 第 9 节；OBS QA N-4；样本 `ses.1795407766290.9f6b419d` |
| F5 | `market_session` 保存 `grant_id/release_id/release_manifest_id/digest/resource_id/resource_tenant_id/org_position_id/expires_at` 等 | `migration-v32-deliv-session.sql` §1 |
| F6 | `market_session_manifest` 保存签名 Manifest 原文 + `digest/status/signing_key_id/issued_at` | 同上 §2 |
| F7 | `market_lease` 保存 `sequence/status/expires_at/renew_after/revocation_epoch`（C2 后含 generation/last_renewed/grace） | 同上 §3；`migration-v50` |
| F8 | `task_run` 既有列：`runtime_instance_id/package_release_id/role_package_id/status/checkpoint_ref/session_id`（`migration-v31-node.sql`）+ `result JSONB`（`migration-v31-runtime-hardening.sql`）；尚无 runtime session 关联列 | 两处 migration；task-21 目标 |
| F9 | `flt_dsh_resource`/`runtime_assignments` 提供 node/instance/assignment/observed 状态 | `migration-v32*`；`flt_dsh_resource` 表 |
| F10 | `authorization_decisions` 表存在；route-PEP（`pep.ts`/`policy.ts`）写路由级决策行；**task-42 起 E-01 会话创建也写会话级决策行**（allow `market-session:<sessionId>` / deny `market-session-request:<digest>`，见 §4.3） | `session-authz-decision.ts`；`session-api.ts` L432–489；`session-observability.ts` L831–846 |
| F11 | 权限：人类只读复用 `mkt.session.read`；`route-security.ts` 现有 `mkt.session.*` 均为 human 主体 | `action-registry.data.ts`、`route-security.ts` |

## 3. 端点 1：租户会话列表

```http
GET /api/v1/tenants/:tenantId/sessions?status=&roleId=&resourceId=&cursor=&limit=
```

**鉴权**：人类身份（SSO/JWT）+ `mkt.session.read`；`tenantId` 必须在调用者租户成员范围内；无 token 401；跨租户 403。
**只读**：不触发任何状态机。
**分页**：游标 `cursor` + `limit`（默认 20，上限 100）；返回 `{items, nextCursor}`；排序 `created_at DESC, session_id DESC`。

### 3.1 DTO

```json
{
  "items": [
    {
      "sessionId": "ses.1795407766290.9f6b419d",
      "tenantId": "tenant-a",
      "status": "READY",
      "createdAt": "2026-11-23T04:22:46.271Z",
      "updatedAt": "2026-11-23T04:22:52.000Z",
      "role": { "roleId": "role.quality-analysis", "roleName": "质量异常分析岗", "versionLabel": "1.2" },
      "release": { "releaseId": "rel.001", "contentDigest": "sha256:…", "status": "ACTIVE" },
      "node": {
        "resourceId": "dshres.tenant-a.node-01.dsh-01", "nodeId": "node-01", "runtimeInstanceId": "dsh-01",
        "attestation": { "state": "VALID", "expiresAt": "2026-11-23T04:22:40.000Z", "valid": true }
      },
      "taskCount": 2,
      "lease": { "leaseId": "lease.…", "status": "ACTIVE", "expiresAt": "2026-11-23T04:27:46.271Z" },
      "missing": []
    }
  ],
  "nextCursor": null
}
```

| 字段 | 来源（DB） | 缺失处理 |
|---|---|---|
| `sessionId/tenantId/status/createdAt/updatedAt` | `market_session` | 必需，缺失视为数据异常（仍 200 + `missing`，不 500） |
| `role.roleId/roleName/versionLabel` | `market_grant.role_package_id` → `role_package.role_id/version_label` → `role_definition.name`；回退 `market_session_manifest.manifest.roleId/roleRevision` | 任一不可得 → `role:null` + `ROLE_BASELINE_NOT_RECORDED` |
| `release.releaseId/contentDigest/status` | `market_session.release_id` → `package_release.id/content_digest/status` | 缺失 → `release:null` + `RELEASE_NOT_RECORDED` |
| `node.*` | `market_session.resource_id` → `flt_dsh_resource(resource_id,node_id,runtime_instance_id)`；P11-140/153 另含 `node.attestation`（见 §4.1.3） | 缺失 → `node:null` + `NODE_BINDING_NOT_RECORDED` |
| `taskCount` | `count(task_run where session_id=?)`；历史任务无绑定则 0 + `LEGACY_TASK_WITHOUT_SESSION_BINDING` | 0 是合法值，不是错误 |
| `lease.*` | `market_lease`（同 session，取最新/ACTIVE） | 缺失 → `lease:null` + `LEASE_NOT_RECORDED` |
| `missing[]` | — | `[{ "field": "role", "reason": "ROLE_BASELINE_NOT_RECORDED" }]` |

**排序/过滤**：`status` 映射 `market_session.status`；`roleId`/`resourceId` 通过 grant/资源关联过滤；不支持的过滤参数忽略并记录（不 500）。

## 4. 端点 2：会话详情

```http
GET /api/v1/tenants/:tenantId/sessions/:sessionId
```

**鉴权/只读/租户隔离**同 §3；额外：`sessionId` 必须属于 `tenantId`（不匹配 → 404 `RESOURCE_NOT_FOUND`，不泄露其他租户存在性）。

### 4.1 DTO 骨架

```json
{
  "sessionId": "ses.…",
  "tenantId": "tenant-a",
  "status": "READY",
  "createdAt": "…",
  "updatedAt": "…",
  "role": { "roleId": "…", "roleName": "…", "rolePackageId": "…", "packageDigest": "sha256:…", "versionLabel": "1.2" },
  "release": { "releaseId": "rel.001", "contentDigest": "sha256:…", "status": "ACTIVE", "artifactId": "ba.001", "artifactDigest": "sha256:…", "compilerVersion": "…", "runtimeVersion": "…" },
  "assets": {
    "assets": [{ "assetId": "skill.…", "assetVersionId": "skill.…@1.0.0", "version": "1.0.0", "contentDigest": "sha256:…", "usageType": "skills", "evaluationStatus": "passed" }],
    "dependencies": [{ "sourceVersionId": "…", "targetVersionId": "…", "relationType": "…" }]
  },
  "manifest": { "sessionManifestId": "…", "digest": "sha256:…", "schemaVersion": "eaagp.session-manifest/v1", "status": "ACTIVE", "signingKeyId": "key.…", "issuedAt": "…", "manifest": { } },
  "authorization": {
    "grantId": "agr.…",
    "grantStatus": "ACTIVE",
    "orgPositionId": "pos.quality.analyst",
    "allowedCapabilities": { "skills": [], "tools": [], "contexts": [], "dataScopes": [] },
    "capabilityDigest": "sha256:…",
    "environmentConstraints": { },
    "policyVersion": "pol.…",
    "toolExecutionModes": ["GATEWAY", "CONNECTOR"],
    "dataFlowPolicy": { },
    "decision": null,
    "decisionMissingReason": "PDP_DECISION_NOT_RECORDED"
  },
  "node": {
    "resourceId": "…", "nodeId": "node-01", "runtimeInstanceId": "dsh-01",
    "registrationStatus": "REGISTERED", "attestationDigest": "sha256:…",
    "attestation": { "state": "VALID", "expiresAt": "2026-11-23T04:22:40.000Z", "valid": true },
    "runtime": { "runtimeVersion": "0.2.1-rc.3", "observedArtifactId": "ba.001", "observedDigest": "sha256:…", "status": "ready", "acceptNewTasks": true, "lastHeartbeat": "2026-11-23T04:22:40.000Z" },
    "assignment": { "assignmentId": "asg.…", "state": "ready", "desiredReleaseId": "rel.001", "observedArtifactId": "ba.001", "observedDigest": "sha256:…", "acceptNewTasks": true, "lastHeartbeat": "…" }
  },
  "skillLoad": {
    "status": "READY",
    "errorCode": null,
    "receivedAt": "…",
    "loaded": [{ "type": "SKILL", "ref": "skill.…", "version": "1.0.0", "status": "LOADED", "materialized": true, "contentDigest": "sha256:…", "localPathNote": "<node-local-path:仅供证据附注，不可访问>" }],
    "degraded": [], "failures": [],
    "missingReason": null
  },
  "runtimeSession": {
    "taskRunId": null,
    "runtimeSessionRef": null,
    "status": null,
    "startedAt": null,
    "endedAt": null,
    "missingReason": "RUNTIME_SESSION_NOT_RECORDED"
  },
  "tasks": [
    {
      "taskRunId": "run.1795409357754",
      "status": "COMPLETED",
      "createdAt": "…", "updatedAt": "…",
      "leaseBinding": { "leaseId": "…", "leaseGeneration": 1, "status": "RELEASED" },
      "executionEvidence": {
        "source": "task_run.result.events",
        "available": true,
        "eventCount": 46,
        "counts": { "assistantMessage": 6, "toolCall": 5, "toolResult": 5, "other": 30 },
        "finalOutput": { "messageId": "…", "text": "…（截断至 2000 字符）" },
        "errors": [],
        "toolCalls": [{ "name": "mcp__mes__read_workorder", "argsSummary": "…", "resultSummary": "…", "success": true }],
        "truncated": false
      }
    }
  ],
  "truncated": false,
  "lifecycle": [
    { "at": "…", "event": "SESSION_CREATED", "source": "market_session.created_at" },
    { "at": "…", "event": "MANIFEST_ISSUED", "source": "market_session_manifest.issued_at" },
    { "at": "…", "event": "READY", "source": "market_ready_evidence.received_at" },
    { "at": "…", "event": "TASK_RUN_COMPLETED", "source": "task_run.updated_at" }
  ],
  "missing": [
    { "field": "runtimeSession", "reason": "RUNTIME_SESSION_NOT_RECORDED" },
    { "field": "authorization.decision", "reason": "PDP_DECISION_NOT_RECORDED" }
  ]
}
```

> 说明：`authorization.decision` 在示例中为 `null`（表示无决策行）；存在决策行时为对象，形状见 §4.1.2（task-42 新增 `reasonCode`，`reason` 保留）。

### 4.1.1 补充字段登记（OBS QA N-10，2026-11-23）

以下 3 个字段**实现已输出**，此前 DTO 骨架未登记；以代码事实为准补登记（类型/语义/缺失表现）：

| 字段 | 类型 | 语义（代码事实） | 缺失/边界 |
|---|---|---|---|
| `truncated`（详情顶层） | boolean | 详情响应顶层字段；`task_run` 总数 > `MAX_TASKS=20` 时为 `true`，`tasks[]` 只返回最近 20 条；**仅表示 tasks 列表截断**。⚠️ QA N-10 表格写“tasks>20 或 toolCalls>100 时为 true”，但代码事实（`session-observability.ts` L1063/L1134）**只按 tasks 数量**；toolCalls/摘要截断由各任务 `executionEvidence.truncated` 表示（§5.1）。本契约以代码事实为准 | 始终存在（`false`/`true`），不缺失 |
| `runtimeSession.taskRunId` | string \| null | 提供 `runtimeSessionRef` 的**首个** task 的 `task_run.id`（`buildRuntimeSession` 遍历 tasks，取第一个非空 `runtime_session_ref`）；与同段 `runtimeSessionRef` 同源 | 无任何 task 有 ref → `null` + `missingReason=RUNTIME_SESSION_NOT_RECORDED`；不会出现 `ref` 非空而 `taskRunId` 为 null |
| `node.runtime.lastHeartbeat` | ISO string \| null | 来自 `runtime_instance.last_heartbeat`（DB 快照，**不是实时探测节点**）；仅当资源通过 `flt_dsh_resource.runtime_instance_id` LEFT JOIN 到 `runtime_instance` 时 `node.runtime` 存在 | `node` 缺失 → `node:null`；`node.runtime=null`（无 runtime_instance）时字段不存在，无独立 reason；`last_heartbeat` 为 NULL → `null` |

> 已有但易混淆的字段：`node.assignment.lastHeartbeat` 来自 `runtime_assignments.last_heartbeat`（Assignment 心跳），**与 `node.runtime.lastHeartbeat`（RuntimeInstance 心跳）不同源**，不要混用。

### 4.1.2 `authorization.decision` 形状（task-42 补登记，additive）

`authorization.decision` 为对象或 `null`（无决策行时）。对象形状（代码事实 `buildAuthorization`，`session-observability.ts` L848–883）：

```json
{
  "decision": "ALLOW",
  "reason": "SESSION_CREATE_ALLOWED",
  "reasonCode": "SESSION_CREATE_ALLOWED",
  "policyVersion": "policy.20261123.1",
  "decidedAt": "2026-11-24T01:45:00.000Z",
  "decisionId": "ad_ses_0123456789abcdef0123456789abcdef"
}
```

| 字段 | 类型 | 语义 | 缺失/边界 |
|---|---|---|---|
| `decision` | string | `authorization_decisions.decision` 原值。E-01 会话创建行：`ALLOW` / `DENY`；route-PEP 行：`PERMIT` / `DENY`（以实际写入值为准，不强制归一） | 对象存在时必有值 |
| `reason` | string \| null | 原字段（保留）。E-01 allow=`SESSION_CREATE_ALLOWED`；E-01 deny=当次 403 的 E-01 错误码；route-PEP=`decision.reasonCode` | 行内可能为 NULL（route-PEP/历史），保留 null |
| `reasonCode` | string \| null | **task-42 新增（additive）**：与 `reason` 同值，供新调用方使用；不删除/不改写 `reason` | 与 `reason` 同源；行内 reason 为 NULL 时同为 NULL |
| `policyVersion` | string \| null | `authorization_decisions.policy_version`（决策时策略版本快照） | 快照读取失败时可为 NULL（不阻断会话创建） |
| `decidedAt` | ISO \| null | `authorization_decisions.decided_at` | 行必有值（DB 默认 now()），历史异常可为 NULL |
| `decisionId` | string | `authorization_decisions.id`；E-01 为内容寻址 `ad_ses_<32hex>`（§4.3） | 对象存在时必有值 |

- **决策行选择优先级（代码事实）**：`loadAuthorizationDecision` 先按 `resource = market-session:<sessionId>` / `resource = <sessionId>` / `environment->>'sessionId' = sessionId` / `subject = grantId` 匹配，再按 `(action = 'mkt.session.create') DESC, decided_at DESC` 取第一条。因此会话创建后通常取 E-01 行；无 E-01 行时可能取同资源的 route-PEP 读决策行。
- **无决策行时**：`decision=null`、`decisionMissingReason=PDP_DECISION_NOT_RECORDED`，并在 `missing[]` 追加 `{field:"authorization.decision", reason:"PDP_DECISION_NOT_RECORDED"}`；不 500。

### 4.1.3 `node.attestation`（P11-140/153，additive，2026-12-23）

**完整字段契约（枚举/空值/边界/兼容/回滚）见 [`p11-140-153-attestation-health.md`](./p11-140-153-attestation-health.md)；本节只登记 OBS DTO 落点。**

详情 `node` 新增嵌套对象（保留既有 `node.attestationDigest`）：

```json
"attestation": { "state": "VALID", "expiresAt": "2026-11-23T04:22:40.000Z", "valid": true }
```

| 字段 | 类型 | 语义 | 缺失/边界 |
|---|---|---|---|
| `attestation.state` | `VALID` \| `EXPIRING` \| `EXPIRED` \| `UNKNOWN` \| `REVOKED` \| `null` | 当前 `flt_dsh_resource` 证明健康；由 `computeAttestationState(row, now, fltPolicy())` 映射；**不得由 UI 推断** | 无 digest/无 expiry/expiry 不可解析 → `null`（`missing` 追加 `node.attestation` / `ATTESTATION_NOT_RECORDED`）；`expiresAt <= now` → `EXPIRED`（等号 fail-closed）；`INVALID_SECURITY` 或 `registration_status=REVOKED` → `REVOKED` |
| `attestation.expiresAt` | ISO-8601 UTC \| `null` | 当前资源证明登记到期时间 | `state=null` 时强制 `null`；`UNKNOWN/REVOKED` 原样回显登记值，不代表有效 |
| `attestation.valid` | boolean | attestation 当前是否有效（`state` 为 `VALID`/`EXPIRING`）；不替代 `state`，也不代表资源可接单/会话可创建 | 始终返回 bool |

- 列表 `items[].node.attestation` 同口径（additive；既有 `node` 三字段不变）。
- `node=null`（`NODE_BINDING_NOT_RECORDED`）时不新增 `node.attestation` 缺失条目。
- 与 `node.attestationDigest` 同源（当前资源行），不是会话创建时 pin 的 `market_session.attestation_digest`；digest 非空不代表有效。
- 只读/错误码不变：attestation 过期/缺失不改变 200/401/403/404；不返回公钥/挑战/签名/指纹等敏感信息。
- `SUSPENDED` 不映射为 `REVOKED`；资源可用性仍看 `registrationStatus` 与会话状态。

### 4.2 9 类信息 ← DB 字段来源矩阵

| # | 9 类信息 | DTO 段 | 主数据源（表/列） | 回退/缺失 |
|---|---|---|---|---|
| 1 | RoleDefinition / RolePackage / Release | `role`、`release` | `market_session.release_id` → `package_release(id,content_digest,status)` → `build_artifact(id,content_digest,compiler_version,runtime_version)` → `role_package(id,role_id,version_label,content_digest)` → `role_definition(name)`；`market_grant.role_package_id/package_digest` | 缺失 → `ROLE_BASELINE_NOT_RECORDED` / `RELEASE_NOT_RECORDED` |
| 2 | AssetVersion 与 Capability Plugin 依赖 | `assets` | `role_package_assets(asset_version_id,usage_type)` → `asset_version(id,version,content_digest,eval_status)` → `asset_definition(id,name,kind)`；`asset_dependencies(source_version_id,target_version_id,relation_type)`；`market_session_manifest.manifest.entries`（SKILL/TOOL/KB/…） | 无行 → `assets:null` + `ASSET_DEPENDENCIES_NOT_RECORDED` |
| 3 | SessionManifest 完整内容 + digest | `manifest` | `market_session_manifest(manifest,digest,schema_version,status,signing_key_id,issued_at)`（取 ACTIVE） | 缺失 → `MANIFEST_NOT_RECORDED` |
| 4 | PDP 授权结果 | `authorization` | `market_session_manifest.manifest.authorization`（grantId/allowedCapabilities/policyVersion/toolExecutionModes/dataFlowPolicy）+ `market_grant(status,allowed_capabilities,capability_digest,environment_constraints,approval_id)` + `authorization_decisions`：**task-42 起 E-01 会话创建写会话级决策**（allow `market-session:<sessionId>` / deny `market-session-request:<digest>`；见 §4.3），route-PEP 路由级行同时存在 | 无任何决策行 → `decision:null` + `PDP_DECISION_NOT_RECORDED`（授权快照仍返回，不 500）；决策对象形状见 §4.1.2 |
| 5 | 节点部署与激活状态（Assignment/observed） | `node` | `market_session.resource_id` → `flt_dsh_resource(resource_id,node_id,runtime_instance_id,registration_status,attestation_digest,tenant_binding)` → `runtime_instance(runtime_version,observed_artifact_id,observed_digest,status,accept_new_tasks,last_heartbeat)` → `runtime_assignments(runtime_instance_id,role_id,state,desired_release_id,observed_*,accept_new_tasks,last_heartbeat)` | `NODE_BINDING_NOT_RECORDED` / `ASSIGNMENT_NOT_RECORDED`；`node.runtime.lastHeartbeat` 为 DB 快照，不是实时探测 |
| 6 | Skill 装载结果与失败原因 | `skillLoad` | `market_ready_evidence`（取该 session 最近一次）的 `status/error_code/received_at` + 装载报告：**现网写侧为 `evidence.loaded`/`evidence.degraded`/`evidence.failures`（顶层）**；历史/契约形状为 `evidence.loadReport.loaded/degraded/failures`。读取兼容两者：`asObject(evidence.loadReport) ?? evidence`（N-4） | 无证据 → `READY_EVIDENCE_NOT_RECORDED`；`path` 仅 `localPathNote`，不解析/不读取；**写侧维持现状，不在本卡改节点/写路径** |
| 7 | DSH Runtime Session 关联 | `runtimeSession` | **task-21 v51**：`task_run.runtime_session_ref/runtime_session_status/runtime_started_at/runtime_ended_at`（或等价 link 表，本契约定稿为**列**，见 §6）；`runtimeSession.taskRunId` 取首个非空 ref 的 `task_run.id` | 未上报/历史 → `null` + `RUNTIME_SESSION_NOT_RECORDED`（`taskRunId` 同为 null）；**禁止**用 `events[*].sessionId` 推断 |
| 8 | 关联 Task 与执行日志摘要 | `tasks[]` | `task_run(session_id,id,status,created_at,updated_at,result)`（C2-1 起 `session_id` 绑定）；`task_run_lease_binding(lease_id,lease_generation,status)`；摘要来自 `task_run.result.events` | 无绑定历史任务 → `tasks:[]` + `LEGACY_TASK_WITHOUT_SESSION_BINDING`；无 result.events → `available:false` + `EXECUTION_EVENTS_NOT_RECORDED` |
| 9 | 生命周期时间线 | `lifecycle[]` | `market_session.created_at/updated_at/status`、`market_session_manifest.issued_at`、`market_lease.issued_at/expires_at/status`、`market_ready_evidence.received_at/status`、`task_run.created_at/updated_at/status`、`task_run_lease_binding.bound_at/released_at` | 缺段用 `TIMELINE_PARTIAL` 标注；不 500 |

### 4.3 E-01 会话创建决策语义（task-42，登记规则）

E-01 `POST /api/v1/market/sessions` 在既有会话创建流程中**额外记录**会话级授权结论，供 OBS 第 4 项追溯；**不参与放行/拒绝判定**（判定仍由路由 PEP/PDP + E-01 业务校验完成，见 `session-authz-decision.ts` 头注释）。

#### 4.3.1 记录字段（代码事实）

| `authorization_decisions` 列 | allow 路径 | deny 路径 |
|---|---|---|
| `action` | `mkt.session.create` | `mkt.session.create` |
| `decision` | `ALLOW` | `DENY`（仅 403 拒绝时写；400/409 不写） |
| `reason` | `SESSION_CREATE_ALLOWED` | 当次 403 的 E-01 错误码（如 `AUTHZ_DENIED`/`SHR_*`/`NODE_IDENTITY_REQUIRED`） |
| `resource` | `market-session:<sessionId>` | `market-session-request:<24hex digest>`（会话尚未创建，**不伪造 sessionId**） |
| `environment.sessionId` | `<sessionId>`（与 resource 双关联） | `null`（`sessionCreated=false`） |
| `environment` 其他 | `source=e01.session.create, routeId=mkt.session.create, resourceId, grantId, orgPositionId, reasonCode, sessionCreated` | 同左（sessionId=null） |
| `tenant_id` | **调用者租户（code-fact，N-2）**：`auditTenantOf`（`session-api.ts` L386–396）优先用已解析租户（`resolveTenant` 成功时）；解析失败/早期 403 回退**调用者** `defaultTenantId → tenantIds[0] → auth.tenantId → serviceTenantId`；仅 AUTH_DISABLED 且无鉴权租户时才回退 body `tenantId`；**不伪造请求声明租户**（跨租户 403：body `tenantId=tenant-b`，行 `tenant_id=调用者 tenant-a`） | 同左（allow/deny 均按此） |
| `subject_kind` | 主体类型（`human`/`node`/`service`） | 同左（主体缺失时**不写**，避免匿名拒绝无法归属） |
| `policy_version`/`policy_digest` | 当前策略快照；读取失败置 NULL（不阻断） | 同左 |
| `request_id` | **必写**：请求标识（`requestIdOf(req)`），早期拒绝也有值 | 同左 |
| `request_hash` | **完整口径（task-47 起）**：E-01 完整 requestDigest 在 **handler 入口、Fastify body 解析后、`requireAction`/`requireHumanActor`/`resolveTenant`/资源门禁之前**计算（`earlyRequestDigestOf`，`session-api.ts` L367–384/L429）；只要 body 含任一 E-01 字段（tenantId/orgPositionId/listingId/grantId/purpose/requestedReleaseId/dataScopeRequests/resourceId），**早期 403（动作/主体/租户/岗位/资源门禁）也写完整 hash**，与 allow 行、`create_request_digest` 同一算法/同一值；**仅 body 无任何 E-01 字段**（如无 body 的 HUMAN_ONLY 拒绝）为 `NULL` | 同左；`NULL` 时用 `request_id` + 请求级 `resource`（`market-session-request:*`）+ `subject`/`tenant_id` 追溯 |
| `session_id` 列 | **不存在**（该表无此列）；用 `resource` + `environment.sessionId` 关联 | 同左（deny 无 sessionId） |

> **`request_hash` code-fact（task-47 校正，取代 task-45 的“门禁后计算”表述）**：完整 E-01 requestDigest 由 [session-api.ts](../../../governance/src/delivery/session-api.ts) `e01RequestDigestOf` 计算（字段列表见 `E01_REQUEST_DIGEST_FIELDS`，tenant 取请求租户候选值；**同一 payload 成功时**与 allow 路径 `resolveTenant` 结果恒等，跨租户失败时 allow 不成立，该值仅用于请求指纹/deny-allow 比较），在 handler 入口 `earlyRequestDigestOf` 即写入 `decisionContext.requestHash`；`requestDigest` 也在 `assertResourceGate` 之前确定（L480–484）。因此：
> - **早期 403**（`requireAction`/`HUMAN_ONLY`/租户/岗位/资源门禁等）只要 body 有任一 E-01 字段，就写与 allow 行相同的完整 hash；不再存在“部分参数摘要”；
> - **仅 body 无任何 E-01 字段**时 `earlyRequestDigestOf` 返回 `null` → deny 行 `request_hash=NULL`，用 `request_id` + 请求级 `resource` + `subject`/`tenant_id` 追溯；
> - [session-authz-decision.ts](../../../governance/src/delivery/session-authz-decision.ts) **不再生成任何部分参数兜底摘要**（task-47 删除兜底），只接受调用方完整摘要或 NULL。
>
> **`tenant_id` 与 `request_hash` 内 tenant 的区别（N-2）**：`request_hash` 的 tenant 是 `e01RequestDigestOf` 使用的**请求声明候选值**（`tenantCandidateOf(req, body.tenantId)`：body tenantId → 调用者 defaultTenantId/tenantIds[0]），用于让同一 payload 的 deny 行与 allow 行可直接比较；而 `tenant_id` 列是**审计归属（调用者租户）**，解析失败时回退调用者，不取 body 请求值。因此跨租户 403 行可能出现「`tenant_id=tenant-a`（调用者）+ `request_hash` 按 tenant-b 计算」的组合，这不是矛盾，**不要用 `tenant_id` 去复算或对齐 `request_hash`**。

#### 4.3.2 resource 约定与 route-PEP 区分

- **allow**：`resource = market-session:<sessionId>`，同时 `environment.sessionId = sessionId`；OBS 查询 `resource` 或 `environment->>'sessionId'` 均可命中。
- **deny**：`resource = market-session-request:<digest>`；`digest = digestContent({stable}).slice(7,31)`（`sha256:` 后 24 hex），`stable = idempotencyKey || requestHash || requestId`（**task-47 起**：body 有 E-01 字段且无 Idempotency-Key 时取**完整 requestHash**，而非 requestId）；**不带 sessionId**，事后用 `request_id` / `request_hash` / 请求级 `resource` 追溯。
  - **审计去重影响（code-fact，需注意与任务卡措辞的差异）**：
    - 同一 payload（body 有 E-01 字段、**无** Idempotency-Key）多次拒绝 → 同一 `requestHash` → **同一 `resource`**；但决策 id 的 `scope=request:<requestId>`，每次 HTTP 请求 `requestId` 不同 → **id 不同**（不会自动去重，每次拒绝仍是独立审计行）；
    - 带**同一 Idempotency-Key** 的重放 → 同 `resource` + 同 `id`（`scope=idem:<key>`）→ `ON CONFLICT DO NOTHING` 去重；
    - body 无任何 E-01 字段（`requestHash=NULL`）→ `stable=requestId` → **resource 每次不同**，按 `request_id` 追溯。
  - 因此“同 payload 多次拒绝命中同一 resource”成立；“同一决策 id”仅在**同 Idempotency-Key** 时成立，不能仅凭同 payload 断言 id 相同。
- **与 route-PEP 行并存**：route-PEP 也会对同一 E-01 请求写 shadow 决策行（`action=mkt.session.create`、`resource=market:*`、`decision=DENY` + reason 依主体/策略为 `NO_MATCHING_POLICY`/`NO_ROLE_ASSIGNMENT`/`EXPLICIT_DENY` 等）；详情/Manifest 路由另有 `action=mkt.session.read`、`resource=market-session:<sessionId>` 的行。E-01 行的 `resource` 是 `market-session:<sessionId>` / `market-session-request:<digest>`。二者靠 `action + resource` 区分（详见 §4.3.6），不覆盖。

#### 4.3.3 决策 id 与幂等

- `id = ad_ses_<32hex>`，由 `digestContent({tenantId, subject, action, resource, decision, reason, scope})` 内容寻址；`scope = idem:<idempotencyKey>` 或 `request:<requestId>`。
- 插入 `ON CONFLICT (id) DO NOTHING`（复用主键唯一约束，不新增唯一索引）；
- 每请求至多 1 条 E-01 决策：allow 重放（同 Idempotency-Key/同会话）得到同一 id 并去重；deny 有幂等键时重放去重，无幂等键时按 requestId 各自成行（每次拒绝是独立审计事件，符合“每请求至多 1 条”）。
- allow 在会话提交后写入；若“会话已建、决策未写”中断，重放会再调用一次并按 id 补齐；若写入失败仅 warn，**不改变会话请求结果**（不 fail-closed）。

#### 4.3.4 审计失败与边界（NOT RUN）

- E-01 决策写入失败：`recordCreateDecisionSafely` 捕获 DB 错误并 `log.warn`，**会话创建结果不变**（与 route-PEP enforce 审计失败 503 fail-closed 不同）。
- **enforce 模式下 route-PEP 的 DENY 不写 `authorization_decisions` 行**（`pep.ts` L327–347：DENY 走 `denyRoute` 后直接返回，不调用 `recordRouteDecision`）；shadow 模式 PERMIT/DENY 都写。若需覆盖 enforce DENY 的决策行，必须另立卡改 route-PEP 拒绝路径（不在本契约范围）。
- 只读 OBS 请求本身可由 route-PEP 写入 `mkt.session.read` 决策行（见 §7“零业务副作用≠零写入”）。

#### 4.3.5 索引建议（另卡，expand-only）

`authorization_decisions` 增长后，`loadAuthorizationDecision` 的 `WHERE resource=$1 OR resource=$2 OR (environment->>'sessionId')=$1 OR subject=$3` 可能退化；建议**另立卡**评估（expand-only，不改本契约语义）：

```sql
-- 建议评估（不在本卡实施）
CREATE INDEX IF NOT EXISTS idx_authz_decisions_resource ON authorization_decisions (resource);
CREATE INDEX IF NOT EXISTS idx_authz_decisions_env_session ON authorization_decisions ((environment->>'sessionId'));
-- 视 EXPLAIN 结果再评估 subject 索引（查询含 OR subject=$grantId）
```

#### 4.3.6 与 route-PEP 决策行的并存语义（N-3）

同一 E-01 请求可能写**多条** `authorization_decisions`（task-42 E-01 行 + route-PEP 决策行）；消费方**不得假设 `request_id` 唯一**：

| 行类型 | `action` | `resource` | `decision` / `reason` | `environment` 特征 | 语义 |
|---|---|---|---|---|---|
| E-01 allow | `mkt.session.create` | `market-session:<sessionId>` | `ALLOW` / `SESSION_CREATE_ALLOWED` | `source=e01.session.create`, `sessionCreated=true` | **会话级授权证据**（OBS 第 4 项取此） |
| E-01 deny | `mkt.session.create` | `market-session-request:<digest>` | `DENY` / E-01 错误码 | `source=e01.session.create`, `sessionId=null` | E-01 拒绝审计证据 |
| route-PEP shadow（E-01 路由） | `mkt.session.create` | `market:*` | `DENY` + reason ∈ {`NO_MATCHING_POLICY`, `NO_ROLE_ASSIGNMENT`, `EXPLICIT_DENY`}；策略允许时 `PERMIT`/`EXPLICIT_ALLOW` | `pepMode=shadow`, `routeId`, `enforced`, `diff`, `cacheHit`（无 `source`） | **路由级 PDP 影子观测，不是会话最终结论**；shadow 不拦截 |
| route-PEP 读路径（详情/Manifest） | `mkt.session.read` 等 | `market-session:<sessionId>` | `PERMIT`/`DENY` | `pepMode` | 路由级读取决策 |

- **N-3 实测**：同一成功请求可有 route-PEP shadow `DENY(NO_MATCHING_POLICY, resource=market:*)` + E-01 `ALLOW` 各一条；header-key 重放还会额外产生 shadow 行。`request_id` 聚合会同时看到 DENY/ALLOW，属预期。
- **shadow reason 不是单一值（PHASE1-CLOSURE QA Info）**：PDP 依主体/策略返回，常见：
  - `NO_MATCHING_POLICY`：主体有角色但无匹配策略（如 human 用户）；
  - `NO_ROLE_ASSIGNMENT`：主体无角色归属（生产 node 身份场景实测）；
  - `EXPLICIT_DENY` / `EXPLICIT_ALLOW`：显式规则命中（PERMIT 时）；
  - 消费方**不得只按 `reason='NO_MATCHING_POLICY'` 过滤 shadow 行**；应按 `action='mkt.session.create' AND resource='market:*' AND environment->>'pepMode'='shadow'` 过滤，reason 仅作展示/归因。
- **OBS 不受影响**：`loadAuthorizationDecision` 按 `resource`/`environment.sessionId`/`subject` 命中，且优先 `action=mkt.session.create`；shadow 行 `resource=market:*` 不匹配会话查询。
- **审计消费方正确查询示例**：

```sql
-- 1) 某会话的 E-01 授权结论（推荐）
SELECT * FROM authorization_decisions
 WHERE action = 'mkt.session.create'
   AND resource = 'market-session:' || :sessionId
 ORDER BY decided_at DESC;

-- 2) 某请求的 E-01 deny（早期拒绝 request_hash 可能为 NULL，用 request_id + resource 前缀）
SELECT * FROM authorization_decisions
 WHERE action = 'mkt.session.create'
   AND resource LIKE 'market-session-request:%'
   AND request_id = :requestId;

-- 3) route-PEP shadow 行（用于对账/观测；不是会话拒绝）
SELECT * FROM authorization_decisions
 WHERE action = 'mkt.session.create'
   AND resource = 'market:*'
   AND environment->>'pepMode' = 'shadow';

-- 4) 只取 E-01 行（排除 route-PEP）
SELECT * FROM authorization_decisions
 WHERE action = 'mkt.session.create'
   AND environment->>'source' = 'e01.session.create';
```

- 不建议 `WHERE request_id=:rid ORDER BY decided_at LIMIT 1` 作为“该请求的授权结论”；同一请求可能有多行，且 shadow DENY 不代表会话被拒。应按 `action + resource`（或 `environment->>'source'`）过滤后再聚合。

## 5. 执行证据 DTO（来自 `task_run.result.events`）

### 5.1 来源与解析

- 来源：`task_run.result->'events'`（JSONB 数组；事件项形如 `{ "event": { "type": "...", ... }, ... }`）；只读摘要，**不返回原始事件全量**（避免泄漏敏感参数/输出）。
- 任务选择：`task_run.session_id = :sessionId`（C2-1 绑定）；无绑定历史任务不猜测、不按时间关联。
- 事件类型映射（实测）：
  - `assistant/message` → `counts.assistantMessage`；最后一条作为 `finalOutput.text`（截断）。
  - `tool/call` → `counts.toolCall`；提取工具名与参数摘要。
  - `tool/result` → `counts.toolResult`；提取结果摘要/成功标志。
  - 其他（`turn/start`、`turn/end`、PEP decision 等）→ `counts.other`。
- 错误：事件中 `error`/失败 `tool/result`/任务 `result.error` → `errors[]`（`type/message/at`；message 截断、去敏）。
- 截断（两个层级，勿混用）：
  1. **详情顶层 `truncated`**：仅表示 `tasks[]` 被截断（总数 > 20 时 `true`，只返回最近 20 条）；见 §4.1.1。
  2. **`tasks[].executionEvidence.truncated`**：该任务的摘要（单摘要 ≤500 字符、`finalOutput.text` ≤2000 字符）或 `toolCalls` 超过 100 条时置 `true`。
  - 代码事实：顶层 `truncated` 只按 tasks 数量，`toolCalls` 截断不升级为顶层 `truncated`（与 QA N-10 表述差异已在 §4.1.1 标注）。

### 5.2 缺失语义

| 情况 | 返回 |
|---|---|
| 无 `result` 或 `result.events` 为空/非数组 | `executionEvidence.available=false`、`reason="EXECUTION_EVENTS_NOT_RECORDED"`；任务仍返回 |
| `task_run.result` 为历史格式/无法解析 | 同上（不 500） |
| 任务无 `session_id` 绑定 | 不出现在 `tasks[]`；`missing` 增加 `LEGACY_TASK_WITHOUT_SESSION_BINDING` |
| 事件字段缺失（如无最终 assistant 消息） | `finalOutput:null`，不视为错误 |
| 敏感字段 | 默认仅摘要；不返回完整参数/输出原文；审计/页面按权限展示 |

## 6. 缺失语义（统一规则）

1. **不可得字段一律返回 `null` + `reason`**（段级 null + `missing[]` 条目），HTTP 200；**不得 500**。
2. 只有基础设施故障（DB 不可用、查询超时、内部异常）才返回 5xx（`INTERNAL`/`AUTHORIZATION_UNAVAILABLE`），并带 `requestId`；**不得把"缺数据"伪装成 5xx**。
3. 缺失 reason 枚举（建议）：

| reason | 含义 |
|---|---|
| `RUNTIME_SESSION_NOT_RECORDED` | 无 DSH runtime session 关联（历史/未上报） |
| `PDP_DECISION_NOT_RECORDED` | **无任何决策行**（E-01 会话级 `mkt.session.create` 与 route-PEP 路由级均未命中）；仅有授权快照。E-01 正常会话创建后通常不应再出现该 reason（task-42） |
| `READY_EVIDENCE_NOT_RECORDED` | 无 Ready 证据/loadReport |
| `MANIFEST_NOT_RECORDED` | 无 SessionManifest 行 |
| `ROLE_BASELINE_NOT_RECORDED` | 无法解析 RolePackage→RoleDefinition |
| `RELEASE_NOT_RECORDED` | 无法解析 Release/Artifact |
| `ASSET_DEPENDENCIES_NOT_RECORDED` | 无 role_package_assets/Manifest entries |
| `NODE_BINDING_NOT_RECORDED` | 无 flt_dsh_resource |
| `ASSIGNMENT_NOT_RECORDED` | 无匹配 runtime_assignments |
| `TASK_NOT_RECORDED` | 无 session 绑定任务 |
| `EXECUTION_EVENTS_NOT_RECORDED` | 无 result.events |
| `LEGACY_TASK_WITHOUT_SESSION_BINDING` | 历史任务 `session_id IS NULL`（C2-1 前） |
| `TIMELINE_PARTIAL` | 时间线缺段 |
| `NODE_LOCAL_PATH_NOT_SERVED` | 原字段为节点本地路径，仅附注不可访问 |
| `ATTESTATION_NOT_RECORDED` | **P11-140/153 新增**：`node` 有绑定但 attestation 记录缺失/不完整（无 digest 或无 expiry）；`node.attestation.state=null`，`missing[]` 字段为 `node.attestation` |

4. `missing[]` 元素：`{ "field": "<JSON path>", "reason": "<枚举>" }`；同一字段只出现一次；reason 不得用 HTTP 错误码替代。

## 7. 权限、租户隔离与只读保证

| 项 | 规则 |
|---|---|
| 认证 | 无 token/无效 token → **401**。**401 形状由平台全局钩子决定**：生产实测为 `{"error":"unauthorized"}`，在进入路由前返回；因此路由级 `AUTHENTICATION_REQUIRED` 错误码对本端点**不适用**（N-3，方案 a）。全局 401 形状统一是独立事项（本卡不做，若要做须另立卡，方案 b）。 |
| 动作 | `mkt.session.read`（已注册；人类只读复用，不新增 Action） |
| 租户 | `:tenantId` 必须 ∈ 调用者租户成员；跨租户 → 403 `TENANT_MEMBERSHIP_REQUIRED`/`AUTHORIZATION...`（按 §6.2 目标码；legacy 下 `AUTHZ_DENIED`） |
| 对象 | `sessionId` 不属于 `tenantId` → 404 `RESOURCE_NOT_FOUND`（不泄露存在性） |
| 只读 | **零业务副作用**：不触发 LOADING、不修改任何业务状态表；查询前后 `market_session.status`、`market_lease.status`、`task_run.status` 必须不变（测试断言） |
| 审计 | **允许写审计**：只读请求可由全局 route-PEP 写 `authorization_decisions` 审计行（OBS QA N-8 实测）；业务状态表不得变。审计记录 actor、tenantId、sessionId、outcome、requestId；敏感原文不落审计 |
| route-security | 两个端点需登记（principal `human`、action `mkt.session.read`、tenantScope `resource`、audit `metadata`；实现时校验 tenantId 成员） |

## 8. 路径偏差登记

| 项 | 内容 |
|---|---|
| Human 建议 | `GET /api/tenants/{tenantId}/sessions`、`.../sessions/{sessionId}` |
| 项目实现 | `GET /api/v1/tenants/:tenantId/sessions`、`GET /api/v1/tenants/:tenantId/sessions/:sessionId` |
| 理由 | 项目既有 API 均以 `/api/v1/**` 为版本化前缀（`governance/src/*`、`console/src/api.ts`、`route-security` 全局认证与 Action 注册均按该前缀）；不带版本前缀会绕过/分叉既有路由安全与客户端基址约定；`/api/tenants` 若由网关提供别名，属网关映射，不是 EAAGP 内部契约 |
| 兼容 | 不提供未版本化别名；如有历史调用方，由 Manager 决定是否在网关加只读代理（不在本契约） |

## 9. 模型补充（交 task-21 v51 定稿）

### 9.1 DSH Runtime Session 关联（推荐：`task_run` 加列，不建独立表）

- 关系：一个 `task_run` 至多关联一个 DSH runtime session（0..1）；用 `task_run` 列即可，避免额外 join。
- v51（expand-only，示意；task-21 实施）：

```sql
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_ref TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_status TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_started_at TIMESTAMPTZ;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_ended_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_task_run_session_created
  ON task_run (session_id, created_at DESC);
```

- 上报方：node-agent 在任务开始/结束/结果中显式上报 `runtimeSessionRef`（若 DSH 提供）；历史不回填；缺失 → `RUNTIME_SESSION_NOT_RECORDED`。
- 禁止：从 `result.events[*].sessionId` 推断（F2）；把节点本地路径当成 runtime session。
- 若未来需要一 TaskRun 多 runtime session，再升级为 `runtime_session_link` 表（本批不做）。

### 9.2 查询索引

- `market_ready_evidence(session_id, received_at DESC)` 已存在；
- `task_run(session_id, created_at DESC)` 新增（v51）；
- `market_session(tenant_id, status, created_at DESC)` 已存在；
- `task_run_lease_binding(session_id,status)` 已存在（v50）。

## 10. 9 类信息交付对照（当前可完整提供 vs 需 task-21 补模型）

| # | 9 类信息 | 当前可提供 | 说明/缺口 |
|---|---|---|---|
| 1 | Role/Release | ✅ 完整 | `market_session`+`market_grant`+release 图；legacy 数据可能缺 grant 快照 → reason |
| 2 | AssetVersion/依赖 | ✅ 完整（新数据） | `role_package_assets`+`asset_version`+manifest entries；E3-7 前的空包可能无行 → reason |
| 3 | SessionManifest | ✅ 完整 | `market_session_manifest` |
| 4 | PDP 授权结果 | ✅（task-42 后） | 授权快照 + **E-01 会话创建决策行**（allow `market-session:<sessionId>` / deny `market-session-request:<digest>`；§4.3）；OBS `decision` 对象含 `decision/reason/reasonCode/policyVersion/decidedAt/decisionId`；无任何命中行时才 `null + PDP_DECISION_NOT_RECORDED`；enforce route-PEP DENY 不写行（§4.3.4 边界） |
| 5 | 节点部署/激活 | ✅ 完整（有资源） | `flt_dsh_resource`+`runtime_instance`+`runtime_assignments`；无资源/未注册 → reason |
| 6 | Skill 装载结果 | ✅ 完整 | `market_ready_evidence.evidence.loaded`（现网）或 `evidence.loadReport.loaded`（历史/契约），读取兼容；`path` 仅附注 |
| 7 | DSH Runtime Session | ❌ 需 task-21 | 当前恒 `null + RUNTIME_SESSION_NOT_RECORDED`；v51 加列 + node 上报后完整 |
| 8 | 关联 Task/执行摘要 | ✅ 完整（C2-1 后新任务） | `task_run.session_id` + `result.events`；C2-1 前历史任务无绑定 → reason |
| 9 | 生命周期时间线 | ◐ 基本完整 | 主体时间戳齐全；缺段标 `TIMELINE_PARTIAL` |

> 结论：**7 类完整（含 task-42 补齐的 #4）、1 类部分（#9 时间线缺段标 `TIMELINE_PARTIAL`）、1 类需 task-21（#7 runtime session）**。task-21 的最小模型改动即 §9.1 的 4 个列 + 一个索引；E-01 决策记录已由 task-42 补齐（§4.3），剩余边界为 **enforce 模式 route-PEP DENY 不写决策行**（需另立卡改 route-PEP 拒绝路径）与 `authorization_decisions` 索引评估（另卡，§4.3.5）。

## 11. 与 Task Order / lease 契约的一致性自查

| 检查项 | 要求 | 本契约 | 结论 |
|---|---|---|---|
| 两个只读端点 | 列表/详情路径与 DTO | §3/§4 | 一致 |
| 2 个端点均 `/api/v1/tenants/...` | 路径偏差登记 | §8 | 一致 |
| 9 类信息字段来源 | DB 为主、节点仅证据 | §4.2 | 一致 |
| 禁止节点本地文件唯一来源 | Ready 证据 `path` 仅附注（兼容 `loaded`/`loadReport` 两种落库形状） | §2.1/§4.2/§6 | 一致 |
| 缺失 null+reason、不得 500 | 统一规则 | §6 | 一致 |
| 执行证据来自 result.events | 计数/最终输出/错误 | §5 | 一致 |
| 权限/租户隔离 | 401/403、`mkt.session.read` | §7 | 一致 |
| 只读不改变状态 | 查询前后断言 | §7 | 一致 |
| 历史任务 `session_id IS NULL` | 只读兼容、不猜测 | §4.2 #8/§6 | 一致 |
| runtime session 不得由事件 sessionId 推断 | 显式字段/缺失 reason | §2.1/§9.1 | 一致 |
| task-21 模型最小改动 | v51 列 + 索引 | §9 | 一致（供 task-21 定稿） |
| lease 契约默认 enforce | task-19/C2 §9.1 | [lease-generation.md](./lease-generation.md) §6.5 已修正 | 一致 |
| E-01 会话级决策落库 | task-42 实现；OBS 第 4 项 | §4.1.2/§4.3：`reasonCode` additive、allow/deny resource 约定、id 幂等、审计 warn、route-PEP 区分 | 一致（代码事实） |
| enforce route-PEP DENY 不写决策行 | 既有语义；task-43 边界声明 | §4.3.4 明确 NOT RUN，需另立卡覆盖 | 一致 |
| E-01 deny `request_hash` 口径 | P1-STABILITY QA N-1 → task-47 前移 | §4.3.1：完整摘要 handler 入口/门禁前计算；早期 403 写完整 hash；仅 body 无 E-01 字段为 NULL；不再有部分参数兜底 | 一致（代码事实 `7f8cabe`） |
| E-01 deny `resource` stable 优先级 | task-47：idemKey → 完整 requestHash → requestId | §4.3.2：同 payload 无 idemKey 时同 resource、id 因 request scope 不同；同 idemKey 才同 id 去重 | 一致（代码事实） |
| route-PEP shadow 与 E-01 行并存 | P1-STABILITY QA N-3 | §4.3.6：action+resource 区分、request_id 非唯一、正确查询示例 | 一致 |
| E-01 `tenant_id` 口径 | PHASE1-CLOSURE QA N-2 | §4.3.1：`tenant_id` 为调用者租户（`auditTenantOf`），与 `request_hash` 的请求声明 tenant 区分；跨租户 403 不伪造请求租户 | 一致（代码事实） |
| route-PEP shadow `reason` 示例 | PHASE1-CLOSURE QA Info | §4.3.6：`NO_MATCHING_POLICY`/`NO_ROLE_ASSIGNMENT`/`EXPLICIT_DENY`/`EXPLICIT_ALLOW`；按 action+resource+pepMode 过滤，不按单一 reason | 一致（PDP code-fact） |
| §6.2 17 目标码 | 不放宽 | §7 引用；本契约不新增目标码 | 一致 |
| P11-140/153 attestation health | 新嵌套 `attestation`（state/expiresAt/valid）；保留 `attestationDigest`；不改错误码/只读 | §3.1/§4.1/§4.1.3/§6.3；完整契约 `p11-140-153-attestation-health.md`；测试见 `docs/ops/p11-140-attestation-health-evidence-20261223.md` | 一致（additive） |

## 12. NOT RUN

- 未改代码/Migration/注册表；未实现两个端点/查询/页面；未建 v51 列；未跑测试/DB/真实 curl。
- 本契约 `proposed`；task-21~23 在契约评审通过前不得动代码。

## 变更记录

| 日期 | 原因 | 变更 | 影响面 |
|---|---|---|---|
| 2026-11-23 | OBS QA **N-3**（401 形状） | §7 认证：明确 401 由平台全局钩子返回 `{"error":"unauthorized"}`（进入路由前），路由级 `AUTHENTICATION_REQUIRED` 不适用；全局统一另立卡（方案 a，本卡不做方案 b） | **无代码变更**；仅契约措辞 |
| 2026-11-23 | OBS QA **N-4**（落库字段名） | §2.2 F4、§4.2 #6、§10 #6：现网写侧为 `evidence.loaded/degraded/failures`（顶层），历史/契约为 `evidence.loadReport.*`；读取兼容两者（`asObject(loadReport) ?? evidence`），写侧维持现状 | **无代码变更**；仅契约措辞 |
| 2026-11-23 | OBS QA **N-8**（只读审计） | §2.1 原则 5、§7 只读/审计：明确“零业务副作用 ≠ 零写入”；只读接口允许写 `authorization_decisions` 审计行，不得改业务状态表 | **无代码变更**；仅契约措辞 |
| 2026-11-23 | OBS QA **N-7**（Demo 会话） | 契约侧仅交叉引用：历史会话无执行事件时 `EXECUTION_EVENTS_NOT_RECORDED` 属预期；Demo 会话选择在 Task Order §2 修正 | **无代码变更**；仅文档 |
| 2026-11-23 | OBS QA **N-10**（未登记字段） | §4.1 DTO 补 3 字段：详情顶层 `truncated`（boolean，仅 tasks>20）、`runtimeSession.taskRunId`（string\|null）、`node.runtime.lastHeartbeat`（ISO\|null）；新增 §4.1.1 类型/语义/缺失表，§5.1 区分顶层/任务级截断；标注 QA N-10 表“toolCalls>100 也置顶层 truncated”与代码事实不一致（以代码为准） | **无代码变更**；仅契约文档补登记 |
| 2026-11-24 | **task-42 / OBS 第 4 项**（E-01 会话级决策落库） | 新增 §4.1.2 `authorization.decision` 形状（补登记 `reasonCode`，`reason` 保留；含 decision/policyVersion/decidedAt/decisionId/选择优先级）；新增 §4.3 E-01 会话创建决策语义（allow `market-session:<sessionId>`+`environment.sessionId`、deny `market-session-request:<digest>` 不伪造 sessionId、内容寻址 id + `ON CONFLICT DO NOTHING`、审计失败仅 warn、与 route-PEP 行区分）；更新 §4.2 #4/§6/§10 #4/结论；记录边界（enforce route-PEP DENY 不写决策行）与索引建议（另卡） | **无代码变更**；仅契约文档补登记 |
| 2026-11-24 | **P1-STABILITY QA N-1/N-3**（task-45，契约收口） | §4.3.1 `request_id`/`request_hash` 拆分并明确最小保证：可计算时必写、早期 403 允许 NULL（替代追溯：request_id/请求级 resource/subject/tenant/environment.reasonCode）；新增 §4.3.6「与 route-PEP 决策行的并存语义」（按 action+resource 区分、`request_id` 非唯一、正确 SQL 查询示例、shadow DENY 不等于会话拒绝） | **无代码变更**；仅契约文档 |
| 2026-11-24 | **task-47**（E-01 requestDigest 前移 + 移除部分参数兜底，commit `7f8cabe`） | §4.3.1 更新 code-fact：完整 requestDigest 在 handler 入口/资源门禁前计算（`e01RequestDigestOf`/`earlyRequestDigestOf`），早期 403 写完整 hash，仅 body 无 E-01 字段为 NULL；`session-authz-decision` 不再生成兜底摘要；§4.3.2 更新 deny `resource` stable 优先级（idemKey → 完整 requestHash → requestId）及审计去重影响；§11 一致性表同步 | **无代码变更**；仅契约文档 |
| 2026-11-24 | **PHASE1-CLOSURE QA N-2 + Info** | §4.3.1 `tenant_id` 改为**调用者租户**口径（`auditTenantOf`；解析失败回退调用者，不伪造 body 请求租户），并说明与 `request_hash` 请求声明 tenant 的区别（跨租户 403 可同时出现 tenant-a 列 + tenant-b hash）；§4.3.6 补全 route-PEP shadow reason 示例集合（`NO_MATCHING_POLICY`/`NO_ROLE_ASSIGNMENT`/`EXPLICIT_DENY`/`EXPLICIT_ALLOW`），明确不得只按单一 reason 过滤；§11 同步 | **无代码变更**；仅契约文档 |
| 2026-12-23 | **P11-140/153 attestation health（additive）** | 新增 §4.1.3：详情/列表 `node.attestation = { state, expiresAt, valid }`；保留 `attestationDigest`；新增 `ATTESTATION_NOT_RECORDED`；明确 canonical→item-153 映射、等号边界 fail-closed、与 digest/会话 pin digest 关系、`SUSPENDED` 不映射 REVOKED、403/404 不变；完整契约见 `p11-140-153-attestation-health.md` | **代码 additive**：`session-observability.ts`（列表/详情）、`session-api.ts`（E-02 `session.resource.attestation`）、新增 `delivery/attestation-health.ts`；不改 UI/FLT canonical DTO/签名 Manifest 正文/错误码；无迁移 |
