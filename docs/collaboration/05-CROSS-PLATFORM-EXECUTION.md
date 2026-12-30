# 跨平台执行、Git 与集成规范

## 1. 统一标准

Codex、Claude Code、Kimi 或其他 Coding 平台均可承担 Full-stack Developer 角色。平台能力可以不同，但 Task Order、项目规范、DoD、测试、交付报告、证据和 Git 门禁 MUST 相同。

全舰队统一按 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 的五平面 `1+1+N+M+K` 拓扑运行（起步常驻 `1+1+3+1+0` 6/6 Bot 均已 `ACTIVE`：Control Plane 唯一指挥仲裁、Decision Plane 唯一审批合批、3 条完全解耦领域执行线 `b-line` / `ac-line` / `run-line`、1 个已剥离编码权的专职复核总官 `独立QA总审`，以及 `K=0` 按需设计专家；旧单 Manager 过渡口径已退役）。每个 Bot 须在 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 登记独占写域与锁边界；跨领域单 Task Order 严格执行**单一主责（单切片唯一执行 Bot + Control Plane 串行仲裁共享文件锁）**，统一仲裁单生产窗、隔离 LAB 窗与核心共享文件互斥锁，并受每日 `09:30 / 20:30 CST` L1 合批与 Needs-Human `≤ 3` 队列上限约束。

## 2. 工作区与分支

- 所有任务基于同一 EAAGP Git 仓库和明确基线提交。
- 每个任务使用独立分支和 Worktree，禁止多个 Agent 未经协调共享同一工作目录写入。
- 功能分支建议为 `feature/<task-id>-<summary>`，修复分支为 `fix/<task-id>-<summary>`。
- 一个分支只承载一个可审查目标，不混入无关重构、格式化、依赖升级或生成文件。
- `main` 只接受 PR 或等效受控集成，不接受 Agent 直接写入、自动合并或强制推送。
- commit、push、合并、发布和生产操作必须获得所有者明确授权；创建 Task Order 本身不构成授权。

## 3. 并行决策

| 场景 | 策略 |
|---|---|
| 不同业务模块、无共享契约变化 | 可并行 |
| 不同页面/API 且契约已冻结 | 可并行，但各自完成端到端切片 |
| 同一模块不同功能 | Control Plane（见 `07` 与 `BOT-REGISTRY.md`）明确文件和接口边界后再决定 |
| 同一核心文件、共享测试入口或根配置 | 原则上串行 |
| 数据库迁移及多个消费者 | 先契约审批，由唯一负责人协调实施 |
| `Assignment`、`TaskRun`、`ContextSnapshot`、Artifact digest、发布状态机 | 唯一负责人或串行 |
| 跨模块 API、事件、安全边界 | 先 ADR/契约，再安排生产者和消费者顺序 |
| 重大架构调整 | Architect 设计，Human 审批 |

目录主责用于冲突协调和审查，不表示可以无视 Task Order 任意修改。Full-stack Developer 的领域分工如下，专用提示词见 `docs/collaboration/prompts/`：

| 领域实例 | 主责 | 关键共享冲突 |
|---|---|---|
| 数字资产中心 | 资产目录、版本、Schema／本体、Variant、依赖与影响 | 与岗位发布共享 `governance/src/v1.ts` |
| 岗位和发布中心 | 岗位包、构建、评估审批、签名、Release 与回滚 | 与权限共享 `approvals.ts`，与 Fleet 共享 Assignment |
| 权限与审计 | 身份、RBAC／ABAC、对象授权、PDP／PEP、审批、租约和审计 | 跨所有业务路由、认证 Hook 和实际 PEP |
| Enterprise Agent Marketplace | 上架、目录、详情、受控获取与安装申请 | 依赖 AST／RBR／SEC／Fleet，须最后基于稳定契约实施 |

`governance/src/index.ts`、`v1.ts`、`console/src/App.tsx`、共享 API／类型／组件、数据库 Migration 入口和共享测试配置均为集成边界，默认串行。`node-agent/`、`bundles/` 等运行时文件不得由领域 Agent 为制造成功回执而顺手修改。`scripts/`、`deploy/`、`.github/` 和根配置仅由集成负责人收口。

四个领域实例不等于四个默认并行任务；仍执行最多 2–3 个独立工作流的上限。

## 4. 执行协议

### 启动

Control Plane（见 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 与 [BOT-REGISTRY.md](./BOT-REGISTRY.md)）准备标准会话启动包，包含同一 Task Order、适用需求、基线提交、分支/Worktree 方案、主责与禁止目录、依赖、验收命令、输出路径和退出门禁。Human 决定核心业务目标与 L1/L2 授权门禁；在已批目标与 L0 静默自治范围内，Control Plane 可直接路由并驱动 Execution Plane 与 Assurance Plane 的 Orca Bot 闭环协作（外部非 Orca 平台仍由 Human 按启动包手动启动）。Task Order 的审批权（READY 门禁）与 L1/L2 最终裁决权始终在 Human。

Developer 启动后先核对现状并反馈实际平台、实例、工作目录和基线，Control Plane 据此登记 Assignment。Developer 不把历史目标态当成已实现，也不因收到启动包而自行改变任务生命周期状态；进入等待态、P0 窗口让位或任务交接前，MUST 按 `07 §6.6` 留存 ≤ 15 行 Resume Card，并按单归属原则同步注销过渡提醒。

### 开发

- 小步验证，先契约后实现，先模块测试后集成测试。
- 跨出边界、发现冲突或外部依赖不可用时及时报告，不静默扩大任务。
- 不提交 `.env`、私钥、证书私钥、令牌、数据库目录、运行时状态、日志和本机缓存。
- 不用模拟数据冒充真实模型、外部系统、企业 CA 或企业微信验收。

### 交付与集成

- 单任务沿用 1 张权威 Task Order 贯通全生命周期（D1：`N` 执行开发与 A1 自测 → `M` 独立异构 QA；D2/D3：`K` 设计冻结 → `N` 开发 A1 → `M` 独立异构 QA）；**正式废止“执行方自管 QA”与“Human 手动启动独立 QA 会话”旧口径**。
- Execution Plane Bot 提交非合并 PR 与完成报告后，强制移交剥离编码权的 Assurance Plane（`M`）在隔离上下文拉起异构 QA worker 完成 A2 独立复验；发现问题在 L0 静默自治内直接打回返工闭环，无需 Human 逐次手动介入。
- Control Plane 按依赖顺序协调集成，常规合入主干经 Decision Plane L1 合批审批，解决冲突时保留契约和历史事实，不允许后合并者静默覆盖。
- CI 失败由引入失败的任务修复；完整 `npm test` 是集成门禁。
- 安全、数据迁移、发布协议和运行时边界变化需要对应专项审查，并触发 L2 强阻断审批。

## 5. 多平台交付一致性

不同平台输出必须能回答同一组问题：

1. 完成了哪些 Requirement ID 和 Task Checklist？
2. 修改了哪些目录、API、数据、权限和事件？
3. 哪些测试实际执行，结果和证据在哪里？
4. Demo 如何重复，实际结果是什么？
5. 哪些内容仍是 Mock、模拟、短期或未覆盖？
6. 基线提交、分支和获授权后的 Commit ID 是什么？
7. 如何回滚，回滚不能恢复什么？

无法回答这些问题时，任务不具备集成条件。

## 6. 自动化边界

先通过真实任务验证协作流程，再按实际瓶颈自动化任务状态同步、Worktree 创建、测试报告和进度汇总。全舰队防停摆巡查仅允许由 Control Plane 维护 1 个低频巡查机制，严禁多 Bot 轮询互刷（见 `07 §6.4`）。自动化不得绕过 Human L1/L2 审批、独立 QA、分支保护、证据分级（E0–E3）或唯一互斥锁仲裁。
