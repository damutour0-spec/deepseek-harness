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

## 当前有效状态（2026-11-14，TC-P1-CLOSE-ARC-01）

> 只追加，不改上文任何原行（含第 5 行 Status、第 18 行、第 58–60 行 `[ ]` 标记和第 103–113 行状态表）。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8），基线 HEAD `1fa4a3f`。本节不是 §10 状态表的状态行（状态行由 Manager 按 TC-D3-MGR-01 追加，`../eaagp-001-003-audit-retro-2026-11-13.md:113-117`），不标 ACCEPTED／FROZEN。

### 1. 被取代的旧行与以哪条为准

| 旧行 | 原文要点 | 被哪条更晚记录取代 | 以哪条为准 |
|---|---|---|---|
| 第 5 行 | 「REVIEW（Architect 设计包已提交，待 Full-stack 可实施性评审和独立 QA）」 | 第 113 行（2026-11-10 状态行「REVIEW（跨域门禁已关闭，待 Human 设计验收）」）；`../cross-domain-joint-review.md:216-232`「Architect A 五项跨域返工复审」 | 第 113 行。该行没有写可实施性评审，但第 60 行「Developer 可实施性评审」仍未完成，所以第 5 行所列的「可实施性评审、独立 QA」两项仍然有效。 |
| 第 18 行 | DESIGN-E0「4/4 数据检查、8/8 核心场景 PASS」 | `./scenario-validation-report.md:8`「场景结果：14/14 PASS」（工作区，未提交，执行时间 2026-11-12T10:30:21+08:00） | 14/14。2026-11-14 在 box 只读副本复跑 `run_validation.py --domain all`，结果为 `schema=4/4 scenarios=14/14 overall=PASS`（DESIGN-E0，不是实现验收）。 |
| 第 112 行 | 「REVIEW（实施已授权）」（EAAGP-101） | 第 113 行 | 第 113 行。EAAGP-101 实施授权不等于本设计任务验收。 |
| 第 113 行 | 2026-11-10 状态行 | 无更晚的状态行 | 现行状态行。另依 `../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:410`（li 23:20 范围）：EAAGP-001～003 本次不冻结，仍为 REVIEW／DRAFT，待独立 QA 与 Human 验收。 |
| 第 119 行 | TC-D3-ARC-01 追加注中的「头部状态更新」 | — | 该注未提交（见第 3 节），只作参考；现行状态以第 113 行和本节为准。 |

### 2. 当前仍缺

- 独立 QA：没有 `./qa-review-report.md`；TC-D3-QA-02 未开始（`../eaagp-001-003-audit-retro-2026-11-13.md:231-235`）。
- Developer 可实施性评审：第 60 行仍为 `[ ]`；第 58–59 行 `[ ]` 的设计交付物核对见第 120–121 行（未提交注）。
- 001 待决政策签批卡（TC-D3-MGR-04，审计复盘第 225–229 行）：未产出（决策日志第 408 行「本条不含 TC-D3-MGR-04」）。
- Human 目标设计验收（TC-D3-MGR-06，审计复盘第 243–247 行）：未进行。验收清单见 `../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`（只列判断点，不代 li 勾选）。

### 3. TC-D3-ARC-01 未提交材料是否纳入本次验收基线（建议，是否纳入由 Manager／li 决定）

- **提交状态（2026-11-14 核实）**：`./tc-d3-arc-01-v21-diff-2026-11-13.md` 未跟踪（`git status` 为 `??`，`git log` 无记录）；本文件第 114–124 行「追加注（TC-D3-ARC-01）」未提交（`git diff` +11 行）。
- **依赖现状**：差分第 5 行写「待 SEC-03 定稿」「仓库内无产出」，此句已过时。SEC-03 已有产出 `../EAAGP-003/sec-03-reconcile-2026-11-13.md`（第 3 行「Manager 2026-11-13 17:19（UTC+8）裁定，属实施口径」，提交 `611a0b8` 及其后）。但 SEC-03 对账文档和 `../EAAGP-003/action-registry.json` 中检索不到 `manifest`，所以差分里标【待 SEC-03】的几项仍然开放：manifest 签发／读取／校验的 canonical Action（差分第 89 行）、DRAFT-ARC-05 Tool 字段与风险词表（第 100 行）、DRAFT-ARC-10 的 S3 部分（第 105 行）。另外，差分行号取自 2026-11-13 15:20 快照（第 9 行），`governance/src/asset-production.ts` 至今仍是未提交修改，行号可能漂移。
- **建议**：纳入本次验收基线，身份是「v2.1 差分草案（DRAFT）」，不是设计包正文，也不作为 ACCEPTED 依据。理由：① TC-D3-QA-02 依赖 TC-D3-ARC-01（审计复盘第 235 行）；② 审计复盘把「未吸收平台 v2.1」列为 001 NOT READY 的缺口②（第 36 行），不纳入的话 li 验收时看不到这部分差距。前提：先随 QA-02 做独立 QA；纳入前由 Architect 追加注，更新「SEC-03 未产出」的过时表述并逐项标明仍开放的条目；提交需 li 单独授权（D-16）。

## 更新注（2026-11-14，TC-P1-CLOSE-ARC-01 第二轮）

> 只追加，不改上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8），基线 HEAD `1fa4a3f`。下文「Manager 2026-11-14 00:22 处理意见」是 Manager 转述，不是 li 已确认。

1. **过时表述（原行不改，以本注为准）**：
   - 第 117 行「差分正文：……（DRAFT，待 SEC-03 定稿）」、第 119 行「待 SEC-03 定稿与独立 QA」、第 120 行「v2.1 增量切片见差分 DRAFT-ARC-10，其 S3/Tool 部分待 SEC-03」：SEC-03 已有产出 `../EAAGP-003/sec-03-reconcile-2026-11-13.md`（首次提交 `21591e0`，2026-11-13 18:26:11，UTC+8；第 3 行「Manager 2026-11-13 17:19（UTC+8）裁定，属实施口径」），但其中检索 `manifest` 为 0 处，所以差分第 89 行、DRAFT-ARC-05（差分第 100 行）、DRAFT-ARC-10 的 S3 部分（差分第 105 行）仍然开放。详见差分文件末尾「更新注（2026-11-14，TC-P1-CLOSE-ARC-01 第二轮）」。
   - 第 150 行「提交 `611a0b8` 及其后」**有误**：`sec-03-reconcile-2026-11-13.md` 的首次提交是 `21591e0`，之后是 `2689d49`、`dd1cbb4`、`65d2f6f`（`git log --diff-filter=A` 核实）。同一行其余内容（第 3 行出处、检索不到 `manifest`、三项仍开放）不变。
   - 第 122 行、第 144 行的「TC-D3-MGR-04」：按 Manager 2026-11-14 00:22 处理意见，MGR-04 签批卡以 `../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md` 代替。
2. **纳入基线（更新第 147 行标题中的「是否纳入由 Manager／li 决定」和第 151 行「建议」）**：按 Manager 2026-11-14 00:22 处理意见，TC-D3-ARC-01 差分以 DRAFT 身份纳入 001 验收基线，仍待独立 QA（TC-D3-QA-02）与 li 验收。本文件第 115–124 行的 TC-D3-ARC-01 追加注随之作为参考材料纳入。二者都未提交，提交须 li 单独授权（D-16）。

## 更正注（2026-11-14，TC-P1-CLOSE-ARC-02）：00:22 意见的引用

> 只追加，不改写上文任何原行。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。

1. **涉及的行**：:155（第二轮更新注说明行）、:160（MGR-04 签批卡以验收包代替）、:161（TC-D3-ARC-01 差分以 DRAFT 身份纳入基线）都引用「Manager 2026-11-14 00:22 处理意见」。这三处都不涉及离线判定，Manager 2026-11-14 01:47 更正（TC-P1-CLOSE-ARC-02，Manager 转述，不是 li 确认）不改变其含义。
2. **补充**：另：决策日志中检索不到 00:22 意见的书面记录（`.tasks/review/EAAGP-003/qa-review-report.md:133`；`.tasks/review/EAAGP-001/qa-review-report.md:77` 条件 (b)），凡引用 00:22 意见的地方，仍只是 Manager 转述，待 Manager 补登或 li 确认。

---

## Dev 可实施性评审（2026-11-16，Full-stack Developer Agent）

> 只追加，不改上文任何原行（含第 5 行 Status、第 58–60 行 `[ ]` 标记）。评审文件：[EAAGP-001／002／003 三包 Full-stack 可实施性评审](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md)。性质：只读评审 + 文档，未改生产代码、未改 Migration、未 commit。`npm test` 与 DESIGN-E0 复跑均 **NOT RUN**（理由见评审文件 §9）。

- **Dev 部分结论**：**有条件可实施**（8 个切片均需先修订设计或基线：S1／S2 是架构级边界问题，S3～S8 以 rebase + Action 补登为主）。本追加注只关闭第 60 行中「Developer 可实施性评审」这一项；**QA 独立评审、Manager 集成评审、Human 最终验收仍未完成**，第 60 行整体不得据本注勾选。
- [x] Developer 可实施性评审（仅 Dev 部分；QA／Manager／Human 见原第 60 行，仍开放）
- **P0（阻断，实施前必须改设计）**：
  1. S1 在 `governance/src/v1.ts` 「新增 `/assets`、`/assets/:id`、`/assets/:id/versions`」不可按原文实施：无前缀路由与 `governance/src/assets.ts` 的 `/assets` 同名（`assets.ts:22,36,50`，注册于 `index.ts:116`，早于 `registerV1` 的 `index.ts:136`），Fastify 启动即冲突；若读作 `/api/v1/assets` 则与 `v1.ts` 现有三条路由重复。替代见 U-01。
  2. S2 「通用幂等」新建 `IdempotencyRecord` 会替换 `v1.ts` 中对**全部 POST** 生效的 `request_idempotency` 钩子（`migration-v31.sql:103`），属 SEC／MKT／DELIV／RUN 全平台行为变更。替代见 U-02（建议由 003 按 SEC-ADR-09 统一迁移，001 只适配资产前缀）。
- **P1 要点**：全部 `.ts` Migration 不可执行（runner `migrate-up.mjs` 只读 `.sql` 且按 `;` 切分，见 U-03）；测试路径 `src/**/__tests__/*.test.ts` 不被 `governance/test/*.test.mjs` runner 收集（U-04）；DB 触发器 + 最小权限角色当前无基础设施（U-05）；S3／S4／S5／S8 的 5 组新表与 `connector_*`／`ontology_term_mappings`／`schema_import_runs`／`studio_*`／`skill_regression_fixtures` 重复（U-06）；S8 缺 TaskRun 内容与来源撤权接口（U-11）。
- **契约硬矛盾（实施前必须修正）**：版本 ID 三套前缀（`av_`／`aver_`／代码实际 `assetId@version`）、`version` integer vs semver TEXT、`lifecycleStatus` 大小写、`^tenant_`／`^asset_` vs Demo 的 `tenant-A`／`asset-A`、`canonicalKind` 枚举缺 `knowledge` 等 4 类、`variant.kind` 与「Tool 派生」用例互斥；另 S1／S2／S3／S7／S8 引用了注册表里不存在的动作（`readMetadata`／`readEvaluation`／`readEndpoint`／`readSecretRef`／`highRiskApprove`／`readRuntimeReference`／`readSourceTaskRun`／`attachEvidence`），PEP fail-closed 下会直接 403。详见评审文件 §3.4（C-1～C-10）。
- **基线风险（P0 根因）**：设计基线 `22c4d795` 至今 **86 个提交**、共享 Migration 由 22 增至 37；`schema-studio.ts`／`ontology-studio.ts`／`tool-studio.ts`／`connector-studio.ts`／`migration-v31-studio-backends.sql` 在基线时**不存在**、现已实现，故 S2／S6／S7 主干与 S3／S4／S5 表／路由已部分落地。实施 Task Order 发出前须按评审文件 §2 补「rebase 记录」，逐切片区分「已有／增量」。
- **跨包待裁定**：`share_grant` 表与 EAAGP-003 S1 争用同一张表（建议 003 单写者、001 只读）；Principal／Decision 字段集与 003 不一致（5 vs 12）。见评审文件 §6 X-1、X-3。

## REBASE-001-003 注记（2026-12-04）

> 只追加。不改写上文 Status 与 FROZEN 原文。2026-11-17 冻结记录已把 Dev 4 P0 排除在冻结范围外；HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 下该排除仍然有效。

实施输入是 `implementation-slices.md` §15 与 `.tasks/in-progress/REBASE-001-003/rebase-evidence.md`。`share_grant` 的当前唯一写入点是 `assets/share-grant-service.ts`，禁止再造一张共享表。Principal/Decision 以 003 的 12 字段为准，5 字段只是投影。本注记停在 REBASED，不批准实施。A-4 仍为 OPEN。
