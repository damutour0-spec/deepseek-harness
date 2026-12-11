# EAAGP-001：数字资产中心详细设计差分与实施切片

## 1. 基本信息

- Status：REVIEW（Architect 设计包已提交，待 Full-stack 可实施性评审和独立 QA）
- Priority：高
- Requirement IDs：REQ-AST-001～009；关联 REQ-SEC-001～003、REQ-SEC-008、REQ-RBR-001～003、REQ-UI-001～007
- Background：资产目录、草稿冻结、版本评估、依赖图谱、影响分析、Variant 和专项 Studio 已有实测能力，但详细设计覆盖度、全局资产租户隔离及部分跨域边界仍需逐项核对。
- Objective：形成“现状证据—需求差距—目标设计—实施切片—验收证据”的完整资产中心差分设计包，为后续 Full-stack 开发提供可审批任务。
- Human Approver / Approval Date：Human（项目所有者）/ 2026-11-06（会话回复“可以”，批准四份设计 Task Order）
- Manager / Integration Owner：Manager Agent
- Design Owner / Platform：Architect Agent A / Kimi Work coder（设计包已提交）
- Implementation Reviewer：Full-stack Developer A（数字资产中心）
- Independent Reviewer：QA / Reviewer Agent，待分配
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[完整代码与文档基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- Verification Entry：[可验证设计评审入口](./verification-guide.md)（时序、数据契约、界面预览、场景脚本）
- DESIGN-E0 Result：4/4 数据检查、8/8 核心场景 PASS；[实际报告](./scenario-validation-report.md)；生产实现测试 NOT RUN
- Branch / Worktree：`docs/EAAGP-001-asset-gap-design` / `.tmp/worktrees/EAAGP-001`（已创建）

## 2. 已确认基线与差分原则

已确认基线来自 `docs/项目归档-2026-11-04.md` 和开发计划：六个资产工作区、五类专项 Studio、AssetDraft 乐观锁、AssetVersion 不可变、精确依赖和技术评估已有实现及历史测试证据；Fleet／事件之外的资产与管理 API 不得宣称已完成全局租户隔离。

本任务不得把上述历史结果直接当作当前复验结果。Architect 必须读取代码和测试，按以下状态逐项分类：`已实现 / 部分实现 / 未实现 / 未复验 / 不适用`，并记录证据级别 E0–E3。

## 3. 差分范围

| 编号 | 必查差分 | 必须回答的问题 |
|---|---|---|
| D-AST-01 | 目录与详情 | REQ-AST-001 的筛选、版本、Variant、依赖、岗位、Artifact 和部署范围是否有真实 API／UI／权限证据 |
| D-AST-02 | 草稿与不可变版本 | revision、冻结、digest、deprecated、历史引用、并发与物理删除约束是否完整 |
| D-AST-03 | Tool／Schema／本体 | 精确 Schema 兼容方向、import 闭包、循环、sourcePath、URI、映射评审和 Tool 运行绑定是否覆盖 |
| D-AST-04 | Variant | 父版本固定、白名单、冲突、rebase、物化幂等和禁止直接部署是否覆盖 |
| D-AST-05 | 依赖与影响 | 硬／弱／派生关系、跨租户、反向影响、运行范围权限过滤和只读分析是否覆盖 |
| D-AST-06 | Studio 与候选资产 | 固定 Fixture、AI 建议、人工评审、脱敏和来源 TaskRun 是否被误当成真实外部质量证据 |
| D-AST-07 | 权限与审计 | 资产可见／编辑／冻结／废弃、跨租户共享、导出和敏感原文权限是否有实际 PEP |
| D-AST-08 | 控制台与证据 | 加载、空、失败、无权限、降级、异步、结构化 diff、图谱列表降级是否完整 |
| D-AST-09 | 共享实现边界 | `v1.ts`、`asset-production.ts`、导航、共享类型和 Migration 的修改责任与实施顺序是否可无冲突落地 |

知识检索和 ContextProvider 运行解析只记录接口差距，不在本任务重新设计；RolePackage 内部和 PackageRelease 状态机由 EAAGP-002 负责。

## 4. Demo Scenario（设计评审演示）

- 用户：Human、Manager、资产领域负责人、Full-stack Developer A、QA。
- 前置：差分矩阵、证据链接、目标设计和实施切片均已完成草案。
- 演示步骤：选择一条资产从草稿创建、冻结、Variant 物化、依赖影响、岗位引用到未授权访问的路径；从每个设计结论跳转到 Requirement ID、现状代码／测试和目标契约。
- 预期结果：评审者能够区分已验证能力与待建能力，确认差距没有遗漏，并将每个后续切片分配给唯一 Developer。
- 必须证明：不修改生产代码也能追溯设计依据；模拟证据不被升级为生产结论。

## 5. Task Checklist

- [x] 建立 REQ-AST-001～009 的 9/9 现状证据矩阵。
- [x] 形成按严重度、依赖和 Human 决策分类的 `gap-analysis.md`。
- [x] 完成 Architecture Design Package：对象、API、数据、状态、时序、权限、UI 和非功能。
- [x] 对跨模块变化形成默认 `proposed` 的 ADR／契约草案，编号由 Manager 统一分配。
- [x] 给出 `v1.ts` 等共享文件的实施协调方案，不借差分设计进行无关重构。
- [ ] 拆出可独立演示的 Full-stack 实施切片，每片包含 UI／API／DB／权限／测试／文档／Demo／回滚或不适用理由。
- [ ] 建立验收用例与 E0–E3 证据计划，覆盖正常、异常、越权、并发和持久化。
- [ ] 完成 Developer 可实施性评审、QA 独立评审、Manager 集成评审和 Human 最终验收。

## 6. 技术边界

- 主责读取：`governance/src/` 资产相关模块、`console/src/` 资产组件、`ontology/`、`mcp-connectors/`、`governance/db/`、相关测试和文档。
- 允许编写：本任务目录下的设计／矩阵／报告；经批准的 `docs/adr/` 与契约文档。
- 禁止修改：生产代码、数据库 Migration、运行配置、节点产物和其他领域任务文件。
- Dependencies：EAAGP-003 提供资产权限矩阵接口；EAAGP-002 提供岗位消费契约；跨域问题进入 Manager 联合评审。
- Environment：只读代码调查＋独立文档工作区；不依赖生产系统。

## 7. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 差分矩阵 | REQ-AST-001～009 9/9 均有状态、差距、代码／测试路径和证据级别 | QA 逐条反查 | `current-state-matrix.md` |
| AC-2 | 事实边界 | 已实现／未复验／未实现不混淆，历史测试未标成本轮执行 | 抽查结论与来源 | 证据清单、NOT RUN 项 |
| AC-3 | 目标设计 | 所有差距映射到目标设计、Human 决策或明确非范围 | 需求—设计追踪 | `architecture-design-package.md` |
| AC-4 | 核心不变量 | 不可变版本、精确依赖、Variant、Schema／本体和秘密边界均有设计与验收 | 场景评审、契约检查 | ADR／契约草案 |
| AC-5 | 权限审计 | 资产权限矩阵覆盖租户、对象、动作、撤权、导出和审计 | 允许／拒绝桌检 | 权限矩阵与时序 |
| AC-6 | 实施切片 | 每片可独立 Demo、唯一主责、完整技术层、依赖和回滚齐全 | Developer 可实施性评审 | `implementation-slices.md` |
| AC-7 | 验证与回滚 | 正常、异常、越权、并发、Migration 兼容和回滚有验证方法 | QA 独立评审 | `acceptance-plan.md` |
| AC-8 | 文档质量 | 新增相对链接有效，无冲突 ADR 编号和重复事实来源 | 链接检查、`git diff --check` | 设计交付报告 |

## 8. Deliverables 与验证命令

- `current-state-matrix.md`、`gap-analysis.md`、`architecture-design-package.md`。
- `implementation-slices.md`、`acceptance-plan.md`、必要 ADR／契约链接。
- `task-completion-report.md`、独立 `qa-review-report.md`、评审记录。
- 生产代码与 Migration：本任务不交付、不修改。

```powershell
git diff --check
# 纯设计任务不执行代码测试；npm test 在本任务标记 NOT RUN。
# 后续实施 Task Order 必须另行列出模块测试和根 npm test。
```

## 9. 风险、未覆盖项与回滚

- Known Risks：历史证据过期、目标设计与代码不一致、资产与 SEC／RBR 契约冲突、共享文件并行修改。
- Explicitly Out of Scope：实际编码、实机资产验收、知识运行链重构、Release 状态机实现。
- Evidence Limits：本任务只交付设计证据，不声明功能已实现或生产已验收。
- Rollback：撤销未批准设计文档和契约草案，保留评审记录；已接受 ADR 的替代必须新增 superseding ADR，不改写历史。

## 10. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-06 | BACKLOG | Manager Agent | 已建立差分 Task Order；待 Human 审批并固化基线 | 本文件 |
| 2026-11-06 | READY | Human / Manager Agent | Human 批准任务范围、Demo、验收和回滚；登记 Architect Agent A；执行平台与 Worktree 待启动前分配 | 会话回复“可以”；基线清单；architect-assignment.md |
| 2026-11-06 | ASSIGNED | Manager Agent | Human 确认启动第一批；已建立独立分支和 Worktree，指定 Kimi Work coder 执行 Architect Agent A | 会话第二次回复“可以”；git worktree list |
| 2026-11-06 | IN_PROGRESS | Manager Agent | 同步基线并启动只读差分调查与设计；不得修改生产代码 | 独立 Worktree；architect-assignment.md |
| 2026-11-06 | REVIEW | Manager Agent | Architect A 七份设计交付物已回收；设计清单已完成，待 Developer／QA／Human 评审 | task-completion-report.md；[Manager 集成审查](../manager-integration-review.md) |
| 2026-11-09 | REVIEW（实施已授权） | Human / Manager Agent | Human 按 M-4 对 EAAGP-001 Studio 编码合规化，另建实施 Task Order [EAAGP-101](../../approved/EAAGP-101-STUDIO-IMPL/task-order.md)；本设计任务仍保持 REVIEW，W00 跨域门禁未退出 | 本文件；EAAGP-101 task-order.md |
| 2026-11-10 | REVIEW（跨域门禁已关闭，待 Human 设计验收） | Manager Agent | 跨域 C-01～C-07 全部 PASS（DESIGN_ALIGNED，open=0）；Architect A 完成 R1–R5 返工（Action canonical 化、Principal／Decision、六段键、权威闭包、ShareGrant）；Manager 固化共享幂等向量并修正共享文件顺序。独立 QA、Human 目标设计验收、实施 Task Order 与生产实施仍未执行 | [跨域评审 §10](../cross-domain-joint-review.md)；[复用结果](../cross-domain-joint-review-results.json) |

## 追加注（TC-D3-ARC-01，2026-11-13，Architect）

> 只追加，不改上文任何原文（含头部 Status 行与 `[ ]` 标记）。依据：`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md:194-199`；差分正文：`.tasks/review/EAAGP-001/tc-d3-arc-01-v21-diff-2026-11-13.md`（DRAFT，待 SEC-03 定稿）。

- **头部状态更新（追加注）**：当前状态应读作“REVIEW（跨域门禁已关闭；v2.1 差分草案已提交，待 SEC-03 定稿与独立 QA）”。DESIGN-E0 当前为 4/4 数据检查、14/14 核心场景 PASS（2026-11-13 在只读副本复跑），上文 `:18` 的 8/8 为历史值。
- **checklist `:58` 实施切片**：设计交付物闭环 ✅。S1～S8 均含范围（UI/API/Service/DB/权限/测试/文档）、精确文件边界、Migration 顺序、Demo、依赖、回滚、完成判据（`implementation-slices.md:42-666`），唯一主责 Full-stack Developer A（`:10`），需求覆盖 9/9（`:678-690`）。Developer 可实施性评审（AC-6 验证方法）未发生，归 `:60`。v2.1 增量切片见差分 DRAFT-ARC-10，其 S3/Tool 部分待 SEC-03。
- **checklist `:59` 验收用例与 E0–E3**：设计交付物闭环 ✅。`acceptance-plan.md` 覆盖 E0～E3（`:12-17`）、正常（§3）、异常（§4）、越权（§5）、并发（§6）、持久化/Migration/回滚（§7）、退出条件（§12）。计划仍为 NOT RUN（`:6`），QA 独立评审（AC-7）归 `:60`。
- **checklist `:60` 分层评审**：未闭环 ❌。无 `qa-review-report.md`，Independent Reviewer 待分配（`:14`）。阻塞：TC-D3-QA-02、TC-D3-MGR-04、TC-D3-MGR-06。
- **v2.1 差分要点**：ADR-0009/0010 对资产中心有直接影响（交付元数据、Tool 执行模式）；已实现的 ReleaseManifest（`governance/src/asset-production.ts:244-443`）读取的资产字段在本设计包对象模型中未定义；MODEL 条目未实现也未设计。详见差分 §2～§4。
- 本注未提交（D-16）。§10 状态记录表的 11-13 状态行由 Manager 按 TC-D3-MGR-01 统一追加（单一状态真源），本注不代写。
