# EAAGP-003 S0：D-01～D-08 实现记录（2026-11-17）

- 任务／切片：EAAGP-003 S0 决策项 **D-01～D-08**（li 2026-11-17 拍板；依据 [`s0-contract-route-decision.md`](./s0-contract-route-decision.md) §3.3）
- 执行者：Full-stack Developer Agent
- 日期：2026-11-17（Asia/Shanghai）
- 文档状态：`IMPLEMENTED（未提交）`。本文件只记录本轮实现与证据，不改变设计基线状态、ADR 状态或 DESIGN-E0 结论。
- 严格边界（本轮已遵守）：只改 `governance/` + `.tasks/review/EAAGP-003/`；**未** `git commit`／`push`；未启动服务、未连生产库、未改企业集成。
- 工作区：HEAD 未提交（本地工作树）；项目 Node `C:\Program Files\nodejs\node.exe` v24.19.0。

## 1. 决策 → 实现对照

| # | 拍板 | 实现（文件／符号） | 测试 |
|---|---|---|---|
| **D-01** | 增补 `$defs.authorizationRequest`：请求只含 action／selector／environment／scope／context／tenant；身份从 Principal 派生 | Schema：`data-contracts.schema.json` 新增 `$defs.authorizationRequest`（19 个 `$defs`；顶层 **required 仍为 13 族**，新引用只作可选属性）+ `data-examples.json` 新增正例。运行时：新增 `governance/src/authorization-request.ts`（`AUTHORIZATION_REQUEST_SCHEMA_VERSION`、`parseResourceSelector`、`parseAuthorizationEnvironment`、`buildAuthorizationRequest`）；`policy.ts` `/authz/check` 用 Principal 的 `selectedTenantId` 生成 `authorizationRequest` 并回显，旧 `resource`／`tenantId` 继续接受 | `sec-action-registry.test.mjs`（D-01 两组）；`sec-pdp-idempotency.test.mjs`（D-01 两组：契约七字段、身份字段不出现、非成员 tenant 403、非法 environment 400、旧字段兼容） |
| **D-02** | 状态词表映射迁移：`INVALIDATED→STALE`、`WITHDRAWN→REVOKED`，新增 `CONSUMED` | `sec-approval-kinds.ts`：`APPROVAL_STATUS` 改为目标 8 态；新增 `APPROVAL_STATUS_READ_ONLY_LEGACY=['UNKNOWN']`、`APPROVAL_STATUS_LEGACY_MAP`、`APPROVAL_STATUS_DB_VALUES`、`normalizeApprovalStatus`、`approvalStatusStorageValues`。`sec-approvals.ts`：`invalidateApproval`／payload 篡改路径写 `STALE`，`withdrawApproval` 写 `REVOKED`，读路径 `projectedStatus` 归一；新增 `consumeApproval`（APPROVED→CONSUMED，写 `consumed_at`／`action_execution_id`，审计 `sec.approval.consume` + outbox）。DB：`migration-v34-sec-approval-status.sql`（expand 11 值 → backfill 旧值留 `status_raw` → shrink 9 值），新增 `consumed_at`／`action_execution_id` 列与唯一索引；`migration-v32` 的状态归一扩到目标态以保证整套迁移可重放 | `sec-approvals-migration.test.mjs`（词表映射、DB CHECK、expand→backfill→shrink 顺序、旧值新写 23514、CONSUMED 可写、一个 execution 只消费一条）；`sec-approvals-decide.test.mjs`（篡改→STALE）；`sec-approvals-lifecycle.test.mjs`（撤回→REVOKED、invalidate→STALE） |
| **D-03** | 注册独立 Action `sec.approval.sweep`／`sec.approval.withdraw`，与已落地审批契约对齐、不另起动作名 | `action-registry.json` 新增 2 条（R2，`ApprovalRequest`，180→182）；`sec-approval-kinds.ts` `SEC_APPROVAL_ACTIONS` 增 `sweep`／`withdraw`（+ 本期用到的 `consume`）；`sec-approvals.ts` sweep 路由与 sweep 审计用 `sec.approval.sweep`、withdraw 路由与审计用 `sec.approval.withdraw`；`route-security.ts` 两条路由元数据同步 | `sec-action-registry.test.mjs`（登记/非退役、常量、路由元数据、注册表快照一致）；`sec-approvals-lifecycle.test.mjs`（sweep 鉴权与行为不变） |
| **D-04** | 对外以目标码为契约；旧码边界映射；测试依赖码先不删 | 新增 `governance/src/error-codes.ts`：`TARGET_ERROR_CODES`（§6.2 的 17 个具名码；第 18 类是 202+`UNKNOWN`）、`TARGET_ERROR_STATUS`、`LEGACY_ERROR_CODE_MAP`（设计点名的 3 组：`AUTHZ_DENIED→ACTION_DENIED`、`APPROVAL_PAYLOAD_HASH_MISMATCH→APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_NONCE_CONSUMED→APPROVAL_REPLAYED`）、`boundaryErrorCode`／`errorCodeContract`。边界接线：`sec-approvals.sendFailure`、`route-security.denyRoute`、`policy.denyAuthzCheck`。默认 `SEC_ERROR_CODE_CONTRACT=legacy`（响应与旧码逐字节兼容；不追加字段），切 `target` 时返回目标码并附 `legacyCode`（审计仍写内部真实原因） | `sec-action-registry.test.mjs`（17 码＋状态、3 组映射、legacy 无新增字段、target 附 `legacyCode`、非法值回退 legacy） |
| **D-05** | `/authz/check` 强制 Action 注册，未注册 403 `ACTION_NOT_REGISTERED`（S2 起生效） | 新增 `governance/src/action-registry.data.ts`（注册表快照，运行时**不读** `.tasks`）+ `action-registry.ts`（`resolveAction`／`canonicalActionOf`／`isRegisteredAction`／`isDeprecatedAction`／`permissionGrantsAction`）；`policy.ts` 在 PDP 前解析 Action：默认 **shadow**（求值口径不变，响应/审计记录 `actionRegistry`），`AUTHZ_ACTION_REGISTRY_ENFORCE=true` 时未注册 403 `ACTION_NOT_REGISTERED`、歧义别名 403 `ACTION_ALIAS_AMBIGUOUS`。开关默认值即为 S0 的「S2 起生效」：本卡不提前改变一期对外行为，但实现与测试已就绪 | `sec-pdp-idempotency.test.mjs`（shadow 不拦截＋记录；enforce 两种 403＋审计真实原因）；`sec-action-registry.test.mjs`（canonical／唯一别名／歧义／未注册；快照与设计包逐条一致） |
| **D-06** | 幂等 Schema expand：DB 增列/视图；state 增 `FAILED_RETRYABLE`／`FINAL` | `idempotency.ts`：`IDEMPOTENCY_STATES`（目标 5 值）、`IDEMPOTENCY_STATES_DB`（+一期 `FAILED` 只读兼容）、`IDEMPOTENCY_STATE_CHECK` 文本、`IDEMPOTENCY_RECORD_TTL_MS`／`idempotencyRecordTtlMs`、`IDEMPOTENCY_FINAL_FAILURE_CODE`；写入 `legacy_state`（`NOT_LEGACY`）、`expires_at`、`response_body_ref`；`FAILED_FINAL` 有首响应回放、无首响应 409 不重执行；`FAILED`／`FAILED_RETRYABLE` 可重试。DB：`migration-v34-sec-idempotency-expand.sql`（`response_body_ref` 列、state CHECK 6 值、`legacy_state` DEFAULT/NOT NULL、`expires_at` 默认与回填、索引） | `sec-pdp-idempotency.test.mjs`（`legacy_state`／`expires_at`／`response_body_ref` 断言、隔离键 `FAILED_FINAL`、FAILED_FINAL 不重执行、FAILED_FINAL 回放、一期 `FAILED` 可重试）；`sec-approvals-migration.test.mjs`（DB CHECK 与代码同值） |
| **D-07** | 审计只写 canonical；补注册 `mkt.resource.suspend` | `action-registry.json` 新增 `mkt.resource.suspend`（R2，`DSHResource`，183 条）；`sec-resource-revocation.ts`：新增 `SEC_RESOURCE_REVOCATION_ACTIONS`（canonical），全部审计落库改 canonical（`mkt.resource.revoke`、`sec.resourcerevocation.read/approve/breakglass/review`、`sec.securityincident.create`），权限点匹配改 `permissionGrantsAction`（调用方持旧别名或 canonical 均可，别名只在边界转换）；`flt-dsh-resource.ts`：暂停/吊销/敏感读审计写 canonical（`mkt.resource.suspend`／`mkt.resource.revoke`／`mkt.resource.read`），`hasPermission` 同样别名归一 | `sec-resource-revocation.test.mjs`（审计 action＝canonical；`x-permissions` 仍用一期别名以证明边界归一可用）；`sec-action-registry.test.mjs`（suspend 已登记＋权限点归一） |
| **D-08** | sweep 归属 S4/S5 统一注册；不与「admin + automation-operator 可调 sweep」冲突 | 审批 sweep：独立 `sec.approval.sweep`，`requireSweepOperator`／`APPROVAL_SWEEP_ROLES=['admin','automation-operator']` **未改**；离线 sweep：审计 action 由未注册的 `task.offline_lease_sweep` 改为 canonical `run.task.control`，`data_scope.systemReason='OFFLINE_LEASE_EXPIRY_SWEEP'` 标明系统归因，`OFFLINE_SWEEP_ROLES=['admin','automation-operator']` **未改** | `run-offline-lease-sweep.test.mjs`（审计 action＝`run.task.control`＋`systemReason`；鉴权与收口链不变）；`sec-approvals-lifecycle.test.mjs`（sweep 鉴权仍 403/401 口径） |

## 2. 契约/词表关键映射（实现口径）

| 项 | 一期 | 目标（本轮实现） |
|---|---|---|
| 审批状态 | `PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN/UNKNOWN` | `PENDING/APPROVED/CONSUMED/REJECTED/EXPIRED/REVOKED/STALE/SUPERSEDED`；`UNKNOWN` 只读隔离；库 CHECK＝目标 8 态＋`UNKNOWN` |
| 幂等状态 | `IN_PROGRESS/SUCCEEDED/FAILED/UNKNOWN` | `IN_PROGRESS/SUCCEEDED/FAILED_RETRYABLE/FAILED_FINAL/UNKNOWN`；`FAILED` 只读兼容；库 CHECK＝6 值 |
| 审批 sweep 审计 Action | `sec.approval.decide`（挂靠） | `sec.approval.sweep` |
| 审批 withdraw 审计 Action | `sec.approval.request`（挂靠） | `sec.approval.withdraw` |
| 离线 sweep 审计 Action | `task.offline_lease_sweep`（未注册） | `run.task.control` + `data_scope.systemReason` |
| 吊销/事件审计 Action | `sec.resource.revoke.*`、`sec.security_incident.create` 别名 | `sec.resourcerevocation.*`、`sec.securityincident.create`、`mkt.resource.revoke` |
| 对外错误码 | 旧码（默认） | 目标码（`SEC_ERROR_CODE_CONTRACT=target`）；默认仍旧码，旧码未删 |

## 3. 验证（本轮实际执行）

| 检查 | 命令 | 结果 |
|---|---|---|
| TypeScript | `cd governance && node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **0 error**（输出为空；证据 [`evidence-s0-d01-d08/tsc-20261117.txt`](./evidence-s0-d01-d08/tsc-20261117.txt)） |
| governance 全量 | `cd governance && node --import tsx --test test/*.test.mjs` | **584/584 pass，0 fail**（证据 [`evidence-s0-d01-d08/governance-tests-20261117.log`](./evidence-s0-d01-d08/governance-tests-20261117.log)） |
| 设计包 Schema 一致性（只读复刻校验器，不写 `validation/results`） | `node .tasks/review/EAAGP-003/evidence-s0-d01-d08/schema-example-check.mjs` | 14 个示例 **0 error**；`authorizationRequest` 0 error；带身份字段被拒；缺 `tenant` 被拒（证据 [`evidence-s0-d01-d08/schema-example-check.out.txt`](./evidence-s0-d01-d08/schema-example-check.out.txt)） |
| 注册表快照同步 | `node governance/scripts/gen-action-registry-snapshot.mjs` + `test/sec-action-registry.test.mjs` | 183 条；快照与 `.tasks/review/EAAGP-003/action-registry.json` 逐条一致 |
| 新增/更新测试文件 | 见 §1 表格 | `sec-action-registry.test.mjs` 新增 9 个用例；`sec-pdp-idempotency.test.mjs` 由 12 → 24 个用例；审批/吊销/离线 sweep 断言按拍板更新 |

## 4. 变更文件

新增：

- `governance/src/action-registry.ts`、`action-registry.data.ts`、`authorization-request.ts`、`error-codes.ts`
- `governance/db/migration-v34-sec-approval-status.sql`、`migration-v34-sec-idempotency-expand.sql`
- `governance/scripts/gen-action-registry-snapshot.mjs`
- `governance/test/sec-action-registry.test.mjs`
- 本文件 + `evidence-s0-d01-d08/`（3 个证据文件）

修改：

- `governance/src/`：`policy.ts`、`sec-approval-kinds.ts`、`sec-approvals.ts`、`route-security.ts`、`idempotency.ts`、`sec-resource-revocation.ts`、`flt-dsh-resource.ts`、`task-run-offline-sweep.ts`
- `governance/db/`：`migrations.mjs`、`migration-v32-sec-approvals.sql`（仅把状态归一扩到目标态，保证整套迁移可重放；收缩由 v34 完成）
- `governance/test/`：`sec-approvals-migration`、`sec-approvals-decide`、`sec-approvals-lifecycle`、`sec-pdp-idempotency`、`sec-resource-revocation`、`run-offline-lease-sweep`
- `.tasks/review/EAAGP-003/`：`data-contracts.schema.json`、`data-examples.json`、`action-registry.json`

## 5. 未改动／不在本轮范围

- **outbox 事件类型**保留（`approval.invalidated.v1`、`approval.withdrawn.v1`）；事件分类契约本轮未拍板。
- **审计 `reason` 标签**保留（`APPROVAL_INVALIDATED`、`APPROVAL_WITHDRAWN`）；D-02 只迁状态词表。
- 未实现 ActionExecution／RBR Round／Lease v2／AuditEvent 链（S4／S5／S6 切片）。
- 未修改 `approvals.ts`（legacy 移动审批，P0-3）。
- 未修改 001 资产前缀幂等语义与旧全局 `request_idempotency` 钩子（P0-2）。

## 6. NOT RUN

| 项目 | 状态 | 原因 |
|---|---|---|
| 根 `npm test` / `npm run test:core` / `npm run test:ui` | **NOT RUN** | 本轮只改 governance；按任务口径执行 governance 全量（584/584）。跨模块回归不在本卡范围 |
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | **NOT RUN** | 该脚本会写 `validation/results/` 与报告，超出「只改两目录」边界；改用只读复刻校验器（§3） |
| `manager-design-acceptance-check.py` | **NOT RUN** | 同上（会写验收产物）；未改设计正文，只增补 `$defs` |
| 真实 PostgreSQL 迁移执行（`scripts/migrate-up.mjs`，生产/集成分支） | **NOT RUN** | 仅在测试内 embedded-postgres 全量迁移；无生产/集成库授权 |
| E2（真实 HTTPS／mTLS／隔离 CA／节点／Connector／出口／WORM／SOC） | **NOT RUN** | 外部环境未提供 |
| E3（企业微信／企业 CA／真实业务写／企业 SOC／WORM 签认） | **NOT RUN** | 企业材料与责任人未齐（H-SEC-08） |
| 浏览器／可访问性／console UI 测试 | **NOT RUN** | 无前端改动（`UsageGrantPages.tsx` 未改；状态词表迁移后前端仍按字符串渲染，REVOKED／STALE 属新增值，S7 统一收口） |
| 生产 `SEC_ERROR_CODE_CONTRACT=target`、`AUTHZ_ACTION_REGISTRY_ENFORCE=true` 的线上切换 | **NOT RUN（未切换）** | D-04／D-05 的 enforce 由 S2 验收批次执行；本轮只提供实现与测试 |

## 7. 回滚

1. 代码：`git checkout -- governance/src governance/db governance/test`（保留新增文件则一并删除 4 个新源文件、2 个迁移、1 个脚本、1 个测试）。不删除已写入的 `approvals`／`idempotency_record` 数据。
2. DB：v34 两个迁移均为 expand／backfill（`migration-v34-sec-approval-status.sql` 的状态回填不可逆）。回滚只回应用与读取口径；如需回退数据，按 `status_raw` 还原 `INVALIDATED`／`WITHDRAWN`（本卡不提供自动回滚脚本，需 DBA 复核）。
3. 契约：撤回 `data-contracts.schema.json` 的 `$defs.authorizationRequest` 与 `data-examples.json` 正例、`action-registry.json` 的 3 条新增 Action。
4. 开关：`AUTHZ_ACTION_REGISTRY_ENFORCE` 删除即回 shadow；`SEC_ERROR_CODE_CONTRACT` 删除即回 legacy。

## 附：变更记录

| 日期 | 版本 | 变更 | 执行者 |
|---|---|---|---|
| 2026-11-17 | v1.0 | 实现 D-01～D-08（未提交）；登记验证证据与 NOT RUN | Full-stack Developer Agent |
