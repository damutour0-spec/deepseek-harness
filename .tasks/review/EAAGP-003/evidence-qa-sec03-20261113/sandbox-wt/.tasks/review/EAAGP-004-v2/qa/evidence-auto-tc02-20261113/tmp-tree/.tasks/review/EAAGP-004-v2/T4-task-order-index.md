# T4 分板块 Task Order 索引（EAAGP-004-v2 → 平台 v2.1）

- 状态：DRAFT（待 Human 批准后转为正式 Task Order）
- 依据：[开发计划 v3.2](../../../docs/开发计划-v3.2.md)、[架构影响分析 v2.1](../../../docs/architecture/架构影响分析-v2.1.md)、[板块影响方案](./architect/module-impact-plans/)、ADR-8～14
- 说明：每份 Task Order 须遵循 [Task Order 标准](../../../docs/collaboration/03-TASK-ORDER-STANDARD.md)，含 Requirement ID（或 M/DD 编号）、Demo、负责目录、禁止修改目录、接口影响、验收命令、证据、回滚。

## 1. 板块任务清单

| Task Order | 板块 | 范围 | 依赖 | 优先级 |
|---|---|---|---|---|
| **T4-CGATE** | 跨域门禁 | C-01～C-07 增量复核（C-02 最需评估、C-04 需 Human 补参） | — | P0 |
| **T4-SEC** | SEC | Action/kind 注册、Principal/Decision v2、审批创建与校验、密钥信任库、撤权联动 | — | P0 |
| **T4-FLT** | FLT | DSHResource、attestation、池/标签/容量、心跳 v2 | SEC | P0 |
| **T4-RUN** | RUN | TaskRun 状态机 v2（AWAITING_REVIEW/TERMINATION_*）、Lease、证据 | SEC/FLT | P0 |
| **T4-MKT** | MKT | Listing/ListingRevision、UsageGrant、AutomationSubscription | SEC/FLT | P1 |
| **T4-AUTO** | AUTO | Scheduler、ExecutionPool、配额、复核、停用 | MKT/FLT/RUN | P1 |
| **T4-DELIV** | DELIV | ReleaseManifest/SessionManifest、Loader、Ready 证据 | AST/GW | P1 |
| **T4-GW** | GW | Tool Gateway、ToolGrant、三模式 | SEC | P1 |
| **T4-ASSET** | AST/RBR/EVA | Skill 内容寻址、ReleaseManifest 生成、评估绑定 | — | P2 |
| ~~T4-UI~~ | ~~UI~~ | **已取消独立任务**；UI/UX 由各模块 Product Designer Agent 在对应模块 Task Order 内交付 | — | — |

## 2. 每份 Task Order 的必填模板（草案）

| 字段 | 要求 |
|---|---|
| Task ID / 状态 | `T4-<板块>`；DRAFT → APPROVED |
| Requirement ID / M·DD | 引用需求或 Decision Log 编号 |
| Demo | 可演示的验收场景 |
| 负责目录 | 允许修改的目录 |
| 禁止修改目录 | 明确不可改 |
| 接口/数据/事件影响 | 跨域契约变化 |
| 验收命令 / 证据 | 测试命令、E0~E3 证据 |
| 回滚 | 失败回退方式 |
| 依赖 / 门禁 | 上游 Task Order、Human 批准 |

## 3. 执行顺序

```
T4-CGATE（与 SEC 并行） + T4-SEC → T4-FLT → T4-RUN
→ T4-MKT / T4-AUTO / T4-DELIV / T4-GW（并行）
→ T4-ASSET
```

> UI/UX 已并入各模块，由对应 Product Designer Agent 在模块内交付。

## 4. 审批状态（2026-11-11）

- **9 份已批准**（T4-CGATE/SEC/FLT/RUN/MKT/AUTO/DELIV/GW/ASSET），待拆分至 `.tasks/approved/<Task-ID>/task-order.md`。
- **T4-UI 取消独立任务**；UI/UX 由各模块 Product Designer Agent 在对应模块 Task Order 内交付。
- 实施前仍须关闭：OQ-28/29/30/31/32/33/34/37/38/42/43、C-04/H-SEC-02 补参。
