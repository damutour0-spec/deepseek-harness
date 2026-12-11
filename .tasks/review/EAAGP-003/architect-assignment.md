# Architect Assignment：EAAGP-003 权限与审计

## 1. 任务信息

- Task ID：EAAGP-003
- 关联 Task Order：[权限与审计详细设计差分与实施切片](./task-order.md)
- Requirement IDs：REQ-SEC-001～009；关联 AST／RBR／FLT／RUN／KCX／MKT 的资源与动作权限
- Manager / Integration Owner：Manager Agent
- Architect Instance / Platform：Architect Agent C / Kimi Work coder，设计包已提交
- Priority：高（跨域契约优先）
- Base Commit：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`
- Documentation Baseline：[基线清单](../../approved/FOUR-DOMAIN-DESIGN-BASELINE.json)
- 角色提示词：[Architect Agent 提示词与分工规范](../../../docs/collaboration/prompts/ARCHITECT-AGENT.md)

## 2. 要解决的架构问题

- 建立 REQ-SEC-001～009 的现状矩阵，并优先输出四领域 Subject／Resource／Action／Environment／Context 权限矩阵。
- 对每个资源操作定位真实服务端 PEP，区分登录、全局功能权限、对象归属、数据范围和执行权限。
- 收口企业身份、租户撤权、动作审批、离线租约、秘密与数据出口、只追加审计和导出。
- 明确真实企业微信 OAuth、企业 CA、证书轮换及生产 HTTPS／mTLS 的外部条件和 E3 证据要求。

## 3. 范围与边界

- 必须调查：认证、策略、审计、用户、Fleet 身份、审批、租约、TLS、各资源 PEP、控制台、Migration 和测试。
- 只读：生产代码、Migration、证书、密钥、令牌、节点配置和其他任务文件。
- 允许编写：本任务设计文件及经批准的 ADR／权限契约草案。
- 明确非范围：生产身份联调、真实证书签发、业务授权决定和合规认证声明。
- 参考实现：不允许。

## 4. 已有约束

- 身份、资源、动作、环境、数据范围和运行上下文共同授权，默认拒绝；前端按钮和查询 tenantId 不构成对象 PEP。
- 审批绑定 payloadHash、nonce、过期和撤权；参数变化、重放及高风险离线动作必须按设计拒绝。
- 秘密只保存 secretRef；签名、遥测、Provider、SDK 恢复存储和日志均纳入数据出口审查。
- 测试 CA、模拟 OAuth 和开发模式证据不得升级为真实企业生产身份 E3。
- EAAGP-001／002 提供资源动作清单，EAAGP-004 复用本任务权限矩阵。

## 5. 协作接口

- Full-stack Developer 可实施性评审：Full-stack Developer C。
- QA / Reviewer：待分配，必须独立给出结论。
- Specialist：Security Specialist 按需评审重大权限、身份和数据出口设计。
- 依赖任务：EAAGP-001、EAAGP-002、EAAGP-004；全局认证 Hook 和共享文件由 Manager 串行协调。
- 需要 Human 决策：重要权限、跨租户共享、核心审计保留和关键 ADR。

## 6. 交付物与验收

- `current-state-matrix.md`：REQ-SEC 9/9，含证据、差距和目标映射。
- `permission-matrix.md`、`gap-analysis.md`、`architecture-design-package.md`。
- 身份／PEP／审批／审计时序、`implementation-slices.md`、`acceptance-plan.md` 和外部条件清单。
- 交付报告和独立 QA 报告；实际未执行的代码测试写 `NOT RUN`。
- 每个允许场景必须有拒绝场景，覆盖跨租户、撤权、重放、离线、原文导出、Migration 和回滚。

## 7. 审批与状态

- 当前状态：REVIEW。
- Human 审批：2026-11-06，项目所有者第一次回复“可以”批准 Task Order，第二次回复“可以”确认启动第一批；不代表目标权限设计或 ADR 已批准。
- Manager 登记：Architect Agent C / Kimi Work coder；分支 `docs/EAAGP-003-security-audit-gap-design`；Worktree `.tmp/worktrees/EAAGP-003`。
- 交付结果：八份设计交付物已提交并由 Manager 回收，首轮越界文件已清理由原实例确认；待 Security、Full-stack Developer C、独立 QA 和 Human 后续评审，不得视为 ACCEPTED。
