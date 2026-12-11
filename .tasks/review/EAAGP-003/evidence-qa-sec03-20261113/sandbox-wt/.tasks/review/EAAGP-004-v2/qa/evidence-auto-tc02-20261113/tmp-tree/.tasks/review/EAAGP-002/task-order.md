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
