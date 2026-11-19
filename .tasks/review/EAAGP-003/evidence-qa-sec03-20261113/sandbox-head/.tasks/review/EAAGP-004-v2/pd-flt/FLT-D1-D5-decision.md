# FLT 五项定位决策（FLT-D1～FLT-D5，2026-11-12）

- 来源：`OQ-closure-and-parallel-plan.md` §7 / §7.1（**Manager 确认，非 PD 自定**）
- 编号说明：原 D1～D5 与 Decision Log 阶段一 D1～D5 撞号，**重编号为 FLT-D1～FLT-D5**，并补入 Decision Log。
- 状态：CONFIRMED（Manager）；冲突成立性已核对原文（见下）。

## 1. 决策

| ID | 决策 |
|---|---|
| **FLT-D1** | ExecutionPool 归 **FLT**（池定义/配置/候选）；AUTO 只调度使用；池表归 FLT。 |
| **FLT-D2** | P17/P21 **双入口同页**（运行中心为主，Agent 市场/订阅页深链同页）。 |
| **FLT-D3** | **配置=平台运维；调度=AUTO 值班**（职责分离）。 |
| **FLT-D4** | 既有 Node/Assignment/TaskRun 页**只扩展入口/深链，复用不重绘**。 |
| **FLT-D5** | 池↔资源**动态派生不物化**；容量按**资源全局并发**；**跨池不可相加**；不手工加成员；仅调度时点物化决策。 |

## 2. 冲突核对（Manager 已核对原文，2026-11-12）

| 文档 | 现状 | 与 FLT-D1 |
|---|---|---|
| `docs/adr/0007-automation-scheduling-module.md`（ADR-9，accepted） | 决策第 2 条把 `ExecutionPool` 列入自动化板块 | ❌ **冲突**（需解释注或修订，须 Human 批准） |
| `architect/architecture-design-package.md` §5.1 | `ExecutionPool` 归 **MKT** | ❌ **冲突** |
| `architect/tech-solution-v1.2-changes.md` §3.1 | 已改 **FLT** | ✅ 一致 |
| `OQ-closure-and-parallel-plan.md` §7 | **FLT**（本决策来源） | ✅ 一致 |
| `implementation-slices.md` S5 | 含 `market_pool` | ❌ 冲突 |

**结论**：冲突**真实成立**，但**不是 PD 冒用**——是 Manager 确认的 FLT-D1 与既有 accepted ADR/架构包未同步。修法 = **重编号 + 补 Decision Log + 回写冲突文档**，不追究 PD。

## 3. 权威与回写

- **唯一权威**：`docs/architecture/技术方案.md` §8（已按 FLT-D1 修正）。
- 回写清单：`architect/contract-rework/execution-pool-owner-fix.md` F-01～F-38。
- 涉及**已锁定基线/已 accepted ADR**（ADR-0007 解释注、架构蓝图 §3.1/§14）需 **Human 批准**后才改。

## 4. 同步决定（按 Human 2026-11-12 讨论）

### 可见性（B3 → 重要）
- **A′**：治理面展示全量（本租户）；REVOKED 收「历史」。
- **AC-1 证据改到 DSH 端 API**（列表 200 空、动作 403），不再用管理面空态。
- 截图 11 + 状态矩阵 S-REG 跟进修改。

### 终止语义三分法（B5/B7 → 重要）
- **池关闭**：只停止派发，**不终止任务**。
- **资源吊销/安全校验失败**：按 M-07 **立即终止**。
- **证明到期**：≠撤权，走 **Lease TTL fail-closed**（不派新任务，运行中跑到 Lease 到期/下一个安全点）。
- **复证失败须区分**：签名验不过=安全失败；网络不通=到期处理（防网络抖动误杀）。

### P07（B2 → 重要，待 PD 本意）
- 若本意是**节点侧流程演示** → 只改文案/交互：管理员签发令牌 + 看进度，签名步骤改「节点执行中」只读；令牌一次性明文/下载。
- 若本意是**管理员签名** → 整页重做。

### 阻塞分级（最终）
- **真阻塞（4 项）**：**B1** 归属、**B4** 容量口径、**B7** 过期语义、**B8** 信任根。
- **B6 拆分**：MVP 页面依赖的读取 API 算阻塞；其余 P1。
- **B2/B3/B5 降为重要**。
