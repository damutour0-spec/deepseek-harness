# PR-A Phase 2 — DAG Runner 控制面触发/定时调度/共享 ExecutionPool/结构化可观测、PR #200 5 项观察、PR #206 L0 返工与 O1–O6 收口闭环

> **状态与边界声明（MANDATORY）**
> - **Owner 书面启动授权**：2026-12-30 23:21 CST（承接 Owner item 289 OD-01..OD-08、Phase 1 PR #200 `e6bfc1ff` 及 Owner item 292 `e4700` 锁定 5 项 QA 观察）
> - **独立 QA L0 返工承接**：`AC-PR206-PRA-PHASE2-DAG-RUNNER-REVIEW-FAIL-L0-REWORK-20261231-b4e2751d`（PR #206 全量闭环 `L0-1`、`L0-2`、`F3`、`F4`、`F5`、`F6`、`F7`、`F9`、`F10`）
> - **独立 QA 非阻断观察收口承接**：`AC-PR206-PRA-PHASE2-DAG-RUNNER-REVIEW-PASS-WITH-OBSERVATIONS-20261231-50b23200`（本收口小 PR 分支 `fix/pr-a-phase2-qa-obs-o1-o6`，逐项闭环 `O1–O6`）
> - **Git 基线**：`origin/feat/eaagp001-ontology-skill` @ `9612dec37de5c5f77e598af7da846404f7e551a5`（已合入 PR #206 / #208 / #209）
> - **部署与启用状态**：**纯离线开发与测试 / Phase 3 保持挂起 / 未部署 / 未建 tag / 所有新增 Feature Flag 默认 `OFF`**
> - **DB Migration 数量**：**0**（严格沿用 OD-06 零迁移路线，全部复用既有表与进程内有界调度/只读状态）
> - **单实例有界状态声明（F7 / O6）**：Phase 2 控制面内存定时调度表（`createDagControlScheduler`：每租户上限 `64`、实例总量上限 `256`，且按 `(tenantId, scheduleId)` 租户命名空间隔离）、触发幂等去重缓存/并发锁（`inFlightIdempotency` + `idempotencyCache` 上限 `2000`）、租户级 Kill-Switch latch 集合（`DAG_KILL_SWITCH_MAX_LATCHED_TENANTS = 1024`，超限 fail-closed `429`）与租户级可观测计数/事件表（`DAG_OBSERVABILITY_MAX_TENANTS = 1024`，超限按 LRU 驱逐最旧租户计数，绝不影响已 latch 状态与实时安全判定）均属于**单进程/单治理实例内存范围（single-instance process-scoped）**，不跨多副本共享或重启持久化；多实例持久化存储明确留待 Phase 3。
> - **隔离边界**：未触碰 `10.0.6.185`、`10.0.3.82`、`node.win.1`、任何生产宿主机、`Caddyfile`、Docker 部署或旧目录；不声称 M4 PASS、生产准入或真实商用 LLM 验收。

---

## 1. PR #200 5 项锁定 QA 观察闭环映射表（Owner item 292 `e4700`）

| 观察项 | 根因 / 观察内容 | Phase 2 修改文件与精确行号 | 行为变更 | 对应单测与重跑命令 |
|---|---|---|---|---|
| **Obs 1** | Kill-Switch 文件哨兵原使用 `existsSync` + `catch { return false }`（FS 异常 fail-open），且仅依赖 `POLL_MS`（5s）取消轮询，缺乏入口即时检查与有界轮询上限 | `node-agent/dag-router.mjs:45-315`, `node-agent/dag-runner.mjs:460-493, 625-657`, `node-agent/node-agent.mjs:149-299, 2076-2090, 2208-2215, 2362-2438`, `governance/src/dag-control-plane.ts:203-588, 1973-2018` | 改用 `statSync`：`ENOENT` 判为 `INACTIVE`，其余任意 FS 异常（`EACCES`/`EIO`/`EPERM`/异常等）**确定性 fail-closed**（`FS_ERROR_FAIL_CLOSED` → `DAG_KILL_SWITCH_ACTIVE`）并通过结构化 `onAudit` 发出告警与审计事件（含后台轮询与 O4 状态跃迁去重/冷却窗口限频）；收敛 `DAG_RUNNER_KILL_SWITCH_POLL_MS`（默认 1000ms，硬边界 `[100ms, 5000ms]`）；在 dispatch 入口、`executeDagTask` 入口、每层/每步安全点与控制面触发入口即时检查 | `node-agent/test/dag-router.test.mjs` (`PR #200 Obs 1`), `node-agent/test/dag-phase2.test.mjs` (`Obs 1` / `F5 & F10` / `O4 (F5)`), `governance/test/dag-control-plane-phase2.test.mjs` (`Phase 2 Obs 1` / `F5` / `O4 (F5)`) |
| **Obs 2** | Flag ON 且 `frozen_task_spec_verified=false` 时原逻辑仅在 `allowlisted === true` 分支拦截，未命中 allowlist 时存在落入 `DSH_REASONING` 的边缘路径 | `node-agent/dag-router.mjs:673-715` | `DAG_RUNNER_ENABLED=ON` 下，只要 `frozen_task_spec_verified === false` / `null` 或 `frozen_task_spec_envelope.verified === false`（及声明 DAG 但缺失 verified 标记），**无论是否命中 allowlist** 一律无条件返回 `REJECTED`（`ROUTE_FROZEN_SPEC_UNVERIFIED` / `DAG_SNAPSHOT_TAMPERED`）并触发结构化审计，绝不回退 `DSH_REASONING`；Flag OFF 保持 100% 兼容 | `node-agent/test/dag-router.test.mjs` (`PR #200 Obs 2`：覆盖 allowlist 命中、空/不匹配 allowlist、null 标记、缺失标记、Flag OFF 兼容) |
| **Obs 3** | `projectFrozenTaskSpecForTaskRun()` 在 unverified 或跨租户（`TASK_DEFINITION_TENANT_MISMATCH`）路径仍回传 `tdRow.task_definition_id` | `governance/src/task-definition.ts:570-595`, `governance/src/fleet-v1.ts:1202-1210`, `node-agent/dag-router.mjs:551-565` | `unverified()` 固定收敛 `task_definition_id: null` 与 `frozen_task_spec_envelope.taskDefinitionId: null`，不读取 `tdRow` 任何字段、不投递 `task_spec`；`GET /api/v1/task-runs` 与 `dag-router.mjs` 双端兜底不透出未验签 `task_definition_id` | `governance/test/dag-frozen-task-spec-projection.test.mjs` (`OD-01 A / P1-4 / PR #200 Obs 3`), `governance/test/dag-runner-e1.test.mjs` (`E1 P0-1 / P1-3 / P1-4`) |
| **Obs 4** | `node-agent` 单测存在 4 个 skipped 用例，需诚实查明位置与跳过前置条件并在代码与文档中清晰标注 | `node-agent/test/erp-mcp.e2e.test.mjs:11-13, 54, 163, 249, 297`, `node-agent/test/erp-mcp-task-context.test.mjs:184-189, 484` | 完整定位 4 个用例并清晰标注 `SKIP(real-DSH prerequisite)` 原因与前置条件（不篡改既有跳过判定逻辑）：<br>1) `erp-mcp.e2e.test.mjs:163` (`task-75：真实 DSH 会话看到 5 个 ERP 工具并调用 erp.query_work_order`)<br>2) `erp-mcp.e2e.test.mjs:249` (`task-75：MCP 端点不可达时 DSH 会话仍然启动（fail-open）`)<br>3) `erp-mcp.e2e.test.mjs:297` (`task-78：PEP 把逻辑 toolAllow 映射为 DSH 公共名并收窄 MCP 可见性`) — 以上 3 项前置条件：无头 CI / 离线环境未安装本地 DSH CLI (`DSH_CLI`)<br>4) `erp-mcp-task-context.test.mjs:484` (`W4B-F7 真实 DSH 路径：任务级 patch 注入...`) — 前置条件：需显式 `W4B_F7_REAL_DSH_E2E=1` 且本地具备兼容 0.2.2-rc.1 `DSH_CLI` | 详见本文 §5 本地与 CI 验证矩阵 |
| **Obs 5** | 留存清晰验证矩阵供 `独立QA总审` 复核重跑 | `docs/ops/pr-a-dag-runner-phase2.md`（本文档） | 提供 5 项观察映射、PR #206 L0 返工 9 项与 O1–O6 收口 6 项闭环表、OD-01..OD-08 与 4 条治理红线逐条核验表、Phase 2 控制面/定时/Pool/可观测/回滚手册、精确本地离线 + 真实 embedded-PG E1 验证命令与 `NOT RUN` 清单 | 本文档可直接按 §5 命令独立复跑 |

---

## 2. PR #206 独立 QA L0 返工项闭环映射表（`AC-PR206-...-b4e2751d`）

| 返工项 | 严重级 | 修改文件与精确行号 | 闭环实现摘要 | 对应测试与断言 |
|---|---|---|---|---|
| **L0-1 (F1/F8)** | L0 阻断 | `governance/src/dag-control-plane.ts:287-588, 1710-1732, 2050-2422`, `governance/src/route-security.ts:658-690` | 1) 鉴权与 Flag Gate 顺序严格分层（O1 明确口径）：未认证调用者返回 **HTTP 401**；未授权 / PDP `DENY` 调用者以及非平台管理员请求 `scope='global'` kill-switch 在 Flag Gate 之前 fail-closed 返回 **HTTP 403**（零 latch）；全部**已授权调用者（authorized callers）**在 `DAG_CONTROL_PLANE_ENABLED=OFF` 时对全部 8 条 `/api/v1/dag/*` 路由（含 `POST /kill-switch` L2249/L2304、`GET /observability` L2357、`GET /schedules` L2092、`POST /schedules` L2116、`pause`/`resume`/`fire` L2166/L2188/L2210、`POST /triggers` L2062）统一 fail-closed 返回 **HTTP 503 `DAG_CONTROL_PLANE_DISABLED`**；<br>2) Kill-Switch 严格拆分为**租户级**（默认 `scope='tenant'`：`engageTenant`/`disengageTenant` + `pauseForTenant`，仅暂停/阻断/计数本租户，租户 B 零影响）与**全局级**（`scope='global'`：`engageGlobal`/`disengageGlobal` + `pauseAll`，严格限定 `PLATFORM_ADMIN_ROLES`，非平台管理员返回 **HTTP 403**）；文件哨兵与环境变量保持运维全局 fail-closed 语义 | `governance/test/dag-control-plane-phase2.test.mjs` (`L0-1`, `F6 & F10`), `governance/test/dag-control-plane-e1.test.mjs` (Test 1 全 8 路由 & Test 3) |
| **L0-2 (F2)** | L0 阻断 | `governance/src/dag-control-plane.ts:960-1002, 1324-1358` | `recordRejected` 抛出的错误强制打标 `_dagObserved = true`，`catch` 仅对 `!err._dagObserved` 的外部/未捕获异常补记 1 次并打标，彻底消除 `try` 内所有拒绝路径（含 `ASSIGNMENT_NOT_FOUND`、grant/release/spec/lease 校验等）双重记录 | `governance/test/dag-control-plane-phase2.test.mjs` (`L0-2`：断言 `events===1`, `triggers_total===1`, `triggers_rejected===1`, `authz_log INSERT===1`), `governance/test/dag-control-plane-e1.test.mjs` (Test 2 & Test 4) |
| **F3** | P1 | `node-agent/node-agent.mjs:2692-2716`, `node-agent/dag-execution-pool.mjs:12-13, 41-86`, `governance/src/dag-control-plane.ts:143-173`, `node-agent/config.env.example:61-78` | 统一未设 `DAG_EXECUTION_POOL_MAX_SLOTS` 且未设旧版 `MAX_CONCURRENT_TASKS` 时的有效默认值为 **`8`**（硬上限 `<= 16`，超 `16` 按配置 clamp 或 strict fail-closed）；O3 已明确完整优先级表与 legacy `MAX_CONCURRENT_TASKS=16` 回退口径 | `node-agent/test/dag-phase2.test.mjs` (`Phase 2 ExecutionPool` 含 F3 & O3 完整优先级断言) |
| **F4** | P1 | `governance/test/dag-control-plane-e1.test.mjs`, `docs/ops/pr-a-dag-runner-phase2.md` | 真实 `embedded-postgres` 18.4（全迁移 v0..v82）E1 集成测试，实测 Phase 2 全部 8 条路由 Flags OFF 503（O5）、`POST /api/v1/dag/triggers` + 单次 `authz_log` INSERT、`fleet-v1` `__dagPlan` 拦截、scheduler 真实 PG fire/幂等去重、`GET /api/v1/dag/observability` 真实 PG SQL 聚合与租户隔离、`POST /api/v1/dag/kill-switch` 503/403/租户与全局隔离、以及真实 PG 过期 Lease 与撤权 Grant 负向测试（O5）；本文全部行号与测试数量零漂移 | `governance/test/dag-control-plane-e1.test.mjs`（4/4 PASS）+ `governance/test/dag-runner-e1.test.mjs`（5/5 PASS） |
| **F5** | P1 | `node-agent/dag-router.mjs:74-305`, `node-agent/node-agent.mjs:149-299, 2088, 2210`, `governance/src/dag-control-plane.ts:203-588, 1973-2018` | `node-agent` 后台 `dagKillSwitch.startPolling`（经 `startDagKillSwitchLoopIfEnabled`）接入 `emitNodeKillSwitchAudit`，`governance` 默认 `killSwitch` 接入 `emitKillSwitchAudit`（同步写 `observability` 事件与 `authz_log`），FS 非 `ENOENT` 错误稳定产出结构化审计与 `FS_ERROR_FAIL_CLOSED`，并由 O4 补齐状态跃迁去重与冷却窗口限频 | `node-agent/test/dag-phase2.test.mjs` (`F5 & F10`, `O4 (F5)`), `governance/test/dag-control-plane-phase2.test.mjs` (`F5`, `O4 (F5)`) |
| **F6** | P1 | `governance/src/dag-control-plane.ts:1875-1961, 2087-2101, 2352-2420` | 新增 `resolveAuthorizedDagTenants()`，对调用者候选租户**逐租户调用 B PDP `evaluateDecision`**，`GET /api/v1/dag/schedules` 与 `GET /api/v1/dag/observability` 仅聚合/返回 PDP `PERMIT` 的租户数据（指定租户 DENY 或全部租户 DENY 一律返回 **HTTP 403**） | `governance/test/dag-control-plane-phase2.test.mjs` (`F6`), `governance/test/dag-control-plane-e1.test.mjs` (Test 3) |
| **F7** | P2 | `governance/src/dag-control-plane.ts:63-64, 925, 1062-1065, 1365-1373, 1438-1439, 1517-1538`, `docs/ops/pr-a-dag-runner-phase2.md` | 1) 增加 `inFlightIdempotency` 并发同 key 去重锁，消除并发竞态双发；<br>2) 内存调度表增加硬上限（`DAG_SCHEDULES_MAX_PER_TENANT = 64`、`DAG_SCHEDULES_MAX_TOTAL = 256`，超限确定性返回 HTTP 429 `SCHEDULE_TENANT_LIMIT_EXCEEDED` / `SCHEDULE_CAPACITY_EXCEEDED`，检查位于 `dag-control-plane.ts:1517-1538`）；<br>3) 本文顶部明确声明单实例内存范围（多实例持久化留 Phase 3） | `governance/test/dag-control-plane-phase2.test.mjs` (`F7`) |
| **F9** | P2 | `governance/src/dag-control-plane.ts:1072-1083, 1324-1358` | 将 `client = await deps.pool.connect()` 移入 `try` 块，并在 `finally` 仅当 `client` 已获取时调用 `client.release()`，保证连接失败同样产生恰好 1 次结构化观测与零泄漏 | `governance/test/dag-control-plane-phase2.test.mjs` (`F9`) |
| **F10** | P2 | `governance/test/dag-control-plane-phase2.test.mjs`, `governance/test/dag-control-plane-e1.test.mjs`, `node-agent/test/dag-phase2.test.mjs` | 全量补齐 5 类负向/HTTP 路由测试：<br>1) 非 admin 主体在全部 8 条 `/api/v1/dag/*` 路由上的 PDP PERMIT / DENY；<br>2) `fleet-v1` `POST /api/v1/task-runs` `__dagPlan` 注入负向测试；<br>3) HTTP `/schedules/:id/pause`、`/resume`、`/fire`（503/PERMIT/DENY/跨租户隔离）；<br>4) 跨租户 vs 平台管理员全局 Kill-Switch 隔离；<br>5) Flags OFF 零 scheduler timer 与零 kill-switch poller 启动断言 | 见 §5 全部单测与 E1 矩阵（100% PASS） |

---

## 2.1 PR #206 独立 QA 非阻断观察 O1–O6 收口闭环映射表（`AC-PR206-...-50b23200`）

| 观察项 | QA 观察摘要 | 收口修改文件与精确行号 | 闭环实现摘要 | 对应测试与断言 |
|---|---|---|---|---|
| **O1** | Flags OFF 503 Gate 位于认证与 PDP 之后，非平台管理员请求 global kill-switch 在 Flag Gate 前返回 403（零 latch），文档“全部 8 路由返回 503”需限定为已授权调用者 | `docs/ops/pr-a-dag-runner-phase2.md` (§2 L0-1, §2.1 O1, §3.2 红线 2, §4.2), `governance/src/dag-control-plane.ts:7` | 全部章节明确写清顺序与状态码：未认证 → `401`；未授权 / PDP DENY 及非平台管理员 global kill-switch → Flag Gate 前 `403`（零 latch）；全部**已授权调用者（authorized callers）**在 Flags OFF 时 8/8 路由统一返回 `503 DAG_CONTROL_PLANE_DISABLED` | `governance/test/dag-control-plane-phase2.test.mjs` (`L0-1`, `F6 & F10`), `governance/test/dag-control-plane-e1.test.mjs` (Test 1 & Test 3) |
| **O2** | F7 行号漂移；文档 rollback 示例把 `tenantId` 放在 body，实际代码读取 `singleTenant(req, req.query?.tenantId)` 并忽略 `body.tenantId` | `docs/ops/pr-a-dag-runner-phase2.md` (§1, §2, §2.1, §3, §4.2, §5) | §4.2 租户级回滚示例修正为 `POST /api/v1/dag/kill-switch?tenantId=<tenant>`，显式说明 `body.tenantId` 不参与租户解析（多租户调用者缺 query `tenantId` 返回 `400 TENANT_SELECTION_REQUIRED`）；全文逐处核对并刷新所有行号范围与测试计数至零漂移 | 本文档行号经自动化脚本逐条核验 |
| **O3** | `resolveExecutionPoolMaxSlotsFromEnv` 回退 `MAX_CONCURRENT_TASKS`，`config.env.example` 保留 `MAX_CONCURRENT_TASKS=16`，易误解旧 env 下“默认 8” | `node-agent/config.env.example:61-78`, `node-agent/test/dag-phase2.test.mjs:102-116`, `docs/ops/pr-a-dag-runner-phase2.md` (§4.2.1 优先级表) | 统一并显式写清优先级（`DAG_EXECUTION_POOL_MAX_SLOTS` > 旧版 `MAX_CONCURRENT_TASKS` > 未配置时默认 `8`，硬上限 `<= 16`，strict 超 16 fail-closed）；提示旧节点若显式设 `MAX_CONCURRENT_TASKS=16` 且未设新变量则回退 `16`，需强制 `8` 时显式设 `DAG_EXECUTION_POOL_MAX_SLOTS=8` | `node-agent/test/dag-phase2.test.mjs` (`Phase 2 ExecutionPool` 覆盖 `{}`→8、`MAX_CONCURRENT_TASKS=16`→16、`MAX_CONCURRENT_TASKS=16 + DAG_EXECUTION_POOL_MAX_SLOTS=8`→8、`24`→clamp 16 / strict 抛错) |
| **O4** | 持久 FS 错误下 `pollCancellations` 与 dedicated poller 可能产生双审计流；多租户 GET `observability`/`schedules` 每租户各触发一次 FS 检查与审计 | `node-agent/dag-router.mjs:31, 74-305`, `node-agent/node-agent.mjs:149-299, 2362-2438`, `governance/src/dag-control-plane.ts:68, 203-588, 1973-2018, 2087-2101, 2352-2420` | 1) 双端引入「状态跃迁去重 + 冷却窗口限频」（`auditCooldownMs` 默认 `60_000`ms，支持自定义与可控时钟）：首次故障/错误码变化/恢复再故障立即发审计；持续相同故障在冷却期内抑制重复审计与报告流（`pollCancellations` 与 dedicated poller 共享同一 `dagKillSwitchAuditGate`），超冷却期发一次心跳提醒；恢复 `INACTIVE` 清空去重态并发恢复事件；**fail-closed 判定 100% 不受影响**；<br>2) 控制面新增 `killSwitch.evaluateForTenants()`，多租户 `GET /observability` 与 `GET /schedules` 每请求仅执行 **1 次**全局哨兵 `statSync` | `node-agent/test/dag-phase2.test.mjs` (`O4 (F5)`), `governance/test/dag-control-plane-phase2.test.mjs` (`O4 (F5)`) |
| **O5** | E1 Test 1 标题称全部 Phase 2 路由但仅测 4 条；`POST /schedules` 503 缺自动断言；real-PG lease-expired / grant-revoked 仅 unit-mock | `governance/test/dag-control-plane-e1.test.mjs:277-333, 597-667`, `governance/test/dag-control-plane-phase2.test.mjs:1182-1193` | 1) E1 Test 1 补全为对全部 **8/8** `/api/v1/dag/*` 路由逐一断言已授权调用者返回 `503 DAG_CONTROL_PLANE_DISABLED`；<br>2) 单元侧补齐 `POST /api/v1/dag/schedules` 及全部 8/8 路由 Flags OFF 503 断言；<br>3) E1 新增 Test 4：在真实 PG 表数据下验证过期 Lease（`409 LEASE_EXPIRED`）与撤权 Grant（`409 ASSIGNMENT_GRANT_REVOKED` + `runtime_assignments` 置 `draining`），严格断言 `authz_log` 精确 +1 且零新 `task_run` 写入 | `governance/test/dag-control-plane-e1.test.mjs` (4/4 PASS), `governance/test/dag-control-plane-phase2.test.mjs` (`F6 & F10`) |
| **O6** | 全局 `scheduleId` 唯一性存在跨租户 409 存在性预言机；`tenantLatches` Set 与 per-tenant observability Map 无租户数上限 | `governance/src/dag-control-plane.ts:66-67, 464-588, 748-878, 1457, 1511-1706, 2310-2320` | 1) 调度表键改为租户复合键 `${tenantId}\0${scheduleId}`，租户 A/B 可各自独立创建/管理同名 `scheduleId` 绝不跨租户 409，同租户重复仍 409，`pause`/`resume`/`fire`/查询严格按 `(tenantId, scheduleId)` 隔离；<br>2) `tenantLatches` 增加硬上限 `DAG_KILL_SWITCH_MAX_LATCHED_TENANTS = 1024`（超限 fail-closed `429 KILL_SWITCH_TENANT_LIMIT_EXCEEDED`）；<br>3) observability `eventsByTenant`/`metricsByTenant` 增加硬上限 `DAG_OBSERVABILITY_MAX_TENANTS = 1024`（超限按 LRU 驱逐最旧租户计数，绝不影响已 latch 状态与实时安全判定） | `governance/test/dag-control-plane-phase2.test.mjs` (`O6`) |

---

## 3. Owner item 289 OD-01..OD-08 与 4 条核心治理红线核验表

### 3.1 OD-01 ~ OD-08 核验

| 编号 | 裁决要求 | Phase 2 落点与状态 |
|---|---|---|
| **OD-01 = A** | 冻结 `task_spec` + 可信 digest 校验；严禁 `task.input.__dagPlan` 注入 | 控制面 `governance/src/dag-control-plane.ts`（`trigger` + `registerSchedule`）、`governance/src/fleet-v1.ts:933-942`（`DAG_CONTROL_PLANE_ENABLED=true` 时 `POST /api/v1/task-runs` 双端拦截）与节点侧 `node-agent/dag-router.mjs` 双端 fail-closed（`DAG_INPUT_DAGPLAN_FORBIDDEN` + 审计）；仅放行 `ASSEMBLED` + `frozen_task_spec_verified=true` + 可信信封 |
| **OD-02 = A** | 纯只读锁死（5 只读工具），无条件拒绝写工具 | 控制面 `validateFrozenDagSpecForControlPlane()`（`dag-control-plane.ts:590`）与节点侧 `dag-schema.mjs` / `dag-router.mjs` / `dag-runner.mjs` 四层无条件拒绝写工具与触发器工具 |
| **OD-03 = A** | 不修改 `NODE_CAPABILITIES` | `node-agent/node-agent.mjs` 保持 `['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']` 逐字不变（`CM-01` 锁定） |
| **OD-04 = B** | 控制面触发与定时编排不绕过 Session + Lease 治理链 | `POST /api/v1/dag/triggers` 与 `createDagControlScheduler` 强制要求并事务校验 `leaseId` + `marketSessionId`（同租户、`ACTIVE`、未过期、会话未终止）并原子写入 `task_run_lease_binding`；完整按需自动签发 11 步 Ready Session+Lease 编排留待试点阶段按需接线（已实测真实 PG 绑定与过期/撤权拒绝路径） |
| **OD-05 = B** | 保持 3 类确定性节点（0 DSH / 0 LLM Token） | 仅允许 `MCP_TOOL_CALL` / `BUILTIN_TRANSFORM` / `CONDITION_BRANCH`；控制面与节点均拒绝 `RUNTIME_RESOLVE` |
| **OD-06 = A** | 尽量 0 DB Migration | **0 新增 SQL 迁移文件**；全部复用既有 PG 表 + 进程内有界调度、有界 latch 与只读可观测索引 |
| **OD-07 = C→A→B** | 高频短平快确定性只读任务 | E0/E1/Phase 2 测试覆盖场景 C（单步查库存）、场景 A（并行 ERP+QMS+合并）、场景 B（条件分支）与控制面手动/定时触发 |
| **OD-08** | 保守上限 + 共享 `ExecutionPool <= 16` + 加权内存 | 新增 `node-agent/dag-execution-pool.mjs`（硬上限 `16`、未配新旧变量时统一默认 `8`、支持 `clamp` 与 `fail_closed` 严格校验、DSH 300MB / DAG 32MB 共享槽位、`POOL_EXHAUSTED`、五路径 `finally` 100% 释放零泄漏），并与 `node-agent/node-agent.mjs:2692` (`resolveNodeExecutionPoolMaxSlots`) 及控制面 `resolveControlPlanePoolMaxSlots`（默认 `8`、硬上限 `<= 16` + `SLOT_OCCUPYING_STATUSES` 检查）口径一致（legacy 回退见 §4.2.1） |

### 3.2 4 条核心治理红线核验

| 红线 | 核验机制 | 状态 |
|---|---|---|
| **红线 1：绝不绕过资产冻结（frozen `task_spec` + digest）** | `requireAssembledTaskDefinitionForTaskRun` + `projectFrozenTaskSpecForTaskRun`（Obs 3 不泄跨租户 ID）+ `validateFrozenDagSpecForControlPlane` + 节点 `verifyTrustedFrozenEnvelope` + Obs 2 无条件 fail-closed | PASS（E0 + 治理单测 + 真实 PG E1） |
| **红线 2：绝不绕过身份/PDP-PEP 与租户隔离** | 8 条控制面 `/api/v1/dag/*` 路由全部登记 `ROUTE_SECURITY`（复用已注册 canonical Action `run.task.create` / `run.task.read` / `run.task.control` / `run.evidence.read`），先执行认证（未认证 `401`）与 `authorizeRouteOrDeny` + 逐租户 B PDP `evaluateDecision`（F6，未授权/PDP DENY 及非平台管理员 global kill-switch 在 Flag Gate 前 fail-closed 返回 `403` 且零 latch），再经 `DAG_CONTROL_PLANE_ENABLED` Flag Gate（OFF 时对全部已授权调用者统一返回 `503 DAG_CONTROL_PLANE_DISABLED`）；调度表按 `(tenantId, scheduleId)` 命名空间隔离（O6）；节点每步实时 `/gateway/mcp/check` 与 ERP/QMS MCP 门 | PASS（治理单测 + `buildGovernanceApp` 装配门禁 + 真实 PG E1） |
| **红线 3：绝不绕过 Lease 租约与 Grant 撤权** | 控制面触发事务内实时回读权威 Grant（`assertAssignmentGrantAuthoritativeForTask`，失效即拒并置 Assignment DRAINING）+ 校验 `market_lease`（`ACTIVE` & 未过期 & 同租户 & 同会话）+ 写 `task_run_lease_binding`；执行期遵守 SP1/Lease/Generation 正交门禁 | PASS（治理单测 + 真实 PG E1 含 O5 过期 Lease 与撤权 Grant 实测） |
| **红线 4：严禁 `__dagPlan` 注入与明文凭证入库/日志** | 双端拦截 `input.__dagPlan`（`DAG_INPUT_DAGPLAN_FORBIDDEN` + 单次 `authz_log` 审计）；`tool-events.mjs` 与 `flt-tool-events.ts` (`sanitizeDagToolEventObservability`) 强制纯哈希 WAL 与白名单可观测字段，拒绝 `arguments`/`result`/`payload`/`token`/`secret` 等明文字段 | PASS（节点单测 + 治理单测 + 真实 PG E1） |

---

## 4. Phase 2 新增能力、开关配置与回滚手册

### 4.1 新增/变更模块清单

| 文件 | 变更类型 | 职责 |
|---|---|---|
| `node-agent/dag-execution-pool.mjs` | 新增 | 共享 `ExecutionPool`（`MAX_SLOTS <= 16`、默认 `8`、`clamp`/`fail_closed`、`POOL_EXHAUSTED`、可选有界队列、`finally` 100% 释放、指标快照） |
| `node-agent/dag-router.mjs` | 修改 | Obs 1 & O4（`evaluateDagKillSwitch` `statSync` fail-closed + `resolveDagKillSwitchPollMs` `[100, 5000]` + `createDagKillSwitchAuditGate` 状态跃迁去重/冷却窗口限频 + 告警与审计）、Obs 2（Flag ON + unverified/null/missing 无条件 fail-closed）、Obs 3（不信未验签信封 `taskDefinitionId`）与路由决策统一可观测字段 |
| `node-agent/dag-runner.mjs` | 修改 | Obs 1 入口/每层/每步安全点即时 fail-closed 检查（抛错即阻断）；`dagSummary.observability` 标准化字段输出与 `recordDirectToolEvent` 透传 |
| `node-agent/tool-events.mjs` | 修改 | `recordDirectToolEvent` 支持标准化白名单 `observability` 字段（仍强校验 `sha256:`、拒明文字段；既有 `capture()` 零变更） |
| `node-agent/node-agent.mjs` | 修改 | `dagKillSwitch` 有界轮询 + `emitNodeKillSwitchAudit`（F5）+ 共享 `dagKillSwitchAuditGate`（O4：`pollCancellations` 与 dedicated poller 零双审计洪峰）+ `startDagKillSwitchLoopIfEnabled`（Flags OFF 零定时器，F10）+ dispatch 入口即时检查；`createTaskScheduler` 与 `resolveNodeExecutionPoolMaxSlots`（F3/O3/OD-08） |
| `node-agent/dag-schema.mjs` | 修改 | 增补 `DAG_POOL_EXHAUSTED` 错误码 |
| `node-agent/config.env.example` | 修改 | 增补默认关闭的 `DAG_RUNNER_KILL_SWITCH_POLL_MS`、`DAG_RUNNER_KILL_SWITCH_AUDIT_COOLDOWN_MS`、`DAG_EXECUTION_POOL_MAX_SLOTS`（含 O3 优先级与 legacy `MAX_CONCURRENT_TASKS=16` 回退提示）、`DAG_EXECUTION_POOL_STRICT` 注释 |
| `governance/src/task-definition.ts` | 修改 | Obs 3：unverified / 租户不匹配时收敛 `task_definition_id: null` 与 `frozen_task_spec_envelope.taskDefinitionId: null` |
| `governance/src/fleet-v1.ts` | 修改 | Obs 3 防御收口；`GET /api/v1/task-runs` 附带只读 `dag_trigger_meta`；`DAG_CONTROL_PLANE_ENABLED=true` 时 `POST /api/v1/task-runs` 双端拒绝 `input.__dagPlan` |
| `governance/src/flt-tool-events.ts` | 修改 | 新增 `sanitizeDagToolEventObservability()`，校验并裁剪上报的 DAG 结构化可观测字段（拒明文/密钥）；保持 `DAG_DETERMINISTIC` 抑制 `syncToolStateForTaskRun` 不变 |
| `governance/src/dag-control-plane.ts` | 新增 | 控制面手动触发（`POST /api/v1/dag/triggers`，含 L0-2 单次记录、F7 并发同 key 去重锁、F9 `pool.connect()` 观测）、确定性定时调度器（`createDagControlScheduler` + `/api/v1/dag/schedules*` + F7 租户/总容量上限 + O6 按租户命名空间隔离 `scheduleId`）、租户级/全局级分权 Kill-Switch（`POST /api/v1/dag/kill-switch` + F5/O4 结构化 `onAudit` 状态跃迁去重/冷却限频 + `evaluateForTenants` 每请求单次全局哨兵检查 + O6 `tenantLatches <= 1024` 有界上限）、逐租户 PDP 过滤只读可观测快照（`GET /api/v1/dag/observability`，L0-1 503 Flag Gate + F6 + O6 `observability <= 1024` 租户 LRU 有界表） |
| `governance/src/route-security.ts` | 修改 | 在 `family: 'run'` 登记 8 条 `/api/v1/dag/*` 路由安全元数据与 3 个资源解析器（复用已注册 canonical Action，零修改 `action-registry.data.ts`） |
| `governance/src/index.ts` | 修改 | `buildGovernanceApp` 挂载 `registerDagControlPlaneRoutes(app, pool)`（含 `onClose` 自动 `scheduler.dispose()`） |
| `governance/test/dag-control-plane-e1.test.mjs` | 新增 | F4 & O5 真实 `embedded-postgres` 18.4（v0..v82 全迁移）Phase 2 SQL 端到端集成测试（4 个完整场景，含全 8 路由 Flags OFF 503 与真实 PG 过期 Lease / 撤权 Grant 负向测试） |

### 4.2 全部开关默认值、ExecutionPool 优先级与安全回滚

| 环境变量 / 控制面开关 | 默认值 | 说明与回滚方式 |
|---|---|---|
| `DAG_RUNNER_ENABLED` | **`false`** | 节点 DAG 执行主开关；OFF 时零 Kill-Switch 后台轮询定时器，100% 走既有 DSH 链 |
| `DAG_RUNNER_KILL_SWITCH_FILE` | `./artifacts/dag-runner.kill` | 节点独立运行时紧急止血哨兵文件（无需重启；FS 异常确定性 fail-closed + 状态跃迁去重/冷却限频结构化审计） |
| `DAG_RUNNER_KILL_SWITCH_POLL_MS` | `1000` | 节点哨兵轮询周期（强制收敛于 `100..5000ms`；dispatch/step 入口同时即时校验） |
| `DAG_RUNNER_KILL_SWITCH_AUDIT_COOLDOWN_MS` | `60000` | 节点持久 FS 异常/哨兵状态审计冷却窗口（毫秒；仅限频审计/报告流，绝不削弱 fail-closed） |
| `DAG_EXECUTION_POOL_MAX_SLOTS` | **`8`**（见下表） | 共享 `ExecutionPool` 最高优先级配置，硬上限 `<= 16`（完整回退优先级见 §4.2.1） |
| `DAG_EXECUTION_POOL_STRICT` | `false` | `true` 时超 `16` 直接 fail-closed 抛错；`false` 时告警并截断至 `16` |
| `DAG_CONTROL_PLANE_ENABLED` | **`false`** | 控制面全部 8 条 `/api/v1/dag/*` 路由主开关；认证与 PDP 鉴权通过后的**已授权调用者**在 OFF 时对全部 8 条路由统一返回 `503 DAG_CONTROL_PLANE_DISABLED`（未认证返回 `401`；未授权/PDP DENY 及非平台管理员请求 global kill-switch 在 Flag Gate 前 fail-closed 返回 `403` 且零 latch） |
| `DAG_SCHEDULER_ENABLED` | **`false`** | 确定性定时调度开关；OFF 时禁止注册/触发定时器，零后台定时器 |
| `DAG_CONTROL_PLANE_KILL_SWITCH` / `DAG_CONTROL_PLANE_KILL_SWITCH_FILE` | **`false` / 空** | 控制面运维级环境变量/文件哨兵 Kill-Switch（FS 异常确定性 fail-closed + `emitKillSwitchAudit` 状态跃迁去重与 60s 冷却限频）；HTTP `POST /api/v1/dag/kill-switch` 支持普通租户操作本租户（`scope='tenant'`，上限 `1024` 租户超限 `429`）与平台管理员操作全局（`scope='global'`） |

#### 4.2.1 ExecutionPool 并发槽位优先级表（O3 / F3 统一口径）

| 优先级 | 节点侧环境变量组合（`resolveNodeExecutionPoolMaxSlots`） | 有效共享池上限（`strict=false`） | `DAG_EXECUTION_POOL_STRICT=true` 且值 `> 16` | 说明 |
|---|---|---|---|---|
| **1（最高）** | 显式设置 `DAG_EXECUTION_POOL_MAX_SLOTS`（如 `8`） | 该值（`> 16` 告警并截断至 `16`） | fail-closed 抛 `POOL_CONFIG_EXCEEDS_MAX_SLOTS` | 覆盖 `MAX_CONCURRENT_TASKS`；需强制保守默认 `8` 时请显式配置 `DAG_EXECUTION_POOL_MAX_SLOTS=8` |
| **2（旧版回退）** | 未设 `DAG_EXECUTION_POOL_MAX_SLOTS`，但显式设置了 `MAX_CONCURRENT_TASKS`（如 legacy `config.env.example` 中的 `16`） | `MAX_CONCURRENT_TASKS` 值（`> 16` 截断至 `16`） | fail-closed 抛 `POOL_CONFIG_EXCEEDS_MAX_SLOTS` | 保持向后兼容：旧节点若保留 `MAX_CONCURRENT_TASKS=16` 且未设新变量，有效值为 `16`（仍在 `<= 16` 硬上限内） |
| **3（默认）** | 两者均未设置（`{}`） | **`8`** | N/A | 节点侧与控制面（`DAG_EXECUTION_POOL_MAX_SLOTS` > `TASK_RUN_MAX_CONCURRENT_PER_INSTANCE` > 默认 `8`）统一保守默认值 |

**零损回滚步骤（O2 修正 `query.tenantId` 口径）**：
1. 应急止血（免重启）：
   - 租户运维调用 `POST /api/v1/dag/kill-switch?tenantId=<tenant>`，请求体 `{ "scope": "tenant", "action": "engage" }` 仅止血本租户（**注意**：租户解析严格来自 query 参数 `req.query?.tenantId`，`body.tenantId` **不参与**租户解析；多租户调用者若未传 `?tenantId=<tenant>` 将 fail-closed 返回 `400 TENANT_SELECTION_REQUIRED`）；
   - 平台管理员调用 `POST /api/v1/dag/kill-switch`，请求体 `{ "scope": "global", "action": "engage" }` 暂停全部调度并阻断全部新触发；
   - 节点侧创建 `DAG_RUNNER_KILL_SWITCH_FILE` 立即中止在途 DAG；
2. 开关回退：将 `DAG_CONTROL_PLANE_ENABLED=false`、`DAG_SCHEDULER_ENABLED=false`、`DAG_RUNNER_ENABLED=false`；
3. 代码回退：Phase 2 **0 DB Migration**，`git revert` 无损回滚至 Phase 1 或关闭前基线。

---

## 5. 本地离线验证矩阵（供 `独立QA总审` 独立复核重跑）

### 5.1 精确命令与实测结果

| # | 验证项 | 精确复跑命令 | 本地离线实测结果 |
|---|---|---|---|
| 1 | `governance` TypeScript 编译与构建 | `npm run build --prefix governance` | **PASS**（exit 0，0 TS error） |
| 2 | `governance` PR-A Phase 2 + Obs 3 + O4/O5/O6 + 路由安全/受众/S3/签发单测（6 文件） | `Push-Location governance; node --import tsx --test test/dag-frozen-task-spec-projection.test.mjs test/dag-control-plane-phase2.test.mjs test/route-security-registry.test.mjs test/g1b-endpoint-audience-registry.test.mjs test/s3-data-permission.test.mjs test/release-signing.test.mjs; Pop-Location` | **PASS**（**52/52 pass**, 0 fail, 0 skip；不含 `release-signing.test.mjs` 的 5 文件为 **46/46 pass**） |
| 3 | `governance` PR-A 真实 `embedded-postgres` E1 集成测试（Phase 1 + Phase 2 SQL，2 文件） | `Push-Location governance; node --import tsx --test --test-concurrency=1 test/dag-runner-e1.test.mjs test/dag-control-plane-e1.test.mjs; Pop-Location` | **PASS**（**9/9 pass**, 0 fail, 0 skip；PostgreSQL 18.4 全迁移 v0..v82：`dag-runner-e1.test.mjs` **5/5** + `dag-control-plane-e1.test.mjs` **4/4**，含 O5 全 8 路由 Flags OFF 503 与真实 PG 过期 Lease / 撤权 Grant 负向测试） |
| 4 | `node-agent` PR-A 全部新旧单测 + `tool-events`（5 文件） | `node --test node-agent/test/dag-schema.test.mjs node-agent/test/dag-router.test.mjs node-agent/test/dag-runner.test.mjs node-agent/test/dag-phase2.test.mjs node-agent/test/tool-events.test.mjs` | **PASS**（**54/54 pass**, 0 fail, 0 skip；含 O3 优先级矩阵与 O4 状态跃迁去重/冷却限频测试） |
| 5 | `node-agent` 全套离线单测（50 文件，不含需本机真实 DSH 的 `erp-mcp.e2e.test.mjs`） | `$files = Get-ChildItem -Path node-agent/test -Filter *.test.mjs \| Where-Object { $_.Name -ne 'erp-mcp.e2e.test.mjs' } \| ForEach-Object { $_.FullName }; node --test $files` | **PASS**（**395 total: 394 pass, 0 fail, 1 skipped**；跳过项为 `erp-mcp-task-context.test.mjs:484` 真实 DSH opt-in 用例） |
| 6 | `node-agent` 全目录单测（含 `erp-mcp.e2e.test.mjs` 实测披露） | `npm test --prefix node-agent` | **本机 Windows 诚实披露**：本机装有桌面版 DSH 触发 `erp-mcp.e2e.test.mjs` 既有 3 个真实 DSH CLI 用例报 `sdk-preset/bound` 环境不兼容（非 PR-A 改动引起）；在无头 Linux CI 无 DSH CLI 时该 3 项 + 上述 1 项 = **4 skipped, 0 fail**，详见 Obs 4 与 CI `regression` 运行日志 |
| 7 | `deploy` 节点包构建与脚本单测（2 文件） | `node --test deploy/test/node-pkg-builder.test.mjs deploy/test/node-scripts.test.mjs` | **PASS**（**12/12 pass**, 0 fail, 0 skip；Linux 冻结 zip 重建由 GitHub Actions `node-pkg-lf-refreeze` 覆盖） |
| 8 | LF / UTF-8 BOM / 敏感词 / Diff 范围自检 | PowerShell 逐文件扫描 `git status` 全部改动文件 + `git diff --check` | **PASS**（全部改动文件 `CR=false` 纯 LF、`BOM=false` 无 BOM、`git diff --check` exit 0、零密钥命中、0 DB Migration、0 lockfile 漂移、仅触碰授权文件集合） |

### 5.2 诚实披露 `NOT RUN` 清单

- **生产环境 / 宿主机部署与真机运行（`10.0.6.185`、`10.0.3.82`、`node.win.1`）**：`NOT RUN`（本任务 100% 纯离线开发，Phase 3 保持挂起，严禁触碰生产与宿主机）；
- **真实外部 Oracle ERP / MySQL QMS / 真实商用 LLM**：`NOT RUN`（E0/E1 均使用仓内离线 mock ERP/QMS adapter，DAG Runner 为 0 DSH / 0 LLM Token）；
- **完整全量 `npm test`（含 Chrome 浏览器 `test:ui` 与全量 100+ 历史 PG 用例）及 Linux 冻结包重建（`node-pkg-lf-refreeze`）**：由本 PR 的 GitHub Actions CI（`regression` / `governance-node24` / `node-pkg-lf-refreeze`）完整执行覆盖；
- **真实 DSH 0.2.2-rc.1 桌面端 e2e 4 用例（`erp-mcp.e2e.test.mjs` x3 + `erp-mcp-task-context.test.mjs:484` x1）**：在无头 CI 中按设计 `SKIP`（Obs 4 已明确标注）。
