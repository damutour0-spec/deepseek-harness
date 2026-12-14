# Asset 生命周期与权限事件契约（P0-2 冻结）

- 状态：**FROZEN（P0-2 交付，2026-11-24）**
- 归属：ASSET（资产生产与治理）。本文只登记 P0-2 新增/复用的**事件名**与最小 API 契约，不改既有 `TARGET_ERROR_CODES`、不改 EAAGP-003 `action-registry` 语义。
- 依据：
  - [`docs/planning/P0-1-对象边界与契约冻结.md`](../planning/P0-1-对象边界与契约冻结.md) §2.1（Asset 生命周期）、§3.1（HF-01）、§5.2、§9.1、§13（Manager 裁定：审计缺口必须补齐、事件名进 `docs/contracts`）
  - [`docs/planning/EAAGP-PHASE2-架构草案-v0.1.md`](../planning/EAAGP-PHASE2-架构草案-v0.1.md) §2.4.3（`asset_lifecycle_event`）、§2.6（生命周期）、§3（Registry）、§6（权限）
- 实现：`governance/src/asset-lifecycle.ts`、`governance/src/asset-permission.ts`、`governance/src/asset-type-registry.ts`
- 迁移：`governance/db/migration-v53-phase2-asset-v2.sql`（expand-only、可重入）

## 1. 状态词表（AssetVersion 生命周期）

`DRAFT → VALIDATED → FROZEN → EVALUATED → [APPROVED] → PUBLISHED → DEPRECATED`

- 权威历史是 **`asset_lifecycle_event`（追加写）**；`asset_version.lifecycle_state` 是投影。
- 旧字段 `asset_version.status`（`ACTIVE`/`DEPRECATED`）与 `asset_definition.status`（`draft`/`active`/`deprecated`）**保留为兼容投影**：生命周期词表不得写入旧 `status`。唯一例外是 `DEPRECATED`：该语义点同步旧 `status='DEPRECATED'`（既有引用保护按 `status` 生效）。
- 合法迁移表（其余一律 `409 ASSET_LIFECYCLE_TRANSITION_INVALID`）：

| from | 允许的 to |
|---|---|
| `DRAFT` | `VALIDATED` |
| `VALIDATED` | `FROZEN`, `DRAFT` |
| `FROZEN` | `EVALUATED`, `DEPRECATED` |
| `EVALUATED` | `APPROVED`, `PUBLISHED`, `FROZEN`, `DEPRECATED` |
| `APPROVED` | `PUBLISHED`, `EVALUATED`, `DEPRECATED` |
| `PUBLISHED` | `DEPRECATED` |
| `DEPRECATED` | —（终态） |

- `DRAFT`/`VALIDATED` 属于 Draft/校验投影，不由版本级 API 设置；版本级 API 目标为
  `FROZEN`/`EVALUATED`/`APPROVED`/`PUBLISHED`/`DEPRECATED`。

## 2. 生命周期事件名（`asset_lifecycle_event.event_type`）

| event_type | to_state | 触发 | 审计 action | 幂等键（默认） |
|---|---|---|---|---|
| `ASSET_VERSION_FROZEN` | `FROZEN` | 既有冻结路由（`POST /api/v1/assets/:id/versions`、`POST /api/v1/assets/:id/drafts/:draftId/freeze`） | `ast.version.freeze` | `asset-lifecycle:freeze:<versionId>:<contentDigest>` |
| `ASSET_VERSION_EVALUATED` | `EVALUATED` | 既有评估路由（`POST /api/v1/asset-evaluation-runs`，status=passed 且绑定同一 `content_digest`） | `ast.version.evaluate` | `asset-lifecycle:evaluate:<versionId>:<contentDigest>:<evaluationRunId>` |
| `ASSET_VERSION_APPROVED` | `APPROVED` | 显式生命周期迁移（策略要求审批时） | `ast.version.approve` | `asset-lifecycle:<versionId>:<from>->APPROVED` |
| `ASSET_VERSION_PUBLISHED` | `PUBLISHED` | 既有发布路由（`POST /api/v1/assets/:id/versions/:version/publish`）或显式迁移 | `ast.version.publish` | `asset-lifecycle:publish:<versionId>:<contentDigest>` |
| `ASSET_VERSION_DEPRECATED` | `DEPRECATED` | 显式迁移、版本级 `POST /api/v1/assets/:id/versions/:version/deprecate`、资产级 `POST /api/v1/assets/:id/deprecate`。后两条在同一事务写本事件和业务审计；授权 Decision 不能代替这条配对 | `ast.version.deprecate` | `asset-lifecycle:<versionId>:<from>->DEPRECATED` |

约束：

- `asset_lifecycle_event.idempotency_key` 唯一；同键同事实 → 幂等回放（不重复写事件/审计），同键异事实 → `409 ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`。
- 历史行（迁移前创建、无事件）不伪造历史：读取按 P0-1 §2.1.2 兼容规则**推导**；
  v53 迁移 §7.3 已按同一规则回填 `asset_version.lifecycle_state`（幂等、只填 NULL），因此**迁移后**历史行
  读取为 `stateSource=PROJECTION` + `events=[]`（`replayedFromEvents=null`，不伪造事件）——这是生产实测事实
  （QA P0 F-08：v53 回填后 `GET /asset-versions/:id/lifecycle` 返回 `PROJECTION`/`events=[]`）。
  `stateSource=DERIVED` 只适用于回填前或回填后被置 NULL 的行（兼容兜底）；首次显式迁移到同一状态时仍记一条
  `from_state=null` 的“采纳”事件，此后 `stateSource` 恒为 `PROJECTION`。
- 事件不可更新/删除；`lifecycle_state` 由事件投影，`asset_version.lifecycle_revision` 每笔真实迁移 +1。

## 3. 审计事件名（`asset_audit_event.action`）

P0-2 冻结（Manager 裁定 C4：冻结/评估/发布/权限变更必须写 `asset_audit_event`）：

| action | 触发 | outcome | safe_reason_code 示例 | resource_type |
|---|---|---|---|---|
| `ast.version.freeze` | 冻结 | `SUCCEEDED` | `ASSET_VERSION_FROZEN` | `asset_version` |
| `ast.version.evaluate` | 评估（成功或失败都留痕） | `SUCCEEDED` | `ASSET_EVALUATION_PASSED` / `ASSET_EVALUATION_FAILED` / `ASSET_EVALUATION_ALREADY_CURRENT` | `asset_version` |
| `ast.version.approve` | 审批通过的生命周期事实 | `SUCCEEDED` | `ASSET_VERSION_APPROVED` | `asset_version` |
| `ast.version.publish` | 发布 | `SUCCEEDED` | `ASSET_VERSION_PUBLISHED` | `asset_version` |
| `ast.version.deprecate` | 废弃（既有 S2 事件名，复用） | `SUCCEEDED` | `ASSET_VERSION_DEPRECATED` | `asset_version` |
| `ast.permission.grant` | 资产授权 | `SUCCEEDED` | `ASSET_PERMISSION_GRANTED` | `asset_permission` |
| `ast.permission.revoke` | 撤销资产授权 | `SUCCEEDED` | `ASSET_PERMISSION_REVOKED` | `asset_permission` |
| `ast.type.register` | 注册/追加资产类型或 schema 版本 | `SUCCEEDED` | `ASSET_TYPE_REGISTERED` | `asset_type` |

- 拒绝路径（跨租户/权限不足）沿用既有本地 scope 守卫：`outcome='DENY'` + 合适 action + `decisionId`（`asset-local-scope-guard-v1`，**不是** EAAGP-003 PDP 的 Decision）。
- 事件名只在本文件登记；**不**写入 `.tasks/review/EAAGP-003/action-registry.json`，**不**进入 `TARGET_ERROR_CODES`（P0-1 §13）。
- `asset_audit_event` 仍是 ASSET 唯一审计链（链 `tenantId:yyyy-mm-dd:a`，`prev_event_hash`/`event_hash`）。

### 3.1 Outbox 事实（GAPA-R3-01.TXN）

冻结、评估、发布（既有路由与显式生命周期 API）在**同一数据库事务**内写四类事实：
投影（`asset_version.lifecycle_state`，发布时含 `asset_definition` 兼容投影）、
`asset_lifecycle_event`、`asset_audit_event`、`outbox_events` 行。

- 复用既有 `outbox_events` 与 `enqueueOutbox`，不新建第二套 Outbox 表；外部对象存储不进入该事务。
- `aggregate_type='asset_version'`，`aggregate_id=<assetVersionId>`；`payload` 含 `eventId` /
  `idempotencyKey` / `fromState` / `toState` / `contentDigest` / `approvalId` 等事实字段。
- 同一幂等键回放不写第二条事件、审计或 Outbox 行。
- 投递失败不回滚已提交事实；Outbox 行保留到 relay 下一次投递。

| 生命周期事件 | `outbox_events.event_type` |
|---|---|
| `ASSET_VERSION_FROZEN` | `asset.version.frozen.v1` |
| `ASSET_VERSION_EVALUATED` | `asset.version.evaluated.v1` |
| `ASSET_VERSION_APPROVED` | `asset.version.approved.v1` |
| `ASSET_VERSION_PUBLISHED` | `asset.version.published.v1` |
| `ASSET_VERSION_DEPRECATED` | `asset.version.deprecated.v1` |

### 3.2 Outbox 投递与消费幂等（GAPA-R3-01.DELIVER）

- **通知/投递进程只读 `outbox_events`**（`SELECT`），不 UPDATE 投影、生命周期事件或业务审计；
  `outbox_events.status` / `sent_at` 仍只由 relay 在收到 JetStream PubAck 后写。
- 消费回执落在 `outbox_deliveries`（`consumer`、`outbox_event_id`、`delivery_key`、`delivered_at`）。
  它不是第二套 Outbox：业务事务不写它，只有投递成功才写；主键 `(consumer, outbox_event_id)`
  与唯一索引 `(consumer, delivery_key)` 共同保证同一事实只产生一次下游副作用。
- `delivery_key` 优先取 `payload.idempotencyKey`，其次 `payload.eventId`，最后 Outbox 行 ID；
  不取 `payload.id`，避免同一 PackageRelease 的后续事件被当成同一事实。
- **消费幂等**：副作用与回执在同一数据库事务提交。同一事件再次投递命中回执，返回 duplicate，
  不再执行副作用；同一幂等键由两条 Outbox 行携带时命中唯一索引，只产生一份下游 Release。
- **可重试**：投递失败回滚本次投递事务，不写回执、不标记已送达，已提交的四类事实保持原样；
  下一轮 `deliverOutboxOnce` 重新拾取。停止投递进程不会丢弃已提交的 Outbox 行。
- **relay 主题覆盖**：资产事件 `asset.version.*` 必须落在 `MFG_GOVERNANCE` stream 的 subjects
  内（`OUTBOX_STREAM_SUBJECTS` 含 `asset.>`），否则发布永远失败、事件停在 pending。
  发布 `msgID` 优先取幂等键，同一事实重试不会产生第二条 JetStream 消息。
- 部署可通过 `OUTBOX_DELIVERY_ENABLED=true` 启用资产/Release 通知投递进程；默认关闭，避免与
  现有 relay 重复通知。外部通道仍应按消息体中的 `deliveryKey` 兜底去重。

## 4. P0-2 新增 API（additive，`/api/v1`）

| 方法/路径 | 权限 | 说明 |
|---|---|---|
| `GET /api/v1/asset-types` | 认证 | 类型列表（不含大 JSON Schema）：`code/displayName/schemaVersion/contentModel/manifestType/deliveryChannels/schemaVersions/evaluators/adapters` |
| `GET /api/v1/asset-types/:code` | 认证 | 类型详情（键 **`schemas`**，含各 schema 版本 `jsonSchema`，≤1 MiB；列表同数据键名为 `schemaVersions`，见下表后登记） |
| `POST /api/v1/asset-types` | platform admin | 注册类型/追加 schema 版本（不覆盖旧版本）；写 `ast.type.register` |
| `POST /api/v1/asset-types/:code/validate` | 认证 | 校验入口（**P0-3 已接入**，C1/QA F-01）：`ontology` → 真 Compiler/Validator 四层报告 + `ONT_*` diagnostics（失败 422，稳定 code/path）；`tool`/`knowledge`/`skill` → 结构骨架（响应显式 `validatorId` + `skeleton:true`）。P0-2 的 `valid`/`diagnostics`/HTTP 形状保持，新增字段均为 additive |
| `GET /api/v1/asset-versions/:versionId/lifecycle` | `VIEW` | 状态投影 + 允许迁移 + 事件历史 |
| `POST /api/v1/asset-versions/:versionId/lifecycle` | `MAINTAIN` + human | 显式生命周期迁移（同一事务写事件 + 投影 + 审计） |
| `GET /api/v1/assets/:id/permissions` | `VIEW` | 授权列表 + 调用方有效权限 |
| `POST /api/v1/assets/:id/permissions` | `MAINTAIN` + human | 授权（`VIEW`/`EDIT`/`MAINTAIN`，`ALLOW`/`DENY`，可选 `versionId`） |
| `DELETE /api/v1/assets/:id/permissions/:permissionId` | `MAINTAIN` + human | 逻辑撤销（`revoked_at`） |

- **schema 版本数组的字段名（登记现状，非缺陷）**：列表 `GET /api/v1/asset-types` 的键为 **`schemaVersions`**
  （元素 = `schemaVersion/status/validatorId/compilerId/compilerVersion`，**不含** `jsonSchema`）；
  详情 `GET /api/v1/asset-types/:code` 的键为 **`schemas`**（同一元素形状 + `jsonSchema`）。
  两者语义相同，仅键名与是否内联 `jsonSchema` 不同。为避免破坏 P0-2 已冻结契约与既有调用方，本轮
  **只登记现状、不改 API**（QA P0 F-09）；若后续统一，按 additive 变更（如详情追加 `schemaVersions` 别名）
  修订本契约并补契约测试。

权限语义（最小实现，非深度 ABAC）：

- 层级 `VIEW < EDIT < MAINTAIN`；`MAINTAIN` 蕴含 `EDIT` 蕴含 `VIEW`。
- 默认：同租户人类主体 `VIEW`；资产 Owner / `admin` 角色 `MAINTAIN`；**显式 `DENY` 优先**（可覆盖默认）。
- 主体 `user`/`role`/`team`/`tenant`；M1 的 `team`/`tenant` 按租户成员集合匹配（无组织目录，P1 再做组织投影）。
- 租户：跨租户统一 `404 ASSET_NOT_FOUND`（不泄露存在性）并写拒绝审计。
- `AssetPermission ≠ Grant ≠ Approval ≠ PolicyDecision`：不替代 MKT/SEC 语义，不绕过 PDP/PEP。

## 5. 新增错误码（域内，不改既有语义）

`ASSET_TYPE_NOT_FOUND`、`ASSET_TYPE_INVALID`、`ASSET_TYPE_CONFLICT`、`ASSET_TYPE_SCHEMA_CONFLICT`、
`ASSET_TYPE_SCHEMA_VERSION_UNKNOWN`、`ASSET_TYPE_SCHEMA_VERSION_INVALID`、`ASSET_TYPE_FORBIDDEN`、
`ASSET_TYPE_CONTENT_INVALID`、`ASSET_TYPE_CONTENT_TOO_LARGE`、
`ASSET_LIFECYCLE_TRANSITION_INVALID`、`ASSET_LIFECYCLE_TARGET_INVALID`、`ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT`、
`ASSET_LIFECYCLE_REASON_INVALID`、`ASSET_APPROVAL_REQUIRED`、`ASSET_APPROVAL_ID_REQUIRED`、
`ASSET_ARCHIVE_UNDECIDED`、
`ASSET_PERMISSION_DENIED`、`ASSET_PERMISSION_CONFLICT`、`ASSET_PERMISSION_INVALID`、
`ASSET_PERMISSION_TENANT_MISMATCH`、`ASSET_PERMISSION_VERSION_INVALID`、`ASSET_PERMISSION_NOT_FOUND`。

复用既有错误码：`ASSET_EVALUATION_REQUIRED`、`ASSET_VERSION_DEPRECATED`、`ASSET_NOT_FOUND`、`ASSET_VERSION_NOT_FOUND`（语义不变）。

`ASSET_ARCHIVE_UNDECIDED`（HTTP 409）：归档别名 `archive` / `archived` / `归档`（忽略大小写和首尾空白）出现在
`POST /api/v1/assets/:id/archive`、`POST /api/v1/assets/:id/versions/:version/archive`、
`POST /api/v1/asset-versions/:versionId/archive`，或生命周期请求的 `to` / `state` / `lifecycleState`。
不写 `asset_lifecycle_event`，不写新状态列，不把该词投影到 `lifecycle_state`。HD-1 未关闭前保持失败关闭。

资产级 `POST /api/v1/assets/:id/deprecate`：任一版本的有效状态是 `DRAFT` 或 `VALIDATED` 时，整笔
`409 ASSET_LIFECYCLE_TRANSITION_INVALID`（与显式生命周期同一码、同一 `from -> DEPRECATED` 文案）。
不改 `asset_definition.status`，也不改该资产的其他版本。`FROZEN` / `EVALUATED` / `APPROVED` / `PUBLISHED`
仍按迁移表进入现有 `DEPRECATED`，并在同一事务写入 `ASSET_VERSION_DEPRECATED` 与
`asset_audit_event`（`action=ast.version.deprecate`，`safe_reason_code=ASSET_VERSION_DEPRECATED`，`outcome=SUCCEEDED`）。
重复停用不再写第二条事件或第二条业务审计。

校验入口的失败码：HTTP 层仍是 `422 ASSET_TYPE_CONTENT_INVALID`（P0-2 语义不变）；`ontology` 的稳定域内码
（`ONT_*`）在 `error.details.diagnostics[].code/path`，并 additively 提供 `error.details.firstError`。这些 `ONT_*`
码登记于 [`phase2-ontology-contract.md`](./phase2-ontology-contract.md) §7，不进入 `TARGET_ERROR_CODES`。

## 6. 已知偏差与后续卡（NOT RUN / P0-4）

1. **观察器非原子（已收口，GAPA-R3-01.TXN）**：P0-2 曾在 Fastify `onSend` 响应成功后补齐事件 + 审计
   （独立事务、best-effort）。GAPA-R3-01.TXN 起既有冻结/评估/发布路由改在各自业务事务内写
   投影 + 生命周期事件 + 业务审计 + Outbox，`onSend` 观察器退役；回滚时四类事实都不存在，
   提交后不再由响应钩子补写。回滚不得把补写恢复成稳态。
2. **既有 `/api/v1/assets*` 读/写路由未全面接入 AssetPermission**：P0-2 的最小强制点为本文件 §4 的新 API。
   对既有资产路由的统一强制需要改 `v1.ts`/`catalog-service.ts`，超出 P0-2 允许修改目录，列为 P0-4/P1 跟进。
3. **类型 Schema 是骨架**：`asset_type_schema.json_schema` 当前只有 `required`/`const`/顶级 `type` 等最小契约，
   由 P0-3 用 `eaagp.ontology/v1` 等正式 JSON Schema 替换/追加（旧版本只读保留）。
   **已收口（C1/QA F-01）**：`POST /api/v1/asset-types/ontology/validate` 不再依赖该骨架行，改为直接调用 P0-3
   Compiler/Validator；Registry 中的骨架行仍按只读历史保留，正式 Schema 若要写入 Registry 仍须新增 schemaVersion
   或受控迁移（不得覆盖已注册版本）。
4. **APPROVED 策略**：`asset_type.lifecycle_policy.requiresApproval` 默认 `false`（`EVALUATED→PUBLISHED`）；
   打开后发布必须绑定 SEC `approvalId`。P0-2 只做门禁，不创建/校验 SEC Approval 内容（SEC 权威）。
5. **`asset_artifact` 无写入 API**：表与有界约束已就绪，写入路径由 P0-4 编译/打包产物落库时提供。
6. **`ontology_spec` / `knowledge_version` 等类型详情版本快照**不在 P0-2（P0-4）。
7. **`asset-types` 列表/详情 schema 数组键名不一致（QA P0 F-09，登记现状）**：列表用 `schemaVersions`、
   详情用 `schemas`（元素形状相同，详情多 `jsonSchema`）。契约未规定详情键名；本轮只登记、不改 API，
   统一方案见 §4 表后说明。

## 7. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-14 | GAPA-R3-03：冻结落版入口（`freezeAssetVersion`：既有冻结路由、Studio draft 冻结、Variant 物化、Knowledge/Context 落版；`freezeOntologyVersion`：ontology 的 `uses_tool`/`imports` 边）在写版本行/依赖边后、写 FROZEN 事实前，在本事务内复查待落版版本的 hard 依赖闭包；`recordFrozenAssetVersionFacts` 保留同一复查。`POST /api/v1/build-artifacts` 与 `POST /api/v1/tool-build-artifacts` 在写 `build_artifact` 前对目标版本（role_package 绑定 + ontology/tool/knowledge/context 精确版本）复查。发现 hard 环（只含 `relation_type=hard`，Weak/Derived 不参与）即抛 `422 DEPENDENCY_HARD_CYCLE` 并整笔回滚/不写构建产物。这是 R3-02 写边拒绝之外的兜底，不改写路径、不新增表。 |
| 2026-12-14 | GAPA-R3-01.TXN：冻结/评估/发布改为同一数据库事务写投影、生命周期事件、业务审计与 Outbox（`asset.version.*.v1`，复用 `outbox_events`）；`onSend` 观察器退役。 |
| 2026-12-12 | GAPA-R3-04：登记 `ASSET_ARCHIVE_UNDECIDED`。资产级停用在 `DRAFT`/`VALIDATED` 上整笔 409。资产级与版本级停用补齐 `ASSET_VERSION_DEPRECATED` 事件和 `ast.version.deprecate` 业务审计配对。不新增生命周期词。 |
| 2026-11-24 | C1 / QA F-01：`POST /api/v1/asset-types/ontology/validate` 由结构骨架改为 P0-3 真 Compiler/Validator（四层报告 + `ONT_*`）；非 ontology 类型保留骨架并显式 `skeleton:true`。P0-2 响应字段语义与 HTTP 形状不变，仅新增 additive 字段。 |
