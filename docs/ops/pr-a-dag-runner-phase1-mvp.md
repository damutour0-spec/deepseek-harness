# PR-A 执行层 DAG Runner Phase 1 MVP 实现说明、开关回滚与 QA 映射

> **状态与边界声明（MANDATORY）**
> - **Owner 解锁批文**：`Owner-2026-12-29T20:49CST-DA-item289-PR-A-PR-B-Stage3-Phase1-Unlock`
> - **A/C G-S2 PASS 绑定**：`AC-PR-A-DAG-RUNNER-STAGE2-G-S2-PASS-WO-20261229-352c4e75`（设计 Rev 2，主文档 SHA-256 `352c4e75f7e8b653aeb40481c424edc80fce238eca3a18bb9555e5c52aba4d56`）
> - **A/C PR #200 整改绑定**：`AC-PR-A-PHASE1-PR200-QA-AC-REVIEW-NEEDS-FIX-20261229-7a109daf`（P0-1 / P0-2 / P1-3..7 逐项闭环）
> - **部署与启用状态**：**未合并 / 未部署 / 未在生产启用（Feature Flag 默认 `OFF`）**。
> - **隔离边界**：100% 独立 feature 分支纯离线开发与测试；未触碰生产环境、宿主机 `10.0.6.185`、`node.win.1`、Caddyfile、W3-C、PR #1、默认 base 分支或旧封存证据；对 P0（`node.win.1` 72h 只读复查与 W3-C 运维）零影响。
> - **严禁夸大**：本交付**不声称** M4 PASS、生产准入、D1 全完、真实商用 LLM 验收或生产已部署；“70% 高频确定性任务”为**规划目标假设（尚无产线实测基线）**，须待 Phase 2/3 观测实测量化。

---

## 1. Phase 1 MVP 改动清单

| 文件 | 变更性质 | 职责 |
|---|---|---|
| `governance/src/task-definition.ts` | 只读投影扩展 | 新增 `FROZEN_TASK_SPEC_ENVELOPE_SCHEMA` 与 `projectFrozenTaskSpecForTaskRun()`：只读校验 `task_definition_version` 为 `ASSEMBLED`、同租户、`assertAssembledTaskDefinitionIntegrity`（含 `computeTaskDefinitionAssemblyDigest`）及 `task_run` 冻结列一致后投影只读 `task_spec` + `task_definition_id` + 服务端复算的 `frozen_task_spec_envelope`；任一失败不返回 `task_spec` 并标 `frozen_task_spec_verified=false` |
| `governance/src/fleet-v1.ts` | 只读查询扩展 | `GET /api/v1/task-runs` 增加只读 `LEFT JOIN task_definition_version`（零写库、**OD-06 零 DB Migration**），为已绑定 `task_definition_version_id` 的 TaskRun 投递经服务端验签的冻结 `task_spec` 信封；历史无 TD 行逐字节不变 |
| `governance/src/flt-tool-events.ts` | 1 行抑制 | 按 A/C Obs 对 `executionMode === 'DAG_DETERMINISTIC'` 显式抑制 `syncToolStateForTaskRun`，避免 DAG 多步只读事件意外触发 `market_trigger_dispatch.tool_state` 变更或 `TOOL_STATE_REGRESSION`；既有 DSH 事件行为不变 |
| `node-agent/dag-schema.mjs` | 新增 | `eaagp.dag-plan/v1` JSON Schema、纯函数静态校验器（体积/ReDoS/受控 Schema 子集/3 类节点互斥/纯只读锁死/Kahn 无环/传递前驱闭包/`when`/`outputBinding`/`$ref` 防原型污染/预算硬上限/权威 `DAG_*` 错误码字典） |
| `node-agent/dag-transforms.mjs` | 新增 | 6 个纯内存白名单算子 + `CONDITION_BRANCH` 求值（冻结输出 `{ matched, operator }`） |
| `node-agent/dag-router.mjs` | 新增 | 纯函数确定性分流器（Flag 默认 OFF、空 allowlist 拒绝全量 DAG、禁通配符、唯一 `FAIL_CLOSED`、P1-3 生产 `task.input.__dagPlan` 强制 `REJECTED DAG_INPUT_DAGPLAN_FORBIDDEN`、P1-4 强制校验服务端可信 `frozen_task_spec_envelope` 防缺失/篡改/跨版本/跨任务重放、P1-5 独立运行时 Kill-Switch 文件哨兵判定） |
| `node-agent/dag-runner.mjs` | 新增 | 执行引擎（0 DSH / 0 LLM Token、拓扑层并发 + `Promise.allSettled` + 兄弟 fail-fast 中止、`finally` 全资源清理且不停止共享 `leaseRenewal`、每步实时 `/gateway/mcp/check` + ERP/QMS MCP HTTP 零缓存 ALLOW、SP1/Lease/Kill-Switch 安全点、撤权 fail-fast、熔断器、离线 `--dry-run` CLI） |
| `node-agent/tool-events.mjs` | 纯加法扩展 | 保留既有 `capture(params, taskRunId)` 不变；新增 `recordDirectToolEvent(input)`（强制 `sha256:` 哈希校验、拒明文字段、补齐全部内部字段） |
| `node-agent/transport.mjs` | 向后兼容扩展 | 新增可选 `signal` 与 `timeoutMs` 参数（默认 10000ms 与既有调用方行为 100% 不变） |
| `node-agent/node-agent.mjs` | 最小接线 | `executeTask()` 生产路径无条件拦截 `task.input.__dagPlan`；仅在 `DAG_RUNNER_ENABLED=true/1` 且服务端可信冻结信封校验通过时走 DAG；新增 `dagKillSwitch` 独立运行时紧急关闭（文件哨兵/内存开关，立即阻断新 DAG 并中止在途 DAG，无需重启）；共享 16 总槽位 + 加权内存（DSH 300MB / DAG 32MB）；**`NODE_CAPABILITIES` 三能力逐字不变** |
| `node-agent/config.env.example` | 文档注释 | 增补默认关闭的 `# DAG_RUNNER_*` 与 `# DAG_RUNNER_KILL_SWITCH_FILE` 注释示例 |
| `node-agent/test/dag-*.test.mjs` | E0 单元测试 | `dag-schema.test.mjs`（DG-01..12）、`dag-router.test.mjs`（RT-01..08, P0-1, P1-3/4/5, CM-01/02）、`dag-runner.test.mjs`（EX-01..09, SC-05/07/09/10, CM-04, 场景 C/A/B, 运行时 Kill-Switch 与 Flag OFF 回滚） |
| `governance/test/dag-frozen-task-spec-projection.test.mjs` | 治理单元测试 | 验证 `projectFrozenTaskSpecForTaskRun` 与 `dag-router` 联动（无需 PG） |
| `governance/test/dag-runner-e1.test.mjs` | E1 集成测试 | 真实 `embedded-postgres` 全量迁移 + 真实 Fastify HTTP 监听 + 真实 `node-agent/transportRequest`/`executeTask`/`tool-events` + 真实 Ed25519 RIT + 真实 Session/Lease/Generation/Grant/Audit/WAL（mock ERP/QMS adapter，不连真实生产或外部库） |

---

## 2. Owner OD-01 ~ OD-08 与 A/C Obs 落实映射（区分 Phase 1 已实现 vs Phase 2 延后）

| 项 | 裁决 / 要求 | Phase 1 精确落点与真实边界 |
|---|---|---|
| **OD-01 = A** | 冻结 TaskRun `task_spec` 只读透传与版本/digest 校验；严禁生产 `task.input.__dagPlan` 注入 | `GET /api/v1/task-runs` 只读 `LEFT JOIN task_definition_version` 并调用 `projectFrozenTaskSpecForTaskRun()`，服务端复算 `assembly_digest` 与 `frozen_task_spec_envelope`；`dag-router.mjs` 强制校验信封绑定（缺失/篡改/跨版本/跨任务重放均 `REJECTED DAG_SNAPSHOT_TAMPERED`）；遇到 `task.input.__dagPlan` 一律 `REJECTED DAG_INPUT_DAGPLAN_FORBIDDEN`（绝不回退 DSH） |
| **OD-02 = A** | Phase 1 纯只读锁死（5 只读工具），无条件拒绝写工具 | `dag-schema.mjs` / `dag-router.mjs` / `dag-runner.mjs` 三层无条件拒绝 `erp.update_work_order_status` 与 `CONTROLLED_WRITE`（`DAG_WRITE_TOOL_DISABLED_IN_MVP`），不看 `guardWrites` |
| **OD-03 = A** | 不修改 `NODE_CAPABILITIES` | `node-agent.mjs` 保持 `['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']` 逐字不变（`CM-01` 锁定） |
| **OD-04 = B** | 每次触发按需短 Session + Lease（完整 Ready 11 步） | **Phase 1 仅消费既有 TaskRun 绑定的 Session/Lease**（校验绑定、沿用续租、严守完成门禁 `LEASE_EXPIRED`/`LEASE_GENERATION_STALE`，不引入常驻共享 Session、不削弱 11 步 Ready）；**按需短 Session+Lease 定时/扫码触发编排归 Phase 2（`P2-02: NOT RUN`）**，本 PR 不宣称 OD-04 触发编排已完成 |
| **OD-05 = B** | Phase 1 仅 3 类节点 | 仅实现 `MCP_TOOL_CALL` + `BUILTIN_TRANSFORM` + `CONDITION_BRANCH`；`RUNTIME_RESOLVE` 静态拒绝 `DAG_NODE_TYPE_UNSUPPORTED`（延至 Phase 2 `P2-05`） |
| **OD-06 = A** | Phase 1 零 DB Migration | 零新增 SQL 迁移文件；`GET /api/v1/task-runs` 纯只读 `LEFT JOIN`；复用 `task_run.result.dagSummary` + hash-only `flt_resource_tool_event` + 既有审计表 |
| **OD-07 = C→A→B** | 先单步查库存 C，再扫码配组返修 A（纯只读），日报 B 延后 | E0 与 E1 测试均覆盖场景 C（单步查库存 `erp.query_inventory_availability`）、场景 A（并行 ERP+QMS+内存合并）及场景 B `when` 分支单测（纯离线 mock ERP/QMS adapter） |
| **OD-08** | 保守上限 + 共享 16 总槽位 + 加权内存 + `MAX_TOTAL_REMOTE_CALLS=20` | `canAdmitWeightedTask()` 强制 DSH+DAG 总槽位 `<=16`、加权内存 DSH 300MB / DAG 32MB；`dag-schema.mjs` 与 `dag-runner.mjs` 双重强制 `steps<=32`, `depth<=12`, `stepConcurrency<=4`, `remoteCalls<=20`, `stepOutput<=256KiB`, `totalMemory<=2MiB` |
| **A/C Obs 1** | `flt-tool-events.ts` `syncToolStateForTaskRun` 抑制 | `governance/src/flt-tool-events.ts` 对 `executionMode==='DAG_DETERMINISTIC'` 显式抑制 `syncToolStateForTaskRun`，E1 真实 `market_trigger_dispatch` 表双向验证 |
| **A/C Obs 2** | `recordDirectToolEvent` 内部字段齐全、既有 `capture` 不变 | `node-agent/tool-events.mjs` 补齐全部内部字段并强校验 `sha256:`，`tool-events.test.mjs` + `dag-runner.test.mjs` + `dag-runner-e1.test.mjs` 锁定兼容 |
| **A/C Obs 3** | 外层 `finally` 完整清单（不停止共享 `leaseRenewal`） | `dag-runner.mjs` 与 `node-agent.mjs` 清理 `deadlineTimer` / `stepTimer` / `abort` 监听 / `activeControllers` / `sp1Timer` / `stopFlag` / `stepOutputs` / `secrets`，不触碰共享 `leaseRenewal` |

---

## 3. Feature Flag、独立运行时 Kill-Switch 与回滚 Runbook（P1-5 诚实口径）

| 控制通道 | 默认值 | 生效方式 | 作用范围 |
|---|---|---|---|
| `DAG_RUNNER_ENABLED` | **`false`** | **配置变更后重启 `node-agent` 生效** | 仅严格 `'true'` 或 `'1'` 启用；置 `'false'` 重启即 100% 回滚至既有 DSH 链 |
| `DAG_RUNNER_ALLOWLIST_TASK_DEFS` | **`""`** | 配置变更后重启 `node-agent` 生效 | 精确 `taskDefinitionId` 或 `taskDefinitionVersionId` 逗号列表（禁通配符 `*`）；空集拒绝全部显式 DAG（`FAIL_CLOSED`） |
| `DAG_RUNNER_FALLBACK_POLICY` | **`FAIL_CLOSED`** | 配置变更后重启 `node-agent` 生效 | MVP 唯一策略；非法值告警并强制按 `FAIL_CLOSED` 执行 |
| **`DAG_RUNNER_KILL_SWITCH_FILE`**（独立运行时紧急止血） | `./artifacts/dag-runner.kill`（不存在 = 未触发） | **无需重启，立即生效**（创建哨兵文件或调用 `dagKillSwitch.engage()`） | 1) 新到达 DAG 任务立即 `REJECTED (DAG_KILL_SWITCH_ACTIVE)`；2) 巡检与步安全点立即中止全部在途 DAG 并执行 `finally` 清理；3) 不影响普通 DSH 任务，不停止共享 `leaseRenewal` |

**回滚操作顺序**：
1. **应急止血（无需重启）**：在节点创建 `DAG_RUNNER_KILL_SWITCH_FILE`（如 `artifacts/dag-runner.kill`），即刻阻断新 DAG 并中止在途 DAG；
2. **切回既有 DSH 链（需重启 `node-agent`）**：将 `DAG_RUNNER_ENABLED=false`（或清空 `DAG_RUNNER_ALLOWLIST_TASK_DEFS`）并重启 `node-agent`，随后移除哨兵文件；
3. **代码级零迁移回滚**：Phase 1 零 DB 迁移，`git revert` 无损回滚。

---

## 4. Phase 2 / Phase 3 延后项（Phase 1 明确未实现，全部 `NOT RUN`）

- `RUNTIME_RESOLVE` 节点与第二受众 RIT（`aud=eaagp-runtime-resolve`）— **Phase 2 (`P2-05`: `NOT RUN`)**；
- 控制面 `TaskDefinitionVersion` 创建/装配期对 `task_spec.dag` 静态校验 — **Phase 2 (`P2-01`: `NOT RUN`)**；
- 控制面 Cron / 工位扫码触发编排（按需短 Session+Lease 完整 11 步 Ready）— **Phase 2 (`P2-02`: `NOT RUN`)**；
- 无正文聚合观测指标、Console 只读展示与共享并发压测 — **Phase 2 (`P2-03`/`P2-04`: `NOT RUN`)**；
- 受控只读试点（先 C 后 A 补 B）及真实分流占比/延迟基线实测 — **Phase 3 (`P3-01..03`: `NOT RUN`)**；
- 任何写工具开放（Phase 1 纯只读锁死）。
