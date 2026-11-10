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
