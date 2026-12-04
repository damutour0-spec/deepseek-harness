# EAAGP-002：岗位和发布中心详细设计差分与实施切片

## 1. 基本信息

- Status：REVIEW（Architect 设计包已提交，待 Full-stack 可实施性评审和独立 QA）
- Priority：高
- Requirement IDs：REQ-RBR-001～008；关联 REQ-AST-002～004、REQ-SEC-002～004、REQ-SEC-006～008、REQ-FLT-003～006、REQ-RUN-002～005、REQ-EVA-002～005
- Background：精确资产岗位包、DSH 构建、Artifact digest、技术评估、签名 Release、Assignment 收敛已有实测证据；审批强制绑定离线评估、多节点分批发布和完整灰度／回滚仍未全部收口。
- Objective：形成岗位和发布中心逐项差分、目标契约、状态机、失败路径和实施切片，确保后续开发不绕过 digest、评估、审批和 Assignment。
- Human Approver / Approval Date：Human（项目所有者）/ 2026-11-06（会话回复“可以”，批准四份设计 Task Order）
- Manager / Integration Owner：Manager Agent
- Design Owner / Platform：Architect Agent B / Kimi Work coder（设计包已提交）
- Implementation Reviewer：Full-stack Developer B（岗位和发布中心）
- Independent Reviewer：QA / Reviewer Agent，待分配
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[完整代码与文档基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- Verification Entry：[可验证设计评审入口](./verification-guide.md)（时序、数据契约、界面预览、场景脚本）
- DESIGN-E0 Result：4/4 数据检查、9/9 核心场景 PASS；[实际报告](./scenario-validation-report.md)；生产实现测试 NOT RUN
- Branch / Worktree：`docs/EAAGP-002-role-release-gap-design` / `.tmp/worktrees/EAAGP-002`（已创建）

## 2. 已确认基线与差分原则

最新归档记录了 RolePackage 精确资产、Artifact 技术评估、Ed25519 签名、Assignment 真实收敛和 TaskRun 固定执行事实；同时明确审批强制绑定离线评估、多节点分批发布、长期在线和部分故障演练未收口。

Architect 必须逐条核对 REQ-RBR-001～008，不能把“已有真实发布证据”扩展为详细设计全部完成，也不能把短期或单节点结果扩展为多节点、长期或生产证明。

## 3. 差分范围

| 编号 | 必查差分 | 必须回答的问题 |
|---|---|---|
| D-RBR-01 | RoleDefinition／RolePackage | revision、输入输出、编排、策略、知识快照、依赖闭包、packageDigest 和不可变性是否完整 |
| D-RBR-02 | Compiler／Artifact | 兼容矩阵、规范化、Tool 运行绑定、秘密扫描、重复构建、对象存储和完整 digest 是否覆盖 |
| D-RBR-03 | 评估与 Gate | 最终 Artifact 绑定、dataset／gate／runtime 版本、失效、安全硬门禁和业务质量证据边界是否清晰 |
| D-RBR-04 | 审批与签名 | payloadHash、职责分离、范围、过期、拒绝、签名轮换和审批强制绑定评估是否有差距 |
| D-RBR-05 | Release 状态机 | ReleaseWorkflow 与 PackageRelease 状态分离、非法流转、暂停恢复、revision 和并发是否完整 |
| D-RBR-06 | 灰度与在线门禁 | 节点／工厂／岗位／标签／比例、批次、成功失败范围、样本不足和继续条件是否实现 |
| D-RBR-07 | 回滚与补偿 | 回滚 Release、rollbackOfReleaseId、SUPERSEDED、运行中 TaskRun、旧版兼容和业务补偿边界是否覆盖 |
| D-RBR-08 | Assignment／Runtime | Assignment ready、Observed digest、能力、原子激活、失败保留旧版和多 Artifact 限制是否正确集成 |
| D-RBR-09 | UI／共享边界 | digest、失效审批、Desired/Observed、回执、共享 `v1.ts`／`approvals.ts`／`fleet-v1.ts` 的实施顺序 |

## 4. Demo Scenario（设计评审演示）

选择一个岗位包，从 RoleDefinition 编辑开始，走查固定依赖、构建、评估、审批、灰度、暂停、失败和回滚。评审者必须能从每个状态跳转查看权威对象、digest、所需证据和失败行为，并明确指出运行中 TaskRun 与外部业务写入不受配置回滚影响。

另走查“审批后修改 Artifact／扩大范围”和“部分实例灰度失败”两个反例，设计必须显示旧审批失效和下一批阻断，而非只展示成功路径。

## 5. Task Checklist

- [x] 建立 REQ-RBR-001～008 的 8/8 现状证据矩阵。
- [x] 形成差距清单，单列审批绑定、多节点灰度、回滚和实机证据缺口。
- [x] 完成对象、API、数据、状态机、时序、权限、UI、非功能和 Migration 设计。
- [x] 形成默认 `proposed` 的 ADR／契约草案，明确 `v1.ts` 等共享边界。
- [x] 设计审批失效、签名篡改、重复命令、并发和部分批次失败场景。
- [x] 拆分 Full-stack 实施切片，明确 AST／SEC／Fleet／Runtime 依赖和唯一主责。
- [x] 给出 E0–E3 验证、Demo、回滚和外部业务补偿证据计划。
- [ ] 完成 Developer、QA、Manager 和 Human 分层评审。

## 6. 技术边界

- 主责读取：岗位、构建、评估、审批、签名、Release、Fleet／Assignment、TaskRun、控制台组件、Migration 和测试。
- 允许编写：本任务设计文件及经批准的 ADR／契约。
- 禁止修改：生产代码、Migration、节点 Artifact、签名配置、运行状态和其他任务文件。
- Dependencies：EAAGP-001 提供资产契约；EAAGP-003 提供审批身份与权限矩阵；Fleet／Runtime 主责提供实机能力边界。
- Environment：只读调查＋独立设计文档，不执行生产发布。

## 7. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 差分矩阵 | REQ-RBR-001～008 8/8 有状态、证据、差距和目标映射 | QA 逐条反查 | `current-state-matrix.md` |
| AC-2 | 构建与 digest | 精确依赖、确定性构建、Tool 绑定和 digest 失效规则完整 | 契约／场景评审 | 目标构建时序 |
| AC-3 | 评估审批 | Artifact 变化、范围变化、过期和职责分离均使审批按设计处理 | 反例桌检 | 审批状态与 payload 设计 |
| AC-4 | Release 状态机 | 合法／非法流转、暂停恢复、灰度失败、并发和回滚完整 | 状态覆盖检查 | 状态机与迁移计划 |
| AC-5 | Assignment／TaskRun | 实例与 Assignment ready 区分，运行中 TaskRun 版本保持 | 跨域时序评审 | Assignment／回滚时序 |
| AC-6 | 安全与证据 | 签名、秘密、审批身份和证据级别无越级声明 | SEC／QA 联合评审 | 权限矩阵与证据计划 |
| AC-7 | 实施切片 | 每片含完整技术层、Demo、依赖、唯一主责和回滚 | Developer 可实施性评审 | `implementation-slices.md` |
| AC-8 | 文档质量 | 链接有效、ADR 默认 proposed、共享文件顺序明确 | 链接检查、`git diff --check` | 设计交付报告 |

## 8. Deliverables 与验证命令

- `current-state-matrix.md`、`gap-analysis.md`、`architecture-design-package.md`。
- `release-state-machine.md`、`implementation-slices.md`、`acceptance-plan.md`。
- ADR／契约链接、交付报告、QA 和跨域评审记录。
- 生产代码、Migration 和实际发布：不在本任务范围。

```powershell
git diff --check
# 纯设计任务：npm test 标记 NOT RUN。
# 后续实现任务必须增加编译、状态机、签名、权限、集成和根 npm test。
```

## 9. 风险、未覆盖项与回滚

- Known Risks：把单节点证据扩展为多节点、审批与评估版本错位、共享状态机冲突、回滚误述业务补偿。
- Explicitly Out of Scope：真实生产发布、企业审批外部联调、长期 soak、实际节点代码修改。
- Evidence Limits：设计包不证明灰度、回滚或生产发布已经实现。
- Rollback：撤回未批准草案并保留评审事实；后续 ADR 替代走新决策。

## 10. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-06 | BACKLOG | Manager Agent | 已建立差分 Task Order；待 Human 审批并固化基线 | 本文件 |
| 2026-11-06 | READY | Human / Manager Agent | Human 批准任务范围、Demo、验收和回滚；登记 Architect Agent B；执行平台与 Worktree 待启动前分配 | 会话回复“可以”；基线清单；architect-assignment.md |
| 2026-11-06 | ASSIGNED | Manager Agent | Human 确认启动第一批；已建立独立分支和 Worktree，指定 Kimi Work coder 执行 Architect Agent B | 会话第二次回复“可以”；git worktree list |
| 2026-11-06 | IN_PROGRESS | Manager Agent | 同步基线并启动只读差分调查与设计；不得修改生产代码 | 独立 Worktree；architect-assignment.md |
| 2026-11-06 | REVIEW | Manager Agent | Architect B 八份设计交付物已回收；设计清单已完成，待 Developer／QA／Human 评审 | task-completion-report.md；[Manager 集成审查](../manager-integration-review.md) |
| 2026-11-10 | REVIEW（跨域门禁已关闭，待 Human 设计验收） | Manager Agent | 跨域 C-01～C-07 全部 PASS（DESIGN_ALIGNED，open=0）；独立 QA、Human 目标设计验收、实施 Task Order 与生产实施仍未执行 | [跨域评审 §10](../cross-domain-joint-review.md) |

## 当前有效状态（2026-11-14，TC-P1-CLOSE-ARC-01）

> 只追加，不改上文任何原行（含第 5 行 Status、第 18 行、第 56 行 `[ ]` 标记和第 101–108 行状态表）。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8），基线 HEAD `1fa4a3f`。本节不是 §10 状态表的状态行（状态行由 Manager 按 TC-D3-MGR-01 追加，`../eaagp-001-003-audit-retro-2026-11-13.md:113-117`），不标 ACCEPTED／FROZEN。

### 1. 被取代的旧行与以哪条为准

| 旧行 | 原文要点 | 被哪条更晚记录取代 | 以哪条为准 |
|---|---|---|---|
| 第 5 行 | 「REVIEW（Architect 设计包已提交，待 Full-stack 可实施性评审和独立 QA）」 | 第 108 行（2026-11-10 状态行「REVIEW（跨域门禁已关闭，待 Human 设计验收）」）；`../cross-domain-joint-review.md:216-232` | 第 108 行。第 56 行「Developer、QA、Manager 和 Human 分层评审」仍未完成，所以第 5 行所列的「可实施性评审、独立 QA」两项仍然有效。 |
| 第 18 行 | DESIGN-E0「4/4 数据检查、9/9 核心场景 PASS」 | `./scenario-validation-report.md:8`「场景结果：13/13 PASS」（工作区，未提交，执行时间 2026-11-12T10:30:21+08:00） | 13/13。2026-11-14 在 box 只读副本复跑，结果为 `schema=4/4 scenarios=13/13 overall=PASS`（DESIGN-E0）。 |
| 第 108 行 | 2026-11-10 状态行 | 无更晚的状态行 | 现行状态行。另依 `../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:410`（li 23:20 范围）：EAAGP-001～003 本次不冻结，仍为 REVIEW／DRAFT，待独立 QA 与 Human 验收。 |
| `./adr-contract-drafts.md:7-11` | C-01／02／03／05／06「OPEN／BLOCKED」 | 同文件第 22–33 行「勘误注（TC-D3-ARC-02）」（未提交）；`../cross-domain-joint-review.md:223`「C-01～C-07 全部 PASS」 | `cross-domain-joint-review.md:223`。PASS 只是 DESIGN_ALIGNED（`:232`）。 |

### 2. 当前仍缺

- 独立 QA：没有 `./qa-review-report.md`；TC-D3-QA-02 未开始（审计复盘第 231–235 行）。
- Developer 可实施性评审：第 56 行仍为 `[ ]`。
- 002 待决政策签批卡（TC-D3-MGR-04，审计复盘第 225–229 行）：未产出（决策日志第 408 行）。`./gap-analysis.md:133-141` 的 7 项和 `./adr-contract-drafts.md:16` 的 `PENDING_HUMAN_DECISION` 仍未决。
- Human 目标设计验收（TC-D3-MGR-06）：未进行。验收清单见 `../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`。

### 3. TC-D3-ARC-02 未提交材料是否纳入本次验收基线（建议，是否纳入由 Manager／li 决定）

- **提交状态（2026-11-14 核实）**：`./tc-d3-arc-02-v21-diff-2026-11-13.md` 未跟踪（`??`）；`./adr-contract-drafts.md` 第 22–33 行勘误注未提交（`git diff` +13 行）。
- **依赖现状**：TC-D3-AST-01 仍未完成。`./data-contracts.schema.json:1831` 的 action pattern 仍为 `^(ast|rbr|sec|mkt|fleet|run|kcx)\.…`，`../validation/ast_scenarios.py:13` 的 `CANONICAL_PATTERN` 也不含 `dsh`（2026-11-14 工作区核实）。因此差分里的 DRAFT-ARC-203 与 R-4（差分第 88、94、114 行）仍开放。R-1／R-2 是实现问题（`governance/src/asset-production.ts:247,281-285`），需 Manager 另开实现卡（差分第 93、116 行）。
- **建议**：
  - 勘误注纳入基线：它只是事实勘误，依据可复核（`../cross-domain-joint-review.md:31`、`:216-230`；`../cross-domain-joint-review-results.json`）。
  - 差分纳入本次验收基线，身份是「v2.1 差分草案（DRAFT）」，不是设计包正文，也不作为 ACCEPTED 依据。理由：TC-D3-QA-02 依赖 TC-D3-ARC-02（审计复盘第 235 行）；审计复盘把「未吸收 v2.1」「`dsh` 域缺失」列为 002 NOT READY 缺口（第 50 行）。
  - 前提：DRAFT-ARC-203／R-4 标为「待 AST-01」开放项；先随 QA-02 做独立 QA；提交需 li 单独授权（D-16）。

---

## Dev 可实施性评审（2026-11-16，Full-stack Developer Agent）

> 只追加，不改上文任何原行（含第 5 行 Status、第 56 行 `[ ]` 标记、第 133 行「依赖现状」）。评审文件：[EAAGP-001／002／003 三包 Full-stack 可实施性评审](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md)。性质：只读评审 + 文档，未改生产代码、未改 Migration、未 commit。`npm test` 与 DESIGN-E0 复跑均 **NOT RUN**（理由见评审文件 §9）。

- **Dev 部分结论**：**有条件可实施，当前 0 个切片可开工**。S0～S5 在 `implementation-slices.md:46,83,120,157,195,232` 各重复一次「C-06 是硬前置」；在 C-06 与 AST 闭包契约未接受前没有任何可交付切片。本追加注只关闭第 56 行中「Developer 可实施性评审」这一项；**QA、Manager、Human 分层评审仍未完成**，第 56 行整体不得据本注勾选。
- [x] Developer 可实施性评审（仅 Dev 部分；QA／Manager／Human 见原第 56 行，仍开放）
- **P0-1（阻断）**：`implementation-slices.md:259` 把「SEC 审批权威」的共享文件指向 **`governance/src/approvals.ts`**。该文件仅 50 行，是 M3-1 移动审批遗留（`approval` 表、`BIGSERIAL id`、`/approvals` 三条路由），与 SEC 审批无关；真实 SEC 审批权威是 `governance/src/sec-approvals.ts`（7 条路由、`approvals`／`approval_decisions`／`approval_nonce`）+ `sec-approval-kinds.ts`。按原文实施会改错文件并形成第二套审批事实源。替代见评审文件 U-07。
- **P1 要点**：`role_package` 目标结构（`frozenPayload` 单 JSONB + `tenantId`／`roleDefinitionRevision`／`frozen`）与现状散列列差异大且被 `build_artifact`／`role_package_assets`／`impact()` 直接读取，须补 legacy 反算映射；`package_release` 目标契约字段现状表一个都没有，且 `v1.ts` 内 `RELEASE_TRANSITIONS` 与设计状态机不一致，须明确「状态机迁入 `role-release.ts`、`v1.ts` 只转发」；跨包名称 `resolveRoleClosure` 在 EAAGP-001 与代码中均为 0 次出现（001 对应能力叫「组包前置检查／batch-consume-check」），须统一命名；002 与 003 各自维护一套**逐字段相同**的 SEC 审批 schema（`secApprovalRequest`／`secApprovalDecision`／`actionExecution`），当前一致但是双份事实源，建议 002 改为引用 003。
- **基线风险（P0 根因）**：设计基线 `22c4d795` 至今 **86 个提交**、共享 Migration 22→37；T4-ASSET 已交付 ReleaseManifest／content addressing／评估绑定，T4-DELIV 已交付 SessionManifest／Lease／ReadyEvidence，T4-SEC 已交付审批与撤销。实施 Task Order 发出前须补「rebase 记录」，逐切片区分「已有／增量」。
- **第 133 行「依赖现状」的事实更新（不改原行，以本注为准）**：`./data-contracts.schema.json:1831` 的 action pattern 现为 `^(ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.`，`../validation/ast_scenarios.py:13` 的 `CANONICAL_PATTERN` 也已含 `dsh`（2026-11-16 工作区核实）。即 DRAFT-ARC-203／R-4 的「schema／模式缺 `dsh`」这一半已关闭；R-1／R-2 仍为实现问题，仍需 Manager 另开实现卡。
- **跨包待裁定**：`secApprovalRequest`／`actionExecution` 双份权威（X-2）、`resolveRoleClosure` 命名（X-4）、Principal 字段集（X-3）。见评审文件 §6。

## REBASE-001-003 注记（2026-12-04）

> 只追加。不改写上文。2026-11-17 冻结范围不含 Dev 4 P0；该排除在 HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 仍然有效。

`implementation-slices.md` §12 与 `.tasks/in-progress/REBASE-001-003/rebase-evidence.md` 是实施输入。SEC 审批文件改为 `sec-approvals.ts`。闭包调用已存在的 `POST /api/v1/asset-versions/batch-consume-check`。审批对象以 003 为单份定义，本包只保留投影。状态为 REBASED，不批准实施。
