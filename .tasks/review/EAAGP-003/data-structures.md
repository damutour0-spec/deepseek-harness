# 权限、审批、租约与审计字段级数据契约

- 状态：`proposed`；不是已执行的 PostgreSQL Migration。
- 机读 Schema：[data-contracts.schema.json](./data-contracts.schema.json)；完整正例：[data-examples.json](./data-examples.json)。
- canonical Action 以[机读注册表](./action-registry.json)为唯一来源，[权限矩阵](./permission-matrix.md)是其人工评审视图。
- 跨域幂等输入见[共享向量草案](./idempotency-vector-draft.json)；草案须由 Manager 放置为共享权威文件后才算跨域采用。MKT／DSH 扩展向量另见 [C-05 提案](./idempotency-vector-mkt-draft.json)，同样待 Manager 冻结。

## 1. 通用编码与派生边界

- JSON：UTF-8、递归对象键排序、无 insignificant whitespace；数组默认保序，只有契约声明为 set 的字段才按字典序排序。Unicode 不做有损归一；时间统一 UTC RFC3339；十进制以字符串表达；NaN／Infinity／-0 拒绝。
- `payloadHash = common.digest(canonicalPayload)`，其中 `schemaVersion` 在 payload 内用于域分隔；二进制先保存原始字节 SHA-256 引用，不把不可规范化对象直接混入。
- 所有 `*Id`、`tenantId`、身份状态、角色、资源归属、Node／Assignment／Artifact 关系均由服务端认证层、DB 或受信执行事实派生。客户端只提交选择器和业务参数。
- 哈希只证明内容一致，不证明业务授权；任何 consume／raw／export／download／delivery 都要重新 PDP。
- Schema 正例不含真实秘密、token、私钥、Cookie 或生产身份。

## 2. Principal／ResourceRef／Decision

| 字段 | 类型／必填 | 规则 |
|---|---|---|
| Principal.schemaVersion | string／必填 | `principal-v1`／`principal-v2`；v2 只放宽枚举与新增可选字段，未知版本仍拒绝 |
| kind | enum／必填 | 权威值 `human／node／service／runtime／org-position／dsh-resource`；后两者为 v2.1 新增，v1 文档与数据不得写入 |
| subjectId | string／必填 | 认证主体稳定 ID；不再以旧 `id` 作跨域权威字段 |
| tenantIds | string[]／必填 | 权威成员集合，可为空；不隐含 Action |
| selectedTenantId | string|null／必填 | 必须属于 tenantIds；节点选择唯一 tenant；只作选择器 |
| roles／attributes | array／object／必填 | 按 tenant／env／scope 的权威投影，可空 |
| statusVersion | integer／必填 | 用户／服务／节点状态版本；缓存绑定 |
| membershipVersion／roleVersion | integer／必填 | 撤权与缓存失效版本 |
| authn | object／必填 | method、strength、credentialId、authenticatedAt；method 枚举含 `dsh-resource-attestation`（mTLS＋挑战证明） |
| runtimeBinding | object|null／必填 | runtime 必填 taskRunId／assignmentId／artifactId／contentDigest，其余 kind 为 null |
| subjectRef | string／可选（v2） | 权威源指针：`org-position` 指向 HR／组织树岗位 ID，`dsh-resource` 指向 DSHResource ID；服务端派生，不接受调用方自称 |
| orgPositionIds | string[]／可选（v2） | human 主体当前生效的岗位成员集合（set 语义，字典序归一）；用于 `mkt.grant.request` 岗位能力判定 |
| resourceDigest | hash／可选（v2） | `dsh-resource` 主体的证明快照摘要；缺失或非权威值时高风险求值失败关闭 |

### 2.1 C-02 旧字段适配与拒绝边界

| 旧字段／值 | 权威字段／值 | 适配规则 |
|---|---|---|
| `actor` | `Principal` | 只接受服务端旧会话中的主体引用，再经 Principal Factory 重建；请求体 actor 直接忽略或 400 |
| `actor.kind=user` | `Principal.kind=human` | 仅在版本化适配层映射；新 Schema／事件不得再写 user |
| `actor.id`／旧 `id` | `subjectId` | 必须解析为认证主体稳定 ID，不接受调用者换 ID |
| `effectiveTenantId` | `selectedTenantId` | 仅在属于权威 tenantIds 时接受；不能覆盖 ResourceRef.tenantId |
| `decision=allow`／`effect=allow` | `effect=PERMIT` | 旧响应边界转换一次；内部 PDP 不保存小写 allow |
| `decision=deny`／`effect=deny` | `effect=DENY` | 默认拒绝同样显式记录 |
| `authzDecisionId` | `decisionId` | 同一次求值的同一不可变 ID；旧响应可作输出别名，审计权威字段只存 decisionId |

资源 tenant 永远由 ResourceResolver 沿权威对象关系派生。`effectiveTenantId` 既不是资源归属，也不能把 tenant_b 对象变成 tenant_a；两者冲突时返回对外防枚举错误并记录真实安全原因。

`ResourceRef` 必填 schemaVersion、type、id、tenantId、parentRefs、attributes、resourceVersion、resourceDigest。Resolver 从主从关系构造；parent 缺失或错误、tenant 冲突、digest 与当前权威对象不符均进入 quarantine 或拒绝，不能由客户端补齐。

| Decision 字段 | 规则 |
|---|---|
| effect／reasonCode | `PERMIT／DENY`；DENY 为默认，reasonCode 用稳定大写枚举 |
| decisionId／evaluatedAt | 每次求值唯一；审计可关联 |
| policyVersion／policyDigest | 不可变策略版本与摘要；不得只写“latest” |
| resourceDigest／requestHash | 绑定求值对象和实际请求，防缓存串用 |
| cacheKey／cacheExpiresAt | 只读缓存可空；包含主体、三类身份版本、资源版本与 digest、Action、environment、policyDigest、runtimeBinding、requestHash |
| obligations | approvalRequired、onlineRequired、leaseRequired、mfaRequired、auditProfile、redactionProfile；PEP 无法满足即 DENY |
| schemaVersion | `decision-v1`／`decision-v2`；v2 只新增可选字段，不改变 v1 必填集合与缓存键语义 |
| decisionType | 可选（v2）：`authorize／grant／revoke／subscribe／approve／terminate／review／dispatch`；缺省等价 `authorize`，v1 消费者可忽略 |
| subjectKind／subjectId | 可选（v2）：本次求值实际判定的主体，用于岗位（`org-position`）与资源（`dsh-resource`）主体；必须与 Principal 权威投影一致 |
| action | 可选（v2）：canonical Action，模式含 `dsh` 域；只存 canonical，不存别名／camelCase |
| reasonCodes | 可选（v2）：聚合的附加稳定原因码（大写枚举，set 语义）；`reasonCode` 仍是唯一主原因，二者冲突时以 `reasonCode` 为准 |

缓存键逻辑为 `tenant + kind + subjectId + statusVersion + membershipVersion + roleVersion + resourceVersion + resourceDigest + action + environment + policyDigest + canonical(runtimeBinding/approval/lease) + requestHash`。普通只读 TTL≤30 秒；高风险每次重检，不能只比较缓存键后沿用 PERMIT。environment、resourceDigest 或 runtimeBinding 任一改变都形成新求值输入；无法确认版本时失败关闭。撤权同事务更新权威版本、Outbox 与审计，不能只清一个进程缓存。

### 2.2 Principal／Decision v2 向后兼容扩展（T4-CGATE C-02 提案，状态 `PROPOSED_NOT_REGISTERED`）

- 扩展方式：只做 `const → enum`（schemaVersion）、只扩枚举成员、只新增可选字段。v1 的 12 项 Principal 必填与 12 项 Decision 必填一字不改，因此任何 v1 文档、数据与事件仍通过 v2 Schema（AST 参考实现继续产出 `principal-v1`）。
- 版本协商：解析器按 `schemaVersion` 选视图；`principal-v1` 若出现 `org-position`／`dsh-resource` 或任一 v2 可选字段即拒绝，不静默降级；未知 `schemaVersion` 一律失败关闭。
- kind 语义：`org-position` 是组织树岗位主体，判定前必须展开为权威成员 human 主体；`dsh-resource` 是已注册 DSH 资源主体，`authn.method=dsh-resource-attestation` 且必须携带 `subjectRef` 与 `resourceDigest`。两者都不是「服务账号」的同义词，不得用于绕过人类职责分离。
- 与 MKT／DSH 提案映射：`SEC-EXT-01` 的 `subjectType／subjectRef／orgPositionIds／tenantId／attrs` 分别落在 `kind／subjectRef／orgPositionIds／selectedTenantId／attributes`，不引入第二套 Principal 结构；`SEC-EXT-02` 的八类判定动作落在 `Decision.decisionType`，v1 消费者按 `authorize` 理解。
- 缓存与重评：v2 可选字段中只有影响授权结果的子集（`subjectRef`、`orgPositionIds` 摘要、`decisionType`、`action`）进入 cacheKey 输入；`resourceDigest` 或岗位成员集合变化必须重新求值，沿用 SEC-12 的失败关闭语义。
- 退役边界：`org-position`／`dsh-resource` 只用于 v2 新写入；历史 v1 记录不回填、不改写 kind。
- 回滚：关闭 v2 解析即退回 v1 视图（schemaVersion 收窄为 `const`、撤销可选字段声明）；本提案未注册前不产生任何 Migration。

## 3. ApprovalRequest／ApprovalDecision／RBR ApprovalRound

### 3.1 ApprovalRequest

必填：schemaVersion、id、kind、tenantId、requesterSubjectId、action、resourceRef、canonicalPayload、payloadHash、dataScope、environment、risk、policyVersion／Digest、requiredDecisionRule、nonceHash、status、round、rbrRoundId（可空）、createdAt、expiresAt、consumedAt（可空）、actionExecutionId（可空）、revision。

`ApprovalRequest.resourceRef` 必须满足统一 `ResourceRef` Schema，不能缩写成只有 type／id／tenantId 的匿名 object。`canonicalPayload` 至少包含 schemaVersion、action、resource、dataScope、environment、artifact／release／rbrRoundId（适用时）、实际业务参数、target、policyVersion／Digest。审批后任何字段改变都产生新 hash；旧请求按情况转 `STALE`，不覆盖原内容。

状态全大写：

```text
PENDING → APPROVED → CONSUMED
PENDING → REJECTED
PENDING/APPROVED → EXPIRED / REVOKED / STALE / SUPERSEDED
```

终态不得重新打开或复用 nonce。取消是 REVOKED 的原因；新参数创建 SUPERSEDED 后继请求，不在旧行改 payload。

### 3.1.1 v2 审批 kind 与 payload 契约（T4-CGATE C-03 提案，状态 `PROPOSED_NOT_REGISTERED`）

`market-install` 按 ADR-13 退役为只读回放（见注册表 `retirements` 的 `replacedBy` 映射）。v2.1 新写入使用三个按职责分离的审批 kind：

| kind | 权威 Action | 资源类型 | canonicalPayload 契约 | 一次性消费绑定 |
|---|---|---|---|---|
| `market-listing-review` | `mkt.listing.review` | ListingRevision | `$defs.approvalPayloadMarketListingReview` | payloadHash→nonceHash；审核方≠发布方 |
| `market-agent-grant` | `mkt.grant.approve` | UsageGrant | `$defs.approvalPayloadMarketAgentGrant` | payloadHash→nonceHash；岗位集合／固定版本／能力摘要任一变化即 STALE |
| `market-automation-subscribe` | `mkt.automation.approve`／`mkt.automation.review` | AutomationSubscription | `$defs.approvalPayloadMarketAutomationSubscribe` | parameterDigest／templateDigest 变化产生新 payloadHash 与新请求，不复用旧 nonce |
| `market-install`（退役） | 无新写入 | InstallSnapshot | 历史快照按 v1 解析 | `readAndReplayOnly`，新写禁止 |

- 校验方式：kind → payload 由 PDP 校验器按上表分派后独立校验；`ApprovalRequest.canonicalPayload` 仍先过通用规则（UTF-8 canonical、payload 内 `schemaVersion` 做域分隔、`payloadHash = digest(canonicalPayload)`）。本仓库的手写校验器不求值 `oneOf`／`anyOf`，因此分派不用组合子表达，避免机读检查退化为常量自证。
- 写入版本约束：三个新 kind 只允许出现在 `approval-v2`；`approval-v1` 遇到新 kind 拒绝且不静默降级，未知 kind 失败关闭。
- 必填集合不变：C-03 未新增 `approvalRequest` 必填字段，24 项必填与 RBR 投影继续一致。
- 职责分离：沿用 `requiredDecisionRule` 的 quorum／separationOfDuty；申请人≠审批人、发布方≠审核方，且 Grant 审批不继承 Listing 审核结论。
- 回滚：撤销三个 kind 与三个 payload `$defs` 即回到 v1 kind 集合；提案未注册前不产生 Migration，历史 `market-install` 快照仍可只读解析。

### 3.2 ApprovalDecision 与 RBR Round

`ApprovalDecision` 只追加，必填 approvalId、round、approverSubjectId、decision、reason、decidedAt、authnStrength、payloadHash、policyDigest。唯一键 `(approval_id, round, approver_subject_id)`；approver 仅取当前认证 Principal；payloadHash／policyDigest 必须等于所决策请求。

`rbrApprovalRound` 是 RBR 业务轮次投影，不是第二套审批事实：

- `rbr_round_id` 唯一；`(rbr_release_id, round)` 唯一；`approval_request_id` 唯一，一对一；`ApprovalRequest.rbrRoundId` 必须反向等于 Round ID。
- 必填 releaseId、round、artifactId、contentDigest、evaluationDigest、targetSelectorDigest、approvalRequestId、status、revision。
- Release 类请求必须 `kind=release`、`action=rbr.release.execute`；Request.resourceRef 指向同一 PackageRelease，round 与 Round 相同。
- Round 的 releaseId／artifactId／contentDigest／evaluationDigest／targetSelectorDigest 必须与 canonicalPayload 同名字段逐项相等；payloadHash 同时进入 Decision 和 Execution。
- RBR Round 与 ApprovalRequest 在同一 DB 事务同步；跨服务仅用版本化事件投影，并对账。错回指、孤立行、跨 Round nonce、任一 digest 不同均 quarantine，禁止 rollout。
- 新 Round 必须新 ApprovalRequest／nonce；旧 Round 转 SUPERSEDED，不能把已用 nonce 移给另一 Release。

nonce 由服务端生成高熵随机值，DB 只存 `nonceHash=SHA256(nonce)`；唯一键 `(tenant_id, nonce_hash)`。nonce 不是幂等键，也不进日志／审计明文。

### 3.3 Manifest／Grant 的 RBR／AST 权威 digest 双绑定（T4-CGATE C-06 提案，消费方扩展）

SEC 是依赖闭包的**消费方**：不计算、不缓存闭包，只按资产域权威契约 [role-closure-contract.json](../EAAGP-001/role-closure-contract.json)（`closureSchemaVersion=closure-v1`）核对字段存在性与相等性，并拒绝任何客户端自报闭包。

| canonicalPayload 字段 | 权威来源 | SEC 校验点 | 失败动作 |
|---|---|---|---|
| `releaseId`／`releaseContentDigest` | RBR PackageRelease | 与 ResourceRef 指向的同一 Release 投影相等 | `APPROVAL_PAYLOAD_MISMATCH`，不建 Execution |
| `artifactId`／`contentDigest` | RBR Artifact／构建事实 | 与 Round 同名字段逐项相等（SEC-17 既有断言） | quarantine，禁止 rollout |
| `dependencyClosureSnapshotId` | AST dependencyClosure（`closureSnapshotId`） | 必须是资产域服务端签发的快照 ID；不存在或过期即拒 | `DENY STALE_CLOSURE`，新审批重取 |
| `dependencyDigest`（＋可选 `closureDigest`） | AST dependencyClosure | 与快照内 `dependencyDigest` 相等；`partial`／`truncated` 为真时不得当完整闭包使用 | DENY，要求重新组包 |
| `evaluationDigest`／`targetSelectorDigest` | RBR 评估与目标选择 | 与 payload 同名值相等，进入 payloadHash | STALE，新建 Request／nonce |

- 双绑定含义：市场类审批（`market-agent-grant`／`market-automation-subscribe`／`market-listing-review`）与 SessionManifest／ReleaseManifest／ToolGrant 快照必须**同时**携带 RBR 侧版本事实与 AST 侧闭包事实；缺任一侧视为 payload 不完整，默认拒绝。
- 这些字段全部位于 `canonicalPayload` 内，因此 `payloadHash = digest(canonicalPayload)` 一次性锁住两侧事实；任一侧 digest 变化都产生新 payloadHash、新 ApprovalRequest 与新 nonce，旧请求转 STALE／SUPERSEDED，与 §3.2 的 Round 对账和 UsageGrant GR-INV-04 语义一致。
- 禁止 `latest`、别名与自报：闭包 ID、依赖摘要、内容摘要只能由服务端 ResourceResolver／RBR 投影解析后写入；请求体自报的 `dependencyDigest`／`closureSnapshotId`／`contentDigest` 一律忽略或 400。
- 参考模型：v2.1 把 AST 闭包两项纳入 SEC-17 已有的五类 digest 对账路径（消费方扩展），不新增场景编号、不改写既有断言语义；未实测的闭包服务与真实制品链保持 `NOT RUN`。
- 回滚：关闭双绑定校验后仍保留既有 payloadHash／RBR Round 对账，v1 审批与执行事实不受影响。

## 4. ActionExecution 与业务结果核实

必填 schemaVersion、id、approvalId、tenantId、action、nonceHash、payloadHash、requestHash、executorSubjectId、connector、businessReceiptRef／Digest（可空）、state、acceptedAt、startedAt／finishedAt（可空）、resultDigest／errorCode（可空）、reconciliationState。

### 4.1 同事务投影不变量

| 检查 | 必须成立 |
|---|---|
| Request↔Execution | Execution.approvalId=Request.id；Request.actionExecutionId=Execution.id；action／tenantId／payloadHash／nonceHash 相同 |
| 消费投影 | 一旦 Execution 已 ACCEPTED／RUNNING／SUCCEEDED／FAILED／UNKNOWN，Request 必须同事务为 CONSUMED，consumedAt 非空且不晚于 acceptedAt |
| 未消费 | PENDING／APPROVED 等未消费状态的 actionExecutionId／consumedAt 均为空；不存在孤立 Execution |
| RBR 投影 | Release 请求与 Round 同 round、同 release／digest；Round 与 Request 的 CONSUMED 投影一致，UNKNOWN 不回退为 APPROVED |

`ActionExecution.approval_id` 唯一。业务状态与对账状态严格分离：

```text
state: ACCEPTED → RUNNING → SUCCEEDED / FAILED / UNKNOWN
reconciliationState: NOT_REQUIRED
reconciliationState: PENDING → RECONCILED_SUCCEEDED / RECONCILED_FAILED
```

`state=UNKNOWN` 是不可变历史事实；对账只更新 reconciliationState 并追加带 executionId／businessReceiptDigest 的对账事件，不把 state 改成 RECONCILED_*。同一 executionId 与同一回执摘要重复对账只确认既有事实；同 executionId 出现冲突回执则拒绝覆盖、追加安全事件并 quarantine。

只有中心事务提交后才调用外部 Connector。`CONSUMED` 仅表示资格已用；必须凭 businessReceipt／可查询外部 ID／结果摘要核实 succeeded。超时为 UNKNOWN，UI 和 API 均不得显示成功；不支持查询／幂等的 R2／R3 写禁止盲重试。

消费事务锁顺序固定：**IdempotencyRecord→ApprovalRequest→nonce／ActionExecution→业务对象→AuditEvent／Outbox**。同一顺序避免双请求死锁；外部 HTTP／Provider 调用绝不放在 DB 事务内。

## 5. IdempotencyRecord

唯一键严格为：

```text
(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)
```

这是**六段唯一键**；requestHash 是独立不可变比较字段，不加入唯一键。字段另含 requestHash、state、responseStatus／responseBodyRef／responseDigest、executionId、createdAt／expiresAt、legacyState。`actor_kind` 枚举随 Principal.kind 同步扩展（新增 `org-position`／`dsh-resource`），六段唯一键的段数与语义不变。

`requestHash` 的 canonical 输入为 `{method, routeTemplate, pathParameters, query?, body}`：method 由服务端路由表大写；routeTemplate 必须使用已注册模板（如 `/api/v1/releases/:releaseId/execute`），不得把真实 ID 留在模板；pathParameters 保留真实路径参数；query 仅包含路由允许字段；body 为实际业务参数。Idempotency-Key、Authorization、Cookie、Principal、tenant／actor 自报字段和 trace 不进入 body hash。

| 情况 | 结果 |
|---|---|
| 首次 | 处理前原子插入 `IN_PROGRESS`，再进入业务 |
| 同 scope／key／hash，IN_PROGRESS | 409 `IDEMPOTENCY_IN_PROGRESS`，不第二次调用业务 |
| 同 scope／key／hash，SUCCEEDED／UNKNOWN | 返回首次状态与响应，不执行新业务；UNKNOWN 另走对账 |
| 同 scope／key，异 hash | 409 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD` |
| 不同 tenant／actorKind／actorId／method／routeTemplate | 独立键，不共享首响应 |
| 实际路径不同但路由模板与 path 参数相同 | 归一到同一模板；未注册实际路径拒绝，不猜测模板 |
| 历史全局 key | `LEGACY_QUARANTINED`；不猜 tenant／actor，不回放旧响应，不与新六段键合并 |

业务事务提交时原子更新记录、响应摘要和审计；失败是否可重试由稳定错误分类决定。共享向量必须覆盖同键同载荷、异载荷 409、跨租户、跨 actorKind、路由规范化和 legacy 隔离。

### 5.1 MKT／DSH 向量扩展（T4-CGATE C-05 提案，状态 `PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`）

[MKT／DSH 幂等向量草案](./idempotency-vector-mkt-draft.json)按同一六段唯一键与同一 canonical 算法登记 9 个向量（`MKT-IDEM-01`～`09`），补齐 v2.1 新路由与新主体类型：岗位／资源主体隔离（`org-position`／`dsh-resource`，对 C-02）、DSH 注册重试幂等、订阅参数变更重审、退役 `market-install` 历史全局 key 隔离。`requestHash` 全部由 `validation/common.py::digest` 实算，路由模板逐条对账到注册表 canonical Action。

草案不覆盖共享权威文件既有的 8 个 `IDEM-*` 向量，也不与其 ID 冲突；跨域采用与合并只能由 Manager（唯一集成人）冻结，冻结前不得当作共享权威引用。

## 6. OfflineLease／LeaseUsage

`OfflineLease` 签名 payload 必填 leaseVersion、leaseId、keyId、tenantId、nodeId、runtimeInstanceId、assignmentId、artifactId、contentDigest、policyVersion／Digest、revocationEpoch、allowedActions、dataScope、environment、riskCeiling、notBefore／issuedAt／expiresAt、maxTtlSeconds、quota、payloadConstraints、issuerDecisionId、signature。allowedActions 为精确白名单，禁止 `*`。

为兼容本轮参考模型，顶层另保留 `maxRuns` 与 `usedRuns`；它们是本地验证视图，**不是替代签名 payload 的权威字段**。权威配额在 `quota.maxRuns／maxToolCalls／maxBytes／perActionLimits`；maxRuns 必须与 quota.maxRuns 相同。签名覆盖完整 canonical payload，独立 Ed25519 key，不截断 HMAC，不复用 JWT／Release／Context 键。

`LeaseUsage` 必填 leaseId、nodeId、assignmentId、sequence、executionId、action、payloadHash、nonceHash、quotaDelta、occurredAt、resultDigest、businessReceiptDigest。节点在持久本地事务内消费 nonce＋quota＋sequence，存储不可用、时钟不可信、计数重启丢失均 fail-closed。

本地验证视图的聚合规则为：`usedRuns = sum(同一 leaseId 的唯一有效 LeaseUsage.quotaDelta.runs)`；一条 runs=1 的用量必须对应 usedRuns=1。重复 executionId／nonceHash 不重复计数；部分上传时 usedRuns 只反映已持久接收前缀，并标记待补齐，不得把后续 sequence 当作已连续。quotaDelta 逐项累加，任何维度超配额都 quarantine。

- R0：仅策略允许的本地低风险缓存动作。
- R1：仅 `offlineEligible=true`、短 TTL、小配额。
- R2：默认在线；只有 Human 批准的动作级白名单可例外。
- R3：一律禁止离线，不论是否持签名租约。
- 恢复按 `(nodeId, assignmentId, leaseId, sequence)` 连续对账。缺 sequence、乱序填补前的后续事件、超配额、重复 execution 冲突、时间／范围／digest 冲突均 quarantine、停止新租约；完全相同的重复只去重，不重执行业务。离线不能即时撤权，边界必须在 UI 明示。

## 7. AuditEvent／AuditCheckpoint／ExportJob

### 7.1 AuditEvent

必填：eventId、schemaVersion、chainId、sequence、tenantId、occurredAt、actorType、actorId、action、resourceType／Id、outcome、safeReasonCode、requestId、traceId、decisionId、policyVersion／Digest、payloadHash、executionId（可空）、classification、prevEventHash、eventHash、checkpointId（可空）、correctsEventId（可空）。

`outcome` 为 `PERMIT／DENY／ACCEPTED／SUCCEEDED／FAILED／UNKNOWN`；结果核实另追加 RECONCILED 关联事件，不覆盖 UNKNOWN。eventHash 对去掉 eventHash 的完整事件 canonical digest；prevEventHash 已在事件体内，不另拼接第二份。敏感原文只存受控 ref 和 digest；秘密／token／Cookie／私钥禁止进入。`actorType` 枚举随 Principal.kind 同步扩展（`org-position`／`dsh-resource`），`action` 仍只允许注册表 canonical 值。

本地业务写、授权事实与 AuditEvent 同事务；节点／Connector 以 eventId／executionId／sequence 幂等追加。应用角色只 INSERT／SELECT，UPDATE／DELETE 撤销；订正新增 correctsEventId。

### 7.2 AuditCheckpoint

必填 checkpointId、chainId、fromSequence／toSequence、headEventHash／merkleRoot、signedAt、keyId、signature、externalAnchorRef／AnchoredAt、verificationState。按 tenant＋UTC 日期＋writerPartition 分链。本地链不能防有权限者整链重写，独立 Audit 签名键和外部 WORM 锚点缺一不可。

### 7.3 ExportJob

必填 exportJobId、tenantId、requesterSubjectId、filterCanonical／filterHash、includesRaw、schemaVersion、rowCount、manifestDigest、classification、destination、status、requestedAt、expiresAt、downloadGrantHash（可空）、deliveryReceiptDigest（可空）。

`REQUESTED→AUTHORIZED→GENERATING→READY→DOWNLOADED／DELIVERED`，另有 DENIED／EXPIRED／REVOKED／FAILED。申请、生成、下载、投递每阶段重新 PDP；includesRaw 同时需要 `sec.auditraw.read`，目的地需 `sec.egress.invoke` 并对批准目的地集合实际求值。批准后再撤权，旧 downloadGrant 不得绕过；每次成功／拒绝导出动作本身再写审计。

## 8. 机读关系与数据库约束摘要

| 对象 | 必需唯一／外键／事务约束 |
|---|---|
| ApprovalDecision | `(approval_id, round, approver_subject_id)` 唯一；payloadHash／policyDigest 等于请求 |
| RBR Round | `rbr_round_id`、`(rbr_release_id, round)`、`approval_request_id` 各唯一；Request.rbrRoundId 反向相等；release／round／digest 对账 |
| ActionExecution | `approval_id` 唯一；`(tenant_id, nonce_hash)` 唯一；Request 同事务 CONSUMED 投影；UNKNOWN 历史不改写 |
| IdempotencyRecord | 六段唯一键；IN_PROGRESS 原子占用；requestHash 独立且不可变 |
| LeaseUsage | `(lease_id, sequence)`、`(lease_id, nonce_hash)`、executionId 去重；usedRuns 为唯一有效用量聚合；quota 单调且持久 |
| AuditEvent | `(chain_id, sequence)`、eventId 唯一；append-only；prev／event hash 连续 |
| ExportJob | filterHash／manifestDigest 不可变；download grant 短时散列；目的地不可静默改变 |

## 9. 本轮可执行检查

```bash
python .tasks/review/validation/run_validation.py --domain EAAGP-003
python .tasks/review/EAAGP-003/manager-design-acceptance-check.py
```

第一条只验证 Python 参考模型与 JSON 示例；第二条是 Manager 编写的跨对象设计检查。两者都不证明真实 DB 隔离级别、Fastify 路由、浏览器、企业 CA／OAuth、企业 Connector、SOC／WORM 或生产 E3。

## 更正注（2026-11-16，RBR 两阶段投影）

- 本文 L155「Round 与 Request 的 CONSUMED 投影一致」应读作**两阶段**：SEC Request=CONSUMED 而业务 receipt 未核实时，Round 只能是 `CONSUME_PENDING`；核实后才 `CONSUMED`。依据：C-03（cross-domain-joint-review §3.3）、002 架构 §18.2-18.4、2026-11-16 QA02-F01 修复。
