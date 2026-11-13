# GW 模块 Design Handoff（页面—数据—API 映射）

- 文档状态：**DRAFT / PROPOSED**（设计建议，不是已批准接口；未经 Human 冻结）
- 任务：T4-GW
- 上游：[页面清单与 IA](./information-architecture.md)、[状态矩阵](./ui-state-matrix.md)、[Tool 三执行模式契约](../architect/tool-execution-modes.md)、[详细方案 v3.2](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md) §9.6
- 说明：所有 `mkt.tool.*` Action 与 Gateway API 均为**建议契约**，需 Architect/SEC 在阶段三/四确认；不得据此修改生产代码或 SEC 注册表。

## 1. 页面 → 读模型 → API

| 页面 | 读模型 | API（建议） | 状态 | Action（提案） |
|---|---|---|---|---|
| P-GW-00 总览 | `ToolGatewayOverview` | `GET /api/v1/market/tool-gateway/overview`（聚合；或前端组合 tools/executors/grants/evidence） | 新增（建议） | `mkt.tool.read` |
| P-GW-01 注册表 | `ToolRegistryPage` | `GET /api/v1/market/tools?q&mode&risk&status&cursor` | P20 已列 `/market/tools`（需扩展查询） | `mkt.tool.read` |
| P-GW-02 详情/编辑器 | `ToolRegistryEntry` + `ToolVersion[]` | `GET /api/v1/market/tools/{toolId}?version=`、`GET .../versions` | 新增（建议） | `mkt.tool.read` |
| P-GW-03 执行器健康 | `ExecutorHealthPage` | `GET /api/v1/market/tool-executors?kind&status`、`GET .../{executorId}` | 新增（建议；与 P21 资源关联） | `mkt.tool.executor.read` |
| P-GW-04 ToolGrant | `ToolGrantPage` | `GET /api/v1/market/tool-grants?status&toolId&sessionId&cursor`、`GET .../{grantId}` | 新增（建议；tool-execution-modes §4） | `mkt.tool.grant.read` |
| P-GW-05 证据 | `ToolEvidencePage` | `GET /api/v1/market/tool-executions?decision&toolId&sessionId&cursor`、`GET .../{evidenceId}` | 新增（建议；契约 §6） | `mkt.tool.evidence.read` |
| 详情下钻 | `ToolGrant` / `Evidence` | 同 P04/P05 详情 | — | 同上 |
| 总览告警 | `ToolGatewayAlert` | 可由 overview 聚合返回；或 `GET /market/tool-gateway/alerts` | 新增（建议） | `mkt.tool.read` |

> 所有列表统一 `{items, nextCursor}`；错误统一 `{error:{code,message,requestId}}`；写操作带 `Idempotency-Key`。

## 2. 读模型字段

### 2.1 ToolRegistryEntry（来自 tool-execution-modes §2）

| 字段 | 类型 | 页面 | 说明 |
|---|---|---|---|
| `toolId` / `toolVersion` | string | 全部 | 唯一 `(toolId, toolVersion)` |
| `assetVersionId` | string | 详情 | 关联 Tool Studio/AssetVersion；单一事实来源 |
| `runtimeToolName` / `namespace` | string | 全部 | DSH 执行身份；命名空间冲突阻断 |
| `schemaDigest` | `sha256:` | 详情 | canonical JSON Schema digest；只读 |
| `executionMode` | GATEWAY/LOCAL/CONNECTOR | 全部 | 激活后不可改 |
| `executorRef` | `{kind,ref,version,serverRef,imageDigest}` | 详情/健康 | LOCAL/CONNECTOR 关联 |
| `connectorRef` | string | 详情 | CONNECTOR |
| `riskClass` / `dataClassification` | enum | 全部 | HIGH/MEDIUM/LOW；INTERNAL/CONFIDENTIAL/RESTRICTED |
| `paramConstraints` | object | 详情 | schemaRef/digest、pathAllowlist、commandAllowlist、denyPatterns、maxBytes、timeoutMs、workingDirPolicy、envAllowlist |
| `compensation` | `{mode,operationRef,notes}` | 详情 | NONE/IDEMPOTENT_RETRY/COMPENSATABLE/REQUIRES_MANUAL |
| `offlinePolicy` | `{mode,maxOfflineSeconds}` | 详情 | FORBIDDEN/TTL_ONLY |
| `approvalPolicy` | `{mode,reviewerRole}` | 详情 | NEVER/RISK_BASED/ALWAYS |
| `status` | DRAFT/ACTIVE/DEPRECATED/REVOKED | 全部 | 非法流转拒绝 |
| `owner` / `createdAt` / `revision` | string | 全部 | revision CAS |

### 2.2 ExecutorHealth

| 字段 | 说明 |
|---|---|
| `executorId` / `kind` | LOCAL_EXECUTOR / MCP_CONNECTOR / GATEWAY |
| `version` / `digest` | 执行器/连接器版本与镜像/配置摘要 |
| `resources[]` | 关联 DSH 资源（LOCAL）；mTLS 状态（CONNECTOR） |
| `loadedTools[]` | 已装载工具与版本 |
| `lastHeartbeat` / `status` | HEALTHY/DEGRADED/UNKNOWN/UNREACHABLE |
| `capacity` | 槽位/并发 |
| `errorCode` / `reason` | `TOOL_EXECUTOR_UNAVAILABLE` 等 |
| `updatedAt` | 数据新鲜度 |

### 2.3 ToolGrant

按 `eaagp.tool-grant/v1`：`toolGrantId`、`tenantId`、`sessionId`、`taskRunId`、`resourceId`、`toolId/toolVersion`、`runtimeToolName`、`schemaDigest`、`executionMode`、`enforcementPoint`、`paramConstraintsDigest`、`dataScopes[]`、`policyVersion`、`maxInvocations/usedInvocations`、`issuedAt/expiresAt`、`audience`、`jti`、`revocationEpoch`、`signingKeyId`、`signature`。

页面只展示安全子集：不展示完整签名值（可显示 keyId/验签结果）；不展示敏感参数。

### 2.4 ToolEvidence

按 `eaagp.tool-evidence/v1`：`evidenceId`、`sessionId`、`taskRunId`、`resourceId`、`toolId/toolVersion/runtimeToolName`、`toolGrantId`、`jti`、`policyVersion`、`revocationEpoch`、`decision`、`denyReason`、`argsHash`、`resultHash`、`resultStatus`、`sideEffect{occurred,unknown,compensation}`、`startedAt/finishedAt/durationMs`、`executor`、`prevEvidenceHash`、`signature`。

默认只展示哈希；原文需再授权。

## 3. 写操作 → API → 幂等/审计/权限

| 动作 | API（建议） | 请求要点 | 幂等/并发 | 成功语义 | 权限 | 审计事件 |
|---|---|---|---|---|---|---|
| 注册工具版本 | `POST /api/v1/market/tools` | toolId/version/schema/mode/executor/constraints/risk | `Idempotency-Key`；唯一 `(toolId,version)` | 201 DRAFT | `mkt.tool.manage` | TOOL_REGISTERED |
| 保存草稿 | `PUT /api/v1/market/tools/{toolId}/versions/{version}` | 完整字段 + `If-Match: revision` | revision CAS | 200 DRAFT | `mkt.tool.manage` | TOOL_VERSION_UPDATED |
| 校验 | `POST .../versions/{version}/validate` | — | 只读/幂等 | 校验结果（不改变状态） | `mkt.tool.manage` | TOOL_VALIDATED |
| 激活 | `POST .../versions/{version}/activate` | `expectedSchemaDigest`、风险确认 | 幂等 + 状态机 | ACTIVE（高风险二次确认） | `mkt.tool.activate` | TOOL_ACTIVATED |
| 停用 | `POST .../versions/{version}/deprecate` | reason | 幂等 | DEPRECATED | `mkt.tool.manage` | TOOL_DEPRECATED |
| 吊销 | `POST .../versions/{version}/revoke` | reason | 幂等 | REVOKED；新调用拒绝 | `mkt.tool.revoke` | TOOL_REVOKED |
| 禁用 LOCAL 模式 | `POST /api/v1/market/tool-gateway/local-mode:disable`（建议） | reason、影响范围 | 幂等 | LOCAL 拒绝新调用；回滚=仅 GATEWAY | `mkt.tool.health.manage` | LOCAL_MODE_DISABLED |
| 撤销 ToolGrant | `POST /api/v1/market/tool-grants/{grantId}/revoke` | reason、expectedRevocationEpoch | 幂等/epoch CAS | 后续 DENY；epoch+1 | `mkt.tool.grant.revoke` | TOOL_GRANT_REVOKED |
| 重试心跳 | `POST /api/v1/market/tool-executors/{id}/probe`（建议，只读） | — | 幂等 | 返回最新健康，不修改业务 | `mkt.tool.executor.read` | EXECUTOR_PROBED（可选） |
| 导出证据 | `POST /api/v1/market/audit-exports`（复用） | filter、reason | 幂等任务 | 导出任务 + 审计 | `mkt.tool.evidence.export` | AUDIT_EXPORTED |

**状态机（产品层）**

```text
ToolVersion: DRAFT → (validate ok) → ACTIVE → DEPRECATED → REVOKED
                 └─ 校验失败 → DRAFT（错误展示，不流转）
ACTIVE 版本不可修改执行模式/约束；变更 = 新版本
ToolGrant: ACTIVE → EXPIRED / REVOKED；UNKNOWN 仅表示验签/状态未确认
Executor: HEALTHY ↔ DEGRADED → UNKNOWN / UNREACHABLE（只读投影，不手工改）
```

## 4. 错误码（界面展示）

来自 tool-execution-modes §8，页面必须展示业务解释 + `requestId`：

| 错误码 | 页面场景 |
|---|---|
| `TOOL_NOT_REGISTERED` / `TOOL_REVOKED` | 注册表/详情/证据 |
| `TOOL_EXECUTOR_UNAVAILABLE` | 执行器健康/详情激活 |
| `TOOL_GRANT_INVALID` | Grant/证据 |
| `TOOL_GRANT_EXPIRED`（建议补充） | Grant |
| `TOOL_PARAM_DENIED` | 证据（DENY）/编辑器校验 |
| `TOOL_DATA_SCOPE_DENIED` | 证据 |
| `TOOL_QUOTA_EXCEEDED` | Grant/证据 |
| `TOOL_MODE_MISMATCH` | 详情/证据 |
| `TOOL_NAMESPACE_CONFLICT` | 注册/编辑器 |
| `TOOL_TIMEOUT` | 证据 |
| `TOOL_EVIDENCE_PENDING` | 证据回传 |
| `TOOL_GATEWAY_UNAVAILABLE` | 全局错误态 |
| `TOOL_GATEWAY_FORBIDDEN` | 无权限态 |

## 5. 权限与 Action（PROPOSED_NOT_REGISTERED）

| Action | 用途 | 角色（建议） |
|---|---|---|
| `mkt.tool.read` | 注册表/详情/总览读取 | 全部登录角色（按租户） |
| `mkt.tool.manage` | 注册/编辑/校验/停用 | 工具管理员 |
| `mkt.tool.activate` | 激活（高风险需二次确认） | 工具管理员/安全管理员 |
| `mkt.tool.revoke` | 吊销 | 工具管理员/安全管理员 |
| `mkt.tool.executor.read` | 执行器健康只读 | 运维/安全/审计/工具管理员 |
| `mkt.tool.health.manage` | 禁用 LOCAL/执行器处置 | 平台运维 |
| `mkt.tool.grant.read` | Grant 只读 | 安全/审计/工具管理员 |
| `mkt.tool.grant.revoke` | 撤销 Grant | 安全管理员 |
| `mkt.tool.grant.create` | Grant 由会话 READY 后由 GW 签发（本设计不提供手工创建/续签入口） | GW（服务）/会话 READY |
| `mkt.tool.evidence.read` | 证据只读（默认哈希） | 审计/安全/运维 |
| `mkt.tool.evidence.export` | 导出（再授权） | 审计员 |
| `mkt.tool.review`（建议） | 高风险激活/审批（若采用） | 安全管理员 |

> 所有 Action 需 SEC 注册后才能实施；本设计不修改注册表。是否引入“高风险工具激活审批”见 [open-questions](./open-questions.md) OQ-GW-01。

## 6. 与现有控制台/资产的关系

| 项 | 现状/权威 | 本设计处理 |
|---|---|---|
| 工具资产 | Tool Studio / `asset_version`（含 `schema.runtimeToolName`） | ToolRegistry 以 `assetVersionId` 关联；不复制定义；`runtimeToolName` 单一来源仍是不可变 AssetVersion |
| 编译 | `compiler.ts` 读取 `runtimeToolName` 生成 `toolAllow` | 不改编译逻辑；Registry 仅治理模式/约束/风险 |
| 模式归属 | tool-execution-modes §3（TG-13 proposed） | UI 按建议展示；归属结论待 ADR 审批后冻结 |
| 权限/审计 | SEC PEP/Audit | 页面只展示能力投影，不存授权结论 |
| 审批 | SEC（如需高风险激活审批） | 一期未设计审批流；见 OQ-GW-01 |

## 7. 控制台集成建议（不修改生产代码）

- 新增一级工作区「工具网关」，二级页面 5 个 + 详情。
- API 客户端复用 `console/src/api.ts` 的 `{items,nextCursor}`/错误提取；需补 `requestId` 解析。
- 表格复用现有紧凑密度；新增 `ModeTag/RiskTag/ConstraintState/HealthTag/GrantTTL/EvidenceChain` 组件仅限本模块。
- 页面路由不绑定 API 路径（REQ-UI-001）。
- 实施时按 Task Order T4-GW 与 ADR-12；本设计不写生产代码。

## 8. 阶段三/四需确认

| ID | 待确认 | 影响 |
|---|---|---|
| GW-H-01 | ToolRegistry API 的正式路径/字段/分页/幂等（P20） | 注册表/详情 |
| GW-H-02 | 执行器健康数据来源与字段（P21 资源/执行器）、心跳阈值/UNKNOWN 判定 | 健康页 |
| GW-H-03 | ToolGrant 查询/撤销 API 与 `revocationEpoch` 语义 | Grant 页 |
| GW-H-04 | 证据查询/回传/导出 API 与原文授权 | 证据页 |
| GW-H-05 | 高风险工具激活是否需 SEC 审批；二次确认是否足够 | 详情/激活 |
| GW-H-06 | 命名空间冲突/schemaDigest canonical 的错误码与展示 | 编辑器 |
| GW-H-07 | 证据链缺口时的阻断策略（导出/告警） | 证据页 |
| GW-H-08 | 是否提供注册向导/批量导入（本设计一期从简） | 注册表 |

## 9. 追溯

| 项 | 页面/规则 |
|---|---|
| T4-GW AC-1（ToolGrant 短 TTL） | P-GW-04 TTL/次数/到期；§3 |
| T4-GW AC-2（本地工具参数约束） | P-GW-02 参数约束；P-GW-05 拒绝证据；§2.1 |
| T4-GW AC-3（GATEWAY 审计完整） | P-GW-05 证据链/回传；§3/§4 |
| DD-26 三模式 + ToolGrant + 本地 PEP | 全部页面 |
| ADR-12 / tool-execution-modes §1–§8 | 全部页面 |
| 详细方案 v3.2 P20/P21/P22 | P-GW-01/02/03/05 |

> 本文件所有 API/Action 均为建议，不是已批准契约；实施前需 Architect + SEC 确认并走 Task Order。
