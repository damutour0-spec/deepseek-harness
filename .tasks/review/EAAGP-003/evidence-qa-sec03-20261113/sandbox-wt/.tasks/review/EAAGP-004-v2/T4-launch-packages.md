# T4 并行启动包（供 Human 启动独立 Agent 会话）

- 状态：READY（Manager 准备；Human 启动独立会话后登记 Assignment）
- 依据：[OQ 闭环与并行任务安排](./OQ-closure-and-parallel-plan.md)、[Task Order 标准](../../../docs/collaboration/03-TASK-ORDER-STANDARD.md) §6

## 1. 可立即启动（无前置）

### T4-ASSET — AST/RBR/EVA（Skill 内容寻址 / Manifest 生成 / 评估绑定）

- Task Order：`.tasks/approved/T4-ASSET/task-order.md`
- 执行角色：AST/RBR/EVA Full-stack Developer + **Product Designer（UI）**
- 启动条件：无前置；OQ 无阻塞
- 启动指令（粘贴给 Agent）：
```text
请作为 AST/RBR/EVA Full-stack Developer Agent，执行 .tasks/approved/T4-ASSET/task-order.md。
先阅读 Task Order、T4 索引、详细方案 v3.2、ADR-11。
Delivery：Skill canonical digest、ReleaseManifest 生成、评估绑定；UI 由本模块 Product Designer 交付。
自测后提交 Task Completion Report；不 commit/push。
```

### T4-CGATE — SEC（跨域门禁增量扩展）

- Task Order：`.tasks/approved/T4-CGATE/task-order.md`
- 执行角色：SEC Full-stack Developer
- 启动条件：无前置（设计层）；C-01~C-07 决策已批准
- 启动指令：
```text
请作为 SEC Full-stack Developer Agent，执行 .tasks/approved/T4-CGATE/task-order.md。
先阅读 Task Order、C-01-C-07 增量复核、ADR-8~14。
Delivery：注册表/schema/向量/顺序提案；跑 cross-domain-joint-review-check.py 须 PASS。
不 commit/push。
```

## 2. 串行链（依赖满足后启动）

| Task Order | 前置 | 启动条件 |
|---|---|---|
| T4-SEC | T4-CGATE | CGATE 通过 |
| T4-FLT | T4-SEC | SEC 通过 |
| T4-RUN | T4-SEC / T4-FLT | 两者通过 |
| T4-MKT | T4-SEC / T4-FLT | 两者通过（可与 AUTO/DELIV/GW 并行） |
| T4-AUTO | T4-MKT / T4-FLT / T4-RUN | 三者通过 |
| T4-DELIV | T4-ASSET / T4-GW | 两者通过（可与 MKT/AUTO/GW 并行） |
| T4-GW | T4-SEC | SEC 通过（可与 MKT/AUTO/DELIV 并行） |

## 3. UI/UX 分工（已并入各模块）

| 模块 | Product Designer 交付 |
|---|---|
| T4-SEC | 授权/审批/密钥页面 |
| T4-FLT | 资源注册/池/attestation |
| T4-RUN | 运行监控/复核/终止 |
| T4-MKT | 市场/Listing/Grant/Subscription |
| T4-AUTO | 订阅/调度/池/复核 |
| T4-DELIV | 装载/Ready/会话 |
| T4-GW | 工具注册/三模式 |
| T4-ASSET | Skill/Manifest/评估 |

## 5. 启动记录（2026-11-11）

| Task Order | 会话状态 | 待办 |
|---|---|---|
| **T4-ASSET** | ✅ 已登记 Assignment（Qoder Desktop；`feat/eaagp001-ontology-skill` @ `b65b784`） | 进行中 |
| **T4-CGATE** | ✅ 已登记 Assignment（win32 / Git Bash / Python 3.15.1 / Node v24.18.0；`feat/eaagp001-ontology-skill` @ `b65b784`） | 进行中 |

> **验收命令修正（2026-11-11）**：`regression.mjs` 不支持 `--filter`（只认 `--core`/`--ui`）；各 Task Order 的 `npm test -- --filter xxx` 应改为 `npm run test:core` 或直接 `npx tsx governance/test/<name>.test.mjs`。Windows Git Bash 下裸 `npm` 报引号错误时用 `npm.cmd`。

> 按 Task Order 标准 §6：执行 Agent 先反馈实际平台、实例、工作目录、基线和环境核对结果，Manager 再登记 Assignment；未登记前不把计划分工写成已启动事实。

## 6. Manager 跟踪清单（每 Agent 反馈时核对）

- [ ] 实际平台 / 实例 / 工作目录
- [ ] 基线提交 / 分支 / Worktree
- [ ] 目标模块可读取、依赖可安装
- [ ] 能运行目标测试与验收命令
- [ ] 能提交交付报告与真实证据
- [ ] 提交/推送/合并/发布授权状态（默认未授权）

## 7. Manager 集成要求

- 每个 Task Order：Developer 自测 → QA 独立 → Manager 集成 → Human 验收。
- 证据 E0~E3；未执行标 NOT RUN。
- 跨域/共享文件按 C-07 串行，不得抢跑。
- 所有执行 Agent 不 commit/push（除非明确授权）。
