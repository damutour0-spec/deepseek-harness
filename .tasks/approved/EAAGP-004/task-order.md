# EAAGP-004：Enterprise Agent Marketplace 详细设计与差分实施路线

## 1. 基本信息

- Status：REVIEW／Manager-PASS（Architect D 返工完成；Manager 评审 P1=0、P2=0；待独立 QA、Human 验收与 W00 跨域门禁）
- Priority：中（依赖 EAAGP-001～003 契约输出）
- Requirement IDs：REQ-MKT-001～010；关联 REQ-AST-001～004、REQ-RBR-001～008、REQ-SEC-001～004、REQ-SEC-008、REQ-FLT-003～006、REQ-UI-001～007
- Background：Marketplace 是新增草案领域，当前基线检索未发现既有 Marketplace 模块；上架对象、生命周期、权限、获取／安装和升级均需先设计并获批准。
- Objective：形成 Marketplace 从真实岗位来源到上架、目录、详情、获取申请、审批、Assignment 集成、升级、撤权和下架的完整详细设计及差分实施路线。
- Human Approver / Approval Date：Human（项目所有者）/ 2026-11-06（会话回复“可以”，批准四份设计 Task Order）
- Manager / Integration Owner：Manager Agent
- Design Owner / Platform：Architect Agent D / 执行平台待新会话首轮登记（启动包已下发，实例未启动）
- Implementation Reviewer：Full-stack Developer D（Enterprise Agent Marketplace）
- Independent Reviewer：QA / Reviewer Agent，待分配
- Base Commit：`37e31c4f9e3adad7e056092a8fcace26cac3e10b`（2026-11-09 下发时 HEAD；新会话仍须核对实际 HEAD 和文档漂移）
- Documentation Baseline：[完整代码与文档基线清单](../FOUR-DOMAIN-DESIGN-BASELINE.json)
- Branch / Worktree：按新会话实际平台登记；Manager 本次不代创建。纯设计阶段只在 `.tasks/review/EAAGP-004/` 隔离写入，不自动获得 Git 写授权
- Session Launch Package：[EAAGP-004 独立会话详细设计启动包](../../review/EAAGP-004/SESSION-LAUNCH-PACKAGE.md)

## 2. 差分原则与启动前置

本任务是新增能力的“零到一详细设计＋对现有治理能力的复用差分”，不是对已有市场页面的简单补全。Architect 必须复核当前代码，区分：

1. 可直接复用的 AST／RBR／SEC／Fleet 能力；
2. 需要扩展但应保持权威来源不变的能力；
3. Marketplace 新增的 Listing、授权和申请事实；
4. 明确不在第一期的公开市场和任意代码分发能力。

启动前必须取得 EAAGP-001～003 的相关契约草案或评审结论。需求与 ADR 未批准前只能形成设计草案，不能开始生产代码。

## 3. 差分与设计范围

| 编号 | 必查设计项 | 必须回答的问题 |
|---|---|---|
| D-MKT-01 | 上架来源与对象 | 首期上架 RoleDefinition、RolePackage 还是受控投影；权威对象、精确版本和引用关系是什么 |
| D-MKT-02 | Listing 生命周期 | 草稿、评审、上架、驳回、下架、修订、职责分离和历史不可变如何设计 |
| D-MKT-03 | 元数据与附件 | 用途、场景、输入输出、owner、支持、许可、风险、截图的版本、脱敏和存储边界 |
| D-MKT-04 | 目录与详情 | 授权检索、隐藏条目防泄露、兼容／评估／digest／依赖的证据投影和失效展示 |
| D-MKT-05 | 获取／订阅／安装申请 | 术语和对象是否统一，申请人、租户、版本、环境、数据范围、payloadHash、幂等和状态如何设计 |
| D-MKT-06 | 审批与 Assignment | 如何复用 Release／审批／Assignment，申请受理、审批通过、部署中和实际 ready 如何区分 |
| D-MKT-07 | 权限与撤权 | 可见、申请、安装、执行如何独立授权，跨租户、撤权和历史事实如何处理 |
| D-MKT-08 | 版本升级与下架 | 新版本重新评估审批、禁止静默升级、下架限制新获取和保留历史如何设计 |
| D-MKT-09 | 审计与 UI | 上架／申请／审批／安装／升级／下架审计及所有页面通用状态如何覆盖 |
| D-MKT-10 | 共享实现与切片 | 新模块、共享导航／类型／Migration 入口和上游契约如何串行落地 |

## 4. Demo Scenario（设计评审演示）

发布方从合格 RolePackage 创建上架草稿，审核后由授权用户搜索并查看固定版本、digest、评估和风险；用户提交目标环境和数据范围的获取申请，经审批进入现有 Release／Assignment 流程。

随后走查四个反例：无权限用户搜索隐藏条目、审批后修改目标范围、新版本试图静默替换、条目下架后的历史安装查询。设计必须展示真实权威对象、拒绝点和审计，不允许用静态卡片或预设 ready 代替流程。

## 5. Task Checklist

- [ ] 复核 Marketplace 当前实现并建立 REQ-MKT-001～010 的 10/10 差分矩阵。
- [ ] 建立可复用能力、需扩展能力、新增对象和明确非范围清单。
- [ ] 完成 Listing／Revision／申请等候选对象、权威来源、状态机、API、数据、权限和审计设计。
- [ ] 完成上架、目录、详情、申请、审批、Assignment、升级、撤权和下架时序。
- [ ] 形成覆盖关键决策的默认 `proposed` ADR／契约草案，提交 Human 审批。
- [ ] 完成发布方／使用方控制台信息架构、页面通用状态和证据下钻设计。
- [ ] 拆分 Full-stack 实施切片，优先最小真实闭环并列明共享文件顺序。
- [ ] 完成 Developer、QA、Manager、相关领域主责和 Human 分层评审。

## 6. 技术边界

- 主责读取：MKT 需求、AST／RBR／SEC／Fleet／RUN／UI 契约、控制台和数据库现状、EAAGP-001～003 输出。
- 允许编写：本任务设计文件及经批准的 Marketplace ADR／契约。
- 禁止修改：生产代码、Migration、资产／岗位／Release／Assignment 权威数据、节点状态和其他任务文件。
- Dependencies：EAAGP-001 资产契约、EAAGP-002 岗位发布契约、EAAGP-003 权限矩阵；上游输出未形成时本任务保持依赖阻塞说明。
- Environment：只读调查＋独立设计文档，不执行真实安装或生产发布。

## 7. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 差分矩阵 | REQ-MKT-001～010 10/10 有复用／扩展／新增／非范围分类和依据 | QA 逐条反查 | `current-state-matrix.md` |
| AC-2 | 权威对象 | 上架、版本、申请和安装均引用真实治理对象，无第二套资产／Release | 对象关系评审 | 领域模型与来源表 |
| AC-3 | 生命周期 | Listing、申请、安装、升级、下架状态和非法流转完整 | 状态机与反例桌检 | 状态机文档 |
| AC-4 | 权限审计 | 可见／申请／安装／执行分离，撤权、跨租户和审计完整 | SEC 联合评审 | 权限矩阵与时序 |
| AC-5 | Release 集成 | 申请受理、审批、Assignment ready 分开，不直接写节点或伪造回执 | RBR／Fleet 时序评审 | 安装与升级时序 |
| AC-6 | UI 与证据 | 目录、详情、通用状态、评估失效和兼容未知均可解释 | 页面流程评审 | 信息架构与页面契约 |
| AC-7 | 实施切片 | 最小闭环优先，每片完整技术层、唯一主责、Demo、依赖和回滚齐全 | Developer 可实施性评审 | `implementation-slices.md` |
| AC-8 | 决策与文档 | 开放决策有 Human 结论或保持 proposed；链接有效、无未批准实施声明 | 链接检查、`git diff --check` | ADR、设计交付报告 |
| AC-9 | 可验证性交付 | 核心时序、JSON Schema 与一致示例、界面异常预览、场景脚本及实际结果齐全 | 执行 DESIGN-E0 并反查失败场景 | `verification-guide.md`、`scenario-validation-report.md` |

## 8. Deliverables 与验证命令

- `current-state-matrix.md`、`reuse-and-gap-analysis.md`、`architecture-design-package.md`、`cross-domain-contract-map.md`。
- `marketplace-state-machines.md`、`permission-matrix.md`、`action-contract-proposals.json`、`implementation-slices.md`、`acceptance-plan.md`。
- `verification-guide.md`、`sequence-diagrams.md`、`data-structures.md`、JSON Schema／示例、`ui-preview.md`／预览图、独立核心场景脚本及实际报告。
- ADR／契约、Human 决策清单、交付报告和后续独立跨域 QA 评审记录。
- DESIGN-E0 使用本任务独立 runner，至少覆盖四项 Schema／语义检查和 MKT-01～18；具体标准见启动包。
- 生产代码、Migration、真实上架和安装：不在本任务范围。

```powershell
python .tasks/review/EAAGP-004/validation/run_validation.py
python .tasks/review/check-design-document-links.py
git diff --check -- .tasks/review/EAAGP-004
# 纯设计任务：npm test 标记 NOT RUN。
# 后续实施必须另列真实持久化、权限、审批、Assignment、浏览器和根 npm test。
```

## 9. 风险、未覆盖项与回滚

- Known Risks：上架对象不明确、复制权威数据、权限语义混乱、安装状态伪造、上游契约未稳定。
- Explicitly Out of Scope：公开互联网市场、计费分账、任意代码上传执行、实际生产安装、静默自动升级。
- Evidence Limits：本任务只形成新增领域设计，不声明 Marketplace 已有实现或已通过验收。
- Rollback：撤回未批准设计，保留 Human 决策和评审记录；上游 ADR 变化时重新评估受影响设计。

## 10. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-06 | BACKLOG | Manager Agent | 已建立设计 Task Order；待 Human 审批及 EAAGP-001～003 契约输出 | 本文件 |
| 2026-11-06 | READY | Human / Manager Agent | Human 批准任务范围、Demo、验收和回滚；登记 Architect Agent D；执行平台与 Worktree 待启动前分配，上游契约依赖保持不变 | 会话回复“可以”；基线清单；architect-assignment.md |
| 2026-11-09 | READY／待 Human 启动 | Manager Agent | 已下发独立会话启动包、完整交付标准和 18 个 DESIGN-E0 风险场景；上游草案／评审结论已具备，C-01、C-02、C-04～C-06 未关闭，最终验收与实施继续阻塞 | [SESSION-LAUNCH-PACKAGE.md](../../review/EAAGP-004/SESSION-LAUNCH-PACKAGE.md) |
| 2026-11-09 | REVIEW／CHANGES_REQUIRED | Manager Agent | 已回收 Architect D 设计包并独立复跑；原脚本 4/4、18/18 PASS 但断言充分性不足，Manager 评审 P1=11、P2=1；须全包返工，不启动独立 QA 或实施 | [Manager 设计评审](../../review/EAAGP-004/manager-design-acceptance.md)、[结构化结果](../../review/EAAGP-004/manager-design-acceptance-results.json) |
| 2026-11-09 | REVIEW／Manager-PASS（待独立 QA） | Manager Agent | Architect D 已完成全包返工；Manager 复跑检查 PASS P1=0、P2=0（返工真实性已核验）；已重登记基线 HEAD 并建立独立 QA 分工卡。独立 QA、Human 验收、W00 跨域（C-01/C-02/C-04/C-05/C-06）、H-SEC-02 四项参数与生产实施授权仍未关闭 | [Manager 设计评审](../../review/EAAGP-004/manager-design-acceptance.md)、[QA 分工卡](../../review/EAAGP-004/qa-assignment.md) |
| 2026-12-04 | SUPERSEDED | Manager／DSH | 按 Human D5 与 EAAGP-004-v2 取代关系归档：不删除、不改写本单及设计包，不再分配或作为实施依据；v1 历史事实保留。 | [SUPERSEDED.md](../../review/EAAGP-004/SUPERSEDED.md)；[v2 decision-log](../../review/EAAGP-004-v2/decision-log.md) |
