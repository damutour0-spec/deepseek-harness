# 治理面（governance）

中心控制服务（TypeScript + Fastify + PostgreSQL + Casbin），承担资产仓库、语义注册表、策略中心、舰队注册、运行台账、评估门禁。

## 目录

```
governance/
├── db/schema.sql       # Postgres 表结构（M0-1）
├── src/index.ts        # API 骨架（M0-5）
└── package.json
```

## 环境变量

- `DATABASE_URL` — PostgreSQL 连接串
- `PORT` — 监听端口（默认 3000）
- `SERVICE_PRINCIPALS` — 服务间 mTLS 证书指纹 → 服务身份映射，JSON：`{"<sha256-fingerprint>":"sec"|"flt"}`；仅用于 SEC/FLT 取消通道，不接受请求体/请求头自报
- `SERVICE_TENANT_ID` — 服务 Principal 的权威租户（默认 `default`）

## TC-FLT-01 / TC-FLT-02（2026-11-13）

- **工具事件**：`POST /api/v1/market/dsh/tool-events`（节点 mTLS，幂等 `eventId`；`sequence` 缺口返回 `gap:true` → `TOOL_EVENT_GAP`）；`GET /api/v1/market/dsh/tool-events?taskRunId=`（租户/节点范围只读）返回事件与推导状态 `NOT_INVOKED / INVOKED_RESULT_UNKNOWN / COMPLETED|FAILED`。
- **FLT→AUTO 自动接线**：事件入库后按 `taskRunId` 更新 `market_trigger_dispatch.tool_state`（`COMPLETED/FAILED → INVOKED`；`INVOKED_RESULT_UNKNOWN` 仅在该派发已 `REJECTED` 时补死信，运行中 STARTED 不提前死信），AUTO `classifyRetry` 据此判定：`NOT_INVOKED` 可重试、`INVOKED`/`INVOKED_RESULT_UNKNOWN` 永不自动重试。
- **取消请求**：`POST /api/v1/task-runs/{id}/cancel` 接收 `reason`（仅 `MANUAL`/`SAFETY_POLICY`）+ 可选 `requestedBy`/`idempotencyKey`；发起人取自 SSO 用户或已验证服务证书；服务身份只能 `SAFETY_POLICY`；写入 `task_cancel_request` + `authz_log`。
- 迁移：`db/migration-v31-resource-tool-events.sql`（已在 `db/migrations.mjs` 注册）。

## TC-AUTO-01 / TC-AUTO-02（2026-11-13）

- **派发表**：`POST/GET /api/v1/automation/dispatches`；`dispatch_key` 唯一，重复投递返回 `duplicate:true`，不建第二个 Task；`/dispatch` 重复调用不重复建 TaskRun。
- **TTL**：`POST /api/v1/automation/dispatches/ttl-sweep`；QUEUED 超时 → `REJECTED(EVT_QUEUE_TTL_EXCEEDED)`；PAUSED 冻结 TTL；DRAINING/CLOSED 拒绝。
- **重试分类**：仅 `tool_state=NOT_INVOKED` 可重试（最多 3 次，每次新 attempt + 新 TaskRun）；`INVOKED`、`INVOKED_RESULT_UNKNOWN`（结果待核实）不重试；结果待核实不重放。
- **死信**：归 AUTO、不可关闭；`/dead-letter/close` 返回 409；非结果待核实可重放。
- **租户级角色（D-14）**：`automation-operator` 为**租户级**角色。所有变更端点（`/dispatch`、`/retry`、`/replay`、`/tool-state`、`/ttl-sweep`）从认证上下文取唯一/default tenant，**不得由请求体/查询参数自报**；跨租户对象返回 404；`ttl-sweep` 只处理本租户。
- 迁移：`db/migration-v31-automation-dispatch.sql`（已在 `db/migrations.mjs` 注册）；测试：`test/automation-dispatch.test.mjs`。
- **D-14 追加（2026-11-13 AUTO，按 SEC 答复 S2/S3/S5～S8）**：
  - 作用租户改为复用 `fleet-auth.singleTenant`：`?tenantId=` 仅作选择器，必须属于 `auth.tenantIds`，否则 403 `TENANT_ACCESS_DENIED`（写 `authz_log`）；请求体 `tenantId` 仍忽略。
  - 路径寻址跨租户仍 404 `DISPATCH_NOT_FOUND`（防枚举），对象属于其他租户时写 `authz_log`（`allowed=false`，`data_scope` 含 `DENY / TENANT_MISMATCH`、调用方租户、实际租户）。
  - 唯一键改为 `(tenant_id, dispatch_key)`，不同租户同 key 可共存，原跨租户撞键 409 取消；迁移 `db/migration-v31-automation-dispatch-tenant-key.sql`。
  - 人工端点拒绝节点证书与服务身份（403 `AUTOMATION_HUMAN_ONLY`）；`/replay`、`/tool-state` 必填 `reason`（400 `REASON_REQUIRED`），写审计。
  - `tool_state` 单调 `NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED`（可跳级、不可回退；新 attempt 重新从 `NOT_INVOKED` 起算）：HTTP 回退 409 `TOOL_STATE_REGRESSION`；FLT 进程内 `syncToolStateForTaskRun` 返回 `{applied,from,to}` / `NO_CHANGE` / `TOOL_STATE_REGRESSION`，并写审计 `automation.dispatch.tool_state_synced` / `tool_state_sync_failed`。对接说明：`.tasks/review/EAAGP-004-v2/decisions/auto-d14-sec-flt-handoff-2026-11-13.md`。
- **错误码登记（TC-AUTO-02b，2026-11-13 AUTO）**：
  - `TOOL_STATE_AUDIT_FAILED`：HTTP `POST /api/v1/automation/dispatches/:key/tool-state` 回退被拒（含条件 UPDATE 命中 0 行、重读后判定为回退的并发路径）时，`REJECTED_REGRESSION` 审计（`automation.dispatch.tool_state_synced`）写入失败。状态码 **500**；**fail-closed**：整个事务回滚，派发记录不变、不返回 409。错误体与 GW 拒绝路径同结构：`{"error":{"code":"TOOL_STATE_AUDIT_FAILED","message":"...","requestId":"<Fastify req.id>"}}`。
  - `TOOL_STATE_CONFLICT`：同一路径条件 UPDATE 命中 0 行、重读后当前值仍落后于尝试值，按当前值重试一次仍未生效。状态码 **409**，事务回滚，错误体沿用 AUTO 既有扁平结构 `{"error":"TOOL_STATE_CONFLICT","message":"..."}`。
  - 并发路径其余判定同进程内 sync：记录已不存在 → 404 `DISPATCH_NOT_FOUND`；当前已等于尝试值 → 200 `NO_CHANGE`（不写回退审计）；当前已更远 → 409 `TOOL_STATE_REGRESSION` 并写 `REJECTED_REGRESSION` 审计。既有 409 `TOOL_STATE_REGRESSION` 等错误体不变。

## 启动

```bash
npm install
npm run migrate      # 按 db/migrations.mjs 为当前库补齐待执行迁移（需 DATABASE_URL；只追加，不删库）
npm run dev          # 开发热加载
```

## 状态

- [x] M0-1 schema
- [x] M1-1 资产 CRUD + 版本 + 命名空间（`src/assets.ts`）
- [x] M1-2 语义注册表（`src/semantics.ts`）
- [x] M1-3 岗位档案（`src/presets.ts`）
- [x] 编译验证：`npm install --ignore-scripts` + `tsc --noEmit` 通过
- [x] M2-1 实例注册/心跳/注销（`src/instances.ts`）
- [x] M2-2 运行台账（`src/ledger.ts`）
- [x] M3-2 RBAC/ABAC 授权（`src/policy.ts`，含 role_assignment 表）
- [x] M3-1 企业微信 OAuth2 SSO（`src/auth.ts`）
- [x] M1-5 中心技能库（`src/skills.ts`，供远程 SkillProvider 拉取）
- [x] M4-1/2/3 评估 + 门禁（`src/eval.ts`）
- [x] M2-3 运行看板聚合（`src/dashboard.ts`）
- [x] M3-4 审计导出（`src/audit.ts`）
- [x] M5-1 Skill 沉淀流水线（`src/flywheel.ts`）
- [x] M2-5 团队空间（`src/spaces.ts`）
- [x] M3-3 权限下发 PEP（`bundles/permission-pep/`）
- [x] M2-4 任务生命周期（`src/tasks.ts`）

## 测试

- 单文件 / 网关相关（可并发）：

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/gateway-tenant-isolation.test.mjs test/gateway-rules-authz.test.mjs test/gateway-enforcement.test.mjs test/gateway-policy.test.mjs test/dsh-version-lock.test.mjs test/gw02-egress-proxy.test.mjs
```

- **全量测试必须加 `--test-concurrency=1`（串行）。**
  - 原因：多个测试文件（automation-dispatch、flt-auto-toolstate、flt-tool-cancel、market-listing、run-legacy-resume、run-tenant-termination、sec-resource-revocation 等）各自用 `embedded-postgres` 启动临时 PostgreSQL。默认并发时它们同时执行 `initdb`，互相卡死，钩子约 190 秒超时，导致大批用例失败（2026-11-13 实测：默认并发 254 项中 95 项失败；串行 254/254 通过，约 200 秒），并会留下孤儿 `initdb` 进程。
  - 完整命令（Windows PowerShell，在 `governance` 目录）：

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test --test-concurrency=1 (Get-ChildItem test -Filter *.test.mjs | ForEach-Object { "test/" + $_.Name })
```

  - bash 等价：

```bash
node --import tsx --test --test-concurrency=1 test/*.test.mjs
```

  - 若曾以并发方式跑失败，先确认没有残留的 `initdb` / `postgres` 进程（Windows：`Get-Process initdb,postgres -ErrorAction SilentlyContinue`）再重跑。
- 类型检查：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`。

- **下线注（2026-11-13，TC-RUN-10）**：旧 `/tasks` 系列接口已下线，统一返回 410 `DEPRECATED_ENDPOINT`，请改用 `/api/v1/task-runs`。原条目见本文件 README:69。

- **更正（2026-11-13，RUN）**：上方 TC-RUN-10 下线注所写原条目位置「README:69」，因 AUTO 在其前插入 4 行，现应为第 73 行。

## 离线 Lease 到期收口 sweep（2026-11-14，TC-P1-CLOSE-RUN-01，OQ-52 Q4）

- 端点：`POST /api/v1/task-runs/offline-lease-expiry/sweep`（`src/task-run-offline-sweep.ts`）。调用角色与 AUTO `ttl-sweep` 一致：`admin` / `automation-operator`，仅 SSO 用户；节点证书与服务身份返回 403。作用租户取认证上下文，`?tenantId=` 只作选择器。请求体不接受 `now` 或候选注入。
- 两段收口：第一次 sweep 把候选运行（`RUNNING` / `DISPATCHING` / `CANCEL_REQUESTED`）推到 `TERMINATING`，原因码 `LEASE_EXPIRED`，并释放该运行的 Lease；OQ-51 的 30s 证据截止过后，由下一次 sweep 落 `TERMINATED_UNCERTAIN`。迟到的 start/complete/fail/cancelled/result 仍返回 409，终态不变，证据写 `normalized_run_event`（`TASK_RUN_LATE_REPORT`）并记 `authz_log`。
- **部署要求（扫描间隔）**：治理服务进程内不起定时器，必须由部署方（cron / 调度器）按租户定时调用上述端点。建议间隔 **10s**，不得超过 **30s**；从 Lease 到期到落 `TERMINATED_UNCERTAIN` 的最长时延约为「候选判定条件成立的时刻 + 1 个间隔 + 30s 证据截止 + 1 个间隔」。每次调用每段最多处理 200 条，积压由后续调用继续处理。调用身份使用该租户的 `automation-operator` 账号。
- 候选判定（离线判定、任务级 Lease）**待 li 拍板 OQ-52 第 1–2 项**。当前默认实现是保守口径，宁可不选中也不误杀：只选中绑定了任务级 Lease、所有 Lease 都已到期、且到期后节点和实例都再无心跳的运行。一期派发路径不签发任务级 Lease，所以在口径确定前，该端点在现网基本不会收口任何运行。

- **更正（2026-11-14，TC-P1-CLOSE-RUN-02）**：上一条「候选判定……待 li 拍板 OQ-52 第 1–2 项」已由 li 2026-11-14 09:29 裁定取代（`decision-log-2026-11-13.md` L503–542 第 2 条），以本条为准，原句不改：以 `node.last_seen` 超过 300 秒判定节点离线并收口，状态限 `RUNNING` / `DISPATCHING` / `CANCEL_REQUESTED`；不新增、也不再要求任务级 Lease，不看 `runtime_instance.last_heartbeat`；有绑定 Lease 的运行收口时一并吊销。阈值可用环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS`（正数秒）覆盖，默认 300。`node.last_seen` 为空（从未心跳）的节点裁定未写明，当前不收口。


## MKT：Listing/UsageGrant（2026-11-16，TC-P1-IMPL-MKT-01）

- **迁移**：`db/migration-v31-market-listing.sql`（S1）与 `db/migration-v31-market-grant.sql`（S2）均已登记进 `db/migrations.mjs`；后者新增 `market_grant` 与只读投影 `market_org_position_projection`（OQ-28 方案 A，投影同步作业 NOT RUN）。
- **Listing API**（`src/market/listing-api.ts`，默认受 `MARKET_LISTING_ENABLED` 控制、fail-closed）：`POST/GET /api/v1/market/listings`、`GET /listings/{id}`、`PUT /listings/{id}/revisions/{no}`、`POST .../submit`、`POST /listings/{id}/unlist`，以及过渡入口 `POST /listings/{id}/publish`（消费 SEC `market-listing-review` 决策事实后发布；`approval.decided.v1` 事件消费者 NOT RUN）。`index.ts` 用 `SecListingReviewClient` 走真实 SEC `createApproval`（同一事务），不再使用 mock。
- **UsageGrant API**（`src/market/grant-api.ts`，`MARKET_GRANT_ENABLED` 默认关闭、fail-closed（G-F1，2026-12-02）；只有显式 `true` 才开启写 API，未设置/空值返回 `403 FEATURE_DISABLED`，读路径不受影响）：`POST/GET /api/v1/market/agent-grants`、`GET /agent-grants/{grantId}`、`POST .../submit`、`POST .../revoke`、`POST .../expire`、过渡入口 `POST .../activate`。
- **不变量**（`src/market/grant.ts`）：主体只能是组织岗位且投影里 ACTIVE；只对当前已发布 revision 固定版本（禁 latest/历史）；四维能力必须是 revision `capabilityManifest` 的精确子集、空即无能力；`approvalPayloadHash` 由 SEC 导出函数计算并绑定已存 payload；SEC 决策后不直接 ACTIVE，MKT 复核 payloadHash/能力 digest/岗位后才 CAS 置 ACTIVE；撤销 `REVOKED` + `revocationEpoch+1` + 审计 + outbox `market.grant.revoked.v1`（GAPC-P0-07 C 侧：撤权事务只写 C 授权状态与 `market_subscription` 投影，不再级联 `market_session`/`market_lease`/`task_run`；会话/Lease 由 B 消费新的 DENY Decision 后按既有路径终止，RUN 收尾在途 TaskRun）。
- **K2 幂等**：创建用 `Idempotency-Key`（同键同请求 200 重放、同键异请求 409 `IDEMPOTENT_CONFLICT`）；**每次提交必须用新的 `Idempotency-Key`**，同一 key 重试返回首次审批，已提交后用新 key 返回 409 `GRANT_ALREADY_SUBMITTED`。
- **DELIV S3 上游接口**：`grantSnapshotForSession(db,{tenantId,grantId})` 输出与 `delivery/session-manifest.ts::UsageGrantSnapshot` 兼容的权威快照（含 `releaseId`/`releaseContentDigest`/`allowedCapabilities`/`expiresAt`/`revision`/`revocationEpoch`）；REVOKED/EXPIRED 一律 403，DELIV 不得再把请求体当 Grant。
- **测试**：`test/market-grant.test.mjs`（16 项，真实 PG + 真实 SEC 审批，含 Listing→SEC→发布→Grant、DELIV SessionManifest 集成与 G-F1 fail-closed 用例）；`test/market-listing.test.mjs`（10 项）。
- **NOT RUN**：事件消费者、SUPERSEDED 自动取代、到期扫描器、批量撤权、G-07/G-08/G-09、组织岗位投影同步、运行中会话立即终止。

## DELIV：会话路由与持久化（2026-11-16，S3.2/S3.3）

- **迁移**：`db/migration-v32-deliv-session.sql`（已登记 `db/migrations.mjs`）纯增量新增 `market_session` / `market_session_manifest` / `market_lease` / `market_ready_evidence`；不修改任何既有表。
- **唯一入口（OQ-PD-DLV-16）**：`POST /api/v1/market/sessions`（E-01，Action `mkt.session.create`，人类 SSO + 资源门禁）。请求必填 `tenantId`/`orgPositionId`（恰好一个）/`grantId`/`purpose`/`Idempotency-Key`；`resourceId` 可来自 body 或 `X-DSH-Resource-Id`（参考字段）。响应 **202** `{sessionId,taskId,status,resolvedVersion,manifestRef,lease,expiresAt}`；同键同载荷 200 重放（`Idempotent-Replay: true`），同键异载荷 409 `IDEMPOTENT_CONFLICT`。
- **E-02**：`GET /api/v1/market/sessions/{sessionId}/manifest` 返回完整签名 SessionManifest，响应头 `X-EAAGP-Manifest-Digest`；资源首次取件触发 `MANIFEST_READY → LOADING`；资源身份由会话记录解析，客户端自报 `resourceId` 不一致返回 409 `SES_RESOURCE_MISMATCH`；治理面管理员可只读（`mkt.session.read`）。
- **E-03**：`POST /api/v1/market/sessions/{sessionId}/ready` 接收签名 Ready 证据；`Idempotency-Key` 缺省按 `(sessionId, manifestDigest, nonce)` 派生；11 步校验通过后 Lease `ISSUED→ACTIVE` 与证据写入同事务；失败写 FAILED 证据、会话 `LOAD_FAILED`、Lease 保持 `ISSUED` 可重试；资源身份公钥取 FLT 注册时登记的 `node_public_key`（`getDshResourceTrustedKey`）。
- **节点发现**：`GET /api/v1/market/sessions?status=&resourceId=`（资源身份）供 node-agent `listPending()` 使用；不属于 E-01～E-06 契约表，是节点轮询的必要支撑。
- **权威输入**：Grant 取 MKT `grantSnapshotForSession`、资源取 FLT `getDshResourceSnapshot`、ReleaseManifest 取 T4-ASSET `getActiveReleaseManifest`；请求体不作为 Grant/资源/Release 的权威。Release 信任库为 `RELEASE_TRUSTED_PUBLIC_KEYS` / `RELEASE_TRUSTED_PUBLIC_KEYS_FILE`，缺失时 E-01 fail-closed `DELIV_RELEASE_TRUST_MISSING`。
- **会话签名密钥（OQ-42 提案）**：`DELIV_SESSION_MANIFEST_PRIVATE_KEY`/`_PUBLIC_KEY`、`DELIV_SESSION_LEASE_PRIVATE_KEY`/`_PUBLIC_KEY`；`AUTH_DISABLED=true` 的隔离环境生成进程内临时密钥，生产必须显式配置。
- **DD-31 开关**：`DELIV_ALLOW_DEGRADED_READY`（默认 `true`，显式 DEGRADED 可进入 `DEGRADED_READY` 并激活 Lease）；`DELIV_READY_TIMEOUT_SECONDS` 默认 120（OQ-43 未冻结）。
- **测试**：`test/deliv-session-e2.test.mjs`（8 项，隔离 PostgreSQL + 真实 Fastify HTTP + node-agent `createNodeSessionProtocol`：E-01→E-02→装载→E-03、DEGRADED、E-01/E-03 幂等、篡改签名拒绝、LOAD_FAILED 重试、资源暂停门禁）；S3.1 纯函数 16 项与跨层协议 5 项回归保持通过。
- **NOT RUN**：E-01 的 RUN `Task(mode=SESSION)` 绑定（响应 `taskId=null`，需 RUN 内部命令 + 跨域 TaskOrder）；E-04 heartbeat/续租、E-05 终止、E-06 管理面查询/证据列表；Revocation 事件消费者；真实 DSH 装载与 PEP/runtimeConfig 探针（V-01/V-02）；OQ-42 生产 KMS/轮换/信任分发。
