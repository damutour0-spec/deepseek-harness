# P11-140 字段映射：A/C 回传 UI DTO 数据源、字段消费清单与「未记录」归因

| 项 | 内容 |
|---|---|
| 任务 | P11-140 字段映射 — A/C 回传：UI DTO 数据源 / 字段消费清单 /「未记录」归因 |
| 依据 | B 线 P11 收尾要求（`docs/ops/p11-ui-b-acceptance-20261215.md` §2/§5）；P11 UI-A/B 证据（`.tasks/in-progress/P11-UI-A/evidence.md`、`.tasks/in-progress/P11-UI-B/evidence.md`） |
| 基线 | 任务指定主线 commit `adef7af`（开工前 fetch 核对）；工作期间主线前进至 `11b6d76`（`adef7af..11b6d76` 仅新增 `docs/ops` B 线文档，**代码无变更**），本分支已 rebase 到 `11b6d76` |
| 分支 | `damutour0-spec/p11-140-ui-dto-consumption`（从 `adef7af` 新建，后 rebase 到主线 `11b6d76`） |
| 关联主线文档 | `docs/ops/p11-dto-field-map-20261215.md`（B 线 140 字段映射/结论）、`docs/ops/p11-backend-smoke-fixtures-20261216.md`（B 线 139 夹具字段/期望样例） |
| 日期 | 2026-12-15 |
| 范围 | **只读代码 + 文档**：未改 `console/**`、`governance/**`、`node-agent/**`、契约、迁移或生产配置；未接触生产；不称验收/准入 |
| 证据 | `docs/ops/evidence/p11-140-ui-dto-consumption-20261215/`（`README.md`、`code-refs.txt`） |
| 代码事实基线 | `adef7af`；本文所有 `文件:行号` 均指该基线工作树 |

> 结论性质：本文是**代码事实核对与 DTO 消费清单**，不是运行时联调结论。真实后端 smoke / 浏览器 E2E 仍为 **NOT RUN**，留给 P11-139（见 §6.3）。
>
> **2026-12-23 更新（P11-140/153 UI 消费）**：B 线契约 `docs/contracts/p11-140-153-attestation-health.md` 已合入（PR #145）。A/C 已消费 Observability 列表/详情 `node.attestation` 与 E-02 `session.resource.attestation`（`{state,expiresAt,valid}`，item-153 枚举），保留既有 `attestationDigest`/`registrationStatus` 与旧 DTO 回退；映射、测试结果与 NOT RUN 见 `.tasks/in-progress/P11-140-153/evidence.md`。本文 §3–§4 的 2026-12-15 评估（UI 尚未消费 attestation health）保留为历史基线。

---

## 1. 结论摘要（先给 A/C 回传答案）

### 1.1 UI-A / UI-B 当前读取的 DTO 路径

| 页面 | 组件 | 当前 API 路径 | 后端实现 |
|---|---|---|---|
| UI-A 交付会话 | `console/src/components/platform/DeliverySessionPages.tsx` | `GET /api/v1/market/dsh/resources?limit=100`<br>`GET /api/v1/market/sessions?resourceId=…&tenantId=…&status=…&limit=100`<br>`GET /api/v1/market/sessions/:sessionId/manifest` | `governance/src/flt-dsh-resource.ts`（R-09 资源列表）<br>`governance/src/delivery/session-api.ts`（GET `/market/sessions`；E-02 Manifest） |
| UI-B 会话可观测性 | `console/src/components/platform/SessionObservabilityPage.tsx` | `GET /auth/me`、`GET /auth/tenants`（租户初始化）<br>`GET /api/v1/tenants/:tenantId/sessions`<br>`GET /api/v1/tenants/:tenantId/sessions/:sessionId` | 平台认证/租户接口<br>`governance/src/delivery/session-observability.ts`（OBS-3 只读端点） |

关键点：**两页读的是两套不同 DTO**。UI-A 读 `market/sessions` 摘要 + E-02 Manifest 响应；UI-B 读租户级 Observability 列表/详情。B 线评估的字段在两套 DTO 中**可得性不同**：`assignmentId`、`artifactId`、`skillLoad.failures/degraded` 在 Observability 详情中存在，但在 UI-A 的摘要/Manifest DTO 路径中不存在或名字不同。

### 1.2 「未记录」三类归因（摘要）

本文把「未记录 / — / 未记录（原因未知）」分为：

- **A. 数据源/DTO 缺该字段**（DB 或其他 DTO 已有，但当前接口不返回）→ 需要 B 线 DTO 或数据源决策。
- **B. DTO 有但 UI 未消费**（字段已在响应中，页面没展示/只用了一部分）→ 可直接由 A/C 前端消费，不改后端。
- **C. 契约本来不返回 / 记录确实不存在**（应在 UI 保持「未记录」，不得推断/补默认值）→ 当前行为正确。

核心归因：

1. **UI-A 的 `assignmentId` / `buildArtifactId` / `LOAD_FAILED` 失败原因**：属于 **A**。当前 `GET /api/v1/market/sessions` 摘要只返回 `{sessionId,status,tenantId,manifestRef,expiresAt,resourceId}`（`session-api.ts:359-367,678-681`），Manifest 响应 `session` 与签名 Manifest 正文也没有这三个字段（`session-api.ts:810-832`、`session-manifest.ts:733-781`）。UI-A 的「未记录」是正确保护，但真实数据在别处存在。
2. **UI-B 的 `attestation` 健康字段**：属于 **A / 真缺口（P1）**。Observability 详情只返回 `node.attestationDigest`（`session-observability.ts:887-922`，查询只选 `attestation_digest` `:682-694`），没有 `state/expiresAt/valid`；而 `flt_dsh_resource` 表与 FLT DTO 已有 `attestation.state/expiresAt/version/attestedAt`（`flt-dsh-resource.ts:542-599,1801-1852`）。
3. **UI-A `attestation` 相关字段**：不属于 A，属于 **B**。E-02 Manifest 响应的 `session.resource` 是 FLT 的 `DshResourceSnapshot`，已包含 `attestationState/attestationExpiresAt/registrationStatus/runtimeVersion/attestationDigest`（`flt-dsh-resource.ts:1542-1553`、`session-api.ts:789-792,831`），但 UI-A 只把它 `JSON.stringify(...).slice(0,120)` 原样展示（`DeliverySessionPages.tsx:260-262`）。
4. **UI-B `skillLoad.failures/degraded`**：既有 `code/message` 已足够支撑 Observability 详情失败态；`skillLoad.errorCode` 也已返回并展示（`SessionObservabilityPage.tsx:271-306`）。**不建议在 Observability 顶层再新增重复的 failure reason**。真正缺的是 UI-A 的摘要/Manifest DTO 路径没有失败摘要。
5. **「—」多数不是缺陷**：`formatDateTime(null)` / `shortDigest(null)` 返回 `—`（`market-utils.ts:13-17,33-36`），用于可空字段；列表「缺失」列的 `—` 表示 `missing.length === 0`（`SessionObservabilityPage.tsx:861`），不是数据缺失。
6. **额外发现（139 联调前置）**：
   - `GET /api/v1/market/sessions` 在非 `AUTH_DISABLED` 模式下只接受 node/service 身份，human 身份会被 handler 拒绝 `403 NODE_IDENTITY_REQUIRED`（`session-api.ts:647-658`），但 `route-security.ts:528-531` 把它登记为 `principal: 'human'`；UI-A 以浏览器人类身份调用该路径时存在**登记与实现不一致**。139 联调需显式选择身份模式（见 §6.3）。
   - UI-A 的单元测试夹具 mock 了真实 DTO 不会返回的 `assignmentId`（`delivery-sessions.test.tsx:340`）与 `manifest.buildArtifactId`（`:68,357`），因此单测通过不能代表真实接口会展示这些字段。
   - UI-B 列表 DTO 返回的 `lease` 与 `updatedAt` 未被页面消费（见 §4.4）；`skillLoad.loaded[].delivery` 列恒为「未记录」，但详情同响应的 `manifest.manifest.entries[].delivery` 实际可用于前端交叉匹配（见 §4.4）。

### 1.3 是否必须新增顶层 failure reason / attestation health

| 问题 | 建议 | 理由 |
|---|---|---|
| 顶层 failure reason（Observability 详情） | **不需要**（可选做展示文案改进） | `skillLoad.status` + `skillLoad.errorCode` + `skillLoad.failures/degraded[].code/message` 已覆盖节点上报失败与 E-03 校验失败（`session-store.ts:627-658`、`session-observability.ts:578-628`）。再加顶层字段会产生两套失败事实，存在漂移风险 |
| 失败原因（UI-A 摘要/Manifest DTO） | **产品需展示时再补**（P1 可选；B 线 140 结论：另开一次契约变更） | UI-A 不读 Observability 详情；`/market/sessions` 摘要与 Manifest 响应完全没有失败字段，LOAD_FAILED 只能显示「未记录（原因未知）」。建议在摘要增加 `loadFailure: { code, message, status, errorCode }`（或由 UI-A 跨读 Observability 详情，见 §6.1/§6.2）；当前保持「未记录」不编造 |
| attestation health（Observability 详情） | **必须新增**（P1，真缺口） | 只有 `attestationDigest`，无法区分 VALID/EXPIRING/EXPIRED/INVALID/MISSING，也无法给出过期时间；UI-B 目前仅在 digest 缺失时提示 `ATTESTATION_NOT_RECORDED`（`types/sessionObservability.ts:520-522`），非空但已过期的 digest 会漏判 |

### 1.4 与 B 线已合入文档的对齐（2026-12-15/16，主线 `11b6d76`）

主线在任务开工后新增了 B 线文档（均 `docs/ops` 新增，代码文件与 `adef7af` 一致）：

- `docs/ops/p11-dto-field-map-20261215.md`（commit `2425c29`）：140 以字段映射收口；**只对 attestation 健康做 P1 DTO 新增**；顶层 failure reason **暂不新增**；`assignmentId`/`buildArtifactId` UI-B 消费现有字段、UI-A **P1 可选**；深链 P2。
- `docs/ops/p11-backend-smoke-fixtures-20261216.md`（commit `6cd577b`）：B 线 139 夹具字段说明、期望响应样例与浏览器 E2E 用例；配套 A/C `docs/ops/p11-backend-smoke-plan-20261216.md`（本文交付时主线未见该文件）。

对齐结论与联调前须修正的口径：

1. **事实结论一致**：A/C 同意「attestation health 是唯一必须新增的 P1 DTO 字段」；`assignmentId`/`buildArtifactId`/UI-A failure reason 是 UI-A 数据路径缺口，但**是否新增由产品/契约变更决定**（B 线标记 UI-A P1 可选；若产品必须展示，按 B 线要求提交一次契约变更，避免碎片化）。在未变更前 UI-A 保持「未记录」是正确行为。
2. **UI-A Manifest 响应样例与真实 wire shape 不一致**：B 线 fixture 文档 §2 把 Manifest 片段写成 `{ digest, status, lease:{grantId,expiresAt,nonce}, manifest }`；真实 E-02 响应是 `{ manifest, session:{ sessionId,tenantId,status,sessionManifestDigest,revocationEpoch,manifestStatus,lease,grant,resource }, lease, serverTime }`（`session-api.ts:808-846`）。没有顶层 `digest/status`；`grantId` 在 `session.grant.grantId`（或 `manifest.authorization.grantId`）；digest 在 `session.sessionManifestDigest`（响应头 `X-EAAGP-Manifest-Digest`）。139 断言应以现行 DTO 为准（B 线文档也注明最终 wire shape 以现行 DTO 为准）。
3. **UI-A 浏览器 E2E 的「admin 登录控制台 → 交付会话」在认证开启的真实治理面会命中 403**：`/api/v1/market/sessions` handler 对任何非 node/service 身份（含 human admin）返回 `403 NODE_IDENTITY_REQUIRED`（`session-api.ts:647-658`），与 B 线 fixture 文档 §5 用例 1 的假设不一致。139 需先在「`AUTH_DISABLED=true` lab」与「B 线补 human 读契约/UI-A 改用 Observability」之间定案（见 §6.2/§6.3）。
4. **F2 `LOAD_FAILED` 夹具**：E-03 校验失败时 `evidence.failures` 可能为空但 `market_ready_evidence.error_code` 有值（`session-store.ts:615-639`）；UI-B 的 `skillLoad.errorCode` 会展示（`SessionObservabilityPage.tsx:273`），但 failures/degraded 表为空。139 断言应接受 `failures/degraded` 或 `skillLoad.errorCode` 任一真实失败证据，不把「failures 为空」误判为夹具失败。
5. **UI-B 绿色 Ready 的精确条件**：`skillLoad.loaded > 0` 且 `failures=[]`、`degraded=[]`，且报告状态不是 `LOAD_FAILED/FAILED/DRIFT/UNKNOWN/DEGRADED_READY/DEGRADED`（`types/sessionObservability.ts:444-469`）；139 断言按此口径（不只是「loaded 存在且无 failures/degraded」）。

---

## 2. 数据源与 DTO 形状（代码事实）

### 2.1 UI-A — 交付会话页（`DeliverySessionPages.tsx`）

#### 2.1.1 `GET /api/v1/market/dsh/resources?limit=100`（FLT R-09）

- 前端调用：`DeliverySessionPages.tsx:208-209`。
- 后端：`flt-dsh-resource.ts:2138-2155` → `listDshResources`（`:1653-1742`）→ `listItem`（`:565-599`）。
- 真实列表项形状（节选）：
  `resourceId, tenantId, nodeId, runtimeInstanceId, displayName, fleetTags, runtime, registrationStatus, attestation: { digest, state, version, attestedAt, expiresAt }, health, capacity, acceptNewTasks, lastSeen, legacyInstance, revision`。
- 前端实际消费：只用 `resourceId`、`tenantId`、`displayName` 构建资源下拉框（`:209,285`）。`ResourceOption` 类型虽然声明了 `registrationStatus` 和 `attestation: { state }`（`:49-56`），页面未渲染/过滤/提示；`health`、`runtimeInstanceId`、`capacity`、`acceptNewTasks` 连类型都未声明。

#### 2.1.2 `GET /api/v1/market/sessions?resourceId=…&tenantId=…&status=…&limit=100`

- 前端调用：`DeliverySessionPages.tsx:211-219`；路径由 `resourceId` 必选驱动。
- 后端：`session-api.ts:639-685`；响应由 `manifestSummary`（`:359-367`）扩展 `resourceId`（`:678-681`）：
  `{ items: [{ sessionId, status, tenantId, manifestRef, expiresAt, resourceId }], nextCursor: null }`。
- 前端类型 `SessionSummary` 额外声明了可选 `assignmentId/releaseId/releaseManifestId/buildArtifactId` 与一组 `FailureFields`（`:57-68`），并渲染 `assignmentId`（`:325`）与失败原因（`:326`），但真实摘要不返回这些字段。
- 鉴权/身份**重要事实**：非 `AUTH_DISABLED` 时，`authDisabled()` 为 false，handler 仅接受 `auth.nodeId` / `auth.serviceId`，否则直接 `fail(403,'NODE_IDENTITY_REQUIRED','listing sessions requires a resource identity')`（`:647-658`）。但路由安全登记为 `principal: 'human'`（`route-security.ts:528-531`），且 `mkt.session.list` 的 PEP 说明是 `requireAction(mkt.session.read) + PEP(shadow)`。UI-A 使用浏览器同源 `fetch`（无节点/服务身份），在开启认证的真实治理面上会命中 handler 403。

#### 2.1.3 `GET /api/v1/market/sessions/:sessionId/manifest`（E-02）

- 前端调用：`DeliverySessionPages.tsx:107,222`。
- 后端：`session-api.ts:754-850`。响应形状（代码事实）：
  - `manifest`：签名 SessionManifest 正文（`session-manifest.ts:733-788`），含 `schemaVersion, sessionManifestId, sessionId, tenantId, principal, resource{resourceId,attestationDigest,runtimeVersion}, roleId, roleRevision, releaseId, releaseManifestId, releaseManifestDigest, resolvedVersion{releaseId,revision,digest,reason}, entries, authorization{grantId,...}, runtimeConfig, modelProfile, memoryRefs, kbRefs, lease{...nonce...}, revocationEpoch, createdAt, signingKeyId, contentDigest, signature`。**不含** `assignmentId` / `artifactId` / `buildArtifactId` / 失败原因字段。
  - `session`：`{ sessionId, tenantId, status, sessionManifestDigest, revocationEpoch, manifestStatus, lease{leaseId,nonce,sequence,status,issuedAt,expiresAt,renewAfter,leaseGeneration,lastRenewedAt,renewalGraceUntil}, grant{grantId,status,expiresAt}|null, resource:DshResourceSnapshot|null }`（`session-api.ts:810-832`）。
  - `lease`：与 `session.lease` 同形的顶层副本（`:833-844`）。
  - `serverTime`：ISO 时间（`:845`）。
- `resource` 来自 `getDshResourceSnapshot`（`flt-dsh-resource.ts:1534-1554`），形状：
  `{ resourceId, tenantId, status, registrationStatus, attestationDigest, attestationExpiresAt, attestationState, runtimeVersion, nodeKeyId, ownerUserId }`。
- 鉴权：`humanRead = Boolean(auth.userId) && !auth.nodeId && !auth.serviceId && hasAction(req,'mkt.session.read')`（`session-api.ts:764-772`）；`hasAction` 读取 `roles` 含 `admin` 或 `actions/permissions`（`:120-126`）。全局认证只填 `userId/roles/tenantIds/defaultTenantId`，不填 `permissions/actions`（`session-observability.ts:180-181`、`global-runtime-auth.ts:143-150`），因此普通非 `admin` 角色人类调用 Manifest 时可能落入资源身份分支并 403 `NODE_IDENTITY_REQUIRED`（取决于角色是否 `admin`）。

#### 2.1.4 UI-A 的字段提取规则

- 交付链证据 `sessionDeliveryEvidence`（`market-utils.ts:305-345`）读取顺序（真实 DTO 可命中的用 ✅，不可命中的用 ❌）：

| 证据字段 | 读取路径顺序 | 当前 E-02 响应/Manifest 正文可命中？ |
|---|---|---|
| `grantId` | `session.grant.grantId` → `manifest.authorization.grantId` → `summary.grantId` → `session.grantId` | ✅ `session.grant.grantId` |
| `releaseId` | `manifest.releaseId` → `manifest.resolvedVersion.releaseId` → `manifest.releaseManifest.releaseId` → `summary.releaseId` | ✅ `manifest.releaseId` |
| `releaseManifestId` | `manifest.releaseManifestId` → `manifest.releaseManifest.releaseManifestId/id` | ✅ `manifest.releaseManifestId` |
| `buildArtifactId` | `manifest.buildArtifactId` → `manifest.buildArtifact.{buildArtifactId,artifactId,id}` → `manifest.releaseManifest.buildArtifactId` → `summary.buildArtifactId` → `session.buildArtifactId` | ❌ 全部不存在（SessionManifest 不携带 artifact id） |
| `resourceId` | `summary.resourceId` → `session.resourceId` → `session.resource.resourceId` → `manifest.resource.resourceId` | ✅ 摘要与 `session.resource` 均有 |
| `assignmentId` | `summary.assignmentId` → `session.assignmentId` → `manifest.assignmentId` → `manifest.authorization.assignmentId` | ❌ 全部不存在 |

- 失败原因 `sessionFailureReason`（`market-utils.ts:238-263`）：扫描 `failureCode/failure_code/loadFailureCode/load_failure_code/errorCode/error_code/reasonCode/reason_code`、message 键与若干容器键（`loadFailure/loadError/failure/error/lastError/...`）。调用时传入 `active?.session, activeSummary, active?.manifest, active`（`DeliverySessionPages.tsx:247`）。当前四个来源都没有这些键，因此恒为 `recorded=false`，界面显示「未记录（原因未知）」（`market-utils.ts:266-270`）。

### 2.2 UI-B — 会话可观测性页（`SessionObservabilityPage.tsx`）

#### 2.2.1 初始化与列表

- `GET /auth/me`、`GET /auth/tenants`：取 `defaultTenantId/tenantIds` 与租户成员选项（`SessionObservabilityPage.tsx:55-57,715-740`）。
- `GET /api/v1/tenants/:tenantId/sessions`：`sessionObservabilityApi.ts:91-100`；后端 `session-observability.ts:1174-1278`。
- 列表 DTO：
  `{ items: [{ sessionId, tenantId, status, createdAt, updatedAt, role{roleId,roleName,versionLabel}|null, release{releaseId,contentDigest,status}|null, node{resourceId,nodeId,runtimeInstanceId}|null, taskCount, lease{leaseId,status,expiresAt}|null, missing[{field,reason}] }], nextCursor, ignoredFilters? }`（`session-observability.ts:1240-1274`；字段来源 `roleOf/releaseOf/nodeOf/leaseOf` `:358-391`）。
- 契约：`docs/contracts/session-observability.md` §3。

#### 2.2.2 详情（9 类信息）

- `GET /api/v1/tenants/:tenantId/sessions/:sessionId`：`sessionObservabilityApi.ts:102-104`；后端 `session-observability.ts:1280-1289` → `detailResponse`（`:1020-1156`）。
- 详情 DTO 顶层字段（`session-observability.ts:1123-1155`）：
  `sessionId, tenantId, status, createdAt, updatedAt, role, release, assets, manifest, authorization, node, skillLoad, runtimeSession, tasks, truncated, lifecycle, traceability, missing`。
- 字段来源要点：
  - `release`：`loadRelease` join `package_release` + `build_artifact`（`:668-680`）；`artifactId` 取 `ba.id` 回退 `pr.artifact_id`（`:1052`）；`traceability.artifactId` 同值（`:1110`）。
  - `node`：`loadNode` 只选 `attestation_digest` 等（`:682-694`）；`buildNode` 返回 `attestationDigest` 与 `assignment{assignmentId,state,desiredReleaseId,observedArtifactId,observedDigest,acceptNewTasks,lastHeartbeat}`（`:887-922`）。`assignment` 由 `loadAssignment(runtime_instance_id, roleId)` 取 `updated_at DESC LIMIT 1`（`:696-705`）。
  - `skillLoad`：`buildSkillLoad` 读 `market_ready_evidence` 最近一条（`:718-724`），兼容 `evidence.loadReport` 与现网顶层 `evidence.loaded/degraded/failures`（`:578-628`）；`failures/degraded` 条目只投影 `type/ref/version/status/code/message`（`redactLoadItem` `:562-576`）；`loaded` 条目投影 `type/ref/version/status/materialized/contentDigest/localPathNote`（`:596-610`），**不投影 `delivery`**；`errorCode` 取 `readyRow.error_code ?? evidence.error ?? report.errorCode`（`:616`）。
  - 契约：`docs/contracts/session-observability.md` §4/§4.1/§4.2。

---

## 3. UI DTO 数据源 / 字段消费清单

> 说明：「UI 展示/如何用（展示名）」列写的是页面上的字段/文案；`—` 表示该字段在响应中存在但当前页面未展示/未消费。行号均指基线 `adef7af`。

### 3.1 UI-A — 交付会话页（`DeliverySessionPages.tsx`）

| API 路径 | DTO 字段路径 | UI 是否展示/如何用（展示名） | 备注 |
|---|---|---|---|
| `GET /api/v1/market/dsh/resources?limit=100` | `items[].resourceId` | 资源下拉 option `value`；证据 `resourceId` | 真实 DTO 有；仅用于寻址 |
| 同上 | `items[].tenantId` | 下拉 option 文本 `· {tenantId}`；选中后自动填租户输入框 | 真实 DTO 有 |
| 同上 | `items[].displayName` | 下拉 option 文本（`displayName ?? resourceId`） | 真实 DTO 有；可能为 null |
| 同上 | `items[].runtimeInstanceId` | —（未展示） | DTO 有，UI 类型声明但未用；可用于关联 Assignment |
| 同上 | `items[].nodeId` | —（未展示） | DTO 有，UI 类型未声明 |
| 同上 | `items[].registrationStatus` | —（未展示） | DTO 有，UI 类型声明但未用 |
| 同上 | `items[].attestation.{digest,state,version,attestedAt,expiresAt}` | —（未展示） | DTO 有；UI 类型只声明 `attestation.state`；页面不消费 |
| 同上 | `items[].health` / `acceptNewTasks` / `capacity` | —（未展示） | DTO 有，UI 类型未声明 |
| 同上 | `items[].runtime` / `fleetTags` / `lastSeen` / `revision` / `legacyInstance` | —（未展示） | DTO 有，未消费 |
| `GET /api/v1/market/sessions?resourceId=…` | `items[].sessionId` | 列表 `<code>{sessionId}</code>`；选中会话键 | 真实 DTO 有 |
| 同上 | `items[].status` | `sessionDeliveryProjection` 徽标；待装载/就绪/降级/失败计数；交付投影 | 真实 DTO 有 |
| 同上 | `items[].tenantId` | 列表项 `{tenantId}` | 真实 DTO 有 |
| 同上 | `items[].manifestRef` | 列表 `manifest {shortDigest}`；详情提示 `manifest 引用` | 真实 DTO 有 |
| 同上 | `items[].expiresAt` | 列表 `formatDateTime(expiresAt)`；详情 `expiresAt` | 真实 DTO 有；null → `—` |
| 同上 | `items[].resourceId` | 列表 `resourceId {orMissing}`；交付链 `resourceId` | 真实 DTO 有 |
| 同上 | `items[].assignmentId` | 列表 `assignmentId {orMissing(item.assignmentId)}`（`…:325`） | **真实 DTO 无此字段** → 恒「未记录」（UI 类型为可选） |
| 同上 | `items[].failureCode/failureMessage/loadFailure/...` | LOAD_FAILED 列表项 `失败原因：{formatFailureReason}`（`:315,326`） | **真实 DTO 无失败字段** → 恒「未记录（原因未知）」 |
| 同上 | `nextCursor` | —（未使用；固定 `limit=100` 不分页） | DTO 有，UI 未消费 |
| `GET /api/v1/market/sessions/:id/manifest` | `manifest`（签名 SessionManifest 正文） | 详情「签名 Manifest 正文」`pre.json-view`（先 `redactManifestNonce`） | 真实 DTO 有；正文含 `lease.nonce` 被脱敏为「已下发（控制台不回显）」 |
| 同上 | `manifest.releaseId` | 交付链 `releaseId` | 真实正文有 → 显示 |
| 同上 | `manifest.releaseManifestId` | 交付链 `releaseManifestId` | 真实正文有 → 显示 |
| 同上 | `manifest.authorization.grantId` | 交付链 `grantId`（备选来源） | 真实正文有；主来源为 `session.grant.grantId` |
| 同上 | `manifest.resource.{resourceId,attestationDigest,runtimeVersion}` | 仅出现在 Manifest 原文折叠区；`resourceId` 作交付链备选 | 真实正文有；未单独字段化展示 |
| 同上 | `manifest.resolvedVersion.{releaseId,revision,digest,reason}` | 仅 Manifest 原文；`releaseId` 作交付链备选 | 真实正文有；无 artifact id |
| 同上 | `manifest.buildArtifactId` / `manifest.buildArtifact` / `manifest.releaseManifest.buildArtifactId` | 交付链 `buildArtifactId`（`sessionDeliveryEvidence` 候选路径） | **真实 SessionManifest 没有这些路径** → 恒「未记录」；UI 测试 fixture 曾 mock（`delivery-sessions.test.tsx:68,357`） |
| 同上 | `session.sessionId` / `tenantId` / `status` | 详情标题/投影字段/`sessionStatus`/`tenantId` | 真实 DTO 有 |
| 同上 | `session.sessionManifestDigest` | 详情 `sessionManifestDigest`（`shortDigest`） | 真实 DTO 有 |
| 同上 | `session.revocationEpoch` | 详情 `revocationEpoch` | 真实 DTO 有 |
| 同上 | `session.manifestStatus` | 标题旁 `StatusTag` / 详情 `manifestStatus` | 真实 DTO 有 |
| 同上 | `session.lease.{leaseId,sequence,status,issuedAt,expiresAt,renewAfter}` | 详情 `LEASE` 各字段（`sequence ?? '—'`） | 真实 DTO 有；`null` → `—` |
| 同上 | `session.lease.nonce` / `lease.nonce` | `nonce` 字段固定显示「已下发（控制台不回显）」或 `—`；Manifest 原文也脱敏 | 真实 DTO 有但禁止回显 |
| 同上 | `session.lease.{leaseGeneration,lastRenewedAt,renewalGraceUntil}` | —（UI 类型未声明/未展示） | DTO 有，UI 未消费 |
| 同上 | `session.grant.grantId` | Grant 绑定 `grantId`；交付链 `grantId` | 真实 DTO 有 |
| 同上 | `session.grant.status` | `grantStatus`（`orMissing` 回退） | 真实 DTO 有；UI 先尝试不存在的 `effectiveStatus`，最终回退 `status` |
| 同上 | `session.grant.expiresAt` | `grantExpiresAt`（`recordedDateTime`） | 真实 DTO 有；null → 「未记录」 |
| 同上 | `session.grant.effectiveStatus` / `grantEffectiveStatus` / `session.grantEffectiveStatus` | `grantStatus` 优先候选 | **真实 DTO 不返回**；UI 已回退 `grant.status`，不算缺失 |
| 同上 | `session.resource`（完整 `DshResourceSnapshot`） | 仅 `resourceText` 原文 JSON 截断 120 字符 | **真实 DTO 含 `attestationState/attestationExpiresAt/registrationStatus/runtimeVersion/attestationDigest/ownerUserId`，UI 未字段化消费** |
| 同上 | `session.assignmentId` / `releaseId` / `releaseManifestId` / `buildArtifactId` | 详情交付链/证据（可选） | **真实 DTO 不返回**；`releaseId/releaseManifestId` 由 `manifest` 正文补上，`assignmentId/buildArtifactId` 仍缺 |
| 同上 | `session.failureCode/...`、顶层 `failure.../error...` | LOAD_FAILED 详情「失败 code / 失败 message」与提示 | **真实 DTO 不返回** → 恒「未记录（原因未知）」 |
| 同上 | `serverTime` | 详情提示「服务端时间」 | 真实 DTO 有 |
| 同上 | `lease`（顶层副本） | 与 `session.lease` 互为回退 | 真实 DTO 有 |
| 同上 | `manifest` 中 `principal/roleId/roleRevision/entries/authorization` 其他字段 | 仅 Manifest 原文折叠区；`authorization` 仅取 `grantId` | 其余未单独字段化消费 |

### 3.2 UI-B — 列表页（`SessionObservabilityPage.tsx`）

| API 路径 | DTO 字段路径 | UI 是否展示/如何用（展示名） | 备注 |
|---|---|---|---|
| `GET /auth/me` | `defaultTenantId` / `tenantIds` | 初始化当前租户 | 缺失时回退租户成员列表 |
| `GET /auth/tenants` | `items[].{tenantId,name,code,isDefault}` | 租户下拉选项 | 成员列表不可用时退化为手填租户 |
| `GET /api/v1/tenants/:tenantId/sessions` | `items[].sessionId` | 表格列 `marketSessionId` | 真实 DTO 有 |
| 同上 | `items[].status` | 投影徽标 + 原始状态 `<code>`；待装载/失败计数 | 真实 DTO 有 |
| 同上 | `items[].role.{roleName,roleId,versionLabel}` | 表格列 `Role` | 真实 DTO 有；`role=null` 显示「未记录 ROLE_BASELINE_NOT_RECORDED」 |
| 同上 | `items[].release.{releaseId,status}` | 表格列 `Release` | 真实 DTO 有；`release=null` 显示「未记录 RELEASE_NOT_RECORDED」；`status=null` 显示「状态未记录」 |
| 同上 | `items[].node.{nodeId,resourceId,runtimeInstanceId}` | 表格列 `Node` | 真实 DTO 有；`node=null` 显示「未记录 NODE_BINDING_NOT_RECORDED」 |
| 同上 | `items[].taskCount` | 表格列 `Task 数`；指标 `Task 总数` | 真实 DTO 有；0 合法 |
| 同上 | `items[].createdAt` | 表格列 `创建时间` | null → `—` |
| 同上 | `items[].missing[]` | 表格列 `缺失`（数量 + title 列出 field:reason） | 真实 DTO 有；`0` 时显示 `—` |
| 同上 | `items[].lease.{leaseId,status,expiresAt}` | —（表格无租约列） | **DTO 有，UI 未消费** |
| 同上 | `items[].updatedAt` | —（表格未展示） | **DTO 有，UI 未消费** |
| 同上 | `nextCursor` | 「下一页 / 上一页 / 第一页」游标分页 | 真实 DTO 有 |
| 同上 | `ignoredFilters[]` | 提示「后端忽略了不支持的过滤参数」 | 真实 DTO 有（可选） |
| 同上 | `items[].missing[].reason`（列表缺失） | 页面对 role/release/node 缺失使用**硬编码** reason 文案 | 当前与后端一致；未动态读 `item.missing`（潜在漂移点，低） |

### 3.3 UI-B — 详情页（`SessionObservabilityPage.tsx`）

| API 路径（详情） | DTO 字段路径 | UI 是否展示/如何用（展示名） | 备注 |
|---|---|---|---|
| `/api/v1/tenants/:tenantId/sessions/:sessionId` | 顶层 `sessionId/tenantId/status/createdAt/updatedAt` | 标题、元信息、`会话状态`、`tenant`、`创建/更新` | 真实 DTO 有；时间 null → `—` |
| 同上 | `role.{roleId,roleName,rolePackageId,packageDigest,versionLabel}` | 基本信息 `RoleDefinition/RolePackage`；§1 各字段 | `packageDigest` 用 `shortDigest`（null → `—`）；其他 `orMissing` → 「未记录」 |
| 同上 | `release.{releaseId,contentDigest,status,artifactId,artifactDigest,compilerVersion,runtimeVersion}` | 基本信息 `Release`；§1 `releaseId/status/contentDigest/artifactId/artifactDigest/compilerVersion/runtimeVersion` | **`release.artifactId` 即 BuildArtifact id**，已展示；`artifactId` 命名非 `buildArtifactId` |
| 同上 | `assets.{assets[],dependencies[]}` | §2 AssetVersion 表 + Capability Plugin 依赖表 | `assets=null` → NullSection `ASSET_DEPENDENCIES_NOT_RECORDED`；`evaluationStatus` null → 「未记录」；`contentDigest` null → `—` |
| 同上 | `manifest.{sessionManifestId,digest,schemaVersion,status,signingKeyId,issuedAt,manifest}` | §3 字段 + 折叠 Manifest 原文 | `manifest=null` → NullSection `MANIFEST_NOT_RECORDED`；`manifest.manifest.entries[]` 仅在原文折叠区，未用于其它列 |
| 同上 | `authorization.{grantId,grantStatus,orgPositionId,allowedCapabilities,capabilityDigest,environmentConstraints,policyVersion,toolExecutionModes,dataFlowPolicy,decision,decisionMissingReason}` | §4 PDP 授权快照、能力分组、独立决策记录、折叠 JSON | 全部字段基本消费；`allowedCapabilities` 空数组显示「未声明」；`decision=null` → MissingNote `PDP_DECISION_NOT_RECORDED` |
| 同上 | `authorization.decision.{decision,reason,reasonCode,policyVersion,decidedAt,decisionId}` | §4 独立 PDP 决策记录（显示 `reason`，未显示 `reasonCode`） | **DTO 有 `reasonCode`（与 `reason` 同值），UI 未消费**（不影响展示） |
| 同上 | `node.{resourceId,nodeId,runtimeInstanceId,registrationStatus,attestationDigest}` | §5 `NodeSection` 字段 | `attestationDigest` 用 `shortDigest`（null → `—`）；缺失时 `resourceAvailabilityGaps` 生成 `ATTESTATION_NOT_RECORDED` gap |
| 同上 | `node.runtime.{runtimeVersion,observedArtifactId,observedDigest,status,acceptNewTasks,lastHeartbeat}` | §5 `runtime（runtime_instance observed）` | `node.runtime=null` 显示 hint；字段缺失 → 「未记录」/`—` |
| 同上 | `node.assignment.{assignmentId,state,desiredReleaseId,observedArtifactId,observedDigest,acceptNewTasks,lastHeartbeat}` | §5 `assignment（runtime_assignments）`：`assignmentId`、`state（Assigned，不是 Loaded）`、desired/observed、digest、acceptNewTasks、lastHeartbeat | **`assignmentId` 存在且已消费**；`node.assignment=null` → MissingNote `ASSIGNMENT_NOT_RECORDED`；非空但字段 null → 「未记录」/`—` |
| 同上 | `skillLoad.{status,errorCode,receivedAt,loaded[],degraded[],failures[],missingReason}` | §6 `skillLoad.status/errorCode/receivedAt/missingReason`、loaded 表、degraded/failures 表 | `failures/degraded` 显示 `type/ref/version/status/code` 与 `failureReasonText`（`code · message`）；`loaded[].delivery` 未投影（见 §4.4） |
| 同上 | `runtimeSession.{taskRunId,runtimeSessionRef,status,startedAt,endedAt,missingReason}` | §7 DSH Runtime Session 关联 | `runtimeSessionRef=null` → NullSection `RUNTIME_SESSION_NOT_RECORDED`；字段 null → 「未记录」/`—` |
| 同上 | `tasks[].{taskRunId,status,createdAt,updatedAt,leaseBinding,executionEvidence}` | §8 任务卡、执行摘要、错误、工具调用、最终输出 | `leaseBinding=null` → 「未记录」；`executionEvidence.available=false` → MissingNote `EXECUTION_EVENTS_NOT_RECORDED` |
| 同上 | `tasks[].executionEvidence.{source,available,reason,eventCount,counts,finalOutput,errors,toolCalls,truncated}` | §8 执行证据计数/错误/工具调用表/最终输出 | `reason` 仅在 available=false 时使用；`toolCalls[].success=null` → 「未记录」；`name/argsSummary/resultSummary` null → 「未记录」 |
| 同上 | `lifecycle[]` | §9 生命周期时间线 | 空数组显示 hint；`at=null` → `—`；有 `TIMELINE_PARTIAL` 时 MissingNote |
| 同上 | `traceability.{taskRunId,sessionId,releaseManifestId,releaseManifestDigest,sessionManifestId,manifestDigest,releaseId,releaseContentDigest,artifactId,artifactDigest,roleId,rolePackageId,rolePackageDigest,assetVersionIds,assetIds}` | 追溯链路步骤 + FieldGrid | `artifactId` 已作为 `Artifact` 步骤/`traceability.artifactId` 展示；`rolePackageDigest` DTO 有但 UI 未展示 |
| 同上 | `missing[]` | 缺失项表（field/reason/说明）及各处 MissingNote | 真实 DTO 有；未知 reason 显示「后端未提供该 reason 的说明」 |
| 同上 | `truncated`（详情顶层） | —（未展示；仅在任务数 ≥20 时显示「最多展示最近 20 条」派生文案） | **DTO 有，UI 未消费顶层布尔** |

---

## 4. 「未记录」/「—」/「未记录（原因未知）」逐项归因

### 4.1 归因口径

- **A — 数据源/DTO 缺该字段**：页面需要的字段在 DB 或其他已有 DTO 中存在，但当前页面调用的 DTO 不返回（或返回结构中没有该键）。
- **B — DTO 有但 UI 未消费**：响应已带该字段，页面未展示或只部分使用。
- **C — 契约本来不返回 / 记录确实不存在**：当前接口按契约不返回该字段，或 DB 中无记录（`null + missing`），UI 应保持「未记录/—」，不得推断或补默认值。

### 4.2 UI-A 逐项

| 位置 / 展示 | 触发条件 | DTO 现状 | 归因 | 建议 |
|---|---|---|---|---|
| 列表 `assignmentId 未记录`（`DeliverySessionPages.tsx:325`） | 始终（真实摘要无字段） | `/market/sessions` 摘要无 `assignmentId`；Manifest `session`/正文也无 | **A（DTO 缺）** | B 线在摘要或 Manifest 响应 `session` 增加 `assignmentId`（与 Observability 同源：`resource_id + roleId → runtime_assignments.id`）；或 UI-A 暂用 Observability 详情交叉读取（§6.1） |
| 详情/列表 LOAD_FAILED `失败 code/message 未记录` 与「未记录（原因未知）」（`:353-358,315,326`） | 会话 `LOAD_FAILED` 且响应无失败字段 | 摘要/Manifest 响应无失败字段；Observability 详情有 `skillLoad.failures/degraded/errorCode`（但 UI-A 不调用） | **A（UI-A 数据源路径缺）** | B 线给摘要增加 `loadFailure` 摘要，或 UI-A 跨读 Observability 详情/租户列表；Observability 不必新增顶层 failure reason |
| 交付链 `buildArtifactId 未记录`（`:399`） | 始终（真实 DTO 无字段） | Manifest 正文无 artifactId；摘要无；Observability detail 有 `release.artifactId`/`traceability.artifactId` | **A（DTO 缺）** | B 线在摘要/Manifest 响应 `session` 增加 `buildArtifactId`（建议与 `artifactId` 统一命名/别名）；不要改签名 Manifest 正文除非契约评审通过 |
| 交付链 `assignmentId 未记录`（`:394`） | 始终 | 同列表 assignmentId | **A（DTO 缺）** | 同上；不要客户端从 `/runtime-assignments` 自行推断 |
| Grant 绑定 `grantExpiresAt 未记录`（`:387`） | `session.grant.expiresAt=null`（如 Grant 被撤销/过期兜底分支 `GRANT_REVOKED/EXPIRED` 设 null，或 DB 为空） | DTO 字段存在但值为 null | **C（数据缺失）** | 保持未记录 |
| Grant 绑定 `resource 未记录`（`:388`） | `session.resource=null`（资源缺失/跨租户快照取不到） | DTO 返回 `resource: resource ?? null` | **C（数据缺失）** | 保持未记录；可补充原因提示 |
| Grant 绑定 `grantEffectiveStatus 未记录`（`:386`） | `grant=null` 或 `grantId` 无法解析 | DTO 无 `effectiveStatus`，但正常返回 `grant.status`；UI 已回退 | **C（可接受回退）**；字段命名需对齐 | 保持当前回退；B 线若要区分 effective/status 再补 |
| `LEASE sequence —`（`:375`） | `lease.sequence` 为 null（正常必有） | DTO 字段存在，值 null | **C（数据缺失）** | 保持 `—` |
| `LEASE nonce —`（`:376`） | nonce 不存在时显示 `—`；存在时显示「已下发（控制台不回显）」 | DTO 有 nonce，但 UI 有意不回显 | **C（有意脱敏）** | 保持 |
| 列表/详情 `expiresAt —`（`:323,367`） | `expiresAt=null`（会话不过期或数据缺失） | DTO 字段存在，值 null | **C（数据缺失）** | 保持 `—` |
| 详情提示 `manifest 引用 —`（`:340`） | `activeSummary=null`（如直接刷新 Manifest 或列表摘要暂不可用） | 摘要 `manifestRef` 存在但此时无摘要；Manifest 响应不返回 `manifestRef` | **C（UI 回退占位）** | 可由 `sessionId` 拼接已知路径，或保持 `—`；不影响字段归因 |

### 4.3 UI-B 逐项

| 位置 / 展示 | 触发条件 | DTO 现状 | 归因 | 建议 |
|---|---|---|---|---|
| 列表指标 `Loaded/Ready：未记录`（`:792`） | 始终硬编码 | 列表 DTO 无 `skillLoad`/loadReport（契约 §3 也不含） | **C（契约不返回）** | 保持未记录；若 139 后想显示列表 Loaded 统计，需 B 线先设计列表摘要（P2 增强，非缺陷） |
| 列表 Role/Release/Node `未记录 + 固定 reason`（`:856-858`） | 对应对象为 null | DTO 返回 `role/release/node: null` + `missing[{field,reason}]` | **C（数据缺失，正确保持未记录）** | UI 固定 reason 码与后端当前一致；建议后续改为从 `item.missing` 取 reason（防漂移） |
| 列表 Release `状态未记录`（`:857`） | `release.status=null` | DTO `release.status: null` | **C（数据缺失）** | 保持 |
| 列表 缺失列 `—`（`:861`） | `item.missing.length === 0` | 无缺失项 | **C（非数据缺失占位）** | 保持（语义是「0 项缺失」） |
| 详情投影标签 `未记录`（`types/sessionObservability.ts:469-498`；`SessionObservabilityPage.tsx:131-135`） | 无 loadReport（`skillLoad.loaded+degraded+failures === 0`）或报告无可判定结果 | DTO 返回空数组 + `missingReason=READY_EVIDENCE_NOT_RECORDED`（无 Ready 证据时）或确实无 loaded 结果 | **C（契约/证据缺失；正确不伪造 Ready）** | 保持；这是 P11 核心口径 |
| 基本信息 `RoleDefinition/RolePackage/Release/Node/Runtime Profile/Task 未记录`（`:553-558`） | 对应对象/字段为空 | DTO 字段存在但 null/空数组；`missing[]` 给 reason | **C（数据缺失）** | 保持 |
| §1 `roleName/rolePackageId/versionLabel 未记录`、`packageDigest —`（`:563-566`） | 字段 null | DTO 字段存在但 null | **C（数据缺失）** | 保持 |
| §1 `artifactId/compilerVersion/runtimeVersion 未记录`、`contentDigest/artifactDigest —`（`:569-573`） | 字段 null | DTO 字段存在但 null | **C（数据缺失）** | 保持；`artifactId` 无值时显示未记录正确 |
| §2 `assets=null → ASSET_DEPENDENCIES_NOT_RECORDED`；`evaluationStatus 未记录`；`contentDigest —`（`:219-220,578-580`） | 无 role_package_assets / manifest entries；字段 null | DTO 返回 null 或字段 null | **C（数据缺失）** | 保持 |
| §3 `manifest=null → MANIFEST_NOT_RECORDED`；各字段未记录/`digest —`/`issuedAt —`（`:584-597`） | 无 manifest 行或字段 null | DTO 返回 null 或字段 null | **C（数据缺失）** | 保持 |
| §4 `authorization=null → MANIFEST_NOT_RECORDED`；`grantId/grantStatus/orgPositionId/policyVersion/toolExecutionModes/decision 未记录`；`capabilityDigest —`；`decision` 各字段未记录；`决策缺失`（`:601-625`） | 无授权快照/无决策行/字段 null | DTO 返回 null/空数组 + `missing` 或 `decisionMissingReason` | **C（数据缺失）** | 保持；`reasonCode` 同值别名不需要 UI 展示 |
| §4 能力分组空数组 `未声明`（`:196-202`） | `allowedCapabilities.*` 为空 | DTO 返回空数组 | **C（契约语义：空即未声明）** | 保持（不是「未记录」） |
| §5 `node=null → NODE_BINDING_NOT_RECORDED`；`resourceId/nodeId/runtimeInstanceId/registrationStatus 未记录`；`attestationDigest —`（`:387-395,629-631`） | 无节点绑定或字段 null | DTO 返回 null 或字段 null | **C（数据缺失）** | 保持；`attestationDigest` null 时额外有 `ATTESTATION_NOT_RECORDED` gap（`:520-522`） |
| §5 **attestation 有效性/过期/状态**（当前无字段可显示） | DTO 根本没有 `state/expiresAt/valid` | Observability 详情只返回 `attestationDigest` | **A（真缺口，P1）** | B 线在详情增加 `node.attestation.{digest,state,expiresAt,attestedAt,version}`；数据源已在 `flt_dsh_resource` / FLT DTO |
| §5 `runtime=null → hint`；runtime 字段未记录/`—`（`:397-404`） | 无 `runtime_instance` 行或字段 null | DTO 返回 null 或字段 null | **C（数据缺失）** | 保持（不推断在线状态） |
| §5 `assignment=null → ASSIGNMENT_NOT_RECORDED`；字段 null → 未记录/`—`（`:405-413`） | 无匹配 `runtime_assignments`（按 `runtime_instance_id + role_id`）或字段 null | DTO 返回 null + reason；存在时返回 `assignmentId` 等 | **C（数据缺失）**；`assignmentId` 字段本身存在且已消费 | 保持；若 139 夹具未建 assignment 会看到此未记录，需补 fixture 覆盖 |
| §6 `skillLoad.status/errorCode 未记录`、`receivedAt —`、`missingReason —`（`:271-277`） | 无 Ready 证据或字段 null | DTO 返回 null/空数组 + `READY_EVIDENCE_NOT_RECORDED` | **C（数据缺失）** | 保持 |
| §6 `loaded[].type/ref/version/status 未记录`、`contentDigest —`（`:281-293`） | 条目字段 null | DTO 字段存在但 null | **C（数据缺失）** | 保持 |
| §6 `loaded[].delivery 列恒为未记录`（`:281,287,310-313`） | 始终（`item.delivery` 未被 DTO 投影） | `buildSkillLoad` 不返回 `delivery`（`session-observability.ts:596-610`）；但详情同响应 `manifest.manifest.entries[].delivery` 存在（`session-observability.ts:1132-1142`），且契约 §4 未定义 `skillLoad.loaded[].delivery` | **A/B 混合**：`skillLoad` 条目缺字段（A），但可用同响应 `manifest.entries` 前端交叉匹配（B） | 低优先：B 线在 `loaded[]` 投影 `delivery`（P2），或 UI 用 `type/ref/version` 匹配 `manifest.entries[].delivery`；在此之前保持未记录 |
| §6 `failures[].code 未记录`、`failureReasonText` 某侧未记录（`types/sessionObservability.ts:409-414`） | 条目 `code/message` 为 null | DTO 字段存在但 null（来自 `evidence.failures/degraded` 原始条目） | **C（数据缺失）** | 保持 |
| §6 无装载报告 hint（`:278`） | `loaded+degraded+failures === 0` | DTO 空数组 + `missingReason` | **C（证据缺失/契约）** | 保持 |
| §7 `runtimeSessionRef=null → RUNTIME_SESSION_NOT_RECORDED`；字段未记录/`—`（`:639-647`） | 无显式 runtime session 列 | DTO 返回 null + reason 或字段 null | **C（数据缺失/历史未上报）** | 保持（不从 events.sessionId 推断） |
| §8 `tasks=[] → TASK_NOT_RECORDED`；`leaseBinding 未记录`；`status 未记录`；时间 `—`（`:320-329,650-657`） | 无绑定任务或字段 null | DTO 返回空数组 + reason 或字段 null | **C（数据缺失）** | 保持 |
| §8 `executionEvidence.available=false → EXECUTION_EVENTS_NOT_RECORDED`；`toolCall.success=null → 未记录`；`name/argsSummary/resultSummary 未记录`；`finalOutput.messageId 未记录`（`:334-384`） | 无 result.events 或条目字段 null | DTO 字段存在但 null/`available=false` + reason | **C（数据缺失）** | 保持 |
| §9 `lifecycle[]` 空 hint；`at —`；`TIMELINE_PARTIAL`（`:660-665`） | 无段/时间 null/缺段 | DTO 空数组或字段 null + reason | **C（数据缺失/不完整）** | 保持 |
| 追溯链路步骤 `未记录`；FieldGrid 未记录/`—`（`:427-456`） | `traceability` 对应值为 null/空数组 | DTO 字段存在但 null/空数组 | **C（数据缺失）** | 保持；`rolePackageDigest` 未展示属未消费（§4.4） |
| 缺失项表未知 reason 显示「后端未提供该 reason 的说明」/无 reason 显示「未记录原因」（`types/sessionObservability.ts:309-312`） | 后端返回新 reason 或空 reason | DTO `missing[]` 原因不在前端枚举 | **C（前端枚举滞后，可扩展）** | 保持不伪造；新增 reason 时补 `MISSING_REASON_LABELS` 并同步契约 |

### 4.4 「DTO 有但 UI 未消费」清单（不一定表现为「未记录」）

| 页面 | DTO 字段 | 现状 | 建议 |
|---|---|---|---|
| UI-A | `/market/dsh/resources` 的 `registrationStatus`、`attestation.{state,expiresAt,digest,version,attestedAt}`、`health`、`acceptNewTasks`、`runtimeInstanceId`、`capacity` | 只在资源下拉用 `resourceId/tenantId/displayName` | **可直接消费（不改后端）**：在资源下拉/提示展示注册/attestation/健康状态，或据此过滤不可用资源 |
| UI-A | Manifest 响应 `session.resource` 的 `attestationState/attestationExpiresAt/attestationDigest/registrationStatus/runtimeVersion/ownerUserId` | 只以 `JSON.stringify(...).slice(0,120)` 原样截断展示 | **可直接消费（不改后端）**：在交付页展示资源门禁/attestation 状态与到期时间；注意区分「会话快照」与当前资源状态 |
| UI-A | Manifest 响应 `session.lease.{leaseGeneration,lastRenewedAt,renewalGraceUntil}`、顶层 `lease` 同字段 | 未展示 | 可选消费（运行排查看是否需要） |
| UI-A | `/market/sessions` `nextCursor` | 未使用（固定 limit=100） | 低优先；会话多时补分页 |
| UI-A | Manifest 正文 `principal/entries/authorization` 等 | 仅原文折叠展示 | 按需字段化；当前只读证据足够 |
| UI-B 列表 | `items[].lease.{leaseId,status,expiresAt}`、`items[].updatedAt` | 表格未展示 | 可直接消费（不改后端）：列表增加租约/更新时间列或详情提示 |
| UI-B 列表 | `items[].missing[].reason` | 缺失列用硬编码 reason 码 | 改为动态读取 `item.missing`（防枚举/文案漂移） |
| UI-B 详情 | 顶层 `truncated` | 未展示（仅用 `tasks.length >= 20` 文案） | 可直接消费：任务截断时显示 `truncated=true` 提示 |
| UI-B 详情 | `authorization.decision.reasonCode` | 未展示（显示同值 `reason`） | 不需要改；若以后 `reason` 废弃再用 `reasonCode` |
| UI-B 详情 | `traceability.rolePackageDigest` | 未展示 | 可选补展示 |
| UI-B 详情 | `manifest.manifest.entries[].delivery` | 未用于 `skillLoad.loaded` 的 `delivery` 列 | 可直接前端匹配（按 `type/ref/version`）或等 B 线在 `loaded[]` 投影 |
| UI-B 详情 | `skillLoad.errorCode` | 已展示在 §6 inline status，但失败原因表只列 failures/degraded；校验失败（failures 为空）时未在失败表突出 | 可直接改进文案/放置在失败态区域（不改后端） |

---

## 5. B 线初步评估逐条核对（当前主线 `adef7af`）

| B 线初步评估项 | 当前主线代码事实 | 核对结论 | 建议优先级 |
|---|---|---|---|
| `assignmentId`：Observability 详情 `node.assignment.assignmentId` 是否存在；UI-A 是否消费；UI-A 摘要是否有；是否需 DTO 增加/可从现有字段关联 | Observability 详情 `loadAssignment` 按 `(runtime_instance_id, roleId)` 取最近 Assignment，`buildNode` 返回 `assignment.assignmentId`（`session-observability.ts:696-705,910-920`）；UI-B 已展示（`SessionObservabilityPage.tsx:407`）。UI-A 读 `/market/sessions` 摘要（无 assignmentId）与 Manifest 响应/正文（无 assignmentId），所以 UI-A 恒「未记录」。现有可关联路径：资源列表给 `runtimeInstanceId`，Manifest 正文给 `roleId`，可查 `GET /api/v1/runtime-assignments?runtimeInstanceId=…&roleId=…`（`fleet-v1.ts:1248-1269`），但这是客户端二次关联且依赖额外权限/调用 | **Observability 已存在且 UI-B 已消费；UI-A 属 DTO 缺（P1）**。需要 B 线在 `/market/sessions` 摘要或 Manifest 响应 `session` 增加 `assignmentId`（同源查询）；不建议 UI 自行推断关联 | **P1 可选（B 线 140 结论：UI-B 消费现有，UI-A 若产品需展示再评估/一次契约变更）** |
| `buildArtifactId`：Observability `artifactId` 是否存在/命名；UI-A manifest 是否有对应（如 `artifact_release_pointer`/artifact id） | Observability 详情：`release.artifactId` = `build_artifact.id`（`ba.id` 回退 `pr.artifact_id`，`session-observability.ts:668-680,1045-1059`）；`traceability.artifactId` 同值（`:1110`）；UI-B 在 §1 与 TraceChain 已展示（`SessionObservabilityPage.tsx:434,571`）。UI-A：SessionManifest 正文只有 `releaseId/releaseManifestId/releaseManifestDigest/resolvedVersion`，没有 `artifactId/buildArtifactId`（`session-manifest.ts:725-754`）；Manifest 响应 `session` 也没有；`sessionDeliveryEvidence` 的所有候选路径均不命中（见 §2.1.4）；UI 单测 mock 的 `manifest.buildArtifactId` 不是真实 DTO | **Observability 存在但命名为 `artifactId`（即 BuildArtifact id）；UI-A 缺（P1）**。B 线在摘要/Manifest 响应 `session` 增加 `buildArtifactId`（或统一命名为 `artifactId` 并提供兼容别名）；不改签名 Manifest 正文更安全（避免签名/digest 影响） | **P1 可选（B 线 140 结论：UI-B 消费现有 artifact 字段；UI-A 若产品需展示再评估/一次契约变更）** |
| 失败原因：`skillLoad.failures/degraded` 现有 `code/message` 是否足够；是否真需要顶层 failure reason | Observability 详情：`skillLoad.failures/degraded` 条目有 `code/message`（`redactLoadItem` `session-observability.ts:562-576`）；E-03 校验失败会写 `market_ready_evidence` 的 `status/error_code/steps/evidence` 并把会话置 `LOAD_FAILED`（`session-store.ts:615-639`），`buildSkillLoad` 暴露 `status/errorCode` 与 `missingReason`（`session-observability.ts:615-627`）；UI-B 展示 `status/errorCode`、`failures/degraded` 的 `code · message`（`SessionObservabilityPage.tsx:271-306`）。UI-A 的摘要/Manifest DTO 则完全没有失败字段，LOAD_FAILED 恒「未记录（原因未知）」 | **对 Observability 详情：现有字段足够，不需要新增顶层 failure reason**（避免与 `skillLoad` 重复/漂移）；可选让 UI-B 在 `failures` 为空时把 `skillLoad.errorCode` 标为失败原因。**对 UI-A：需要失败摘要（P1）**——要么 B 线在 `/market/sessions` 摘要/Manifest 响应增加 additive `loadFailure`（推荐），要么 UI-A 跨读 Observability 详情（未改后端但增加请求/权限耦合） | Observability **不需要**；UI-A 摘要 **P1 可选（产品需展示时另开一次契约变更）** |
| `attestation`：只有 `attestationDigest`、无 `state/expiry/valid` → 确认是否真缺口 | Observability `loadNode` 只选 `attestation_digest`（`session-observability.ts:682-694`），`buildNode` 只返回 `attestationDigest`（`:887-922`）；UI-B 只展示 digest 与缺失 gap（`SessionObservabilityPage.tsx:394`、`types/sessionObservability.ts:520-522`），无法判断过期/无效（digest 非空但 `EXPIRED_TIMELINESS`/`INVALID_SECURITY` 也会被当成「有记录」）。数据源存在：`flt_dsh_resource` 有 `attestation_state/attestation_expires_at/attested_at/version`（`migration-v31-flt-dsh-resource.sql:20-24`）；FLT DTO `GET /market/dsh/resources` 返回 `attestation.{state,expiresAt,version,attestedAt}`，详情返回 `registration.attestationState/attestationExpiresAt`，`/attestation` 返回 `remainingSeconds/nextDueAt`（`flt-dsh-resource.ts:542-599,1801-1906`）。另：UI-A 的 Manifest 响应 `session.resource` 已含 `attestationState/attestationExpiresAt`，只是 UI-A 未消费 | **确认为真缺口（P1）**，精确范围是 **Observability 详情 DTO**：缺少状态/有效期/是否有效。建议 B 线在 `node` 增加 `attestation` 投影（状态与过期时间按 FLT 同一口径计算，避免前端复写 TTL 规则），并让 `resourceAvailabilityGaps` 使用状态而非只看 digest；需明确展示的是当前 `flt_dsh_resource` 证明还是会话创建时 pin 的 `market_session.attestation_digest`（两者可能不同） | **P1**（建议与 Session/Observability DTO 一次统一设计） |
| 深链证据：无 assignment/build artifact 深链路由 | UI-A 的「查看 Grant/Release/BuildArtifact/DSHResource/Assignment（只读）」只调用 `onNavigate(target)` 切换 `PlatformView`（`DeliverySessionPages.tsx:190-193,402-406`），不携带 ID；`PlatformPage` 仅对资产详情有 `focusedAssetId`（`PlatformPage.tsx:38-101`）；`BuildsPage/ReleasesPage/DshResourcesPage/AssignmentsPage` 不接收目标 ID（分别见 `RoleReleasePages.tsx`、`DshResourcePages.tsx`、`GovernanceChainPages.tsx`）。UI-B 追溯链路目前只有文本/短摘要，无深链按钮 | **确认 P2，不阻塞**。需要跨页路由/选中态设计（URL query 或 view+id 导航），另立 UI 卡；当前仅切换视图不伪造深链 | **P2** |

---

## 6. A/C 建议

### 6.1 直接让 UI 消费现有字段（不改后端，不改契约）

| 建议 | 页面/文件 | 现有字段 | 价值 | 风险/备注 |
|---|---|---|---|---|
| 交付页展示资源 attestation/registration/health | UI-A `DeliverySessionPages.tsx` | `/market/dsh/resources` 的 `attestation.{state,expiresAt}`、`registrationStatus`、`health`；Manifest `session.resource.attestationState/attestationExpiresAt/registrationStatus/runtimeVersion` | 交付会话页能看出「资源是否可用/证明是否过期」，不再只显示「未记录」或盲跳 | 需区分会话快照 `session.resource` 与当前资源列表状态；展示优先级由 UI 设计确认 |
| 交付页资源下拉过滤/提示 | UI-A | `registrationStatus`、`attestation.state`、`health`、`acceptNewTasks` | 选资源时提示不可用/过期，不伪造可创建 | 只读提示，不新增后端写接口 |
| 交付页失败态补 `errorCode` 展示（若跨读 Observability 详情） | UI-A | Observability `skillLoad.errorCode` / `failures` | 覆盖 E-03 校验失败（failures 为空） | 跨 DTO 请求需 tenant/权限；先确认 §6.2 的 `/market/sessions` 身份方案 |
| UI-B 失败区突出 `skillLoad.errorCode` | UI-B `SessionObservabilityPage.tsx` §6 | `skillLoad.status`、`errorCode`、`failures/degraded` | `failures` 为空但 `errorCode` 存在时，明确是失败原因，不让人误以为「无原因」 | 不改字段；文案由 UI 确认 |
| UI-B 列表补租约/更新时间或详情提示 | UI-B | 列表 `lease.*`、`updatedAt` | 充分利用现有列表 DTO | 可选；避免表过宽 |
| UI-B 列表缺失 reason 动态读取 | UI-B | `item.missing[{field,reason}]` | 避免硬编码 reason 与后端契约漂移 | 保持理由展示一致 |
| UI-B `loaded[].delivery` 交叉匹配 | UI-B | `manifest.manifest.entries[].delivery` 按 `type/ref/version` 匹配 `skillLoad.loaded[]` | 消除该列恒「未记录」 | 可选（先确认语义：以签名 Manifest entries 为准）；或等 B 线投影 |
| 更新 UI 单测夹具为真实 DTO 形状 | UI-A `delivery-sessions.test.tsx`、UI-B 测试 | 去掉不存在的 `manifest.buildArtifactId`/`summary.assignmentId` 假设（保留候选字段单测但标明非当前 DTO） | 防止「单测绿但真接口未记录」误判 | 纯测试改动；归 A/C 后续 UI 卡 |

### 6.2 需要 B 线统一 DTO 设计（建议一次契约变更，additive）

| 设计项 | 接口 | 建议字段/语义 | 优先级 | 备注 |
|---|---|---|---|---|
| 交付链 ID 统一 | `GET /api/v1/market/sessions` 摘要 + E-02 Manifest 响应 `session` | `assignmentId`、`buildArtifactId`（建议与 Observability 的 `artifactId` 统一命名或提供别名）；来源：`runtime_assignments`（按 `runtime_instance_id + roleId`，与 OBS 同查询）、`package_release.artifact_id → build_artifact.id` | P1 可选（产品需展示时；B 线 140 结论） | 不改签名 Manifest 正文，避免 digest/签名兼容风险；如需在正文增加，走契约评审与版本兼容；不盲目加字段，一次契约变更 |
| UI-A 失败摘要 | `/market/sessions` 摘要 + Manifest 响应 `session` | `loadFailure: { code, message, status, errorCode }` 或等价只读摘要，来源最近 `market_ready_evidence`（与 OBS `skillLoad` 同源） | P1 可选（产品需展示时；B 线 140 结论另开一次契约变更） | 不在 Observability 顶层重复；若 UI-A 选择跨读 Observability 详情，则可暂缓摘要字段，但需统一决策 |
| attestation 健康 | Observability 详情 `node` | 增加 `node.attestation: { digest, state, expiresAt, attestedAt, version }`（或与 FLT 同形对象）；缺失时 `null + reason`（如 `ATTESTATION_NOT_RECORDED`）；明确当前资源证明 vs 会话 pin digest | P1 | 复用 FLT `computeAttestationState` 口径/策略版本；UI-B 用它更新 `resourceAvailabilityGaps` 与展示 |
| 统一命名 `artifactId` vs `buildArtifactId` | Observability 详情 + 会话摘要 | 若保留 Observability `artifactId`，建议会话摘要也用同名并加 `buildArtifactId` 兼容别名；或反向加 `buildArtifactId` 并保留旧键 | P1（随上一并） | 一次变更说明字段来源与兼容期 |
| `skillLoad.loaded[].delivery` | Observability 详情 | 是否投影 `delivery`（来自 `manifest.entries` 或 evidence.loaded）；如不投影，契约明确「UI 可匹配 manifest.entries」 | P2 | 当前 UI 显示「未记录」属于可用但可提升；不阻塞 |
| `/market/sessions` 人类只读语义 | `session-api.ts` GET `/market/sessions` / Manifest | 现状 route-security 登记为 human + `requireAction`，但 handler 拒绝 human（`NODE_IDENTITY_REQUIRED`）；Manifest humanRead 依赖 `hasAction`（admin/显式权限）。需 B 线/架构明确：A. 允许人类 `mkt.session.read` 读该摘要；B. 保持节点/服务发现专用，UI-A 改用租户 Observability 端点；C. 其它。并把结论写进契约 | 139/上线前 P1 风险（非 UI 验收阻断） | 139 联调前必须先落身份方案，否则 UI-A 真实后端 smoke 只能依赖 `AUTH_DISABLED=true` lab 模式 |
| `failureReason` 顶层 | Observability 详情 | **不新增**（保留 `skillLoad.*` 为唯一失败事实源）；如未来跨页需要统一摘要，定义 additive `loadFailure` 投影并注明「非第二事实源」 | — | 避免重复字段 |

### 6.3 P11-139 联调所需环境 / 夹具清单（lab/integration，非生产）

> 建议时间：**2026-12-16 白天**，或 **2026-12-15 19:00 后**（lab/integration；不碰生产）。以下均为实验室/集成环境，不构成生产验收。

#### 环境

- 基线：包含本 docs 提交后的最新主线（`11b6d76` 起；B 线文档见 `docs/ops/p11-dto-field-map-20261215.md`、`docs/ops/p11-backend-smoke-fixtures-20261216.md`）；隔离 worktree。
- 与 B 线夹具文档对齐：标识建议沿用 `p11-backend-smoke-fixtures-20261216.md` §1（`tenant-a`、`node.win.1`、`dsh.win.1`、`dshres.tenant-a.node.win.1.dsh.win.1`）；**但须先修正 §1.4 列出的 3 处口径**（UI-A Manifest wire shape、认证开启时 admin human 调 `/market/sessions` 的 403、F2 以 `errorCode` 或 `failures` 任一为准）。
- 路径：使用 **ASCII 路径**（避开中文用户名/路径导致 embedded-postgres `initdb` 编码失败，参见 `.tasks/in-progress/P11-UI-A/evidence.md` §3）；或使用仓库既有 self-hosted Linux runner / Linux 容器。
- 运行时：Node `>=20`（现有证据用 Node v24.19.0）；`governance` 与 `console` 各自 `npm ci`；Chrome/Chromium 可用于无头 E2E。
- 数据库：隔离 PostgreSQL（embedded-postgres 或 Docker 临时库，端口独立，如 55434；跑全量迁移到当前版本）；**不连接已有库/生产**。
- 服务：`governance`（lab 端口，如 3000，`AUTH_DISABLED=true` 或测试身份配置）；`console` Vite dev（`GOVERNANCE_API_URL` 指向 lab 治理面）。
- 身份/认证（两档，至少跑主档，能跑则补认证档）：
  1. **功能档（推荐先跑）**：`AUTH_DISABLED=true`（与 `governance/scripts/test-ui-runtime.mjs:86` 一致）；租户 `tenant-a`；能覆盖 UI-A/UI-B 读路径与交付投影。注意即使 `AUTH_DISABLED=true`，`/market/sessions` 仍走资源门禁（需要 `flt_dsh_resource` 已注册且 attestation 有效），不是「无条件 200」。
  2. **认证档（负向/身份验证）**：开启认证，使用测试人类身份（JWT/JWKS 或现有测试夹具）+ 租户成员/角色/权限；准备节点/服务身份用于 `/market/sessions` 的人类拒绝验证；验证 401/403/跨租户 404。若浏览器登录流程不便，可仅做 API 级负向 smoke，并在证据中标注浏览器 E2E 登录范围。
  3. **必须记录**：认证档下 `GET /api/v1/market/sessions` 的 human 调用结果（当前代码预期 403 `NODE_IDENTITY_REQUIRED`）以及 `/manifest` 的 human 调用结果（取决于角色 `admin`/权限）；这决定 UI-A 联调是「lab 功能档通过」还是「待 B 线补人类读契约」。
- 浏览器：无头 Chrome + CDP 脚本（可复用 `console/scripts/validate-ui.mjs` 的方式）；当前 `validate-ui.mjs` 的运行中心清单只有 `交付会话`（`delivery-sessions`），**未包含 `sessions`（会话可观测性）**；139 需补充 `sessions` 的真实页面检查或独立浏览器脚本（`SessionObservabilityPage` 不在现有 21 视图清单中）。
- 证据与脱敏：截图/日志/JSON 响应留存，但**不落库令牌、cookie、lease nonce、私钥**；所有夹具数据标明 TEST FIXTURE；不称生产验收。

#### 夹具（通过真实 API 创建，非 mock；脚本如 `governance/scripts/ui-fixture.mjs` 可复用思路）

| 夹具 | 最小内容 | 覆盖场景 |
|---|---|---|
| 租户/身份 | `tenant-a`、`tenant-b`；租户成员/管理员账号；资源 owner（E-01 要求资源 owner 与申请人一致） | UI-B 租户切换；跨租户 403/404；UI-A 资源归属 |
| 资产/发布链 | RoleDefinition → RolePackage → BuildArtifact（记录 `build_artifact.id`）→ PackageRelease（已审批/ACTIVE）→ ReleaseManifest（ACTIVE，含 artifactId）；Grant ACTIVE 绑定 release/岗位/能力 | 两个页面完整 9 类信息；`release.artifactId`；UI-A `releaseId/releaseManifestId`；失败态/降级态对照 |
| DSHResource | `flt_dsh_resource` 已注册（`REGISTERED`）+ `attestation` 有效且未过期（`attestation_state=VALID`、`attestation_expires_at` 未来）；`runtime_instance`；`runtime_assignments` 一条匹配该 `runtime_instance_id + roleId` | UI-A 资源下拉/会话列表；UI-B `node.assignment.assignmentId`；投影/门禁 |
| 第二资源（负向） | 另一资源 attestation 过期/无效或未注册（或注册后置过期） | UI-B attestation gap 现状（仅有 digest 无状态）；UI-A 资源门禁拒绝/提示（如 UI 消费 attestation） |
| 会话 S1（待装载） | E-01 创建后状态 `MANIFEST_READY`（未 Ready）；抓取一次 Manifest 可进入 `LOADING`（节点身份取 Manifest 时） | 投影 Assigned/待装载；非 Ready 不计 Loaded |
| 会话 S2（READY/有报告） | E-03 提交合法 Ready 证据，`evidence.loaded` 覆盖 mandatory 条目且无 failures/degraded；状态 `READY` | UI-B 绿色 Loaded 仅由 `skillLoad.loaded` 支撑；UI-A READY 投影 |
| 会话 S3（降级） | E-03 `DEGRADED_READY`（可选/allowDegradedReady 默认 true，见 `session-api.ts:374-377`） | UI-B `degraded` 表 + 降级投影（非绿色） |
| 会话 S4（失败） | E-03 提交非法证据（如错误 nonce/manifestDigest/缺 mandatory）→ `market_ready_evidence.status=FAILED` + `error_code`，会话 `LOAD_FAILED` | UI-B 失败态 `code/message`/`errorCode`；UI-A 当前「未记录（原因未知）」→ 记录修复前/后表现 |
| 会话 S5（READY 无装载报告） | 可用 DB 测试夹具把会话置 READY 但无有效 loaded/degraded/failures（标 TEST FIXTURE，不经产品 API 伪造写） | UI-B「状态 READY 但无 loadReport → 未记录，不显示绿色」 |
| 会话 S6（无 Assignment） | 资源无匹配 `runtime_assignments` 的会话 | UI-B `ASSIGNMENT_NOT_RECORDED`；UI-A assignmentId 未记录 |
| 会话 S7（跨租户） | `tenant-b` 下的会话 | UI-B 跨租户列表不出现；直接详情 404；UI-A 按资源/租户隔离 |
| Task/执行证据 | 至少一条 `task_run`（`session_id` 绑定）+ `result.events`（assistant/tool）+ `task_run_lease_binding`；有 `runtime_session_*` 列值（可选）；另备无任务/无事件会话 | UI-B §7/§8/§9、执行证据摘要与缺失 reason；UI-B 任务计数 |
| 失败/LoadFailed 资源门禁案例 | 会话创建/Manifest/Ready 资源门禁拒绝（PENDING/SUSPENDED/expired attestation） | UI 错误态文案与 HTTP/code 透出（不伪造数据） |

#### 联调 smoke 检查项（对应 B 线验收条件）

1. **交付投影**：UI-A/UI-B 均能区分 `MANIFEST_READY/LOADING/SESSION_CREATING`（待装载）与 `READY`（已装载）；`DEGRADED_READY` 明示降级；`LOAD_FAILED` 标明失败；`session.status=READY` 且无 `skillLoad` 时 UI-B 显示「未记录」而非绿色。
2. **真实装载报告**：UI-B 详情 `skillLoad.loaded/degraded/failures` 来自真实 `market_ready_evidence`（非 mock）；UI-B Loaded 计数/徽标只在该报告支撑时出现。
3. **失败态**：S4 下 UI-B 显示真实 `code/message` 或 `errorCode`（证据中记录页面实际文案）；UI-A 记录当前「未记录（原因未知）」以及 B 线补字段/跨读后的表现（若有）。
4. **租户/资源约束**：跨租户 UI-B 403/404；资源门禁拒绝 403；`/market/sessions` human 身份结果（认证档）记录；不把错误吞成空数据。
5. **字段核对（本轮回传验证）**：UI-B `node.assignment.assignmentId` 在有 Assignment 夹具时出现；`release.artifactId`/TraceChain `Artifact` 出现；`attestation` 仅 digest、状态/有效期未记录（真缺口复现）；UI-A `assignmentId/buildArtifactId` 未记录（现状）；UI-A `session.resource` 原文含 attestation 字段但页面未字段化（现状）；UI-A 交付链 `grantId/releaseId/releaseManifestId/resourceId` 有值；lease nonce 不出现。
6. **浏览器页面**：真实 Vite + Chrome 打开「运行中心 → 交付会话」与「会话可观测性」；验证空/加载/错误/403/404；`delivery-sessions` 已有 21 视图覆盖，`sessions` 需新增/手工浏览器检查；截图与 console 错误日志入证据。
7. **只读边界**：两页无创建/装载/终止写按钮；所有请求为 GET；`lease.nonce` 不出现在页面 DOM/截图/日志。

#### 时间与停止点

- 建议窗口：**2026-12-16 日间**（或 2026-12-15 19:00 后）；lab/integration only。
- 停止条件：发现任何需要改生产配置/生产库/真实模型/外部系统验收的路径立即停止；任何未脱敏 nonce/token/私钥落盘立即停止并清理。
- 回滚：139 联调若新增脚本/夹具，全部在隔离分支与 lab 库；清理临时库/进程/浏览器 profile；不触碰生产与主工作区配置；本文档任务本身无运行时代码改动。

---

## 7. 未覆盖 / NOT RUN（本任务）

- 本任务**只读代码 + 文档**：未改任何产品代码、后端、契约、测试、迁移或 UI。
- 未运行 `npm test` / `npm run test:ui` / console vitest / 浏览器 E2E / 真实后端 smoke（docs-only 无代码变更；基线证据见 P11-UI-A/B 证据）。
- 未连接生产、未碰生产配置/数据库/证书。
- 未确认 139 联调窗口与执行人；本文仅给出环境/夹具清单与时间建议。
- `docs/ops/README.md` 已按维护规则登记本文；本文不改变 P11 验收结论（仍以 `docs/ops/p11-ui-b-acceptance-20261215.md` 的 CONDITIONAL ACCEPT / 生产准入不变为准）。
- 代码事实可能随主线推进变化；后续 B 线字段落地后请以新 commit 复核本文 §5/§6 的结论。

---

## 8. 证据与参考

- 证据目录：`docs/ops/evidence/p11-140-ui-dto-consumption-20261215/`
  - `README.md`：基线、方法、已核对文件与限制。
  - `code-refs.txt`：关键代码引用的 `git grep -n` 原始结果（前端与后端）。
- 关键源码（基线 `adef7af`）：
  - UI-A：`console/src/components/platform/DeliverySessionPages.tsx`、`market-utils.ts`、`console/src/components/platform/__tests__/delivery-sessions.test.tsx`
  - UI-B：`console/src/components/platform/SessionObservabilityPage.tsx`、`sessionObservabilityApi.ts`、`console/src/types/sessionObservability.ts`
  - 后端：`governance/src/delivery/session-api.ts`、`session-store.ts`、`session-observability.ts`、`session-manifest.ts`、`governance/src/flt-dsh-resource.ts`、`governance/src/fleet-v1.ts`、`governance/src/route-security.ts`、`governance/src/global-runtime-auth.ts`
  - 契约与依据：`docs/contracts/session-observability.md`、`docs/ops/p11-ui-b-acceptance-20261215.md`、`docs/ops/p11-dto-field-map-20261215.md`、`docs/ops/p11-backend-smoke-fixtures-20261216.md`、`docs/planning/EAAGP-PHASE2-业务与UI草案-v0.1.md` §3.5/P11、`governance/db/migration-v31-flt-dsh-resource.sql`
  - 证据/测试环境：`governance/scripts/test-ui-runtime.mjs`、`console/scripts/validate-ui.mjs`、`.tasks/in-progress/P11-UI-A/evidence.md`、`.tasks/in-progress/P11-UI-B/evidence.md`
