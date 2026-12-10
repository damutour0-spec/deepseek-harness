# GAP-C：主线 C 差距盘点（实证）

| 项 | 内容 |
|---|---|
| Task | GAP-C |
| 评估日期 | 2026-12-09 |
| 代码版本 | `damutour0-spec/gap-c` @ `120110f0998ff67a1c47363b2a5618e1a07f7558`。该提交是 `feat/eaagp001-ontology-skill` tip `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d` 的祖先，落后 6 个提交 |
| 对照基线 | AC-BASELINE-2026-12-09（FROZEN）。PR #38 已于 2026-12-09T04:38:32Z 合并，merge commit `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d`。本工作区树内还没有 `docs/architecture/00`–`03` 与 ADR-002；盘点读的是已合并的同一份正文（工作区 `ac-baseline-docs`） |
| 范围 | 只读盘点。未改产品代码，未跑迁移，未连生产，未重跑嵌入式 Postgres 套件 |
| 结论 | 八维最高 S3，最低 S0。C 闭环不能宣称通过。最大缺口是 Grant 之后没有按基线接到 Assignment / TaskRun / BusinessOutcome |

等级只根据本分支能打开的代码、迁移、测试文件和已入库的运行记录。设计文档、契约注释和「应当如此」都不算已实现。

## 1. 等级定义

与基线 R3、验收文档 §1 对齐。Mock、静态页面、手工 SQL、临时夹具、单元测试或嵌入式 Postgres 测试 PASS，最高停在 S3。

| 等级 | 含义 |
|---|---|
| S0 | 本分支没有该维度的表、写路径或页面。只有设计文档也是 S0 |
| S1 | 有表、路由或页面骨架。主路径还不能对该维度要求的业务对象完成一次真实写入或真实拒绝 |
| S2 | 主路径能对持久化数据读写，但关键约束靠调用方自报、桩、夹具，或与基线对象不一致（四眼、Digest 对账、Decision、Grant 与 Assignment 的交接） |
| S3 | 领域服务对真实存储跑通主路径，仓内自动化测试覆盖正向或负向。这是「测试 PASS」的上限 |
| S4 | 隔离 LAB 或真实集成环境里，用真实身份和真实策略留下该维度证据，并且负向场景证明没有产生有效业务结果。临时夹具、只测正向、生产未准入，都不能标 S4 |
| S5 | 该维度在基线证据字段下被独立复核并留下验收记录。某一维 S5 也不表示整条 C 闭环通过 |

本盘点没有任何一维达到 S4 或 S5。

## 2. 摘要

| # | 维度 | 等级 | 一句话 |
|---|---|---|---|
| 1 | MKT 消费界面 | **S2** | 申请、订阅、Grant 页面调用真实 API，并有空态和错误态；Listing 页是固定夹具；控制台测试桩掉了 `fetch`；四眼窗口没有走审批 UI |
| 2 | 授权生命周期 | **S3** | Listing / Application / Grant / Subscription 有持久化状态机、四眼 kind 和嵌入式 Postgres 测试；续期未做；2026-12-02 真窗口是临时夹具且负向未跑 |
| 3 | RolePackage | **S2** | 组包拒绝 `@latest`/`@stable` 并写 `content_digest`；上架时的 Release / Digest 来自请求体标志，不回读 A 的 Release 行 |
| 4 | Assignment / Manifest | **S2** | Assignment 比对期望/观测 Digest，TaskRun 冻结 Release；表上没有 Grant、岗位或 Agent 主体 |
| 5 | TaskRun 执行 | **S2** | 默认可强制 Lease；撤权会在同一事务终止会话和租约，从而挡住新的绑定。存量 TaskRun 不改状态，后续受保护 Tool 调用不重新产生 Decision |
| 6 | 业务结果与价值衡量 | **S0** | 没有 BusinessOutcome 表、接口或页面，也没有业务负责人确认 |
| 7 | 运营与优化闭环 | **S2** | `/api/v1/eval/l0|l2|l3` 对事件、审计和任务做全局计数。没有复用率，没有按 Release/Grant 的三层价值，没有把反馈写成下一版资产 |
| 8 | 安全与合规 | **S3** | Grant 与 Listing 的四眼票数是 2，同主体第二票在审批服务里会被拒绝；2026-12-02 正向链是真实账号加临时夹具；负向、跨节点和三种身份同条审计未在该窗口证明 |

领域 Owner 以基线为准：C 持有 Listing、Application、Grant、消费侧 RolePackage 与价值复核；RUN 持有 Assignment、装载与 TaskRun；B 持有 Principal、Decision、Approval、审计契约。仓内没有把这八项再派给具名在职工程师。四眼窗口投票账号见 `docs/ops/four-eye-real-acceptance-evidence.md`。

## 3. 分维评估

### 3.1 MKT 消费界面 — S2

**代码与接口**

| 页面 | 文件 | 调用的接口 |
|---|---|---|
| 能力申请、我的订阅 | `console/src/components/platform/MarketLifecyclePages.tsx` | `GET/POST /api/v1/market/applications`，`POST .../submit`，`POST .../withdraw`，`GET/POST /api/v1/market/subscriptions`，`POST .../cancel`；目录读 `GET /api/v1/market/listings?limit=100` |
| UsageGrant | `console/src/components/platform/UsageGrantPages.tsx` | `GET/POST /api/v1/market/agent-grants`，以及 `submit` / `revoke` / `activate` |
| Listing 固定夹具 | `console/src/components/platform/FixtureListingPage.tsx` | `POST /api/v1/market/listings`，`POST .../revisions/{no}/submit`，`POST .../publish`。载荷来自 `fixture-listing.ts` |
| 导航 | `console/src/App.tsx` 约 28–33 行 | `market-apply`、`fixture-listing`、`my-subscriptions`、`grants`、`sec-approvals` |

空列表走 `EmptyBlock`，列表失败走 `ErrorBlock` 并可重试，创建失败把 `ApiError.details` 显示出来（`MarketLifecyclePages.tsx` 约 154–155、314–316、447–448 行；`UsageGrantPages.tsx` 约 162–164、365–368 行）。页面文案写明申请和订阅本身不授予能力。

**运行证据**

- `console/src/components/platform/__tests__/market-lifecycle.test.tsx` 用 `vi.stubGlobal('fetch', ...)` 返回手工 JSON，包含一条 403 `AUTHZ_DENIED`。这是桩，不是真实后端。
- `fixture-listing-page.test.tsx` 同样桩掉 fetch，断言打到的是上述 Listing URL。
- `docs/ops/four-eye-real-acceptance-evidence.md` §1.1、§10：2026-12-02 的审批 `decision_source=API`；控制台截图里的审批列表是 0 条；审批 UI 交互记为 NOT RUN。

**与基线的差距**

基线要求消费界面上的每一步都能对上真实对象、版本和主体（01 §3.1、§6）。当前页面能发真实路径，但没有一次「浏览器 → 真实 governance → 真实行」的记录。Listing 入口的名字和实现都是固定夹具。

**剩余工作与 S3 条件**

在隔离 LAB 用真实账号打开能力申请、Grant、订阅三页：成功路径留下对象 ID；403/409 显示服务端 `code`，而不是只弹出一段本地文案。夹具页单独保留，不能算消费界面通过。达到 S3 只说明页面与真实 API 的交互被记录过，仍然不是 S4。

### 3.2 授权生命周期 — S3

**代码、接口、表**

装配在 `governance/src/index.ts` 186–194 行：`registerListingApi`、`registerGrantApi`、`registerApplicationApi`、`registerSubscriptionApi`。

| 对象 | 迁移 | 表与关键列 | 写接口 |
|---|---|---|---|
| Listing | `migration-v31-market-listing.sql` | `market_listing.status` ∈ DRAFT/IN_REVIEW/PUBLISHED/REJECTED/UNLISTED；`market_listing_revision` 含 `revision_digest`、`role_package_id`、`package_digest`、`release_id`、`release_content_digest`、`payload_hash` | `POST /api/v1/market/listings`，`PUT .../revisions/:no`，`POST .../submit`，`POST .../publish`，`POST .../unlist` |
| Grant | `migration-v31-market-grant.sql` | `market_grant`：`status` ∈ DRAFT/PENDING_APPROVAL/ACTIVE/REJECTED/REVOKED/EXPIRED/SUPERSEDED；`allowed_capabilities`（第 31 行）、`effective_at`（第 34 行）、`expires_at`、`revocation_epoch`、`approval_id`、`approval_payload_hash`、`subject_json`（仅 `ORG_POSITION`）。`grant.ts` 已使用这些列 | `POST /api/v1/market/agent-grants`，`POST .../submit`，`POST .../activate`，`POST .../revoke`，`POST .../expire` |
| Application | `migration-v61-p1-mkt-application-subscription.sql` | `market_application`：DRAFT/SUBMITTED/APPROVED/CONVERTED/WITHDRAWN/REJECTED/EXPIRED；`grant_id` 在非 DRAFT 时必填 | `POST /api/v1/market/applications`，`POST .../submit`，`POST .../withdraw` |
| Subscription | 同上 v61 | `market_subscription`：PENDING/ACTIVE/SUSPENDED/EXPIRED/CANCELLED/REVOKED；`auto_renew` 约束为 `false` | `POST /api/v1/market/subscriptions`，`POST .../suspend`，`POST .../resume`，`POST .../cancel` |

四眼 kind 在 `governance/src/sec-approval-kinds.ts` 349–372 行：`market-agent-grant` 与 `market-listing-review` 的 `requiredApproverCount` 为 2；`market-automation-subscribe` 仍是 1。Grant 激活不在审批通过时直接写成 ACTIVE，要再走 `activate`，并重算 payload hash（`grant.ts` 文件头与 `activate` 路径）。创建幂等是 `(tenant_id, idempotency_key)` 唯一索引。

Grant 与 Assignment 在写模型上是分开的：`revokeGrant` 只更新 `market_grant`、`market_session`、`market_lease`、`market_subscription` 和 outbox（`grant.ts` 1116–1143 行）。`runtime_assignments` 没有 `grant_id`。`governance/src/fleet-v1.ts` 不查询 `market_grant`。

**运行证据**

- 测试文件声明使用嵌入式 PostgreSQL，而不是内存桩：`governance/test/market-grant.test.mjs`、`market-listing.test.mjs`、`p1-mkt-application.test.mjs`、`p1-mkt-subscription.test.mjs`、`sec-approvals-four-eye.test.mjs`。
- 历史复跑记录（本盘点未在 2026-12-09 重跑）：`docs/ops/sec-g-f1-review.md` 写明当时 `market-grant` 16/16、`market-listing` 11/11、`p1-mkt-subscription` 15/15；`docs/ops/sec-g-f2-review.md` 写明四眼夹具改为双票后 `p1-mkt-application` 12/12。这些数字是当时的记录，不是本提交的新证据。
- 2026-12-02 受控窗口（`docs/ops/four-eye-real-acceptance-evidence.md`）：环境 `10.0.6.185`，governance 镜像 `sha256:1e01f243…`。Listing `lst_ea9146dd4dfa4900` 两名不同主体批准后 `PUBLISHED`；Grant `agr.mx5jmjad76099a2bc060` 两名不同主体批准后 `ACTIVE`。申请人未投票。payloadHash 与 `authz_log` 1500–1518 一致。随后 Listing `UNLISTED`、Grant `REVOKED`，标题为 `TEST_FIXTURE_FOUR_EYE_20261201`。关联 Session 0 行，Subscription 0 行。负向（同主体第二票、申请人自批）在该窗口 NOT RUN。生产准入仍是 NOT ADMITTED。

**与基线的差距**

- 有效期：`effectiveGrantStatus` 在读取时把过期 ACTIVE 显示成 EXPIRED（`grant.ts` 479–480 行）。`grant.ts` 第 26 行写明到期扫描器、SUPERSEDED 自动取代、批量撤权不在本切片。没有周期任务把行改成 EXPIRED。
- 续期：`market_subscription.auto_renew` 被 CHECK 固定为 false。没有 Grant 续期接口。暂停在 Subscription 上，不在 Grant 上。
- 四眼覆盖的是 Listing 发布和 Grant。Subscription 审批仍是一票。基线本阶段强制的是全部 Grant，不是全部订阅；这一点与基线不冲突。
- 2026-12-02 的正向链是临时夹具，负向未跑，且没有 Assignment。按本文件 §1，不能升到 S4。
- 审批通过后要人工再调 `activate`。`grant.ts` 第 25 行写明 `approval.decided.v1` 消费者 NOT RUN。漏调 `activate` 时，APPROVED 的审批不会变成有效 Grant。

**剩余工作与 S4 条件**

在 LAB 用真实身份走完一条非夹具链：Application → 两名不同于申请人的批准人 → Grant ACTIVE，并留下 Decision / 审计。同一环境补 N7（同主体第二票失败且 Grant 不 ACTIVE）和 N2（过期或撤销后不能再开新的有效执行）。到期必须由服务端任务或等价的权威写入把状态落下，不能只靠读时派生。续期若要做，必须是新的四眼 Grant，而不是把 `auto_renew` 改成 true。

### 3.3 RolePackage — S2

**代码、接口、表**

| 对象 | 位置 | 说明 |
|---|---|---|
| `role_package` | `migration-v31.sql` 59–69 行 | `version_label`、`assets`、`content_digest`。没有 A 的 Release ID 列 |
| `role_package_assets` | `migration-v31-detailed2.sql` | 组包时写入 skill/tool/knowledge/context 的 `asset_version_id` |
| `build_artifact` | `migration-v31.sql` 72–83 行 | `dependency_manifest`、`content_digest` |
| `package_release` | 同文件 86–100 行 | `content_digest`、单个 `approved_by` |

接口在 `governance/src/v1.ts`：

- `POST /api/v1/roles/:id/packages`（246 行起）：非本体引用必须是带 `@` 的精确版本，且拒绝 `@latest` / `@stable`（274 行，`EXACT_ASSET_VERSION_REQUIRED`）。已废弃版本 409 `ASSET_VERSION_DEPRECATED`。未评估或未发布 409 `ASSET_VERSION_NOT_PUBLISHED`。Digest 由 `assets + policies + evaluation` 现算后写入。
- 本体引用走另一套 `assetv`/UUID 精确 ID（292–293 行）。文件内注释写明本体不写入 `role_package_assets`，避免和既有闭包计数不一致（331–336 行）。
- `POST /api/v1/package-releases` 把 BuildArtifact 的 digest 抄到 Release。`POST /api/v1/package-releases/:id/approve`（484 行起）只记录一个 `approved_by`，不走 `market-listing-review` 那种两票 kind。

上架不回读这些表。`listing.ts` 的 `assertSourceReady`（322–334 行）只检查请求里的 `frozen === true`、`dependenciesClosed === true`、`evaluationStatus === 'PASSED'`。`releaseId` 与 `releaseContentDigest` 按请求写入 `market_listing_revision`（374、547 行附近）。Grant 再从已发布的 revision 行抄这些字段（`loadPinnedRevision`，`grant.ts` 603–638 行），并拒绝「不是当前已发布 revision」和 digest 不一致。这保证 Grant 钉住 Listing 行，不保证 Listing 行钉住 A 的 Release 行。

**运行证据**

四眼窗口里的 Grant 行带有 `role.qms-e2e@2.0.0` 和 `rel.1796089372559`（证据 §3）。`rel.` 加时间戳与 `v1.ts` 436–443 行 `rel.${Date.now()}` 的 C 侧 PackageRelease 编号方式一致。该窗口没有单独记录「回读 A 的 Release 行并比较 Digest」。组包精确版本的拒绝在源码里；本盘点没有新的测试运行输出。

**与基线的差距**

基线 01 §3.1：C 铸造自己的岗位包版本，并钉住 A 的 Release 与 Digest，不另编一套资产版本。现状是 C 自己的 `content_digest` 和调用方填入的 `release_id`。隐式升级在组包入口被 `@latest`/`@stable` 拒绝挡住；上架入口没有同等的服务端对账，调用方可以提交一份自报的 digest。PackageRelease 批准是单人 `approved_by`。受保护操作全量清单仍是基线 OI-1，因此不能把「岗位包发布必须四眼」写成已冻结的强制项；它也没有被实现成四眼。

**剩余工作与 S3 条件**

`POST /api/v1/roles/:id/packages` 和 Listing 提交必须读取 A 的已发布 Release 行（或已冻结 Asset Version 行），比较 Digest，不一致则 409，且不插入新的有效 Listing revision。自动化测试要覆盖：`@latest` 被拒绝、digest 被篡改被拒绝、废弃版本被拒绝。只测组包函数、不测 Listing 对账，这一维仍停在 S2。

### 3.4 Assignment / Manifest — S2

**代码、接口、表**

| 对象 | 迁移 | 字段 |
|---|---|---|
| `runtime_assignments` | `migration-v31-detailed.sql` 35–49 行；`migration-v31-assignment-authority.sql` | `runtime_instance_id`、`role_id`、`desired_release_id`、`observed_artifact_id`、`observed_digest`、`accept_new_tasks`、`observed_accept_new_tasks`。无 `grant_id`、无岗位 ID、无租户列 |
| `task_run` 冻结列 | `migration-v31-node.sql` 30–39 行；`migration-v31-assignment-authority.sql` 8–12 行 | `assignment_id`、`package_release_id`、`role_package_id`、`artifact_id` |

`fleet-v1.ts`：

- `loadAssignment`（767–784 行）把 Assignment 连到 `package_release`、`build_artifact`、`role_package`，租户取自 `node.tenant_id`。
- `assertAssignmentReady`（787–801 行）：Release 必须可部署；观测 artifact 与 digest 必须等于 Release 的值；否则 409 `ASSIGNMENT_NOT_READY`。
- 创建 TaskRun 时，请求里的 `packageReleaseId` / `rolePackageId` 若与 Assignment 推导值不同，返回 409 `TASK_RELEASE_MISMATCH` / `TASK_ROLE_PACKAGE_MISMATCH`（841–846 行）。
- 写入 Assignment 的 INSERT（1295 行附近）只写实例、岗位定义、期望 Release 和接单开关。

**运行证据**

没有一条 2026-12-02 四眼记录把 Grant `agr.mx5jmjad76099a2bc060` 连到 `runtime_assignments`。该窗口 Session 为 0。Assignment 的 digest 比对逻辑在源码中；本盘点未重跑 fleet 测试。

**与基线的差距**

基线 02 §4.3：Assignment 引用 C 的 RolePackage Release、C 的 Grant 和 A 的 Digest。现状只引用 C 的 PackageRelease 与 Role 定义。版本一致性是「Assignment 观测值对 PackageRelease.content_digest」，不是「对 Grant 所钉的 release_content_digest」，也不是对 A 的 Release。租户来自节点，不来自 Grant 的 `tenant_id`。岗位主体 `ORG_POSITION` 没有进入 Assignment。

**剩余工作与 S3 条件**

Assignment 创建必须读取一个仍为 ACTIVE 的 Grant，并核对 `release_id`、`release_content_digest`、`tenant_id` 与岗位主体。不匹配则 409，且不插入 Assignment。测试要断言 `runtime_assignments` 行上留有 `grant_id`（或等价的不可空引用）以及与 Grant 相同的 digest。只证明观测 digest 等于 PackageRelease，不能把这一维升到 S3。

### 3.5 TaskRun 执行 — S2

**代码、接口、表**

| 能力 | 位置 |
|---|---|
| 创建与状态机 | `POST /api/v1/task-runs` 及 `dispatch` / `start` / `complete` / `fail` / `cancel`（`fleet-v1.ts` 805 行起、1170 行起）。`pause` 固定 409 `PAUSE_NOT_SUPPORTED` |
| Lease 绑定 | 默认 `LEASE_ENFORCEMENT` 不是 `shadow` 时强制 `leaseId` + `marketSessionId`（`leaseEnforcementMode`，48–53 行）。`resolveLeaseBindingTarget`（69–91 行）核对租户、会话归属、会话未终止。不读 `market_grant` |
| 进入 RUNNING | `assertRunningLeaseGate`（112 行起）核对 binding 与 lease generation。失败不把任务改成 FAILED |
| 身份快照 | 创建时从 `role_assignment` 读 `user_id → role`，写入 `context_snapshots.principal`（857–862、918–926 行）。没有 Human Actor、Runtime Principal、Enterprise Service Identity 三个并列字段 |
| 来源撤权 | `migration-v65-task-run-artifact.sql`：`task_run_source_grant` 只在撤权时插入，且注释写明不修改 `task_run` 状态或结果。`POST /api/v1/task-runs/:id/source-revocation`（`task-run-artifact.ts` 291 行起）把相关 Candidate 标为阻断，返回 `taskRunStatusUnchanged` |
| 撤权级联 | `revokeGrant` 同一事务把该 Grant 的 `market_session` 置 `TERMINATED`，把这些会话的 `market_lease` 置 `REVOKED`，把 Subscription 置 `REVOKED`（1116–1143 行） |

`task-run-state.ts` 61 行把 `GRANT_REVOKED` 列在系统终止原因枚举里。`revokeGrant` 的实现没有把已存在的 `task_run.status` 改成终止，也没有为下一次 Tool 调用写一条新的 Decision。

**运行证据**

- Lease 跨租户拒绝在测试文件中有断言：`governance/test/task-run-lease-binding.test.mjs`（AC-2，403 `LEASE_TENANT_MISMATCH`）、`task-run-lease-gate.test.mjs`。本盘点未重跑。
- U-11 来源撤权测试文件是 `governance/test/task-run-artifact-u11.test.mjs`。迁移 v65 在本分支存在。没有生产环境已应用 v65 的本次核对（本任务不连生产）。
- 四眼窗口没有 TaskRun。`runtime_audit_event` 按该窗口的 Listing/Grant/审批 ID 检索为 0 行（证据 §5）。

**与基线的差距**

基线 02 §4.4 和 03 Runtime / Authorization：撤权后，运行中 TaskRun 的每一次受保护 Tool 调用都要重新得到一条 Decision；收尾策略 ID 出现在该 Decision 上；Runtime 不自行选择「停会话」还是「跑完」。现状是 Grant 服务在撤权事务里直接终止会话和租约。新的 TaskRun 在默认 enforce 下会因会话已终止而 409 `SESSION_TERMINATED`，这是闸门，不是 PDP Decision。已经处于 RUNNING 的任务不会被这条 UPDATE 改写。`POST .../source-revocation` 阻断的是产物读取和 Candidate，不是 Tool 调用。

创建 TaskRun 时的主体来自 `role_assignment` 的角色列表。`governance-schema` 记录里，`role_assignment` 的主键仍是 `(user_id, role)`，`tenant_id` 自 v35 起可空。这不是基线要求的三种身份加委托。

**剩余工作与 S3 条件**

同一条自动化场景必须同时证明三件事：Grant REVOKED 之后，新建 TaskRun 没有插入有效行；一条已经 RUNNING 的 TaskRun，其下一次受保护 Tool 调用产生新的拒绝 Decision，并带有策略 ID；`task_run` 上仍能看到 Human Actor 与 Runtime Principal（有服务账号时还要有 Enterprise Service Identity 和实际发起人）。只证明会话被标成 TERMINATED，这一维保持 S2。

### 3.6 业务结果与价值衡量 — S0

全库检索 `BusinessOutcome` / `business_outcome` 没有业务表、路由或页面。

相近但不算的对象：

- `tool_invocations.business_receipt`（`migration-v31-detailed.sql` 76 行）是一条文本列，没有业务负责人、没有确认状态、没有指向 Grant 的复核记录。
- `GET /api/v1/eval/l3`（`eval-levels.ts` 44–64 行）把 `task_run.status='completed'` 的个数和 `usage_log.cost` 相加。`usage_log`（`schema.sql` 200–208 行）是模型 token 费用，字段为 `who` / `model` / `cost`。

基线 01 §3.3：业务价值必须是对固定 Release、Grant、身份和 TaskRun 的业务复核。任务成功只够岗位层。没有业务复核记录，这一维是 S0。

**S1 条件**

有一张 C 拥有的表，至少包含 outcome ID、tenant、release ID、grant ID、task run ID、业务口径、确认人、确认时间。确认前不得标成有效。只加一个 `completed` 计数器不算 S1。

### 3.7 运营与优化闭环 — S2

**代码**

`governance/src/eval-levels.ts`，由 `index.ts` 181 行 `registerEvalLevels` 挂载：

| 接口 | 实际计算 |
|---|---|
| `GET /api/v1/eval/l0` | `normalized_run_event` 上 `event_type LIKE '%completed%'` / `'%failed%'` 的全局比例 |
| `GET /api/v1/eval/l2` | `authz_log.allowed = false` 的全局比例 |
| `GET /api/v1/eval/l3` | `task_run` 完成/失败个数，加上 `usage_log.cost` |

三处查询都没有 `tenant_id`、Release、Grant 或时间窗参数。没有复用率（同一 RolePackage Release 被多少主体装载）。控制台申请页上的 `Metrics` 只数当前列表长度（`MarketLifecyclePages.tsx` 137 行附近）。

没有代码把一次 TaskRun 的结果写成「下一版 Asset Version 的输入」并拒绝改写旧 Digest。A 侧冻结保护不在本维重复评分；本维缺少的是回流这一步。

**运行证据**

四眼证据包没有调用这三个 eval 接口。本盘点未对空库或生产库执行它们。

**与基线的差距**

01 §3.2 的价值三层必须分开，且反馈进入新版本而不改旧版本。L3 的完成率不能代替使用层（是否在该 Grant 与 Digest 上执行）、岗位层（是否达到 RolePackage 事先声明的标准）或业务层（是否被业务负责人确认）。`LIKE '%failed%'` 会把无关事件算进失败率。

**剩余工作与 S3 条件**

指标查询至少按 tenant、Release、Grant 过滤，并分别返回使用、岗位、业务三层的分子和分母。自动化测试用两行已知 TaskRun 断言计数，而不是只断言 SQL 能执行。复用率的分母定义要先写进口径（基线 OI-3 尚未冻结数值阈值，但口径必须能区分三层）。反馈用例要看到新的 Asset Version ID，且旧版本 Digest 不变。

### 3.8 安全与合规 — S3

**四眼独立性**

- `SEC_APPROVAL_FOUR_EYES_COUNT = 2`（`sec-approval-kinds.ts` 317 行）。Grant 与 Listing 使用该值。
- `sec-approvals.ts` 在已有一票后再由同一主体批准时走第二票拒绝路径（约 687、767 行；待决码 `APPROVAL_SECOND_APPROVER_REQUIRED`）。
- 2026-12-02 窗口：Listing 申请人 `00002018`，投票人 `00001509` 与 `10043051`；Grant 申请人 `00001509`，投票人 `00002018` 与 `10043051`。`distinct=2`，申请人未投票。审计 1500–1518 全部 `allowed=t`。同主体第二票和申请人自批在该窗口 NOT RUN（证据 §10）。
- 关窗后 Listing 写口探针 403 `FEATURE_DISABLED`。Grant 写口在当时镜像上是 fail-open（G-F1）。`docs/ops/four-eye-real-acceptance-evidence.md` §9 记录该发现已于 2026-12-03 由 AP-1 部署加真人 SSO 五写 403 关闭。那次关闭证明的是写开关，不是消费闭环。

**跨租户**

- Grant / Application 的查询带 `tenant_id`。岗位投影跨租户按 fail-closed（`grant.ts` 文件头 GR-INV-01）。
- Application 测试文件声明覆盖 MK-08 跨租户申请不泄露存在性（`p1-mkt-application.test.mjs` 文件头）。本盘点未重跑。
- TaskRun 绑定跨租户 Lease 返回 403 `LEASE_TENANT_MISMATCH`（见 §3.5 的测试文件）。这是 Lease 租户，不是「Grant 租户 ≠ Assignment 租户」的 N4 全链。

**跨节点**

- `governance/test/fleet-auth.test.mjs` 断言跨节点心跳和任务完成在写入前被拒绝；事件伪造租户为 `EVENT_TENANT_MISMATCH`。
- `governance/test/flt-dsh-resource.test.mjs` 有跨节点 attestation 403 `SHR_ATTESTATION_INVALID`。
- 这些是 fleet / 资源注册测试，不是「节点 B 使用节点 A 的 Grant 去创建 TaskRun」的 C 链场景。四眼窗口没有跨节点步骤。

**审计完整性**

- 四眼链的审计在 `authz_log`。`runtime_audit_event` 对该链为 0 行。
- 基线 Audit 契约要求每条审计同时能还原 Human Actor、Agent/Runtime Principal、Enterprise Service Identity 和委托。该窗口的审计主体是投票账号和动作名，没有这三字段的同条记录。
- 撤权追加了审计 1518，原审批行仍保留。这符合「撤权追加、不改旧审计」的方向，但是夹具清理，不是运行中 TaskRun 的拒绝审计。

**剩余工作与 S4 条件**

在 LAB 对同一租户的一笔 Grant 留下：两名批准人不同于申请人；同主体第二票失败且无有效 Grant；另一租户的主体被拒绝且无新行；另一节点的执行被拒绝且无新 TaskRun；每条允许和拒绝的审计都带三种身份字段（无人类发起人时实际发起人显式为空）。临时夹具跑完再 UNLISTED/REVOKED，不能当作 S4。

## 4. 与基线的差距清单

按基线 C 路径（01 §3.1）排列。状态只描述本分支代码和已入库证据。

| 基线步骤 | 现状 | 差距 |
|---|---|---|
| C 读取 A 的 Release，不改 A 的版本 ID | 组包读取 `asset_version` 行 | Listing 的 `release_id` / digest 来自请求体标志，不回读 A 的 Release |
| C 铸造 RolePackage 版本并钉住 A 的 Digest | `role_package.content_digest` 由组包内容自算；拒绝 `@latest` | 没有 A Release ID 列；本体不进 `role_package_assets` |
| Listing 只上架已发布能力 | 状态机和四眼 kind 存在；2026-12-02 有一条夹具发布 | 源就绪靠 `frozen` / `dependenciesClosed` 布尔标志 |
| Application 是已发布能力的子集 | 能力子集校验在 `grant.ts` / application 测试声明中 | 控制台没有对真实后端的记录 |
| Grant 全部四眼，两名不同主体，申请人不批 | 代码与 2026-12-02 正向窗口成立 | 窗口负向 NOT RUN；激活依赖另一次 `activate` 调用 |
| Grant 有范围、期限、主体、Release；失效后不能再授权执行 | 列和撤销级联会话/租约存在 | 无续期；无到期扫描器；失效阻断的是会话闸门，不是新的 Decision |
| RUN 的 Assignment 绑定 Grant 与 Digest | Assignment 绑定 PackageRelease 与观测 Digest | 无 `grant_id`、无岗位主体；fleet 不读 `market_grant` |
| TaskRun 带真实身份与委托，装载 Digest 一致 | TaskRun 冻结 Release；principal 来自 `role_assignment` | 缺三种身份；撤权不改存量 TaskRun；Tool 调用不重新 PDP |
| BusinessOutcome 追溯到 Release、Grant、身份、TaskRun | 无此对象 | S0 |
| 价值三层分开，反馈进入新版本 | L0/L2/L3 全局计数 | 完成率和 token 费用不能代替三层；无回流 |
| N1–N7 在真实调用链上证明「没有有效业务结果」 | 部分负向在嵌入式 Postgres 测试文件中声明 | 2026-12-02 真实窗口的 N7 负向 NOT RUN；N2/N3/N4 没有连到 TaskRun 的同链证据 |
| 局部通过 ≠ 闭环通过 | 授权段最高 S3 | 整条 C 闭环未通过，也没有任何一维 S4/S5 |

明确不能写下的结论：

- 不能宣称 C 闭环通过。缺 Assignment 交接、缺 TaskRun 上的 Decision 复检、缺 BusinessOutcome。
- 不能把 2026-12-02 四眼窗口写成生产准入或 S4。对象是临时夹具，随后被下架和撤销，负向未跑，Session 为 0。
- 不能把 `GET /api/v1/eval/l3` 写成业务价值。
- 不能把控制台组件测试写成消费界面已对真实数据验收。

## 5. 优先补齐

顺序按「不补就无法把 C 闭环从断开变成可测」排列。每一项的验收都要能在 LAB 留下对象 ID，而不是再增加一个只在设计文档里的状态。

1. **Grant 到 Assignment 的引用（把第 4 维从 S2 推向可测的 S3）。** Assignment 写入时读取 ACTIVE Grant，核对租户、岗位主体、`release_id` 与 digest。这是基线 02 §4.3 的交接，今天 `fleet-v1.ts` 完全不读 Grant。
2. **撤权后的 Decision，而不是只停会话（第 5 维）。** 新 TaskRun 在 Grant 失效时不得插入有效行；已在运行的 TaskRun，下一次受保护 Tool 调用要有一条新的拒绝 Decision 和策略 ID。会话终止可以保留为该策略的执行结果，但不能代替 Decision。
3. **Listing / RolePackage 回读 A 的 Release（第 3 维）。** 去掉「调用方把 `frozen=true` 和 digest 一起提交即可」的路径。Digest 不一致不得产生新的有效 revision。
4. **BusinessOutcome（第 6 维，当前 S0）。** 在 C 侧增加可复核记录之前，任何任务成功都不能写成业务价值。L3 计数器保持为运行统计，不改名为业务结果。
5. **三层指标与回流（第 7 维）。** 使用层只数该 Grant 与 Digest 上的装载和 TaskRun；岗位层对照 RolePackage 已声明的标准；业务层只数第 4 项里被确认的 Outcome。反馈打开新 Asset Version，并断言旧 Digest 不变。
6. **消费界面的真实会话（第 1 维）。** 在上述写路径稳定后，用真实账号把申请、审批、Grant、错误码走一遍控制台。在此之前补页面，不会改变闭环等级。
7. **安全负向同链（第 8 维推向 S4 的条件，不是当前最高优先级的功能空洞）。** N4、N5、N7 要和上面的 Assignment / TaskRun 出现在同一次 LAB 记录里。四眼正向路径已经有 2026-12-02 的夹具证据，缺的是负向和非夹具。

不建议先做的事：把 `auto_renew` 改成 true、给 L3 加一个总分、或用手工 SQL 补一条 BusinessOutcome。这三件事都不能把对应维度升到下一等级。
