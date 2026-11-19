# EAAGP-003 ADR 与共享契约草案

- 状态：全部 `proposed`；正式 ADR 编号均待 Manager 分配，未修改共享 `docs/adr/`，未改变任何接受状态。
- Human 仅批准任务启动，不代表批准权限、核心数据或外部制度。
- 权威细节：[Action 注册表](./permission-matrix.md)、[字段级 Schema](./data-contracts.schema.json)、[端到端设计](./architecture-design-package.md)。

## 1. 草案索引与生效条件

| 临时 ID | 主题 | 必要决策人 |
|---|---|---|
| SEC-ADR-01 | 仓内版本化 PDP＋统一 Principal／Decision | Human／Manager／Security |
| SEC-ADR-02 | 租户化角色、默认拒绝、ShareGrant／MKT 快照 | Human／业务 Owner |
| SEC-ADR-03 | 路由 security＋Resolver＋最终执行 PEP | Human／Manager |
| SEC-ADR-04 | 统一审批、RBR Round 一对一、canonical／nonce／结果核实 | Human／Security |
| SEC-ADR-05 | 独立 Ed25519 离线租约、配额、epoch、恢复对账 | Human／业务／Security |
| SEC-ADR-06 | append-only 审计、外部锚定、raw／export 再授权 | Human／合规／Security |
| SEC-ADR-07 | secretRef、单用途 Resolver、统一 Egress PEP | Human／Security |
| SEC-ADR-08 | BFF／治理中心／UI 状态与错误呈现 | Manager／Security |
| SEC-ADR-09 | expand／backfill／shadow／enforce／quarantine 与六段幂等键 | Human／Manager／DB／Security |

生效前需 Manager 编号与跨任务协调、Security 安全审查、Developer 可实施性评审、QA 可重复验收设计及 Human 重大决策批准。任何草案不得写成 accepted／已实现。

## 2. SEC-ADR-01：PDP 与 Decision

现有 `/authz/check` 信任调用者 user、allow-only、无对象／环境／上下文／策略版本且不被真实业务共同消费。采用仓内版本化 PDP Library＋域 ResourceResolver；OPA／OpenFGA 只保留后续适配，不替代本地事务、列表下推和最终 PEP。

Principal 使用 `kind／subjectId／tenantIds／selectedTenantId／status/membership/roleVersion／authn／runtimeBinding`；Decision 使用 `effect／reasonCode／decisionId／policyVersion／policyDigest／resourceDigest／requestHash／obligations`。显式 deny 优先，无精确 allow 默认拒绝，版本或归属不明失败关闭。

缓存绑定主体与三类身份版本、资源版本、Action、env、policyDigest 和执行上下文；普通只读 TTL≤30 秒，高风险每次重检。回滚上一不可变策略，不回退 allow-only。

## 3. SEC-ADR-02：租户、角色与共享

RoleAssignment 增加 tenant／environment／resource／dataScope 与可委派上限；全局 admin 仅按 Human 批准清单迁移，禁止自我提权。跨租户仅精确 ShareGrant，包含 source／target、resourceVersion、actions、dataScope、environment、时效和状态。

MKT `catalog.read／package.read／install.request／install.approve／install.execute` 分离；安装生成目标租户固定快照与来源证明，不自动获得 `rbr.role.execute`。当前无 MKT 正式路由，未实施前默认拒绝。

## 4. SEC-ADR-03：实际 PEP 接入

`index.ts onRequest` 只认证；路由声明 canonical Action、Resolver、tenant 来源、audit、approval／lease／idempotency。preValidation 查配置，preHandler 先幂等再 PDP，handler 在事务内复核 revision／tenant／digest，onSend 只脱敏。

AST／RBR 定位 `v1.ts` 与 `asset-production.ts`；Fleet 保留 `fleet-auth.ts`／`fleet-v1.ts` 对象链；Studio 去除 body principal 信任；DSH Bundle 是第一重工具 PEP，MCP／HTTP／warehouse／Provider／遥测／节点是最终执行 PEP。生产漏配 security 启动失败或默认拒绝，旧写口最终适配或 410／404。

## 5. SEC-ADR-04：审批、RBR Round 与执行

采用 ApprovalRequest／ApprovalDecision／ActionExecution；RBR ApprovalRound 是业务轮次投影，`rbr_round_id`、`(rbr_release_id,round)`、`approval_request_id` 各唯一，与 Request 一对一且同事务。跨服务只能版本化事件投影＋对账；孤立／digest 不一致 quarantine。

canonical JSON UTF-8、递归键排序、无空白，数组默认保序；schemaVersion 域分隔；UTC RFC3339；拒绝 NaN／Infinity／-0。payloadHash 覆盖 action／resource／scope／env／实际参数／target／artifact／policy。

状态 `PENDING／APPROVED／CONSUMED／REJECTED／EXPIRED／REVOKED／STALE／SUPERSEDED`。决策唯一 `(approval_id,round,approver)`；nonce 服务端高熵生成、只存 nonceHash，`(tenant_id,nonce_hash)` 唯一；Execution.approvalId 唯一。请求者不能自审，高风险按职责组 quorum。

消费锁顺序：Idempotency→Request→nonce／Execution→业务对象→Audit／Outbox。事务重读身份／对象／policy、重算实际 hash、原子 CONSUMED；提交后才外部调用。CONSUMED 不等于业务成功，明确回执才 SUCCEEDED；UNKNOWN 只对账，不盲重试，补偿另审批。

Release 签名 v2 绑定 approval／round／artifact／contentDigest／evaluation／selector／dataScope／risk／policy／payloadHash；v1 只历史回放。

## 6. SEC-ADR-05：有界离线租约

独立 Ed25519 `LEASE_SIGNING` 键与节点受信公钥，不复用 JWT／Release／Context 键，不截断签名。租约绑定 tenant／node／instance／assignment／artifact／contentDigest／policy／epoch／action 白名单／dataScope／quota／TTL／payloadConstraints。

R1 仅 offlineEligible；R2 默认在线，例外须 Human 动作级白名单；**R3 一律禁止离线**，该规则收紧历史设计，需显式批准。节点本地持久事务消费 nonce＋quota＋sequence＋Outbox，存储／时钟不可信失败关闭。

恢复按 `(node,assignment,lease,sequence)` 对账；缺事件、超配额、范围／digest 冲突、重复 execution 进入 quarantine 并停新租约。重复只去重，不重复业务。在线撤销立即收紧；离线不能即时撤权，只能短 TTL／小配额／epoch／恢复对账。

## 7. SEC-ADR-06：审计、完整性与导出

AuditEvent 关联 actor／tenant／resource／request／trace／decision／policy／approval／lease／execution／payload／result。本地业务与审计同事务；外部结果追加；应用角色只 INSERT／SELECT，订正新增 correctsEventId。

按 tenant＋UTC 日期＋writerPartition 分链；eventHash 覆盖去 hash 完整事件；独立 Audit 键签 checkpoint，外部 WORM 锚定链头／Merkle root。本地 hash 链不能单独防整链重写，缺锚点不得 VERIFIED。

`sec.audit.read／sec.auditraw.read／sec.audit.export` 独立；ExportJob 固定 filterHash／manifestDigest／classification／destination。申请、生成、下载、投递每阶段重新 PDP，含 raw 同时查 raw，目的地查 egress；READY 后撤权仍须拒绝下载。允许／拒绝导出动作本身再审计。保留、legal hold、隐私和加密擦除由 Human／合规决定。

## 8. SEC-ADR-07：秘密与出口

Asset／Artifact／Snapshot／日志／审计／UI 只存版本化 secretRef；构建明文扫描失败关闭。Resolver 仅在当前 PDP＋审批／租约后的 executionId 内单用途、短时、受控内存解析；秘密不进 API／事件／诊断。轮换审计 ref／version／影响，不记值。

Provider／Web／MCP／HTTP／SOC／对象存储／企业微信通知／遥测／导出统一 Egress PEP，检查服务身份、目的地、证书、最终重定向、classification、dataScope、payloadDigest 和 approval／lease。SDK 恢复日志只许显式非敏感任务，PEP 阻断敏感任务。未批准出口停止敏感调用，不以关闭扫描回滚。

## 9. SEC-ADR-08：Console 与状态

优先 BFF HttpOnly／Secure／SameSite；Bearer 保留时只短期内存，不在 URL／localStorage 存长期 token。`/auth/me` 权限摘要只作 UI 投影，selectedTenant 只作选择器。

治理中心覆盖身份权限、审批／RBR Round、租约恢复、审计导出、秘密出口与信任状态。401 重登录，403 safe reason／requestId，404 防枚举，503 授权不可用；UNKNOWN 显示对账而非成功；R3 无离线按钮；秘密值无展开入口；测试 CA／模拟 OAuth／企业身份清晰标记。回滚 UI 不放宽后端。

## 10. SEC-ADR-09：Migration 与幂等

顺序：expand→权威 backfill→shadow→分域 enforce→quarantine 持续处置。未知 tenant／owner／digest／Round／历史 key 不猜 default；shadow 不算完成；回滚保留新表和审计。

IdempotencyRecord 唯一键：

```text
(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)
```

处理前原子 IN_PROGRESS；同键同载荷完成返回首响应，进行中 409 IN_PROGRESS，异载荷 409 REUSED；不同主体／租户不共享。外部 UNKNOWN 保留 executionId 对账。历史全局 key 标 LEGACY_QUARANTINED，不回放旧响应。

## 11. HTTP 错误合同

| 条件 | HTTP | 对外 code |
|---|---:|---|
| 未认证 | 401 | AUTHENTICATION_REQUIRED |
| 无成员／无动作 | 403 | TENANT_MEMBERSHIP_REQUIRED／ACTION_DENIED |
| 未注册／歧义 Action | 403 | ACTION_NOT_REGISTERED／ACTION_ALIAS_AMBIGUOUS |
| 他租户详情／不存在 | 404 | RESOURCE_NOT_FOUND |
| 对象 revision 冲突 | 409 | RESOURCE_CONFLICT |
| 需要审批 | 403 或 409 | APPROVAL_REQUIRED |
| hash／重放／旧轮次 | 409 | APPROVAL_PAYLOAD_MISMATCH／APPROVAL_REPLAYED／APPROVAL_STALE |
| 租约无效／配额／对账 | 403／409 | LEASE_INVALID／LEASE_QUOTA_EXCEEDED／LEASE_RECONCILIATION_REQUIRED |
| 出口拒绝 | 403 | EGRESS_DENIED |
| 幂等并发／异载荷 | 409 | IDEMPOTENCY_IN_PROGRESS／IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD |
| PDP／归属存储故障 | 503 | AUTHORIZATION_UNAVAILABLE |
| 外部结果未知 | 202 | execution.state=UNKNOWN；不代表业务成功 |

安全审计可记录 OBJECT_TENANT_DENIED 等真实原因，但跨租户详情响应不泄露归属。新 reasonCode 可向后添加，不改旧义。
