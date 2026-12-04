# EAAGP-003 权限与审计目标架构设计包

## 1. 任务、基线与交付边界

- Task ID：EAAGP-003；Requirement IDs：REQ-SEC-001～009，以及 AST／RBR／KCX／MKT／Fleet／RUN 关联资源动作。
- 指定代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`；本轮复核实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`，差异为 EAAGP-001 设计文档新增。
- 状态：`proposed`；本包是返工后的执行设计，不是生产实现声明，不是 ADR 接受状态。
- 配套权威材料：[机读 Action 注册表](./action-registry.json)、[Action／PEP 矩阵](./permission-matrix.md)、[字段级契约](./data-structures.md)、[机读 Schema](./data-contracts.schema.json)、[连续时序](./sequence-diagrams.md)、[实施切片](./implementation-slices.md)、[验收计划](./acceptance-plan.md)。

本轮只做设计、静态界面预览和 DESIGN-E0 参考模型。生产代码、Migration、真实 OAuth／CA／Connector／SOC／WORM、浏览器、QA／INTEGRATION／ACCEPTED 均不在本轮完成范围。

## 2. 已核实现状与问题定义

### 2.1 真实调用链

```text
浏览器 Bearer／节点 mTLS
 → governance/src/index.ts onRequest：认证、active、角色、租户成员读取
 → v1.ts / fleet-v1.ts / context-studio.ts / domain-studios.ts 各自处理
 → DSH／MCP／warehouse／节点等局部执行点
 → run_ledger / authz_log 等局部记录
```

可复用：Fleet 的 Node→Instance→Assignment／TaskRun／Snapshot 对象链；证书指纹只从 TLS socket 派生；OAuth state／nonce 散列；Release Ed25519 验签；生产配置 fail-closed；动态上下文密文绑定和一次确认。

### 2.2 必须修复的具体断点

| 断点 | 基线事实 | 目标差分 |
|---|---|---|
| PDP 脱离业务 | `policy.ts /authz/check` 信任调用者 user、allow-only，无 tenant／对象／env／context／版本；业务路由不共同消费 | 路由 security＋域 Resolver＋版本化 PDP＋实际 PEP |
| 列表／详情越权 | `v1.ts` 列表 tenant 查询参数可选；多个 AST／RBR 写路由无对象动作 | tenant／ABAC 下推；详情防枚举；写事务复核 |
| 身份可自报 | 部分 Studio 从 body 取 principal／roles／scopes；审批可取 requester／approver／decidedBy | Principal 只能由认证和权威 DB 派生 |
| 审批不可执行 | 无完整 payloadHash、nonce 原子消费、RBR Round 一对一和业务结果核实 | ApprovalRequest／Decision／ActionExecution 统一不变量 |
| 幂等可串号 | 当前全局 key 查首响应，preHandler 重放，onSend 才写结果；异载荷与并发未闭合 | 六段唯一键、处理前 IN_PROGRESS、409、历史 quarantine |
| 租约信任过宽 | 共享 JWT 秘密、截断 HMAC、自报范围、DB verify；无节点持久配额 | 独立 Ed25519、绑定／白名单／配额／epoch／恢复对账 |
| 审计与出口不闭合 | `audit.ts` 直查旧表；metadata／raw／export、外部锚定、统一出口未闭合 | append-only＋分链＋WORM；导出逐阶段再授权；Egress PEP |
| 界面不可走查 | 旧静态图只有概念卡片 | 权限、审批、租约、审计、拒绝、UNKNOWN 六条操作链 |

Marketplace 当前没有可核对的正式生产路由；所有 MKT PEP 均标 proposed，现状默认拒绝。测试 CA、模拟 OAuth、模拟身份不得升级为企业 E3。

## 3. 约束、冲突与决策建议

### 3.1 不可破坏的约束

1. AssetVersion、RolePackage、BuildArtifact、ApprovalRequest、ApprovalDecision、AuditEvent 不可变；修改生成新版本／新事件。
2. 评估、审批、Release、Assignment、TaskRun 必须绑定同一 contentDigest；生产禁止 latest／stable 代替精确版本。
3. 同租户成员不等于功能权限；显式 deny 优先，无精确 allow 默认拒绝；UI 不是 PEP。
4. 外部业务副作用不在本地 DB 事务中；中心资格先提交，再调用；UNKNOWN 不盲重试。
5. 历史 tenant／actor／owner／digest 不猜 default；冲突 quarantine，回滚不删除证据。
6. 秘密只存 secretRef；metadata／raw／export 分权；离线撤权窗口不可宣称是 0。

### 3.2 文档冲突

详细设计历史段落曾允许高风险动作持签名租约离线；本轮按最新启动约束收紧为 **R3 一律 fail-closed**。这是 proposed 决策变化，须在 ADR 评审中显式确认，不静默宣称旧文档已更新。

### 3.3 方案比较

| 决策 | 备选 | 建议与理由 | 回滚 |
|---|---|---|---|
| PDP | 扩旧 HTTP check／仓内 Library／OPA／OpenFGA | 近期仓内版本化 PDP＋统一 Resolver／Decision；主要问题是对象 PEP，而非缺策略语言。OPA／OpenFGA 后续适配，不替代本地事务与过滤 | 回上一不可变策略；敏感动作不降级 allow |
| PEP | 全局 Hook／Gateway／路由＋执行点 | 全局 Hook 只认证；路由 security＋域 Resolver；DSH／MCP／Connector／节点最终再验 | 分域回最近 enforce，不关认证 |
| 审批 | 两套并存／统一对象 | ApprovalRequest／Decision／Execution 统一；RBR Round 仅业务轮次投影 | 停新高风险执行，保留审批和对账 |
| 离线 | 在线 DB／共享 HMAC／独立签名 | 独立 Ed25519＋节点持久配额／sequence；接受有限撤权窗口 | 停新租约，在线对账 |
| 审计 | 普通表／本地链／外部锚定 | append-only＋分链 hash＋独立签名 checkpoint＋WORM；本地链不足以防整链重写 | 停 raw／export，保留链与锚点 |
| Console | 前端 token／BFF | BFF HttpOnly／Secure／SameSite 优先；UI 只做权限投影和状态解释 | 回 UI，不放宽 API |

重大权限、角色委派、跨租户 ShareGrant、R2 离线白名单、TTL／配额、审计保留与 WORM 均由 Human／对应 Owner 决策；Manager 决定正式 ADR 编号与实施排期。

## 4. 目标架构与统一执行契约

### 4.1 组件

```text
Identity Adapter / Node mTLS / Service Credential
        ↓
Principal Factory（subjectId、tenantIds、selectedTenantId、版本、authn、runtimeBinding）
        ↓
Route Security Metadata → Domain ResourceResolver → Versioned PDP → Decision
        ↓                                      ↘ deny audit
Domain Handler / Approval & Idempotency Tx / Lease PEP / Egress PEP
        ↓
Business DB + AuditEvent + Outbox（本地副作用原子提交）
        ↓
Connector / Node / Provider → businessReceipt／UNKNOWN → Reconciliation
```

核心对象和字段不得自行缩略，见[字段级契约](./data-structures.md)。Action 只存 canonical；旧别名仅在边界转换，未知／歧义别名拒绝。

### 4.2 路由元数据与启动门禁

```ts
security: {
  principal: 'human'|'node'|'service'|'runtime'|'human-or-node',
  action: CanonicalAction,
  resource: DomainResourceResolver,
  tenant: 'resource'|'selected-for-create',
  audit: 'metadata'|'sensitive'|'export',
  approval?: ApprovalRequirement,
  lease?: LeaseRequirement,
  idempotency?: 'required'|'optional'|'none'
}
```

- `index.ts onRequest` 只认证和构造 Principal／RequestContext。
- `preValidation` 校验 schema、Action 注册、路由配置；生产漏配 security 启动失败或默认拒绝。
- `preHandler` 先占用幂等，再 Resolver／PDP／obligation；不得在 `onSend` 才首次授权或占键。
- handler 只消费已解析 ResourceRef／Decision，写事务复核 tenant、revision、policy 和 digest。
- onSend 只脱敏和序列化；Outbox 处理外部通知，不补救准入。

### 4.3 决策、缓存、防枚举与撤权

1. 输入为 Principal／ResourceRef／canonical Action／Environment／RequestContext；显式 deny 优先， obligations 不可满足即 DENY。
2. Decision 带 decisionId、effect、reasonCode、policyVersion／Digest、resourceDigest、requestHash、evaluatedAt、cache 与 obligations。
3. 缓存键绑定 subject、status／membership／roleVersion、resourceVersion／Digest、Action、env、policyDigest、TaskRun／Assignment／approval／lease 和 requestHash。普通只读 TTL≤30 秒；高风险每次重检；版本不明失败关闭。
4. 列表先授权过滤再分页；跨租户详情统一 404。安全审计保留真实 OBJECT_TENANT_DENIED，但不给调用者。
5. 撤权事务更新权威版本、审批／租约状态、Outbox 与审计；不能只清本地缓存。在线高风险每次重检；可暂停运行另发命令并记录实际生效；离线只能短 TTL／小配额／epoch／恢复对账。
6. 运行中会话与 DSH 资源的撤权按 `M-07` 立即终止口径收敛（T4-CGATE C-04 落地，参数见 [Human 签批清单](./human-decision-checklist.md) 的「C-04 落地」表）：epoch 推送后新工具调用立即 DENY（在线目标 ≤5s），当前调用只在安全点（`SP0`～`SP3`）收尾，超宽限记 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN` 并保留 partial 事实，不回滚不可逆外部副作用；DSH 资源侧推进密钥版本／epoch 使 `dsh.resource.attest` 失效、停发 SessionManifest、撤销已下发租约。以上时限均为设计目标，未实测前不得当作已达成 SLA。

## 5. 端到端业务主线

以下每条都给出页面、真实 API 位置、对象、事务和审计；目标接口名为 proposed，当前文件只用于定位改造点。

### FLOW-01 权限管理与撤权（REQ-SEC-001／002／003／004）

1. **页面**：身份与权限工作区选择 tenant→成员→逻辑角色→查看 scope／版本→提交角色变更→模拟 Decision→双人确认→撤权。
2. **API／执行点**：现有 `auth.ts` 同步／撤销、`policy.ts` 角色／策略管理改造为 `sec.identity.sync`、`sec.membership.manage`、`sec.role.grant`、`sec.policy.*` PEP。
3. **对象／事务**：Principal、TenantMembership、RoleAssignment、PolicyVersion；事务写目标 tenant 的可委派范围、递增版本、撤权 Outbox、审计。
4. **拒绝**：他租户管理 403／404；自提权、超委派、敏感通配符 403；缓存版本不明 503。UI 显示 safe reasonCode、requestId，不展示他租户对象。
5. **交互反例**：user_a 在 tenant_a 有 `ast.asset.read`，用 tenant_b 的 selectedTenant 或伪造 roles 不得 PERMIT；角色撤销后下一高风险请求 DENY，未消费审批 REVOKED。

### FLOW-02 资产到岗位到发布（REQ-SEC-002／003／004）

1. **页面**：Asset 列表／详情→Draft 编辑→冻结→发布；RolePackage 依赖检查→Build→Release→ApprovalRound→rollout。
2. **真实位置**：`v1.ts` 的 AST／RBR 路由、`asset-production.ts` 的编译／评估／签名。目标 PEP 在 list／read／write／freeze／publish／compose／build／release 每个实际 handler，而非只在页面。
3. **对象／事务**：AssetVersion→Asset；RolePackage→Role；BuildArtifact→Package；Release→Artifact；ReleaseTarget→Instance→Node。compose 逐依赖 PDP，发布事务锁 Release revision，复核 evaluation／contentDigest／policy。
4. **审批关联**：RBR Round 与 ApprovalRequest 同事务一对一；`(releaseId, round)`、`rbrRoundId`、`approvalRequestId` 唯一。digest／selector 改变→旧 Round SUPERSEDED／STALE，新 Round／nonce。
5. **审计**：每次依赖允许／拒绝、packageDigest、evaluationDigest、payloadHash、round、executionId、目标批次与实际回执。

### FLOW-03 审批、原子消费与业务核实（REQ-SEC-004／008）

1. **页面**：申请摘要→canonical 参数只读视图→审批决策→执行状态→业务回执／UNKNOWN 对账。修改参数按钮只能“基于原参数新建申请”。
2. **API／执行点**：`approvals.ts` 改造申请／决策；最终 `run.tool.invoke` 或 `rbr.release.execute` 的实际 Connector 前执行 `sec.approval.consume`。
3. **canonical／锁**：按字段契约生成 hash；事务锁顺序 IdempotencyRecord→ApprovalRequest→nonce／ActionExecution→业务对象→Audit／Outbox。重读当前 Principal／Resource／policy，重算实际 payloadHash。
4. **唯一约束**：决策 `(approval_id,round,approver)`；nonce `(tenant_id,nonce_hash)`；Execution.approvalId 唯一。并发仅一行 CONSUMED、一条 Execution、一次 Outbox。
5. **外部结果**：中心提交后才调用 Connector；明确回执才 SUCCEEDED，超时 UNKNOWN；按 executionId／businessReceipt 对账，禁止盲重试。UI 将“批准”“已消费”“业务成功”分三行。

### FLOW-04 幂等并发与历史隔离（REQ-SEC-004／008）

1. 任何写 API 在处理前原子插入六段唯一键 IN_PROGRESS；requestHash 来自实际 canonical 请求。
2. 同键同载荷进行中→409 IN_PROGRESS；完成→首响应；异载荷→409 REUSED；不同主体／tenant／method／route 独立。
3. 业务、响应摘要、executionId、审计在同一 DB 事务完成；外部 UNKNOWN 保留键与 executionId，转对账。
4. 旧全局 key 标 LEGACY_QUARANTINED，不猜主体／tenant，不回放旧响应。测试向量覆盖历史 key 与新 key 相同字符串仍隔离。

### FLOW-05 Fleet／RUN 有界离线（REQ-SEC-005／006／008）

1. **页面**：Node→Instance→Assignment→Artifact→租约；显示 Action 白名单、dataScope、quota、epoch、TTL、离线撤权窗口和恢复 sequence。
2. **真实位置**：`fleet-v1.ts`／`fleet-auth.ts` 保留对象链；`lease-v1.ts` 替换签名与签发校验；node-agent 在本地执行前验签和持久占额；TaskRun／工具仍独立检查 `rbr.role.execute`／`run.tool.invoke`。
3. **签发**：中心校验 node／instance／assignment／artifact／contentDigest／policy／epoch／action／scope／risk；独立 Ed25519 签完整 payload，R3 不签。
4. **节点**：验受信 keyId、签名、可信时间、绑定、Action、dataScope、payloadConstraints；本地持久事务消费 nonce＋quota＋sequence＋Outbox，失败关闭。
5. **恢复**：按连续 sequence 对账；缺事件、超配额、范围／digest 冲突、重复 execution 进入 quarantine，停止新租约。重复上传只去重不重复执行；业务补偿不改台账。

### FLOW-06 知识、工具、秘密与出口（REQ-SEC-002／006／007）

1. **页面**：知识检索片段与 raw 按钮分权；Context preview／resolve 显示 Provider、TaskRun、budget；工具执行显示 secretRef 而非值；出口显示目的地与阻断原因。
2. **真实位置**：`context-studio.ts`／`domain-studios.ts` 去除 body principal 信任；DSH Bundle 是第一重 PEP，MCP／HTTP Gateway、warehouse、Provider／遥测代理是最终 Egress PEP。
3. **对象／守卫**：Runtime Principal 绑定 TaskRun／Assignment／Artifact；KCX 检索 ACL＋ABAC 下推；raw 独立；工具 envelope 绑定 dataScope／payloadHash／approval或lease。
4. **秘密**：Connector 在 executionId 范围内向 Resolver 取单用途短时资格，仅在受控内存解析；API／事件／诊断只出现 provider／path／version／keyId。
5. **出口**：检查 destination 服务身份／证书／最终重定向、classification、dataScope、payloadDigest、policy 和 approval／lease。未批准目的地在发送正文前阻断并审计。

### FLOW-07 审计查看、导出与外部锚定（REQ-SEC-008）

1. **页面**：metadata 时间线→trace／decision→raw 申请→导出申请→作业状态→短时下载／批准目的地投递→完整性验证。
2. **真实位置**：`audit.ts` 旧直查替换为 Audit query PEP；新增 ExportJob／Checkpoint 服务为 proposed；SOC／WORM 为外部执行点。
3. **写入**：本地业务与审计同事务；外部结果追加；应用角色 INSERT／SELECT，订正新增 correctsEventId。
4. **分权**：`sec.audit.read`、`sec.auditraw.read`、`sec.audit.export` 独立；含 raw 导出需 raw＋export，目的地另需 egress。
5. **再授权**：申请、生成、下载、投递均重读 Principal／版本／filter／classification／destination。READY 后撤权，下载必须 DENY／REVOKED；旧 grant 不可绕过，每次允许／拒绝再写事件。
6. **完整性**：分链 eventHash；独立 Audit 键签 checkpoint；外部 WORM 锚定链头／Merkle root；缺锚点不得标 VERIFIED。

## 6. 数据、API、事件与 Migration 契约

### 6.1 数据约束

完整字段见 Schema；数据库最低约束：

- ApprovalDecision `(approval_id,round,approver_subject_id)` 唯一；RBR Round 三个唯一键；ActionExecution.approvalId 与 nonceHash 唯一。
- IdempotencyRecord 六段唯一键；IN_PROGRESS 原子插入；requestHash 不可变。
- LeaseUsage `(lease_id,sequence)`、nonceHash、executionId 去重；配额持久单调。
- AuditEvent `(chain_id,sequence)`、eventId 唯一，append-only；Export filter／manifest 不可变。
- 所有权威外键沿 Asset／Role／Package／Artifact／Release／Instance／Node／TaskRun 主从链，不采用客户端 tenant／actor。

### 6.2 错误与并发

| 条件 | HTTP／code |
|---|---|
| 未认证／无成员／无动作 | 401 AUTHENTICATION_REQUIRED／403 TENANT_MEMBERSHIP_REQUIRED／403 ACTION_DENIED |
| 未注册／歧义 Action | 403 ACTION_NOT_REGISTERED／ACTION_ALIAS_AMBIGUOUS |
| 跨租户详情／不存在 | 404 RESOURCE_NOT_FOUND |
| 归属／策略不可用 | 503 AUTHORIZATION_UNAVAILABLE |
| 审批 hash／重放／轮次过期 | 409 APPROVAL_PAYLOAD_MISMATCH／APPROVAL_REPLAYED／APPROVAL_STALE |
| nonce／对象 revision 冲突 | 409 APPROVAL_REPLAYED／RESOURCE_CONFLICT |
| 幂等并发／异载荷 | 409 IDEMPOTENCY_IN_PROGRESS／IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD |
| 租约无效／配额／对账 | 403 LEASE_INVALID／409 LEASE_QUOTA_EXCEEDED／409 LEASE_RECONCILIATION_REQUIRED |
| 出口拒绝 | 403 EGRESS_DENIED |
| 外部结果未知 | 202 execution.state=UNKNOWN，不伪装 2xx 业务成功 |

### 6.3 expand→backfill→shadow→enforce→quarantine

1. **expand**：新增角色／策略／ShareGrant／Approval／Execution／Lease／Audit／Export／Idempotency 表和可空权威字段、索引；旧读不受影响。
2. **backfill**：按权威主从关系回填；全局 admin 由 Human 清单映射；历史幂等 key 隔离。NULL／冲突不清零就不能 enforce，禁访项进 quarantine。
3. **shadow**：候选策略只比较 Decision，不开放新权限；逐路由记录 allow／deny 差异、性能与归属缺口。
4. **分域 enforce**：Fleet→身份→AST→RBR→KCX／MKT→RUN／工具→审计；逐路由启用并禁旧旁路。MKT 无路由不伪造迁移完成。
5. **quarantine**：未知 tenant／owner／digest、孤立 Round、超界 LeaseUsage、冲突历史 key 只读隔离；禁止新写／发布／执行，保留取证。
6. 回滚只回应用／策略／UI，不删除新表／事件，不恢复任意 admin，不关闭认证或 PEP。已外发和已写业务走补偿。

## 7. 控制台交互与状态

[静态预览](./ui-preview.md)覆盖六个工作区：身份权限、审批与 RBR Round、租约恢复、审计导出、无权限／拒绝、外部 UNKNOWN。共同要求：

- 401 进入重新登录；403 不循环重试；404 不暴露他租户归属；503 显示授权不可用而非无权限。
- 按钮按 Action 投影，但直接 API 同 Decision；无成员显示待分配，不自动 default admin。
- 审批参数只读，变更新建申请；Round／Decision／Execution／businessReceipt 分行。
- 租约 R3 无离线入口；显示撤权窗口与 quarantine；审计 raw／export 分按钮；导出 READY 后仍可能 REVOKED。
- UNKNOWN 使用警示色和“对账”主按钮，不显示“成功”或“重试写操作”。
- secretRef 永不展开秘密值；开发／测试 CA／模拟 OAuth／企业身份有清晰环境标签。

## 8. 实施、验证与回滚

实施顺序与共享文件单写者见[实施切片](./implementation-slices.md)：S0 契约→S1 身份／幂等→S2 PDP／AST／RBR→S3 KCX／MKT→S4 审批→S5 Fleet／RUN→S6 审计／出口→S7 UI／旧写禁用→S8 E2／E3。Audit 初表在 S1 落地，S6 完成外部锚定。

证据等级：

- DESIGN-E0：canonical、注册表、状态机、并发参考模型、hash、配额、缓存、导出再授权和恢复对账；只证明设计规则。
- E1：隔离 PG／Fastify inject／mock OAuth，全 Migration、真实路由、DB 并发与撤权。
- E2：真实 HTTPS／mTLS、隔离 CA、DSH／节点／Connector、出口代理、WORM／SOC 测试实例。
- E3：企业微信、企业 CA、真实业务与企业安全设施签认。

本轮除 DESIGN-E0 外全部 NOT RUN。回滚不能消除已发生业务写、已外发数据、已下载导出或离线超界，必须业务补偿与安全事件流程。

## 9. 评审与 Human 决策卡

| ID | 待决策 | 建议 | 未批准时默认 |
|---|---|---|---|
| H-SEC-01 | 全局 admin 与租户角色映射、可委派上限 | 按 Human 清单迁移，禁止自提权 | 不迁移高权角色，默认拒绝 |
| H-SEC-02 | 跨租户 ShareGrant／MKT 安装 | 精确版本／Action／目标／env／时效；安装固定快照 | 跨租户拒绝，MKT 不开放 |
| H-SEC-03 | RBR Round 与统一审批一对一 | 同事务；跨服务投影必须对账 | 孤立／不一致 quarantine |
| H-SEC-04 | R2 离线白名单、TTL／配额；R3 收紧 | R2 默认在线；R3 永不离线 | 仅明确 R1 小范围，R2／R3 拒绝 |
| H-SEC-05 | 审计保留、raw／export、WORM／SOC | 外部锚定必需；导出逐阶段再授权 | raw／export 不开放 |
| H-SEC-06 | 缓存与撤权服务目标 | 普通只读≤30 秒，高风险每次重检 | 版本不明失败关闭 |
| H-SEC-07 | 外部 UNKNOWN 重试政策 | 只对账；可证明幂等且获批才可新动作 | 禁止盲重试 |

Security、Developer、QA 尚未因本设计而自动同意；Human 批准任务启动不等于批准上述权限。当前仅提交优化设计供评审，不进入 QA／INTEGRATION／ACCEPTED。

## ARC-04 更正注（Manager 裁定 2026-11-13 17:22，UTC+8）

> 只追加，不改上文；第 116、117 行原文未改。追加人：Architect。状态：**设计对齐注，待 QA 复核；`human-decision-checklist.md` 的数值变更待 li 在 001–003 验收时确认。** 详见 ARC-04 草稿 `./arc-draft-003-h12-diff-2026-11-13.md` 末尾「更正注（Manager 裁定 17:22 UTC+8，含 RUN 输入）」第 3 节。

依据：
- decision-log §6（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:144`「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）
- H-12（`../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md:34-39`「取消映射保持 D1/D2 不变」“`/pause` 返回 409”）
- OQ-50、OQ-51（`../EAAGP-004-v2/decisions/adopted-decisions.md:89`）
- RUN 说明 `./run-oq-arc04-2026-11-13.md`

1. **第 116 行**“可暂停运行另发命令并记录实际生效”：TaskRun 不支持暂停。撤权命中运行中任务时**只发取消命令**；“命令已发 ≠ 实际生效”分事件记录保留。本行其余内容不变。
2. **第 117 行**“安全点（`SP0`～`SP3`）……超宽限记 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`”：
   - 一期有效安全点从 SP1 起。升级顺序为 SP1 →（10s 停止宽限）→ SP2 `shutdown` →（10s 终止宽限，OQ-50）→ SP3 杀整树；证据截止 30s（OQ-51）。
   - 取消/SP3 路径终态记 `CANCELLED`；已在 `AWAITING_REVIEW` 的外部终止走 TERMINATED 链，记 `TERMINATED`。
   - `TERMINATED_PARTIAL` 不是状态，partial 事实以 `termination.partial` 标记保留；`TERMINATED_UNCERTAIN` 一期不写入。
   - 本行其余内容（在线 ≤5s、DSH 资源 epoch／租约撤销）不变。
   - 撤权自动触发运行中任务取消的调用方尚未接上，离线 Lease 到期的收口另见 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md`（DRAFT-ARC-OQ-01）。

## 补充注（D-20，2026-11-13 17:31 UTC+8）

> 只追加，不改上文。追加人：Architect。

依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:286`「D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）」，`:288`“修订 H-12:38 单段宽限。撤权强杀采用两段宽限：SP1 停止后等 10s……SP2 shutdown 后等 10s（OQ-50），然后 SP3 强杀；证据 30s 截止（OQ-51）”。

- 两段宽限已由 Human（li）采纳，修改了 H-12:38 的单段写法。
- 上方「ARC-04 更正注」第 265 行“升级顺序为 SP1 →（10s 停止宽限）→ SP2 `shutdown` →（10s 终止宽限，OQ-50）→ SP3 杀整树；证据截止 30s（OQ-51）”据此有效。
- 同一注中的 CANCELLED 口径（取消/SP3 路径）已入账于 `../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:277-284`「Manager 裁定 2026-11-13 17:30 — CANCELLED 适用范围」，由 li 在 001–003 验收时一并确认。

## OQ-52 Q4 同步注（2026-11-14，TC-P1-CLOSE-ARC-01）

> 只追加，不改上文：第 117 行、第 253–279 行「ARC-04 更正注」「补充注（D-20）」原文均未改。追加人：Architect（Grok Bot 执行者），2026-11-14（UTC+8）。依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` 第 412–421 行「OQ-52 收口（节点离线 / Lease 到期与终止码，追加，不改写原行）」，入账提交 `b7d5de4`（2026-11-13 23:29:51，UTC+8）。

1. **被取代的原句**：第 267 行末分句「`TERMINATED_UNCERTAIN` 一期不写入」。该分句来自决策日志第 281 行；决策日志第 421 行只替换第 281 行中的这一分句，有效口径改为「TERMINATED_UNCERTAIN 一期写入」（方案 3）。第 267 行前半句（`TERMINATED_PARTIAL` 不是状态，partial 事实以 `termination.partial` 标记保留）不变，与决策日志第 420 行一致。
2. **方案 3 的内容**（以 OQ-52 方案页 `./arc-draft-oq-offline-lease-expiry-2026-11-13.md` 第 43–52 行「选项 3：控制面终止链 → `TERMINATED_UNCERTAIN`」一列和第 54–59 行「推荐：选项 3」为准）：节点离线且 Lease 到期时，由控制面 sweep 收口（系统原因 `LEASE_EXPIRED`，代码已有该原因码，`governance/src/task-run-state.ts:63`）；`RUNNING`／`DISPATCHING` 走 `TERMINATION_REQUESTED → TERMINATING → TERMINATED_UNCERTAIN`（边已有，`task-run-state.ts:31-34`）；`CANCEL_REQUESTED` 需新增边进入终止链；迟到上报返回 409、终态不变，作为追加证据事件记录（需新增）。
3. **适用范围**：只对节点离线且 Lease 到期的收口路径生效。以下口径不变：
   - SP3 强杀路径一期仍记 `CANCELLED`（决策日志第 144–148 行 §6；第 421 行未改 §6）；取消路径记 `CANCELLED`（第 416 行）。
   - 复核到期、复核驳回、`AWAITING_REVIEW` 下的外部终止仍走 TERMINATED 链（第 417 行）。
   - 一期不新增 `OFFLINE_HALTED`（第 419 行）；离线到期收口不并入 `CANCELLED`（第 418 行）。
   - 因此第 117 行原文「超宽限记 `TERMINATED_PARTIAL`／`TERMINATED_UNCERTAIN`」仍按第 264–267 行读：超宽限升级 SP3 的记 `CANCELLED`；Q4 不恢复第 117 行这一写法。
4. **第 269 行「DRAFT-ARC-OQ-01」**：已分配正式号 OQ-52（方案页第 112–120 行「正式编号」），离线 Lease 到期收口口径以决策日志第 412–421 行为准。
5. **实现状态**：一期代码尚无控制面 Lease 到期 sweep，`CANCEL_REQUESTED` 进入终止链的边和迟到证据事件也未实现（方案页第 13–24 行、第 90–108 行）。本注只同步设计口径，不表示已实现；实现卡由 Manager 另开。
6. **未由入账原文覆盖、本注不自定的事项**（列为待 li 拍板）：
   - 方案页 §6 第 1–3 题（第 65–74 行）的勾选框仍为空。决策日志第 415 行的「Q1–Q3」指 `CANCELLED` 范围各条，和方案页题号不是同一组。方案页第 1–3 题是否随「方案 3」一并视为选定（自动收口：是；终态：`TERMINATED_UNCERTAIN`；迟到上报：只作追加证据、不改终态），待 li 确认。
   - 其他路径（例如 30s 证据截止到期未回传，`../EAAGP-004-v2/architect/immediate-termination.md:160`「到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警」）一期是否也写入 `TERMINATED_UNCERTAIN`，第 421 行没有涉及，本注不扩展。

## 注（2026-11-14，TC-P1-DSH-01 附带）：:293 的适用范围

:293「`CANCEL_REQUESTED` 进入终止链的边和迟到证据事件也未实现」：本句仅对 HEAD 成立；工作区已有 RUN-01 未提交实现（`governance/src/task-run-offline-sweep.ts` / `governance/src/task-run-late-report.ts`），待 li 授权提交，见验收包勘误（`../EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`「更正与勘误」二-4，:176）。原行不改。

## §6.2 勘误注（D-04-E1，2026-11-19）

本条为追加勘误，不改 §6.2 原文表（第 193–205 行）。决定来源：Manager 于 2026-11-19 转达，SEC 已把发布签名缺配从 500 `INTERNAL` 改为 503 / `RELEASE_SIGNING_KEY_REQUIRED`，该码尚未写入本节；经理定了另走契约勘误批次，不与 SEC 代码卡混提。

正式编号：D-04-E1（Manager 2026-11-19 赋予）。原行不改。

### 增补码

| 条件 | HTTP／code |
|---|---|
| 发布签名私钥缺配或私钥文件不可读 | 503 RELEASE_SIGNING_KEY_REQUIRED |

含义与触发（据当前工作区 `governance/src/release-signing.ts` 只读核验；本批次未改该文件及任何 `governance/src`）：

- `loadReleaseSigningConfig`（以及调用它的 `signPackageRelease`）在无法得到发布签名私钥时抛出本码：未配置 `RELEASE_SIGNING_PRIVATE_KEY` 且未配置 `RELEASE_SIGNING_PRIVATE_KEY_FILE`，或已配置 `RELEASE_SIGNING_PRIVATE_KEY_FILE` 但文件不可读。错误对象带 `status`／`statusCode` = 503、`code` = `RELEASE_SIGNING_KEY_REQUIRED`。
- 例外（实现注释已写明）：`AUTH_DISABLED === 'true'` 时，缺私钥会在进程内生成临时开发密钥，不抛本码；「仅隔离开发环境提供便利；正式环境必须显式配置持久私钥」。
- 适用接口（已看到的调用）：`POST /api/v1/package-releases/:id/approve` 在事务内调用 `signPackageRelease`，其 `wrap` 把 `error.status`／`error.code` 映射为 HTTP 响应，故缺配应返回 503 本码，而不是 500 `INTERNAL`。`GET /api/v1/release-signing-keys` 与 `asset-production.ts` 的 `signManifestBody` 等也调用 `loadReleaseSigningConfig`；这些路径是否同样由边界映射为 503，本注不作未核验的断定。
- 与相近码的区别：同为 503 的 `AUTHORIZATION_UNAVAILABLE`（§6.2 原表「归属／策略不可用」）指授权／策略子系统不可用，不是发布签名密钥缺配。本码不是 §6.2 原 17 个具名目标码之一；当前实现注释写明「不进入 §6.2 的 17 个目标码」。`governance/src/error-codes.ts` 的 `TARGET_ERROR_CODES`／`TARGET_ERROR_STATUS` 仍只有这 17 个。本勘误批次不同步改 `error-codes.ts`。若要把本码纳入目标码集或 D-04 边界映射，须另开批次并由 Manager 裁定（第 18 类已是 202 + `execution.state=UNKNOWN`）。

正式编号为 **D-04-E1**。依据：本节原表不对 17 个具名码编号；本文件既有追加段为「ARC-04 更正注」「补充注（D-20）」「OQ-52 Q4 同步注」「注（TC-P1-DSH-01 附带）」，均非 §6.2 错误码表序号；本条是 D-04／§6.2 的第一条勘误。不占用 `.tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md` 的 E-xx 序列。

## REBASE-001-003 注记（2026-12-04）

> 只追加。第 39 行「Marketplace 当前没有可核对的正式生产路由」保留。

HEAD `1824527` 已注册 Listing 与 Grant API。现行口径：MKT 已有路由，补 PEP 与租户回填；未接 PEP 的旧路径维持默认拒绝。详见 `implementation-slices.md` §13。本节不批准实施。
