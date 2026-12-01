# B-full：Console SEC 双票审批页 + 固定夹具 Listing 页（实现 / 测试 / 部署 / 回滚）

- 日期：2026-12-01（CST）
- 执行：EAAGP 执行 Agent；Human 批准 **B-full**（`docs/ops/four-eye-real-acceptance-card.md` §3 模式 B）
- 仓库基线：会话开始 HEAD `2b5f190`（分支 `feat/eaagp001-ontology-skill`）
- 本卡提交：提交信息 `feat(console): SEC 双票审批页 + 固定夹具 Listing 页（B-full）`（父提交 `b9eb468`）
  - 会话期间有并行任务在**同一分支**落地 `b9eb468`（仅 `docs/adr`、`docs/ops`、`governance/test/g1b-hasroute-failclosed.test.mjs`，未触及 `console/`）。本卡提交只包含 §10 的 16 个路径，未夹带该提交的文件；Console 构建产物与 `2b5f190` 构建等价（并行提交不改 `console/src`）。
- 环境：治理面 `10.0.6.185`（`deploy-governance-1` / `deploy-caddy-1`）；Console 静态产物 `/opt/eaagp/console/dist`
- 结论：**两页已接入真实治理 API 并部署到静态站点（HTTP 200，bundle sha 与构建一致）；未重启 governance、未改 `.env.prod`、未开 `MARKET_*`、未执行任何真实 Listing/Grant 写、未改审批数据。**
- **增量 B-full-P2（2026-12-01，仅本地）**：审批列表 >100 条 cursor 分页（加载更多）、withdraw 入口（仅后端 `capabilities.canWithdraw` 放行时可用；默认关禁用并提示）、REJECT 真实后端口径请求体/错误处理单测。`tsc -b` 0、`vitest` 238/238、`vite build` 成功、`eslint` 0 error、浏览器 e2e（stub）40/40。**未部署 dist、未改后端/governance`.env.prod`。** 详见 §11。

## 1. 结论摘要

| 项 | 结果 | 证据 |
|---|---|---|
| SEC 双票审批页 | 已实现：PENDING 列表、类型/状态/租户/subjectRef 过滤、列表 cursor 分页（>100 条加载更多）、详情（`approvalsReceived` / `requiredApproverCount` / `distinctApproverCount` / `pendingCode` / 决策记录）、审批资格、APPROVE/REJECT 二次确认、撤回入口（后端能力门禁）、错误码指引、手动+决策后刷新 | §3、§5、§11 |
| 列表 >100 分页（P2） | 已实现：`limit=100` + 后端 `nextCursor`「加载更多」；过滤条件与 `created_at DESC, id DESC` 服务端排序保持不变；前端按 approvalId 去重、不重排；切换筛选重置分页 | §3.5、§11 |
| withdraw 撤回（P2） | 已实现：入口只在 `detail.capabilities.canWithdraw === true` 时可用；默认关（`SEC_APPROVAL_WITHDRAW_ENABLED` 未开）时**禁用并提示**；请求构造层再次拒绝 `canWithdraw=false`，不存在绕过开关的路径 | §3.6、§11 |
| decision-nonce → decide 顺序 | 已实现且**只在二次确认之后**执行；`expectedPayloadHash` 只取后端 `payloadHashExpected`，不接受手填；nonce 不落盘（无 localStorage/sessionStorage/URL） | §3.3、§5 |
| 固定夹具 Listing 页 | 已实现：夹具常量创建 → 提交（`expectedRevisionDigest`）→ 审批状态（只读）→ 发布；不提供通用作者编辑、不提供投票 | §4 |
| 复用既有 Grant 页 | 未修改 `MarketLifecyclePages.tsx` / `UsageGrantPages.tsx`；Grant 审批（`market-agent-grant`）可直接在本页双票处理，激活仍在 UsageGrant 页 | §2 |
| 前端是否替代后端 SoD/权限 | **否**。投票入口 = 后端 `capabilities.canDecide===true` **且** 前端未发现阻塞（只收窄）；撤回入口 = 后端 `capabilities.canWithdraw===true`；403/409 原样展示 | §5 |
| 单测 | `vitest run`：**21 文件 / 238 测试全通过**（B-full 新增 3 文件 / 53 测试；B-full-P2 在同一 3 文件内 +30 测试；基线 18/155） | §6.1 |
| 类型检查 | `tsc -b` 退出码 0 | §6.2 |
| 构建 | `vite build` 成功（P2 最终构建）：`index-D5SYGi2o.js`（1,255,935 B，sha256 `88199986…`）、`index-Y25n8oip.css`（245,747 B，sha256 `47c83a4b…`）、`index.html`（sha256 `58a583f0…`） | §6.2、§11 |
| 浏览器 e2e | **已跑**：真实 Chrome + 真实 `dist/` + 进程内 stub 后端，**40/40 通过**，14 张截图，0 个 JS 异常（含分页 122 条、withdraw 默认关/开闸/撤回、REJECT 错误码）；**不是**真实治理面验收 | §6.3、§11 |
| 部署 | 已部署静态资源；`https://eaagp.lcetron.com:4433/` 200，served bundle sha256 = `69553c19…`（与本地构建逐字节一致） | §7 |
| 未改动项 | `.env.prod` sha256 `044eb636…`（46 行，`MARKET_*`=0）、容器 gate `UNSET`、governance `restart=0` / `started=2026-12-01T01:45:32Z` 未变、healthz 200 | §7.3 |
| 回滚包 | `/opt/eaagp/evidence/b-full-console-20261201T033007Z/console-dist-before.tar.gz`（sha256 `978c80dd…`） | §8 |
| 真实双人投票 / 真实业务写 | **NOT RUN**（任务禁止；需 Human 受控窗口 + 两名真人 SSO） | §9 |

## 2. 范围与边界

做：

1. `console/src` 新增两个页面（SEC 双票审批、固定夹具 Listing）与两页复用的纯逻辑/请求层；
2. 导航与视图注册（`PlatformView`、`App.tsx`、`PlatformPage.tsx`）、少量样式（`merge.css`）；
3. 组件/逻辑单测 + 负向用例；浏览器 e2e（stub 后端）；
4. 构建、备份并部署静态产物；写本文件。

不做（明确保留）：

- 不改后端：`governance/**` 一行未改；不新增权限点、不改审批人数、不改 SoD/nonce 判定；
- 不改 `UsageGrant` / 能力申请 / 我的订阅 页面与其授权机制（只在本页读 `market-agent-grant` 审批）；
- 不写 token、不代替任何人投票、不自动投票、不批量投票、不在真实治理面执行 `withdraw`（P2 提供入口，但只认后端 `capabilities.canWithdraw`；默认关时禁用并提示，未开启真实开关、未真实撤回）；
- 不执行真实 Listing/Grant 写（部署后未用任何会话调用写接口）；不改审批状态、不写 SQL、不开 `MARKET_*`、不改 `.env.prod`、不重启 governance。

## 3. SEC 双票审批页

### 3.1 路由 / 入口

- 前端没有 URL 路由（App 用状态切换视图，`vite base:'./'`），所以“路由”= 视图 id：`sec-approvals`。
- 导航：`任务、岗位与发布` → **SEC 双票审批**（紧跟既有「发布审批」，那个页只处理 PackageRelease，本页处理 SEC `approvals`）。
- 不支持深链（形如 `/approvals/apr.x`）；approvalId 用页面内列表选择，刷新会回到列表首行。

### 3.2 页面能力

| 区块 | 内容 |
|---|---|
| 指标 | 本页审批数、PENDING、APPROVED、已终止（EXPIRED/STALE/REJECTED/REVOKED） |
| 过滤 | 状态（PENDING/APPROVED/REJECTED/EXPIRED/STALE/REVOKED/全部）、类型（`market-listing-review` / `market-agent-grant` / 全部）、租户、subjectRef；改动即重新请求 |
| 当前身份 | `GET /auth/me` 只读展示 `userId` / `roles` / `tenantIds`，并注明“授权与 SoD 由治理面裁决” |
| 列表 | 每行：approvalId、状态、kind、subjectRef、`已收/需要`、`不同主体/需要`、申请人、截止时间 |
| 详情 | kind/status/activationState、四眼进度卡（received/required、distinct/required、remaining、secondApproverRequired）、等待原因 `pendingCode`、payload 与 hash（expected/current/result/invalidReason）、policyVersion、created/expires/decided、决策表（approverId/decision/reason/decidedAt）、`capabilities` |
| 审批资格 | `actorId`、后端 `capabilities.canDecide`、`requiresNonce`、前端阻塞项清单（SOD / 已投票 / 非 PENDING / payloadHash 非 MATCH / 无资格） |
| 命令 | 「投 APPROVE」「投 REJECT」→ **二次确认面板**（展示 approvalId、类型/状态、审批对象、申请人、进度、payloadHashExpected、截止时间）→「确认投出 APPROVE / 确认驳回」；「取消」不发任何请求 |
| REJECT | 理由必填 ≥4 字符（与后端 `SEC_APPROVAL_REJECT_REASON_MIN` 同值），不足时**不申请 nonce** |
| 分页（P2） | 列表底部「加载更多（下 100 条）」：首屏 `limit=100`，用后端 `nextCursor` 取下一页；已加载行按 approvalId 去重并保持服务端 `created_at DESC, id DESC` 顺序；切换任一筛选都会重置分页 |
| 撤回（P2） | `WITHDRAW` 面板（仅 PENDING 显示）：只读展示后端 `capabilities.canWithdraw`；为 true 时「撤回审批」→ 二次确认（可选理由）→ `POST …/withdraw`；为 false 时按钮禁用并提示「后端开关默认关 / 身份不符」；非 PENDING 不显示撤回面板 |
| 刷新 | 顶部/详情「刷新进度」（列表+详情）以及每次决策后自动刷新权威状态 |
| 错误 | `403 APPROVAL_SOD_VIOLATION`、`409 APPROVAL_SECOND_APPROVER_REQUIRED`、`409 APPROVAL_NONCE_EXPIRED`、`409 APPROVAL_NONCE_CONSUMED`、`409 APPROVAL_NONCE_INVALID`、`409 APPROVAL_PAYLOAD_MISMATCH` / `GRANT_APPROVAL_PAYLOAD_MISMATCH`、`409 APPROVAL_NOT_PENDING` / `APPROVAL_EXPIRED`、`403 AUTHZ_DENIED` / `ACTION_NOT_REGISTERED` / `APPROVAL_DECIDE_HUMAN_ONLY`、`401 HUMAN_IDENTITY_REQUIRED`、`404 APPROVAL_NOT_FOUND`、`403 FEATURE_DISABLED` 均有 code+标题+处置指引（是否需换人 / 重新取 nonce / 先刷新 / 终态） |

### 3.3 请求顺序（严格）

```text
用户点「投 APPROVE」
  → 二次确认面板（只读事实，无任何网络写）
用户点「确认投出 APPROVE」
  → 本地校验（payloadHashExpected 存在；REJECT 理由长度）
  → POST /api/v1/approvals/{id}/decision-nonce      { }                        → { nonce, expiresAt }
  → POST /api/v1/approvals/{id}/decide
       { decision, expectedPayloadHash, nonce, reason? }
  → 200 结果（status / approvalsReceived / requiredApproverCount / distinctApprovers / pendingCode）
  → 刷新列表 + 详情
```

- 单飞：确认按钮连点/双击只产生 1 次 nonce + 1 次 decide（`useRef` 同步门槛 + busy 禁用）。
- nonce 只作为该次请求的局部变量存在；不进 state、不进日志、不进 localStorage/sessionStorage/URL。
- 失败时不重放旧 nonce：`APPROVAL_NONCE_EXPIRED` / `APPROVAL_NONCE_CONSUMED` / `APPROVAL_PAYLOAD_MISMATCH` 会收起确认面板，下一次确认重新取 nonce。
- 申请人自批 / 同人第二票在前端即被拦下（按钮禁用 + 阻塞项），后端仍会独立拒绝并留 DENY 审计。

### 3.4 数据来源（真实 API，未改后端）

| 用途 | API | 依据 |
|---|---|---|
| 列表 | `GET /api/v1/approvals?status=&kind=&tenantId=&subjectRef=&limit=&cursor=` | `governance/src/sec-approvals.ts` `listApprovals`（limit 1..200 默认 50；cursor 为 `(created_at,id)` base64url；无 offset） |
| 详情 | `GET /api/v1/approvals/{approvalId}` | 同上 `getApprovalDetail`（`capabilities.canDecide` / `capabilities.canWithdraw`、`distinctApproverCount`、`pendingCode`） |
| nonce | `POST /api/v1/approvals/{approvalId}/decision-nonce` | 同上 `issueDecisionNonce`（≤5 min，最多 3 个未消费） |
| 决策 | `POST /api/v1/approvals/{approvalId}/decide` | 同上 `decideApproval`（SOD / nonce / payloadHash / 四眼 distinct 判定） |
| 撤回 | `POST /api/v1/approvals/{approvalId}/withdraw` | 同上 `withdrawApproval`（`SEC_APPROVAL_WITHDRAW_ENABLED` + 申请人本人 / 同租户 `mkt.*.manage` 代撤；body `{reason?}`） |
| 身份 | `GET /auth/me` | `governance/src/auth.ts`（只读展示） |

契约出处：`.tasks/review/EAAGP-004-v2/architect/contract-rework/sec-approval-api-contract.md`。

### 3.5 列表 >100 条分页（P2；后端只有 limit + cursor，没有 offset）

- 数据来源：`GET /api/v1/approvals?status=&kind=&tenantId=&subjectRef=&limit=100&cursor=…`。
  - `SEC_APPROVAL_LIST_MAX_LIMIT = 200`、默认 50（`governance/src/sec-approvals.ts`）；本页固定 `limit=100`。
  - **任务卡写的 "limit+offset" 在真实后端不存在**：`listApprovals` 只接受 `limit`（1..200）与不透明 `cursor`（`(created_at, id)` 的 base64url），排序固定 `ORDER BY created_at DESC, id DESC`。因此按真实能力实现为 `limit` + `nextCursor` 的「加载更多」，而不是伪造 offset。
- 交互：
  - 首屏 100 条；`nextCursor != null` 时显示「加载更多（下 100 条）」，点击只追加下一页，按钮在途禁用（单飞）。
  - 追加时按 `approvalId` 去重；**不在前端重排**，避免翻页与排序错位。已加载条数与页数在列表底部标注。
  - 任一筛选（状态/类型/租户/subjectRef）变化 → 清空已加载页、丢弃旧 cursor、从第 1 页重新请求。
  - 「刷新列表 / 刷新进度」同样从第 1 页重新开始（避免用旧 cursor 追加重叠页）。
- 失败：首屏失败走 `ErrorBlock`；「加载更多」失败保留已加载行，原样展示 `APPROVAL_QUERY_INVALID` 等错误码与指引。
- 单测：`buildApprovalListPath` 的 limit 收敛 / cursor 原样回传、`mergeApprovalPages` 去重与顺序、组件层两页加载（100 + 2）、筛选重置、加载更多失败保留列表。e2e：stub 122 条（首屏 100 + cursor 22）验证 `已加载 122 条`、无重复、`nextCursor=null` 后按钮消失。

### 3.6 withdraw 撤回（P2；后端开关默认关）

- 能力来源：`GET /api/v1/approvals/{id}` 的 `capabilities.canWithdraw`。后端计算为
  `withdrawEnabled() && status === 'PENDING' && authorizeWithdraw(auth, row) !== null`，
  其中 `withdrawEnabled()` 读 `SEC_APPROVAL_WITHDRAW_ENABLED === 'true'`（**默认关**），
  `authorizeWithdraw` 允许申请人本人或同租户 `mkt.*.manage` 代撤。
- 前端规则（只收窄，不造开关）：
  - 面板只在 `status === 'PENDING'` 时渲染；
  - 按钮可用 = `capabilities.canWithdraw === true`（另加本地 `status === PENDING` 兜底）；
  - 为 false 时按钮**禁用**并显示 `APPROVAL_WITHDRAWAL_DISABLED` 提示：开关默认关，或当前身份不是申请人 / 同租户代撤人；**页面不发送撤回请求**；
  - `withdrawRequestBody()` 在 `canWithdraw=false` 时直接抛错（即使 UI 状态被误改，也不会发出绕过开关的请求）。
- 请求顺序（严格）：

```text
点「撤回审批」→ 二次确认面板（只读事实：approvalId/kind/status/申请人/进度/撤回后状态 REVOKED/截止）
→「确认撤回」→ 本地再次判定 canWithdraw（false 则不发请求）
→ POST /api/v1/approvals/{id}/withdraw   { reason? }     // reason 可选，trim 后为空则省略
→ 200 { approvalId, status: 'REVOKED', idempotentReplay, withdrawnBy, onBehalfOf, withdrawMode }
→ 刷新列表 + 详情
```

- 错误码：`409 APPROVAL_WITHDRAWAL_DISABLED`（开关未开，终态指引）、`403 AUTHZ_DENIED`（非申请人 / 无 `mkt.*.manage`）、`409 APPROVAL_NOT_PENDING`、`404 APPROVAL_NOT_FOUND`、`401 HUMAN_IDENTITY_REQUIRED`。撤回结果/错误块放在 PENDING 面板之外：撤回成功后 detail 变 REVOKED、面板隐藏，结果仍可见。
- 诚实边界：e2e 里「开闸」是 stub 专用端点 `/__stub/withdraw-enable` 模拟后端 `SEC_APPROVAL_WITHDRAW_ENABLED`，**没有**改真实 `.env.prod`、没有在真实治理面撤回任何审批。

## 4. 固定夹具 Listing 页

- 视图 id：`fixture-listing`；导航 `任务、岗位与发布` → **Listing 固定夹具**。
- 夹具常量 `console/src/components/platform/fixture-listing.ts` 与 `docs/ops/four-eye-real-acceptance-card.md` **§A1 的 payload 逐字段一致**（`TEST_FIXTURE_FOUR_EYE_20261201`、`role.qms-e2e@2.0.0`、`tool.qms.search_quality_records@1.0.1`、`knowledge.mfg-quality@1.0.0`、`qms.quality.read`、`frozen=true`、`dependenciesClosed=true`、`evaluationStatus=PASSED`）。
- 页面只有四个按钮 + 刷新/重置；**没有可编辑输入框**（单测断言 `input[type=text]/textarea` 数量为 0），不能换成其它 payload，也就不是通用作者页。
- 四步与入口收窄（`fixtureSteps()` 纯函数）：

| 步骤 | 后端调用 | 何时可用 |
|---|---|---|
| 创建 | `POST /api/v1/market/listings`（夹具常量） | 尚无 listingId |
| 提交 | `POST /api/v1/market/listings/{id}/revisions/{no}/submit`，body `{ expectedRevisionDigest }` | 有 `listingId/revisionNo/revisionDigest` 且 Listing=`DRAFT` |
| 审批状态 | `GET /api/v1/approvals/{approvalId}`（只读） | 提交返回了 approvalId |
| 发布 | `POST /api/v1/market/listings/{id}/publish` | 审批=`APPROVED` 且 Listing=`IN_REVIEW` |

- 提交必须带 `expectedRevisionDigest`（禁止 latest / 猜测）：缺少任一 anchor 直接拒绝。
- 页面**不投票**：明确提示“投票在 SEC 双票审批页由两位不同审批人完成”，并提供跳转按钮。
- 窗口关闭（`MARKET_LISTING_ENABLED` 未开）时后端 403 `FEATURE_DISABLED`，页面原样展示“开窗需窗口负责人”的指引，不假装成功、不重试绕过。
- 证据等级标注为 **E0（固定夹具；非生产准入）**，并写明出处与申请人/审批人/租户。

## 5. 前端不替代后端 SoD / 权限（实现约束）

`approvalEligibility(detail, actorId)`：

```text
canDecide = (detail.capabilities.canDecide === true)            // 后端权威
            AND 前端未发现阻塞项                                 // 只收窄
阻塞项来源（全部是后端 detail 的事实字段）：
  status !== PENDING                → APPROVAL_NOT_PENDING
  payloadHashResult !== 'MATCH'     → APPROVAL_PAYLOAD_MISMATCH
  requester.principalId == 自己     → APPROVAL_SOD_VIOLATION
  decisions 里已有自己的票           → APPROVAL_SECOND_APPROVER_REQUIRED（required>=2 且已 APPROVE）/ APPROVAL_ALREADY_DECIDED
  capabilities.canDecide = false 且无其它阻塞 → AUTHZ_DENIED
```

单测覆盖了“后端 `canDecide=true` 但前端发现阻塞 → 仍然拒绝”和“后端 `canDecide=false`、前端看不出原因 → 仍然拒绝”，确保方向只会更严，不会放宽。

`withdrawEligibility(detail)` 同方向（P2）：

```text
canWithdraw = (detail.capabilities.canWithdraw === true)   // 后端权威（开关默认关时为 false）
              AND detail.status === 'PENDING'               // 前端兜底
阻塞项：非 PENDING → APPROVAL_NOT_PENDING
        能力为 false → APPROVAL_WITHDRAWAL_DISABLED（开关未开 / 非申请人且无 mkt.*.manage）
```

`withdrawRequestBody()` 在 `canWithdraw=false` 时直接抛错——即使 UI 状态被误改，也不会发出绕过开关的请求；单测覆盖“能力 false 时拒绝构造请求”。

## 6. 测试与证据

### 6.1 单元/组件测试（vitest，`console/`）

命令：`node node_modules/vitest/vitest.mjs run`（Node `v24.19.0`，`C:\Program Files\nodejs\node.exe`）

```text
Test Files  21 passed (21)
     Tests  238 passed (238)
  Duration  4.64s
```

新增 3 个测试文件（B-full 53 个测试；B-full-P2 在同一 3 文件内新增 30 个，合计 83 个）：

| 文件 | 覆盖 |
|---|---|
| `__tests__/sec-approval-logic.test.ts`（43） | 主体归一、进度派生（1/2、distinct、pendingCode、双票/一票制）、阻塞项（SOD/同人第二票/已投票/payloadHash/非 PENDING/无资格）、只收窄语义、请求体构造（hash 只取后端、REJECT ≥4 字符、缺 nonce 拒绝）、错误码表（403 SoD、409 第二票、nonce 过期/已消费、两种 mismatchCode、未知码保留）、列表查询串、确认事实/结果事实。**P2 新增**：REJECT 真实后端口径请求体（只含后端字段、理由边界/trim、缺 hash/nonce 拒绝、`APPROVAL_DECISION_INVALID`/`APPROVAL_NONCE_REQUIRED`）、分页（limit 收敛、cursor 原样回传、`mergeApprovalPages` 去重/保序）、withdraw（能力判定默认关/非 PENDING、请求体拒绝绕过开关、理由可选/trim、结果事实、`APPROVAL_WITHDRAWAL_DISABLED`） |
| `__tests__/sec-approval-page.test.tsx`（29） | 列表与类型过滤重新请求、详情四眼字段、读取失败展示错误码；申请人自批禁用且零请求、同人第二票禁用、后端 `canDecide=false` 禁用；二次确认前 0 请求 → 确认后 nonce→decide 顺序与请求体、取消零请求、REJECT 理由不足不消耗 nonce；运行时 403 SOD / 409 第二票 / 409 payloadHash 不匹配 / 409 nonce 过期（收起面板）/ nonce 下发失败不打 decide；**并发**：连点只 1 次 nonce + 1 次 decide、`APPROVAL_NONCE_CONSUMED` 指引并刷新权威详情。**P2 新增**：100+2 条「加载更多」/去重/过滤重置/加载更多失败保留列表；withdraw 默认关禁用+提示+零请求、开启后二次确认 → `POST …/withdraw` body、空理由 `{}`、非 PENDING 不显示、409 开关被关/403 AUTHZ 错误处理；REJECT 正常路径精确请求体、`400 APPROVAL_DECISION_INVALID` 后再次确认会重新申请 nonce、`GRANT_APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_NOT_PENDING` 刷新 |
| `__tests__/fixture-listing-page.test.tsx`（11） | `fixtureSteps`/`listingAnchor` 纯逻辑（未创建/草稿/已审/已发布、缺 digest 返回 null）、夹具常量与验收卡一致、只读无输入框、创建 payload 逐字段相等、提交带 `expectedRevisionDigest`、审批 APPROVED 才能发布、PENDING 时禁用并给原因、`FEATURE_DISABLED` 不伪造成功、业务码原样展示 |

（`__tests__/sec-approval-fixtures.ts` 是共用测试夹具，不计入测试文件数。）

负向项对应关系：申请人自批 → §6.1 逻辑+组件+浏览器 e2e；同人第二票 → 同上；payloadHash 不匹配 → 同上（请求体断言 `expectedPayloadHash=sha256:EXPECTED0001`）；并发/nonce → 组件并发用例 + `NONCE_CONSUMED`/`NONCE_EXPIRED` 用例。

### 6.2 类型检查 / 构建 / Lint

```text
tsc -b                → exit 0
vite build            → 1790 modules transformed, built in 3.84s（P2 最终构建）
  dist/index.html                      0.49 kB
  dist/assets/index-Y25n8oip.css     245.75 kB   sha256 47c83a4b66da4987b87c73e12aae85b2d17f11310bb8857d856bcbaca4443249（245,747 B）
  dist/assets/index-D5SYGi2o.js    1,255.94 kB   sha256 8819998676ff3b53c72db4365bf4e350cd9328f8652b53b36e47354431d05deb（1,255,935 B）
  dist/index.html                                sha256 58a583f016a0358c33a14a122b05a12665fa23c50e4ec1a54d19c5ac51c91a9e
eslint .              → 0 errors / 11 warnings（与基线一致，均为既有 studios 页 warning，与本次改动无关）
```

P2 构建产物标记自检：`/api/v1/approvals`、`decision-nonce`、`withdraw`、`nextCursor`、`加载更多`、`APPROVAL_WITHDRAWAL_DISABLED` 均在 bundle 内。

### 6.3 浏览器 e2e（已跑；stub 后端，E0）

- 脚本：`console/scripts/validate-four-eye-ui.mjs`
- 方式：`vite build` 的真实 `dist/` + 进程内 stub 后端（实现 `/auth/me`、带 `limit`/`cursor` 分页的 `/api/v1/approvals*`、`/api/v1/market/listings*`，以及仅 stub 有的 `/__stub/approve-listing`、`/__stub/withdraw-enable|disable`）+ **真实 Chrome（headless，CDP）** 点击真实页面。
- 结果（P2 最终构建）：**40/40 checks PASS，0 JS 异常**；14 张截图；`networkNoise=3` 为负向用例预期产生的 403/409 响应，已在结果 JSON 中单列。
- 断言要点：列表/筛选/详情进度；列表 122 条分页（首屏 100 → cursor 再取 22 → `nextCursor=null`、无重复）；申请人自批 → `APPROVAL_SOD_VIOLATION` 且入口禁用；二次确认前 0 次 nonce；`decision-nonce` 早于 `decide`；403 SOD、409 `APPROVAL_SECOND_APPROVER_REQUIRED`、409 `APPROVAL_PAYLOAD_MISMATCH` 的页面展示；第 1 票后 `PENDING` + `1/2` + `pendingCode`；withdraw 默认关 → 禁用+提示+0 请求，stub 开闸 → 二次确认 → `POST …/withdraw`（body 带 reason）→ REVOKED、入口消失；开关开启但非申请人仍禁用；夹具页创建/提交/发布与“审批 APPROVED 才能发布”。
- **诚实边界**：第二票在 stub 里由 `/__stub/approve-listing` 置为 APPROVED，浏览器中没有代替 `00001481` 点击；withdraw 的“开闸”是 `/__stub/withdraw-enable` 模拟后端 `SEC_APPROVAL_WITHDRAW_ENABLED`，未改真实环境变量。两者都属于夹具后端状态变化，不是真实投票/真实撤回。真实后端见 §9 NOT RUN。
- 证据：
  - 逐项断言与 API 调用序列：`docs/ops/b-full-console-four-eye-evidence.json`（本仓库，入库；P2 已更新为 40 项）
  - 14 张截图与原始结果：`console/ui-validation/b-full-four-eye/`（该目录被根 `.gitignore` 的 `console/ui-validation/` 忽略，属执行机上本地证据，不入库；复跑脚本会重新生成）

### 6.4 未运行的回归

- 根 `npm test`（governance build/test + node-agent + console + 浏览器回归）：**NOT RUN**——本卡只改 Console 前端，运行需治理面依赖与真实/PG 环境；已用 Console 模块的 tsc/vitest/build/lint + 浏览器 e2e 作为替代证据。若需集成分支门禁，请另跑 `npm run test:core`。

## 7. 部署（仅静态资源）

### 7.1 部署前基线（`2026-12-01T03:30:07Z`）

```text
dist/index.html                              sha256 b788c21844a55b6c559a511f658a306a73d8b3ea2dbf613663ef74f66dcb112a
dist/assets/index-ny_quuOf.js                sha256 aa58c668ab044615371c4ef2b0e75227dca41a805c948e5e62ff1623bb9dc99e
dist/assets/index-ComzK171.css               （旧样式）
备份 console-dist-before.tar.gz              sha256 978c80ddffb89d1ab78be750a81efb9e9b73ba88d9c78a81514f34500fa0f80c
.env.prod                                    sha256 044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2（46 行，MARKET_*=0）
deploy-governance-1                          running restart=0 started=2026-12-01T01:45:32.751809914Z
healthz                                      200
https://eaagp.lcetron.com:4433/              200
```

> 旧线上 bundle `index-ny_quuOf.js` 的 sha256 与 `docs/ops/four-eye-real-acceptance-card.md` §3 记录一致，确认部署对象就是当时被判定“没有 SEC 审批 UI”的那个发布物。

### 7.2 部署动作

```bash
# 本地（console/）
node node_modules/vite/bin/vite.js build
tar -czf b-full-dist.tar.gz -C dist .        # ./index.html ./favicon.svg ./assets/index-DVqt9GDl.js ./assets/index-HT8vwnlJ.css
scp b-full-dist.tar.gz cocomao@10.0.6.185:/tmp/b-full-dist.tar.gz

# 服务器
cd /opt/eaagp/console/dist
tar -xzf /tmp/b-full-dist.tar.gz ./favicon.svg ./index.html ./assets/index-DVqt9GDl.js ./assets/index-HT8vwnlJ.css
```

说明：

- 只覆盖 `index.html` 与新增的两个 hash 资源；旧 `index-ny_quuOf.js` / `index-ComzK171.css` / `index-br-dgqJY.js` 保留未删（旧 index 回滚仍可用，已验证旧资源仍 200）。
- 目标目录为 compose 中 `../console/dist:/srv/console:ro`（Caddy 只读挂载）；**未重启任何容器**，Caddy 直接读新文件。
- 目录项属 root，`tar` 解目录项会 chmod 失败；因此按文件名精确解包（见上），不递归改目录权限。
- 未上传 `.map`、未改 `console` 之外的文件。

### 7.3 部署后核验

```text
dist/index.html                 4e36e6f2afa4b0474e42a7abebdfeaaa9df02c02a5e0f2d0a96d38f1bd94a513   （= 本地构建）
dist/assets/index-DVqt9GDl.js   69553c19922747f34788b90b1e4ecab153030e8b6bd86b7d5860eb60fcfb2ee8   （= 本地构建）
dist/assets/index-HT8vwnlJ.css  67a9242c1be7733439623de70704ac84e3d021b9fe9d53f2bacf96ed4a59857f   （= 本地构建）

GET https://eaagp.lcetron.com:4433/                                 → 200（index 引用 assets/index-DVqt9GDl）
GET https://eaagp.lcetron.com:4433/assets/index-DVqt9GDl.js         → 200，sha256 69553c19…，1,241,146 B
GET https://eaagp.lcetron.com:4433/assets/index-HT8vwnlJ.css        → 200
GET https://eaagp.lcetron.com:4433/assets/index-ny_quuOf.js（旧）    → 200（回滚仍可用）
served bundle 内标记：/api/v1/approvals=1 decision-nonce=1 distinctApprovers=1
                      TEST_FIXTURE_FOUR_EYE_20261201=1 APPROVAL_SECOND_APPROVER_REQUIRED=1

healthz                                                             200
deploy-governance-1                                                 running restart=0 started=2026-12-01T01:45:32.751809914Z（未变）
.env.prod                                                           sha256 044eb636…（46 行，MARKET_*=0，未变）
container gates                                                     MARKET_LISTING_ENABLED=UNSET、MARKET_GRANT_ENABLED=UNSET
```

即：**静态资源已换新，后端/配置/窗口状态零改动**。

### 7.4 线上浏览器冒烟（部署后，未登录）

用 headless Chrome 打开 `https://eaagp.lcetron.com:4433/`（`--ignore-certificate-errors`，仅本地观测，不改服务器），验证“新 bundle 真的在跑”：

```text
PASS 线上站点加载 5 个导航分组
PASS 线上引用新 bundle index-DVqt9GDl.js
PASS 二级导航出现「SEC 双票审批」
PASS 二级导航出现「Listing 固定夹具」
PASS 未登录进入 SEC 页触发 401 → 企业微信 SSO 跳转
PASS SSO 回跳地址指向治理面 /auth/wecom/callback
PASS 跳转过程中无 JS 异常
7/7 PASS，0 JS 异常
finalUrl = https://open.weixin.qq.com/connect/oauth2/authorize?appid=ww9596cd564f80c691
           &redirect_uri=https%3A%2F%2Feaagp.lcetron.com%3A4433%2Fauth%2Fwecom%2Fcallback&...
```

说明：

- 未登录访问数据页被全局 401 逻辑送去企业微信 OAuth，是**既有预期行为**（`console/src/api.ts` 的 401 分支），不是白屏，也没有渲染任何伪造审批数据；
- 因此“页面在真实数据下的行为”仍需真人 SSO 会话，属 §9 NOT RUN；
- 证据：`console/ui-validation/b-full-four-eye/01-live-nav-entries.png`、`02-live-after-sec-click.png`、`live-smoke-result.json`（本地，gitignored）。

## 8. 回滚

回滚包（服务器）：`/opt/eaagp/evidence/b-full-console-20261201T033007Z/`

| 文件 | 内容 |
|---|---|
| `console-dist-before.tar.gz` | 部署前完整 dist 快照（sha256 `978c80dd…`） |
| `console-dist-before.sha256` | 上述快照的 sha256 |
| `pre-asset.txt` | 部署前 index 引用的资源名 |
| `console-dist-after.tar.gz` | 部署时上传的产物包（sha256 `ea86c8ef…`，313,383 B） |
| `console-dist-after.sha256` | 上述产物包 sha256 |

回滚命令（不改容器、不改 env）：

```bash
cd /opt/eaagp/console/dist
tar -xzpf /opt/eaagp/evidence/b-full-console-20261201T033007Z/console-dist-before.tar.gz \
    ./favicon.svg ./index.html ./assets/index-ny_quuOf.js ./assets/index-ComzK171.css
curl -sk -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/      # 期望 200
sha256sum index.html                                                          # 期望 b788c218…（回到部署前）
```

说明：

- 部署前快照里包含当时 `dist/` 的**全部**内容（含 `node-pkg-*.zip` 等历史文件），回滚只需恢复 `index.html` + 旧资源即可让线上回到旧版本；如需“字节级完全还原”，可先清空 `dist` 再整包解包（会删除期间新增文件，故未默认执行）。
- 本次新增的 `index-DVqt9GDl.js` / `index-HT8vwnlJ.css` 保留在原地无副作用；如需彻底移除可手动删除（不影响回滚正确性）。
- 回滚不涉及数据库、审批数据、`.env.prod` 或容器重启。

## 9. NOT RUN / 未覆盖（明确保留）

1. **真实治理面双人投票**：NOT RUN。未以 `00001509`/`00001481`/`00002018` 任何真人会话调用 nonce/decide；未创建审批；浏览器 e2e 的第二票是 stub 端点置位，不算真实投票。
2. **真实 Listing/Grant 写**：NOT RUN。部署后未调用 `POST /api/v1/market/listings*`、未提交/发布、未创建或激活 Grant。
3. **受控窗口**：NOT RUN。`MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` 仍 UNSET；`.env.prod` 未改。
4. **生产真实后端浏览器验收**：NOT RUN（需两名真人 SSO + 受控窗口；本页已就绪，见 `four-eye-real-acceptance-card.md` §5/§6 的 L1–L4、G1–G4 可改为页面点击）。
5. **真实后端 >100 条分页**：NOT RUN。分页逻辑已实现并有 stub 122 条 e2e（§3.5），但未连真实治理面验证 `limit=100` + `nextCursor` 在真实数据量下的行为（真实库当前审批量未核对）。
6. **真实 withdraw（撤回）**：NOT RUN。入口已实现并受 `capabilities.canWithdraw` 门禁；未设置 `SEC_APPROVAL_WITHDRAW_ENABLED=true`、未在真实后端撤回任何审批。e2e 的“开闸”是 stub 专用端点，**不是**真实开关。
7. **REJECT 在真实后端的行为**：NOT RUN。单测覆盖请求体（只含后端字段、理由边界/trim、缺 hash/nonce 拒绝）与错误码（`APPROVAL_DECISION_INVALID`、`GRANT_APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_NOT_PENDING` 等）；未在真实后端提交过驳回。
8. **移动端/窄屏**：未专门截图验证（沿用现有响应式布局）。
9. **根仓库 `npm test`**：NOT RUN（见 §6.4）。
10. **审批详情 `payload` 原文**：页面不渲染 payload JSON 全文（只展示 hash 与关键字段）；如需核对 payload 需看审批详情 API 或证据 SQL。
11. **P2 的 dist 部署**：NOT RUN。本次只做本地 `vite build` 与浏览器 e2e，**未部署 dist**、未备份/替换线上静态资源（线上仍是 §7 的 `index-DVqt9GDl.js`）。
12. **真实后端分页游标的可复现性**：NOT RUN。e2e 的 cursor 是 stub 生成的 base64url；未用真实后端返回的 cursor 做回放/翻页验证。

## 10. 变更清单（提交路径）

```text
console/src/components/platform/SecApprovalPages.tsx                 新增 SEC 双票审批页
console/src/components/platform/sec-approval-logic.ts                新增 纯逻辑（进度/资格/请求体/错误码）
console/src/components/platform/FixtureListingPage.tsx               新增 固定夹具 Listing 页
console/src/components/platform/fixture-listing.ts                   新增 夹具常量 + 四步判定
console/src/components/platform/use-api-resource.ts                  新增 带错误码的读资源 hook
console/src/components/platform/use-approval-list.ts                 新增（P2）列表 cursor 分页 hook（首屏 + 加载更多 + 去重）
console/src/components/platform/PlatformPage.tsx                     注册两个视图
console/src/components/platform/__tests__/sec-approval-fixtures.ts   测试夹具
console/src/components/platform/__tests__/sec-approval-logic.test.ts 单测
console/src/components/platform/__tests__/sec-approval-page.test.tsx 组件测试 + 负向
console/src/components/platform/__tests__/fixture-listing-page.test.tsx 夹具页测试
console/src/App.tsx                                                  导航新增两项
console/src/types/platform.ts                                        PlatformView 新增 sec-approvals / fixture-listing
console/src/merge.css                                                两页样式
console/scripts/validate-four-eye-ui.mjs                             浏览器 e2e（stub 后端）
docs/ops/b-full-console-four-eye.md                                  本文件
docs/ops/b-full-console-four-eye-evidence.json                       e2e 逐项断言结果（入库）
```

（截图目录 `console/ui-validation/b-full-four-eye/` 被根 `.gitignore` 忽略，保留在执行机作为本地证据，不入库。）

未修改：`governance/**`、`deploy/.env.prod`、`console/src/components/platform/UsageGrantPages.tsx`、`MarketLifecyclePages.tsx`、任何 migration/SQL。

---

### 给 Human 的下一步（建议）

1. 若要走“click-only”真实验收：按 `four-eye-real-acceptance-card.md` §4 开窗 → 三名真人分别在各自 SSO 会话打开 **SEC 双票审批** 与 **Listing 固定夹具** 两页完成 L1–L4（G1–G4 走既有 UsageGrant/申请页 + 本页审批）→ 关窗；
2. 该卡的 §3「Console 目前没有 SEC 双票审批 UI」已因本次交付而过期，建议由 Human/卡主在验收前更新该段（本卡未改动验收卡，避免污染其证据出处）。

---

## 11. B-full-P2 增量（2026-12-01；仅本地，未部署）

### 11.1 范围

做（只改 `console/` 与 `docs/ops/`）：

1. SEC 审批列表 >100 条分页：`limit=100` + 后端 `nextCursor`「加载更多」，保持过滤与 `created_at DESC, id DESC` 排序；
2. withdraw 入口：仅在后端 `capabilities.canWithdraw === true` 时可用；默认关（`SEC_APPROVAL_WITHDRAW_ENABLED` 未开）时禁用并提示；请求构造层再次拒绝绕过开关；
3. REJECT 对真实后端的请求体/错误处理单测（只构造请求、不真实投票）；
4. 运行 console `tsc -b` / `vitest run` / `vite build` / `eslint`；扩展浏览器 e2e（stub 后端，不真实审批）；
5. 更新本文件与 e2e 证据 JSON。

不做：不部署 dist、不改 `.env.prod`、不改 `governance/**`、不做任何真实审批/投票/撤回、不改审批数据。

### 11.2 实现要点（与契约对齐）

| 项 | 实现 | 契约依据 |
|---|---|---|
| 分页 | `buildApprovalListPath` 带 `limit`（1..200，默认 100）与可选 `cursor`；`useApprovalList` 首屏 + `loadMore`，`mergeApprovalPages` 按 approvalId 去重并保持服务端顺序；筛选变化重置分页 | `governance/src/sec-approvals.ts` `listApprovals`：`limit` + `cursor`，无 offset |
| 撤回 | `withdrawEligibility` / `withdrawRequestBody` / `withdrawPath`；面板仅 PENDING 渲染；`withdrawRequestBody` 在能力 false 时抛错 | `withdrawApproval`：`409 APPROVAL_WITHDRAWAL_DISABLED`、`403 AUTHZ_DENIED`、`409 APPROVAL_NOT_PENDING`，body `{reason?}` |
| REJECT | `decideRequestBody` 只产出后端字段；理由 ≥4 且 trim；新增 `APPROVAL_DECISION_INVALID` / `APPROVAL_NONCE_REQUIRED` / `APPROVAL_QUERY_INVALID` / `APPROVAL_WITHDRAWAL_DISABLED` 错误码指引 | `decideApproval`：`400 APPROVAL_DECISION_INVALID`（理由不足） |
| e2e | stub 122 条审批 + cursor 分页；`/__stub/withdraw-enable|disable` 模拟后端开关；REJECT 错误码走 stub | `console/scripts/validate-four-eye-ui.mjs`（E0） |

关键决策：

- **用 cursor 而不是 offset**：后端 `listApprovals` 只支持 `limit` + `cursor`（`(created_at, id)` 的 base64url），排序固定 `created_at DESC, id DESC`；任务卡的 “limit+offset” 在此不可实现，按真实契约落地并在 §3.5 说明。
- **撤回入口“可见/可用”由后端能力决定**：`capabilities.canWithdraw=false` 时渲染禁用态 + 提示（满足“默认关禁用并提示”），不发送任何请求；请求构造层再次拒绝，避免 UI 状态被误改时绕过开关。
- **前端不推断开关**：不从角色/租户/本地 flag 推断 `SEC_APPROVAL_WITHDRAW_ENABLED`，只认后端能力字段与错误码。

### 11.3 测试与证据（实际操作）

```text
tsc -b                 → exit 0
vitest run             → 21 files / 238 tests passed（基线 21/208；+30）
  sec-approval-logic   → 43 passed（+17）
  sec-approval-page    → 29 passed（+13）
vite build             → 1790 modules, 3.84s
  index.html           sha256 58a583f0…
  index-D5SYGi2o.js    sha256 88199986…（1,255,935 B）
  index-Y25n8oip.css   sha256 47c83a4b…（245,747 B）
eslint .               → 0 errors / 11 warnings（与基线一致）
浏览器 e2e（stub）      → 40/40 PASS，14 截图，0 JS 异常，networkNoise=3
```

- 逐项断言：`docs/ops/b-full-console-four-eye-evidence.json`（40 项，本仓库入库）。
- 截图/原始结果：`console/ui-validation/b-full-four-eye/`（gitignored，本地）。
- e2e 新增断言：首屏 `limit=100` 无 cursor；加载更多带 cursor 且过滤不变；122 条无重复、`nextCursor=null`；withdraw 默认关禁用 + 提示 + 0 请求；stub 开闸后二次确认 → `POST …/withdraw`（body=reason）→ REVOKED、入口消失；开关开但非申请人仍禁用。
- 注：e2e 原先用 `body.innerText.includes('APPROVED')` 判断审批就绪，但页面静态说明里始终含 “APPROVED” 字样，存在竞态；已改为等待「发布 Listing」按钮真正可用（不改产品行为）。

### 11.4 NOT RUN（本增量）

1. 未部署 dist：线上仍是 §7 的 `index-DVqt9GDl.js`，本次构建未上传；未做 P2 回滚包。
2. 未连真实后端验证 >100 条分页（真实 cursor 回放、真实数据量、真实排序）。
3. 未开启 `SEC_APPROVAL_WITHDRAW_ENABLED`、未在真实后端撤回任何审批；e2e 的开关是 stub。
4. 未在真实后端提交 REJECT；未真实投票（与 §9 一致）。
5. 根仓库 `npm test` / `npm run test:core`：NOT RUN（同 §6.4）。

### 11.5 提交路径（仅这些）

```text
console/src/components/platform/SecApprovalPages.tsx
console/src/components/platform/sec-approval-logic.ts
console/src/components/platform/use-approval-list.ts
console/src/components/platform/__tests__/sec-approval-fixtures.ts
console/src/components/platform/__tests__/sec-approval-logic.test.ts
console/src/components/platform/__tests__/sec-approval-page.test.tsx
console/src/merge.css
console/scripts/validate-four-eye-ui.mjs
docs/ops/b-full-console-four-eye.md
docs/ops/b-full-console-four-eye-evidence.json
```
