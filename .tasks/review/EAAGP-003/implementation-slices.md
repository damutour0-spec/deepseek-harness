# EAAGP-003 精确实施切片、迁移与回滚边界

- 状态：`proposed`；S0 为本轮设计，S1～S8 必须另获 Task Order 与人员分派。
- 建议唯一实施主责：Full-stack Developer C 按依赖串行；Manager 唯一集成，QA 独立验收。
- 关联：[目标架构](./architecture-design-package.md)、[Action／PEP 矩阵](./permission-matrix.md)、[验收计划](./acceptance-plan.md)。

## 1. 依赖、完整交付与共享单写者

```text
S0 契约批准
 → S1 expand／身份／幂等／Audit 初表
 → S2 Resolver／PDP＋AST／RBR backfill＋shadow
 → S3 KCX／MKT 数据权限
 → S4 审批／RBR Round／Execution
 → S5 Fleet／RUN 租约与恢复
 → S6 审计锚定／秘密／出口
 → S7 分域旧写禁用＋共享 UI 收口
 → S8 E2／E3
```

每片包含其 UI、API、Service、Migration、权限、安全、联调、自动化测试、文档、Demo、证据和回滚，不能只交单层。设计评审可并行，生产共享文件不可并行写。`enforce` 按 Fleet→身份→AST→RBR→KCX／MKT→RUN／工具→审计逐域门禁，不等待最后一次性开启。

| 共享区域 | 允许写入切片／顺序 | 精确边界与禁止事项 |
|---|---|---|
| `governance/src/index.ts`、Principal／Decision 类型 | S1 建立；S2 只兼容扩展；后续锁定 | onRequest 只认证／上下文；不得在全局 Hook 猜测所有资源；漏配 security 默认拒绝 |
| `policy.ts`、`fleet-auth.ts` | S1 身份／策略；S2 PDP；S5 节点扩展 | 保留 Fleet 对象链；旧 `/authz/check` 不得成为可绕过的唯一 PEP |
| `v1.ts` | S2 AST／RBR Resolver；S4 Release／审批；S7 旧写禁用 | 同一文件串行；S2 不同时重写审批；S4 不放宽 AST／RBR 动作 |
| `asset-production.ts`／Release 签名 | S2 构建 PEP；S4 签名 v2 | 先 digest／对象权限，再 approval／round 绑定；v1 只历史回放 |
| `context-studio.ts`、`domain-studios.ts`、warehouse／MCP | S3 权威 Principal；S4 envelope；S6 出口 | 顺序不可反；禁止匿名旧资产 API 和 body roles／scopes 旁路 |
| `sec-approvals.ts`／`sec-approval-kinds.ts`／Execution／Outbox | S4 唯一主责 | 同一消费事务、唯一约束和外部 UNKNOWN；不在 DB 事务调用 Connector；`approvals.ts` 是 legacy 移动审批，保持不动（P0-3） |
| `lease-v1.ts`、node-agent、Fleet 恢复 | S5 中心→节点→恢复串行 | 不把 `ctxlease` 冒充授权租约；密钥／证书不入库入仓 |
| `audit.ts`、ledger、ExportJob、SDK adapter | S1 初表；S4／S5 事件；S6 完整性／raw／export／敏感阻断 | 历史只追加；前期事件不能成为“WORM 已完成”证据 |
| `console/src/App.tsx`、`api.ts`、共享组件 | 各片最小兼容；S7 唯一收口 | 权限仅投影；拒绝／UNKNOWN／quarantine 同步实现；直接 API 反例不可省 |
| Migration | 当前切片唯一 Migration writer；Manager 串行合并 | expand 先上线；backfill 独立；约束只在 shadow 达标后启用；回滚不 DROP |

## 2. S0：契约、路由清单与 Human 决策

- **交付**：canonical Action／旧别名、Principal／Decision／Approval／Round／Execution／Idempotency／Lease／Audit／Export Schema、真实路由—Resolver 表、错误、UI 状态、E0 场景。
- **路由清单门禁**：每个 AST／RBR／SEC／Fleet／RUN／KCX 现有路由有当前执行点与目标 PEP；MKT 标无路由／proposed；内部 Connector 和节点也列入，不只盘点 HTTP。
- **Demo**：Action 混淆拒绝、RBR 改 selector 新轮次、nonce 跨对象拒绝、撤权缓存、IN_PROGRESS、导出撤权、租约缺 sequence。
- **验收**：REQ-SEC 9/9 追踪；C-01～C-07 有闭合设计；所有 ADR 仍 proposed。
- **回滚**：撤回设计，无运行影响。

## 3. S1：expand、身份、撤权与幂等基座

### DB／Migration

1. `expand`：**本切片真需求是 `role_assignment` 租户化**。现有 `role_assignment`（`schema.sql:113-117`）主键为 `(user_id, role)` 且无 `tenant_id`；目标唯一键 `(tenant_id, user_id, role)`，按 expand（加列可空）→ backfill → swap 唯一键三步做，不 DROP 旧表。
2. **真正新增**：ShareGrant、三类身份版本、AuditEvent／AuditCheckpoint、ExportJob。**扩展已有**：`policy_versions`、`approvals`／`approval_decisions`／`approval_nonce`（Round／Execution 绑定）、`market_lease`／`policy_lease`、`authorization_decisions`／`authz_log`。**复用已建**：`idempotency_record`（`migration-v33-sec-pdp-idempotency.sql`）。**不重建**已实现的 8 张表（逐表见 §12.1）。
3. 历史全局幂等 key 复制为 `LEGACY_QUARANTINED` 只读证据，不猜 actor／tenant；新六段唯一键独立；旧 `request_idempotency` 不改结构、不替换 `v1.ts` 全平台钩子（P0-2）。
4. `backfill`：`role_assignment.tenant_id` 以 `user_tenants`（`migration-v31-tenant-authz.sql`）为准，一用户多租户展开为多行；全局 admin 等待 Human 清单，缺失／冲突 quarantine。
5. 回滚 Migration 不 DROP；停止新写、回应用，保留事件和隔离记录。

> P0-4 勘误：原文「新增租户化 RoleAssignment、PolicyVersion、ShareGrant、三类身份版本、Approval／Execution／Lease／Audit／Export 初表、新 IdempotencyRecord」已废止；以上为修订后的表清单，原文保留于 §12.1。S1 的表动作从「新增」改为「role_assignment 租户化 + 真正新增 + 扩展已有 + 复用已建」四组。

### API／Service／UI

- Principal Factory、BFF／会话、身份同步／revoke 管理 Action、目标 tenant 成员／角色管理、可委派上限、撤权 Outbox。
- 处理前原子 IN_PROGRESS；同键同载荷完成重放、进行中 409、异载荷 409；外部 UNKNOWN 保留 executionId。
- UI：登录／租户选择／无成员待分配／角色 diff／安全错误／撤权版本；开发身份明确标识。

### 验证与回滚

- E0 canonical／缓存键／幂等向量；E1 空库／既有库／重复 Migration、mock OAuth、跨主体 key、双线程 IN_PROGRESS、历史 key、撤权后下一请求与审批 REVOKED。
- Demo：管理员撤权→旧页面直接 API 拒绝；同 key 两主体不共享响应。
- 回滚上一应用／策略，禁止恢复任意用户 sync／revoke、任意 admin 或弱认证。

## 4. S2：PDP＋AST／RBR 权威回填与 shadow

### DB／Resolver

- 按 AssetVersion→Asset、Variant→Asset、RolePackage→Role、Artifact→Package、Release→Artifact、Target→Instance→Node 回填 tenant／parent／digest。
- 孤立父对象、跨租户未共享、digest 不明进入 quarantine；禁止 default。冲突清零或显式禁访后才加 FK／NOT NULL。

### API／PEP／UI

- 路由 security、Action 注册、版本化 PDP、deny／env／context／obligations、Decision 缓存与审计。
- AST list／read／draft／freeze／publish／deprecate／consume；RBR role／compose／build／release／target 全路由 Resolver。
- 列表授权下推再分页；详情 404 防枚举；compose 逐依赖 PDP；写事务复核 revision／tenant／policy。
- UI 资产／岗位／构建／发布按 Action 投影，safe reason／requestId；无 raw 不显示正文。

### shadow→enforce

1. shadow 同时计算旧／新 Decision，只记录，不以 shadow PERMIT 放行。
2. 输出每路由 allow／deny 差异、资源归属缺口、Resolver／PDP p95／p99、数据量和查询计划；每个差异有负责人和解释。
3. AST、RBR 分别满足路由 100% Resolver／PEP、直接旧 API 反例通过后，逐域 enforce；失败只回该域最近 enforce 构建。
4. Demo：本租户冻结资产；他租户 ID 404；consume-only 读 raw 403；未共享依赖不能 compose。

## 5. S3：KCX／MKT 数据权限与 Connector 主体传播

- **DB**：KnowledgeSource／Document／Snapshot／ContextProvider 权威 tenant／classification／权限版本回填；ShareGrant 约束；MKT 安装快照／来源证明新增表。
- **KCX**：检索从 req.auth／Runtime Principal 派生；ACL＋ABAC 下推；search／raw／snapshot／preview／resolve 分权；Context nonce 一次确认。
- **MKT**：当前无路由，只有批准后才新增 catalog／package／install API；可见、申请、审批、执行分离；固定双 tenant／digest；安装后仍需 `rbr.role.execute`。
- **Connector**：warehouse／MCP envelope 传播 Principal／TaskRun／Assignment／Artifact／dataScope／payloadHash／policy，禁止匿名旧 API。
- **UI**：知识片段／原文、Context 来源与 budget、MKT 来源／目标／安装状态；越权片段不返回，不只隐藏。
- **测试**：伪造 roles／scopes、search-only raw、跨 Snapshot、目录可见不可安装、安装后不可执行、Connector 旁路。
- **回滚**：关闭 raw／跨租户安装／受影响 Connector 新调用；保留元数据与安装事实，不删除证据。

## 6. S4：统一审批、RBR Round 与一次性执行

- **Migration**：ApprovalRequest／Decision／Execution、三个 Round 唯一键、决策／nonce／approval 唯一键、payloadHash、Outbox；历史两套审批只读映射，冲突 quarantine。
- **申请／决策**：approver 只取 req.auth；职责分离／quorum／strong authn；canonical hash；状态含 STALE／SUPERSEDED；修改新建 Round／Request／nonce。
- **同事务**：RBR Round 与 Request 一对一；若未来跨服务，只版本化事件投影并对账，不一致禁止 rollout。
- **消费**：固定锁顺序，重读 Principal／Resource／policy，重算实际 hash，唯一 nonce＋Execution，CONSUMED＋Audit／Outbox；提交后才 Connector。
- **结果**：ACCEPTED／RUNNING／SUCCEEDED／FAILED／UNKNOWN 分事件；明确 receipt 才成功；UNKNOWN 对账。
- **Release 签名 v2**：绑定 round／approval／evaluation／selector／scope／risk／policy／payloadHash；v1 只历史回放。
- **UI**：canonical diff、Round／Decision／Execution／receipt 分行，审批后只读，UNKNOWN 对账按钮。
- **测试**：自审、同人重复 quorum、跨对象 nonce、两请求消费、selector 变化、过期／撤权、业务 UNKNOWN、外部调用计数。
- **回滚**：停受影响高风险新执行；保留 Request／Execution／Outbox；不重开 CONSUMED、不复用 nonce。

## 7. S5：Fleet／RUN 租约与恢复

- **Migration**：独立租约键元数据、lease-v2 绑定、quota／epoch、节点 LeaseUsage／nonce／sequence、中心对账／quarantine；旧 HMAC 租约停新签，历史只读。
- **中心**：签发前校验 Node／Instance／Assignment／Artifact／policy／Action／scope／risk；在线 revoke＋epoch；R3 永不签。
- **节点**：受信 Ed25519 公钥、完整签名、可信时钟、绑定、白名单；本地持久事务消费 nonce＋quota＋sequence＋Outbox，重启不丢。
- **RUN**：TaskRun 创建独立 `rbr.role.execute`＋`run.task.create`，控制 `run.task.control`，工具 `run.tool.invoke`；事件只追加。
- **恢复**：连续 sequence、配额、范围、digest、businessReceipt 对账；缺失／超界 quarantine；重复只去重。
- **UI**：租约全绑定、配额、TTL、撤权窗口、sequence 缺口、R3 无离线按钮、quarantine。
- **测试**：E1 签名／配额／撤权；E2 真实节点断网／重启／篡改／超配额／R3／恢复冲突。
- **回滚**：停新租约与离线动作，在线对账；已发生业务写走补偿，不改台账。

## 8. S6：审计、秘密与统一出口

- **DB**：AuditEvent 全类别、分链／Checkpoint、ExportJob、secretVersion、EgressPolicy、SOC 游标；应用角色 INSERT／SELECT。
- **Audit**：本地业务＋审计同事务；订正新增 correctsEventId；独立 Audit 键签名＋WORM 锚点；缺锚点不 VERIFIED。
- **raw／export**：独立 Action；申请／生成／下载／投递每次 PDP；含 raw 双权限；目的地 Egress；每次动作再审计。
- **SecretResolver**：executionId 单用途短时解析；值不进 API／日志／审计；轮换只记 ref／version。
- **Egress**：Provider／Web／MCP／warehouse／SOC／遥测／导出检查目的地／证书／重定向／分类／范围／hash；敏感 SDK 恢复任务代码阻断。
- **UI**：时间线／trace／raw 申请／ExportJob／撤权后下载拒绝／WORM 状态／secretRef／出口阻断。
- **测试**：append-only、链篡改、缺锚点、READY 后撤权、重定向逃逸、秘密扫描、SDK 敏感阻断；E2 测试 WORM／SOC。
- **回滚**：停 raw／export／敏感调用；保留链／checkpoint；不删事件或关闭扫描。

## 9. S7：共享 UI 收口、分域旧写禁用

- **后端**：旧 assets／tasks／ledger／审批写口适配上文同一 PEP，或明确 410／404；内部 Connector 直接调用也纳入。
- **UI**：六个治理工作区与业务页共享 `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState` 组件；字段与 Schema 对齐。
- **会话**：BFF／HttpOnly／CSRF／state／nonce；401 重登录、403 不循环、404 防枚举、503 授权不可用、UNKNOWN 对账。
- **测试**：`npm run test:ui`＋真实浏览器；每个 UI 用直接 API 重放允许／拒绝；旧写口、无运行时异常、可访问性。
- **回滚**：只回 UI；后端 enforce 与旧写禁用不放宽。

## 10. S8：E2／E3 与投产门禁

- E2：真实 HTTPS／mTLS、隔离 CA、DSH／节点／Connector／出口代理、WORM／SOC 测试实例。
- E3：企业微信、企业 CA、真实业务写／回执、SOC／WORM 企业材料与责任人签认。
- 执行相关模块测试、core／ui、集成 `npm test`、全 Migration、真实 TLS、故障与回滚；每项记录当次命令、环境、数据和证据。
- 外部失败停相关高风险能力，不回退弱认证；测试 CA／mock OAuth 永不填写 enterpriseVerified=true。

## 11. 每片退出与回滚证据

Completion Report 必须包含 Requirement ID、负责目录、接口／Migration 影响、实际路由 PEP、权限与审计、测试命令与结果、证据路径、未覆盖项、外部条件、回滚和 QA 结论。以下任一项缺失不得声称切片完成：

1. expand 可重复、backfill 冲突有清单、shadow 差异有解释、enforce 路由 100%、quarantine 仍默认拒绝。
2. 允许与拒绝同时断言响应、DB 副作用、Audit、Outbox 和外部调用计数。
3. 回滚保留新表／事件，不关闭认证／PEP，不恢复全局任意 admin。
4. 已外发／已写业务不被技术回滚伪装为已撤销；进入独立补偿流程。

## 12. 勘误注与 rebase 记录（22c4d795 → daed91a）

- 设计基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`（2026-11-06）。
- Dev 评审基线：`daed91a`；`git rev-list --count 22c4d795..daed91a` = **86**。
- 本记录复核时工作区 HEAD：`97b9cf0`（`daed91a` 之后 +10 提交，含 `ed86f21`「PEP/PDP Principal+Decision+policyDigest+filterScope，幂等六段键基座」）。
- 口径：**已有** = 基线之后已在库／已注册路由；**复用** = 已有实现，本切片只补 PEP／契约／UI；**增量** = 本切片真正新增的代码、表列或路由。
- 总原则：§1 共享单写者表仍是串行依据；凡本文件前文与本节不一致处，以本节为准。已有路由不得重新注册，已有表不得重建；完成报告分「本轮新增」与「复用已验证」两栏。

### 12.1 P0-4 勘误：S1 不是「新增初表」，真需求是 `role_assignment` 租户化

**原文（已废止）**：§3 S1 的「新增租户化 RoleAssignment、PolicyVersion、ShareGrant、三类身份版本、Approval／Execution／Lease／Audit／Export 初表、新 IdempotencyRecord」。

**事实（2026-11-17 复核）**：下列表已在库并被既有路由使用，S1 不得重建：

| 表 | 建表迁移 | 现状 |
|---|---|---|
| `policy_versions` | `migration-v31-detailed2.sql` | 策略版本表已存在 |
| `approvals` | `migration-v31-detailed.sql`，`migration-v32-sec-approvals.sql` expand | SEC 审批主表已存在 |
| `approval_decisions` | `migration-v31-detailed.sql`，`migration-v32-sec-approvals.sql` expand | 决策表已存在 |
| `approval_nonce` | `migration-v32-sec-approvals.sql` | nonce 表已存在 |
| `market_lease` | `migration-v32-deliv-session.sql` | 市场租约已存在 |
| `policy_lease` | `migration-v31-lease.sql` | 策略租约已存在 |
| `authorization_decisions` | `migration-v31-detailed2.sql`，`migration-v33-sec-pdp-idempotency.sql` expand | PDP Decision 已存在 |
| `authz_log` | `schema.sql` | 授权审计已存在 |

另有 `idempotency_record` 已由 `migration-v33-sec-pdp-idempotency.sql` 建立（六段键），也不得新建。

**真需求**：`role_assignment` 目前是全局 user→role 表（`schema.sql:113-117`，主键 `(user_id, role)`，无 `tenant_id`），必须租户化：

1. `expand`：新增 `tenant_id`／`environment`／`data_scope`（先可空）与索引，保留旧主键。
2. `backfill`：以 `user_tenants`（`migration-v31-tenant-authz.sql`）为唯一租户权威；一个用户多租户展开为多行；全局 admin 等无租户来源的行走 Human 清单，缺失／冲突进入 quarantine 表并出报告。
3. `swap`：目标唯一键 `(tenant_id, user_id, role)`；旧 `(user_id, role)` 主键在 shadow 达标后移除，不 DROP 表。
4. 应用层读取（`index.ts:103` 的 `SELECT role FROM role_assignment WHERE user_id=$1`）改为按选定 tenant 过滤；未选定 tenant 时 fail-closed。

**不重复建表**：原「Approval／Execution／Lease／Audit／Export 初表」拆成「扩展已有」与「真正新增」两组：
- 扩展已有：`policy_versions`、`approvals`／`approval_decisions`／`approval_nonce`、`market_lease`／`policy_lease`、`authorization_decisions`／`authz_log`。
- 真正新增：ShareGrant（单写者归属待 X-1 裁定；若 003 拥有则建表，001 只读视图）、三类身份版本、AuditEvent／AuditCheckpoint、ExportJob。

### 12.2 P0-2 对齐：幂等键不由 003 S1 新建

- `idempotency_record` 已在 `migration-v33-sec-pdp-idempotency.sql` 建立；唯一键 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`，`request_hash` 独立比较。
- 旧 `request_idempotency`（`migration-v31.sql:103`）不改结构、不改读取路径；`v1.ts:48-70` 的全平台旧钩子保留，仅 `/api/v1/assets*` 前缀跳过并走 `idempotency.ts` 的 canonical 记录。
- 003 负责的是**全平台迁移波次**（enforce 时把非资产路由迁到六段键），不是重写 001 的资产前缀适配；001 只在资产前缀适配（X-5）。
- 历史全局 key 标 `LEGACY_QUARANTINED`，不回放旧响应；迁移前不猜 actor／tenant。

### 12.3 逐切片「已有／增量」

| 切片 | 已有（`22c4d795` 之后落地，2026-11-17 复核） | 本切片真正增量 | 处置 |
|---|---|---|---|
| S0 契约／路由清单 | `action-registry.json`（180 条，`aliases-v2`）、三包 schema、`implementation-slices.md`；各域路由已存在 | `$defs.authorizationRequest`（P1-13）、路由→Resolver→Action 全量映射、C-01～C-07 闭合 | 文档切片；无代码阻塞 |
| S1 expand／身份／撤权／幂等 | 8 张表（§12.1）、`sec-approvals.ts` 7 路由、`sec-resource-revocation.ts` 7 路由、`idempotency_record`、`authorization_decisions` expand | `role_assignment` 租户化（§12.1）、ShareGrant、三类身份版本、AuditEvent／AuditCheckpoint、ExportJob | 不重建 8 表；按 expand→backfill→swap |
| S2 PDP＋AST／RBR 回填与 shadow | `pdp.ts`（`AuthzPrincipal`／`AuthzDecision`／`policyDigest`／`filterScope`／`pushdownFilterScope`）、`/authz/check` 只信 `req.auth`、`authz_log`＋`authorization_decisions` 写入 | 路由 100% Resolver／PEP、AST／RBR tenant／parent／digest 回填、shadow→enforce 逐域门禁 | 复用 PDP 与 Decision 存储；增量补 Resolver 与 backfill |
| S3 KCX／MKT 数据权限 | `knowledge-studio.ts` 23 路由、`knowledge_acl_rules`／`knowledge_documents`／`knowledge_document_chunks`；`market/listing-api.ts` 7＋`market/grant-api.ts` 7 路由、`market_*` 表、`mkt.*` 44 动作；`index.ts:156/159` 已注册 | KCX／MKT 逐路由 PEP、tenant 回填、Connector Principal 传播、固定双 tenant 夹具 | 文档「MKT 无路由」作废（P1-12 另行修订）；本片复用已有路由 |
| S4 统一审批／RBR Round／一次性执行 | `sec-approvals.ts` 7 路由＋`approvals`／`approval_decisions`／`approval_nonce`、`sec-approval-kinds.ts` 7 kind、nonce／payloadHash／SoD／过期 sweep | ApprovalRound／ActionExecution／businessReceipt、签名 v2、RBR Round 一对一 | 只改 `sec-approvals.ts`／`sec-approval-kinds.ts`；`approvals.ts` 不动（P0-3） |
| S5 Fleet／RUN 租约与恢复 | `market_lease`、`policy_lease`、`lease-v1.ts`、`fleet-v1.ts` 27 路由、`task-run-review.ts` 8 路由 | lease-v2 绑定、quota／epoch／sequence、节点本地事务消费、中心对账／quarantine、TOOL_CALL 二期 | 复用现有租约与 Fleet 路由；增量补 v2 与恢复 |
| S6 审计／秘密／出口 | `audit.ts`、`ledger.ts`、`authz_log`；无 TRIGGER／WORM／`secretVersion`／`EgressPolicy` | AuditEvent 分类、分链／Checkpoint、ExportJob、secretVersion＋SecretResolver、EgressPolicy、SOC 游标 | 真正新增；缺锚点时对外 `PENDING_ANCHOR`，不显示 VERIFIED |
| S7 共享 UI 收口／分域旧写禁用 | `console/src/api.ts`（Vite 代理＋直接 fetch）、既有各域旧写路由 | BFF／HttpOnly／CSRF／nonce、共享 `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState`、旧写 410／404 | 复用现有 Console 页面与 API；BFF 为新增组件 |
| S8 E2／E3 | 无企业微信／企业 CA／WORM／SOC 材料 | 仅前置清单与证据口径 | **NOT READY**；不得作为开发切片 |

### 12.4 完成判据调整

1. S1 完成报告必须列「`role_assignment` 租户化」的 expand／backfill／swap 证据与 quarantine 清单；已实现的 8 张表只允许 expand，不得 `CREATE TABLE`。
2. S2／S4 的 SEC 改动只进 `sec-approvals.ts`／`sec-approval-kinds.ts`；`approvals.ts` 零改动。
3. 每片区分「本轮新增」与「复用已验证」；路由必须 100% 映射到 Action／Resolver 后才能 enforce。

## 13. REBASE-001-003 注记（2026-12-04，HEAD 1824527）

> 只追加。不改写上文，也不改写 2026-11-17 的 FROZEN 原文。该冻结记录已经把 Dev 4 P0 排除在冻结范围外；此排除在 HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 仍然有效。本节不是实施授权，也不修改 `action-registry.json`。
> 权威全文：`.tasks/in-progress/REBASE-001-003/rebase-evidence.md`。003 的契约是 001/002 rebase 的上游。

### 13.1 本包处置

- **事实源**：`action-registry.json` 为 `aliases-v2`，`ast.*` 44 条。Principal、Decision、`approvalRequest`、`actionExecution` 以本包 `data-contracts.schema.json` 为唯一对象定义。001/002 只用投影。
- **幂等（X-5）**：权威实现是 `governance/src/idempotency.ts`。唯一键含租户与主体，`requestHash` 单独比较。001 不得另建全局协议。新域进入只改这一模块的前缀清单，属于 003 的 enforce 波次。
- **U-09**：`role_assignment` 已有可空 `tenant_id` 与部分回填（`migration-v35`），主键仍是 `(user_id, role)`，没有 `environment` / `data_scope`，剩余行被写成 `'global'`。`fleet-v1.ts:859` 仍按用户读取、不带租户。剩余工作是补列、quarantine 清单、主键切换后的多租户展开，以及未选定租户时失败关闭。不建第二张表。
- **U-10**：`registerListingApi` / `registerGrantApi` 在 `index.ts:184` / `187`。上文「MKT 无路由」被本节取代。已有路由上补 PEP 与租户回填。默认拒绝只用于尚未接入 PEP 的旧路径和未登记动作。
- **U-12**：未注册名字的替换与提案见证据文件 §3.1。本单不把提案写入注册表。
- **A-3**：离线 sweep 与 H-SEC-04 的六项差异按当前 `task-run-offline-sweep.ts` 登记在证据文件 §4。300 秒的数值相同，对象不同：一边是离线租约 TTL 上限，一边是 `node.last_seen` 阈值。代码不改。
- **许可与闭包**：消费许可留在 PEP。001 的 `resolveRoleClosure` 不是 PDP。

### 13.2 兼容性、验收证据、状态

全表在证据文件 §5、§6。本包要点：角色读取收紧会影响依赖无租户查询的调用，包括在运行节点若走到 `fleet-v1.ts:859`；现有 Grant 不因列扩展或市场 PEP 而扩大；R1 离线白名单仍为空，sweep 行为不变。负向测试包括跨租户读角色失败、未登记动作 403、仅有 `run.task.read` 时读产物 403。

U-09、U-10、U-12 的映射、A-3 为 **REBASED**。注册表写入与 U-11 RUN 卡为 **OPEN**。没有 IMPLEMENTED、VERIFIED 或 ACCEPTED。契约脚本本单 **NOT RUN**（会改写冻结报告）。REBASED 不等于已实施。测试 PASS 不等于 Human 验收。
