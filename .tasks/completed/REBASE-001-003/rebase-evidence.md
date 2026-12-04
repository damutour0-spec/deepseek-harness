# REBASE-001-003 证据与统一设计基线

- 日期：2026-12-04。角色：Architect。阶段：设计修正。不构成实施授权。
- 工作区 HEAD：`1824527d3c2dd8077c0dbaef2a2ea0df9790d598`（分支 `rebase-001-003`）。
- 输入：`.tasks/review/dsh-u01-u12-correction-list.md`。
- 效力：本文件与三包文末「REBASE-001-003 注记」是实施输入。它们与 2026-11-17 及更早正文冲突时，以本注记为准。那些正文保留为历史，本任务没有改写它们。
- 冻结范围：`decision-log-2026-11-13.md`「2026-11-17 一期设计基线冻结」原文不改。该节已经写明 Dev 4 P0 与 001/002/003 实施不在冻结范围内。本注记确认该排除在 HEAD `1824527` 仍然有效。本注记不扩大冻结，也不把设计收口写成新的 FROZEN。

## 1. 真实基线（P0）

静态核对，未启动 PostgreSQL，未跑治理测试，未做生产操作。

| 项 | 结果 |
|---|---|
| HEAD | `1824527d3c2dd8077c0dbaef2a2ea0df9790d598`，`docs(ops): 补记 EAAGP-001 合并后 push SHA（faefb02 / 257de0c）` |
| 工作区 | 本任务开始时仅未跟踪 `package-lock.json`。该文件不纳入本单 |
| 设计基线 `22c4d795` | HEAD 的祖先。`git rev-list --count 22c4d795..HEAD` = **497** |
| Dev 评审工作区 `daed91a` | HEAD 的祖先。`git rev-list --count daed91a..HEAD` = **411** |
| 2026-11-17 复核点 `97b9cf0` | HEAD 的祖先。三包既有「22c4d795 → daed91a」节以该点写成，行号已过时，那些节不改写 |
| Python | 3.15.1 可用 |
| 契约脚本 | **NOT RUN**。见 §8 |

清单里的路由、表、注册表、测试命令按下面各节的当前文件核对，不以 `22c4d795` 或 `daed91a` 的描述为准。

当前装配行号（`governance/src/index.ts`）：`registerAssets` 128，`registerApprovals` 146，`registerV1` 148，`registerAssetIdentityRoutes` 154，`registerSecApprovals` 182，`registerListingApi` 184，`registerGrantApi` 187。旧注记里的 116/136/154/156 是过时行号。

## 2. 依赖图

003 的契约口径先行。001 与 002 只引用统一后的接口。顺序是设计依赖，不是本单的实施派工。

```text
003 契约（本注记；不改 action-registry.json，不改 PEP 开关）
  ├─ Action 调用规则与登记提案（U-12 / C-8）
  ├─ Principal / Decision / Approval 单份定义（X-2 / X-3 / D-S0-04）
  ├─ 幂等权威：idempotency.ts 的 SEC-ADR-09 六段键（X-5）
  └─ 消费许可只由 SEC PEP/PDP 决定（A-1）
        │
        ▼
001 资产域适配
  ├─ 路由族、SQL 迁移格式、测试路径、L1 防改、表复用
  ├─ 版本标识、version 文本、状态大小写、ID 正则、canonicalKind、variant.kind
  ├─ resolveRoleClosure 只解析闭包
  └─ S8 在 RUN 卡就绪前只用固定夹具，证据级别 E0
        │
        ▼
002 发布域适配
  ├─ SEC 审批只进 sec-approvals.ts / sec-approval-kinds.ts
  ├─ 审批对象改为 003 的投影
  └─ 组包调用 POST /api/v1/asset-versions/batch-consume-check

平行、不计入三包实施完成度：
  RUN 产物卡（U-11）OPEN，未下发
  注册表写入卡（U-12 的落文件）OPEN，未下发
```

## 3. 契约统一（P1）

### 3.1 Action Registry

事实源是 `.tasks/review/EAAGP-003/action-registry.json`：`aliasVersion=aliases-v2`。`"action":"ast.` 共 44 条。运行时 `governance/src/action-registry.data.ts` 声明自己是该 JSON 的快照，`aliasVersion` 同为 `aliases-v2`。本单不改这两份文件。

001 `architecture-design-package.md:295` 仍写 `aliases-v1`。该句被本注记取代：实施与文档引用使用 `aliases-v2`。001 不维护第二份动作表。

未注册名字的判定。禁止把它们收成一条宽泛读白名单。

| 切片用名 | 判定 | 实施时的 canonical | 本单是否写入注册表 |
|---|---|---|---|
| readMetadata | 已有动作的元数据读取 | `ast.asset.read`（别名已有 `asset.metadata.read`）。正文读取保持 `ast.content.read` | 否 |
| readEvaluation | 独立读权限。`ast.evaluation.append` 是 R2 写入 | 提案 `ast.evaluation.read`，resource `AssetEvaluation`，risk `R0` | 否 |
| readEndpoint | 独立于资产元数据的端点读取 | 提案 `ast.connector.readendpoint`，risk `R1` | 否 |
| readSecretRef | 注册表已有两级，不得合成一个动作 | 读引用标识用 `sec.secretref.read`（R1）。解析秘密值用 `sec.secret.resolve`（R3） | 否 |
| highRiskApprove | 审批决定，不是资产动作 | `sec.approval.decide`。风险升高只产生审批义务 | 否 |
| readRuntimeReference | 已有动作 | `ast.version.readreferences` | 否 |
| readSourceTaskRun | 运行元数据用已有动作。产物字节是另一权限 | 存在性与元数据用 `run.task.read`。产物字节见 U-11 提案 `run.artifact.read` | 否 |
| attachEvidence | 独立写。`ast.candidate.review` 是评审决定 | 提案 `ast.candidate.attachevidence`，risk `R2` | 否 |
| readGraph | 已登记动作的旧叫法 | `ast.dependency.readgraph` | 否 |

登记提案在 Human 接受本基线之前不得写入注册表，也不得打开 PEP enforce。

### 3.2 Principal / Decision / 审批

003 `data-contracts.schema.json` 的 `$defs.principal`、`$defs.decision`、`$defs.approvalRequest`、`$defs.actionExecution` 是唯一对象定义。

001 `$defs.principal` 与 `$defs.decision` 的 12 个必填名已与 003 相同。001 另有 `principalSummary`（5 字段）和 `decisionSummary`（5 字段）。`role-closure-contract.json` 的 `authority.principalSchema` / `decisionSchema` 仍是这 5 字段。它们是摘要投影。调用方不把投影交给 PEP。服务端从认证上下文派生 12 字段 Principal。

投影到完整 Decision 的字段：`effect`、`decisionId`、`reasonCode`、`policyVersion`、`policyDigest`。完整对象另有必填：`schemaVersion`、`evaluatedAt`、`resourceDigest`、`requestHash`、`cacheKey`、`cacheExpiresAt`、`obligations`。

002 `secApprovalRequest` 的必填集与属性集都是 24 个，与 003 `approvalRequest` 完全相同。两边 `actionExecution` 的必填集与属性集都是 19 个，且彼此相同。字段名单相同仍是两份定义。002 侧保持为投影，不再增加字段。实施读取 003。本单不删除 002 的冻结 JSON。

### 3.3 幂等（唯一权威）

权威定义是 `governance/src/idempotency.ts` 已实现的 SEC-ADR-09，归属 003（X-5）。001 只适配资产域前缀。禁止第二张幂等表，禁止第二套全局钩子。

唯一键：`(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`。`requestHash` 不进入唯一键，单独比较。

当前走这一模块的前缀：`/api/v1/assets`、`/api/v1/asset-shares`、`/api/v1/asset-versions`、`/api/v1/knowledge`。知识前缀是同一模块的既有适配，不是 001 可以复制的另一套协议。001 的后续切片不得再扩大这份前缀清单。新域进入由 003 的 enforce 波次改这一处。

响应语义（代码现状，实施须保持）：

- 同键且 `requestHash` 相同，状态为 `SUCCEEDED` 或 `UNKNOWN`，或 `FAILED_FINAL` 且存有首响应：回放首响应，响应头 `x-idempotency-replayed`。
- 同键且 `requestHash` 不同：`409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`，不覆盖首记录。
- `IN_PROGRESS`：`409 IDEMPOTENCY_IN_PROGRESS`。
- 业务 4xx/5xx：去掉 `IN_PROGRESS`，允许用同一键提交修正后的请求。
- `FAILED_RETRYABLE` 与只读兼容值 `FAILED`：同一键可以重试。
- 旧表 `request_idempotency` 已出现过的键：写成 `FAILED_FINAL` 且 `legacy_state=LEGACY_QUARANTINED`，不回放旧响应。

租户与主体隔离：键包含 `tenant_id`、`actor_kind`、`actor_id`。另一租户或另一主体上的同一字符串是另一条记录。

对既有 POST：`v1.ts` 的旧钩子保留。资产前缀跳过它。其余 POST 继续使用 `request_idempotency` 的全局键，且该旧路径不比较载荷。本 rebase 不改变那些 POST。

### 3.4 Role Closure 与 batch-consume-check

闭包解析回答「这个角色需要哪些精确资产与依赖」。消费是否允许由 SEC PEP/PDP 决定。两个职责不合成一个服务。

| 能力 | 对外 API | 内部服务 | 前置校验 | 002 调用方 |
|---|---|---|---|---|
| 闭包解析 `resolveRoleClosure` | `POST /api/v1/asset-versions/batch-consume-check` | `governance/src/dependencies/role-closure-service.ts` 的 `resolveRoleClosure` | 精确 versionId、请求形状、预算、兼容证据 | 组包与构建复核调用此 API。客户端自报闭包不能覆盖服务端结果 |
| 消费许可 | 本 API 不签发许可 | SEC PEP/PDP，动作 `ast.version.consume` 按跳判定 | PEP 独立于解析器 | 002 对 `rbr.package.create` 再走自己的 PEP。闭包过滤结果不是 002 的授权决定 |
| 快照读取 | `POST` 的配套路径常量 `/api/v1/asset-closure-snapshots` | 同一模块 | 只读已算快照，不重新授权 | 002 绑定 snapshot id 与 digest |

代码事实：`role-closure-service.ts` 文件头写明残余为「S7 本地授权（不接 003 PDP）」，并写明 C-06 仍是 `CHANGES_REQUIRED`。命名和 HTTP 路径在 HEAD 已经存在（`governance/test/asset-role-closure.test.mjs` 断言函数已导出）。本地授权这一残余与「解析和许可分开」不一致。实施时解析器只把 PEP 当客户端调用。在拆开之前，002 不得把本地过滤写成 SEC Decision。本单不改该模块。

`batch-consume-check` 与 `resolveRoleClosure` 是同一入口的两个名字，不是两个服务。

## 4. 逐项处置（P2）

状态见 §7。下列「以代码为准」只表示 HEAD 上静态读到的事实，不是 VERIFIED，也不是 ACCEPTED。

### U-01 路由族 — REBASED

`assets.ts` 仍注册无前缀 `/assets`、`/assets/:id`、`POST /assets`、`POST /assets/:id/deprecate`（约 22/36/50/75 行）。`v1.ts` 注册 `/api/v1/assets` 的 POST/GET、`GET /:id`、版本创建、发布、废弃。`assets/routes.ts` 另注册 PATCH 元数据、版本列表、版本废弃、`/api/v1/asset-shares`、`/api/v1/asset-audit-events`。`index.ts:154` 的 `registerAssetIdentityRoutes` 挂上共享与审计。

实施只扩展现有 `/api/v1/assets*` 与已存在的共享、审计路径。不在 `v1.ts` 再注册无前缀 `/assets`。legacy `/assets` 仍走已有 deprecate 卡，不并入 S1。

### U-02 幂等边界 — REBASED

`v1.ts` 旧钩子在 `isAssetRoute` 为真时返回，资产前缀另挂 `assetIdempotencyPreHandler` / `assetIdempotencyOnSend`。全平台语义以 §3.3 为准。001 不替换旧钩子。

### U-03 迁移格式 — REBASED

`governance/db/migrations.mjs` 是显式 `.sql` 文件名列表。`governance/scripts/migrate-up.mjs` 去掉 `--` 注释后按 `;` 切分语句。新迁移使用 `governance/db/migration-vNN-*.sql` 并登记进该列表。SQL 不写函数体、`DO $$` 或多语句块。本单不新增迁移文件。

### U-04 测试路径 — REBASED

`governance/package.json` 的 `test` 是 `node --import tsx --test test/*.test.mjs`。`test:ui` 是 `node scripts/test-ui-runtime.mjs`。`governance/tsconfig.json` 的 `include` 只有 `src`。新测试放在 `governance/test/<area>.test.mjs`。不把测试放进 `src/**/__tests__`，也不放进 `tests/integration/*.ts`。

### U-05 安全分级 — REBASED

一期只承诺 L1：API 拒绝改写已冻结版本的内容。冻结路径对已存在的 `${assetId}@${version}` 返回 `409 ASSET_VERSION_ALREADY_EXISTS`。废弃是状态迁移，不是改写 `content_digest` 所覆盖的内容。

L2（触发器、函数、RLS、最小权限 GRANT、数据库不可变约束）单列 DBA 专项，不在本单，也不能由当前 `;` 切分器执行。`asset_version.content_digest` 在 `migration-v31-asset-production.sql` 是 `TEXT NOT NULL`，没有不可变 CHECK。文档与验收不得写成「资产在数据库层不可变」。

### U-06 数据模型 — REBASED

禁止为同一语义再 `CREATE TABLE`。HEAD 上草稿库与冻结库已经分开写入：

| 语义 | 草稿写入（保留） | 冻结/治理写入（已存在，复用） |
|---|---|---|
| 本体术语 | `ontology_term_mappings`（`ontology-studio.ts`） | `ontology_terms`（`ontologies/term-service.ts`） |
| Schema 导入 | `schema_import_runs`（`schema-studio.ts`） | `schema_imports`（`schemas/schema-service.ts`、`import-resolver.ts`） |
| Tool 绑定 | `tool_connector_bindings`（`tool-studio.ts`） | `tool_runtime_bindings`（`tools/tool-service.ts`） |
| Skill 回归夹具 | `skill_regression_fixtures`（`skill-studio.ts`） | 不另建同名回归表 |
| 共享 | — | `share_grant`，唯一写入点 `assets/share-grant-service.ts` |
| 依赖/影响/变体/候选 | — | `migration-v45` 至 `v47` 的表已存在 |

草稿行与冻结行只表示「草稿提升为冻结」。冻结事实只有一个写入表。本单不建兼容视图，也不搬历史行。实施若发现同一冻结事实双写，停在该表，不增加第三张表。

### U-07 审批权威 — REBASED

SEC 审批权威是 `sec-approvals.ts` 与 `sec-approval-kinds.ts`，由 `index.ts:182` 的 `registerSecApprovals` 挂载。`approvals.ts` 经 `registerApprovals`（`index.ts:146`）注册，是移动审批遗留。S2 及以后的 SEC 审批只改前两个文件。`approvals.ts` 的下线另开卡，本设计不授权修改它。

### U-08 闭包命名 — REBASED

见 §3.4。002 文档里「该名称在代码中 0 次」的说法被当前代码取代。002 调用 `POST /api/v1/asset-versions/batch-consume-check`。

### U-09 role_assignment — REBASED

`schema.sql` 的主键仍是 `(user_id, role)`。`migration-v35-role-assignment-tenant.sql` 增加可空 `tenant_id` 与索引 `(tenant_id, user_id)`，用 `user_tenants` 里 `status=active` 的租户回填（`is_default` 优先，否则 `tenant_id` 字典序最小），剩余行写成 `tenant_id='global'`。没有 `environment` 列，没有 `data_scope` 列，没有 quarantine 表。旧主键还在，同一 `(user_id, role)` 不能展开成多租户多行。

读取：`policy.ts`、`auth.ts`、`global-runtime-auth.ts` 按 `tenant_id` 过滤。`fleet-v1.ts:859` 仍是 `SELECT role FROM role_assignment WHERE user_id=$1`，没有租户条件。

剩余增量（实施卡，本单不做）：补 `environment` 与 `data_scope`（先可空）；把 `'global'` 哨兵改成可复核的 quarantine 清单；主键切换到 `(tenant_id, user_id, role)` 之后才做多租户展开；未带租户的读取改为必须有选定租户，未选定时失败关闭。不建第二张角色表。带租户条件的现有查询保持为兼容读路径。

### U-10 MKT 路由 — REBASED

`registerListingApi` 与 `registerGrantApi` 已在 `index.ts:184` 与 `187` 注册。下列句子被本注记取代，原文保留：`adr-contract-drafts.md:40`「当前无 MKT 正式路由」、`architecture-design-package.md:39`、`implementation-slices.md:39` 与 `:93`、`permission-matrix.md:7` 与 `:148` 起「无路由，默认拒绝」。

取代口径：MKT 已有路由。本片补 PEP、租户回填与双租户夹具。「默认拒绝」只用于尚未接入 PEP 的旧路径，以及未在注册表登记的动作。

### U-11 TaskRun 产物 — 设计约束 REBASED；RUN 卡 OPEN

`task_run` 在 `migration-v31-node.sql` 创建时没有内容列。其后 `migration-v31-runtime-hardening.sql` 增加了 `input JSONB` 与 `result JSONB`，评审与会话列也有。仓库中没有 `task_run_artifact`。`run.task.read` 已在注册表，它不授权读取产物字节。

S8 在 RUN 卡就绪前只用固定夹具，证据级别标 E0。不得把 `result` JSONB 当成按权限读取的产物库，不得声明 E2。

RUN 卡（记录在此，不下发 Developer）：新增 `task_run_artifact(run_id, digest, ref, retention, classification)`，读取动作为提案 `run.artifact.read`，并与来源撤权联动使 S8 来源变为 Blocked。登记与建表都不在本单。

### U-12 / C-8 未注册动作 — 映射 REBASED；写入注册表 OPEN

调用点按 §3.1 替换。PEP 对未登记名字失败关闭。本单不改注册表。写入注册表是单独 OPEN 卡，不计入三包实施完成度。

### C-1 版本 ID — REBASED

新写入的 canonical 标识是 `${assetId}@${version}`（`asset-production.ts` 的 `freezeAssetVersion`）。`exactVersionId` 要求含 `@`，并拒绝末段为 `latest` 或 `stable`。001 schema 的 `^av_` 不再用于新写入。`av_` 与 ontology 路径上的 `assetv...` / UUID 只做兼容读取，不成为第二或第三套 canonical。

### C-2 version 类型 — REBASED

一个字段，类型 TEXT。schema 里的 integer 撤回。新写入应当匹配 `^\d+\.\d+\.\d+$`（与 legacy `/assets` 的 SEMVER 及 ADR 示例 `1.4.0` 一致）。v1 冻结路径当前接受任何非空且不是 `latest`/`stable` 的字符串。已存的非 semver 文本保持可读，不改写成整数，不增加第二列。

### C-3 状态大小写 — REBASED

API 与 schema 的 canonical 枚举是 `ACTIVE` / `DEPRECATED`。`asset_definition.status` 继续存小写 `active` / `deprecated`，由映射层进出 API。`asset_version.status` 的冻结/废弃路径已经比较大写 `DEPRECATED`。按表映射，不强行把两张表改成同一种存储大小写。ADR 里的 `"active"` 指 `asset_definition` 的存储值。

### C-4 标识正则 — REBASED

保持 `^tenant_` 与 `^asset_`。切片 Demo 里的 `tenant-A` / `asset-A` 不能满足该正则。实施夹具使用下划线前缀。不放宽正则。

### C-5 canonicalKind — REBASED

`assets.ts` 的 `KIND_PREFIX` 为 `tool`、`skill`、`ontology`、`knowledge`、`preset`、`agent`、`dataProduct`。v1 冻结路径还接受 `schema`。schema 现枚举是 `skill`、`prompt`、`tool`、`schema`、`ontology`、`context`，缺代码里的四类，又多了不属于资产 kind 的 `prompt`。

资产 `canonicalKind` 改为：`skill`、`tool`、`ontology`、`knowledge`、`preset`、`agent`、`dataProduct`、`schema`、`context`。`prompt` 只留在 `variant.kind`。本单不改 JSON；实施时按此枚举改 schema 与校验。

### C-6 variant.kind — REBASED

保持 `skill` / `prompt`。`migration-v45-variant-s6.sql` 的 CHECK 已是这两值。AST-P-05 把 Tool 派生留在一期之外。S6 里要求 Tool 派生的用例不作为一期验收。不扩大枚举。

### C-7 注册表版本 — REBASED

见 §3.1。Dev 评审指出的 6 条遗漏（`ast.asset.list`、`ast.asset.read`、`ast.draft.write`、`ast.version.publish`、`ast.variant.derive`、`ast.evaluation.append`）已在当前 JSON 中。剩余差距是 001 架构文仍写 `aliases-v1`。

### C-9 Principal — REBASED

见 §3.2。001 主 schema 已是 12 字段。闭包契约里的 5 字段降为 `principalSummary` 投影。

### C-10 Decision — REBASED

见 §3.2 的完整 Decision。`dependencyClosure.aclDecisions[]` 的条目类型是 `$defs.aclDecision`，必填为 `versionId`、`action`、`effect`、`reasonCode`、`decisionId`。这不是 `decisionSummary`。`decisionSummary` 的必填是 `effect`、`decisionId`、`reasonCode`、`policyVersion`、`policyDigest`。完整 Decision 只以 003 定义为准。`aclDecision` 不能提交给 PEP。

### A-1 三层 — REBASED

ShareGrant 可申请的动作以 001 schema 为准：`ast.version.read` 与 `ast.content.read`（H-SEC-02 的只读类）。`ui-preview.md:91` 的 `read/readContent/consume/export`、`:119` 的「四个动作」、`:121` 的 `asset.<noun>.<verb>` 被本注记取代，原文保留。

三层同时成立：

1. UI 只展示允许申请的动作。
2. API schema 拒绝枚举之外的动作。
3. PEP 对 canonical 动作做独立校验。

UI 隐藏不是安全措施。API 校验不能替代 PEP。

### A-2 审批 schema — REBASED

见 §3.2。003 是单份事实源。002 是投影。

### A-3 离线 sweep 与 H-SEC-04 — REBASED

对照 `decision-log` H-SEC-04（约 1146–1151 行）与 `governance/src/task-run-offline-sweep.ts`。代码不改。六项分别登记：

1. **300 秒的对象不同。** H-SEC-04 的 300 秒是离线租约 TTL 上限。sweep 用 `node.last_seen` 早于 `now − 阈值`（默认 300 秒），不检查租约是否存在。原因码仍是 `LEASE_EXPIRED`。
2. **阈值没有 ≤300 秒夹取。** `offlineNodeThresholdSeconds()`（约 78–85 行）接受任意正数，含环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS`。H-SEC-04 写的是最大。
3. **没有 R1/R2/R3 分级。** H-SEC-04：R1 白名单为空（不签离线租约），R2 无例外，R3 永不离线。sweep 对租户内命中的运行同一收口，不按风险级分支，也不单独标记「R3 被离线收口」。
4. **`last_seen IS NULL` 留口。** 约 106 行要求 `last_seen IS NOT NULL`。从未心跳的节点上的运行不进入候选。H-SEC-04 与 OQ-52 没有写这种情形。代码注释写明这是保守处理，待确认。
5. **没有时钟容差。** 比较的是应用侧 `now` 与库内 `node.last_seen`。H-SEC-06 把离线撤权目标写成租约 TTL 300 秒加时钟容差。本 sweep 没有容差。
6. **收口间隔不强制。** 进程内不起定时器。决策日志 B3 建议 10 秒、不超过 30 秒。代码不校验调用间隔。

数值相同不等于语义一致。第 1 条就是这个区分。

### A-4 DRAFT-ARC-01～10 — OPEN

本单不代决。Human 对每一条二选一：

- **转正**：纳入实施基线。`DRAFT-ARC-03T`、`DRAFT-ARC-05`、`DRAFT-ARC-10` 的 S3 部分在转正前先有 SEC-03 的 Action 与字段定义。本单不补那份定义，也不转正。
- **归档**：草案留在 `tc-d3-arc-01-v21-diff-2026-11-13.md`，不作为实施输入。

涉及条目：01 UsageGrant/Subscription 只读末端；02 DSHResource 边界；03 交付元数据（SKILL/KB/MEMORY）；03T TOOL 部分；04 SKILL bundle 权威；05 ToolAssetDetails；06 ShareGrant 与 market-agent-grant 边界；07 废弃与 ADR-0012 终止边界；08 MODEL 类型；09 评估失效联动；10 切片增量。

## 5. 兼容性

列说明：现有 API 是否改变（本设计相对 HEAD 代码要改的行为）；是否需要新迁移；历史数据是否回填；是否影响在运行的 DSH 节点；是否需要兼容旧版 Agent；是否影响现有 Grant / RolePackage。本单不执行其中任何一项。

| 编号 | 现有 API | 新迁移 | 历史回填 | 在运行 DSH 节点 | 旧版 Agent | Grant / RolePackage |
|---|---|---|---|---|---|---|
| U-01 | 保持两套路径并存。不新增无前缀 `/assets` | 否 | 否 | 节点不走治理面 legacy `/assets` 则无影响 | 旧客户端若仍调 `/assets`，该路径保持到 deprecate 卡 | 无 |
| U-02 | 资产前缀保持六段键。其余 POST 保持旧全局键 | 否 | 旧键隔离，不回放 | 节点 POST 若不在四个前缀内，行为不变 | 旧 Agent 的非资产 POST 不变 | 无 |
| U-03 | 无 API 变化 | 以后的迁移必须是可 `;` 切分的 SQL | 否 | 否 | 否 | 否 |
| U-04 | 无 | 否 | 否 | 否 | 否 | 否 |
| U-05 | L1 保持 API 拒绝改写已冻结内容 | L2 才需要，且要先改 runner | 否 | 节点读到的已冻结 digest 不变 | 否 | 已发布包的 digest 不变 |
| U-06 | 不新增同语义路由 | 禁止再造同语义表 | 本单不回填 | 否 | 否 | 否 |
| U-07 | 移动审批 `/approvals` 保持。SEC 路径保持 `sec-approvals` | 否 | 否 | 否 | 否 | 发布审批继续走 SEC 表 |
| U-08 | 调用方改打已存在的 batch-consume-check。本地过滤在 PDP 拆分前不能当许可 | 否 | 否 | 组包结果在 PDP 拆分前不得当作新的节点授权 | 旧 Agent 不直接组包则无影响 | RolePackage 仍必须绑定服务端闭包快照 |
| U-09 | 未带租户的角色读取要改为失败关闭（`fleet-v1.ts:859` 是现存缺口） | 要：列扩展与日后的主键切换 | 要：`environment`/`data_scope` 与 quarantine 清单；`'global'` 不是完成态 | 节点若依赖无租户的角色查询，切换后会失败关闭 | 旧 Agent 不得再省略租户 | 现有 Grant 不因角色列扩展而扩大 |
| U-10 | 不新增一套 MKT API。补的是 PEP | 仅租户回填需要时 | 仅未回填的租户列 | 市场路由已在进程内；PEP 从缺失到强制会改变未授权调用的结果 | 旧 Agent 调用未过 PEP 的市场路径时，enforce 后会被拒绝 | 现有 Grant 不自动扩大 |
| U-11 | S8 不读真实 TaskRun 产物 | RUN 卡才建 `task_run_artifact` | RUN 卡另定，本单不回填 | 在运行节点的 `result` JSONB 不被当成授权产物 | 旧 Agent 不获得新的产物读接口 | 无 |
| U-12 | 未登记名字继续 403。替换为已登记名字不扩大权限 | 否 | 否 | 否 | 旧 Agent 发送未登记名字仍 403 | Grant 只含已登记 canonical |
| C-1 | 新写入使用 `assetId@version`。旧 `av_` 只读映射 | 否 | 只做读映射，不改写历史主键 | 节点已持有的版本 id 保持可解析 | 旧 Agent 若发送 `av_`，只走兼容映射 | RolePackage 内已存的 versionId 不改写 |
| C-2 | 新写入收紧到 semver 文本时，非 semver 新请求会 400。已存行仍可读 | 否 | 否 | 否 | 旧 Agent 已写入的文本版本仍可读 | 已冻结包的 version 字符串不变 |
| C-3 | API 输出大写。库内小写经映射 | 否 | 否 | 节点继续看到既有存储值，直到 API 映射上线 | 旧 Agent 若比较小写 `active`，要按映射读 API | 无 |
| C-4 | 新夹具与新写入使用 `tenant_` / `asset_` | 否 | 否 | 否 | 已存在的连字符 id 若有，只读兼容，不作为新 canonical | 无 |
| C-5 | 校验枚举扩大到代码已有 kind，拒绝把 `prompt` 当资产 kind | 否 | 否 | 否 | 旧 Agent 已创建的 7 类 kind 变为契约内 | 无 |
| C-6 | Tool 派生不进入一期 API | 否 | 否 | 否 | 否 | 否 |
| C-7 | 无行为变化。文档引用改为 aliases-v2 | 否 | 否 | 否 | 否 | 否 |
| C-9 / C-10 | PEP 只接受 003 全量对象。投影不能当请求 | 否 | 否 | 节点不提交 Principal | 旧 Agent 自报的 5 字段身份不能通过 PEP | 授权仍看完整 Decision |
| A-1 | 共享创建拒绝 consume/export 与旧 `asset.*` 名 | 否 | 否 | 否 | 旧客户端提交四动作会被 schema 与 PEP 拒绝 | 现有 Grant 不因 UI 文案而扩大；只读类维持 |
| A-2 | 002 不再单独演化审批字段 | 否 | 否 | 否 | 否 | 审批对象仍是 003 那一份 |
| A-3 | 无。代码保持现状，六项差异待 Human/Manager 另决 | 否 | 否 | 在运行节点仍按心跳阈值收口，这与租约 TTL 上限不是同一规则 | 旧 Agent 的离线行为不变 | 不新签离线租约（R1 白名单仍为空） |
| A-4 | 无，直至 Human 裁定 | 否 | 否 | 否 | 否 | 否 |

## 6. 逐项验收证据要求

设计阶段只定义要求。下表的「修正前」「修正后」是实施卡必须采集的证据，不是本单的测试结果。Git SHA 列在实施提交之后填写。本单不填写虚构 SHA。

跨域契约验证命令（实施改完 schema 之后）：

- `python .tasks/review/validation/run_validation.py --domain EAAGP-001`
- `python .tasks/review/validation/run_validation.py --domain EAAGP-002`
- `python .tasks/review/validation/run_validation.py --domain EAAGP-003`
- `python .tasks/review/cross-domain-joint-review-check.py`

这两支脚本会改写 `scenario-validation-report.md` 与结果 JSON。PASS 只说明设计自洽，不等于实施授权，也不等于 ACCEPTED。负向权限测试必须包含：未登记动作 403、投影冒充 Principal/Decision 被拒绝、UI 不可见的动作在 API 与 PEP 仍被拒绝。

| 编号 | 修正前应失败的检查 | 修正后应通过的检查 | 跨域 | API/DB 差异 | 负向权限 | 实施 SHA |
|---|---|---|---|---|---|---|
| U-01 | 在 `v1.ts` 再注册无前缀 `/assets` 时 Fastify 重复路由 | 现有 `/assets` 与 `/api/v1/assets*`、`/api/v1/asset-shares`、`/api/v1/asset-audit-events` 同时就绪 | 001 路由不占用 003 路径 | 路由树 diff | 无共享权限时创建 share 403 | 待填 |
| U-02 | 让资产前缀走旧全局键，或让非资产 POST 改走新表 | 同键同体回放；异体 409；跨租户隔离；旧键不回放；非资产 POST 仍走 `request_idempotency` | 003 定义、001 只适配前缀 | 无新表 | 他租户同键不得读到本租户响应 | 待填 |
| U-03 | 提交含 `DO $$` 或函数体的迁移，runner 切分失败 | 新 SQL 在 `;` 切分下整文件成功，且登记于 `migrations.mjs` | 无 | 迁移清单 diff | 无 | 待填 |
| U-04 | `src/**/__tests__/*.test.ts` 不被 `npm test` 收集 | `governance/test/*.test.mjs` 被收集；`tsc` 不把测试编进 `dist` | 无 | 无 | 无 | 待填 |
| U-05 | 把「已有 TRIGGER」写成事实，或用 API 改写已冻结内容仍 200 | API 对已冻结版本内容修改返回 409；文档把 L2 标成 DBA 未做 | 无 | `asset_version` 无不可变 CHECK 的 diff 说明 | 非属主 PATCH 403 | 待填 |
| U-06 | 为已有语义再 `CREATE TABLE` | 写入点与 §4 U-06 表一致；无第三张表 | 001 表与 003 `share_grant` 单写入点 | 表清单 diff | 无 | 待填 |
| U-07 | 在 `approvals.ts` 增加 Round/Execution | SEC 写 SQL 只出现在 `sec-approvals.ts` 与 `sec-approval-kinds.ts` | 002 调用 003 审批 | 路由仍是 SEC 7 类入口 | 非审批人 decide 403 | 待填 |
| U-08 | 002 在解析器内部自行决定 consume | 解析器返回闭包；PEP 对 `ast.version.consume` 另测 | 001 解析、003 许可、002 调用 | 无新表 | 无 consume 权限时组包失败，且失败来自 PEP | 待填 |
| U-09 | 无租户读取仍返回其他租户角色；或新建第二张角色表 | 选定租户过滤；未选定失败关闭；`'global'` 进入 quarantine 报告；唯一键切换证据 | 003 拥有角色租户化 | 列与主键 diff | 跨租户读角色 403/空 | 待填 |
| U-10 | 文档仍指导「MKT 无路由所以不测」 | 已注册市场路由有 PEP 夹具；未接 PEP 的旧路径单独列表 | 003 PEP 与 MKT 路由 | 路由清单 diff | 无对应 `mkt.*` 时 403 | 待填 |
| U-11 | S8 声明 E2 或直接读 `task_run.result` 当授权产物 | S8 夹具标 E0；无 `run.artifact.read` 时产物接口不存在 | RUN 卡与 001 S8 | 确认无 `task_run_artifact` | 仅有 `run.task.read` 时读产物 403 | 待填 |
| U-12 | 切片使用 `readMetadata` 等未登记名时期望 200 | 调用点均为 §3.1 的 canonical；未登记名 403 | 003 注册表是事实源 | 注册表 diff 仅含已批准提案 | 每一条未替换名字 403 | 待填 |
| C-1 | 新写入接受 `av_` 为唯一 id | 新 id 匹配 `assetId@version`；`av_` 只出现在兼容映射 | 002 闭包节点使用同一 id | 样例 diff | 无 | 待填 |
| C-2 | schema 仍要求 integer 而库列为 TEXT，校验互失败 | 契约为 TEXT；新写入 semver；旧文本可读 | 无 | 列类型仍是 TEXT | 无 | 待填 |
| C-3 | API 与 `asset_definition.status` 直接字符串比较 | API 大写，定义表小写，版本表大写，映射测试双向通过 | 无 | 无强制改列 | 无 | 待填 |
| C-4 | Demo `tenant-A` 通过 `^tenant_` | 夹具为 `tenant_` / `asset_`；连字符新写入失败 | 无 | 无 | 无 | 待填 |
| C-5 | `knowledge` 资产被 canonicalKind 拒绝，或 `prompt` 被当成资产 kind | 九值枚举与 `KIND_PREFIX` 加 `schema`/`context` 一致 | 无 | 无 | 无 | 待填 |
| C-6 | 一期验收要求 Tool 派生成功 | `variant.kind` 仍为 skill/prompt；Tool 派生用例标二期 | 无 | CHECK 保持 | 无 | 待填 |
| C-7 | 文档断言 `aliases-v1` 或 ast 只有 38 条 | 机读比较文档引用与 JSON：`aliases-v2`，ast 44 条 | 001 不另建表 | 注册表本单无 diff | 无 | 待填 |
| C-9 | 5 字段主体被 003 schema 接受 | 12 字段才通过；5 字段投影被拒绝为授权请求 | 001/002 投影、003 全量 | schema diff | 自报主体 403 | 待填 |
| C-10 | 5 字段决策被 PEP 当作完整 Decision | 缺 `obligations` 等必填时失败 | 同 C-9 | schema diff | 伪造 decisionId 403 | 待填 |
| A-1 | UI 文案仍是唯一约束，API 接受 consume | schema 拒绝枚举外动作；PEP 对隐藏动作仍 403 | 001 申请、003 校验 | share actions 枚举 | 直接调用 consume 403 | 待填 |
| A-2 | 002 schema 增加 003 没有的必填 | 002 投影字段是 003 的子集；校验以 003 为准 | 002 引用 003 | 字段名单 diff | 无 | 待填 |
| A-3 | 把「都是 300 秒」写成语义一致 | 六项差异仍逐条在案；代码行为与本文件 §4 A-3 一致 | H-SEC-04 与 RUN sweep | 无代码 diff | 无 | 待填 |
| A-4 | 把 DRAFT 当作已冻结实施输入 | Human 书面选择转正或归档之后才有实施检查 | 03T/05/10-S3 依赖 SEC-03 | 无 | 无 | 待填 |

## 7. 状态追踪

只使用 `OPEN → REBASED → IMPLEMENTED → VERIFIED → ACCEPTED`。本表没有 IMPLEMENTED、VERIFIED、ACCEPTED。REBASED 表示设计基线已改口。代码栏是静态事实，不是验收。

| 编号 | 状态 | HEAD 上的代码事实 | 计入三包实施完成度 |
|---|---|---|---|
| U-01 | REBASED | 两套路由已并存，共享与审计路径已注册 | 设计已对齐；实施验收未做 |
| U-02 | REBASED | 旧钩子与六段键已按前缀分开 | 同上 |
| U-03 | REBASED | runner 只吃已登记 SQL | 同上 |
| U-04 | REBASED | 测试入口已是 `test/*.test.mjs` | 同上 |
| U-05 | REBASED | L1 在 API；L2 无触发器 | 同上。L2 不在本期承诺 |
| U-06 | REBASED | 草稿表与冻结表均已存在 | 同上 |
| U-07 | REBASED | SEC 路由在 `sec-approvals.ts` | 同上 |
| U-08 | REBASED | 函数与路径已存在；PDP 未接入 | 同上。PDP 拆分仍是实施缺口 |
| U-09 | REBASED | 仅 `tenant_id` 列与部分回填 | 同上。列与主键切换未做 |
| U-10 | REBASED | Listing/Grant API 已注册 | 同上。PEP 覆盖未在本单证明 |
| U-11 | REBASED | 无 `task_run_artifact`。S8 口径定为 E0 | 设计约束计入。RUN 卡 OPEN，不计入 |
| U-12 | REBASED | 映射已定。注册表未改 | 映射计入。写入注册表 OPEN，不计入 |
| C-1 | REBASED | 代码 id 为 `assetId@version`。schema 仍是 `^av_` | 设计已对齐。schema 文件未改 |
| C-2 | REBASED | 列是 TEXT。schema 仍是 integer | 同上 |
| C-3 | REBASED | 定义表小写，版本表路径用大写 | 同上 |
| C-4 | REBASED | schema 正则仍是下划线前缀 | 同上 |
| C-5 | REBASED | 代码 7 类加 schema。schema 枚举未改 | 同上 |
| C-6 | REBASED | CHECK 为 skill/prompt | 同上 |
| C-7 | REBASED | JSON 已是 aliases-v2 / ast 44 | 同上。架构句未改原文 |
| C-8 | REBASED | 与 U-12 同一映射 | 与 U-12 相同 |
| C-9 | REBASED | 001 主 schema 已是 12 字段。闭包 JSON 仍是 5 字段投影 | 设计已对齐 |
| C-10 | REBASED | 001 decision 已是 12 必填。aclDecisions 条目是 aclDecision，不是 decisionSummary | 设计已对齐 |
| A-1 | REBASED | schema 枚举已是两个只读动作。UI 原文未改 | 设计已对齐 |
| A-2 | REBASED | 必填名单目前相同，仍是两份 JSON | 设计已对齐 |
| A-3 | REBASED | 六项差异按当前源码登记。代码未改 | 设计已对齐 |
| A-4 | OPEN | 草案仍为 DRAFT | 否。待 Human |

## 8. 契约验证脚本

**NOT RUN。**

`python .tasks/review/validation/run_validation.py` 会写入 `.tasks/review/validation/results/<task>.json` 和各包 `scenario-validation-report.md`。`cross-domain-joint-review-check.py` 会写入联合评审结果 JSON。本单不改写这些冻结报告，所以没有执行它们。

因此没有新的 PASS/FAIL 数字。§6 的命令是实施改完契约文件之后的证据要求。即便将来 PASS，也只证明设计自洽。

## 9. 本单没有做的事

未改生产代码、迁移、注册表、PEP、Grant、RolePackage。未把 A-4 转正或归档。未把任何项标成 IMPLEMENTED、VERIFIED 或 ACCEPTED。未向 Developer 下发实施任务。
