# Task Order 与需求拆分规范

## 1. 需求到任务的两级管理

EAAGP 使用“需求基线 + Task Order”两级管理：

- **需求基线**位于 `docs/requirements/`，描述业务目标、范围、业务规则、可验证需求和依赖。
- **Task Order**位于 `.tasks/<状态>/<Task-ID>/task-order.md`，描述一次开发交付的执行边界、Demo、验收和证据。
- 每个 Task Order MUST 引用一个或多个 Requirement ID；需求文档或 `docs/requirements/TRACEABILITY.md` MUST 能反查相关 Task ID，或标记“尚未排期”。
- 开发计划用于阶段和优先级排序，不替代需求条目，也不替代任务验收合同。

## 2. 需求拆分规则

需求按可独立治理和验收的业务能力拆分，不按技术层拆分。当前域划分见 `docs/requirements/README.md`。

每条需求至少包含：

| 字段 | 要求 |
|---|---|
| Requirement ID | 稳定、唯一，例如 `REQ-AST-001`；被引用后不复用 |
| 标题与业务价值 | 说明用户问题和预期结果 |
| 用户与场景 | 明确谁在什么场景下使用 |
| 范围/非范围 | 防止把后续目标误当成本期承诺 |
| 功能或约束 | 可实现的规则，避免“完善、优化、正常”等不可测措辞 |
| 验收条件 | 正常、异常、权限和必要的持久化验证 |
| 依赖与来源 | 关联需求、ADR、v3.1 章节或外部条件 |
| 状态 | `draft / approved / in-progress / accepted / deferred / superseded` |

需求文档中的“目标要求”不表示代码已完成。当前实现状态以最新项目归档和实际证据为准。

## 3. Task Order 拆粒规则

一个 Task Order SHOULD 对应一个可独立演示、可独立回归、可回滚的完整业务闭环。

**合格示例**：实现 Knowledge Asset 的创建、权限校验、持久化、列表查询、异常状态和完整 Demo。

**不合格示例**：

- “完成资产中心”“完善权限”“优化页面”等没有可验证边界的任务；
- 只写前端页面、只写 API、只建表，却把联调和最终业务结果留给无人负责的后续任务；
- 同时修改多个无关联业务域，导致无法审查和回滚；
- 多个 Developer 同时负责同一核心文件。

某功能确实过大时，按用户可感知阶段切成多个完整切片，例如“只读查询闭环 → 草稿创建闭环 → 冻结与影响分析闭环”，而不是按 UI/API/DB 横切。

## 4. Task Order 必备字段

正式任务 MUST 使用 `.tasks/templates/task-order.md`，至少包含：

- Task ID、标题、优先级、背景和关联 Requirement ID；
- Objective、Demo Scenario、UI/Demo/文档参考；
- 可执行 Task Checklist；
- Technical Scope：UI、API、Service、DB、权限、安全、运行时等；
- 主责目录、禁止修改目录、允许变化的契约；
- 输入基线、依赖、执行环境和外部条件；
- Deliverables、逐项 Acceptance Criteria、验收命令和证据要求；
- Assignment：执行平台、Developer 实例、独立分支/Worktree；
- 未覆盖项、风险、回滚方式、Human Approver 和审批记录。

缺少目录边界、Demo、验收命令或 Human 审批时，任务不得进入 `READY`。

## 5. 验收标准写法

验收标准 MUST 可由第三方重复验证，并映射到任务清单。

不合格：“页面正常”“接口可用”“功能完整”。

合格：

1. 用户能创建一条 Knowledge 类型资产，刷新后数据仍存在。
2. 未授权用户执行编辑时被拒绝，且不泄露敏感详情。
3. 创建失败时显示明确业务错误和关联 ID，不产生部分持久化数据。
4. 自动化测试覆盖正常、异常和权限场景，并给出实际执行结果。
5. 能按 Demo 步骤完成从创建到详情查看的完整流程。

## 6. 会话启动前检查

Manager MUST 在启动包中确认或明确待核对项：

- 执行实例能读取目标仓库、项目规范、Task Order 和适用需求；
- 有独立工作目录，不与其他 Agent 共享写入；
- 能安装依赖、运行目标模块和执行指定测试；
- 已知基线提交、目标分支和集成方式；
- 能提交交付报告和真实证据；
- 对提交、推送、合并、发布等操作有明确授权，不因分配任务自动获得授权。

Manager 准备启动包和建议并行度；在 Human 审批 Task Order 后直接启动 Orca 驱动的执行 Agent，外部平台仍由 Human 按启动包手动启动。Task Order 的审批权（READY 门禁）始终在 Human。Orca worker 的执行平台、实例、Worktree 与分支在启动时确定，由 Manager 直接登记 Assignment；外部平台通道仍按现行流程，Human 启动独立会话后，执行 Agent 先反馈实际平台、实例、工作目录、基线和环境核对结果，Manager 再登记 Task Order 的 Assignment。未登记前不得把计划分工写成已启动事实。

## 7. 变更与关闭

范围、接口、权限、数据模型或验收标准变化时，Developer 提交变更说明，Manager 更新需求与 Task Order，Human 重新审批受影响内容。Developer 不得自行删项。

任务只有在交付报告、QA 报告、集成结果和 Human 最终验收齐全后才能进入 `.tasks/completed/`。移动任务目录时保留 Task ID 和链接，不复制出多个相互冲突的订单版本。
