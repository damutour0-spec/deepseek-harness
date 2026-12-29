# PR-A 执行层 DAG Runner Phase 1 MVP 实现说明、开关回滚与 QA 映射

> **状态与边界声明（MANDATORY）**
> - **Owner 解锁批文**：`Owner-2026-12-29T20:49CST-DA-item289-PR-A-PR-B-Stage3-Phase1-Unlock`
> - **A/C G-S2 PASS 绑定**：`AC-PR-A-DAG-RUNNER-STAGE2-G-S2-PASS-WO-20261229-352c4e75`（设计 Rev 2，主文档 SHA-256 `352c4e75f7e8b653aeb40481c424edc80fce238eca3a18bb9555e5c52aba4d56`）
> - **部署与启用状态**：**未合并 / 未部署 / 未在生产启用（Feature Flag 默认 `OFF`）**。
> - **隔离边界**：100% 独立 feature 分支纯离线开发与测试；未触碰生产环境、宿主机 `10.0.6.185`、`node.win.1`、Caddyfile、W3-C、PR #1、默认 base 分支或旧封存证据；对 P0（`node.win.1` 72h 只读复查与 W3-C 运维）零影响。
> - **严禁夸大**：本交付**不声称** M4 PASS、生产准入、D1 全完、真实商用 LLM 验收或生产已部署；“70% 高频确定性任务”为**规划目标假设（尚无产线实测基线）**，须待 Phase 2/3 观测实测量化。

---

## 1. Phase 1 MVP 改动清单

| 文件 | 变更性质 | 职责 |
|---|---|---|
| `node-agent/dag-schema.mjs` | 新增 | `eaagp.dag-plan/v1` JSON Schema、纯函数静态校验器（体积/ReDoS/受控 Schema 子集/3 类节点互斥/纯只读锁死/Kahn 无环/传递前驱闭包/`when`/`outputBinding`/`$ref` 防原型污染/预算硬上限/错误码字典） |
| `node-agent/dag-transforms.mjs` | 新增 | 6 个纯内存白名单算子（`json.project`/`json.filter`/`json.merge`/`table.aggregate`/`kitting.summarize`/`template.format_markdown`）+ `CONDITION_BRANCH` 求值（冻结输出 `{ matched, operator }`） |
| `node-agent/dag-router.mjs` | 新增 | 100% 纯函数确定性分流器（P0..P7 短路、Flag 默认 OFF、空 allowlist 拒绝全量 DAG、禁通配符、唯一 `FAIL_CLOSED`、OD-01 冻结 `task_spec` 提取与生产禁止 `task.input.__dagPlan`） |
| `node-agent/dag-runner.mjs` | 新增 | 执行引擎（0 DSH / 0 LLM Token、拓扑层并发 + `Promise.allSettled` + 兄弟 fail-fast 中止、`finally` 全资源清理且不停止共享 `leaseRenewal`、每步实时 `/gateway/mcp/check` + ERP/QMS MCP HTTP 零缓存 ALLOW、SP1/Lease 安全点、撤权 fail-fast、熔断器、离线 `--dry-run` CLI） |
| `node-agent/tool-events.mjs` | 纯加法扩展 | 保留既有 `capture(params, taskRunId)` 不变；新增 `recordDirectToolEvent(input)`（强制 `sha256:` 哈希校验、拒明文字段、补齐 `eventId/runtimeInstanceId/nodeId/sequence/prevEventHash/occurredAt`） |
| `node-agent/transport.mjs` | 向后兼容扩展 | 新增可选 `signal` 与 `timeoutMs` 参数（默认 10000ms 与既有调用方行为 100% 不变），使 DAG 步超时/兄弟取消/SP1 可立即中断在途 HTTP 连接 |
| `node-agent/node-agent.mjs` | 最小接线 | `executeTask()` 仅在 `DAG_RUNNER_ENABLED=true/1` 且命中白名单合法冻结 `task_spec.dag` 时走 DAG；默认 OFF 时既有 DSH 链 100% 不变；新增共享 16 总槽位 + 加权内存（DSH 300MB / DAG 32MB）调度校验；**`NODE_CAPABILITIES` 三能力逐字不变** |
| `node-agent/config.env.example` | 文档注释 | 增补默认关闭的 `# DAG_RUNNER_*` 开关注释示例 |
| `governance/src/flt-tool-events.ts` | 1 行抑制 | 按 A/C Obs 对 `executionMode === 'DAG_DETERMINISTIC'` 显式抑制 `syncToolStateForTaskRun`，避免 DAG 多步只读事件意外触发 `market_trigger_dispatch.tool_state` 变更或 `TOOL_STATE_REGRESSION`；既有 DSH 事件行为不变 |
| `node-agent/test/dag-schema.test.mjs` | 新增 E0 测试 | 覆盖 DG-01 ~ DG-12、6 内置算子与 `--dry-run` CLI |
| `node-agent/test/dag-router.test.mjs` | 新增 E0 测试 | 覆盖 RT-01 ~ RT-08、OD-01 `__dagPlan` 生产拒绝、OD-02 纯只读锁死、CM-01/CM-02 |
| `node-agent/test/dag-runner.test.mjs` | 新增 E0 测试 | 覆盖 EX-01 ~ EX-09、SC-05/07/09/10、CM-04、样板场景 C/A/B、Kill-Switch 回滚、熔断器 |
| `governance/test/dag-runner-e1.test.mjs` | 新增 E1 测试 | 离线 Fastify + 真实 Ed25519 RIT + 真实 Gateway/ERP/QMS/WAL 路由，覆盖 SC-01/01b/02/03/04/06/08/11/12、EX-08 (E1) 与 A/C Obs `tool_state` 抑制 |

---

## 2. Owner OD-01 ~ OD-08 与 A/C G-S2 Obs 落实映射

| 项 | 裁决 / 要求 | Phase 1 精确落点 |
|---|---|---|
| **OD-01 = A** | 冻结 TaskRun `task_spec` 只读透传与版本/digest 校验；严禁生产 `task.input.__dagPlan` 注入 | `dag-router.mjs` `extractFrozenDagEnvelope()` 仅读 `task.task_spec` 并校验 `dagSpecDigest`/`taskDefinitionVersionId`（不匹配即 `DAG_SNAPSHOT_TAMPERED`）；`node-agent.mjs` 固定传 `allowTestFixturePlan: false` |
| **OD-02 = A** | Phase 1 纯只读锁死（5 只读工具），无条件拒绝写工具 | `dag-schema.mjs` / `dag-router.mjs` / `dag-runner.mjs` 三层无条件拒绝 `erp.update_work_order_status` 与 `CONTROLLED_WRITE`（`DAG_WRITE_TOOL_DISABLED_IN_MVP`），不看 `guardWrites` |
| **OD-03 = A** | 不修改 `NODE_CAPABILITIES` | `node-agent.mjs` 保持 `['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']` 逐字不变（`CM-01` 断言锁定） |
| **OD-04 = B** | 每次触发按需短 Session + Lease（完整 Ready 11 步） | 不常驻共享 Session、不削弱 11 步 Ready / Lease / 撤权新鲜度；触发编排归 Phase 2 |
| **OD-05 = B** | Phase 1 仅 3 类节点 | 仅实现 `MCP_TOOL_CALL` + `BUILTIN_TRANSFORM` + `CONDITION_BRANCH`；`RUNTIME_RESOLVE` 静态拒绝 `DAG_NODE_TYPE_UNSUPPORTED`（延至 Phase 2） |
| **OD-06 = A** | Phase 1 零 DB Migration | 零新增 SQL 迁移文件；复用 `task_run.result.dagSummary` + hash-only `flt_resource_tool_event` + 既有审计表 |
| **OD-07 = C→A→B** | 先单步查库存 C，再扫码配组返修 A（纯只读），日报 B 延后 | 提供确定性离线单测夹具：场景 C (`mfg.erp.inventory-availability-lookup`)、场景 A (`mfg.station.scan-kitting-and-qms-rework`) 与场景 B `when` 分支单测 |
| **OD-08** | 保守上限 + 共享 16 总槽位 + 加权内存 + `MAX_TOTAL_REMOTE_CALLS=20` | `canAdmitWeightedTask()` 强制 DSH+DAG 总槽位 `<=16`、加权内存 DSH 300MB / DAG 32MB；`dag-schema.mjs` 与 `dag-runner.mjs` 双重强制 `steps<=32`, `depth<=12`, `stepConcurrency<=4`, `remoteCalls<=20`, `stepOutput<=256KiB`, `totalMemory<=2MiB` |
| **A/C Obs 1** | `flt-tool-events.ts` `syncToolStateForTaskRun` 核对/抑制 | `governance/src/flt-tool-events.ts` 对 `executionMode==='DAG_DETERMINISTIC'` 显式抑制 `syncToolStateForTaskRun`，E1 单测双向验证 |
| **A/C Obs 2** | `recordDirectToolEvent` 内部字段齐全、既有 `capture` 不变 | `node-agent/tool-events.mjs` 补齐全部内部字段并强校验 `sha256:`，`tool-events.test.mjs` + `dag-runner.test.mjs` 锁定兼容 |
| **A/C Obs 3** | 外层 `finally` 完整清单（不停止共享 `leaseRenewal`） | `dag-runner.mjs` 与 `node-agent.mjs` 清理 `deadlineTimer` / `stepTimer` / `abort` 监听 / `activeControllers` / `sp1Timer` / `stopFlag` / `stepOutputs` / `secrets`，不触碰共享 `leaseRenewal` |

---

## 3. Feature Flag、Kill-Switch 与回滚

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `DAG_RUNNER_ENABLED` | **`false`** | 仅严格 `'true'` 或 `'1'` 启用；默认或非法值一律走既有 DSH 链 |
| `DAG_RUNNER_ALLOWLIST_TASK_DEFS` | **`""`** | 精确 `taskDefinitionId` 或 `taskDefinitionVersionId` 逗号列表（禁通配符 `*`）；空集拒绝全部显式 DAG 任务（`FAIL_CLOSED`） |
| `DAG_RUNNER_FALLBACK_POLICY` | **`FAIL_CLOSED`** | MVP 唯一策略；非法值告警并强制按 `FAIL_CLOSED` 执行 |

**秒级 Kill-Switch 与回滚**：
1. **运行时秒级关闭**：设置 `DAG_RUNNER_ENABLED=false`（或清空 `DAG_RUNNER_ALLOWLIST_TASK_DEFS`）并重启 `node-agent`，即刻 100% 切回既有 DSH 链；
2. **代码级零迁移回滚**：Phase 1 零 DB 迁移、零核心契约改动，`git revert <commit>` 即可无损回滚。

---

## 4. Phase 2 / Phase 3 延后项（Phase 1 明确未实现）

- `RUNTIME_RESOLVE` 节点与第二受众 RIT（`aud=eaagp-runtime-resolve`）— **Phase 2 (`P2-05`: `NOT RUN`)**；
- 控制面 `TaskDefinitionVersion` 对 `task_spec.dag` 装配校验与冻结 — **Phase 2 (`P2-01`: `NOT RUN`)**；
- 控制面 Cron / 工位扫码触发编排（按需短 Session+Lease 11 步 Ready）— **Phase 2 (`P2-02`: `NOT RUN`)**；
- 无正文聚合观测指标、Console 只读展示与共享并发压测 — **Phase 2 (`P2-03`/`P2-04`: `NOT RUN`)**；
- 受控只读试点（先 C 后 A 补 B）及真实分流占比/延迟基线实测 — **Phase 3 (`P3-01..03`: `NOT RUN`)**；
- 任何写工具开放（Phase 1 纯只读锁死）。
