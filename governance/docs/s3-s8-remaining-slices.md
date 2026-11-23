# EAAGP-003 S3～S8 剩余切片实施说明（governance）

- 日期：2026-11-19（Asia/Shanghai）
- 执行者：Full-stack Developer Agent
- 设计依据：`.tasks/review/EAAGP-003/implementation-slices.md` §5～§9、`data-contracts.schema.json`
  （D-03／D-06／D-07／D-09～D-13）、`s0-contract-route-decision.md`（G-05／G-07／G-08／G-10～G-12、D-04～D-08）
- 边界：只改 `governance/`；不改契约方向与 `.tasks/` 设计正文；**未 commit／push**
- 前置：S0（契约／路由／决策）、S1（`role_assignment` 租户化）、S2（PEP 接线）已完成

> 本轮是**后端切片**：`console/src` 不在本次负责目录内，S7 的 React 共享组件与 S8 的 E2／E3
> 外部环境分别标记为 `NOT RUN`（见 §7）。所有「已实现」均以本目录测试与静态门禁为证据，
> 不等于 QA／生产验收。

## 1. 切片与交付映射

| 切片 | 本轮交付 | 状态 |
|---|---|---|
| S2 收尾 | Decision 缓存／TTL（D-03／H-SEC-06）：`src/decision-cache.ts`，`pdp.ts`／`pep.ts` 接线 | 完成（默认 on，5s TTL，30s 上限） |
| S3 | KCX／MKT／Connector 路由 PEP 登记（+57 条）；`src/data-permission.ts`；`src/connector-envelope.ts` | 完成（PEP 默认 shadow；enforce 逐域开关） |
| S4 | `src/action-execution.ts`（消费／执行／对账／Round 投影）；`db/migration-v41-sec-action-execution.sql` | 完成（模块 + DB 约束） |
| S5 | `src/offline-lease.ts`（lease-v2 + LeaseUsage）；`db/migration-v42-offline-lease-v2.sql` | 完成（签发／校验／消费／对账） |
| S6 | `src/audit-chain.ts`、`src/export-job.ts`；`db/migration-v43-audit-export.sql` | 完成（链／Checkpoint／ExportJob） |
| S7 | `src/legacy-write-guard.ts`（`index.ts` 接线，默认 `warn`）；`src/ui-state.ts` 共享状态投影 | 后端完成；Console React 组件 NOT RUN |
| S8 | E2／E3 前置与证据口径 | **NOT RUN**（外部环境／企业材料未提供） |

## 2. 新增模块（本轮新增）

### 2.1 `src/decision-cache.ts`（D-03／H-SEC-06）

- 只缓存 **R0/R1 普通只读 PERMIT**；R2/R3、写／导出／执行、列表／通配、带审批／在线／租约／MFA
  义务的决定**永不缓存**；DENY 不缓存。
- 缓存键绑定 `policyDigest + statusVersion/membershipVersion/roleVersion + 撤销 epoch + requestHash
  + context`；命中仍加载策略快照（策略一变即 miss），并重签 `decisionId/evaluatedAt`
  （`authorization_decisions.id` 逐请求唯一）。
- TTL：默认 5s（H6-3 在线 ≤5s），硬上限 30s（H6-1），`AUTHZ_DECISION_CACHE_TTL_MS` 只能收紧；
  模式 `AUTHZ_DECISION_CACHE_MODE=off|shadow|on`（默认 `on`；`shadow` 只写不复用）。
- 撤权：`invalidateSubject()` bump epoch + 清条目；`invalidateTenant()`／`invalidateAll()`。
- PEP 在 `authorization_decisions.environment` 记录 `cacheHit`／`cacheKey` 证据。

### 2.2 `src/data-permission.ts`（S3 KCX／MKT 数据权限）

- 身份只从 `req.auth` 派生（`dataActorFromAuth`）；body 的 `roles/scopes/permissions/actor/principal`
  由 `stripSelfReportedAuthority` 剥离并登记。
- search／snapshot／preview／resolve／raw 分权；raw 永远同租户且需原始正文角色／权限（H5-2）。
- 跨租户只允许「未撤销、未过期、grantee 匹配、只读动作」的 ShareGrant（H-SEC-02 不共享 raw）；
  跨租户不可见统一 `RESOURCE_NOT_FOUND`（防枚举）。
- 分类上限（confidential 需同租户；restricted 需原始正文权限）、dataScope 交集、跨 Snapshot 拒绝。
- MKT：目录可见 ≠ 申请 ≠ 安装 ≠ 执行；安装后执行仍需 `rbr.role.execute`。
- `ContextNonceLedger`：Context nonce 5 分钟、单用途、跨主体／provider 拒绝。

### 2.3 `src/connector-envelope.ts`（S3 Connector 主体传播）

- 信封绑定 Principal／tenant／TaskRun／Assignment／Artifact／contentDigest／dataScope／payloadHash／
  policyVersion／policyDigest／nonce；匿名构造 401、缺绑定／通配 scope 403。
- HMAC-SHA256 签名 + `timingSafeEqual`；TTL 默认 60s、上限 5 min、±5s 时钟偏差。
- `verifyConnectorEnvelope` 校验签名／时钟／TTL／租户／绑定；`redactConnectorEnvelopeForLog`
  不输出签名与 dataScope 明细。
- 生产建议升级 Ed25519／mTLS 服务密钥（方向不变，本模块只锁定「必须签名＋必须校验」）。

### 2.4 `src/action-execution.ts`（S4 一次性执行）

- `beginExecution`：单事务「锁 approvals → 状态／tenant／payloadHash → 原子消费 nonce →
  插入 `action_execution`（approval 唯一）→ Request 置 CONSUMED」；任一步失败回滚。
- `completeExecution`：状态机 `ACCEPTED→RUNNING→{SUCCEEDED|FAILED|UNKNOWN}`；`SUCCEEDED` 必须
  `businessReceiptRef + businessReceiptDigest`；`UNKNOWN` 置 `reconciliationState=PENDING`。
- `reconcileExecution`：只允许从 UNKNOWN 结算，成功仍要 receipt；终态不可变。
- `projectRoundStatus`：C-03 两阶段投影——Request=CONSUMED 但业务回执未核实 → `CONSUME_PENDING`；
  仅 `SUCCEEDED + RECONCILED_SUCCEEDED + receiptDigest` → `CONSUMED`。
- 外部 Connector 调用**不在事务内**（调用方 commit 后执行，再用 `completeExecution` 落结果）。

### 2.5 `src/offline-lease.ts`（S5 lease-v2）

- Ed25519 签名 + 可信 `keyId` 公钥集；R3 永不离线（签发与校验都拒绝）。
- 完整绑定 tenant／node／instance／assignment／artifact／digest／policy／decision／epoch；
  显式 dataScope／allowedActions（禁 `*`）；TTL ≤ maxTtlSeconds ≤ 24h；quota（runs／toolCalls／
  bytes／perAction）；`usedRuns=0`、`quota.maxRuns=maxRuns`。
- `verifyOfflineLease`：签名 → keyId → 时钟窗口 → TTL → 绑定 → 动作风险 → 撤销 epoch。
- `consumeLeaseUsage`：sequence 连续、nonce／execution 去重（DUPLICATE 不重复扣减）、
  配额超界／缺口显式失败；`quarantineUsageState` 阻断后续执行；状态可 JSON 序列化（重启不丢）。
- `reconcileLeaseUsages`：缺口／重复／超配额清单与 `nextSequence`，`ok=false` 即 quarantine。
- 旧 `lease-v1.ts`／`policy_lease` 保持历史只读（DB 只 expand 版本列）。

### 2.6 `src/audit-chain.ts`（S6 审计链／Checkpoint）

- 追加写：`sequence` 连续、`prevEventHash` 链式、`eventHash` 覆盖全部规范化字段；
  `verifyAuditEvents` 报告第一个断点（字段篡改／缺口／顺序）。
- 订正只追加 `correctsEventId`（必须指向同链更早事件），原事件不可改。
- Checkpoint：Merkle root + Ed25519 独立审计键；**缺外部锚点只能 PENDING**，
  `auditCheckpointView` 对外投影 `PENDING_ANCHOR`；`anchorCheckpoint` 后才是 VERIFIED。

### 2.7 `src/export-job.ts`（S6 ExportJob）

- 状态机 `REQUESTED→AUTHORIZED→GENERATING→READY→DOWNLOADED→DELIVERED`，另含
  `DENIED／REVOKED／EXPIRED／FAILED`。
- 申请需 `sec.audit.export`；`includesRaw` 需 `sec.auditraw.read`（双权限）；目的地必须在 Egress
  allowlist；**申请／生成／下载／投递每阶段重新授权**（注入 authorizer，生产接 PDP）。
- READY 后撤权 → `REVOKED`，下载／投递 403；过期 → `EXPIRED`（410）；`DELIVERED` 必须有明确
  `deliveryReceiptDigest`；每阶段写审计记录。

### 2.8 `src/legacy-write-guard.ts`（S7 旧写禁用）

- 登记 15 条旧写口（assets／tasks／ledger／approvals／presets／semantics／connectors／knowledge），
  每条给出替代路由与 410／404 处置。
- `LEGACY_WRITE_GUARD_MODE=off|warn|enforce`（默认 **warn**：只登记与告警，不改变响应）；
  `enforce` 才返回 `LEGACY_WRITE_DISABLED`／`LEGACY_WRITE_PORT_REMOVED`。
- `index.ts` 在模块挂载前注册；`legacyInternalCallDecision` 覆盖内部 Connector 直调（不允许绕过登记）。
- 回滚：只回 `enforce→warn|off`；后端 PEP 与旧写登记不放宽。

### 2.9 `src/ui-state.ts`（S7 共享状态投影）

- `decisionView／approvalStateView／executionStateView／leaseStateView／auditExportStateView`，
  字段与 Schema 对齐，UI 只做展示。
- 硬口径：UNKNOWN 永不显示成功且必须对账；`CONSUME_PENDING`／缺 receipt 的 SUCCEEDED 显示
  「等待业务回执」；`CONSUME_PENDING` 不显示「已消费」；R3 租约 `offlineAllowed=false`；
  缺锚点的 Checkpoint／导出不显示 VERIFIED；撤权／过期导出不可下载。

## 3. 路由 PEP 覆盖（S3）

`src/route-security.ts` 新增 57 条（总 87）：

| 域 | 条数 | 代表 Action |
|---|---|---|
| kcx | 33 | `kcx.knowledge.search`、`kcx.knowledgeraw.read`（export 审计档）、`kcx.snapshot.read`、`kcx.context.preview／resolve`、`kcx.source.manage` |
| market | 18 | `mkt.listing.*`、`mkt.grant.*`、`mkt.session.*` |
| connector | 6 | `ast.connector.discover`、`ast.connector.acceptproposal` |

- Action 均来自 `action-registry.json`（快照 `action-registry.data.ts`）；启动门禁
  `assertRouteSecurityRegistry()` 会拒绝未注册／歧义／缺 Resolver 的条目。
- 模式：默认 shadow（只记录 Decision 与差异），逐域 enforce 用
  `AUTHZ_PEP_ENFORCE_ROUTES`（逗号分隔 route id）或全局 `AUTHZ_PEP_MODE=enforce`。
- 新路由条目在 `index.ts` 已注册的全局 PEP 中自动生效，无需再注册路由。

## 4. Migration（本轮新增）

| 迁移 | 内容 | 回滚 |
|---|---|---|
| `migration-v41-sec-action-execution.sql` | `approvals` expand `round/rbr_round_id`；新增 `action_execution`（approval／nonce 唯一、SUCCEEDED 必须 receipt）与 `rbr_approval_round`（PK／release+round／approval_request 三唯一键） | 停新写、回应用；不 DROP |
| `migration-v42-offline-lease-v2.sql` | `policy_lease` 只 expand `lease_version/key_id/revocation_epoch`；新增 `offline_lease`（R3 拒绝、通配 scope 拒绝、TTL／usedRuns 约束）、`lease_usage`（sequence／nonce／execution 唯一）、`lease_quarantine` | 停新签与离线动作、在线对账；保留证据 |
| `migration-v43-audit-export.sql` | 新增 `audit_event`（链内 sequence／hash 唯一）、`audit_checkpoint`（缺锚点不得 VERIFIED）、`export_job`（DELIVERED 必须 receipt） | 停 raw／export；保留链与 checkpoint |

三个迁移均在 `db/migrations.mjs` 登记一次，并用真实 embedded PostgreSQL 验证可重跑。

## 5. 配置开关

| 环境变量 | 默认 | 作用 |
|---|---|---|
| `AUTHZ_DECISION_CACHE_MODE` | `on` | `off`／`shadow`（只写不复用）／`on` |
| `AUTHZ_DECISION_CACHE_TTL_MS` | `5000` | 只收紧，硬上限 30000 |
| `AUTHZ_PEP_MODE` | `shadow` | `off`／`shadow`／`enforce` |
| `AUTHZ_PEP_ENFORCE_ROUTES`／`AUTHZ_PEP_SHADOW_ROUTES` | 空 | 逐路由 enforce／shadow 白名单 |
| `LEGACY_WRITE_GUARD_MODE` | `warn` | `off`／`warn`／`enforce`（410／404） |
| `CONNECTOR_ENVELOPE_SECRET` | 回退 `JWT_SECRET` | Connector 信封签名密钥 |

## 6. 测试

| 文件 | 覆盖 | 结果 |
|---|---|---|
| `test/decision-cache.test.mjs` | 可缓存判定／TTL／撤权／模式／PEP 命中 | 10/10 PASS |
| `test/s3-data-permission.test.mjs` | registry 门禁＋PEP、数据权限、ShareGrant、nonce、Connector envelope | 13/13 PASS |
| `test/action-execution.test.mjs` | 同事务消费、双请求、跨对象 nonce、payload 变化、UNKNOWN、对账、Round 投影 | 9/9 PASS |
| `test/offline-lease-v2.test.mjs` | 签发／R3／校验／配额／缺口／重启／对账 | 11/11 PASS |
| `test/s6-audit-export.test.mjs` | 追加链／篡改／订正／Checkpoint／ExportJob 全生命周期 | 13/13 PASS |
| `test/s7-legacy-ui-state.test.mjs` | 旧写 guard 三模式／内部直调／五类共享状态 | 8/8 PASS |
| `test/s3-s6-migrations.test.mjs` | 真实 PG：v41／v42／v43 结构、唯一键、CHECK、幂等 | 7/7 PASS |

命令：`node --import tsx --test --test-concurrency=1 test/<file>`（项目 Node `C:\Program Files\nodejs\node.exe`）。

全量 `--test-concurrency=1`：**764 tests / 763 pass / 1 fail**（第二次；`.tmp/s3-s8-full-test-20261119-r2.log`）。
唯一失败 `rbr-role-definition-pg` 由并行工作流的 `migration-v46-dependency-s7.sql`
（创建 `dependency_closures`）与 EAAGP-002 B 阶段测试断言冲突引起，**不是本切片改动**；
第一次全量里的 `sec-approvals-boundary` 已由本切片按 S4 单写者更新并 4/4 PASS。
tsc：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` → 0 error。

## 7. NOT RUN

| 项 | 原因 |
|---|---|
| Console React 共享组件（`DecisionView` 等）与真实浏览器／可访问性 | `console/src` 不在本次边界；本目录只交付后端投影与测试 |
| 逐域 enforce（KCX／MKT／Connector）生产流量切换 | 需真实流量与 shadow 差异报表（S2 NOT RUN 同口径） |
| AST／RBR／Fleet／RUN 域 Resolver 全量回填 | 属 S2 DB 子项与 S5 节点侧实现，未在本次范围 |
| 节点本地持久事务（`node-agent` 落库）与中心 lease_usage 写入 | 本模块提供纯逻辑与 Python/TS 侧接口，节点包不在 `governance/` |
| Sec-approval 路由改用 `beginExecution` 接入 | 需与 `sec-approvals.ts` 现有 nonce 流程一起改并回归；本轮只交模块与 DB |
| E2（真实 HTTPS／mTLS／隔离 CA／节点／Connector／出口／WORM／SOC） | 外部环境未提供 |
| E3（企业微信／企业 CA／真实业务写／SOC／WORM 签认） | 企业材料与责任人未提供（H-SEC-08） |
| 审计应用角色 GRANT（INSERT/SELECT only） | 部署脚本按角色执行，仓库无生产角色定义；迁移注释已写明口径 |

## 8. 回滚

1. 关闭决策缓存：`AUTHZ_DECISION_CACHE_MODE=off`（Decision.cacheKey 回到 null，行为同一期）。
2. 关闭新域 PEP enforce：从 `AUTHZ_PEP_ENFORCE_ROUTES` 移除或 `AUTHZ_PEP_MODE=shadow`；registry 保留。
3. 旧写守卫：`LEGACY_WRITE_GUARD_MODE=warn|off`。
4. 新执行／租约／导出：停对应入口调用并在线对账；**不重开 CONSUMED、不复用 nonce**。
5. Migration 不 DROP：保留 `action_execution`／`offline_lease`／`lease_usage`／`audit_event`／
   `audit_checkpoint`／`export_job` 与 quarantine 证据；已外发／已写业务走独立补偿流程。
