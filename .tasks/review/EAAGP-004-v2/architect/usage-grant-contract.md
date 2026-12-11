# UsageGrant 契约（Session 使用权）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `M-02`/`M-03`/`M-05`/`M-07`、`DD-24`/`DD-25`/`DD-30`；[product-mode-integration.md](../product-mode-integration.md) §5.2/§6.1/§7；[session-resource-delivery.md](../session-resource-delivery.md) §4
- 上游事实：`governance/db/schema.sql`（`users.dept`，无岗位表）、`governance/db/migration-v31-orgsync.sql`（仅 `org_sync_run`）、`governance/src/approvals.ts`、`governance/src/v1.ts` L364–377（`approvals` 表仅 GET/decide，无创建 API）
- 效力：`proposed` 契约，不是已批准接口；不得据此修改生产代码、Migration 或 SEC 注册表。

## 1. 定位

UsageGrant 是 **Session-driven 模式的唯一使用权凭证**：主体是**组织岗位**（不是个人、不产生 per-user 安装），长期有效，在 RolePackage 声明范围内**只减不增**地裁剪能力，并被审批（`market-agent-grant`）与审计绑定。

它回答四个问题：

1. 谁（组织岗位集合）可以在哪个租户、哪些执行环境里使用；
2. 使用哪个**精确版本**（ListingRevision → RolePackage/Release + digest）；
3. 能用哪些能力子集（Skill/Tool/Context/DataScope）；
4. 何时失效（撤销、岗位失效、到期、被取代）。

## 2. 不变量

| ID | 不变量 |
|---|---|
| GR-INV-01 | 授权对象只能是**组织岗位**（`orgPositionIds[]`），个人通过岗位归属继承；离岗/岗位停用即失去访问（M-02） |
| GR-INV-02 | 能力集必须 ⊆ ListingRevision 的 `capabilityManifest` ⊆ RolePackage 声明；裁剪只减不增 |
| GR-INV-03 | 绑定精确版本：`listingRevisionNo + revisionDigest + rolePackageId + releaseId + releaseContentDigest`；禁止 latest |
| GR-INV-04 | 激活前必须审批通过；审批绑定 `payloadHash`；参数/范围/版本变化使旧审批失效（PR-26） |
| GR-INV-05 | 不产生 per-user InstallSnapshot；只要求池级部署/可用性证据 + 资源注册（M-03/PR-27） |
| GR-INV-06 | 撤销/停用：新任务/新会话立即拒绝；运行中会话**立即终止**（安全点、partial，M-07/PR-32） |
| GR-INV-07 | 已完成事实不改写；历史证据按权限可查（BRB-R6 修订口径） |
| GR-INV-08 | 运行期每次工具调用由 PEP 重新校验 Grant 能力子集 + 数据范围；缓存不得替代 PEP（PR-26/REQ-MKT-009） |
| GR-INV-09 | Grant 失效不影响其审批/审计历史；状态流转 append-only 证据 |

## 3. 数据模型

### 3.1 对象定义

```json
{
  "grantId": "agr.<ulid>",
  "tenantId": "tenant-a",
  "status": "DRAFT | PENDING_APPROVAL | ACTIVE | REJECTED | REVOKED | EXPIRED | SUPERSEDED",
  "subject": {
    "type": "ORG_POSITION",
    "orgPositionIds": ["pos.quality.analyst", "pos.dept.quality"],
    "orgPositionSource": "SEC | MKT_PROJECTION",
    "orgPositionDigest": "sha256:..."
  },
  "listing": {
    "listingId": "lst_...",
    "revisionNo": 3,
    "revisionDigest": "sha256:...",
    "listingStatusAtGrant": "PUBLISHED"
  },
  "source": {
    "rolePackageId": "rpkg_001",
    "packageDigest": "sha256:...",
    "releaseId": "rel_001",
    "releaseContentDigest": "sha256:...",
    "evaluationRunId": "evr_001",
    "evaluationDigest": "sha256:..."
  },
  "allowedCapabilities": {
    "skills":   [{ "skillId": "skill.quality.anomaly-analysis", "version": "1.4.0", "contentDigest": "sha256:..." }],
    "tools":    [{ "toolId": "tool.mes.read_workorder", "version": "2.1.0", "schemaDigest": "sha256:...", "executionMode": "CONNECTOR" }],
    "contexts": [{ "contextRef": "ctx.quality.workorder", "version": "1.0.0" }],
    "dataScopes": ["QMS-READ"]
  },
  "capabilityDigest": "sha256:...",
  "environmentConstraints": {
    "tenantId": "tenant-a",
    "fleetTags": ["plant-shanghai", "quality-desk"],
    "registeredResourceRequired": true,
    "allowedResourceIds": [],
    "requiredRuntimeVersion": ">=0.2.1",
    "allowedExecutionModes": ["GATEWAY", "CONNECTOR"]
  },
  "effectiveAt": "2026-11-11T06:00:00Z",
  "expiresAt": null,
  "revokedAt": null,
  "revokedBy": null,
  "revokeReason": null,
  "supersededBy": null,
  "approval": {
    "approvalId": "apr_...",
    "kind": "market-agent-grant",
    "payloadHash": "sha256:...",
    "status": "APPROVED",
    "decidedAt": "2026-11-11T05:58:00Z"
  },
  "requestedBy": { "userId": "lisi", "orgPositionIds": ["pos.quality.manager"] },
  "purpose": "质量部分析岗日常异常分析",
  "dataScopesRequested": ["QMS-READ"],
  "idempotencyKey": "req-...",
  "auditRefs": ["evt_..."],
  "createdAt": "2026-11-11T05:50:00Z",
  "updatedAt": "2026-11-11T05:58:00Z",
  "revision": 1
}
```

### 3.2 字段规则

1. **主体**：`orgPositionIds` 非空；每个岗位必须 ACTIVE 且属于 `tenantId`；`orgPositionDigest` 是审批时岗位集合快照的 digest，运行期若岗位集合变化，以**当前有效岗位**重新计算交集（只减不增）。
2. **裁剪**：四个维度独立裁剪；空数组 = 无该维度能力（默认最小集，不隐式"全部"）；`capabilityDigest` = digest(canonical(allowedCapabilities))，审批与运行期均校验。
3. **版本**：`listingRevisionDigest` 与 `releaseContentDigest` 同时固定；任一被 `SUPERSEDED` 不影响已 ACTIVE 的 Grant（版本固定），但**新会话**使用同一 Grant 时仍解析到该固定版本；Listing 下架不追溯撤销已签发 Grant（需显式撤销）。
4. **有效期**：默认长期（`expiresAt=null`）；可设置到期时间，到期后状态转 `EXPIRED`。岗位失效/离岗由 SEC/企业身份同步触发批量撤销（OQ-28 方案确定后落地）。
5. **环境约束**：`registeredResourceRequired=true` 由 M-03 固定；`allowedResourceIds` 为空表示"约束范围内任意已注册资源"；不允许跨租户。
6. **不可变字段**：`listing/revision/source/allowedCapabilities/environmentConstraints` 在审批后不可变；变化 = 新 Grant（或新 revision 后重新审批），旧 Grant `SUPERSEDED`。

### 3.3 存储（建议，Migration 未编写）

```text
market_grant
  grant_id TEXT PK
  tenant_id TEXT NOT NULL
  status TEXT NOT NULL
  subject_json JSONB NOT NULL
  subject_digest TEXT NOT NULL
  listing_id TEXT NOT NULL
  revision_no INT NOT NULL
  revision_digest TEXT NOT NULL
  role_package_id TEXT NOT NULL
  package_digest TEXT NOT NULL
  release_id TEXT NOT NULL
  release_content_digest TEXT NOT NULL
  evaluation_run_id TEXT
  evaluation_digest TEXT
  allowed_capabilities JSONB NOT NULL
  capability_digest TEXT NOT NULL
  environment_constraints JSONB NOT NULL
  effective_at TIMESTAMPTZ NOT NULL
  expires_at TIMESTAMPTZ
  revoked_at TIMESTAMPTZ
  revoked_by TEXT
  revoke_reason TEXT
  superseded_by TEXT
  approval_id TEXT
  approval_kind TEXT NOT NULL DEFAULT 'market-agent-grant'
  approval_payload_hash TEXT NOT NULL
  requested_by JSONB NOT NULL
  purpose TEXT
  idempotency_key TEXT NOT NULL
  revision INT NOT NULL DEFAULT 1
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  UNIQUE (tenant_id, idempotency_key)
  UNIQUE (tenant_id, approval_id)
索引：status、tenant_id + subject?（JSONB GIN）、release_id、expires_at
```

> 归属：MKT 新增表；不修改 AST/RBR/SEC 现有表。SEC 审批仍是权威，`approvalId` 只做引用与快照。

## 4. 状态机

```mermaid
stateDiagram-v2
  [*] --> DRAFT: 创建草稿(组织岗位/裁剪/环境)
  DRAFT --> PENDING_APPROVAL: 提交(market-agent-grant)
  PENDING_APPROVAL --> ACTIVE: SEC 审批通过 + payloadHash 一致
  PENDING_APPROVAL --> REJECTED: 驳回
  PENDING_APPROVAL --> DRAFT: 撤回/参数变更(旧审批失效)
  ACTIVE --> REVOKED: 撤销/岗位失效/租户停用
  ACTIVE --> EXPIRED: 到期
  ACTIVE --> SUPERSEDED: 新版本/新 Grant 生效
  REJECTED --> [*]
  REVOKED --> [*]
  EXPIRED --> [*]
  SUPERSEDED --> [*]
```

**合法流转与命令/事实区分**

| 目标 | 允许来源 | 命令/事实 | 说明 |
|---|---|---|---|
| PENDING_APPROVAL | DRAFT | 命令 | 提交时生成 canonical proposal + payloadHash，创建 SEC 审批待办 |
| ACTIVE | PENDING_APPROVAL | 事实（审批结果） | 只有 SEC 决策 `APPROVED` 且 `expectedPayloadHash` 一致才生效 |
| REJECTED | PENDING_APPROVAL | 事实 | 不创建会话权限 |
| DRAFT | PENDING_APPROVAL | 命令（撤回）/事实（审批过期） | 变更任何审批字段 → 旧审批 INVALIDATED |
| REVOKED | ACTIVE | 命令 | 新任务/会话拒绝 + 运行中立即终止；幂等 |
| EXPIRED | ACTIVE | 事实（时间到达，服务端定时） | 到期扫描 |
| SUPERSEDED | ACTIVE | 命令/事实（新 Grant 生效） | 仅当新 Grant 覆盖同主体同 listing revision 且已 ACTIVE |

**并发**：`UPDATE ... WHERE grant_id=$1 AND status=$2 AND revision=$3` CAS；并发撤销与审批通过时，撤销优先（安全侧），通过方收到 409 `GRANT_CONCURRENT_STATE`。审批通过与撤销的竞争窗口必须由 SEC 决策事务 + MKT 二次校验收敛。

## 5. 审批契约（`market-agent-grant`）

### 5.1 创建审批

- MKT 创建 Grant 草稿 → 提交时以 canonical proposal 生成 `payloadHash`：

```text
proposal = { schemaVersion:"eaagp.grant-proposal/v1", tenantId, subject, listingId, revisionNo,
             revisionDigest, rolePackageId, packageDigest, releaseId, releaseContentDigest,
             allowedCapabilities, capabilityDigest, environmentConstraints, purpose, expiresAt }
payloadHash = digest(proposal)
```

- 调用 SEC 创建审批（**当前代码无 `approvals` 创建 API，需 SEC 扩展；MKT 不直接写 SEC 表**）。`kind=market-agent-grant`、`approval_type=market-agent-grant`、`subject_ref=grantId`、`payload_hash`、`expires_at`、`policy_version`。
- 审批待办展示：组织岗位、裁剪后能力清单、数据范围、环境约束、来源证据（RolePackage/Release/Evaluation digest）、风险声明。

### 5.2 决策

- 复用 `POST /api/v1/approvals/{approvalId}/decide`，**需 EXTEND**：校验 kind、`expectedPayloadHash`、审批未过期、请求者具备 `mkt.grant.approve`、职责分离（申请 ≠ 审批）。
- 决策成功 → MKT 将 Grant 置 ACTIVE（写入 approvalId/decidedAt/payloadHash），并发审计事件 `GRANT_ACTIVATED`。
- 决策前参数/范围/版本变化 → 旧审批 `INVALIDATED`，Grant 回 DRAFT 并重新提交。
- **现状差距**：`governance/src/v1.ts` L364–377 的 decide 仅更新状态、不校验 payloadHash/expiresAt/kind；`approvals` 表无创建 API。这属于 SEC 侧扩展，本文件只提案。

## 6. API（建议契约）

统一前缀 `/api/v1/market`；响应错误 `{error:{code,message,requestId,details?}}`；列表 `{items,nextCursor}`。

| # | 方法/路径 | 用途 | 权限 Action（提案，PROPOSED_NOT_REGISTERED） | 幂等 |
|---|---|---|---|---|
| G-01 | `POST /agent-grants` | 创建草稿/提交申请 | `mkt.grant.request` | `Idempotency-Key` + 唯一键 |
| G-02 | `GET /agent-grants?status&tenant&subject&cursor` | 治理面列表 | `mkt.grant.read` | 只读 |
| G-03 | `GET /agent-grants/{grantId}` | 详情（含审批/裁剪/证据） | `mkt.grant.read` | 只读 |
| G-04 | `POST /agent-grants/{grantId}/submit` | 提交审批（DRAFT→PENDING） | `mkt.grant.request` | 幂等 |
| G-05 | `POST /agent-grants/{grantId}/revoke` | 撤销（ACTIVE→REVOKED） | `mkt.grant.revoke` | 幂等（同 reason 返同结果） |
| G-06 | `POST /agent-grants/{grantId}/expire` | 后台到期扫描（内部） | `mkt.grant.manage` | 幂等 |
| G-07 | `GET /dsh/agents` | DSH「我的岗位」（仅注册资源） | `mkt.grant.read` + resource gate | 只读 |
| G-08 | `GET /me/capabilities` | 能力投影（可见/可申请/可执行） | 身份自检 | 只读 |
| G-09 | `POST /dsh/tasks` | 以 Grant 创建会话 Task | `mkt.task.start` | `Idempotency-Key` |

**G-01 请求示例**

```json
{
  "tenantId": "tenant-a",
  "listingId": "lst_001",
  "revisionNo": 3,
  "subject": { "type": "ORG_POSITION", "orgPositionIds": ["pos.quality.analyst"] },
  "allowedCapabilities": {
    "skills": ["skill.quality.anomaly-analysis@1.4.0"],
    "tools": ["tool.mes.read_workorder@2.1.0"],
    "contexts": ["ctx.quality.workorder"],
    "dataScopes": ["QMS-READ"]
  },
  "environmentConstraints": { "fleetTags": ["plant-shanghai"], "registeredResourceRequired": true },
  "purpose": "质量异常分析",
  "expiresAt": null
}
```

**响应要点**：201 `{grantId,status:"DRAFT",capabilityDigest,payloadHash?}`；提交后 202 `{status:"PENDING_APPROVAL",approvalId}`。

**错误码**

| 代码 | HTTP | 含义 | 处理 |
|---|---|---|---|
| `GRANT_CAPABILITY_NOT_IN_REVISION` | 409 | 裁剪越界/版本不存在 | 拒绝，提示可选能力 |
| `GRANT_INVALID_SUBJECT` | 400 | 岗位为空/非本租户/已失效 | 拒绝 |
| `GRANT_VERSION_NOT_PUBLISHED` | 409 | revision 非 PUBLISHED | 拒绝，禁止 latest |
| `GRANT_NOT_ACTIVE` | 403 | 使用非 ACTIVE Grant | 拒绝会话创建 |
| `GRANT_REVOKED` | 403 | 已撤销 | 拒绝 + 终止运行中会话 |
| `GRANT_EXPIRED` | 403 | 已到期 | 同上 |
| `GRANT_CONCURRENT_STATE` | 409 | CAS 冲突 | 重取后重试 |
| `GRANT_APPROVAL_PAYLOAD_MISMATCH` | 409 | 审批后参数变化 | 旧审批失效，重新提交 |
| `MKT_NO_DEPLOYABLE_RELEASE` | 409 | 固定 Release 不可部署 | 拒绝 |
| `SHR_RESOURCE_NOT_REGISTERED` | 403 | 资源未注册 | 拒绝（不泄露目录） |
| `IDEMPOTENT_CONFLICT` | 409 | 同键异载荷 | 返回首个响应引用 |

## 7. 运行期生效（PEP 判定顺序）

工具调用/会话操作按以下顺序判定，任一失败即 **DENY**（默认拒绝）：

```text
1. 身份：principal 有效 + tenant 匹配 + SSO 会话有效
2. 资源：resourceId REGISTERED + attestation 未过期 + tenant 绑定
3. Grant：status=ACTIVE 且未过期；岗位集合当前有效且交集非空
4. 版本：请求的 release/revision/digest == Grant 固定值
5. 能力：toolId/skillId/contextRef ∈ allowedCapabilities（精确版本）
6. 数据范围：请求范围 ⊆ allowedCapabilities.dataScopes
7. 执行模式：tool.executionMode ∈ allowedExecutionModes
8. 策略：PDP 租户/风险/复核结论（高风险 → AWAITING_REVIEW）
9. 配额/终止：quota 未超；无 TERMINATION_REQUESTED / revocationEpoch 未变
10. 审计：记录 allowed/denied + 依据（grantId/capabilityDigest/policyVersion）
```

**缓存**：允许 DSH 本地缓存"能力投影"用于 UI（≤30s TTL），但工具调用必须回服务端 PEP 或使用短 TTL ToolGrant 本地校验（见 tool-execution-modes 契约）；缓存失效不能替代 PEP。

## 8. 撤销与立即终止

| 触发 | 授权侧动作 | 运行中处理 |
|---|---|---|
| 人工撤销 Grant | Grant→REVOKED（幂等），`revocationEpoch+1` | 撤销该 Grant 下所有 Lease/ToolGrant；推送终止；安全点终止；partial 标记 |
| 组织岗位停用/离岗 | 批量撤销命中岗位的 Grant | 同上 |
| Listing 下架 | 不自动撤销已签发 Grant；新申请拒绝；可人工撤销 | 若不撤销，已授权会话继续（版本固定） |
| 租户停用 | 批量撤销 + 拒绝所有 DSH 门禁 | 立即终止 |
| Grant 到期 | 定时置 EXPIRED | 到期即时终止（会话 TTL 内） |
| 新 Grant 取代 | 旧 Grant SUPERSEDED | 旧会话不热切换；新会话用新 Grant（PR-33） |

- 终止语义详见 [immediate-termination.md](./immediate-termination.md)；已完成事实、已完成 TaskRun/证据不改写。
- 撤销必须**先**阻止新动作（Lease/ToolGrant 失效 + epoch 递增），**再**按安全点终止；不允许"先通知后失效"。

## 9. 审计与证据

| 事件 | 关键字段 |
|---|---|
| `GRANT_DRAFT_CREATED` / `GRANT_SUBMITTED` | grantId、tenant、actor、subjectDigest、capabilityDigest、payloadHash |
| `GRANT_ACTIVATED` / `GRANT_REJECTED` | approvalId、decider、decision、decidedAt、职责分离结果 |
| `GRANT_REVOKED` / `GRANT_EXPIRED` / `GRANT_SUPERSEDED` | reason、actor、effectiveAt、revocationEpoch |
| `SESSION_DENIED` | grantId、reason、requestId、resourceId |
| `TERMINATION_REQUESTED/TERMINATED` | 见 termination 契约 |

证据级别：设计阶段为 E0（无运行证据）；实现验收至少 E2（隔离 DB + 真实节点）。

## 10. 边界情况

1. **岗位集合变化**：新增岗位不扩大既有 Grant 能力（Grant 绑定岗位集合在审批时确定；新增岗位需新 Grant/变更审批）；岗位移除则运行期交集变小，必要时提前终止。
2. **能力为空**：允许"仅会话/无工具"Grant（如只读对话），但 `allowedCapabilities` 全空时需显式 `purpose` 说明；不自动补全。
3. **重复撤销**：幂等，返回首次结果；不重复触发终止。
4. **撤销与开始并发**：开始会话与撤销竞争 → 服务端以 `revocationEpoch`/status CAS 收敛；开始方若在撤销提交后读状态为 ACTIVE，仍须在 Ready 激活前二次校验，失败则不激活。
5. **多租户**：一期单租户内部目录（D2），但所有表/契约带 `tenant_id`，为二期只读共享留扩展点；禁止跨租户 Grant。
6. **历史数据**：无既有 Grant 数据；`market-install` 历史审批/快照不迁移为 Grant（OQ-31 由 Manager/SEC 决定历史查询映射，本契约不伪造等价物）。
7. **过期与时钟**：以服务端时钟为准；DSH 本地时钟偏差 >60s 记录 `clockSkewMs` 并可拒绝续租。

## 11. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-28 | 组织岗位数据源与人员归属同步 | 方案 A：SEC/企业身份提供岗位+归属权威，MKT 建只读投影（`market_org_position_projection`，含 positionId、tenant、status、memberRefs、version、digest）；方案 B：MKT 自建岗位管理（不推荐，形成第二套身份体系） | SEC + Human（BLOCKER） |
| OQ-35 | 裁剪粒度与默认最小集 | 四维独立、显式允许列表、默认空（无能力）；Skill/Tool 精确到版本+digest | Human + SEC |
| OQ-36 | 强制项清单（影响 Manifest） | 见 resource-manifest 契约 §10 | Human |
| OQ-31 | `market-install` 退役历史兼容 | 历史安装快照只读保留；新 Session/Event 不写 InstallSnapshot；审批 kind 历史查询映射由 SEC 提供只读视图 | Manager + SEC |

## 12. 追溯

| 决策/需求/规则 | 落点 |
|---|---|
| M-02 授权主体=岗位、长期、裁剪 | §1、§2 GR-INV-01/02、§3 |
| M-03 无 per-user 安装/资源门禁 | GR-INV-05、§7 第 2 步 |
| M-05 审批 kind | §5 `market-agent-grant` |
| M-07 撤权立即终止 | §8 |
| DD-24 固定版本 | GR-INV-03、§3.2 第 3 条 |
| PR-25/26/27/28/32/33 | §2、§7、§8 |
| REQ-MKT-006/007/009 | §5 固定版本、§6 申请/幂等、§2 GR-INV-08 |
| REQ-MKT-010 审计 | §9 |

## 13. NOT RUN / 待验证

- `NOT RUN`：未创建任何表/API/审批 kind；未执行状态机代码；未连接 DB。
- 待验证：SEC 是否已有"按 kind 查询/创建审批"的扩展计划（design-handoff 标 EXTEND）；`approvals` 表的 `approval_type` 是否就是 kind 字段；组织岗位字段来源。

---

## 勘误注（TC-P1-IMPL-ARC-02，2026-11-14 追加）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。

### E-1 §5.1 proposal 补评估字段（对应原 :194-196；评审 Q-08 第 3 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- proposal 增加 `evaluationRunId`、`evaluationDigest` 两个键：**必含，值为 `string | null`**，不得省略。
- 依据：`contract-rework/sec-approval-api-contract.md:160`（审批契约已含这两个字段）、:205（`null` 与缺失视为不同）；本文件 :61-62（Grant 对象 `source` 已有）、:201（审批待办需展示 Evaluation digest）。

### E-2 §5.2 决策后状态（对应原 :206；评审 Q-08 第 6 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- 原 :206「决策成功 → MKT 将 Grant 置 ACTIVE」已被取代：决策成功后审批 `activationState=ACTIVATION_PENDING`；Grant 只在 MKT 验证激活回执后才置 `ACTIVE`，决策事务内不得置 `ACTIVE`。
- 依据：`contract-rework/sec-approval-api-contract.md:169`、:529-536；该契约 §14 :592 已把本文件 §5.2 列为待改项。
