# EAAGP-003 S0：契约清单、路由清单与决策清单

- 任务／切片：EAAGP-003 S0（依据 [`implementation-slices.md`](./implementation-slices.md) §2、§12.3）
- 文档状态：`DRAFT`（S0 交付物；待 Manager／li 评审与拍板。不改变设计文件、ADR 状态或任何 `NOT RUN` 结论）
- 日期：2026-11-17（Asia/Shanghai）
- 执行者：Full-stack Developer Agent（只读设计）
- 工作区实测 HEAD：`ddddca6`（`implementation-slices.md` §12 记录的 `97b9cf0` 是该文复核时点；本文件所有代码／路由计数以 2026-11-17 当前工作区为准）
- 设计基线：2026-11-17 **FROZEN**；EAAGP-003 设计包仍为 `REVIEW`，ADR 全部 `proposed`
- 输入：`implementation-slices.md`、`data-contracts.schema.json`、`data-structures.md`、`architecture-design-package.md`、`human-decision-checklist.md`、`action-registry.json`、`permission-matrix.md`、`task-order.md`、`cross-domain-joint-review.md`；代码与 DB：`governance/src/**`、`governance/db/**`
- 严格边界（本轮已遵守）：只读设计 + 新增本文件 1 个；**未改**生产代码、Migration、契约正文、Action 注册表；**未** commit／push；**未**运行 `npm test`、`run_validation.py` 或任何写产物的检查。
- 标注口径：
  - **已实现**：当前工作区有代码／表／路由，可静态核实；
  - **复用**：既有实现，本切片只补 PEP／契约／UI；
  - **待实现**：设计已冻结，但代码／表／路由缺失；
  - **缺失**：连契约正文都还没有，S0 需先补契约。

## 0. 实测基线摘要

| 指标 | 实测值 | 证据／命令 |
|---|---|---|
| HEAD | `ddddca6` | `git rev-parse --short HEAD` |
| TypeScript 源文件（`governance/src`，排除 `.bak`） | 84 | 递归计数 |
| 注册 HTTP 路由的文件 | 46 | 正则统计 `app.<method>(` |
| 路由注册总数 | **359**（含 `/healthz`、`/admin` 2 条运维路由 → 业务 API **357**） | 同上 |
| canonical Action | **180**（`aliases-v2`，registry `status=proposed`） | `action-registry.json` |
| Action 域分布 | ast 44／rbr 35／sec 29／mkt 44／dsh 4／fleet 8／run 9／kcx 7 | 同上 |
| Action 状态 | active 170／deprecated 10；歧义别名 3 组 | `ambiguousAliases`：`asset.read`、`role.execute`、`execute` |
| 契约族（Schema 顶层必填） | **13**；`$defs` 共 18 | `data-contracts.schema.json:7,23` |
| 缺失契约 | `$defs.authorizationRequest`（P1-13）不存在 | 同上（实测 `hasAuthorizationRequest=false`） |
| H-SEC 决策 | 8/8 方向按 A 批准；**33 个字段级待填项**（32 行下划线空白＋1 个无下划线勾选项；H-SEC-02 已补全） | `human-decision-checklist.md` |
| DESIGN-E0 | 4/4 Schema 检查、22/22 场景 PASS（2026-11-16） | [`scenario-validation-report.md`](./scenario-validation-report.md)；**非实现测试** |

> 本节与 §1／§2 的计数由只读自检脚本实测（§4.2），不引用历史报告的估计值。

---

## 1. 契约清单

### 1.1 API 契约

| ID | 契约 | 权威位置 | 状态 | 使用切片 | 当前实现／缺口 |
|---|---|---|---|---|---|
| A-01 | Action canonical＋旧别名解析（`aliases-v2`） | `action-registry.json`、`action-registry.schema.json` | **已实现（数据）／proposed** | S0～S7 | 180 条、3 组歧义别名、10 条 deprecated；代码中引用 35 个 canonical 字面量（§2.5），其中 `mkt.resource.suspend` 未注册 |
| A-02 | `GET／POST /authz/check`（PDP 输入／Principal＋Decision 输出） | `policy.ts`、`pdp.ts` | **已实现（一期）／复用** | S2 | 只信 `req.auth`、deny 优先、写 `authz_log`＋`authorization_decisions`；**不校验 Action 是否注册**、无 v2 字段、cache 为 null；见 G-05 |
| A-03 | SEC 审批 HTTP API（创建／列表／详情／decision-nonce／decide／withdraw／expiry sweep） | `sec-approvals.ts`（7 路由）、`sec-approval-kinds.ts` | **已实现（一期）／复用** | S4 | 3 个 canonical Action；幂等靠 `approvals` 列级唯一索引，未接 `idempotency_record`；状态词表与目标不一致（G-02） |
| A-04 | SEC 资源吊销 HTTP API（申请／列表／详情／决定／break-glass／事后复核／安全事件） | `sec-resource-revocation.ts`（7 路由） | **已实现／复用** | S4 | 4 个别名权限点＋1 个未注册权限点；读接口无独立读权限点；见 G-07 |
| A-05 | 身份／成员／策略管理 API | `auth.ts`（9）、`policy.ts`（5） | **已实现（一期，部分缺 PEP）** | S1／S2 | `POST /auth/sync`、`POST /auth/revoke`、`GET /roles/:user` 无调用者／目标租户校验；`requireTenantAdmin` 只认全局 `admin`（§2.2） |
| A-06 | MKT／DELIV API（listing 7、grant 7、session 4、automation dispatch 8） | `market/*`、`delivery/session-api.ts`、`automation/dispatch.ts` | **已实现／复用（PEP 未接线）** | S3／S5 | `auth.actions` 未由 `index.ts onRequest` 注入 → 非 admin 调用 `requireAction` 全部 403（fail-closed，但非 PDP）；见 G-08 |
| A-07 | Fleet／RUN／Lease API | `fleet-v1.ts`（27）、`task-run-review.ts`（8）、`task-run-offline-sweep.ts`（1）、`lease-v1.ts`（3） | **已实现（一期）／复用** | S5 | 租约是 v1（共享 HMAC），目标 `lease-v2` 未实现；sweep 路由无注册 Action；见 G-10 |
| A-08 | 审计查询 API | `audit.ts`（2） | **已实现（旧表直查）** | S6 | `/audit/events` 查 `run_ledger`、`/audit/authz` 查 `authz_log`；无 PEP、无租户过滤、无 raw／export 路由 |
| A-09 | Gateway 出口／规则／版本 API | `gateway.ts`（8） | **已实现（部分）／复用** | S6 | 有 egress／MCP／版本检查；无集中 `EgressPolicy` 表与目的地授权模型；目标 `sec.egress.*` 未全接 |
| A-10 | Round／Execution／ExportJob／SecretResolver／EgressPolicy 目标 API | `data-structures.md`、`data-contracts.schema.json` | **待实现** | S4／S6 | 无路由、无表；均为 `proposed` 契约 |

### 1.2 数据契约（Schema 13 族＋1 组审批 payload）

| ID | 契约（`$defs`） | Schema | 当前表／代码 | 状态 | 使用切片 | 主要缺口 |
|---|---|---|---|---|---|---|
| D-01 | `principal`（v1／v2） | 12 必填 | 无统一对象；`pdp.ts:AuthzPrincipal`（v1 子集） | **复用（一期）／v2 待实现** | S2 | `runtimeBinding` 恒 `null`；`org-position`／`dsh-resource` 未实现；`statusVersion` 等为派生投影 |
| D-02 | `resourceRef` | 8 必填 | 无类型、无 Resolver | **待实现** | S2 | 所有域缺权威 parent／tenant／digest 解析 |
| D-03 | `decision`（v1／v2） | 12 必填 | `pdp.ts:AuthzDecision` | **复用（一期）** | S2 | `cacheKey／cacheExpiresAt=null`；v2 可选字段未实现；无 obligations 策略来源 |
| D-04 | `approvalRequest`（v1／v2） | 24 必填 | `approvals` 表＋`sec-approvals.ts` | **复用（一期）／部分待实现** | S4 | 缺 `round`／`rbrRoundId`／`actionExecutionId`／`consumedAt`／`dataScope`／`environment`／`risk`／`policyDigest`／`requiredDecisionRule`；`canonicalPayload`→`payload` 命名不同 |
| D-05 | `approvalDecision` | 11 必填 | `approval_decisions` 表 | **复用（一期）** | S4 | 唯一索引 `(approval_id, approver_id)` 缺 `round`；无 `payloadHash`／`policyDigest` 列（仅 approvals 侧 `payload_hash_current`） |
| D-06 | `rbrApprovalRound` | 11 必填 | 无表、无代码 | **待实现** | S4 | 三唯一键、两阶段 `CONSUME_PENDING` 投影均未落库 |
| D-07 | `actionExecution` | 19 必填 | 无表、无代码 | **待实现** | S4 | `approvalId` 唯一、UNKNOWN 不可变、receipt 对账均未实现 |
| D-08 | `idempotencyRecord` | 16 必填 | `idempotency_record`＋`idempotency.ts` | **已实现（六段键基座）／复用** | S1／S2 | `state` 词表与 Schema 不一致、`responseBodyRef` 与 `response_body` 不一致、`expiresAt` 无写入、`legacyState` 允许 NULL；见 G-06 |
| D-09 | `offlineLease`（`lease-v2`） | 26 必填 | `lease-v1.ts`＋`policy_lease` | **待实现** | S5 | 现实现为共享 JWT 秘密的截断 HMAC、无 Assignment／Artifact／digest／quota／epoch 绑定 |
| D-10 | `leaseUsage` | 13 必填 | 无表、无节点持久消费 | **待实现** | S5 | sequence／nonce／quota 持久事务与对账均缺失 |
| D-11 | `auditEvent` | 25 必填 | 仅 `authz_log`／`run_ledger` | **待实现（过渡仅旧表）** | S1／S4／S5／S6 | 无 `eventId／chainId／sequence／prevEventHash／classification`；无 append-only 约束；见 G-09 |
| D-12 | `auditCheckpoint` | 13 必填 | 无 | **待实现** | S6 | 无本地链、无独立签名键、无外部 WORM 锚点 |
| D-13 | `exportJob` | 16 必填 | 无 | **待实现** | S6 | 申请／生成／下载／投递再授权均无 |
| D-14 | Approval payload v2 三 kind（listing／agent-grant／automation-subscribe） | 3 个 `$defs` | `sec-approval-kinds.ts` 校验器＋`APPROVAL_KINDS` | **已实现（3 个 REGISTERED）／复用** | S4 | `market-grant-bulk-revoke` 为 `PROPOSED_NOT_REGISTERED`；Schema `kind` 枚举未含它，却含已退役 `market-install`（G-03） |

### 1.3 补充契约（Schema 之外，但 S0 必须列出）

| ID | 契约 | 权威位置 | 状态 | 说明 |
|---|---|---|---|---|
| S-01 | canonical request hash（method／routeTemplate／pathParams／query／body） | `canonical-request.ts`、`data-structures.md` §5 | **已实现／复用** | `idempotency.ts` 与 `/authz/check` 共用；`routeTemplate` 取 `routeOptions.url` |
| S-02 | 审批 kind 注册表＋payloadHash（NFC＋排除字段） | `sec-approval-kinds.ts` | **已实现／复用** | 3 REGISTERED／1 PROPOSED_NOT_REGISTERED／1 DEPRECATED；只存 canonical Action |
| S-03 | 审批 nonce 生命周期 | `sec-approvals.ts`、`approval_nonce` | **已实现／复用** | 5 分钟 TTL、只存 `nonce_hash`、`(approval_id,approver)` 并发上限 3 |
| S-04 | 错误契约（18 类稳定码） | `architecture-design-package.md` §6.2 | **部分实现** | 精确命中 5／命名不同 3／缺失 9／UNKNOWN 只有设计（§1.4 G-04） |
| S-05 | UI 状态契约（`DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState`） | `ui-preview.md`、`architecture-design-package.md` §7 | **待实现** | Console 现以页面局部 `StatusTag` 投影，无共享组件、无 UNKNOWN 对账主按钮统一实现 |
| S-06 | E0 场景模型（SEC-01～22） | `validation/sec_scenarios.py` | **已实现（设计参考模型）** | 2026-11-16 22/22 PASS；只证明设计规则，不是生产证据 |
| S-07 | ShareGrant | `data-structures.md`、`action-registry.json`（`ast.share.*`） | **待实现** | 无表、无路由；单写者归属待 X-1 裁定（003 拥有 or 001 只读视图） |
| S-08 | 三类身份版本／TenantMembership | `architecture-design-package.md` §4.3 | **待实现** | `role_assignment` 仍为 `(user_id, role)` 全局键，无 tenant 维度 |
| S-09 | SecretRef／SecretResolver | `data-structures.md` §6、`sec.secret.*` 动作 | **待实现** | 只有 compiler／adapter 局部 secretRef 用法，无单用途短时解析与轮换审计 |
| S-10 | EgressPolicy | `architecture-design-package.md` FLOW-06 | **部分实现** | `gateway.ts` 有目的地白名单检查；无版本化策略表、无逐阶段再授权 |

### 1.4 契约缺口登记（G 系列）

> 这些缺口**不阻断 S0 文档交付**（S0 的职责就是登记），但阻断对应切片的 enforce。G-01～G-07 需 Manager／li 在 §3.3 拍板处置方向。

| ID | 缺口 | 事实与证据 | 阻断切片 | 建议处置 |
|---|---|---|---|---|
| G-01 | 缺 `$defs.authorizationRequest`（P1-13） | Schema 有 `principal`／`decision`，无授权请求；001 自拟 5 字段请求在 003 Schema 下必然失败 | S0 契约补齐／S2 | 见 D-01：S0 起草、Architect 确认、Manager 批准后增补；不改变 13 族必填集合 |
| G-02 | 审批状态两套词表 | 目标：`PENDING/APPROVED/CONSUMED/REJECTED/EXPIRED/REVOKED/STALE/SUPERSEDED`；代码：`PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN/UNKNOWN`（`sec-approval-kinds.ts:13`、DB CHECK `migration-v32-sec-approvals.sql:28`） | S4 | 见 D-02：定映射＋迁移，不直接改契约正文 |
| G-03 | 审批 kind 枚举不一致 | Schema `approvalRequest.kind` 含 `market-install`、不含 `market-grant-bulk-revoke`；代码注册表反之（`sec-approval-kinds.ts:19,295-330`；`action-registry.json` retirements 已退役 `market-install`，ADR-13） | S4 | 见 D-03：Schema 增补 bulk、把 `market-install` 标注为只读回放 |
| G-04 | 错误码未对齐 | 目标 18 类：精确 5（`AUTHENTICATION_REQUIRED`、`ACTION_NOT_REGISTERED`、`AUTHORIZATION_UNAVAILABLE`、`IDEMPOTENCY_IN_PROGRESS`、`IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`）；命名不同 3（`ACTION_DENIED`↔`AUTHZ_DENIED`、`APPROVAL_PAYLOAD_MISMATCH`↔`APPROVAL_PAYLOAD_HASH_MISMATCH`、`APPROVAL_REPLAYED`↔`APPROVAL_NONCE_CONSUMED`）；缺失 9（`TENANT_MEMBERSHIP_REQUIRED`、`ACTION_ALIAS_AMBIGUOUS`、`RESOURCE_NOT_FOUND`、`APPROVAL_STALE`、`RESOURCE_CONFLICT`、`LEASE_INVALID`、`LEASE_QUOTA_EXCEEDED`、`LEASE_RECONCILIATION_REQUIRED`、`EGRESS_DENIED`）；UNKNOWN 202 只有设计 | S2／S4／S5／S6 | 见 D-04：目标码作为对外契约，旧码在边界映射并保留审计真实原因 |
| G-05 | `/authz/check` 不校验 Action 注册 | `policy.ts:355-437` 只要求非空 action；未查 `action-registry.json`；名称沿用旧 `allowed` 语义 | S2 | 见 D-05：S2 增 Action 注册校验与 canonical 化；shadow 期记录拒绝差异 |
| G-06 | 幂等契约与 DB 不一致 | Schema `state` 5 值＋`responseBodyRef`＋`legacyState=NOT_LEGACY`；DB `state` 4 值＋`response_body`＋`legacy_state` 可 NULL（`migration-v33-sec-pdp-idempotency.sql:32-42`） | S1／S2 | 见 D-06：先 expand 列与枚举，禁止直接改 001 资产前缀行为 |
| G-07 | Action 别名／未注册动作 | 代码引用 4 个 `sec.resource.revoke.*` 别名、`sec.security_incident.create` 别名、`mkt.resource.suspend`（未注册，`flt-dsh-resource.ts:2116`） | S3／S4 | 见 D-07：审计只存 canonical；未注册动作注册或映射；别名仅在边界转换 |
| G-08 | MKT PEP 未接线 | `market/listing-api.ts:71-82`、`grant-api.ts`、`delivery/session-api.ts` 的 `requireAction` 依赖 `auth.actions`；`index.ts:107-112` 不注入 `actions` | S3 | S3 由 Principal Factory 注入权威 `actions`（或改走 PDP）；S0 只登记 |
| G-09 | 审计映射缺失 | `authz_log` 只有 `user_id/resource/action/data_scope/allowed/when_ts`；目标 26 字段无 `eventId/chain/sequence/hash/classification` | S1／S6 | S1 建 AuditEvent 并与业务同事务双写，S6 完成链与锚点 |
| G-10 | 租约 v1≠v2 | `lease-v1.ts` 三路由；v2 的 Ed25519／绑定／quota／epoch／recovery 全无 | S5 | 按 S5 计划，旧 HMAC 停新签、历史只读 |
| G-11 | 无 ExportJob／Checkpoint／ShareGrant 表 | `governance/db/**` 实测无 `audit_event`／`export_job`／`share_grant`／`action_execution`／`approval_round` | S1／S4／S6 | 按 expand→backfill→swap；不得 `CREATE TABLE` 已存在的 8 表 |
| G-12 | UI 共享状态组件缺失 | Console 无 `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState` 组件 | S7 | S7 唯一收口；各片最小兼容 |

---

## 2. 路由清单

### 2.1 统计口径与覆盖结论

- 统计对象：`governance/src/**/*.ts`（排除 `.bak`）中的 `app.<get|post|put|patch|delete>(` 注册；含常量路径（`SEC_APPROVALS_PATH`、`OFFLINE_SWEEP_PATH`、`SESSION_PATHS`）。
- 结果：46 个文件、359 条注册；扣除 `/healthz`、`/admin` 后 **357 条业务 API**。
- **没有任何路由携带目标 `security: { principal, action, resource, tenant, audit, approval, lease, idempotency }` 元数据**（`architecture-design-package.md` §4.2 的形态在代码中不存在）。
- 当前实际执行点分三类：① PDP 求值（2 条 `/authz/check`）；② 局部权限点／角色检查＋`authz_log`（14 条 SEC 审批／吊销）；③ 仅全局 `onRequest` 认证＋局部租户／角色判断（其余 341 条）。
- 结论：**路由文件级归属 46/46 已明确**；**Action 级 Resolver／PEP 映射未完成**（按设计分属 S1～S7 增量），本清单可作为 enforce 前的基线，不得据此声称任何域已完成 enforce。

### 2.2 SEC／PEP 已注册路由明细

#### 2.2.1 SEC 审批（`governance/src/sec-approvals.ts`，7 条）

| # | 方法 | 路径 | 目标 canonical Action | 当前执行点（实测） | 目标 PEP（切片） |
|---|---|---|---|---|---|
| 1 | POST | `/api/v1/approvals` | `sec.approval.request` | `requireSecService`（仅 `serviceId='sec'`；`AUTH_DISABLED` 跳过）；`approvals_active_idem_uq`／`approvals_idem_key_uq` 列级幂等；**无 PDP、无 IdempotencyRecord** | S4：service Principal＋PDP＋六段幂等 |
| 2 | GET | `/api/v1/approvals` | `sec.approval.read` | `requireReader`（sec 服务／admin／任一审批角色／`auth.permissions`）＋`tenantScope` 过滤 | S4：PDP＋`filterScope` 下推 |
| 3 | POST | `/api/v1/approvals/expiry/sweep` | **未注册**（现挂 `sec.approval.decide`） | `requireSweepOperator`（admin／automation-operator；节点／服务 403） | S4：注册 sweep Action 或明确映射（D-08） |
| 4 | GET | `/api/v1/approvals/:approvalId` | `sec.approval.read` | `requireReader`＋`preRead`（跨租户 404，`authz_log` 记 `TENANT_ACCESS_DENIED`） | S4：PDP＋ResourceRef＋防枚举 |
| 5 | POST | `/api/v1/approvals/:approvalId/decision-nonce` | `sec.approval.decide` | `requireKindDecider`（kind `REGISTERED`＋审批角色／admin）＋SoD | S4：PDP＋nonce 生命周期 |
| 6 | POST | `/api/v1/approvals/:approvalId/decide` | `sec.approval.decide` | 同 5＋nonce／payloadHash／expiry／SoD／`decision_round` | S4：同事务 Decision＋Round |
| 7 | POST | `/api/v1/approvals/:approvalId/withdraw` | `sec.approval.request`（现用） | `withdrawEnabled()` 默认关；申请人本人或同租户持 `mkt.*.manage` 代撤 | S4：建议注册独立 withdraw Action 或明确复用 request（D-08） |

#### 2.2.2 SEC 资源吊销（`governance/src/sec-resource-revocation.ts`，7 条）

| # | 方法 | 路径 | 目标 canonical Action | 当前执行点（实测） | 目标 PEP（切片） |
|---|---|---|---|---|---|
| 1 | POST | `/api/v1/market/dsh/resources/:resourceId/revoke` | `mkt.resource.revoke`（别名 `mkt.resource.revoke.request`） | `requirePermission`（`admin/operator/sec-responder/security-approver`）＋资源 CAS／确认串；202 REQUESTED | S3／S5：注册 action 化＋发布链绑定 |
| 2 | GET | `/api/v1/sec/resource-revocations` | `sec.resourcerevocation.read`（代码用别名 `sec.resource.revoke.read`） | `requireAuth`＋`tenantScope`；**无读权限点** | S4：独立读 Action |
| 3 | GET | `/api/v1/sec/resource-revocations/:id` | 同上 | `requireAuth`＋`resolveRevocationTenant`（跨租户 404）；**无读权限点** | S4：同上 |
| 4 | POST | `/api/v1/sec/resource-revocations/:id/decide` | `sec.resourcerevocation.approve` | `requirePermission`（approve 角色／权限）＋SoD | S4：PDP＋对象级 |
| 5 | POST | `/api/v1/sec/resource-revocations/break-glass` | `sec.resourcerevocation.breakglass` | `requirePermission`（break-glass 角色，**不含 admin**）＋立即置 `REVOKED` | S4：PDP＋24h 事后复核 |
| 6 | POST | `/api/v1/sec/resource-revocations/:id/post-review` | `sec.resourcerevocation.review` | `requirePermission(approve)`（复用 approve 权限点） | S4：独立 review Action |
| 7 | POST | `/api/v1/sec/security-incidents` | `sec.securityincident.create`（代码用别名 `sec.security_incident.create`） | `requirePermission`（request／approve／break-glass 任一）＋201 | S4：canonical＋PDP |

#### 2.2.3 身份／成员／策略（`auth.ts` 9 条、`policy.ts` 5 条）

| # | 方法 | 路径 | 目标 canonical Action | 当前执行点（实测） | 缺口 |
|---|---|---|---|---|---|
| 1 | GET | `/auth/wecom/login` | —（public） | `PUBLIC_PREFIXES` 白名单 | 目标 OAuth state／nonce 已实现；E3 未联调 |
| 2 | GET | `/auth/wecom/callback` | —（public） | state／nonce 散列一次性消费 | 同上 |
| 3 | GET | `/auth/me` | `sec.membership.read` | 仅全局 `onRequest` 认证 | 无显式 Action／PDP |
| 4 | GET | `/auth/tenants` | `sec.membership.read` | 仅认证＋按 `userId` 查活跃租户 | 同上 |
| 5 | PUT | `/auth/users/:userId/tenants/:tenantId` | `sec.membership.manage` | `requireTenantAdmin`（**全局 `admin` 角色**）；**不校验目标租户管理范围** | S1 需租户级 admin＋目标租户校验 |
| 6 | DELETE | `/auth/users/:userId/tenants/:tenantId` | `sec.membership.manage` | 同 5 | 同上 |
| 7 | POST | `/auth/sync` | `sec.identity.sync` | **无任何调用者校验**（仅全局认证） | S1 高危缺口：任意已认证主体可触发全量组织同步 |
| 8 | POST | `/auth/revoke` | `sec.identity.sync`（或独立 revoke Action） | **无任何调用者校验** | S1 高危缺口：任意已认证主体可吊销任意用户 |
| 9 | GET | `/auth/sync-runs` | `sec.audit.read` 或管理读 | **无任何调用者校验** | S1 需读权限点与租户过滤 |
| 10 | POST | `/policy` | `sec.policy.write` | human＋全局 `admin`；允许／拒绝均写 `authz_log`；审计失败回滚 503 | S2：版本化 PolicyVersion＋PDP |
| 11 | POST | `/roles/assign` | `sec.role.grant` | human＋全局 `admin`；目标用户／租户成员校验；自授 403；advisory lock | S1：租户化 RoleAssignment＋可委派上限 |
| 12 | GET | `/roles/:user` | `sec.membership.read` | **无调用者／租户校验**（按 `userId` 直查） | S1 高危缺口：可枚举任意用户角色 |
| 13 | GET | `/authz/check` | 调用方自报（未查注册表） | `buildPrincipal(req.auth)`＋`evaluateDecision`＋`authz_log`/`authorization_decisions` | S2：Action 注册校验＋canonical 化 |
| 14 | POST | `/authz/check` | 同上 | 同上；拒绝调用方自报 principal／actor（400） | 同上 |

#### 2.2.4 审计（`audit.ts`，2 条）与内部钩子

| # | 方法 | 路径 | 目标 canonical Action | 当前执行点 | 缺口 |
|---|---|---|---|---|---|
| 1 | GET | `/audit/events` | `sec.audit.read` | **仅全局认证**；直查 `run_ledger` | 无 PEP、无租户过滤、无 raw／export 分权 |
| 2 | GET | `/audit/authz` | `sec.audit.read` | **仅全局认证**；直查 `authz_log` | 同上 |
| — | hook | `v1.ts` 全平台 `request_idempotency` 钩子 | — | 旧全局 key 首响应重放（2xx 才写） | 保留到 003 enforce 波次；不得成为新入口（P0-2） |
| — | hook | `v1.ts` 资产前缀 `assetIdempotency*` | `idempotency_record` 六段键 | 仅 `/api/v1/assets*` | 001 适配；其他域仍走旧键空间 |

### 2.3 域路由族汇总（AST／RBR／KCX／Studio／Fleet／RUN／MKT／DELIV／GW／legacy）

> 每行=一个归属文件或同构文件组；"当前执行点"为该组诸路由的共性事实，例外已在 §2.2 单列。"目标 PEP"为目标 Action 域与切片，**不代表已接入**。SEC 审批／吊销／身份策略／审计四组已在 §2.2 明细，不在本表重复。

| 归属文件 | 路由数 | 路由族（代表路径） | 当前执行点 | 目标 Action 域／切片 |
|---|---|---|---|---|
| `v1.ts` | 30 | `/api/v1/assets*`、`variants`、`roles`、`role-packages`、`build-artifacts`、`package-releases*`、`release-targets`、`release-signing-keys` | 全局认证＋可选 `?tenantId` 过滤；写路由仅局部分支校验；旧幂等钩子 | `ast.*`／`rbr.*`；S2 |
| `asset-production.ts` | 16 | `/assets/:id/drafts*`、`asset-evaluation-runs`、`evaluation-runs`、`asset-dependencies`、`assets/:id/impact`、`variants/:id/materialize`、`releases/*/release-manifest*`、`release-manifests/:id/verify` | 全局认证＋局部校验；无对象 PDP | `ast.*`／`rbr.*`；S2 |
| `domain-studios.ts` | 18 | `/studio/drafts/*`、`knowledge-studio/documents／snapshots／search`、`modeling/sessions*` | 全局认证；部分租户字段 | `ast.*`／`kcx.*`；S2／S3 |
| `context-studio.ts` | 8 | `/context-providers*`、`context-providers/:id/check-access／resolve`、`context-previews*` | 全局认证；`check-access` 局部判定 | `kcx.context.preview／resolve／contextraw.read`；S3 |
| `knowledge-studio.ts` | 23 | `/knowledge-studio/drafts/*`（上传、导入、解析、ACL、检索、文档、快照） | 全局认证＋局部租户；ACL 表已存在 | `kcx.knowledge.search`／`kcx.knowledgeraw.read` 等；S3 |
| `connector-studio.ts` | 16 | `/connector-studio/*`（metadata／health／proposal） | 全局认证 | `ast.connector.*`；S3／S7 |
| `schema-studio.ts`／`ontology-studio.ts`／`tool-studio.ts`／`skill-studio.ts` | 9／18／22／23 | `/schema-studio/*`、`/ontology-studio/*`、`/tool-studio/*`、`/skill-studio/*` | 全局认证；无对象 PDP | `ast.*`；S2／S7 |
| `fleet-v1.ts` | 27 | `/nodes*`、`runtime-instances*`、`task-runs*`、`context-snapshots/:id`、`runtime-assignments*` | `fleet-auth` 租户成员＋对象链校验；`authz_log` 局部；`/pause`／`/paused`／`/resume` 返回 409 `PAUSE_NOT_SUPPORTED` | `fleet.*`／`run.task.*`；S5 |
| `task-run-review.ts` | 8 | `/task-runs/:id/result`／`review`／`terminate`／`termination-request`、`review-tasks*`、`review-holds` | 局部角色＋payloadHash 闸门＋`authz_log` | `run.task.control`／`mkt.automation.review`／`mkt.automation.terminate`；S5 |
| `task-run-offline-sweep.ts` | 1 | `POST /api/v1/task-runs/offline-lease-expiry/sweep` | 角色白名单；无 PDP；**Action 未注册** | `run.task.control`（或新 sweep Action）；S5 |
| `lease-v1.ts` | 3 | `/leases`、`/leases/:id/verify`、`/leases/:id/revoke` | 局部校验；HMAC v1 | `sec.lease.issue`／`sec.lease.read`／`sec.lease.revoke`；S5 |
| `flt-dsh-resource.ts` | 10 | `/market/dsh/resources*`（register／attest／heartbeat／suspend／revoke／列表） | `requireUserPermission`＋角色；`mkt.resource.suspend` 未注册 | `dsh.resource.*`／`mkt.resource.*`；S5 |
| `flt-tool-events.ts` | 2 | `/market/dsh/tool-events`（POST 上报／GET 查询） | 节点／用户分支；局部校验 | `run.tool.invoke`／`run.event.append`；S5 |
| `market/listing-api.ts` | 7 | `/market/listings*`、`revisions/:no/submit`、`publish`、`unlist` | `requireAction`（`auth.actions` 未注入→非 admin 全 403）；`SecListingReviewClient` 进程内审批 | `mkt.listing.*`；S3 |
| `market/grant-api.ts` | 7 | `/market/agent-grants*`（创建、提交、撤销、过期、激活） | 同 `requireAction`；审批走 SEC | `mkt.grant.*`；S3 |
| `delivery/session-api.ts` | 4 | `POST/GET /market/sessions`、`/:sessionId/manifest`、`/:sessionId/ready` | `requireAction`；Ready 证据校验 | `mkt.session.*`；S3／S5 |
| `automation/dispatch.ts` | 8 | `/automation/dispatches*`（创建、TTL sweep、dispatch、retry、replay、tool-state、dead-letter） | `requireAutomation`（roles admin／automation-operator）；跨租户 `authz_log` | `mkt.automation.*`；S3 |
| `gateway.ts` | 8 | `/gateway/rules`、`/gateway/mask`、`/gateway/check`、`/gateway/egress/check`、`/gateway/mcp/check`、`/gateway/version*` | 局部 admin／租户前缀校验；出口目的地检查 | `sec.gatewayrules.manage`／`sec.egress.invoke`／`dsh.version.check`；S6 |
| `approvals.ts` | 3 | `/approvals`（POST/GET）、`/approvals/:id/decide` | 全局认证；**信任 body `requester`／`decidedBy`** | legacy 移动审批；P0-3 **保持不动**，S7 旧写禁用时统一处置 |
| `assets.ts`／`presets.ts`／`semantics.ts`／`tasks.ts`／`ledger.ts` | 4／3／3／5／2 | `/assets`、`/presets`、`/semantics`、`/tasks`、`/ledger` | 全局认证；旧单表接口 | legacy 写口；S7 适配或 410／404 |
| `spaces.ts`／`skills.ts`／`eval.ts`／`eval-levels.ts`／`samples-v1.ts`／`events-v1.ts`／`usage.ts`／`users.ts`／`connectors.ts`／`knowledge.ts`／`dashboard.ts`／`flywheel.ts`／`instances.ts`／`index.ts` | 5／4／4／3／3／2／3／2／3／3／1／2／4／2 | 其余治理面读／写、健康检查、管理页 | 全局认证；部分仅读 | 各域 Action／S7 收口；`index.ts` 的 `/healthz`、`/admin` 为运维路由 |

### 2.4 非 HTTP 执行点（S0 要求：内部 Connector 与节点也列入）

| 执行点 | 位置 | 当前事实 | 目标 PEP／切片 |
|---|---|---|---|
| 全局认证与 Principal 构造 | `index.ts:78-113` | Bearer／mTLS 指纹／服务身份；读 `users`、`role_assignment`、`user_tenants`；**不构造统一 Principal，不注入 `actions`** | S1 Principal Factory；S2 PDP |
| MKT→SEC 进程内审批 | `market/listing-sec-client.ts`＋`index.ts:157` 注入 | 直接调用 `createApproval`，不走 HTTP；`approvalContextFromRequest` 复用请求 context | S4：同事务＋canonical payload；不得形成第二套审批事实 |
| 节点注册与心跳 | `fleet-v1.ts`、`node-agent/`（仓库内独立包） | 证书指纹只从 TLS socket 派生；节点租约 v1 | S5：lease-v2 本地持久消费 |
| DSH 资源注册／证明／心跳 | `flt-dsh-resource.ts`、`node-agent` | 两阶段 challenge＋nonce；资源门禁事件 append-only | S5：epoch／密钥版本推进 |
| 工具事件上报 | `flt-tool-events.ts`、`node-agent` | 节点上报，事件表落库 | S5：sequence／receipt 对账 |
| Connector／仓库／MCP 调用 | `mcp-connectors/warehouse`、`connector-studio.ts`、`gateway.ts` | warehouse 仍调旧 API，未传播 Principal／TaskRun／approval／lease | S3（envelope）／S6（Egress） |
| Outbox Relay | `outbox.ts`、`index.ts:167` | 轮询发布到 NATS，不补救准入 | S4：消费事务后发外部通知 |
| Egress 控制 | `gateway.ts` egress／MCP 检查 | 目的地白名单＋DNS 二次校验；无版本化策略与逐阶段再授权 | S6：EgressPolicy |

### 2.5 路由→Action 映射缺口

1. **未注册 Action**：`mkt.resource.suspend`（`flt-dsh-resource.ts:2116`）；`task-run-offline-sweep` 与审批 `expiry/sweep` 路由没有对应 canonical Action。
2. **别名仍在审计中落库**：`sec.resource.revoke.read/post_review/approve/breakglass`、`sec.security_incident.create`；目标要求审计 `action` 只存 canonical（`data-structures.md` §7.1）。
3. **`/authz/check` 不校验注册表**：调用方可传任意字符串，目标要求 `ACTION_NOT_REGISTERED`／`ACTION_ALIAS_AMBIGUOUS`。
4. **无统一 Resolver**：357 条业务路由中 0 条有 `ResourceRef` 解析；AST／RBR／KCX／MKT／Fleet／RUN 的对象归属仍由各 handler 自行 SQL 判断。
5. **MKT 文档口径作废**：`architecture-design-package.md:39`、`implementation-slices.md:39,90` 的「MKT 当前无路由／无正式生产路由」与实测不符（listing 7＋grant 7＋session 4＋自动化 8 已注册，`index.ts:156-164`）。本清单按实测标注「已有路由、PEP 待补」，并按 P1-12 提请 Manager 授权修订文档（D-09）。

---

## 3. 决策清单

### 3.1 已闭合（只登记，不要求重复拍板）

| 事项 | 结论／出处 |
|---|---|
| H-SEC-01～08 方向 | 2026-11-06 Human 明确更正为「批准」，八项均选 **A**（`human-decision-checklist.md:4,14-21,256`）；仅方向批准，不等于参数补齐或实施授权 |
| H-SEC-02 四项参数 | 2026-11-09 Human 补填：仅只读元数据／正文、90 天、不共享 raw、撤权停新访问＋按 M-07 立即终止（`:67-71`） |
| C-04 撤权数值 | M-07／C-04 落地表（在线 ≤5s、离线 fail-closed、高风险 ≤45s、SP0～SP3、10s 宽限）；后被 ARC-04／D-20／OQ-52 细化（`:73-93`、`architecture-design-package.md:253-300`） |
| OQ-52 | 离线 Lease 到期走控制面终止链，终态 `TERMINATED_UNCERTAIN`（方案 3）；`CANCELLED` 覆盖取消与 SP3 路径（`human-decision-checklist.md:333-342`；[`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md`](../EAAGP-004-v2/decisions/decision-log-2026-11-13.md):412-421） |
| C-01～C-07 | 跨域联合评审已 `open=0`、`designAligned=7`（[`../cross-domain-joint-review.md`](../cross-domain-joint-review.md):223）；**仅设计对齐**，不含实现 |
| P0-1～P0-4 | Dev 评审 4 项阻断已关闭：表清单修订（`implementation-slices.md` §12.1）、旧幂等钩子保留（§12.2）、`approvals.ts` 不动、S1 表动作改四组 |
| REQ-SEC 9/9 追踪 | `current-state-matrix.md:30-38` 九行齐全（状态均为「部分／未满足」）；S0 只要求可追踪，不要求闭合 |

### 3.2 H-SEC-01～08 未闭合项（Human／li 拍板）

> 事实来源：`human-decision-checklist.md` 中 7 个小节的空白／未选项（32 行下划线空白＋1 个无下划线勾选项，合计 **33 项**；H-SEC-02 的参数已于 2026-11-09 补全）。**S0 不能代填**；未拍板前的默认一律按「批准前的保守边界」fail-closed。拍板时点：不晚于对应切片开工。

| # | 所属 | 待填／待确认内容 | 影响切片／门禁 | 建议（含未拍板默认） |
|---|---|---|---|---|
| H1-1 | H-SEC-01 | 批准的角色／人员清单引用（历史全局 admin 脱敏清单） | S1 `role_assignment` backfill | 先出脱敏清单→按清单映射；未列入者**不迁移**、默认拒绝 |
| H1-2 | H-SEC-01 | 可委派上限及禁止角色 | S1／S4 | 高风险角色（`sec.role.grant`、`sec.policy.publish` 等 R3）默认不可委派；上限按角色白名单 |
| H1-3 | H-SEC-01 | 附加条件 | S1 | 无附加条件时按推荐 A 的最小集执行 |
| H1-4 | H-SEC-01 | 决策人／日期 | 流程门禁 | 与 H1-1 同批签署 |
| H3-1 | H-SEC-03 | 发布 quorum／职责组 | S4 RBR Round | 建议：R2=1 人且非申请人；R3=2 人且至少两个职责组；同人不得重复计 quorum |
| H3-2 | H-SEC-03 | 紧急回滚条件 | S4 | 仅限已批准对象／动作／时效；新建审批与 nonce，不复用旧审批 |
| H3-3 | H-SEC-03 | 旧 PENDING TaskRun 处置（取消重审／保持冻结／其他） | S4 | 建议「保持冻结 + 新 Round 重审」；禁止自动放行 |
| H3-4 | H-SEC-03 | 附加条件 | S4 | 无则按推荐 A |
| H3-5 | H-SEC-03 | 决策人／RBR Owner／日期 | 流程门禁 | RBR Owner＋Human |
| H4-1 | H-SEC-04 | R1 动作白名单 | S5 租约签发 | 未列入白名单的 R1 一律不签；建议先只读／幂等动作 |
| H4-2 | H-SEC-04 | R2 例外动作（无则写「无」） | S5 | 默认「无」；即 R2 全部在线 |
| H4-3 | H-SEC-04 | 最大 TTL／runs／toolCalls／bytes | S5 | 建议短 TTL＋小配额（数值需 Human 定）；超界 quarantine |
| H4-4 | H-SEC-04 | 是否确认 R3 永不离线 | S5 | 建议「确认」；未勾选亦按 R3 拒绝执行 |
| H4-5 | H-SEC-04 | 决策人／业务 Owner／安全 Owner／日期 | 流程门禁 | 三方签署 |
| H5-1 | H-SEC-05 | 审计保留／legal hold 制度引用 | S6 | 无制度引用时 raw／export 不开放；保留期需合规确认 |
| H5-2 | H-SEC-05 | raw 可访问范围 | S6 | 默认最小范围；raw 独立 `sec.auditraw.read` |
| H5-3 | H-SEC-05 | 批准导出目的地 | S6 | 未列目的地一律 `EGRESS_DENIED` |
| H5-4 | H-SEC-05 | WORM／SOC 责任人与材料 | S6／S8 | 缺锚点显示 `PENDING_ANCHOR`，**不得标 VERIFIED** |
| H5-5 | H-SEC-05 | 决策人／合规 Owner／安全 Owner／日期 | 流程门禁 | 三方签署 |
| H6-1 | H-SEC-06 | 普通只读最大 TTL | S2／S7 | 设计目标 ≤30s；未拍板按 30s 上限实现，且不作为已达 SLA |
| H6-2 | H-SEC-06 | 必须每次重检的 Action／风险 | S2 | 建议 R2／R3 与所有写／导出／执行动作每次重检；普通只读才允许缓存 |
| H6-3 | H-SEC-06 | 可接受的撤权传播目标（需后续测量） | S2／S7 | 在线目标 ≤5s（M-07）；离线窗口必须在 UI 明示 |
| H6-4 | H-SEC-06 | 决策人／安全 Owner／运维 Owner／日期 | 流程门禁 | 三方签署 |
| H7-1 | H-SEC-07 | 可对账的外部系统／查询键 | S4／S6 | 无查询键的外部写禁止自动重试；保持 UNKNOWN |
| H7-2 | H-SEC-07 | 经证明可幂等重试的例外（无则「无」） | S4 | 默认「无」；例外须逐系统批准并留证 |
| H7-3 | H-SEC-07 | 补偿责任人／流程 | S4／S6 | 无责任人时补偿转人工，不自动重放 |
| H7-4 | H-SEC-07 | 决策人／业务 Owner／日期 | 流程门禁 | 业务 Owner＋Human |
| H8-1 | H-SEC-08 | 企业微信责任人／材料位置 | S8／E3 | 缺材料则 E3 NOT RUN |
| H8-2 | H-SEC-08 | 企业 CA 责任人／材料位置 | S8／E3 | 私钥不进仓库；缺材料则 E3 NOT RUN |
| H8-3 | H-SEC-08 | 业务系统 Owner／测试对象 | S8／E3 | 缺材料则 E3 NOT RUN |
| H8-4 | H-SEC-08 | SOC／WORM Owner／测试实例 | S8／E3 | 缺材料则 E3 NOT RUN |
| H8-5 | H-SEC-08 | 允许执行的时间窗与禁止范围 | S8／E3 | 未批准不执行 |
| H8-6 | H-SEC-08 | 决策人／企业责任人／日期 | 流程门禁 | 企业责任人＋Human |
| H2-1 | H-SEC-02（数值确认，非空白） | ARC-04／D-20／OQ-52 的终止参数（10s＋10s＋30s）与 `CANCELLED` 适用范围待 li 在 001～003 验收时确认（`human-decision-checklist.md:286,330`；`architecture-design-package.md:255,279`） | S5／RUN | 建议按 D-20 两段宽限＋OQ-52 方案 3 入账；未确认前不写新终止码 |
| H2-2 | H-SEC-02（OQ-52 §6 题 1～3） | 自动收口、终态 `TERMINATED_UNCERTAIN`、迟到上报只作追加证据三题勾选框仍空（`human-decision-checklist.md:342`；`architecture-design-package.md:295`） | S5／RUN | 建议随方案 3 一并视为选定；30s 证据截止是否也写 `TERMINATED_UNCERTAIN` 另行拍板，不扩大 |

### 3.3 S0 契约／路由待拍板项（本文实测发现，需 Manager／li 定方向）

| # | 待决策 | 背景 | 建议 | 未拍板默认 |
|---|---|---|---|---|
| D-01 | 是否增补 `$defs.authorizationRequest`（P1-13）及其 projection 规则 | 001 自拟 5 字段请求与 003 Principal／Decision 不兼容；`implementation-slices.md:206` 已把该项列入 S0 增量 | 建议增补：请求只含 action／resource selector／environment／scope／context／tenant 选择器；身份与 tenant 由 Principal 派生；响应复用 `decision` | 001 不得接 003 Schema；S2 PEP 输入继续缺失 |
| D-02 | 审批状态词表如何统一 | 目标 8 态 vs 代码 7 态（G-02） | 建议映射并迁移：`INVALIDATED→STALE`（同 Round payload 失效）、`WITHDRAWN→REVOKED`（撤回归因）、新增 `CONSUMED`（Execution 同事务）；历史 `UNKNOWN` 只读 quarantine、新写禁止；`SUPERSEDED` 由新建请求产生 | 两套词表并存时禁止 enforce；审批只能保持一期语义 |
| D-03 | 审批 sweep／withdraw 的 Action | 注册表无 `sec.approval.sweep` / `sec.approval.withdraw`；现 sweep 挂 `decide`、withdraw 挂 `request` | 建议注册独立 `sec.approval.sweep`（系统主体）与 `sec.approval.withdraw`（申请人／代撤），审计可区分；或由 Manager 明确「挂靠 + reasonCode」方案 | 保持现挂靠；审计无法区分动作，S4 前必须定 |
| D-04 | 目标错误码与现有码的对外口径 | G-04：18 类中 9 类缺失、3 类命名不同 | 建议以目标码为对外契约；旧码在 HTTP 边界映射（保留真实原因于审计 `safeReasonCode`／`reason`）；不删除现有测试依赖的码 | 对外继续旧码，S2／S4／S5 验收需按旧码重写 |
| D-05 | `/authz/check` 是否强制 Action 注册校验 | G-05：任意字符串可求值 | 建议 S2 起强制：未注册 403 `ACTION_NOT_REGISTERED`、歧义别名 403 `ACTION_ALIAS_AMBIGUOUS`；shadow 期记录差异 | 保持宽松，无法防止 Action 混淆 |
| D-06 | 幂等 Schema 与 DB 对齐方向 | G-06：`state`／`responseBodyRef`／`legacyState` 不一致 | 建议先 expand：DB 增 `response_body_ref` 视图或列、`state` 增 `FAILED_RETRYABLE/FAILED_FINAL`（保留 `FAILED` 兼容）、`legacy_state` 默认 `NOT_LEGACY`；不替换 001 资产前缀语义 | 新域继续用一期宽表，跨域向量无法共享 |
| D-07 | 别名与未注册动作处置 | G-07：4 个别名＋1 未注册 | 建议：审计只写 canonical；`mkt.resource.suspend` 注册为 `mkt.resource.suspend`（R2）或并入 `mkt.resource.manage`；别名仅边界转换 | 未注册动作按拒绝处理；别名继续落审计，S4 对账困难 |
| D-08 | 审批 sweep／withdraw 与离线 sweep 的归属 | 3 条路由无 canonical Action | 建议统一在 S4／S5 注册；离线 sweep 用 `run.task.control` 并记系统原因 | 保持现状，enforce 时按「未注册→拒绝」处理 |
| D-09 | 是否授权修订「MKT 无路由」表述 | 实测已有 26 条 MKT／DELIV／AUTO 路由（另加 DSH 资源 10＋工具事件 2）；`architecture-design-package.md:39`、`implementation-slices.md:39,90`、`permission-matrix.md:148` 需按 P1-12 修订 | 建议 Manager 授权 Architect 定向修订为「已有路由、PEP／租户回填待补」 | 文档与代码持续不一致，QA 会重复打回 |
| D-10 | S0 退出与 S1 Task Order | 本文件完成 ≠ S0 验收；H-SEC 参数与 D-01～D-09 未闭合 | 建议 Manager 汇总本清单→li 拍板 H-SEC 参数→Manager 批准 D 项→再开 S1 Task Order（含目录、验收命令、证据、回滚） | S0 不得标记 ACCEPTED；S1 不得开工 |

### 3.4 拍板汇总

| 拍板人 | 事项 | 建议时点 |
|---|---|---|
| Human（li）／业务 Owner | H-SEC-01～08 参数（§3.2）；H2-1／H2-2 数值确认 | 不晚于 S1／S4／S5／S6／S8 各自开工 |
| Manager | D-01～D-10；S0 退出；S1 Task Order | S0 评审会 |
| Security／RBR／合规 Owner | H3、H5、H6、H7 的对应参数 | 随切片设计评审 |
| Architect | D-01 Schema 增补、D-09 文档修订的技术实现 | 与 Manager 批准同步 |

---

## 4. S0 完成判据与 NOT RUN

### 4.1 S0 完成判据对照

判据来源：`implementation-slices.md` §2（交付／路由清单门禁／Demo／验收／回滚）＋`task-order.md` AC-1／AC-7。

| ID | 判据 | 本文证据 | 状态 |
|---|---|---|---|
| K1 | 契约清单：canonical／旧别名、13 族对象 Schema、错误、UI 状态、E0 场景 | §1.1～§1.4（13 族＋10 补充＋12 缺口）；错误 18 类逐项映射 | **完成（含缺口登记）** |
| K2 | 路由清单门禁：每个 AST／RBR／SEC／Fleet／RUN／KCX 现有路由有当前执行点与目标 PEP；MKT 按实测标注为「已有路由、PEP 待补」（设计原文「无路由」按 P1-12 作废）；内部 Connector 与节点列入 | §2.2～§2.5（46/46 文件、357 业务路由、非 HTTP 8 类执行点） | **文件级完成；Action 级映射未完成（按设计属 S1～S7）** |
| K3 | 决策清单：H-SEC-01～08 未闭合项＋建议 | §3.2（33 项字段＋2 项数值确认）＋§3.3（D-01～D-10） | **清单完成；Human／Manager 拍板未完成** |
| K4 | REQ-SEC 9/9 追踪 | `current-state-matrix.md:30-38` 九行；§3.1 登记 | **完成（仅追踪，不闭合）** |
| K5 | C-01～C-07 有闭合设计 | 跨域联合评审 `open=0`、`designAligned=7` | **完成（设计对齐）** |
| K6 | 所有 ADR 仍 `proposed` | `adr-contract-drafts.md:3` 全部 `proposed`；本文未改 | **完成** |
| K7 | S0 Demo 场景可映射 | Action 混淆 `SEC-10`、RBR selector `SEC-11/17`、nonce 跨对象 `SEC-11`、撤权缓存 `SEC-12`、IN_PROGRESS `SEC-13`、导出撤权 `SEC-14`、租约缺 sequence `SEC-15`；DESIGN-E0 22/22 PASS | **完成（设计模型）** |
| K8 | 回滚＝撤回设计，无运行影响 | 本文为新增文档，未改代码／Migration／契约；回滚即删除本文件 | **完成** |

**S0 文档层结论：完成。S0 验收门：未通过。** 原因：K2（Action 级 Resolver 映射）、K3（Human 参数）未闭合，且 D-01～D-10 待 Manager 拍板。S0 不得标记 `ACCEPTED`，S1 不得据此开工。

### 4.2 只读自检（本轮实际执行）

以下检查使用项目 Node（`C:\Program Files\nodejs\node.exe` v24.19.0）从 stdin 读取脚本，只读文件、不写任何产物：

| 检查 | 命令 | 实际输出 |
|---|---|---|
| Schema／契约族完整 | `node -`（读 `data-contracts.schema.json`） | 13 个顶层族、18 个 `$defs`、`authorizationRequest=false` |
| Action 注册表 | 同上（读 `action-registry.json`） | 180 条；ast 44／rbr 35／sec 29／mkt 44／dsh 4／fleet 8／run 9／kcx 7；active 170／deprecated 10；3 组歧义别名；`aliasVersion=aliases-v2`、`status=proposed` |
| 路由覆盖 | 同上（递归 `governance/src`） | 84 个 TS 文件、46 个含路由、359 条注册 |
| Action 引用 | 同上（正则扫描源码） | 源码引用 35 个 canonical／别名 Action 字面量 |
| H-SEC 清单 | 同上（读 `human-decision-checklist.md`） | H-SEC-01～08 齐全；32 行下划线空白＋1 个无下划线勾选项（合计 33）；H-SEC-02 无空白 |
| 设计切片引用 | 同上 | `§2 S0` 存在；`authorizationRequest` 增量已登记 |

以上结果为**静态文档／源码计数**，不构成任何运行时、DB、浏览器或外部系统证据。

### 4.3 NOT RUN

| 项目 | 状态 | 原因 |
|---|---|---|
| `npm test`／`npm run test:core`／`npm run test:ui` | **NOT RUN** | S0 为纯设计切片，无代码改动；Task Order §8 明确纯设计任务标记 NOT RUN |
| `python .tasks/review/validation/run_validation.py --domain EAAGP-003` | **NOT RUN（本轮）** | 该脚本会写 `validation/results/` 与报告，超出「只写 1 个新文档」边界；引用 2026-11-16 既有 22/22 PASS，不重跑 |
| E1（隔离 PG／Fastify inject／mock OAuth） | **NOT RUN** | 无 Migration／服务启动 |
| E2（真实 HTTPS／mTLS／隔离 CA／节点／Connector／出口／WORM／SOC） | **NOT RUN** | 外部环境未提供 |
| E3（企业微信／企业 CA／真实业务写／企业 SOC／WORM 签认） | **NOT RUN** | 企业材料与责任人未齐（H-SEC-08） |
| 浏览器交互、可访问性、`console` UI 测试 | **NOT RUN** | 无 UI 改动 |
| PostgreSQL 迁移执行、并发／隔离级别验证 | **NOT RUN** | 未执行任何 Migration |
| 生产代码／Migration／契约正文修改 | **未执行（边界）** | 本轮只读设计 |
| `git commit`／`push`／合并 | **未执行（边界）** | 无授权 |

### 4.4 证据边界与交接

1. 本文所有「已实现」判断基于静态阅读与计数，**不是**实现验收、QA 或 ACCEPTED 结论。
2. DESIGN-E0 22/22 PASS 只证明目标契约的参考模型自洽；引用它不构成 E1～E3 证据。
3. H-SEC-01～08 的「A 批准」仅批准设计方向；参数空白与 D 项未闭合前，任何域不得进入 enforce。
4. 建议交接顺序：Manager 汇总 §3.2／§3.3 → li 拍板 → Architect 按 D-01／D-09 修订契约与文档 → Manager 批准 S0 基线与 S1 Task Order。
5. 本文如与设计正文冲突，以冻结设计正文与 Human 决策记录为准；本文只登记差异，不改写原文。

---

## 附：变更记录

| 日期 | 版本 | 变更 | 执行者 |
|---|---|---|---|
| 2026-11-17 | v0.1 | 新建 S0 契约／路由／决策清单；只读设计，未改代码与契约 | Full-stack Developer Agent |

## 5. 2026-11-17 补记：S0 验收门已通过（Manager）

- **依据**：li 2026-11-17 确认 H-SEC-01/03/04/05/06/07/08 + H2-1/H2-2 + D-01~D-10（见 `decisions/decision-log-2026-11-13.md`uff09。
- **S0 验收门：通过**（K3 Human 参数已拍板；D 项已决；K2 Action 级映射随 D-01/D-05 实施）。
- **S1 Task Order**：`EAAGP-003/s1-task-order.md`uff08已下发）。
