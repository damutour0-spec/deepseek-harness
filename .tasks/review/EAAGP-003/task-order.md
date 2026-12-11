# EAAGP-003：权限与审计详细设计差分与实施切片

## 1. 基本信息

- Status：REVIEW（Manager 设计验收 `CHANGES_REQUIRED`，待 Architect C 定向修订；不得转为 ACCEPTED）
- Priority：高（跨域契约优先）
- Requirement IDs：REQ-SEC-001～009；关联 AST／RBR／FLT／RUN／KCX／MKT 的资源与动作权限
- Background：Fleet／事件对象级授权、SSO 租户绑定、生产启动检查、隔离 CA 真实 mTLS 和 OAuth 合同已有证据；全部资产与管理 API 全局隔离、真实企业微信／企业 CA 联调和部分安全边界仍未收口。
- Objective：形成覆盖人员、节点、岗位和服务的统一权限矩阵、实际 PEP、审批／租约、审计与外部身份差分设计，向其他三个领域提供稳定安全契约。
- Human Approver / Approval Date：Human（项目所有者）/ 2026-11-06（会话回复“可以”，批准四份设计 Task Order）
- Manager / Integration Owner：Manager Agent
- Design Owner / Platform：Architect Agent C / Kimi Work coder（设计包已提交）；Security Specialist 按需评审
- Implementation Reviewer：Full-stack Developer C（权限与审计）
- Independent Reviewer：QA / Reviewer Agent，待分配
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[完整代码与文档基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- Verification Entry：[可验证设计评审入口](./verification-guide.md)（时序、数据契约、界面预览、场景脚本）
- DESIGN-E0 Result：4/4 数据检查、15/15 核心场景 PASS；[实际报告](./scenario-validation-report.md)；生产实现测试 NOT RUN
- Manager Acceptance：**CHANGES_REQUIRED（P1 × 4，P2 × 4）**；[验收报告](./manager-design-acceptance.md)；[结构化结果](./manager-design-acceptance-results.json)；待 Architect C 定向修订
- Branch / Worktree：`docs/EAAGP-003-security-audit-gap-design` / `.tmp/worktrees/EAAGP-003`（已创建）

## 2. 已确认基线与差分原则

Fleet／事件链对象级授权和 SSO 租户绑定已有模拟身份测试；真实 TLS／mTLS 使用临时隔离 CA 验收；企业微信真实 OAuth 和企业 CA 尚未联调。全局资产、知识、Studio 和管理 API 不得宣称已完成租户隔离。

Architect 必须以 Subject／Resource／Action／Environment／Context 建立权限矩阵，并逐资源定位实际 PEP。只检查前端按钮、全局登录或查询参数中的 tenantId，不算对象级授权完成。

## 3. 差分范围

| 编号 | 必查差分 | 必须回答的问题 |
|---|---|---|
| D-SEC-01 | 企业身份与租户 | SSO、组织、在职、租户成员、默认租户、撤权和缓存失效是否覆盖 |
| D-SEC-02 | 全局功能与数据权限 | RBAC／ABAC、资产可见／岗位执行／数据读取／工具调用／市场安装是否分离 |
| D-SEC-03 | 对象级 PEP | AST、RBR、KCX、MKT、Fleet、RUN 的每个资源操作是否有服务端归属校验 |
| D-SEC-04 | 动作审批 | payloadHash、nonce、过期、撤权、重放、参数变化和业务结果核实是否完整 |
| D-SEC-05 | 离线租约 | 动作白名单、配额、时效、签名、篡改、恢复对账和高风险 fail-closed 是否覆盖 |
| D-SEC-06 | 秘密与数据出口 | secretRef、签名信任、遥测／Provider、SDK 恢复存储、敏感原文和日志是否越界 |
| D-SEC-07 | 审计与导出 | 只追加、关联 ID、前后摘要、完整性、原文权限、导出和 SOC 是否覆盖 |
| D-SEC-08 | 生产身份链 | 企业微信真实回调、企业 CA、证书轮换、生产 HTTPS／mTLS 的外部条件和 E3 证据是什么 |
| D-SEC-09 | UI／Migration／共享冲突 | 权限管理、拒绝原因、历史数据迁移、全局 Hook 和跨域文件如何串行实施 |

## 4. Demo Scenario（设计评审演示）

选择“用户查看并冻结资产”“审批后修改发布参数”“节点操作其他实例”“Marketplace 用户申请跨租户安装”四类场景，逐一走查身份来源、租户、对象归属、PDP／PEP、审批、审计和撤权。

每个允许场景必须配一个拒绝场景，并能从设计跳转到实际路由或执行点。外部企业材料缺失时只展示 E1 设计和 E3 验收前置，不把测试 CA 或模拟 OAuth 演示成企业生产身份。

## 5. Task Checklist

- [x] 建立 REQ-SEC-001～009 的 9/9 现状证据矩阵。
- [x] 建立四领域资源—动作—对象—PEP 权限矩阵和默认拒绝规则。
- [x] 形成全局资产／管理 API 隔离差距及分阶段收口设计。
- [x] 完成认证、授权、审批、租约、秘密、出口、审计、UI、Migration 和时序设计。
- [x] 形成默认 `proposed` 的 ADR／契约草案；重大权限决策提交 Human。
- [x] 列出真实企业微信／企业 CA 所需材料、步骤和 E3 证据，不将外部依赖伪装为已具备。
- [x] 拆分 Full-stack 实施切片并列明跨域文件串行顺序。
- [ ] 完成 Security Specialist、Developer、QA、Manager 和 Human 评审。

## 6. 技术边界

- 主责读取：认证、策略、审计、用户、Fleet 身份、审批、租约、TLS、各资源 PEP、控制台、Migration 和测试。
- 允许编写：本任务设计文件及经批准的 ADR／权限契约。
- 禁止修改：生产代码、Migration、证书、密钥、令牌、节点配置和其他任务文件。
- Dependencies：EAAGP-001／002 提供资源与动作清单；EAAGP-004 使用本任务权限矩阵；外部企业材料只影响 E3 实施，不阻断文档差分。
- Environment：只读调查＋独立设计文档，不连接企业生产身份系统。

## 7. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | 差分矩阵 | REQ-SEC-001～009 9/9 有状态、证据、差距和目标映射 | QA 逐条反查 | `current-state-matrix.md` |
| AC-2 | 权限覆盖 | 四领域资源均定义主体、动作、范围、PEP、允许／拒绝和审计 | 权限矩阵走查 | `permission-matrix.md` |
| AC-3 | 身份与租户 | 人员／节点分离，租户服务端派生，撤权与缓存失效明确 | 身份时序评审 | 认证／撤权时序 |
| AC-4 | 审批与租约 | 参数变化、重放、过期、离线高风险和业务结果核实完整 | 反例桌检 | 审批／租约契约 |
| AC-5 | 秘密与审计 | secretRef、原文、导出、只追加和关联 ID 有完整设计 | 数据流与审计检查 | 数据出口图、审计 Schema |
| AC-6 | 证据分级 | 测试 CA／模拟 OAuth 与真实企业材料严格分开 | E0–E3 证据评审 | 外部条件与验收计划 |
| AC-7 | 实施切片 | 每片有完整技术层、唯一主责、跨域顺序、Demo 和回滚 | Developer 可实施性评审 | `implementation-slices.md` |
| AC-8 | 文档质量 | 链接有效、无权限语义冲突、ADR 默认 proposed | 链接检查、`git diff --check` | 设计交付报告 |

## 8. Deliverables 与验证命令

- `current-state-matrix.md`、`permission-matrix.md`、`gap-analysis.md`。
- `architecture-design-package.md`、`implementation-slices.md`、`acceptance-plan.md`。
- 身份／PEP／审批／审计时序、ADR／契约、外部条件清单和评审报告。
- 生产代码、Migration、真实证书和企业联调：不在本任务范围。

```powershell
git diff --check
# 纯设计任务：npm test 标记 NOT RUN。
# 后续实施必须覆盖允许／拒绝、跨租户、撤权、重放、真实 TLS 和根 npm test。
```

## 9. 风险、未覆盖项与回滚

- Known Risks：只覆盖登录不覆盖对象、权限语义跨域冲突、开发模式证据越级、外部材料不可用。
- Explicitly Out of Scope：生产身份联调、真实证书签发、业务授权决定、合规认证声明。
- Evidence Limits：设计评审不证明任何生产安全边界已验收。
- Rollback：撤回未批准权限草案，保留决策记录；权限收紧／回退不得通过删除历史审计实现。

## 10. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-06 | BACKLOG | Manager Agent | 已建立差分 Task Order；待 Human 审批并固化基线 | 本文件 |
| 2026-11-06 | READY | Human / Manager Agent | Human 批准任务范围、Demo、验收和回滚；登记 Architect Agent C；执行平台与 Worktree 待启动前分配 | 会话回复“可以”；基线清单；architect-assignment.md |
| 2026-11-06 | ASSIGNED | Manager Agent | Human 确认启动第一批；已建立独立分支和 Worktree，指定 Kimi Work coder 执行 Architect Agent C | 会话第二次回复“可以”；git worktree list |
| 2026-11-06 | IN_PROGRESS | Manager Agent | 同步基线并启动只读差分调查与设计；不得修改生产代码 | 独立 Worktree；architect-assignment.md |
| 2026-11-06 | REVIEW | Manager Agent | Architect C 八份设计交付物已回收，越界文件已清理；待 Security／Developer／QA／Human 评审 | task-completion-report.md；[Manager 集成审查](../manager-integration-review.md) |
| 2026-11-06 | REVIEW / CHANGES_REQUIRED | Manager Agent | 设计验收发现 P1 × 4、P2 × 4；DESIGN-E0 15/15 PASS 不能抵消跨对象契约矛盾；退回 Architect C 同轮修订，非 QA／Human ACCEPTED | [Manager 验收报告](./manager-design-acceptance.md)；[结构化结果](./manager-design-acceptance-results.json) |
| 2026-11-10 | REVIEW（跨域门禁已关闭，待 Human 设计验收） | Manager Agent | 跨域 C-01～C-07 全部 PASS（DESIGN_ALIGNED，open=0）；SEC Manager 复跑 P1=0、P2=0；独立 QA、Human 目标设计验收、实施 Task Order 与生产实施仍未执行 | [跨域评审 §10](../cross-domain-joint-review.md)；[Manager 验收结果](./manager-design-acceptance-results.json) |

## SEC-01 对齐注（2026-11-13，依据 D-18 / TC-D3-ARC-03 CONFIRMED）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。本节是口径对齐注，不改变上文第 1–10 节，也不改 ADR-0010 / ADR-0012 和 H-12 / H-13 / D-2。行号以 2026-11-13 16:5x（UTC+8）工作区文件为准。

### 1. 口径注（D-SEC-04 与二期工具调用闸门）

「D-SEC-04 执行前审批为一期范围；二期工具调用闸门只新增挂起/恢复式复核。一期若出现需 TOOL_CALL 闸门的 R3 写工具，走 PR-41 同步逐次审批或拒绝调用，不得无审批放行。」

- 来源：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 239–247 行「D-18 确认（2026-11-13 15:34，UTC+8，Human CONFIRMED）」：确认内容见第 242 行，补充 1（fail-closed，`gatePoint=TOOL_CALL`，PR-41 同步逐次审批、TaskRun 保持 RUNNING、PEP 阻塞，或拒绝该次调用）见第 244 行，「003 口径注由 SEC 在 F1 之后随 SEC-01 追加」见第 246 行。
- 判定依据：`../tc-d3-arc-03-r3-approval-vs-tool-gate-2026-11-13.md` 第 10 行（结论「不属于」）、第 24–29 行（边界划分表，第 27 行为 PR-41 同步逐次审批一期行，第 28 行为二期 `gatePoint=TOOL_CALL` 行）、第 33 行（要求 SEC 在 003 追加本口径）。
- 上游原文：`../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md` 第 58 行（工具调用前复核放二期）、第 63 行（无法挂起的本地工具仍按 PR-41 同步逐次审批）。
- 本文件中 D-SEC-04 的定义见第 35 行（「动作审批」：payloadHash、nonce、过期、撤权、重放、参数变化和业务结果核实）。

### 2. PR-41 逐次审批的 Action

- PR-41 逐次审批用已登记的 `sec.approval.request` / `sec.approval.decide` / `sec.approval.consume`（consume 为 R3），不复用 `mkt.automation.review`，也不新增审批 kind。
- 来源：`decision-log-2026-11-13.md` 第 245 行（D-18 补充 2；原文为「不新增第 5 类 kind」，正式判定放在 TC-D3-SEC-03）。
- 注册表核对：`./action-registry.json` 第 96–99 行（`sec.approval.request` R2、`sec.approval.decide` R3、`sec.approval.read` R1、`sec.approval.consume` R3，均为 active）；第 130 行 `mkt.automation.review`（domain=mkt、resource=ReviewTask、risk=R2）。
- 待更正位置（本节不改）：`../EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md` 第 255 行仍写「`mkt.automation.review`（复用）」；该文件第 3 行状态为 `proposed`。按 D-18 补充 2，建议走提案更正，归 TC-D3-SEC-03。
- 口径出入：`./data-contracts.schema.json` 的 `$defs.approvalRequest.properties.kind` 现有 7 个值（`action`、`release`、`market-install`、`break-glass`，以及 SEC-ADR-11 提案新增的 `market-listing-review`、`market-agent-grant`、`market-automation-subscribe`），所以「第 5 类」只对应原来 4 类的说法。本注统一表述为「PR-41 不新增任何审批 kind」；具体挂在哪个已有 kind 下，由 TC-D3-SEC-03 判定。

### 3. 三条对齐（供本文件及 003 其他文档引用）

1. **TaskRun 不支持暂停**：对运行中 TaskRun 调 `/pause`（以及 `/paused`）返回 409（`PAUSE_NOT_SUPPORTED`）；「稍后继续」统一为停止后重新运行。
   - 来源：`h12-h13-execution-and-review-gate.md` 第 39 行（H-12 落地约束，原文是「契约与界面不提供暂停：`/pause` 返回 409」，没有限定「运行中」）；`../EAAGP-004-v2/decisions/task-cards-2026-11-13.md` 第 43–47 行（TC-RUN-04：完成标准「任何入口都不能发起暂停」）；错误码见 `../EAAGP-004-v2/decisions/acceptance-2026-11-13.md` 第 17 行，第 160 行终验「通过」（`e6ddc93`）。
   - 003 内冲突位置（本节不改原文，以本条为准）：`./human-decision-checklist.md` 第 173 行「可暂停运行发送 pause／cancel」；`./permission-matrix.md` 第 238 行「已批准运行可发 pause／cancel」；`./architecture-design-package.md` 第 116 行「可暂停运行另发命令」；`./sequence-diagrams.md` 第 166–167 行（pause / PAUSED）。对 TaskRun 均按 409 处理。`rbr.release.pause` 是发布（PackageRelease）的状态转换，不属于 TaskRun 暂停，不在本条范围内。
2. **SP 分级**：取消按 SP1→SP2→SP3 升级。SP1：权限插件拒绝新工具调用，在途工具跑完；SP2：对本任务 DSH 进程发 `shutdown`；SP3：强杀本任务整棵进程树。宽限 10 秒（OQ-50 / H-4）。
   - 来源：`h12-h13-execution-and-review-gate.md` 第 16 行（H-12 决策表）、第 34–38 行（落地约束）、第 95 行（回写建议「SP1→SP2→SP3」）。
   - 003 内冲突位置：`./human-decision-checklist.md` 第 82 行「`SP0`≤1s／`SP1`≤工具 timeout（默认 30s）／`SP2`≤5s＋executor／`SP3`」，以及 `./architecture-design-package.md` 第 117 行的 `SP0`～`SP3`。两处与 H-12 的 DSH 映射语义不一致（QA 已记录，见 `./qa-t4-cgate.md` 第 78 行）。TaskRun 取消以 H-12 映射为准。
3. **一期终止状态仍为 `CANCELLED`**：SP3 强杀后一期沿用 `CANCELLED`，不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造，二期再评估。
   - 来源：`decision-log-2026-11-13.md` 第 144–148 行（§6「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）。
   - 出入：`h12-h13-execution-and-review-gate.md` 第 38 行原文仍写「超过宽限……自动升级 SP3，并记 `TERMINATED_UNCERTAIN`」，已被上述 §6 决定覆盖。003 内冲突位置：`./human-decision-checklist.md` 第 80、81、83 行（`OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`），以及 `./architecture-design-package.md` 第 117 行的 `TERMINATED_PARTIAL`（QA 记录见 `./qa-t4-cgate.md` 第 79 行）。一期 TaskRun 终止状态按 `CANCELLED` 对齐。

### 4. 状态说明

- D-18 已由 Human 于 2026-11-13 15:34（UTC+8）CONFIRMED（`decision-log-2026-11-13.md` 第 239–247 行）。同一文件第 221 行标题和第 229 行状态仍保留「PROPOSED」字样；`tc-d3-arc-03-r3-approval-vs-tool-gate-2026-11-13.md` 第 4 行（SEC 复核「未进行」）、第 5 行和第 49 行状态仍为 PROPOSED。以上均未改动，留给 Manager 处理。
- QA 在 `./qa-t4-cgate.md` 第 121 行建议把对齐注加在 `human-decision-checklist.md`（第 80–83、173 行）和 `permission-matrix.md`（第 238 行）等处。本次按 SEC-01 任务只在本文件追加，上述位置在第 3 节逐条列出；是否在原位再加引用注，由 Manager 决定。

## SEC-01 对齐注更正（2026-11-13）

> 只追加，不改上文：第 141、143 行和其他原行都没有改。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8），已获 Manager 授权。本条只更正本文件「SEC-01 对齐注」第 3 节第 3 条（第 141–143 行）的适用范围，与 `./human-decision-checklist.md` 末尾「SEC-01 引用注更正（2026-11-13）」口径一致。

1. **`CANCELLED` 只适用于 SP3 强杀路径**：第 141 行标题「一期终止状态仍为 `CANCELLED`」和第 143 行末句「一期 TaskRun 终止状态按 `CANCELLED` 对齐」把范围写大了。decision-log §6（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 144–148 行「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）只覆盖 SP3 强杀后的终止码：第 146 行是 SP3 强杀后节点上报 `cancelled` 的问题，第 147 行决定一期沿用 `CANCELLED`、不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造，第 148 行写明影响范围是 TC-RUN-09 的 SP3 路径。
2. **TERMINATED 终止链以 `governance/src/task-run-state.ts` 现状为准，待 RUN 确认**：该文件（mtime 2026-11-13 11:17，UTC+8；SHA256 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`）的现状如下：
   - 第 4–7 行：保留历史状态（其中有 `CANCEL_REQUESTED`／`CANCELLED`），同时按 C3 接入 `TERMINATION_REQUESTED`／`TERMINATING`／`TERMINATED`／`TERMINATED_UNCERTAIN`。
   - 第 12–13 行：外部终止事件必须经 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`。
   - 第 14 行：没有 `TERMINATED_PARTIAL` 状态，partial 是 `termination.partial` 标记。
   - 第 29 行：`CANCELLED` 只能从 `CANCEL_REQUESTED` 转入。
   - 第 31–34 行：终止链转换，`TERMINATED_UNCERTAIN` 只能从 `TERMINATING` 转入。
   - 另外，在 `governance/src/*.ts` 中检索不到 `OFFLINE_HALTED`。

   因此，第 143 行列出的 `./human-decision-checklist.md` 第 80、81、83 行（`OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`）和 `./architecture-design-package.md` 第 117 行的 `TERMINATED_PARTIAL`，都不按 `CANCELLED` 对齐。它们和代码现状怎么对应，待 RUN 确认。
3. **其余不变**：第 141 行关于 SP3 强杀沿用 `CANCELLED` 的决定本身，第 142 行的来源，以及第 2 条（SP 分级按 H-12 SP1→SP2→SP3 映射），都维持原样。

## SEC-01 更正注二（2026-11-13，Manager 裁定）

> 只追加，不改上文：第 149–164 行的「SEC-01 对齐注更正」和其他原行都没有改。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8），依据 Manager 最新裁定。**本条替代第 154 行「`CANCELLED` 只适用于 SP3 强杀路径」的表述**：那句话把范围写小了，上一条更正注的其余内容不变，`./human-decision-checklist.md` 末尾已同步追加同名更正注。

1. **`CANCELLED` 覆盖两条路径**：
   - **取消路径**：`RUNNING → CANCEL_REQUESTED → CANCELLED`。`governance/src/fleet-v1.ts` 第 521–564 行是 `POST /api/v1/task-runs/:id/cancel`：校验发起人和原因，写 `task_cancel_request`，在第 559 行写 `authz_log`（`task.cancel`），在第 562 行转入 `CANCEL_REQUESTED`。第 565 行是节点上报的 `POST /api/v1/task-runs/:id/cancelled`，转入 `CANCELLED`。对应 `governance/src/task-run-state.ts` 第 28 行（`CANCEL_REQUESTED` 只能从 `RUNNING` 转入）和第 29 行（`CANCELLED` 只能从 `CANCEL_REQUESTED` 转入）。
   - **SP3 强杀路径**：一期沿用 `CANCELLED`（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 144–148 行）。
2. **以下情况走 TERMINATED 链，不记 `CANCELLED`**：
   - 复核到期和复核驳回：`AWAITING_REVIEW → TERMINATED` 直达边，见 `task-run-state.ts` 第 33 行和第 51–54 行（`REVIEW_DIRECT_TERMINATION_REASONS`：`REVIEW_REJECTED`、`REVIEW_EXPIRED_NOT_EFFECTIVE`、`OUTPUT_DELIVERY_DENIED`）。复核到期的实现见 `governance/src/task-run-review.ts` 第 484–501 行。
   - `AWAITING_REVIEW` 下的外部终止：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED*`，见 `task-run-state.ts` 第 12–13 行和第 31–33 行。
3. 核对时 `task-run-state.ts` 的 SHA256 为 `4CF4A3F070C4B8BA433FAD5CD7E563270B77C5231AC7A43BCC7A778499511AFC`，`fleet-v1.ts` 的 SHA256 为 `150BAA84944F78DDB13C8B84730E573ACFA1D42331C75EB09FE3E8F8DDD67236`，均为 2026-11-13 17:3x（UTC+8）工作区文件。

## 当前有效状态（2026-11-14，TC-P1-CLOSE-ARC-01）

> 只追加，不改上文任何原行（含第 5 行 Status、第 19 行 Manager Acceptance、第 57 行 `[ ]` 标记、第 102–110 行状态表和第 112–176 行 SEC 各注）。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8），基线 HEAD `1fa4a3f`。本节不是 §10 状态表的状态行（状态行由 Manager 按 TC-D3-MGR-01 追加，`../eaagp-001-003-audit-retro-2026-11-13.md:113-117`），不标 ACCEPTED／FROZEN。

### 1. 被取代的旧行与以哪条为准

| 旧行 | 原文要点 | 被哪条更晚记录取代 | 以哪条为准 |
|---|---|---|---|
| 第 5 行 | 「REVIEW（Manager 设计验收 `CHANGES_REQUIRED`，待 Architect C 定向修订……）」 | 第 110 行（2026-11-10「REVIEW（跨域门禁已关闭，待 Human 设计验收）」「SEC Manager 复跑 P1=0、P2=0」）；`./manager-design-acceptance.md:9`「2026-11-09 最新复审：PASS，P1=0、P2=0」及 §10 第 150–163 行 | 第 110 行。状态仍为 REVIEW，不是 ACCEPTED。 |
| 第 19 行 | 「Manager Acceptance：**CHANGES_REQUIRED（P1 × 4，P2 × 4）**」 | 同上；结构化结果 `./manager-design-acceptance-results.json:6-8`「"overallStatus": "PASS"」「"p1Failed": 0」「"p2Failed": 0」（已提交版本见 `a51f879`，executedAt 2026-11-10T09:35:43+08:00；工作区另有 2026-11-12 复跑版本，未提交，结论相同） | P1=0、P2=0（逐条见第 2 节）。 |
| 第 109 行 | 2026-11-06「REVIEW / CHANGES_REQUIRED」 | 第 110 行 | 第 110 行。 |
| `./manager-design-acceptance.md:148` | §9「最新 Manager 交叉检查复跑仍为 **CHANGES_REQUIRED，P1=4、P2=4**」 | 同文件 §10 第 150–163 行（2026-11-09 返工复审） | §10。 |
| 第 141–143 行（SEC-01 对齐注第 3 条） | 一期终止状态仍为 `CANCELLED` | 第 152–164 行、第 166–176 行两条更正注；`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:277-284`、`:412-421` | `CANCELLED` 覆盖取消路径与 SP3 路径；复核到期、复核驳回、`AWAITING_REVIEW` 下外部终止走 TERMINATED 链；离线 Lease 到期按 OQ-52 方案 3（见第 3 节）。 |

另依决策日志第 410 行（li 23:20 范围）：EAAGP-001～003 本次不冻结，仍为 REVIEW／DRAFT，待独立 QA 与 Human 验收。

### 2. P1×4、P2×4 逐条核对（原始清单：`./manager-design-acceptance.md:44-101`）

关闭依据总述：`./manager-design-acceptance.md:150-161` §10「MGR-SEC-01～07、09 全部 PASS」；`./manager-rework-response.md:23-30` 逐项响应；`../cross-domain-joint-review.md:22`。2026-11-14 00:10（UTC+8）在 box 只读副本复跑 `manager-design-acceptance-check.py`：MGR-SEC-01～07、09 共 8 项全部 PASS，P1=0、P2=0。同次 MGR-SEC-08（INFO，相对链接）报 FAIL，原因是副本未包含 `docs/`、`governance/` 等链接目标，与 `./qa-sec03-cancelscope2-reverify-2026-11-13.md:91` 的同类说明一致，不属于 P1／P2。同次 `run_validation.py` 为 `schema=4/4 scenarios=22/22 overall=PASS`。以上均为 DESIGN-E0／Manager 设计交叉检查，不是实现验收或独立 QA。

| # | 编号 | 原问题 | 结论 | 关闭证据 |
|---|---|---|---|---|
| 1 | P1-01 / MGR-SEC-01 | 审批与执行正例互相矛盾：`actionExecution` 已引用 `approval_001`，审批仍为 `APPROVED`，`actionExecutionId`／`consumedAt` 为空（`./manager-design-acceptance.md:46-52`） | 已关闭 | `./data-examples.json:93`「"status": "CONSUMED"」、`:98` `consumedAt`、`:99`「"actionExecutionId": "execution_001"」；场景 SEC-16 PASS；结果 JSON `./manager-design-acceptance-results.json:19` MGR-SEC-01 PASS |
| 2 | P1-02 / MGR-SEC-02 | RBR Round 与 ApprovalRequest 一对一关系在正例中不成立（`:54-60`） | 已关闭 | `./data-examples.json:95`（approvalRequest.`rbrRoundId`=`rbr_round_001`）、`:124`（rbrApprovalRound.`approvalRequestId`=`approval_001`）；场景 SEC-17 PASS；结果 JSON `:35` MGR-SEC-02 PASS |
| 3 | P1-03 / MGR-SEC-03 | 租约用量快照不一致：`usedRuns=0` 而 `quotaDelta.runs=1`（`:62-68`） | 已关闭 | `./data-examples.json:191`「"usedRuns": 1」、`:205`「"quotaDelta": {"runs": 1, …}」；`./data-structures.md` §6；场景 SEC-20 PASS；结果 JSON `:49` MGR-SEC-03 PASS |
| 4 | P1-04 / MGR-SEC-04 | 「七段幂等键」实际只有六段（`:70-75`） | 已关闭 | `./data-structures.md:179`「这是**六段唯一键**；requestHash 是独立不可变比较字段，不加入唯一键」、`:244`；`./architecture-design-package.md:149`、`:186`；全包检索「七段」只剩历史描述（`./design-optimization-report.md:45`、`:81`，`./manager-design-acceptance.md:70-75`、`:124`），无残留错误表述；结果 JSON `:61` MGR-SEC-04 PASS |
| 5 | P2-05 / MGR-SEC-05 | Action 注册表缺少单一机读来源（`:79-83`） | 已关闭 | `./action-registry.json`、`./action-registry.schema.json`；`../validation/sec_scenarios.py:19`「REGISTRY_PATH = DESIGN / "action-registry.json"」；场景 SEC-19 PASS（2026-11-14 复跑：180 个 Action 从同一 JSON 加载）；结果 JSON `:80` MGR-SEC-05 PASS |
| 6 | P2-06 / MGR-SEC-06 | RECONCILED 状态口径冲突（`:85-89`） | 已关闭 | `./data-contracts.schema.json:260`「"state": {"enum": ["ACCEPTED", "RUNNING", "SUCCEEDED", "FAILED", "UNKNOWN"]}」；`./data-structures.md:162`、`:165`「`state=UNKNOWN` 是不可变历史事实；对账只更新 reconciliationState」；`./sequence-diagrams.md:270`；场景 SEC-21 PASS；结果 JSON `:92` MGR-SEC-06 PASS |
| 7 | P2-07 / MGR-SEC-07 | `ApprovalRequest.resourceRef` 约束退化为 `{"type":"object"}`（`:91-95`） | 已关闭 | `./data-contracts.schema.json:130`「"resourceRef": {"$ref": "#/$defs/resourceRef"}」；场景 SEC-18 PASS；结果 JSON `:109` MGR-SEC-07 PASS |
| 8 | P2-08 / MGR-SEC-09 | 部分反例常量自证（SEC-07 固定目的地、SEC-12 固定 DENY）（`:97-101`） | 已关闭 | `../validation/sec_scenarios.py:458` `scenario_sec07`，`:468` 未批准目的地 `unapproved-soc` 期望 `EGRESS_DENIED`；`:545` `scenario_sec12`，`:588`「真实高风险重评：roleVersion／environment／resourceDigest／runtimeBinding 变化均 DENY」；结果 JSON `:119` MGR-SEC-09 PASS |

结论：8 项均已关闭，证据充分，本卡不需要定向修订。

### 3. OQ-52 Q4 同步

- 入账出处：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:412-421`（提交 `b7d5de4`）。第 421 行把第 281 行「TERMINATED_UNCERTAIN 一期不写入」替换为「TERMINATED_UNCERTAIN 一期写入」（方案 3）。方案 3 即 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md:43-59`：控制面终止链，原因 `LEASE_EXPIRED`。
- 已同步：
  - `./architecture-design-package.md` 第 281–296 行「OQ-52 Q4 同步注」：取代第 267 行末分句，第 269 行指向 OQ-52。
  - `./human-decision-checklist.md` 第 333–342 行「OQ-52 Q4 同步注」：取代第 299 行末分句，改读第 80 行离线终态，第 301 行指向 OQ-52。
- 未改：`./sequence-diagrams.md`。其中没有「一期不写入」的表述；第 292 行只写「另见 DRAFT-ARC-OQ-01」，不构成冲突；SEQ-SEC-07（第 171 行起）是 OfflineLease 动作租约时序，不涉及 TaskRun 终态。离线 Lease 到期收口目前没有时序图，是否补图由 Manager 决定。
- 本包内仍写有旧口径、但不在本卡同步范围的文件：`./arc-draft-003-h12-diff-2026-11-13.md:59`、`:205`（「`TERMINATED_UNCERTAIN` 状态保留，一期不写入」），以及 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md:110`、`:124`（Q4 仍写开放、未勾选）。二者都是草稿或方案页，是否追加同步注由 Manager 决定。

### 4. 当前仍缺

- 本包独立设计 QA（按 AC-1～AC-8，TC-D3-QA-02，审计复盘第 231–235 行）：未开始，没有 `./qa-review-report.md`。已有的 QA 报告只覆盖 T4-CGATE 增量与各条对齐注：`./qa-t4-cgate.md:25` 有条件 PASS → `./qa-t4-cgate-cond1-correction-reverify-2026-11-13.md:17` PASS。
- Security Specialist／Developer 评审：第 57 行仍为 `[ ]`。
- Human 目标设计验收（TC-D3-MGR-06）：未进行。验收清单见 `../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`。
- 基线注意：本目录仍有未提交的 T4-CGATE 增量，包括已跟踪修改 `./adr-contract-drafts.md`、`./data-contracts.schema.json`、`./data-structures.md`、`./verification-guide.md`、`./scenario-validation-report.md`、`./manager-design-acceptance-results.json`，以及未跟踪 `./qa-t4-cgate.md`、`./idempotency-vector-mkt-draft.json`、`./migration-sequence-extension-proposal.json`（2026-11-14 `git status`）。上文第 2 节的部分证据行（如 `./data-contracts.schema.json:129-130`）取自工作区版本。是否纳入本次验收基线由 Manager／li 决定（审计复盘第 239 行 TC-D3-MGR-05 批 1）。

---

## Dev 可实施性评审（2026-11-16，Full-stack Developer Agent）

> 只追加，不改上文任何原行（含第 5 行 Status、第 19 行 Manager Acceptance、第 57 行 `[ ]` 标记、第 112–176 行 SEC 各注）。评审文件：[EAAGP-001／002／003 三包 Full-stack 可实施性评审](../EAAGP-004-v2/dev-feasibility-001-003-2026-11-16.md)。性质：只读评审 + 文档，未改生产代码、未改 Migration、未 commit。`npm test` 与 DESIGN-E0 复跑均 **NOT RUN**（理由见评审文件 §9）。

- **Dev 部分结论**：**有条件可实施**。S0（契约／路由清单／Human 决策）可立即做；S1 需先改表清单；S2 需先补 PEP 输入契约；S8 属 E3 外部材料，不构成开发切片。本追加注只关闭第 57 行中「Developer」这一项；**Security Specialist、QA、Manager、Human 评审仍未完成**，第 57 行整体不得据本注勾选。
- [x] Developer 可实施性评审（仅 Dev 部分；Security Specialist／QA／Manager／Human 见原第 57 行，仍开放）
- **P0-1（阻断）**：`implementation-slices.md:48` 的 S1 写「新增租户化 RoleAssignment、PolicyVersion、ShareGrant、三类身份版本、Approval／Execution／Lease／Audit／Export 初表、新 IdempotencyRecord」，但 `policy_versions`、`approvals`、`approval_decisions`、`approval_nonce`、`market_lease`、`policy_lease`、`authorization_decisions`、`authz_log` **已在库中并有路由**（`sec-approvals.ts` 7 条、`sec-resource-revocation.ts` 7 条、`delivery/*`、`market/*`）。按「初表」实施会重复建表。真正缺的是：`role_assignment` 租户化（现主键 `(user_id, role)`、无 tenant）、ShareGrant、身份版本、IdempotencyRecord、AuditEvent／Checkpoint、ExportJob。替代见评审文件 U-09。
- **P1 要点**：
  - 「MKT 当前无路由」已过时：`index.ts:156` `registerListingApi`、`:159` `registerGrantApi` 已注册，`market/*` 12 张表、`mkt.*` 44 个动作已就绪（`adr-contract-drafts.md:40`、`implementation-slices.md:39,90`、`permission-matrix.md:148` 需改写为「已有路由，补 PEP／租户回填」）。
  - PEP 输入契约缺机读定义：`$defs` 有 `principal`（12 必填）与 `decision`（12 必填），**没有 authorization request**；而 001 自行拟的 5 字段 principal 请求在 003 schema 下必然校验失败。建议 003 增 `$defs.authorizationRequest` 并明确 projection 规则。
  - shadow 阶段要求「旧／新 Decision 并算」，但 `/authz/check` 是 allow-only、信任 `req.query.user`、无 decisionId／policyDigest，无法产出可对比 Decision；须降级为「旧 allowed 布尔 vs 新 effect」的映射对比。
  - 审计链要求独立 Audit 键签名 + WORM 锚定，当前无 TRIGGER／FUNCTION／DB 角色基础设施，`migrate-up.mjs` 又按 `;` 切分 SQL，触发器／函数体迁移不可执行，需先修 runner 或先落应用层。
  - TaskRun 暂停口径：`fleet-v1.ts` 已对 `/pause`、`/paused`、`/resume` 返回 409 `PAUSE_NOT_SUPPORTED`；`human-decision-checklist.md:173`、`permission-matrix.md:238`、`architecture-design-package.md:116`、`sequence-diagrams.md:166-167` 的「可暂停」仍待按上文第 137 行对齐注修订（文档债，不阻断实施但会被 QA 再次打回）。
- **基线风险（P0 根因）**：设计基线 `22c4d795` 至今 **86 个提交**。T4-SEC 的 Action 注册表／审批／密钥／撤销相关代码与测试已在库（`sec-approvals.ts`、`sec-resource-revocation.ts`；注意 Principal／Decision v2 目前**只有设计契约**，代码中没有统一 Principal 对象），T4-CGATE 的 C-01～C-07 契约增量、T4-RUN／T4-MKT／T4-DELIV 均已落地。S1／S4 的现状描述需按当前代码 rebase。
- **跨包待裁定**：`share_grant` 与 EAAGP-001 S1 争用同一张表（建议 003 单写者、001 只读视图）；幂等六段键迁移范围（建议 003 全平台主责，001／002 只适配）；Principal／Decision 字段集（建议 003 为权威，其他包用 projection）。见评审文件 §6 X-1、X-3、X-5。

## REBASE-001-003 注记（2026-12-04）

> 只追加。不改写上文，也不改写 2026-11-17 FROZEN 原文。该原文已排除 Dev 4 P0；HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 下排除仍然有效。本注记不修改 `action-registry.json`。

`implementation-slices.md` §13 与 `.tasks/in-progress/REBASE-001-003/rebase-evidence.md` 是上游契约。幂等、Principal、Decision、审批对象以本包为单份事实源。`share_grant` 现由 001 的 `share-grant-service.ts` 写入，003 不另建表。MKT 已有路由。状态为 REBASED，注册表写入与 A-4 仍为 OPEN。不批准实施。
