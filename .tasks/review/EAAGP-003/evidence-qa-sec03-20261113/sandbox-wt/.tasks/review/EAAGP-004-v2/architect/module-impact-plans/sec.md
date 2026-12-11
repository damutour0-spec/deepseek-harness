# 板块影响方案：SEC（安全、权限与审计）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约/SEC 注册表**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（SEC 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-8/10/13/14、[usage-grant-contract.md](../usage-grant-contract.md)、[execution-pool-and-dsh-registration.md](../execution-pool-and-dsh-registration.md)
- 基线：EAAGP-003 设计（C-01～C-07 已 PASS/DESIGN_ALIGNED，**未 QA/Human 验收**）；现状：`governance/src/{auth,policy,approvals,v1}.ts`、`approval` 与 `approvals` 两套表、`authz_log`、`normalized_run_event`

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| Principal | **扩展** | 新增 `subjectType=ORG_POSITION`（组织岗位集合）与 `resourcePrincipal`（DSHResource 身份）；不得用请求体自报身份作权威（C-02 原则） |
| Decision | **扩展** | 新增 decision 类型：grant/revoke/subscribe/approve/terminate/review/dispatch；统一 `effect/obligations/policyVersion/decisionId` |
| Action 注册表 | **扩展** | 新增 `mkt.*`/`dsh.*`（约 25 个）与新审批 kind；仍由 SEC 唯一注册表管理，MKT 只提案（`PROPOSED_NOT_REGISTERED`） |
| 审批 | **扩展** | 三类 kind：`market-listing-review`/`market-agent-grant`/`market-automation-subscribe`；`market-install` 退役；审批创建 API + payloadHash/expiry/kind 校验缺失（现状差距） |
| PDP/PEP | **扩展** | 新判定点：资源注册/attestation、Grant 能力裁剪、数据范围、执行模式、高风险复核、终止/配额；本地 PEP/Gateway PEP 由 SEC 决策驱动 |
| 审计 | **扩展** | 新增事件类型（Grant/Subscription/Session/Manifest/Lease/ToolGrant/Ready/Termination/Compensation）；字段扩展 actor/tenant/request/trace/版本/digest；导出再授权 |
| 密钥/信任 | **扩展** | Release/Manifest/Lease/ToolGrant/Ready 的 Ed25519 密钥、keyId、信任库、轮换；现有仅 `release-signing.ts` |
| ShareGrant | **语义对齐** | UsageGrant 与 ShareGrant 并存；撤权语义需覆盖运行中会话/资源（C-04） |
| 身份/组织 | **依赖** | 组织岗位数据源（OQ-28）缺失；离职/调岗联动吊销需扩到 Grant/Subscription |
| Secret Broker | **依赖** | KB/Model 短期 token（DD-27）；现状未见 broker 实现（待验证） |

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| SEC-EXT-01 Principal v2 | `{subjectType: USER|ORG_POSITION|SERVICE|DSH_RESOURCE, subjectRef, orgPositionIds[], tenantId, attrs}`；向后兼容旧 Principal；服务端权威、请求体只作选择器 | proposed |
| SEC-EXT-02 Decision v2 | `{decisionId, subject, resource{type,id,digest}, action, effect, reasons[], obligations[], policyVersion, obligationsRef, decidedAt}`；覆盖 Grant/订阅/复核/终止 | proposed |
| SEC-EXT-03 Action/kind 注册提案 | `mkt.*`/`dsh.*` 与新 kind 的注册申请（registryId/aliasVersion）；MKT 不直接写注册表 | proposed（PROPOSED_NOT_REGISTERED） |
| SEC-EXT-04 审批创建/决策扩展 | 创建审批（kind/payloadHash/expiresAt/policyVersion/subjectRef）；决策校验 payloadHash/过期/职责分离/kind/nonce 一次性消费 | proposed |
| SEC-EXT-05 审计事件扩展 | 事件类型/字段/保留/导出再授权；与 `normalized_run_event`/`authz_log`/`append-only` 对齐 | proposed |
| SEC-EXT-06 密钥与信任库 | purpose 隔离（release/manifest/lease/tool-grant/ready）、keyId、轮换重叠窗口、吊销 | proposed（OQ-42） |
| SEC-EXT-07 资源/会话撤权联动 | 撤销 Grant/订阅 → Lease/ToolGrant 失效 → 终止推送；离职/调岗批量撤销 | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action 命名与唯一注册表 | **需扩展**：新增 ~25 个 Action + 3 类 kind + `market-install` 退役标记；注册表 schema/alias 可能需扩展 | **不返工既有 Action**，但触发 C-01 的**增量注册与门禁扩展**（SEC 主导） |
| C-02 Principal/Decision 统一 Schema | **最直接受影响**：需新增 Principal 类型（ORG_POSITION/DSH_RESOURCE）与 Decision 类型（grant/review/terminate）；若 Principal schema 为封闭枚举，需新 schemaVersion | **可能触发 C-02 扩展性返工**（建议向后兼容 v2，旧字段保留；是否算返工由 Manager/SEC 判定） |
| C-03 审批聚合/状态/一次性消费 | 新 kind 复用现有审批生命周期；需 kind 枚举、payload schema 家族、nonce 一次性消费映射 | **复用，不返工**；需注册新 kind 与 payload 校验 |
| C-04 ShareGrant 与已部署实例政策 | UsageGrant 新增"会话使用权"与"运行中会话撤权"；H-SEC-02 四项参数（共享范围/期限/敏感原文/已部署实例撤权）需覆盖 DSH 资源/会话 | **需参数扩展与语义对齐**（Human 补参；不返工实现） |
| C-05 幂等唯一键与 canonical 向量 | 审批/Grant/订阅/Session 使用 `tenant+action+key` 与 canonical payloadHash；需新增共享向量 | **不返工**，扩展向量 |
| C-06 权威依赖闭包与 Artifact digest | SEC 的 Decision 需校验 Release/Artifact digest（来自 RBR/AST） | **不返工**，消费方扩展 |
| C-07 共享文件/Migration 顺序 | 新 SEC Migration（注册表/审批/审计字段）必须排入共享顺序；MKT 迁移不得抢跑 | **不返工**，Manager 更新顺序 |

**结论**：SEC 是**影响最大的板块**。不触发 C-01/C-03/C-05/C-06/C-07 的结构性返工，但：
- **C-02 大概率需要 v2 schema 扩展**（Principal/Decision 新类型）→ 建议 Manager 立项"C-01～C-07 增量复核（v2 扩展）"而非推翻重做；
- **C-04 需 Human 扩参**（覆盖运行中会话/资源撤权）；
- 所有注册表/审批/密钥变更**由 SEC 实施**，Architect 只出提案；本设计不得直接修改注册表。

## 4. 实施顺序与依赖

1. **SEC-1**：Action/kind 注册提案与审批创建 API + payloadHash/expiry/职责分离/nonce 扩展（S2 生效前提）。
2. **SEC-2**：Principal v2（ORG_POSITION/DSH_RESOURCE）与租户/岗位同步（OQ-28）。
3. **SEC-3**：Decision v2 与 PDP/PEP 判定点扩展（Grant/复核/终止/资源门禁）。
4. **SEC-4**：密钥管理与信任库（Manifest/Lease/ToolGrant/Ready）。
5. **SEC-5**：审计事件与导出扩展；撤权联动事件。
6. **SEC-6**：资源 attestation 信任（证书/节点密钥/吊销）。

**依赖**：AST/RBR（digest）、FLT（资源身份）、MKT（消费方）、Human（C-04/H-SEC-02 参数、OQ-42）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| Principal/Decision schema 变更破坏既有调用方 | 新版本并行、旧字段保留；灰度开关；契约测试双向兼容 | 关闭 v2 解析，回退 v1 |
| Action 注册遗漏导致 403 | 注册清单与 MKT API 清单逐条对账；启动自检 | 回退未上线 Action |
| 审批 payloadHash/过期校验引入后旧审批失效 | 历史审批只读；新决策才校验；迁移期兼容 | 关闭严格校验（仅审计告警） |
| 密钥轮换导致验签失败 | 重叠窗口 + 信任库双钥；监控 | 回退到旧 keyId（保留窗口） |
| 撤权广播失败导致运行中任务继续 | Lease TTL + revocationEpoch 兜底；告警 | 手动撤销 Lease/终止会话 |
| C-04 参数未定导致撤权语义不一致 | 先按"新动作拒绝 + 运行中终止 + 不改写历史"实现，参数待定 | 策略回退为"仅影响后续"（不符合 M-07，仅临时） |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-28 | 组织岗位数据源与人员归属同步（BLOCKER） | SEC + Human |
| OQ-29 | 资源 attestation 强度；设备合规声明是否硬门禁（BLOCKER） | SEC + Human |
| OQ-30 | 安全点/补偿/partial（BLOCKER，与 RUN/DSH） | SEC + Human |
| OQ-42 | 签名密钥归属/轮换/信任分发 | SEC + Human |
| C-04/H-SEC-02 | 共享范围/期限/敏感原文/已部署实例（含运行中会话）撤权参数 | Human |
| C-01～C-07 | 是否立项"增量复核（v2 扩展）"而非返工 | Manager + Human |
| — | `approvals` 表扩展 vs 新表；`approval`/`approvals` 两套表是否合并 | SEC + Manager |

## 7. NOT RUN

- 未修改 SEC 代码/Migration/注册表/共享契约；未创建 Action/kind；未实现 Principal/Decision v2。
- 未执行审批/审计/密钥/attestation 测试；未连接数据库。
- C-02/C-04 的"是否返工"结论为 Architect 建议，最终由 Manager/SEC/Human 判定。
