# P11-139 联调计划：真实后端 smoke + 浏览器 E2E（2026-12-16）

- 任务：P11-139（Owner 2026-12-15 定：Owner/环境 owner 提供 lab/integration 环境与夹具，12-16 联调）
- 依据：`docs/ops/p11-dto-field-map-20261215.md`、`docs/ops/p11-ui-dto-consumption-20261215.md`、`docs/ops/p11-ui-b-acceptance-20261215.md`、`docs/ops/p11-backend-smoke-fixtures-20261216.md`、`.tasks/in-progress/P11-UI-A/evidence.md`、`.tasks/in-progress/P11-UI-B/evidence.md`、`docs/contracts/session-observability.md`
- 基线：`origin/feat/eaagp001-ontology-skill`，夹具说明取主线 `5eb6b7c`（`docs/ops/p11-backend-smoke-fixtures-20261216.md`）。计划首版随 PR #121 合入 `7f0a53e`；身份修订在 `damutour0-spec/item-159-p11-139-identity`
- 性质：**计划 / 检查清单 / 证据模板**；不改产品代码/后端/契约/schema，不碰生产
- 当前状态：**Owner 已选 A；联调执行 NOT RUN**（等待 Owner/环境 owner 提供 lab/integration 环境与夹具）
- Owner A（已决定，不再待选）：
  - **UI-B**：lab **human admin** 做真实浏览器 E2E（Observability 为 human-only）
  - **UI-A**：API smoke 用 **节点 mTLS**（夹具标识 `node.win.1`，以环境 owner 提供的 lab 节点证书为准）。handler 要求 `auth.nodeId` 或 `auth.serviceId`；139 的指定调用方是节点 mTLS，不是服务身份，也不是 human
  - **UI-A 浏览器 human E2E = BLOCKED**（等 B 线 **P11-B-HUMAN-READ**）
  - **139 不用 `AUTH_DISABLED`，本计划不安排渲染 smoke**
  - **139 不阻塞于 P11-B-HUMAN-READ**；UI-A 的生产可用性依赖该任务
- DTO：断言以现行代码、`docs/ops/p11-ui-dto-consumption-20261215.md` 和主线 `5eb6b7c` 的夹具说明为准。夹具说明与代码不一致时**以真实 DTO 为准**。本计划的 F-01～F-12 与夹具说明 §3 的 F1–F7 **不是同一套编号**；按状态名对齐（本计划 F-03 = `MANIFEST_READY`）
- 声明：本计划及后续产出的 12-16 联调证据只代表 **lab/integration 联调结果**，不构成生产验收、不改变 P11 准入状态；环境不可得时如实记 `NOT RUN`

---

## 1. 角色、边界与不做什么

| 角色 | 12-16 前提供 | 12-16 负责 |
|---|---|---|
| Owner / 环境 owner | lab/integration 后端 URL、认证方式与测试账号、租户/成员、夹具对象（DSHResource/Grant/会话/Ready 证据）、允许的清理方式、必要时只读 DB 访问或夹具重置窗口 | 保持 lab 可用；确认非生产；协助定位环境/数据问题 |
| B 线 | 身份口径已确认（本修订）；夹具仍以真实 DTO / 消费清单为准。P11-B-HUMAN-READ 由 B 线另开 | 联调时对齐字段；人类读路径不在 139 改后端 |
| A/C | 浏览器运行环境（Node + Chrome/Playwright 或现有 console dev + 浏览器）、本计划与证据模板、只读预检脚本 | UI-B：human admin 浏览器 E2E。UI-A：节点 mTLS API smoke。UI-A human 浏览器 E2E 记 BLOCKED。保存脱敏证据 |

**明确不做**：
- 不使用生产 URL、生产账号、生产数据；不执行生产只读/写入操作，不写生产验收/准入结论。
- 不改 console 产品代码、governance/node-agent 代码、DB migration、API 契约；本任务只新增文档与 `.tasks/in-progress/P11-UI-SMOKE/` 证据模板/只读骨架。
- 不在 UI 上创建/装载/终止/重试会话，不调用 `POST /api/v1/market/sessions`、`POST .../ready`、`POST .../lease/renew` 等写接口；**不把夹具页/夹具数据当验收入口**。
- 不用 mock/拦截改写响应冒充真实后端联调；不把单元测试（vitest/jsdom）结果写成真实后端 smoke 通过。
- 不用 `AUTH_DISABLED` 做 139，也不做渲染 smoke，不在本任务实现 P11-B-HUMAN-READ。
- 证据中不保存 cookie/token、`lease.nonce` 真值、私钥、生产数据；对象 ID 可按脱敏规则保留。

---

## 2. 环境与前置（待 Owner/环境 owner 提供，A/C 自备浏览器环境）

### 2.1 环境事实清单（执行前必须填完并写入证据）

| # | 项 | 具体要求 / 期望值 | 提供方 | 状态 |
|---|---|---|---|---|
| E-01 | 环境标签 | `lab` 或 `integration`；记录环境名、主机/端口、部署版本/commit、迁移号 | Owner/环境 owner | 待提供 |
| E-02 | 后端基址 | lab/integration 的 governance URL（如 `https://<lab-host>:<port>`）；`GET /healthz` = 200；**禁止生产域名** | Owner/环境 owner | 待提供 |
| E-03 | 认证方式（Owner 已选 A，不是待选项） | ① **UI-B 真实 E2E**：lab human admin（浏览器 cookie；API 临时 cookie 只放环境变量，不落仓库）。② **UI-A API smoke**：节点 mTLS（`auth.nodeId`；夹具标识 `node.win.1`）。证书由环境 owner 提供，不落仓库。③ **UI-A 浏览器 human E2E**：BLOCKED（P11-B-HUMAN-READ）。④ **不用 `AUTH_DISABLED`**。139 不包含渲染 smoke | Owner/环境 owner | 待提供证书与 human admin |
| E-04 | 测试账号/身份 | UI-B：human admin 的 `userId`、角色（至少 `mkt.session.read`）、默认租户与成员列表；另备非成员账号做跨租户。UI-A 列表：节点 id 或服务 id，以及该身份上的租户绑定（认证开启后 handler 从身份取租户）。记录角色类别，不记录密码、cookie、私钥 | Owner/环境 owner | 待提供 |
| E-05 | 租户与成员 | 至少 `tenant-a`（测试账号为成员）与 `tenant-b`（测试账号**不是**成员，用于跨租户 403/404）；夹具资源/会话 `tenant_id`/`resource_tenant_id` 一致 | Owner/环境 owner | 待提供 |
| E-06 | DSHResource 夹具 | 字段见 §3 F-01/F-02；UI-A 列表会走资源门禁，主资源需 `registrationStatus=REGISTERED` 且 attestation 有效（`VALID`/`EXPIRING`） | Owner/环境 owner + B 线确认 | 待提供 |
| E-07 | Grant 夹具 | 字段见 §3 F-10。真实 Manifest `session.grant` 只有 `{ grantId, status, expiresAt }`，没有 `effectiveStatus`。准备 ACTIVE，以及可构造时的 REVOKED / EXPIRED | Owner/环境 owner + B 线确认 | 待提供 |
| E-08 | 会话与 Ready 证据夹具 | §3 F-03～F-05/F-08～F-10 各状态至少 1 条；含 `market_session`、`market_session_manifest`、`market_lease`、`market_ready_evidence`（按需）与关联对象 | Owner/环境 owner + B 线确认 | 待提供 |
| E-09 | 清理/重置 | 12-16 结束后如何清理本次夹具；A/C 是否可删除自己创建的临时对象；禁止删除共享数据/改后端 schema | Owner/环境 owner | 待提供 |
| E-10 | 浏览器运行环境（A/C） | Node（仓库基线 Node ≥20，本机已用 v24）；Chrome（默认 Windows 路径，可用 `CHROME_PATH` 覆盖，CI 为 `/usr/bin/google-chrome`）；方案见 §5，且只对 UI-B human E2E 执行；可选 Playwright（当前仓库未安装，不得为本次计划擅自加产品依赖） | A/C | A/C 自备 |
| E-11 | console 启动方式（A/C） | `console/` 执行 `npm ci`（若未装依赖）；`GOVERNANCE_API_URL=<E-02>` 启动 Vite dev（proxy `/api`、`/healthz`、`/auth`） | A/C | A/C 自备 |
| E-12 | 只读预检脚本 | `.tasks/in-progress/P11-UI-SMOKE/preflight.mjs`（仅 GET，默认脱敏输出） | A/C | 已提供骨架 |

### 2.2 认证/接口关键事实（B 线 2026-12-15 确认；139 按此执行）

1. **Owner 已选 A：139 不用 `AUTH_DISABLED`。** 生产必须 `AUTH_DISABLED=false`。本计划的步骤里没有渲染 smoke，也不再写「待 Owner 选择」。`AUTH_DISABLED=true` 会跳过成员校验和 PDP，不能验证真实 403，不能当成 139 的 PASS，也不能用来解除 UI-A human E2E 的 BLOCKED。
2. **UI-B = lab human admin 的真实 E2E。** `GET /api/v1/tenants/:tenantId/sessions` 与详情是 human-only（`session-observability.ts` 的 `assertHumanIdentity`）：节点或服务身份 403 `HUMAN_ONLY`；无 token 401；PDP 非 PERMIT 或调用者不是该租户成员 403 `AUTHZ_DENIED`；本租户路径上的其他租户 `sessionId` 404 `RESOURCE_NOT_FOUND`（不泄露其他租户存在性）。浏览器 E2E 使用 lab human admin。不要用节点 mTLS 打 Observability，也不要用 `AUTH_DISABLED` 代替这次 E2E。
3. **UI-A = 节点 mTLS API smoke；浏览器 human E2E = BLOCKED。**
   - `route-security` 把 `GET /api/v1/market/sessions` 登记为 human `mkt.session.list`（`principal: 'human'`，动作 `mkt.session.read`）。
   - 同一路由的 handler 在认证开启时只接受 `auth.nodeId` 或 `auth.serviceId`，否则 403 `NODE_IDENTITY_REQUIRED`（`listing sessions requires a resource identity`，`session-api.ts` GET list handler）。**human admin 同样 403。** 这是路由登记 / PDP 与 handler 口径不一致，不是环境故障，也不是登录失败。
   - B 线另开 **P11-B-HUMAN-READ**。UI-A 在生产上能否由 human 使用，依赖该任务。**139 不阻塞于它**：139 的 UI-A 改为节点 API smoke，UI-A human 浏览器 E2E 标 BLOCKED。
   - 139 的 UI-A 调用方是节点 mTLS。认证开启后，租户来自 `auth.tenantId`，不把 query `tenantId` 当成租户来源。
   - **Manifest 只读边界**（`markSessionLoading` 只更新 `status='MANIFEST_READY'` 的行）：非 humanRead 的 `GET …/manifest` 会把 **`MANIFEST_READY` 置为 `LOADING`**。节点 mTLS 的 Manifest smoke **只用非 `MANIFEST_READY` 夹具**：F-04 `READY`、F-05 `DEGRADED_READY`、F-06 `LOAD_FAILED`、F-07 无报告。调用前后核对 `market_session.status`，不得变成 `LOADING`。
   - **F-03（`MANIFEST_READY`）的 Manifest** 只走 humanRead（人类身份、有 `mkt.session.read`、且不是 node/service）。没有这条人类读路径就记 **NOT RUN**。不得用节点 mTLS 去取 F-03 的 Manifest，也不得为了 smoke 改掉 `MANIFEST_READY`。页面上的 Manifest / nonce 展示仍属 human E2E，保持 BLOCKED。
   - 资源目录 `GET /api/v1/market/dsh/resources` 走 `requireServiceOrUser`（human 持 `mkt.resource.read` 或 `admin` 等读角色，或 `flt`/`sec` 服务）。它不是节点列表身份。human admin 可以读到资源下拉，但选中资源后的会话列表仍是 403。资源目录 200 **不能**当成 UI-A 浏览器 E2E 通过。
4. **UI-A 列表默认状态过滤**：不传 `status` 时后端默认只返回 `PENDING_SESSION_STATUSES = ['MANIFEST_READY','LOADING','LOAD_FAILED']`（`session-store.ts`）。`READY` / `DEGRADED_READY` 必须显式带 `status=`。这是预期行为，不应当成「会话丢失」。节点 API smoke 用 query 带状态；页面上的「会话状态筛选」属于 BLOCKED 的浏览器 E2E。
5. **UI-A 资源门禁（仅节点/服务身份能走到这里）**：列表请求会对 `resourceId` 做资源门禁。资源非 `REGISTERED`，或 attestation 缺失/过期，返回 403 `SHR_*`（如 `SHR_TENANT_MISMATCH`、`SHR_ATTESTATION_INVALID`、`SHR_RESOURCE_SUSPENDED`）。human 在门禁之前就已经 403 `NODE_IDENTITY_REQUIRED`，所以 `SHR_*` 只属于节点 API smoke。主夹具资源需满足门禁；负向资源用于该 smoke 的错误态。
6. **UI-A Manifest 的真实响应形状**（主线 `5eb6b7c` 夹具说明已按此更正；仍以真实 DTO 为准）：`GET /api/v1/market/sessions/:sessionId/manifest` 返回 `{ manifest, session, lease, serverTime }`。没有顶层 `digest` / `status`。digest 在 `session.sessionManifestDigest`，响应头有 `X-EAAGP-Manifest-Digest` 与 `Cache-Control: no-store`。`session.grant` 只有 `{ grantId, status, expiresAt }`，没有 `effectiveStatus`。`session.resource` 是资源快照，**含 attestation 字段**；不得写成「UI-A 的 Manifest DTO 没有 attestation」。列表摘要和签名正文没有 `assignmentId`、`buildArtifactId`、失败原因。`lease.nonce` 在顶层 `lease` 和 `session.lease` 两处都有，证据必须脱敏。页面展示仍 BLOCKED。
7. **UI-B 详情/列表的真实形状（夹具文档 §3 片段不作样例）**：列表项是 `{ sessionId, tenantId, status, createdAt, updatedAt, role, release, node:{resourceId,nodeId,runtimeInstanceId}, taskCount, lease, missing }`，另有 `nextCursor` 与可选 `ignoredFilters`。列表没有 `skillLoad`，列表上的 `node` 没有 `assignment` / `attestationDigest`。详情顶层是 `sessionId, tenantId, status, createdAt, updatedAt, role, release, assets, manifest, authorization, node, skillLoad, runtimeSession, tasks, truncated, lifecycle, traceability, missing`，**没有**顶层 `session` 对象。`node.assignment.assignmentId` 与 `release.artifactId` 在详情里。`node` 只有 `attestationDigest`，没有 attestation 的 state / expiresAt / valid。夹具文档 §3 的 `{ node, session, release, skillLoad }` 只是片段，断言以消费清单 §2.2 / §3.2 / §3.3 为准。

---

## 3. 数据/夹具需求（F-01～F-12，按执行面拆开）

> 夹具只用于 lab/integration，不代表生产数据，也不当验收入口。字段与响应形状以 `docs/ops/p11-ui-dto-consumption-20261215.md` 和 §2.2 为准。`docs/ops/p11-backend-smoke-fixtures-20261216.md` 的 JSON 片段若与真实 DTO 不一致，**以真实 DTO 为准**，不照抄进断言。
>
> 执行面只有两类：
> - **UI-B human E2E**：lab human admin，浏览器 + Observability API。
> - **UI-A 节点 mTLS API smoke**：列表 `GET /api/v1/market/sessions`，以及 **非 `MANIFEST_READY`** 会话的 `GET …/manifest`。列表摘要只有 `sessionId`、`status`、`tenantId`、`manifestRef`（Manifest 路径，不是 digest）、`expiresAt`、`resourceId`，以及 `nextCursor: null`。没有 `assignmentId`、`buildArtifactId`、失败原因、`skillLoad`。
>
> UI-A 的页面徽标、租约回显、Grant 文案、nonce DOM 属于浏览器 human E2E，本次 **BLOCKED**（P11-B-HUMAN-READ）。下表不把这些页面文案写成 139 的通过条件。

| 夹具 ID | 场景 | 执行面 | 构造要求（真实 DTO / DB） | 断言 | 确认 |
|---|---|---|---|---|---|
| F-01 | 主 DSHResource | 数据共用。UI-B human E2E 读详情；UI-A 节点 API smoke 用其 `resourceId` | `flt_dsh_resource`：`resourceId`、`tenantId=tenant-a`、`nodeId`、`runtimeInstanceId`、`displayName`、`registrationStatus=REGISTERED`、attestation digest 非空且未过期（state `VALID`/`EXPIRING`）。关联 `runtime_instance` 与一条匹配的 `runtime_assignments` | UI-B：详情 `node.assignment.assignmentId`、`node.runtime` 有值，无 attestation 缺失 gap。UI-A 节点 API：对该 `resourceId` 的列表 200，项里只有摘要六字段。human 资源目录可以 200，但选中后的会话列表预期 403，不据此判 UI-A E2E 通过 | 待环境提供 |
| F-02 | 负向资源（按需 2 个） | ① UI-A 节点 mTLS API smoke（门禁）。② UI-B human E2E（详情缺口） | ① `REGISTERED` 但 attestation digest 缺失或已过期，或 `registrationStatus=SUSPENDED`。② 无 `runtime_assignments` 和/或无 `runtime_instance` | ① 节点 mTLS 列表 403 `SHR_*`（按实际 code 记录）。human 打同一 URL 是已知 BLOCKED（`NODE_IDENTITY_REQUIRED`，等 P11-B-HUMAN-READ），到不了 `SHR_*`，不记成环境故障或新缺陷。② UI-B：`ATTESTATION_NOT_RECORDED` 和/或 `ASSIGNMENT_NOT_RECORDED`；不推断 attestation 健康 | 待环境提供 |
| F-03 | S_MANIFEST_READY | UI-A 节点 mTLS **只读列表**。Manifest 不走节点。UI-B human E2E 看列表投影 | `market_session.status=MANIFEST_READY`；租户与资源一致；`expires_at` 在未来；有 manifest、lease、grant。nonce 只用哨兵，不进证据 | 节点 mTLS 列表（不带 `status`）包含该会话，`status` 仍是 `MANIFEST_READY`。**禁止**节点 `GET …/manifest`（会变成 `LOADING`）。Manifest 只允许 humanRead；做不到则 NOT RUN。不得为 smoke 改状态。UI-B 列表投影「待装载」。页面徽标 BLOCKED | 待环境提供 |
| F-04 | S_READY，有 loaded | **UI-B human E2E** 为 Ready 判定。UI-A 节点 API 只核对摘要 `status` | 会话 `READY`。最近一条 `market_ready_evidence.status=READY`。现网顶层 `evidence.loaded`（或历史 `evidence.loadReport.loaded`）至少 1 条 `LOADED`，`degraded=[]`，`failures=[]`。有 assignment 与 node | UI-B 详情：`skillLoad.loaded.length>0` 且 failures、degraded 皆空，报告状态不是 `LOAD_FAILED`/`FAILED`/`DRIFT`/`UNKNOWN`/`DEGRADED_READY`/`DEGRADED` 时，`data-projection="loaded"`、`data-load-report="yes"`、绿色「Loaded / Ready」。列表行仍是「未记录」（列表 DTO 无 `skillLoad`），原始状态 `READY`。UI-A 节点 API：仅 `status=READY` 筛选返回该摘要；**不**因 `status=READY` 断言已装载。页面绿色徽标 BLOCKED | 待环境提供 |
| F-05 | S_DEGRADED | UI-B human E2E。UI-A 节点 API 只核对摘要 `status` | 会话 `DEGRADED_READY`。`market_ready_evidence.status=DEGRADED_READY`（库允许 `READY`/`DEGRADED_READY`/`FAILED`）。`degraded[]` 至少 1 条有 `code` 与 `message`，`failures=[]` | UI-B：`data-projection="degraded"`，label「降级就绪 DEGRADED_READY」，warning，不是 success；表显示 `code · message`。UI-A 节点 API：`status=DEGRADED_READY` 筛选返回摘要，摘要里没有 `degraded[]`。页面徽标 BLOCKED | 待环境提供 |
| F-06 | S_LOAD_FAILED | UI-B human E2E。UI-A 节点 API 只证明摘要没有失败字段 | 会话 `LOAD_FAILED`。`market_ready_evidence.status=FAILED`。`failures[]` 的 `code`+`message`，**或** `error_code`（校验失败时 failures 可能为空）。不要求 UI-A 摘要里出现失败字段 | UI-B：`data-projection="load_failed"`，label「加载失败 LOAD_FAILED」。有 failures 时表显示 code 与 `code · message`；failures 为空时接受并展示 `skillLoad.errorCode`，不把空表判成夹具失败。UI-A 节点 API：摘要与「失败字段不存在」一致；页面「未记录（原因未知）」BLOCKED | 待环境提供 |
| F-07 | S_NO_REPORT（有 Assignment，无 Ready 证据） | **UI-B human E2E** | 会话 `READY`（或 `ACTIVE`），无 `market_ready_evidence`。有 `runtime_assignments`、manifest、lease。`missing` 含 `READY_EVIDENCE_NOT_RECORDED` | 详情 `data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、neutral，不是绿色。Ready 计数 0。列表指标「Loaded/Ready」固定「未记录」。UI-A 摘要若 `status=READY`，只记录状态，不把它当成 loaded | 待环境提供 |
| F-08 | 跨租户 | **UI-B human E2E**（真实成员校验）。UI-A 节点 mTLS 只记录身份上的租户，不混用 | `tenant-b` 有资源与会话。human admin 只是 `tenant-a` 成员 | UI-B：`GET /api/v1/tenants/tenant-b/sessions` → 403 `AUTHZ_DENIED`；`GET /api/v1/tenants/tenant-a/sessions/<tenant-b 的 sessionId>` → 404 `RESOURCE_NOT_FOUND`。必须用真实 human 成员关系。做不到则 NOT RUN，不改用 `AUTH_DISABLED` | 待环境提供 |
| F-09 | 有 / 无 `attestationDigest` | **UI-B human E2E** | 同一 `tenant-a`：一条详情 `node.attestationDigest` 非空；另一条为 null（或借 F-02） | 有 digest：只显示 digest（可 shortDigest），不写健康/有效/过期。无 digest：「未记录」且 gap 含 `ATTESTATION_NOT_RECORDED`。Observability 详情没有 state/expiry/valid，不得推断。UI-A Manifest `session.resource` 虽有 `attestationState`，页面未字段化，且 Manifest 页面断言 BLOCKED，不在本夹具验收 | 待环境提供 |
| F-10 | Grant REVOKED / EXPIRED（可构造才做） | 数据准备。页面 Grant 区 BLOCKED。节点 Manifest 只允许打在非 `MANIFEST_READY` 的会话上 | ACTIVE Grant 绑在 F-04（`READY`），不要绑在 F-03 上再拿节点去取 Manifest。另造 `REVOKED`、`EXPIRED`。真实字段是 `session.grant.status` 与 `expiresAt`，没有 `effectiveStatus` | 不可构造则 NOT RUN。节点 mTLS 只对非 `MANIFEST_READY` 会话读 `session.grant`，调用后状态不变。不把 Grant 状态写成数据权限。UI-B 详情的 `authorization.grantId` / `grantStatus` 按实际值记录 | 待环境提供 |
| F-11 | legacy 缺失会话（可选） | **UI-B human E2E** | 无 manifest / grant / task / runtime session 绑定。`missing[]` 含对应 reason | 详情 HTTP 200，各区「未记录」+ reason 原文与中文说明，不 500，不补默认值 | 待环境提供 |
| F-12 | 空列表 | UI-A 节点 API smoke + UI-B human E2E | 一个无匹配会话的资源；一个无会话或筛选无结果的租户 | UI-A 节点 API：`{ items: [] }`，`nextCursor: null`。UI-B：`{ items: [] }` 时页面 EmptyBlock「该租户暂无匹配会话」。UI-A 页面空态文案 BLOCKED | 待环境提供 |

**夹具确认（环境 owner / B 线，执行时填写，不在本计划里发明样例 JSON）**：
- 每条给出夹具 ID、租户、`sessionId` / `resourceId` / `grantId` / `assignmentId` / `leaseId`、状态、`skillLoad` 摘要（loaded / degraded / failures 的条数，或 `errorCode`）、`missing[]` 的 reason。
- 期望响应只抄**当次真实响应**并脱敏。形状对照主线 `5eb6b7c` 的夹具说明；不一致时以真实 DTO 为准。夹具说明 §3 的 F1–F7 不要按编号套到本计划的 F-01～F-12。
- F-04 至少覆盖现网顶层 `evidence.loaded`。历史 `evidence.loadReport.*` 有则加一条，没有则 NOT RUN。
- `UNKNOWN` / `DRIFT`：`market_session` 与 `market_ready_evidence` 的 CHECK 都不允许这两个值。真实后端不可构造，记 NOT RUN（由 console 单测覆盖），不改 schema。见 §4.3 B-04。

---

## 4. 真实后端 smoke 用例

### 4.1 执行约定

- **只发 GET**。记录 URL（去掉凭据）、HTTP 状态、错误包络 `{error:{code,message,requestId}}`。不记录 Cookie、Authorization、客户端证书、nonce。
- **UI-B** 用 lab human admin：浏览器走 console dev 代理，或 API 带临时 cookie。先 API，再页面（选择器见 §5.2）。
- **UI-A** 用节点 mTLS 直接打 lab。`preflight.mjs` 走 human cookie。认证开启时它打到的 `GET /api/v1/market/sessions` 会 403 `NODE_IDENTITY_REQUIRED`。这是 A-08 的已知 BLOCKED，不是预检失败，也不是环境故障。
- 对象 ID 写入证据，并标明 `lab` 或 `integration`。浏览器里若出现非 GET，立即停止并记 FAIL。
- 页面级 UI-A 断言一律 BLOCKED，见 §5.3。节点 mTLS 可以 `GET …/manifest`，但只能打 F-04 / F-05 / F-06 / F-07。F-03 除外。调用后状态不得变成 `LOADING`。

### 4.2 UI-A：节点 API smoke，以及 BLOCKED 的浏览器用例

| 用例 | 执行面 | 夹具 | 请求与期望 | 证据 |
|---|---|---|---|---|
| A-01 资源目录 | human admin API（不是节点身份，也不是 UI-A E2E 通过条件） | F-01 | `GET /api/v1/market/dsh/resources?limit=100` → 200。项含 `resourceId`、`tenantId`、`displayName`、`runtimeInstanceId`、`registrationStatus`、`attestation.state` 等（消费清单 §2.1.1）。页面下拉文案留到 P11-B-HUMAN-READ 之后，本次不截图验收 | 脱敏 API 样例 |
| A-02 默认待装载列表 | **UI-A 节点 mTLS API smoke** | F-03；可选 LOADING / LOAD_FAILED | 节点 mTLS `GET /api/v1/market/sessions?resourceId=<F-01>&limit=100`，不带 `status`。认证开启后不要靠 query `tenantId` 指定租户。200，且只含 `MANIFEST_READY` / `LOADING` / `LOAD_FAILED`。每项只有 `sessionId`、`status`、`tenantId`、`manifestRef`、`expiresAt`、`resourceId`；`nextCursor` 为 null。响应里没有 `assignmentId`、失败字段、`skillLoad`。不要对其中的 F-03 再取 Manifest。页面徽标 BLOCKED | 脱敏 API 样例 |
| A-03 按状态筛选 | **UI-A 节点 API smoke** | F-04、F-05 | 同一身份，`status=READY` 返回 F-04 的摘要；`status=DEGRADED_READY` 返回 F-05 的摘要。仍是那六个字段。`status=READY` 不等于 loaded。页面徽标 BLOCKED | 脱敏 API 样例 |
| A-04 LOAD_FAILED 摘要无失败字段 | **UI-A 节点 mTLS API smoke** | F-06 | `status=LOAD_FAILED` 返回 F-06 摘要，body 中没有 failure / error / loadFailure 字段。失败 code/message 只在 UI-B `skillLoad` 上断言（B-03）。页面「未记录（原因未知）」BLOCKED。这条会话的 Manifest 放在 A-05，不在这里顺手调用 | 脱敏 API 样例 |
| A-05 Manifest / 租约 / Grant / nonce | **UI-A 节点 mTLS API smoke**（仅非 `MANIFEST_READY`）。页面 DOM 仍 BLOCKED | F-04、F-05、F-06、F-07。**不含 F-03** | 节点 mTLS `GET /api/v1/market/sessions/<id>/manifest` → 200，形状 `{ manifest, session, lease, serverTime }`。`session.grant` 为 `{ grantId, status, expiresAt }`。`session.resource` 可含 attestation 字段。nonce 脱敏。调用前记录 status，调用后仍是原来的 `READY` / `DEGRADED_READY` / `LOAD_FAILED`（或无报告时的原状态），**不是 `LOADING`**。F-03 的 Manifest 走 humanRead，否则 NOT RUN；节点不得调用 | 脱敏 API 样例 + 调用前后 status |
| A-06 Grant 过期/撤销 | 节点 mTLS API，仅当 Grant 挂在非 `MANIFEST_READY` 会话上。页面 BLOCKED | F-10 | `session.grant.status` 为 `REVOKED` 或 `EXPIRED`，没有 `effectiveStatus`。不可构造则 NOT RUN。调用后会话状态不变。页面 Grant 提示不在本次验收 | 脱敏 API 样例，或 NOT RUN |
| A-07 空列表 | **UI-A 节点 API smoke** | F-12 | 无匹配会话 → `{ items: [], nextCursor: null }`。页面空态文案 BLOCKED | 脱敏 API 样例 |
| A-08 human 403 与资源门禁 | ① 已知 **BLOCKED**，等 P11-B-HUMAN-READ。不是环境阻塞，不是缺陷线索，不新开缺陷。② 节点 mTLS 的门禁负向 | F-02；human admin | ① human admin `GET /api/v1/market/sessions?resourceId=…` → 403 `NODE_IDENTITY_REQUIRED`。结论写 BLOCKED（P11-B-HUMAN-READ），不写环境故障，不写产品缺陷。② 节点 mTLS 打 F-02 → 403 `SHR_*`（按实际 code）。③ 后端不可达则 NOT RUN | 脱敏 API 样例（无证书、无 cookie） |
| A-09 租户来自身份 | **UI-A 节点 mTLS API smoke** | F-01 | 列表带 `resourceId`。租户以节点 `auth.tenantId` 为准，记录实际 `items[].tenantId`。不得全局枚举。跨租户 403/404 用 UI-B F-08 | 脱敏 API 样例 |
| A-10 终态 Manifest | 可选。无夹具则 NOT RUN | 可选 TERMINATED | `GET …/manifest` 在关闭状态上返回 409 `SESSION_TERMINATED`，并且发生在 `markSessionLoading` 之前，所以不会把终态改成 `LOADING`。无夹具记 NOT RUN。页面 ErrorBlock 仍属 human E2E，BLOCKED | API 样例或 NOT RUN |

### 4.3 UI-B 会话可观测性（human admin 真实 E2E；页面：运行中心 → 会话可观测性）

节点或服务身份调用本组接口预期 403 `HUMAN_ONLY`，记一条负向即可，不拿来做页面 E2E。列表项字段以 §2.2 第 7 条和主线 `5eb6b7c` 为准；不一致时以真实 DTO 为准。

| 用例 | 夹具/前置 | API 请求与期望 | UI 断言 | 证据 |
|---|---|---|---|---|
| B-01 登录态/租户与列表 | human admin；F-01..F-12；`/auth/me`、`/auth/tenants` 可达 | `GET /auth/me`、`GET /auth/tenants`；`GET /api/v1/tenants/<tenant-a>/sessions?limit=100` → 200。列表项含 `sessionId/tenantId/status/createdAt/updatedAt/role/release/node{resourceId,nodeId,runtimeInstanceId}/taskCount/lease/missing`，另有 `nextCursor`、可选 `ignoredFilters`。没有 `skillLoad`，列表 `node` 没有 `assignment` | 页面显示当前租户（登录态成员）；Metrics「Loaded/Ready」固定「未记录」；列表行按 status 展示投影：`MANIFEST_READY/LOADING/SESSION_CREATING`→「待装载」warning；`LOAD_FAILED`→「加载失败 LOAD_FAILED」danger；`READY`→「未记录」neutral（raw `READY` 仍显示，不绿色）；`DEGRADED_READY`→「未记录」warning（raw 状态显示）；role/release/node 缺失显示「未记录 <REASON>」；缺失列显示项数 | API 样例 + 截图 |
| B-02 Ready 仅由 loadReport/loaded 支撑 | human admin；F-04、F-07 | 详情没有顶层 `session`。F-04：`skillLoad.loaded.length>0`、`degraded=[]`、`failures=[]`，且 `skillLoad.status` 不是 `LOAD_FAILED`/`FAILED`/`DRIFT`/`UNKNOWN`/`DEGRADED_READY`/`DEGRADED`；`node.assignment.assignmentId` 有值。F-07：三个数组皆空，`missingReason=READY_EVIDENCE_NOT_RECORDED` | F-04：`data-projection="loaded"`、`data-load-report="yes"`、绿色「Loaded / Ready」，Ready 计数 1。F-07：`data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、neutral，Ready 计数 0，不出现绿色 Ready | API 样例 + 截图 |
| B-03 DEGRADED_READY / LOAD_FAILED 与 code·message | human admin；F-05、F-06 | F-05：`skillLoad.degraded[]` 含 `code`+`message`。F-06：`failures[]` 含 `code`+`message`，或 failures 为空但 `skillLoad.errorCode` 有值。有报告时 `missing` 不含 `READY_EVIDENCE_NOT_RECORDED` | F-05：`data-projection="degraded"`，warning，不是绿色；表显示 `code · message`。F-06：`data-projection="load_failed"`，danger。failures 为空时展示 `errorCode`，不把空表判成夹具失败。条目缺 code 或 message 时该格「未记录」 | API 样例 + 截图 |
| B-04 UNKNOWN / DRIFT 断言与测试边界 | 无（当前 DB 约束不可构造） | 查看 `market_session_status_chk`（仅 11 个会话状态）与 `market_ready_evidence_status_chk`（`READY`/`DEGRADED_READY`/`FAILED`）；不改 schema | 期望 UI：`data-projection="unknown"` label「未知 UNKNOWN」warning；`data-projection="drift"` label「漂移 DRIFT」danger；均不绿色。真实后端**不可构造** → 记 `NOT RUN（schema 约束；由 console 单测覆盖）`，不伪造夹具、不改后端 | 约束/代码引用 + 单测证据引用 |
| B-05 资源/节点/attestation 缺失原因 | F-02/F-09（无节点绑定、assignment 缺失、未注册、attestationDigest 缺失、有/无 digest） | 详情 `node` 为 null 或字段缺失；`missing[]` 含 `NODE_BINDING_NOT_RECORDED`/`ASSIGNMENT_NOT_RECORDED`/`READY_EVIDENCE_NOT_RECORDED` 等；`attestationDigest` 存在/为 null | 无 node：`NullSection` + MissingNote（代码 + 中文说明）；无 assignment：`ASSIGNMENT_NOT_RECORDED` MissingNote；`registrationStatus` 非 `REGISTERED`：gap `NODE_NOT_REGISTERED` 且文案含实际状态；`attestationDigest` 缺失：gap `ATTESTATION_NOT_RECORDED`「attestation 未记录：attestationDigest 缺失，不能证明节点证明仍有效。」；有 digest：仅显示 digest 摘要，**不推断健康/过期/有效**（DTO 未提供，P1 待 B 契约）；资源/节点缺失原因按 `resourceAvailabilityGaps` 显示 `RESOURCE_ID_MISSING`/`NODE_ID_MISSING`（如可构造） | API 样例 + 截图 |
| B-06 缺失语义（null + reason，不 500） | F-11 legacy 会话（无 manifest/grant/task/runtimeSession 等） | `GET /api/v1/tenants/<tenant>/sessions/<sessionId>` → **200**（缺数据不得 500）；`missing[]` 元素 `{field,reason}`；`runtimeSession.missingReason` 等 | 各区块显示「未记录」+ backend reason 原文 + `MISSING_REASON_LABELS` 中文说明；缺失项表（`missing`）逐行显示 field/reason/说明；不补默认值、不伪造；无 5xx | API 样例 + 截图 |
| B-07 空 / 加载 / 401 / 403 / 404 | F-12；账户权限/成员条件见 §2.2/F-08 | ① 无 token 请求 `GET /api/v1/tenants/<tenant-a>/sessions` → 401；② 跨租户 `GET /api/v1/tenants/<tenant-b>/sessions`（账号非 tenant-b 成员）→ 403 `AUTHZ_DENIED`（含 requestId）；③ `GET /api/v1/tenants/<tenant-a>/sessions/<tenant-b 的 sessionId>` → 404 `RESOURCE_NOT_FOUND`；④ 空租户/筛选无结果 → 200 `{items:[]}`；⑤ 慢响应 → LoadingBlock（可选） | 空列表：EmptyBlock「该租户暂无匹配会话」；加载：LoadingBlock「正在读取租户会话…」/「正在读取会话详情（9 类信息）…」；403：`SessionErrorState`「无权访问该租户（403）」+ code + `HTTP 403` + requestId + message；404：详情「会话不存在（404）」；401：无 cookie 时 `/auth/me` 会触发全局 `get` 跳 `/auth/wecom/login`，页面级 401 状态只能在会话失效后或组件测试验证（如实记录触发方式/边界）；5xx/网络：只在环境 owner 允许的故障注入下验证，否则 NOT RUN | API 样例 + 截图（如触发） |
| B-08 只读与状态不变 | 任一用例 | 联调前后记录目标会话 `market_session.status`、`market_lease.status`、`task_run.status`（如有只读 DB 访问则查询；否则由 API 前后响应比对状态字段） | 页面无创建/装载/终止/重试按钮；执行过程网络仅 GET（UI-B 页面仅 GET /auth/me、/auth/tenants、/tenants/:id/sessions、/tenants/:id/sessions/:sessionId）；查询前后状态字段一致；不触发 LOADING | 前后状态快照 + 网络请求清单 |
| B-09 租户筛选/分页/ignoredFilters | `status`/`roleId`/`resourceId`/`cursor` | `GET /api/v1/tenants/<tenant>/sessions?status=<值>&roleId=…&resourceId=…&limit=100`；不支持的 `status` 值应在 `ignoredFilters` 返回且不 500 | 页面筛选请求路径正确；`ignoredFilters` 非空时页面有提示文案；无 nextCursor 时不显示「下一页」；空结果 EmptyBlock | API 样例 + 截图 |

### 4.4 对照 B 线字段映射的核对清单（`docs/ops/p11-dto-field-map-20261215.md`）

| 字段 | 真实 DTO 现状（核对基线） | UI 预期 | 12-16 断言方式 |
|---|---|---|---|
| UI-A 顶层 failure reason | 列表摘要与 Manifest 响应都没有失败原因字段 | 页面「未记录（原因未知）」属 human E2E，本次 BLOCKED | 节点 API smoke 只断言列表 body 没有失败字段（A-04）。code/message 只在 UI-B `skillLoad.failures` 或 `skillLoad.errorCode`（B-03） |
| UI-A `assignmentId`/`buildArtifactId` | 列表摘要没有这两字段。签名 Manifest 正文也没有 artifact id | 页面「未记录」属 human E2E，本次 BLOCKED | 节点 API smoke 不断言这两个字段出现。UI-B 用详情 `node.assignment.assignmentId` 与 `release.artifactId` |
| UI-A `lease.nonce` | Manifest 响应的 `lease.nonce` 与 `session.lease.nonce`，以及正文，都含 nonce | 页面替换为「已下发（控制台不回显）」属 human E2E，本次 BLOCKED | A-05 的节点样例必须脱敏。不得对 F-03 取 Manifest |
| UI-B `attestationDigest` | 只有 digest，无 state/expiry/valid | 显示 digest 或「未记录」；不推断 attestation 健康；缺失时给 `ATTESTATION_NOT_RECORDED` gap | 见 B-05；列出「attestation health 未补前显示未记录/不推断」 |
| UI-B `loadReport/loaded` | 详情 `skillLoad` 折入 `evidence.loaded`（现网顶层，兼容历史 `evidence.loadReport`） | 绿色 Ready 仅由 loaded 报告支撑 | 见 B-02 |
| UI-B `skillLoad.degraded/failures` | 详情条目有 `code`/`message`；校验失败时 failures 可为空而 `errorCode` 有值 | 有条目则显示 `code · message`；failures 为空时看 `errorCode` | 见 B-03 |
| UI-B 列表 `status=READY` | 列表 DTO 无 loadReport | 列表行显示「未记录」，不把 status=READY 计为已装载；指标「Loaded/Ready」固定「未记录」 | 见 B-01 |
| UI-B `node.assignment.assignmentId` | 详情已有 | 有则展示；缺失显示 `ASSIGNMENT_NOT_RECORDED` | 见 B-02/B-05 |

---

## 5. 浏览器 E2E 用例（页面级）

139 的浏览器 E2E 只做 **UI-B**（§5.4），身份是 lab human admin。**§5.3 UI-A 整段 BLOCKED**，留给 P11-B-HUMAN-READ；步骤留在这里，避免以后重写，但本次不得标 PASS。139 不跑 `AUTH_DISABLED` 渲染 smoke。

### 5.1 运行环境与方式（A/C 准备）

- 环境：Node（≥20；本机可用 Node v24），Chrome/Chromium（`CHROME_PATH` 可覆盖；默认 `C:\Program Files\Google\Chrome\Application\chrome.exe`）。
- **方案 A（推荐，零新增依赖）**：复用 `console/scripts/validate-ui.mjs` 的 CDP 模式：headless Chrome (`--headless=new --remote-debugging-port=... --user-data-dir=<临时目录>`) + WebSocket + `Runtime.evaluate`/`Page.captureScreenshot`；可把本次 E2E 脚本作为 lab 外部脚本放在 `.tasks/in-progress/P11-UI-SMOKE/`（仅骨架/说明，不纳入产品构建与依赖）。本次仅提供计划与只读预检骨架，**E2E 脚本在环境到位后按此执行**。
- **方案 B（可选）**：若环境 owner/A/C 另有 Playwright 运行环境，可在临时工具目录使用 Playwright；**不向 console/package.json 增加依赖**；截图/录屏规范相同。
- `console` 启动（见 §7）：`GOVERNANCE_API_URL=<lab 后端>` + `npm run dev`（Vite dev proxy 代理 `/api`、`/healthz`、`/auth`；`vite preview` 没有配置 proxy，不能直接用 preview 指向 lab 后端，除非另加反向代理）。
- 登录（UI-B）：在临时 Chrome profile 里用 lab human admin 完成一次登录。cookie 留在该 profile，不复制进仓库或证据。不用 `AUTH_DISABLED` 代替这次登录。
- 页面无 URL 路由：所有导航通过侧栏按钮点击完成（`运行中心` → `交付会话` / `会话可观测性`）；用 `data-current-view`、`data-view`、`data-session-id`、`data-projection`、`data-load-report`、`data-testid="delivery-projection"`、`data-field="code"`、`data-field="failure-reason"` 等属性定位断言。

### 5.2 稳定选择器 / 断言锚点

| 页面 | 锚点 |
|---|---|
| 全局 | `.global-nav button`（左栏一级导航）；`.workspace-nav nav button`（二级导航）；`.main-stage[data-current-view]`；`.workspace-body .view-content h1` |
| UI-A | `section[data-view="delivery-sessions"]`；`select[aria-label="选择 DSHResource"]`；`input[aria-label="租户"]`；`select[aria-label="会话状态筛选"]`；`.task-item`（含 `.platform-status` 徽标与文本）；`.task-detail`；`.json-view`（签名 Manifest）；文本「Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。」；`.platform-error`/`.platform-empty`/`.platform-loading`（`PlatformStates`） |
| UI-B | `section[data-view="sessions"]`；`[data-session-id]`（详情）；`[data-testid="delivery-projection"]` + `data-projection`/`data-load-report`；`.obs-projection .platform-status--success`；`.obs-session-table tbody tr`（列表）；`.obs-section[data-info="6"]`（Skill 装载）；`.obs-failure-reason[data-field="failure-reason"]` 与 `[data-field="code"]`；`.obs-gap-list`；`.obs-null`/`.obs-missing-note`；`.platform-error[role="alert"]`；`.platform-empty`/`.platform-loading` |

### 5.3 E2E-A：交付会话流程（BLOCKED，等 P11-B-HUMAN-READ）

human admin 打开「交付会话」后，`GET /api/v1/market/sessions` 返回 403 `NODE_IDENTITY_REQUIRED`。这是已知 BLOCKED（P11-B-HUMAN-READ），不是环境问题，也不是新的缺陷线索。下面步骤是解除 BLOCKED 之后的页面清单，不是 139 的验收项。本次对 E2E-A1..A7 记 BLOCKED，并引用 A-08。

| 步骤 | 操作（真实页面） | 断言 | 截图/证据名 |
|---|---|---|---|
| E2E-A1 | 打开 console → 点击一级「运行中心」→ 二级「交付会话」 | `data-current-view="delivery-sessions"`；标题「交付会话」；资源下拉从真实 `/api/v1/market/dsh/resources` 加载（非空或空态文案） | `e2e-a01-navigate.png` |
| E2E-A2 | 选择 F-01 DSHResource；查看默认列表（待装载状态集）；等待加载完成 | 列表项含 F-03 等；徽标文案为「待装载 · Manifest 就绪（MANIFEST_READY）」等；无绿色「已装载 Ready」；页面无写操作按钮 | `e2e-a02-list-pending.png` |
| E2E-A3 | 分别选择「会话状态筛选」`READY`、`DEGRADED_READY`、`LOAD_FAILED` | 对应列表项徽标/文案符合 §4.2 A-03/A-04；验证 Assigned/待装载 vs Loaded/Ready 区分；记录「全部状态」仅 pending 的观察 | `e2e-a03-ready.png`、`e2e-a03-degraded.png`、`e2e-a03-failed.png` |
| E2E-A4 | 点击 F-03/F-04 会话 → 查看详情（投影、digest、租约、Grant、交付链、签名 Manifest） | 投影/状态正确；租约 nonce 显示「已下发（控制台不回显）」；Grant 提示固定文案出现；`grantId` 与 `session.grant.status`（页面回退显示，DTO 无 `effectiveStatus`）、`grantExpiresAt` 与 API 一致；`assignmentId`/`buildArtifactId` 为「未记录」；Manifest JSON 中 nonce 已替换，`document.body.innerText` 不含哨兵值 | `e2e-a04-detail-manifest-grant.png`（画面不含 nonce） |
| E2E-A5 | 点击 F-06 LOAD_FAILED 会话 → 查看失败原因节 | code/message 当前 DTO 下为「未记录」+「未记录（原因未知）」提示；状态仍 `LOAD_FAILED`，不冒充 Ready | `e2e-a05-load-failed.png` |
| E2E-A6 | 空/错误态：选择无会话资源或状态筛选无结果；触发 403（租户不匹配/真实 SSO list/负向资源）；触发 404（如可）；断开/错误后端（如允许） | `EmptyBlock`/`ErrorBlock` 文案与 HTTP/code/message 符合 §4.2 A-07/A-08；不展示假数据；无法由真实页面稳定触发的 404/后端错误记「API 断言 + E2E NOT RUN（触发条件）」 | `e2e-a06-empty.png`、`e2e-a06-403.png`（如触发） |
| E2E-A7 | 只读检查：切换状态/刷新/查看详情期间抓取 Network 请求 | 仅 GET（`/api/v1/market/dsh/resources`、`/api/v1/market/sessions`、`.../manifest`）；无 POST/PUT/DELETE；无创建/装载/终止入口 | `e2e-a07-network.txt` |

### 5.4 E2E-B：会话可观测性流程（139 的浏览器 E2E；lab human admin）

| 步骤 | 操作（真实页面） | 断言 | 截图/证据名 |
|---|---|---|---|
| E2E-B1 | 打开 console → 点击一级「运行中心」→ 二级「会话可观测性」 | `data-current-view="sessions"`；标题「会话可观测性」；租户来自登录态（`/auth/me`/`/auth/tenants`）；指标「Loaded/Ready」显示「未记录」；列表含夹具会话 | `e2e-b01-list.png` |
| E2E-B2 | 点击 F-04 S_READY 行 → 详情 | `data-session-id` 正确；`[data-testid="delivery-projection"]` `data-projection="loaded"`、`data-load-report="yes"`；绿色 `platform-status--success`「Loaded / Ready」；Ready 计数 1；`skillLoad` loaded 表有行；展开 manifest 折叠体正常（如展开需检查 nonce，见 §8 风险） | `e2e-b02-ready-detail.png` |
| E2E-B3 | 返回列表 → 点击 F-07 S_NO_REPORT 行 | `data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、非 success；note 说明只有 Assignment/SessionManifest；Ready 计数 0 | `e2e-b03-unrecorded-detail.png` |
| E2E-B4 | 返回列表 → 点击 F-05 S_DEGRADED 行、F-06 S_LOAD_FAILED 行 | F-05：`data-projection="degraded"`、label「降级就绪 DEGRADED_READY」、非 success；degraded 表 `code · message`；F-06：`data-projection="load_failed"`、label「加载失败 LOAD_FAILED」、danger；有 failures 时表显示 `code` 与 `code · message`，failures 为空时页面展示 `skillLoad.errorCode`；空字段显示「未记录」 | `e2e-b04-degraded.png`、`e2e-b04-failed.png` |
| E2E-B5 | 点击 F-02/F-09 资源/节点/attestation 缺失会话 | `.obs-gap-list` 显示对应 code+说明；`MissingNote` 显示 reason 原文/中文；有 digest 时不出现推断性「有效/健康」文案；attestation health 未补前保持未记录/不推断 | `e2e-b05-gaps.png` |
| E2E-B6 | 空/错误：筛选无结果 → 空态；403/404/401 按 §4.3 B-07 触发条件执行 | `EmptyBlock` / `SessionErrorState` 文案与 API 匹配；不可稳定触发项如实 `NOT RUN（原因）` | `e2e-b06-empty.png`、`e2e-b06-error.png`（如触发） |
| E2E-B7 | 只读/状态不变：流程前后记录会话状态（API/只读 DB），抓取 Network | 仅 GET；状态字段前后一致；不触发 LOADING；页面无写操作按钮 | `e2e-b07-network.txt` + 状态快照 |

### 5.5 截图/录屏命名与保存路径

- 目录：`.tasks/in-progress/P11-UI-SMOKE/`
  - `screenshots/<YYYYMMDD>-<env>-<case>-<step>[-pass|fail].png`（例：`20261216-lab-e2e-a04-detail-manifest-grant-pass.png`）
  - 可选录屏：`videos/<YYYYMMDD>-<env>-<case>.webm`（若运行环境支持；不强制）
  - `api/<YYYYMMDD>-<env>-<case>-<endpoint>.sanitized.json`（脱敏 API 样例）
  - `runs/<YYYYMMDD>-<env>-preflight.json`、`runs/<YYYYMMDD>-<env>-network.txt`、`runs/<YYYYMMDD>-<env>-status-before-after.json`
- 每个截图/录屏在 `evidence.md` 中登记：文件名、对应用例、时间、操作步骤、断言结果。
- **画面/文件内不得出现**：cookie/token、Authorization、`lease.nonce` 真值、密码、私钥、生产数据；对象 ID 可保留并标注环境。

---

## 6. 证据与退出条件

### 6.1 证据清单（12-16 执行后写入 `.tasks/in-progress/P11-UI-SMOKE/evidence.md`）

1. **环境标签**：`lab` / `integration` + 环境名、后端地址（非生产）、后端版本/commit、迁移号（如可知）、console 分支/commit、Node/Chrome 版本、执行时间（含时区）。
2. **对象 ID 清单**：`sessionId` 列表（按状态）、`resourceId`、`grantId`、`assignmentId`、`leaseId`、`manifestRef`、租户 ID（与夹具 F-01..F-12 对应）。
3. **API 响应脱敏样例**：UI-A 节点 mTLS 的会话列表（A-02/A-03/A-04/A-07/A-08/A-09）、非 `MANIFEST_READY` 的 Manifest（A-05，F-04/F-05/F-06/F-07）、human admin 的资源目录（A-01，如已调用）、UI-B 列表与详情（至少 F-04/F-05/F-06/F-07/F-09）。nonce 写成 `[REDACTED_NONCE]` 或删掉。不保存 Cookie、Authorization、客户端证书。F-03 的 Manifest 只有 humanRead 样例或 NOT RUN。
4. **浏览器截图/录屏**：覆盖可执行的 E2E-B1..B7。E2E-A 记 BLOCKED，不要求截图。
5. **断言结果表**：A-01..A-10、B-01..B-09、E2E-A/B 各标 `PASS` / `FAIL` / `BLOCKED` / `NOT RUN`。E2E-A 与 A-05/A-06/A-10 的预期结论是 BLOCKED（P11-B-HUMAN-READ），不是未填。
6. **通过/失败记录与缺陷**：FAIL/BLOCKED 写明现象、期望、脱敏响应、是环境问题还是产品口径、下一步。UI-A human 403 的下一步是 P11-B-HUMAN-READ，不是再试登录。**不静默跳过。**
7. **环境不可得时的记录**：若 12-16 环境未就绪，证据文件写明「环境未提供：× 项；已执行：预检/命令；结果：NOT RUN」，不得用单元测试、mock 或历史记录替代真实联调结论。
8. **边界声明**：证据文件固定声明「本证据仅覆盖 lab/integration 联调，不构成生产验收，不改变 P11 准入状态（CONDITIONALLY ADMITTED / CONDITIONAL ACCEPT 等既有状态保持）」。

### 6.2 退出条件（12-16 联调完成判定）

**必须全部满足（lab/integration）**：
- [ ] 环境标签、后端 URL、UI-B human admin、UI-A 节点 mTLS、租户绑定已记录，且非生产。未使用生产凭据或数据。
- [ ] F-01～F-12 可执行项已按执行面记录。UNKNOWN/DRIFT、不可构造的 Grant、以及做不到的跨租户，标 `NOT RUN（原因）`。不伪造。
- [ ] UI-A 节点 mTLS API smoke：A-02/A-03/A-04/A-05/A-07/A-08/A-09 有 PASS/FAIL/NOT RUN 与脱敏样例。A-05 只覆盖非 `MANIFEST_READY`，且调用后状态不是 `LOADING`。F-03 Manifest 为 humanRead 或 NOT RUN。human 列表 403 记为 BLOCKED（P11-B-HUMAN-READ），不是环境阻塞，也不是新缺陷。E2E-A 为 BLOCKED，没有被写成 PASS。
- [ ] UI-B human E2E：Ready 只由 loaded 报告支撑（assignment、manifest、`status=READY` 都不算）、DEGRADED_READY / LOAD_FAILED（failures 或 `errorCode`）、UNKNOWN/DRIFT 边界、attestation 只显示 digest、空/错误/403/404 有记录。
- [ ] 浏览器 E2E 只要求 §5.4（E2E-B）。截图在 `.tasks/in-progress/P11-UI-SMOKE/`。只读：仅 GET。节点 Manifest 没有把任何 `MANIFEST_READY` 会话改成 `LOADING`。
- [ ] 证据里没有 `AUTH_DISABLED` 结果，也没有渲染 smoke。
- [ ] 所有 FAIL/BLOCKED 已写下一步。证据无 nonce、cookie、证书、私钥。

**失败/条件出口**：
- UI-B 的 P0 失败（无 loadReport 仍显示绿色、nonce 泄漏、列表把 `status=READY` 画成已装载、403/404 被吞成空数据）→ 结论 **FAIL（有缺陷）**。不改产品代码凑绿。
- UI-A human 浏览器 403 是已确认口径，记 BLOCKED，**不算**这次联调 FAIL，也不阻塞 139。UI-A 生产可用性仍依赖 P11-B-HUMAN-READ。
- 仅环境或夹具缺失 → **NOT RUN / BLOCKED（原因）**，不冒充通过。

**明确不产出的结论**：不写生产验收、不写生产准入、不改变 P11 生产闭环判断；不把夹具页当验收入口。

---

## 7. 命令/脚本骨架（可选，实际执行前按环境填写）

> PowerShell 为例；所有 URL/凭据用环境变量，不写入仓库 `.env` 或证据文件。清理/回滚见 §7.5。

### 7.1 环境变量（只在当前 shell）

```powershell
$env:LAB_GOVERNANCE_URL = "https://<lab-host>:<port>"   # 必须是 lab/integration，禁止生产
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"  # 可选
# UI-B human admin：cookie 只放当前进程，不入库、不进证据
# $env:LAB_COOKIE = "<session-cookie>"
# UI-A：节点 mTLS。证书路径由环境 owner 提供，放在仓库外。不要设置 AUTH_DISABLED。
```

### 7.2 只读预检（先跑，确认环境可达/身份/租户/夹具）

```powershell
# 1) 健康与身份（不落 cookie）
Invoke-RestMethod "$env:LAB_GOVERNANCE_URL/healthz"
Invoke-RestMethod "$env:LAB_GOVERNANCE_URL/auth/me" -Headers @{ Cookie = $env:LAB_COOKIE }
Invoke-RestMethod "$env:LAB_GOVERNANCE_URL/auth/tenants" -Headers @{ Cookie = $env:LAB_COOKIE }

# 2) 预检脚本（只 GET；自动 redact nonce；输出到 runs/，不写后端）
node .tasks/in-progress/P11-UI-SMOKE/preflight.mjs `
  --base $env:LAB_GOVERNANCE_URL `
  --tenant "tenant-a" `
  --resource "<F-01 resourceId>" `
  --out ".tasks/in-progress/P11-UI-SMOKE/runs/preflight.json"
```

说明：`preflight.mjs` 使用 human cookie，适合 UI-B 与资源目录预检。认证开启时，它打到的 `GET /api/v1/market/sessions` 预期 403 `NODE_IDENTITY_REQUIRED`（A-08，已知 BLOCKED）。不要为此打开 `AUTH_DISABLED`，也不要把这个 403 写成环境故障或新缺陷。节点 mTLS 的列表和 Manifest（跳过 F-03）另发请求，不经过这个 cookie 脚本。它不是验收脚本。

### 7.3 启动 console dev 指向 lab 后端

```powershell
Set-Location console
npm ci                                    # 若 node_modules 不存在（锁定依赖）
$env:GOVERNANCE_API_URL = $env:LAB_GOVERNANCE_URL
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

要点：
- `console/vite.config.ts` 读取服务端环境变量 `GOVERNANCE_API_URL`（默认 `http://localhost:3000`），并配置 `server.proxy` 代理 `/api`、`/healthz`、`/auth`；改 env 后需重启 dev server。
- **`vite preview` 无 proxy 配置**：不要用 `npm run preview` 直接指向 lab 后端；如需 preview，另配反向代理（属环境 owner/A/C 运维，不改产品配置）。
- 若 lab 后端为 HTTPS 且使用私有 CA：为 Vite 进程设置 `NODE_EXTRA_CA_CERTS=<lab-ca.pem>`（CA 放仓库外/临时目录），不要关闭 TLS 校验；若代理仍因证书报错，向环境 owner 确认 lab 是否提供内网 HTTP 端点。
- 浏览器登录：UI-B 用 lab human admin。不要用 `AUTH_DISABLED` 打开控制台。

### 7.4 执行顺序

1. 填 §2.1，并收集 F-01..F-12 的真实 ID。期望 JSON 以当次响应为准，不照抄夹具文档片段。
2. 跑 §7.2 的 human 预检（健康、`/auth/me`、租户、资源目录、UI-B）。UI-A 列表 403 按 A-08 归档。
3. 用节点 mTLS 做 §4.2：列表（A-02、A-03、A-04、A-07、A-08、A-09），以及非 `MANIFEST_READY` 的 Manifest（A-05，可选 A-06）。跳过 F-03 的节点 Manifest。记录调用前后状态。
4. 启动 console dev（§7.3），用 human admin 做 §4.3 与 §5.4（E2E-B）。E2E-A 记 BLOCKED（已知，等 P11-B-HUMAN-READ）。
5. 汇总到 `.tasks/in-progress/P11-UI-SMOKE/evidence.md`。
6. 核对 §6.2。不改产品代码，不用 `AUTH_DISABLED`。

### 7.5 清理与回滚

- 停止 Vite dev 进程与 headless Chrome；删除临时 Chrome profile（参考 `validate-ui.mjs` 的 `rm` 清理）。
- 清除当前 shell 的 `GOVERNANCE_API_URL`/`LAB_COOKIE` 等临时环境变量；删除临时 cookie 文件；确认 `git status` 不包含 `.env`/cookie/日志/截图外的运行时文件。
- 夹具清理按 §2.1 E-09 与 Owner/环境 owner 约定执行（默认不删除共享 lab 数据；只清理本次创建的临时对象/按标记保留待复盘）；**不执行生产清理/回滚**。
- 本任务只交付 docs + `.tasks/in-progress/P11-UI-SMOKE/` 模板/只读骨架；回滚方式为删除本次新增文档/模板文件或回退本分支提交；不改产品/后端/数据库/契约，无需运行时回滚。

---

## 8. 已知风险、观察项与待确认

| # | 事项 | 影响/处理 |
|---|---|---|
| R-01 | **UI-A human 列表 403 是已知 BLOCKED**。`mkt.session.list` 登记为 human，handler 要求 `auth.nodeId` 或 `auth.serviceId`，human admin 返回 403 `NODE_IDENTITY_REQUIRED` | 不是环境阻塞，不是缺陷线索，不新开缺陷。139 用节点 mTLS 做 API smoke。浏览器 human E2E 保持 BLOCKED，跟踪 **P11-B-HUMAN-READ**。139 不阻塞于该任务。不用 `AUTH_DISABLED` |
| R-02 | **UI-A 默认状态筛选**：无 `status` 时只返回 `MANIFEST_READY`/`LOADING`/`LOAD_FAILED` | 节点 API smoke 用 query `status=` 覆盖 READY / DEGRADED_READY。不要把默认列表里没有它们当成丢数据 |
| R-03 | **UI-A 摘要没有失败原因 / assignmentId / buildArtifactId** | 节点 API smoke 不断言这些字段存在。页面「未记录」留到 human E2E 解除 BLOCKED 之后。失败原因以 UI-B `skillLoad` 为准 |
| R-04 | **UI-B UNKNOWN/DRIFT 真实后端不可构造** | `market_session_status_chk`/`market_ready_evidence_status_chk` 不允许；不可构造时记 `NOT RUN（schema 约束；由 console 单测覆盖）`，不伪造夹具、不改 schema |
| R-05 | **UI-B Manifest 原文可能显示 lease.nonce**：`SessionObservabilityPage.tsx` 展开 `data.manifest.manifest` 时直接 `JSON.stringify`，无 nonce 脱敏；后端签名 Manifest 正文含 `lease.nonce`（`session-manifest.ts` 构建） | 12-16 联调时在 UI-B 展开 Manifest 原文，若真实响应/页面出现真实 nonce，**记录为安全/缺陷观察项**（本任务不改代码）；证据样例必须脱敏；不要把该现象写成「页面不渲染 lease nonce」通过 |
| R-06 | **attestation health 字段缺失** | DTO 只有 digest；UI 不推断有效/健康，显示 digest 或未记录；P1 待 B 线契约 |
| R-07 | **UI-A 资源门禁只有节点/服务身份走得到** | human 在门禁前已是 `NODE_IDENTITY_REQUIRED`。`SHR_*` 只记在节点 API smoke。主资源须 `REGISTERED` 且 attestation 有效 |
| R-08 | **403/404 浏览器触发条件** | UI-B 租户下拉只列成员租户，跨租户 403 需无成员账号或 `/auth/tenants` 不返回该租户；404 需列表后会话被删（或直接 API）；不可稳定触发时 API 断言 + 组件测试证据，E2E 记 `NOT RUN（触发条件）` |
| R-09 | **preview 无 proxy** | 用 dev 或另加反向代理；不要误用 `npm run preview` 导致 `/api` 404 误判 |
| R-10 | **两套夹具编号** | 主线 `5eb6b7c` 的夹具说明 §3 用 F1–F7，本计划用 F-01～F-12。身份节里的「F3 MANIFEST_READY」对的是本计划 **F-03**，不是夹具表里那条 DEGRADED 的 F3。按状态名对齐，以真实 DTO 为准 |
| R-11 | **节点 Manifest 会改 `MANIFEST_READY`** | 非 humanRead 的 GET 只把 `MANIFEST_READY` 更新成 `LOADING`。节点 smoke 跳过 F-03。调用后若状态变了，记 FAIL，并把会话留在证据里，不要再改回去冒充只读 |
| R-12 | **`mkt.session.list` 的 route caller 仍是 human** | shadow 下节点请求可能进到 handler；enforce 下可能在 handler 前被拒。两种都按实际 HTTP/code 记录。不要改用 `AUTH_DISABLED` 把拒绝变成 200。节点专用路由 `GET /api/v1/nodes/:nodeId/sessions` 不在本次 UI-A smoke 范围（UI 调的是 `/api/v1/market/sessions`） |

---

## 9. 参考（夹具说明 `5eb6b7c`；计划首版 `7f0a53e`）

- `docs/ops/p11-ui-dto-consumption-20261215.md`（真实 DTO 与字段消费；断言以此为准）
- `docs/ops/p11-backend-smoke-fixtures-20261216.md` @ `5eb6b7c`（Owner A 与 Manifest 副作用边界；以真实 DTO 为准）
- `docs/ops/p11-dto-field-map-20261215.md`（140 字段映射；139 联调口径）
- B 线任务 **P11-B-HUMAN-READ**（本仓库尚无专文；UI-A human 读路径与生产可用性依赖它，139 不阻塞于它）
- `docs/ops/p11-ui-b-acceptance-20261215.md`（UI 范围 CONDITIONAL ACCEPT；条件：真实后端 smoke + 浏览器 E2E）
- `.tasks/in-progress/P11-UI-A/evidence.md`、`.tasks/in-progress/P11-UI-B/evidence.md`
- `docs/contracts/session-observability.md`（列表/详情 DTO、缺失语义、权限/租户）
- `console/src/components/platform/DeliverySessionPages.tsx`、`SessionObservabilityPage.tsx`、`market-utils.ts`、`sessionObservabilityApi.ts`
- `console/src/types/sessionObservability.ts`（`deliveryProjection`、`resourceAvailabilityGaps`）
- `console/vite.config.ts`（`GOVERNANCE_API_URL` / dev proxy）
- `governance/src/delivery/session-api.ts`（UI-A 列表/Manifest 契约与 handler 认证事实）
- `governance/src/delivery/session-observability.ts`（UI-B DTO 来源；`loadReport`/`evidence.loaded` 兼容）
- `governance/db/migration-v32-deliv-session.sql`（状态 CHECK 约束）
- `console/scripts/validate-ui.mjs`（现有 CDP 浏览器验证模式，可复用）
- `.tasks/in-progress/P11-UI-SMOKE/`（本次新增：`README.md`、`evidence-template.md`、`preflight.mjs` 只读预检骨架）
