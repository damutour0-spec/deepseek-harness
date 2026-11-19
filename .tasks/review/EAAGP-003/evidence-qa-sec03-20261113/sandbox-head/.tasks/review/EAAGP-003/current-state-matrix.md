# EAAGP-003 Current State Matrix

- 状态：`proposed`，待 Manager／Security／Developer／QA 评审
- 调查日期：2026-11-06
- 范围：REQ-SEC-001～009、D-SEC-01～09
- 关联：[Task Order](./task-order.md)、[Architect Assignment](./architect-assignment.md)、[权限矩阵](./permission-matrix.md)、[差距分析](./gap-analysis.md)

> 本轮只读核对生产实现、Migration、测试源码、权威需求与历史归档。**代码测试 NOT RUN，服务未启动，企业微信与企业 CA 未联调。** 静态代码证据不等于 E0；测试源码不等于测试通过；历史 E1／E2 记录不等于本轮复验。

## 1. 证据口径

| 标记 | 含义 | 可支持结论 | 不可支持结论 |
|---|---|---|---|
| S | 本轮静态读取实现／Schema | 指定路径存在或缺少所述逻辑 | 当前服务可运行、全部路径无遗漏、生产已验收 |
| E0-source | 本轮读取纯函数／单元测试源码 | 有对应测试意图 | 本轮测试通过 |
| E1-source | 本轮读取隔离 DB、Fastify inject、mock OAuth 等测试源码 | 有对应隔离集成测试意图 | 本轮测试通过、真实外部联调 |
| E1-history | 最新归档记录的历史隔离运行结果 | 指定历史时点和环境曾通过 | 当前仍通过、范围可扩大 |
| E2-source | 本轮读取真实 TLS／DSH／节点集成测试或脚本源码 | 有对应实机验证设计 | 本轮执行通过 |
| E2-history | 归档记录的真实 TLS／隔离 CA／真实 DSH 历史结果 | 指定历史实机证据 | 企业 CA／企业生产身份 E3 |
| E3 | 真实企业微信、企业 CA、业务系统与企业安全设施验收 | 外部条件实际验证 | 本轮没有此类证据 |

权威目标来自 [REQ-SEC](../../../docs/requirements/REQ-SEC-security-audit.md)、[详细方案 v3.1](../../../docs/architecture/企业Agent平台详细方案设计-v3.1.md) 和 Task Order；历史状态参考 [2026-11-04 项目归档](../../../docs/项目归档-2026-11-04.md)。较早的[冲突与差距清单](../../../docs/方案冲突与差距清单.md)中 HMAC 发布签名、简单节点注册等描述已被后续实现部分超越，不能覆盖当前代码事实。

## 2. REQ-SEC 9/9 现状矩阵

“状态”是对最低验收条件的判断，不是对单个组件的存在性判断。

| Requirement | 状态 | 实际实现与测试路径 | 已有证据等级 | 主要差距 | 本轮未复验项／目标映射 |
|---|---|---|---|---|---|
| REQ-SEC-001 企业身份、组织、在职、RBAC／ABAC、撤权 | **部分，未满足** | 实现：[auth.ts](../../../governance/src/auth.ts)、[index.ts](../../../governance/src/index.ts)、[auth-tokens.ts](../../../governance/src/auth-tokens.ts)；测试：`governance/test/auth-security.test.mjs`、`auth-flow.test.mjs`、`tenant-admin-auth.test.mjs` | S；E0-source／E1-source；OAuth 与成员历史见 E1-history | `/auth/sync`、`/auth/revoke`、`/auth/sync-runs` 只要求任意认证主体；成员管理只看全局 admin，不校验目标租户管理范围；角色无租户维度；运行命令、审批、缓存和离线租约收紧未闭合 | token、OAuth state 和撤权测试均 NOT RUN；真实组织同步／离职 NOT RUN。目标见[架构设计 §5.2](./architecture-design-package.md) |
| REQ-SEC-002 Subject／Resource／Action／Environment／Context，跨租户默认拒绝 | **部分，未满足** | 实现：[policy.ts](../../../governance/src/policy.ts)、[fleet-auth.ts](../../../governance/src/fleet-auth.ts)；测试：`governance/test/fleet-auth.test.mjs` | S；Fleet 为 E1-source | `/authz/check` 信任调用者指定 user；无 tenant、对象归属、Environment、Context、policyVersion；deny 不参与决策；真实资源路由不消费该 PDP；资产可见／岗位执行／知识读取／工具调用未统一分权 | 全局 PDP 和 AST／RBR／KCX／MKT 跨租户测试缺失；Fleet 测试 NOT RUN。目标见[权限矩阵](./permission-matrix.md) |
| REQ-SEC-003 人员／节点身份分离，实际 API／PEP 对象授权 | **Fleet 局部具备，全局未满足** | 实现：[index.ts](../../../governance/src/index.ts)、[fleet-auth.ts](../../../governance/src/fleet-auth.ts)、[fleet-v1.ts](../../../governance/src/fleet-v1.ts)、[events-v1.ts](../../../governance/src/events-v1.ts)、[permission-pep](../../../bundles/permission-pep/index.js)；测试：`fleet-auth.test.mjs`、`node-agent/test/artifact-contract.test.mjs`、`governance/scripts/mtls-live-check.mjs` | S；E1-source；E2-source／E2-history（隔离 CA） | 大量 AST／RBR／KCX／MKT／管理路由无对象 PEP；Fleet 人员通常只检查租户成员，无动作权限；部分详情先查对象再 403，泄露存在性；DSH 工具 PEP 未覆盖所有 Connector 旁路 | Fleet 跨节点／跨租户与节点 Artifact 测试 NOT RUN；企业证书 NOT RUN。目标见[架构设计 §5.3](./architecture-design-package.md) |
| REQ-SEC-004 动作审批绑定执行事实并防篡改／重放 | **骨架存在，未满足** | 实现：[approvals.ts](../../../governance/src/approvals.ts)、[v1.ts](../../../governance/src/v1.ts)、[release-signing.ts](../../../governance/src/release-signing.ts)；测试：`governance/test/release-signing.test.mjs`、`asset-production` 相关测试源码 | S；发布签名为 E0-source；发布链有局部 E1-source／历史 | 通用审批信任请求体 approverId／requester／decidedBy；未完整绑定 TaskRun、action、resource、dataScope、payloadHash、policyVersion、expiresAt、nonce；无原子消费、撤权失效和业务结果分离；发布签名 v1 未绑定评估、目标范围、风险和策略 | 参数篡改、审批重放、取消／过期／撤权、业务 unknown 对账均无完整测试；既有签名测试 NOT RUN。目标见[架构设计 §5.5](./architecture-design-package.md) |
| REQ-SEC-005 有界离线租约 | **未满足** | 实现：[lease-v1.ts](../../../governance/src/lease-v1.ts)、[dsh-sdk-adapter.ts](../../../governance/src/dsh-sdk-adapter.ts)；节点上下文锁仅作反面对照 | S；实际离线租约 E0～E3 均无 | 自报 tenant／node／instance／action／scope／TTL；与 JWT_SECRET 共用截断 HMAC；verify 不重验签名；无 Assignment、Artifact、policyDigest、配额、持久 nonce 和恢复对账；节点未消费该租约；`ctxlease` 不是授权租约 | 离线验签、过期、篡改、配额、吊销 epoch、重放、恢复和高风险 fail-closed 全部 NOT RUN／无完整实现。目标见[架构设计 §5.6](./architecture-design-package.md) |
| REQ-SEC-006 secretRef、调用点解析、扫描、轮换审计 | **部分，未满足** | 实现：[compiler.ts](../../../governance/src/compiler.ts)、[release-signing.ts](../../../governance/src/release-signing.ts)、[dsh-sdk-adapter.ts](../../../governance/src/dsh-sdk-adapter.ts)、`context-delivery.ts`；测试：`compiler.test.mjs`、`context-*.test.mjs`、`artifact-contract.test.mjs` | S；E0-source／E1-source；真实 DSH 为 E2-history | 未证明所有 Connector／Tool／Artifact／日志只存版本化 secretRef；实际调用点 SecretResolver、轮换、最小暴露与审计未闭合；SDK 恢复 JSONL 仍需代码禁止敏感任务；原文和导出分权不足 | 秘密扫描、密文生命周期和出口覆盖测试 NOT RUN；真实 Secret Manager／轮换 NOT RUN。目标见[架构设计 §5.7](./architecture-design-package.md) |
| REQ-SEC-007 固定供应链、摘要签名、出口治理 | **部分，未满足** | 实现：[compiler.ts](../../../governance/src/compiler.ts)、[release-signing.ts](../../../governance/src/release-signing.ts)、`node-agent` Artifact 安全覆盖、[warehouse connector](../../../mcp-connectors/warehouse/server.py)；测试：`compiler.test.mjs`、`release-signing.test.mjs`、`artifact-contract.test.mjs` | S；E0-source／E2-source；部分 E2-history | 签名未绑定完整审批范围；warehouse 直接调旧 API，无权威 Principal／TaskRun／Approval／Lease 传播；Provider、Web、Connector、SOC 等出口无统一目的地／数据范围 PEP 与阻断审计；本地部署不能推断无出企 | 篡改／侧载与 DSH 出口测试 NOT RUN；全出口、真实业务 Connector 和企业出口代理 NOT RUN。目标见[架构设计 §5.7](./architecture-design-package.md) |
| REQ-SEC-008 全类别只追加审计、完整性、导出授权与审计 | **未满足** | 实现：[audit.ts](../../../governance/src/audit.ts)、[ledger.ts](../../../governance/src/ledger.ts)、[policy.ts](../../../governance/src/policy.ts)、[schema.sql](../../../governance/db/schema.sql) | S；统一审计 E0～E3 均无 | 只有 run_ledger／authz_log 查询；无统一 audit_event、actor／request／trace／tenant 全维关联、前后值摘要和完整性链；查询无租户与独立权限；无导出再次授权、manifest 和导出审计；旧 ledger 接受自报 who | 跨租户审计、raw／export 权限、append-only、hash chain、WORM、SOC 和导出审计均 NOT RUN／无完整实现。目标见[架构设计 §5.8](./architecture-design-package.md) |
| REQ-SEC-009 生产弱认证／明文／缺 mTLS／关闭验签失败关闭，E3 外部验收 | **本地／隔离部分具备，E3 未满足** | 实现：[production-config.ts](../../../governance/src/production-config.ts)、[tls.ts](../../../governance/src/tls.ts)、[release-signing.ts](../../../governance/src/release-signing.ts)、[node transport](../../../node-agent/transport.mjs)；测试：`auth-security.test.mjs`、`auth-flow.test.mjs`、`artifact-contract.test.mjs`、`governance/scripts/mtls-live-check.mjs` | S；E0-source／E1-source；E2-history（真实握手、临时隔离 CA） | 启动检查不是企业材料验收；脚本明确 `enterpriseCaVerified=false`、`externalWeComOAuthVerified=false`；真实企业微信回调、企业 CA 签发与轮换未联调 | 全部测试 NOT RUN；真实企业微信、企业 CA、生产轮换和业务系统 E3 NOT RUN。外部条件见[验收计划 §6](./acceptance-plan.md) |

## 3. 已核实可复用能力

1. **入口认证与身份分离**：`governance/src/index.ts:55-83` 对非公开路径校验 Bearer 或节点证书，人员状态、角色和租户成员每次请求重新读取。
2. **token 与 OAuth 合同**：`auth-tokens.ts` 校验签名、时间、issuer、audience；`auth.ts` 的 state／浏览器 nonce 只存散列、短时且一次性消费。它是自研两段式 HMAC token，不描述为完整 OIDC Provider。
3. **Fleet 对象归属**：`fleet-auth.ts` 沿 Node／Instance／Assignment／TaskRun／Snapshot 解析权威关系；`events-v1.ts` 从实例派生事件 nodeId／tenantId。
4. **生产启动与签名**：`production-config.ts` 对生产弱认证、TLS、mTLS、Secure Cookie 等失败关闭；节点以预置 Ed25519 公钥验 Release。
5. **局部工具与出口控制**：`bundles/permission-pep/index.js` 安装工具 allow／deny；编译器写工具白名单；正式节点和 SDK adapter 禁用部分会话日志、插件清单与 OTel。
6. **动态上下文**：TaskRun 创建时人员 principal 由服务端身份派生；动态段使用 X25519／HKDF／AES-GCM，绑定 TaskRun／Assignment／Snapshot 并一次性确认。

这些正例均有明确边界，不能据此声称全局安全链已闭合。

## 4. 关键负例与旁路

| 位置 | 静态事实 | 安全影响 |
|---|---|---|
| `governance/src/policy.ts:40-70` | 任意 user 查角色，只检查 allow | 不是当前主体 PDP，deny 可失效，未被真实资源路由消费 |
| `governance/src/v1.ts:29-39` | tenantId 来自查询参数，不传即不过滤 | 资产等列表可跨租户；成员与对象权限缺失 |
| `governance/src/v1.ts:149-191` | RolePackage 只核对精确版本、评估与发布 | 未核对资产与 Role 同租户或显式共享 |
| `governance/src/v1.ts:285-336` | 发布只要求 authenticated user | 无审批角色、租户和职责分离；范围变化未使签名失效 |
| `context-studio.ts`／`domain-studios.ts` | check-access／resolve／知识检索信任请求体 principal | roles／scopes 可伪造，源权限可被绕过 |
| `fleet-auth.ts:57-66` | 人员最终只做 tenantScope | 同租户成员不等于有 run.control／release.manage 等权限 |
| `auth.ts:101-107、158-235` | admin 全局判断；同步／吊销无独立管理动作 | 任意认证用户可触发敏感身份操作，admin 可越目标租户 |
| `lease-v1.ts` | 自报范围，DB verify 只看 revoked／expired | 不能作为节点离线授权凭证 |
| `audit.ts`／`ledger.ts` | 直接查询，无统一事件与权限；who 可自报 | 无完整性、隔离、原文／导出分权 |
| `v1.ts:42-63` | 全局 Idempotency-Key 直接重放首个响应 | 跨用户／跨租户响应重放；同 key 不同 payload 无 409；onSend 不能防并发重复 |

## 5. 测试与历史证据边界

| 范围 | 读取到的材料 | 本轮结论 |
|---|---|---|
| token／生产配置／OAuth | `auth-security.test.mjs`、`auth-flow.test.mjs`、生产配置实现 | 仅记录 E0／E1 测试源码；NOT RUN；mock Provider 不是企业微信 |
| Fleet 与租户 | `fleet-auth.test.mjs`、`tenant-admin-auth.test.mjs` | 有跨节点、跨实例、跨租户、伪造事件、撤权等测试意图；NOT RUN；不能外推全资源 |
| TLS／mTLS | `mtls-live-check.mjs`、归档 §9 | 历史临时 CA 真实握手为 E2-history；本轮 NOT RUN；不是企业 CA |
| 编译／签名／Artifact | `compiler.test.mjs`、`release-signing.test.mjs`、`artifact-contract.test.mjs` | 有 digest、工具绑定、篡改与出口覆盖测试意图；NOT RUN；签名范围仍不完整 |
| Context | `context-*.test.mjs`、context-delivery 实现 | 有预算、ACL 业务逻辑和密文生命周期证据；NOT RUN；principal 伪造和原文权限仍未闭合 |
| 审批／租约／审计 | 当前实现与 Schema | 缺参数篡改、nonce 重放、离线配额、审计完整性等覆盖；NOT RUN |

## 6. 总结

平台已有若干可复用安全组件，但“企业身份→租户成员→策略决策→实际资源 PEP→动作审批／离线租约→审计”的端到端链尚未闭合。REQ-SEC 9/9 均不能判定为满足；E3 0/9。详细优先级见[差距分析](./gap-analysis.md)，目标契约见[架构设计包](./architecture-design-package.md)，后续可重复验证见[验收计划](./acceptance-plan.md)。
