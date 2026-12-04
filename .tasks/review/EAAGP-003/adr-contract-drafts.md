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
| SEC-ADR-10 | Principal／Decision v2 向后兼容扩展（T4-CGATE C-02，提案） | Human／Manager／Security／MKT |
| SEC-ADR-11 | 三类市场审批 kind、payload 分派与 `market-install` 退役（T4-CGATE C-01／C-03，提案） | Human／Security／业务 Owner |
| SEC-ADR-12 | `dsh` Action 域与 DSH 资源主体身份（T4-CGATE C-01，提案） | Human／Manager／Security |
| SEC-ADR-13 | Manifest／Grant 的 RBR／AST 权威 digest 双绑定（T4-CGATE C-06，消费方扩展提案） | Manager／Security／AST／RBR |
| SEC-ADR-14 | v2.1 Migration 顺序扩展 V01S～V07S 与 W14M 依赖收口（T4-CGATE C-07，提案） | Manager／各域 Owner／DB |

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

MKT／DSH 向量扩展（T4-CGATE C-05 提案）：`actor_kind` 随 Principal v2 增补 `org-position`／`dsh-resource` 后，六段唯一键的段数与语义不变，但新主体类型必须各自成键、不共享首响应。[MKT／DSH 幂等向量草案](./idempotency-vector-mkt-draft.json)登记 9 个 requestHash 实算向量，覆盖岗位／资源主体隔离、`/api/v1/market/*` 新路由模板归一、DSH 资源注册重试、订阅参数变更重审与退役 `market-install` 全局 key 隔离。该草案与 SEC 草案一样须由 Manager 冻结进共享权威文件后才算跨域采用；SEC 侧不自行合并，也不改写既有 8 个 `IDEM-*` 向量。

顺序扩展（T4-CGATE C-07 提案）：既有 19-wave 关键链（W00→W15M）结论不变；[顺序扩展提案](./migration-sequence-extension-proposal.json)追加 V01S～V07S 七个 v2.1 wave，插入在 W13C／W10F 之后、W14M 之前，并把 W14M 的 `dependsOn` 扩展为包含全部 V* wave——即 MKT／DSH 的 Migration 必须先由各域审查、再由唯一合并人登记 `migrations.mjs`，不得抢跑。SEC 侧只提交提案：共享顺序文件由 Manager（唯一集成人）持有，本任务未修改。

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

## 12. T4-CGATE 跨域增量提案（状态 `PROPOSED_NOT_REGISTERED`）

本节只登记设计层增量：未修改共享 `docs/adr/`，未分配正式 ADR 编号，不构成实施授权。

| 提案 | 变更 | 机读落点 | 生效条件 | 回滚 |
|---|---|---|---|---|
| SEC-ADR-10 | Principal 增 `org-position`／`dsh-resource` kind 与 `subjectRef`／`orgPositionIds`／`resourceDigest` 可选字段；Decision 增 `decisionType`／`subjectKind`／`subjectId`／`action`／`reasonCodes` 可选字段；两侧 `schemaVersion` 由 `const` 放宽为 `enum` | [data-contracts.schema.json](./data-contracts.schema.json) `$defs.principal`／`$defs.decision`；[字段契约](./data-structures.md) §2／§2.2 | Manager 编号＋Security 审查＋MKT／AST／RBR 消费者确认 | 撤销可选字段声明与枚举成员、`schemaVersion` 收窄回 `const`；v1 文档与数据零影响 |
| SEC-ADR-11 | 新增 `market-listing-review`／`market-agent-grant`／`market-automation-subscribe` 三个审批 kind 及其 payload 契约；`market-install` 降为只读回放 | `$defs.approvalRequest.kind`＋三个 `$defs.approvalPayload*`；[字段契约](./data-structures.md) §3.1.1；注册表 `retirements` | Human 批准退役口径＋MKT 契约冻结＋QA 反例（参数变更 STALE、自审 409） | 删除三个 kind 与 payload `$defs`，kind 回到四值集合 |
| SEC-ADR-12 | 注册表新增 `dsh` 域（`dsh.resource.register`／`attest`／`heartbeat`）与 v2.1 的 `mkt.*` 目标 Action；`dsh-resource` 主体认证方法 `dsh-resource-attestation` | [action-registry.json](./action-registry.json)＋[注册表 Schema](./action-registry.schema.json) 的 domain／pattern；[权限矩阵](./permission-matrix.md) §1／§2.1／§3.4.1；参考模型与跨域检查脚本的 canonical 模式 | Manager 确认跨域模式同步＋各域路由登记（登记前无路由即默认拒绝） | 移除 `dsh` 枚举与模式成员；未注册的 `mkt`／`dsh` 条目不产生任何生产写入路径 |
| SEC-ADR-13 | ReleaseManifest／SessionManifest／ToolGrant／市场类审批的 canonicalPayload 同时绑定 RBR 版本事实（`releaseId／releaseContentDigest／artifactId／contentDigest`）与 AST 闭包事实（`dependencyClosureSnapshotId／dependencyDigest`） | [字段契约](./data-structures.md) §3.3；payloadHash 单点锁住两侧事实 | AST 闭包契约冻结（`closure-v1`）＋RBR 投影字段确认＋QA 反例（缺任一侧、`partial／truncated` 当真、digest 漂移） | 关闭双绑定校验，保留既有 payloadHash／RBR Round 对账；v1 审批事实不受影响 |
| SEC-ADR-14 | 追加 V01S～V07S 七个 v2.1 wave（SEC 契约→MKT Listing→Grant／订阅→DSH 注册→终止扩展→Console→SEC enforce），并把 W14M 的依赖收口到全部 V* wave | [顺序扩展提案](./migration-sequence-extension-proposal.json)；§10 顺序扩展段 | Manager 确认 owner 命名与目录归属＋各域 Owner 复核共享文件写入＋DB 审查 additive Migration | 删除提案文件即回到既有 19-wave 顺序；未应用任何 wave，未产生 Migration 或代码变更 |

共同不变量：不新增 `approvalRequest` 必填字段；六段幂等唯一键与 canonical 化算法不变；`registryId` 保持 `eaagp-action-registry-2026-11-06`，版本只由 `schemaVersion`／`aliasVersion` 表达；历史 v1 记录不回填新 kind 或新域。

## 勘误（2026-11-16，TC-MGR-07；只追加，不改上文）

- §12 L100 的「登记 **9 个 requestHash 实算向量**」应读作：登记 9 个向量，其中 **8 个为 requestHash 实算**（`MKT-IDEM-01`～`08`），第 9 个 `MKT-IDEM-09`（legacy `market-install` 全局 key 隔离）是隔离断言，没有 requestHash 实算。重算 8/8 一致见 `../EAAGP-004-v2/qa/dsh-cgate-batch-2026-11-14.md` §4。
- `data-structures.md:197` 写「登记 9 个向量」属实，不需更正。
- 依据：`../EAAGP-004-v2/qa/dsh-cgate-batch-2026-11-14.md` §4、§6 X3。

## REBASE-001-003 注记（2026-12-04）

> 只追加。第 40 行「当前无 MKT 正式路由，未实施前默认拒绝」保留。

HEAD `1824527` 上 `registerListingApi` 与 `registerGrantApi` 已注册。MKT 已有路由；本片补 PEP 与租户回填。默认拒绝只用于尚未接入 PEP 的旧路径和未登记动作。幂等、Principal、Decision、审批对象仍以本包 schema 为单份定义。本注记不修改 `action-registry.json`，不批准实施。Dev 4 P0 仍在 2026-11-17 冻结范围之外。
