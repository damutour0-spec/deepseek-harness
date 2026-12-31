# PR-A Phase 2 — DAG Runner 控制面触发/定时调度/共享 ExecutionPool/结构化可观测、PR #200 5 项观察与 PR #206 独立 QA L0 返工闭环

> **状态与边界声明（MANDATORY）**
> - **Owner 书面启动授权**：2026-12-30 23:21 CST（承接 Owner item 289 OD-01..OD-08、Phase 1 PR #200 `e6bfc1ff` 及 Owner item 292 `e4700` 锁定 5 项 QA 观察）
> - **独立 QA L0 返工承接**：`AC-PR206-PRA-PHASE2-DAG-RUNNER-REVIEW-FAIL-L0-REWORK-20261231-b4e2751d`（本版全量闭环 `L0-1`、`L0-2`、`F3`、`F4`、`F5`、`F6`、`F7`、`F9`、`F10`）
> - **Git 基线**：`origin/feat/eaagp001-ontology-skill` @ `c80f51e5ba8cebc20e3dc372b93b7cff1502889b`
> - **开发分支**：`feat/pr-a-dag-runner-phase2`（PR #206）
> - **部署与启用状态**：**纯离线开发与测试 / 未合并 / 未部署 / 未建 tag / 所有新增 Feature Flag 默认 `OFF`**
> - **DB Migration 数量**：**0**（严格沿用 OD-06 零迁移路线，全部复用既有表与进程内有界调度/只读状态）
> - **单实例范围声明（F7）**：Phase 2 控制面内存定时调度表（`createDagControlScheduler`）与触发幂等去重缓存/并发锁（`inFlightIdempotency` + `idempotencyCache`）属于**单进程/单治理实例内存范围（single-instance process-scoped）**，不跨多副本共享或重启持久化；多实例持久化调度/幂等存储明确留待 Phase 3。
> - **隔离边界**：未触碰 `10.0.6.185`、`10.0.3.82`、`node.win.1`、任何生产宿主机、`Caddyfile`、Docker 部署或旧目录；不声称 M4 PASS、生产准入或真实商用 LLM 验收。

---

## 1. PR #200 5 项锁定 QA 观察闭环映射表（Owner item 292 `e4700`）

| 观察项 | 根因 / 观察内容 | Phase 2 修改文件与精确行号 | 行为变更 | 对应单测与重跑命令 |
|---|---|---|---|---|
| **Obs 1** | Kill-Switch 文件哨兵原使用 `existsSync` + `catch { return false }`（FS 异常 fail-open），且仅依赖 `POLL_MS`（5s）取消轮询，缺乏入口即时检查与有界轮询上限 | `node-agent/dag-router.mjs:44-160`, `node-agent/dag-runner.mjs:460-493, 625-657`, `node-agent/node-agent.mjs:151-251, 2027-2049, 2313-2395`, `governance/src/dag-control-plane.ts:187-350, 1703-1748` | 改用 `statSync`：`ENOENT` 判为 `INACTIVE`，其余任意 FS 异常（`EACCES`/`EIO`/`EPERM`/异常等）**确定性 fail-closed**（`FS_ERROR_FAIL_CLOSED` → `DAG_KILL_SWITCH_ACTIVE`）并通过结构化 `onAudit` 发出告警与审计事件（含后台轮询）；收敛 `DAG_RUNNER_KILL_SWITCH_POLL_MS`（默认 1000ms，硬边界 `[100ms, 5000ms]`）；在 dispatch 入口、`executeDagTask` 入口、每层/每步安全点与控制面触发入口即时检查 | `node-agent/test/dag-router.test.mjs` (`PR #200 Obs 1`), `node-agent/test/dag-phase2.test.mjs` (`Obs 1 运行时与边界触发` / `F5 后台轮询 onAudit`), `governance/test/dag-control-plane-phase2.test.mjs` (`Phase 2 Obs 1 + F5 控制面 Kill-Switch`) |
| **Obs 2** | Flag ON 且 `frozen_task_spec_verified=false` 时原逻辑仅在 `allowlisted === true` 分支拦截，未命中 allowlist 时存在落入 `DSH_REASONING` 的边缘路径 | `node-agent/dag-router.mjs:522-562` | `DAG_RUNNER_ENABLED=ON` 下，只要 `frozen_task_spec_verified === false` / `null` 或 `frozen_task_spec_envelope.verified === false`（及声明 DAG 但缺失 verified 标记），**无论是否命中 allowlist** 一律无条件返回 `REJECTED`（`ROUTE_FROZEN_SPEC_UNVERIFIED` / `DAG_SNAPSHOT_TAMPERED`）并触发结构化审计，绝不回退 `DSH_REASONING`；Flag OFF 保持 100% 兼容 | `node-agent/test/dag-router.test.mjs` (`PR #200 Obs 2`：覆盖 allowlist 命中、空/不匹配 allowlist、null 标记、缺失标记、Flag OFF 兼容) |
| **Obs 3** | `projectFrozenTaskSpecForTaskRun()` 在 unverified 或跨租户（`TASK_DEFINITION_TENANT_MISMATCH`）路径仍回传 `tdRow.task_definition_id` | `governance/src/task-definition.ts:570-595`, `governance/src/fleet-v1.ts:1202-1210`, `node-agent/dag-router.mjs:399-417` | `unverified()` 固定收敛 `task_definition_id: null` 与 `frozen_task_spec_envelope.taskDefinitionId: null`，不读取 `tdRow` 任何字段、不投递 `task_spec`；`GET /api/v1/task-runs` 与 `dag-router.mjs` 双端兜底不透出未验签 `task_definition_id` | `governance/test/dag-frozen-task-spec-projection.test.mjs` (`OD-01 A / P1-4 / PR #200 Obs 3`), `governance/test/dag-runner-e1.test.mjs` (`E1 P0-1 / P1-3 / P1-4`) |
| **Obs 4** | `node-agent` 单测存在 4 个 skipped 用例，需诚实查明位置与跳过前置条件并在代码与文档中清晰标注 | `node-agent/test/erp-mcp.e2e.test.mjs:11-13, 54, 163, 249, 297`, `node-agent/test/erp-mcp-task-context.test.mjs:184-189, 484` | 完整定位 4 个用例并清晰标注 `SKIP(real-DSH prerequisite)` 原因与前置条件（不篡改既有跳过判定逻辑）：<br>1) `erp-mcp.e2e.test.mjs:163` (`task-75：真实 DSH 会话看到 5 个 ERP 工具并调用 erp.query_work_order`)<br>2) `erp-mcp.e2e.test.mjs:249` (`task-75：MCP 端点不可达时 DSH 会话仍然启动（fail-open）`)<br>3) `erp-mcp.e2e.test.mjs:297` (`task-78：PEP 把逻辑 toolAllow 映射为 DSH 公共名并收窄 MCP 可见性`) — 以上 3 项前置条件：无头 CI / 离线环境未安装本地 DSH CLI (`DSH_CLI`)<br>4) `erp-mcp-task-context.test.mjs:484` (`W4B-F7 真实 DSH 路径：任务级 patch 注入...`) — 前置条件：需显式 `W4B_F7_REAL_DSH_E2E=1` 且本地具备兼容 0.2.2-rc.1 `DSH_CLI` | 详见本文 §5 本地与 CI 验证矩阵 |
| **Obs 5** | 留存清晰验证矩阵供 `独立QA总审` 复核重跑 | `docs/ops/pr-a-dag-runner-phase2.md`（本文档） | 提供 5 项观察映射、PR #206 L0 返工 9 项闭环表、OD-01..OD-08 与 4 条治理红线逐条核验表、Phase 2 控制面/定时/Pool/可观测/回滚手册、精确本地离线 + 真实 embedded-PG E1 验证命令与 `NOT RUN` 清单 | 本文档可直接按 §5 命令独立复跑 |

---

## 2. PR #206 独立 QA L0 返工项闭环映射表（`AC-PR206-...-b4e2751d`）

| 返工项 | 严重级 | 修改文件与精确行号 | 闭环实现摘要 | 对应测试与断言 |
|---|---|---|---|---|
| **L0-1 (F1/F8)** | L0 阻断 | `governance/src/dag-control-plane.ts:187-350, 1446-1460, 1770-2142`, `governance/src/route-security.ts:658-690` | 1) 全部 8 条 `/api/v1/dag/*` 路由（含 `POST /api/v1/dag/kill-switch` L1971/L2026、`GET /api/v1/dag/observability` L2075、`GET /api/v1/dag/schedules` L1812）补齐 `DAG_CONTROL_PLANE_ENABLED` Flag Gate，OFF 时一律 fail-closed 返回 **HTTP 503**；<br>2) Kill-Switch 严格拆分为**租户级**（默认 `scope='tenant'`：`engageTenant`/`disengageTenant` + `pauseForTenant`，仅暂停/阻断/计数本租户，租户 B 零影响）与**全局级**（`scope='global'`：`engageGlobal`/`disengageGlobal` + `pauseAll`，严格限定 `PLATFORM_ADMIN_ROLES`，非平台管理员返回 **HTTP 403**）；文件哨兵与环境变量保持运维全局 fail-closed 语义 | `governance/test/dag-control-plane-phase2.test.mjs` (`L0-1`), `governance/test/dag-control-plane-e1.test.mjs` (Test 1 & Test 3) |
| **L0-2 (F2)** | L0 阻断 | `governance/src/dag-control-plane.ts:698-741, 1062-1095` | `recordRejected` 抛出的错误强制打标 `_dagObserved = true`，`catch` 仅对 `!err._dagObserved` 的外部/未捕获异常补记 1 次并打标，彻底消除 `try` 内所有拒绝路径（含 `ASSIGNMENT_NOT_FOUND`、grant/release/spec 校验等）双重记录 | `governance/test/dag-control-plane-phase2.test.mjs` (`L0-2`：断言 `events===1`, `triggers_total===1`, `triggers_rejected===1`, `authz_log INSERT===1`), `governance/test/dag-control-plane-e1.test.mjs` (Test 2) |
| **F3** | P1 | `node-agent/node-agent.mjs:2637-2663`, `node-agent/dag-execution-pool.mjs:12-13, 41-86`, `governance/src/dag-control-plane.ts:140-166`, `node-agent/config.env.example` | 统一未设 `DAG_EXECUTION_POOL_MAX_SLOTS` 时的有效默认值为 **`8`**（导出 `resolveNodeExecutionPoolMaxSlots` 默认 `EXECUTION_POOL_DEFAULT_MAX_SLOTS = 8`，`16` 为硬上限，超 `16` 按配置 clamp 或 strict fail-closed），4 处口径 100% 一致 | `node-agent/test/dag-phase2.test.mjs` (`F3 生产 resolveNodeExecutionPoolMaxSlots 默认值 8 与上限 16/strict`) |
| **F4** | P1 | `governance/test/dag-control-plane-e1.test.mjs`（新增）, `docs/ops/pr-a-dag-runner-phase2.md` | 新增真实 `embedded-postgres` 18.4（全迁移 v0..v82）E1 集成测试，实测 Phase 2 `POST /api/v1/dag/triggers` + 单次 `authz_log` INSERT、`fleet-v1` `__dagPlan` 拦截、scheduler 真实 PG fire/幂等去重、`GET /api/v1/dag/observability` 真实 PG SQL 聚合与租户隔离、`POST /api/v1/dag/kill-switch` 503/403/租户与全局隔离；同步刷新本文全部行号与测试数量至零漂移 | `governance/test/dag-control-plane-e1.test.mjs`（3/3 PASS）+ `governance/test/dag-runner-e1.test.mjs`（5/5 PASS） |
| **F5** | P1 | `node-agent/node-agent.mjs:151-251, 2039`, `governance/src/dag-control-plane.ts:1703-1748` | `node-agent` 后台 `dagKillSwitch.startPolling`（经 `startDagKillSwitchLoopIfEnabled`）接入 `emitNodeKillSwitchAudit`，`governance` 默认 `killSwitch` 接入 `emitKillSwitchAudit`（同步写 `observability` 事件与 `authz_log`），FS 非 `ENOENT` 错误稳定产出结构化审计与 `FS_ERROR_FAIL_CLOSED` | `node-agent/test/dag-phase2.test.mjs` (`F5 & F10`), `governance/test/dag-control-plane-phase2.test.mjs` (`F5`) |
| **F6** | P1 | `governance/src/dag-control-plane.ts:1608-1692, 1807-1824, 2070-2142` | 新增 `resolveAuthorizedDagTenants()`，对调用者候选租户**逐租户调用 B PDP `evaluateDecision`**，`GET /api/v1/dag/schedules` 与 `GET /api/v1/dag/observability` 仅聚合/返回 PDP `PERMIT` 的租户数据（指定租户 DENY 或全部租户 DENY 一律返回 **HTTP 403**） | `governance/test/dag-control-plane-phase2.test.mjs` (`F6`), `governance/test/dag-control-plane-e1.test.mjs` (Test 2) |
| **F7** | P2 | `governance/src/dag-control-plane.ts:63-64, 664, 801-805, 1102-1114, 1177-1178, 1295-1315`, `docs/ops/pr-a-dag-runner-phase2.md` | 1) 增加 `inFlightIdempotency` 并发同 key 去重锁，消除并发竞态双发；<br>2) 内存调度表增加硬上限（`DAG_SCHEDULES_MAX_PER_TENANT = 64`、`DAG_SCHEDULES_MAX_TOTAL = 256`，超限确定性返回 HTTP 429 `SCHEDULE_TENANT_LIMIT_EXCEEDED` / `SCHEDULE_CAPACITY_EXCEEDED`）；<br>3) 本文顶部明确声明单实例内存范围（多实例持久化留 Phase 3） | `governance/test/dag-control-plane-phase2.test.mjs` (`F7`) |
| **F9** | P2 | `governance/src/dag-control-plane.ts:806-815, 1062-1100` | 将 `client = await deps.pool.connect()` 移入 `try` 块，并在 `finally` 仅当 `client` 已获取时调用 `client.release()`，保证连接失败同样产生恰好 1 次结构化观测与零泄漏 | `governance/test/dag-control-plane-phase2.test.mjs` (`F9`) |
| **F10** | P2 | `governance/test/dag-control-plane-phase2.test.mjs`, `governance/test/dag-control-plane-e1.test.mjs`, `node-agent/test/dag-phase2.test.mjs` | 全量补齐 5 类负向/HTTP 路由测试：<br>1) 非 admin 主体在全部 8 条 `/api/v1/dag/*` 路由上的 PDP PERMIT / DENY；<br>2) `fleet-v1` `POST /api/v1/task-runs` `__dagPlan` 注入负向测试；<br>3) HTTP `/schedules/:id/pause`、`/resume`、`/fire`（503/PERMIT/DENY/跨租户隔离）；<br>4) 跨租户 vs 平台管理员全局 Kill-Switch 隔离；<br>5) Flags OFF 零 scheduler timer 与零 kill-switch poller 启动断言 | 见 §5 全部单测与 E1 矩阵（100% PASS） |

---

## 3. Owner item 289 OD-01..OD-08 与 4 条核心治理红线核验表

### 3.1 OD-01 ~ OD-08 核验

| 编号 | 裁决要求 | Phase 2 落点与状态 |
|---|---|---|
| **OD-01 = A** | 冻结 `task_spec` + 可信 digest 校验；严禁 `task.input.__dagPlan` 注入 | 控制面 `governance/src/dag-control-plane.ts`（`trigger` + `registerSchedule`）、`governance/src/fleet-v1.ts:933-942`（`DAG_CONTROL_PLANE_ENABLED=true` 时 `POST /api/v1/task-runs` 双端拦截）与节点侧 `node-agent/dag-router.mjs` 双端 fail-closed（`DAG_INPUT_DAGPLAN_FORBIDDEN` + 审计）；仅放行 `ASSEMBLED` + `frozen_task_spec_verified=true` + 可信信封 |
| **OD-02 = A** | 纯只读锁死（5 只读工具），无条件拒绝写工具 | 控制面 `validateFrozenDagSpecForControlPlane()`（`dag-control-plane.ts:356`）与节点侧 `dag-schema.mjs` / `dag-router.mjs` / `dag-runner.mjs` 四层无条件拒绝写工具与触发器工具 |
| **OD-03 = A** | 不修改 `NODE_CAPABILITIES` | `node-agent/node-agent.mjs` 保持 `['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']` 逐字不变（`CM-01` 锁定） |
| **OD-04 = B** | 控制面触发与定时编排不绕过 Session + Lease 治理链 | `POST /api/v1/dag/triggers` 与 `createDagControlScheduler` 强制要求并事务校验 `leaseId` + `marketSessionId`（同租户、`ACTIVE`、未过期、会话未终止）并原子写入 `task_run_lease_binding`；完整按需自动签发 11 步 Ready Session+Lease 编排留待试点阶段按需接线（已实测绑定与拒绝路径） |
| **OD-05 = B** | 保持 3 类确定性节点（0 DSH / 0 LLM Token） | 仅允许 `MCP_TOOL_CALL` / `BUILTIN_TRANSFORM` / `CONDITION_BRANCH`；控制面与节点均拒绝 `RUNTIME_RESOLVE` |
| **OD-06 = A** | 尽量 0 DB Migration | **0 新增 SQL 迁移文件**；全部复用既有 PG 表 + 进程内有界调度与只读可观测索引 |
| **OD-07 = C→A→B** | 高频短平快确定性只读任务 | E0/E1/Phase 2 测试覆盖场景 C（单步查库存）、场景 A（并行 ERP+QMS+合并）、场景 B（条件分支）与控制面手动/定时触发 |
| **OD-08** | 保守上限 + 共享 `ExecutionPool <= 16` + 加权内存 | 新增 `node-agent/dag-execution-pool.mjs`（硬上限 `16`、**统一默认 `8`**、支持 `clamp` 与 `fail_closed` 严格校验、DSH 300MB / DAG 32MB 共享槽位、`POOL_EXHAUSTED`、五路径 `finally` 100% 释放零泄漏），并与 `node-agent/node-agent.mjs:2637` (`resolveNodeExecutionPoolMaxSlots`) 及控制面 `resolveControlPlanePoolMaxSlots`（默认 `8`、硬上限 `<= 16` + `SLOT_OCCUPYING_STATUSES` 检查）100% 对齐 |

### 3.2 4 条核心治理红线核验

| 红线 | 核验机制 | 状态 |
|---|---|---|
| **红线 1：绝不绕过资产冻结（frozen `task_spec` + digest）** | `requireAssembledTaskDefinitionForTaskRun` + `projectFrozenTaskSpecForTaskRun`（Obs 3 不泄跨租户 ID）+ `validateFrozenDagSpecForControlPlane` + 节点 `verifyTrustedFrozenEnvelope` + Obs 2 无条件 fail-closed | PASS（E0 + 治理单测 + 真实 PG E1） |
| **红线 2：绝不绕过身份/PDP-PEP 与租户隔离** | 8 条控制面 `/api/v1/dag/*` 路由全部登记 `ROUTE_SECURITY`（复用已注册 canonical Action `run.task.create` / `run.task.read` / `run.task.control` / `run.evidence.read`），全量加 `DAG_CONTROL_PLANE_ENABLED` 503 Flag Gate，执行 `authorizeRouteOrDeny` + 逐租户 B PDP `evaluateDecision`（F6）+ 全局 Kill-Switch 平台管理员独占（L0-1）+ 节点每步实时 `/gateway/mcp/check` 与 ERP/QMS MCP 门 | PASS（治理单测 + `buildGovernanceApp` 装配门禁 + 真实 PG E1） |
| **红线 3：绝不绕过 Lease 租约与 Grant 撤权** | 控制面触发事务内实时回读权威 Grant（`assertAssignmentGrantAuthoritativeForTask`，失效即拒并置 Assignment DRAINING）+ 校验 `market_lease`（`ACTIVE` & 未过期 & 同租户 & 同会话）+ 写 `task_run_lease_binding`；执行期遵守 SP1/Lease/Generation 正交门禁 | PASS（治理单测 + 真实 PG E1） |
| **红线 4：严禁 `__dagPlan` 注入与明文凭证入库/日志** | 双端拦截 `input.__dagPlan`（`DAG_INPUT_DAGPLAN_FORBIDDEN` + 单次 `authz_log` 审计）；`tool-events.mjs` 与 `flt-tool-events.ts` (`sanitizeDagToolEventObservability`) 强制纯哈希 WAL 与白名单可观测字段，拒绝 `arguments`/`result`/`payload`/`token`/`secret` 等明文字段 | PASS（节点单测 + 治理单测 + 真实 PG E1） |

---

## 4. Phase 2 新增能力、开关配置与回滚手册

### 4.1 新增/变更模块清单

| 文件 | 变更类型 | 职责 |
|---|---|---|
| `node-agent/dag-execution-pool.mjs` | 新增 | 共享 `ExecutionPool`（`MAX_SLOTS <= 16`、默认 `8`、`clamp`/`fail_closed`、`POOL_EXHAUSTED`、可选有界队列、`finally` 100% 释放、指标快照） |
| `node-agent/dag-router.mjs` | 修改 | Obs 1（`evaluateDagKillSwitch` `statSync` fail-closed + `resolveDagKillSwitchPollMs` `[100, 5000]` + 告警与审计）、Obs 2（Flag ON + unverified/null/missing 无条件 fail-closed）、Obs 3（不信未验签信封 `taskDefinitionId`）与路由决策统一可观测字段 |
| `node-agent/dag-runner.mjs` | 修改 | Obs 1 入口/每层/每步安全点即时 fail-closed 检查（抛错即阻断）；`dagSummary.observability` 标准化字段输出与 `recordDirectToolEvent` 透传 |
| `node-agent/tool-events.mjs` | 修改 | `recordDirectToolEvent` 支持标准化白名单 `observability` 字段（仍强校验 `sha256:`、拒明文字段；既有 `capture()` 零变更） |
| `node-agent/node-agent.mjs` | 修改 | `dagKillSwitch` 有界轮询 + `emitNodeKillSwitchAudit`（F5）+ `startDagKillSwitchLoopIfEnabled`（Flags OFF 零定时器，F10）+ dispatch 入口即时检查；`createTaskScheduler` 与 `resolveNodeExecutionPoolMaxSlots` 默认 `8` / 硬上限 `16`（F3/OD-08） |
| `node-agent/dag-schema.mjs` | 修改 | 增补 `DAG_POOL_EXHAUSTED` 错误码 |
| `node-agent/config.env.example` | 修改 | 增补默认关闭的 `DAG_RUNNER_KILL_SWITCH_POLL_MS`、`DAG_EXECUTION_POOL_MAX_SLOTS`（默认 `8`）、`DAG_EXECUTION_POOL_STRICT` 注释 |
| `governance/src/task-definition.ts` | 修改 | Obs 3：unverified / 租户不匹配时收敛 `task_definition_id: null` 与 `frozen_task_spec_envelope.taskDefinitionId: null` |
| `governance/src/fleet-v1.ts` | 修改 | Obs 3 防御收口；`GET /api/v1/task-runs` 附带只读 `dag_trigger_meta`；`DAG_CONTROL_PLANE_ENABLED=true` 时 `POST /api/v1/task-runs` 双端拒绝 `input.__dagPlan` |
| `governance/src/flt-tool-events.ts` | 修改 | 新增 `sanitizeDagToolEventObservability()`，校验并裁剪上报的 DAG 结构化可观测字段（拒明文/密钥）；保持 `DAG_DETERMINISTIC` 抑制 `syncToolStateForTaskRun` 不变 |
| `governance/src/dag-control-plane.ts` | 新增 | 控制面手动触发（`POST /api/v1/dag/triggers`，含 L0-2 单次记录、F7 并发同 key 去重锁、F9 `pool.connect()` 观测）、确定性定时调度器（`createDagControlScheduler` + `/api/v1/dag/schedules*` + F7 租户/总容量上限）、租户级/全局级分权 Kill-Switch（`POST /api/v1/dag/kill-switch` + F5 结构化 `onAudit` + 文件哨兵 fail-closed）、逐租户 PDP 过滤只读可观测快照（`GET /api/v1/dag/observability`，L0-1 503 Flag Gate + F6） |
| `governance/src/route-security.ts` | 修改 | 在 `family: 'run'` 登记 8 条 `/api/v1/dag/*` 路由安全元数据与 3 个资源解析器（复用已注册 canonical Action，零修改 `action-registry.data.ts`） |
| `governance/src/index.ts` | 修改 | `buildGovernanceApp` 挂载 `registerDagControlPlaneRoutes(app, pool)`（含 `onClose` 自动 `scheduler.dispose()`） |
| `governance/test/dag-control-plane-e1.test.mjs` | 新增 | F4 真实 `embedded-postgres` 18.4（v0..v82 全迁移）Phase 2 SQL 端到端集成测试（3 个完整场景） |

### 4.2 全部开关默认值与安全回滚

| 环境变量 / 控制面开关 | 默认值 | 说明与回滚方式 |
|---|---|---|
| `DAG_RUNNER_ENABLED` | **`false`** | 节点 DAG 执行主开关；OFF 时零 Kill-Switch 后台轮询定时器，100% 走既有 DSH 链 |
| `DAG_RUNNER_KILL_SWITCH_FILE` | `./artifacts/dag-runner.kill` | 节点独立运行时紧急止血哨兵文件（无需重启；FS 异常确定性 fail-closed + 结构化审计） |
| `DAG_RUNNER_KILL_SWITCH_POLL_MS` | `1000` | 节点哨兵轮询周期（强制收敛于 `100..5000ms`；dispatch/step 入口同时即时校验） |
| `DAG_EXECUTION_POOL_MAX_SLOTS` | **`8`** | 共享 `ExecutionPool` 上限，硬上限 `<= 16`（节点与控制面统一默认 `8`） |
| `DAG_EXECUTION_POOL_STRICT` | `false` | `true` 时超 `16` 直接 fail-closed 抛错；`false` 时告警并截断至 `16` |
| `DAG_CONTROL_PLANE_ENABLED` | **`false`** | 控制面全部 8 条 `/api/v1/dag/*` 路由主开关；OFF 时全部 8 条路由（含 `kill-switch` 与 `observability`）均返回 `503 DAG_CONTROL_PLANE_DISABLED` |
| `DAG_SCHEDULER_ENABLED` | **`false`** | 确定性定时调度开关；OFF 时禁止注册/触发定时器，零后台定时器 |
| `DAG_CONTROL_PLANE_KILL_SWITCH` / `DAG_CONTROL_PLANE_KILL_SWITCH_FILE` | **`false` / 空** | 控制面运维级环境变量/文件哨兵 Kill-Switch（FS 异常确定性 fail-closed + `emitKillSwitchAudit`）；HTTP `POST /api/v1/dag/kill-switch` 支持普通租户操作本租户（`scope='tenant'`）与平台管理员操作全局（`scope='global'`） |

**零损回滚步骤**：
1. 应急止血（免重启）：租户运维可调用 `POST /api/v1/dag/kill-switch`（`{ "scope": "tenant", "tenantId": "...", "action": "engage" }`）仅止血本租户；平台管理员可调用 `{ "scope": "global", "action": "engage" }` 暂停全部调度并阻断全部新触发；节点侧创建 `DAG_RUNNER_KILL_SWITCH_FILE` 立即中止在途 DAG；
2. 开关回退：将 `DAG_CONTROL_PLANE_ENABLED=false`、`DAG_SCHEDULER_ENABLED=false`、`DAG_RUNNER_ENABLED=false`；
3. 代码回退：Phase 2 **0 DB Migration**，`git revert` 无损回滚至 Phase 1 或关闭前基线。

---

## 5. 本地离线验证矩阵（供 `独立QA总审` 独立复核重跑）

### 5.1 精确命令与实测结果

| # | 验证项 | 精确复跑命令 | 本地离线实测结果 |
|---|---|---|---|
| 1 | `governance` TypeScript 编译与构建 | `npm run build --prefix governance` | **PASS**（exit 0，0 TS error） |
| 2 | `governance` PR-A Phase 2 + Obs 3 + 路由安全/受众/S3 单测（5 文件） | `Push-Location governance; node --import tsx --test test/dag-frozen-task-spec-projection.test.mjs test/dag-control-plane-phase2.test.mjs test/route-security-registry.test.mjs test/g1b-endpoint-audience-registry.test.mjs test/s3-data-permission.test.mjs; Pop-Location` | **PASS**（**44/44 pass**, 0 fail, 0 skip；含 `release-signing.test.mjs` 共 6 文件 **50/50 pass**） |
| 3 | `governance` PR-A 真实 `embedded-postgres` E1 集成测试（Phase 1 + Phase 2 SQL，2 文件） | `Push-Location governance; node --import tsx --test --test-concurrency=1 test/dag-runner-e1.test.mjs test/dag-control-plane-e1.test.mjs; Pop-Location` | **PASS**（**8/8 pass**, 0 fail, 0 skip；PostgreSQL 18.4 全迁移 v0..v82：`dag-runner-e1.test.mjs` 5/5 + `dag-control-plane-e1.test.mjs` 3/3） |
| 4 | `node-agent` PR-A 全部新旧单测 + `tool-events`（5 文件） | `node --test node-agent/test/dag-schema.test.mjs node-agent/test/dag-router.test.mjs node-agent/test/dag-runner.test.mjs node-agent/test/dag-phase2.test.mjs node-agent/test/tool-events.test.mjs` | **PASS**（**53/53 pass**, 0 fail, 0 skip） |
| 5 | `node-agent` 全套离线单测（50 文件，不含需本机真实 DSH 的 `erp-mcp.e2e.test.mjs`） | `$files = Get-ChildItem -Path node-agent/test -Filter *.test.mjs \| Where-Object { $_.Name -ne 'erp-mcp.e2e.test.mjs' } \| ForEach-Object { $_.FullName }; node --test $files` | **PASS**（**394 total: 393 pass, 0 fail, 1 skipped**；跳过项为 `erp-mcp-task-context.test.mjs:484` 真实 DSH opt-in 用例） |
| 6 | `node-agent` 全目录单测（含 `erp-mcp.e2e.test.mjs` 实测披露） | `npm test --prefix node-agent` | **本机 Windows 诚实披露**：397 total — 393 pass, 1 skipped（`erp-mcp-task-context.test.mjs:484`）, **3 fail**（仅 `erp-mcp.e2e.test.mjs` 3 个既有真实 DSH CLI 用例；原因：本开发机 `Program Files\DeepSeek Harness` 自动检测到本机已装桌面版 DSH 触发运行并报 `sdk-preset/bound` 环境不兼容，非 PR-A 改动引起；在无头 Linux CI 无 DSH CLI 时该 3 项 + 上述 1 项 = **4 skipped, 0 fail**，详见 Obs 4 与 CI `regression` 运行日志） |
| 7 | `deploy` 节点包构建与脚本单测（2 文件） | `node --test deploy/test/node-pkg-builder.test.mjs deploy/test/node-scripts.test.mjs` | **PASS**（**12/12 pass**, 0 fail, 0 skip；Linux 冻结 zip 重建由 GitHub Actions `node-pkg-lf-refreeze` 覆盖） |
| 8 | LF / UTF-8 BOM / 敏感词 / Diff 范围自检 | PowerShell 逐文件扫描 `git status` 全部新增与修改文件 + `git diff --check` | **PASS**（全部修改/新增文件 `CR=false` 纯 LF、`BOM=false` 无 BOM、`git diff --check` 无输出、零密钥命中、0 DB Migration、0 lockfile 漂移） |

### 5.2 诚实披露 `NOT RUN` 清单

- **生产环境 / 宿主机部署与真机运行（`10.0.6.185`、`10.0.3.82`、`node.win.1`）**：`NOT RUN`（本任务 100% 纯离线开发，严禁触碰生产与宿主机）；
- **真实外部 Oracle ERP / MySQL QMS / 真实商用 LLM**：`NOT RUN`（E0/E1 均使用仓内离线 mock ERP/QMS adapter，DAG Runner 为 0 DSH / 0 LLM Token）；
- **完整全量 `npm test`（含 Chrome 浏览器 `test:ui` 与全量 100+ 历史 PG 用例）及 Linux 冻结包重建（`node-pkg-lf-refreeze`）**：由 PR #206 的 GitHub Actions CI（`regression` / `governance-node24` / `node-pkg-lf-refreeze`）完整执行覆盖；
- **真实 DSH 0.2.2-rc.1 桌面端 e2e 4 用例（`erp-mcp.e2e.test.mjs` x3 + `erp-mcp-task-context.test.mjs:484` x1）**：在无头 CI 中按设计 `SKIP`（Obs 4 已明确标注）。
