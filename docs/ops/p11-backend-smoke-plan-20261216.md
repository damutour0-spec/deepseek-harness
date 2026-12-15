# P11-139 联调计划：真实后端 smoke + 浏览器 E2E（2026-12-16）

- 任务：P11-139（Owner 2026-12-15 定：Owner/环境 owner 提供 lab/integration 环境与夹具，12-16 联调）
- 依据：`docs/ops/p11-dto-field-map-20261215.md`、`docs/ops/p11-ui-b-acceptance-20261215.md`、`.tasks/in-progress/P11-UI-A/evidence.md`、`.tasks/in-progress/P11-UI-B/evidence.md`、`docs/contracts/session-observability.md`
- 基线：`origin/feat/eaagp001-ontology-skill` @ `2425c29`（fetch 后新建分支 `docs/p11-139-backend-smoke-plan`）
- 性质：**计划 / 检查清单 / 证据模板 + 可选只读预检脚本骨架**；不改产品代码/后端/契约/schema，不碰生产
- 当前状态：**计划已出；联调执行 NOT RUN（等待 Owner/环境 owner 提供 lab/integration 环境与夹具，等待 B 线确认夹具字段说明）**
- 声明：本计划及后续产出的 12-16 联调证据只代表 **lab/integration 联调结果**，不构成生产验收、不改变 P11 准入状态；环境不可得时如实记 `NOT RUN`

---

## 1. 角色、边界与不做什么

| 角色 | 12-16 前提供 | 12-16 负责 |
|---|---|---|
| Owner / 环境 owner | lab/integration 后端 URL、认证方式与测试账号、租户/成员、夹具对象（DSHResource/Grant/会话/Ready 证据）、允许的清理方式、必要时只读 DB 访问或夹具重置窗口 | 保持 lab 可用；确认非生产；协助定位环境/数据问题 |
| B 线 | 按 `docs/ops/p11-dto-field-map-20261215.md` 确认 Session/Observability 夹具字段说明与期望响应样例；确认已知缺字段的预期「未记录」口径 | 联调时对齐字段/夹具口径；记录需契约变更的缺陷（不在本次改后端） |
| A/C | 浏览器运行环境（Node + Chrome/Playwright 或现有 console dev + 浏览器）、本计划与证据模板、只读预检脚本 | 执行 API→UI smoke 与浏览器 E2E；保存脱敏证据；记录 PASS/FAIL/NOT RUN |

**明确不做**：
- 不使用生产 URL、生产账号、生产数据；不执行生产只读/写入操作，不写生产验收/准入结论。
- 不改 console 产品代码、governance/node-agent 代码、DB migration、API 契约；本任务只新增文档与 `.tasks/in-progress/P11-UI-SMOKE/` 证据模板/只读骨架。
- 不在 UI 上创建/装载/终止/重试会话，不调用 `POST /api/v1/market/sessions`、`POST .../ready`、`POST .../lease/renew` 等写接口；**不把夹具页/夹具数据当验收入口**。
- 不用 mock/拦截改写响应冒充真实后端联调；不把单元测试（vitest/jsdom）结果写成真实后端 smoke 通过。
- 证据中不保存 cookie/token、`lease.nonce` 真值、私钥、生产数据；对象 ID 可按脱敏规则保留。

---

## 2. 环境与前置（待 Owner/环境 owner 提供，A/C 自备浏览器环境）

### 2.1 环境事实清单（执行前必须填完并写入证据）

| # | 项 | 具体要求 / 期望值 | 提供方 | 状态 |
|---|---|---|---|---|
| E-01 | 环境标签 | `lab` 或 `integration`；记录环境名、主机/端口、部署版本/commit、迁移号 | Owner/环境 owner | 待提供 |
| E-02 | 后端基址 | lab/integration 的 governance URL（如 `https://<lab-host>:<port>`）；`GET /healthz` = 200；**禁止生产域名** | Owner/环境 owner | 待提供 |
| E-03 | 认证方式 | 二选一并在证据中标注：① 真实 SSO（企业微信 OAuth，浏览器 cookie；API smoke 用临时 cookie，仅放环境变量，不落仓库）② lab 专用 `AUTH_DISABLED=true` dev 身份（仅 lab，生产禁止） | Owner/环境 owner | 待提供 |
| E-04 | 测试账号/身份 | SSO 模式：测试账号 `userId`、角色/动作（至少 `mkt.session.read`、`mkt.resource.read`；普通成员另需 policy 允许）、默认租户、租户成员列表；记录角色类别（admin / 普通成员 / 无成员），不记录密码/cookie | Owner/环境 owner | 待提供 |
| E-05 | 租户与成员 | 至少 `tenant-a`（测试账号为成员）与 `tenant-b`（测试账号**不是**成员，用于跨租户 403/404）；夹具资源/会话 `tenant_id`/`resource_tenant_id` 一致 | Owner/环境 owner | 待提供 |
| E-06 | DSHResource 夹具 | 字段见 §3 F-01/F-02；UI-A 列表会走资源门禁，主资源需 `registrationStatus=REGISTERED` 且 attestation 有效（`VALID`/`EXPIRING`） | Owner/环境 owner + B 线确认 | 待提供 |
| E-07 | Grant 夹具 | 字段见 §3 F-06/F-07（grantId、status/effectiveStatus、expiresAt；ACTIVE 与 REVOKED/EXPIRED 两组） | Owner/环境 owner + B 线确认 | 待提供 |
| E-08 | 会话与 Ready 证据夹具 | §3 F-03～F-05/F-08～F-10 各状态至少 1 条；含 `market_session`、`market_session_manifest`、`market_lease`、`market_ready_evidence`（按需）与关联对象 | Owner/环境 owner + B 线确认 | 待提供 |
| E-09 | 清理/重置 | 12-16 结束后如何清理本次夹具；A/C 是否可删除自己创建的临时对象；禁止删除共享数据/改后端 schema | Owner/环境 owner | 待提供 |
| E-10 | 浏览器运行环境（A/C） | Node（仓库基线 Node ≥20，本机已用 v24）；Chrome（默认 Windows 路径，可用 `CHROME_PATH` 覆盖，CI 为 `/usr/bin/google-chrome`）；方案见 §6；可选 Playwright（当前仓库未安装，不得为本次计划擅自加产品依赖） | A/C | A/C 自备 |
| E-11 | console 启动方式（A/C） | `console/` 执行 `npm ci`（若未装依赖）；`GOVERNANCE_API_URL=<E-02>` 启动 Vite dev（proxy `/api`、`/healthz`、`/auth`） | A/C | A/C 自备 |
| E-12 | 只读预检脚本 | `.tasks/in-progress/P11-UI-SMOKE/preflight.mjs`（仅 GET，默认脱敏输出） | A/C | 已提供骨架 |

### 2.2 认证/接口关键事实（影响 12-16 可执行性，必须在环境确认时拍板）

1. **生产必须 `AUTH_DISABLED=false`**；`AUTH_DISABLED=true` 仅可用于 lab/integration，且不能作为生产权限/验收结论。
2. **`AUTH_DISABLED=true` 的 dev 身份**：`GET /auth/me` 返回 `{ userId: 'dev', roles: ['admin'], tenantIds: ['default'], defaultTenantId: 'default' }`，`GET /auth/tenants` 返回 `[{ tenantId: 'default', isDefault: true }]`（`governance/src/auth.ts`）。因此该模式下夹具租户需用 `default`（或由环境 owner 说明实际配置），且跨租户成员校验/PDP 被跳过，**不能验证真实跨租户 403**。
3. **UI-A 列表接口的认证事实（需 Owner/环境 owner 确认）**：`GET /api/v1/market/sessions?resourceId=…` 的 handler 仅支持 `AUTH_DISABLED=true`、节点 mTLS、或服务身份；**真实人类 SSO 登录（非 AUTH_DISABLED）调用会返回 403 `NODE_IDENTITY_REQUIRED`**（`governance/src/delivery/session-api.ts` GET list handler）。同时该路由在 `route-security` 登记为 human 主体。12-16 执行前需环境 owner 明确：
   - 若 lab 用 `AUTH_DISABLED=true`：UI-A 列表可用（handler 走 dev 分支并按 query `tenantId`），但须在证据中标注 dev 模式、租户为 `default`；
   - 若 lab 用真实 SSO：UI-A 列表预期 403（记录为阻塞/缺陷线索，不在本任务改后端），UI-A 只能验证 403 错误态，或由 Owner 另行提供满足 E-01 合法身份的执行方式。
   
   无论哪种模式，**不要**用节点/服务身份直接调 `GET …/manifest`：非 humanRead 路径会把首次取 Manifest 的会话置为 `LOADING`（写副作用），违背只读 smoke 约定。
4. **UI-A 列表默认状态过滤**：不传 `status` 时后端默认只返回 `PENDING_SESSION_STATUSES = ['MANIFEST_READY','LOADING','LOAD_FAILED']`（`session-store.ts`）；`READY`/`DEGRADED_READY` 等需在页面「会话状态筛选」选中对应状态（会带 `status=…`）才能看到。这是 12-16 预期行为，不应当成「会话丢失」；必要时记录为观察项。
5. **UI-A 资源门禁**：列表请求会对所选 `resourceId` 执行资源门禁；资源非 `REGISTERED` 或 attestation 缺失/过期会返回 403 `SHR_*`（如 `SHR_TENANT_MISMATCH`、`SHR_ATTESTATION_INVALID`、`SHR_RESOURCE_SUSPENDED`）。主夹具资源需满足门禁；负向资源用于错误态用例。
6. **UI-B 认证**：`GET /api/v1/tenants/:tenantId/sessions` 与详情要求人类身份 + `mkt.session.read` + 租户成员（`AUTH_DISABLED=true` 时跳过）；节点/服务身份 403 `HUMAN_ONLY`；无 token 401；跨租户 403 `AUTHZ_DENIED`；`sessionId` 不属于该租户 404 `RESOURCE_NOT_FOUND`（不泄露其他租户存在性）。
7. **UI-A Manifest 响应**：`GET /api/v1/market/sessions/:sessionId/manifest` 返回 `{ manifest, session, lease, serverTime }`，header 含 `X-EAAGP-Manifest-Digest`、`Cache-Control: no-store`；`manifest.lease.nonce` 与 `lease.nonce` 真实存在，**UI-A 渲染前脱敏、证据样例必须脱敏**；`session.grant` 当前返回 `{ grantId, status, expiresAt }`（UI 会回退用 `status` 当 `grantEffectiveStatus` 展示）。

---

## 3. 数据/夹具需求（请 B 线按字段映射 + 夹具说明确认）

> 以下为计划要求，**尚待 B 线确认字段映射/夹具说明/期望响应样例**（`docs/ops/p11-dto-field-map-20261215.md` §3）。夹具只用于 lab/integration，不代表生产数据；不把夹具数据当验收入口。

| 夹具 ID | 场景 | 必需字段/构造要求（DB/API 事实） | 期望 UI 断言 | 确认 |
|---|---|---|---|---|
| F-01 | 主 DSHResource（UI-A/UI-B 正向） | `flt_dsh_resource`：`resourceId`、`tenantId=tenant-a`、`nodeId`、`runtimeInstanceId`、`displayName`、`registrationStatus=REGISTERED`、`attestation.digest` 非空且未过期（`attestation_expires_at` 未来；state `VALID`/`EXPIRING`）；关联 `runtime_instance`（runtimeVersion/observedArtifactId/observedDigest/status/acceptNewTasks/lastHeartbeat）与 `runtime_assignments`（assignmentId/state/desiredReleaseId/observedArtifactId/observedDigest/acceptNewTasks/lastHeartbeat） | UI-A 资源下拉有该资源；选中后列表可加载；UI-B 详情 node/assignment/runtime 段有值，无 attestation 缺失 gap | 待 B 确认 |
| F-02 | 负向/缺口 DSHResource（按需 2 个） | ① `REGISTERED` 但 `attestation_digest` 缺失或已过期（或 `registrationStatus=SUSPENDED`）用于 UI-A 列表 403/资源门禁错误与 UI-B attestation 缺失；② 无 `runtime_assignments` 行 / 无 `runtime_instance` 行档 | UI-A 选该资源列表报 `HTTP 403 SHR_*`（ErrorBlock）；UI-B `ATTESTATION_NOT_RECORDED`/`ASSIGNMENT_NOT_RECORDED` 缺口与 `assignment` 段缺失提示 | 待 B 确认 |
| F-03 | 会话 S_MANIFEST_READY | `market_session.status=MANIFEST_READY`；tenant/resource 一致；`manifestRef` 由列表返回；`expires_at` 未来；关联有效 manifest+lease+grant（lease 含可识别 nonce 哨兵值） | UI-A 列表（默认状态即含 `MANIFEST_READY`）徽标「待装载 · Manifest 就绪（MANIFEST_READY）」；详情交付投影 Assigned/待装载；不出现 Ready；Manifest/租约/Grant/证据区可展示，nonce 不出现真值 | 待 B 确认 |
| F-04 | 会话 S_READY（有 loadReport/loaded） | `market_session.status=READY`；`market_ready_evidence` 有最近一条 `status=READY`，`evidence.loaded`（现网顶层）或 `evidence.loadReport.loaded` 至少 1 条 `LOADED`，`degraded=[]`、`failures=[]`；manifest+lease+assignment+node 齐全 | UI-B 详情 `[data-testid="delivery-projection"]` `data-projection="loaded"`、`data-load-report="yes"`、绿色 `platform-status--success`「Loaded / Ready」；Ready 计数 1；loaded 表有内容；UI-A 选 `READY` 筛选后徽标「已装载 · Ready（READY）」；UI-B 列表行仍显示「未记录」（列表无 loadReport），raw 状态 READY | 待 B 确认 |
| F-05 | 会话 S_DEGRADED | `market_session.status=DEGRADED_READY`；`market_ready_evidence.status=DEGRADED_READY`（DB 允许值：`READY`/`DEGRADED_READY`/`FAILED`）；`degraded[]` 至少 1 条含 `code`+`message`；`failures=[]` | UI-B 详情 `data-projection="degraded"`，label「降级就绪 DEGRADED_READY」，tone warning（非 success）；degraded 表显示 `code · message`；UI-A 选 `DEGRADED_READY` 筛选后徽标「已装载 · 降级就绪（DEGRADED_READY）」（非绿色 Ready） | 待 B 确认 |
| F-06 | 会话 S_LOAD_FAILED | `market_session.status=LOAD_FAILED`；`market_ready_evidence.status=FAILED`（或按 B 确认构造）且 `failures[]` 含 `code`+`message`（如 `DIGEST_MISMATCH · …`）；`loaded=[]` | UI-B 详情 `data-projection="load_failed"`，label「加载失败 LOAD_FAILED」，failures 表 `data-field="code"` 为 code、`data-field="failure-reason"` 为 `code · message`；UI-A 详情「装载失败原因」当前 DTO 无失败字段 → 显示「未记录」/`未记录（原因未知）`（见 §5.3） | 待 B 确认 |
| F-07 | 会话 S_NO_REPORT（无 loadReport 但有 Assignment） | `market_session.status=READY`（或 `ACTIVE`），无 `market_ready_evidence` 行；有 `runtime_assignments`、`market_session_manifest`、`market_lease`；`missing` 含 `READY_EVIDENCE_NOT_RECORDED` | UI-B 详情 `data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、tone neutral（不是绿色）；note 提示只有 Assignment / SessionManifest；Ready 计数 0；UI-B 列表指标「Loaded/Ready」固定「未记录」 | 待 B 确认 |
| F-08 | 跨租户/403 夹具 | `tenant-b` 有资源+会话（如 `S_B`）；测试账号仅 `tenant-a` 成员；`tenant-a` 中请求 `tenant-b` 会话详情→404；请求 `tenant-b` 列表→403（需真实 SSO 或成员校验生效） | 见 §5/§6 的 403/404 断言；`AUTH_DISABLED=true` 下跨租户 403 不可构造，如实记 NOT RUN/仅组件测试 | 待 B 确认 |
| F-09 | 有/无 attestationDigest 夹具 | 同一 `tenant-a` 下：一条会话节点 `attestationDigest` 非空；另一条（或通过 F-02 资源）`attestationDigest=null`；UI-B 详情 `node` 字段与 `resourceAvailabilityGaps` | 有 digest：显示 digest（可 shortDigest），不推断健康/有效；无 digest：字段「未记录」且 gap 列表含 `ATTESTATION_NOT_RECORDED` + 说明；**attestation health（state/expiry/valid）DTO 未提供前不得推断** | 待 B 确认 |
| F-10 | Grant 过期/撤销（如可构造） | ACTIVE Grant + 任一会话（F-03/F-04）；另构造 `REVOKED`（revoke API 或 lab 夹具）与 `EXPIRED`（expiresAt 过去/expire API，注意创建时 API 校验未来时间）；`session.grant_id` 指向对应 Grant | UI-A Grant 区：`grantId`、`grantEffectiveStatus`（或回退 `status`）显示 `REVOKED`/`EXPIRED`、`grantExpiresAt`；固定提示「Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。」仍在；不推断有数据权限；记录不可构造项 | 待 B 确认 |
| F-11 | 无 manifest/无 task/无 runtimeSession 的 legacy 会话（可选） | 会话无 `market_session_manifest`/`market_grant`/`task_run` 绑定；`missing` 含 `MANIFEST_NOT_RECORDED`/`PDP_DECISION_NOT_RECORDED`/`TASK_NOT_RECORDED`/`RUNTIME_SESSION_NOT_RECORDED` 等 | UI-B 详情各区 `NullSection`/`MissingNote` 显示「未记录」+ backend reason 原文 + 中文说明；HTTP 200 不 500；不伪造数据 | 待 B 确认 |
| F-12 | 空状态租户/资源 | 一个无会话的资源（或在 UI-A 用不匹配状态筛选）；一个无会话租户（或 UI-B 筛选无结果） | UI-A EmptyBlock「该资源暂无匹配会话」/「暂无已注册 DSHResource」/「先选择 DSHResource」；UI-B EmptyBlock「该租户暂无匹配会话」 | 待 B 确认 |

**夹具字段说明打印/确认要求（B 线）**：
- 为每条夹具给出：夹具 ID、所属租户、`sessionId`/`resourceId`/`grantId`/`assignmentId`/`manifestRef`/`leaseId`、状态、`skillLoad` 期望摘要（loaded/degraded/failures 条目数量与 code/message）、`missing[]` 期望 reason、以及脱敏后的期望响应样例（至少列表/详情/Manifest 各 1 份）。
- 明确 `evidence.loaded` 顶层写法（现网 node-agent）与 `evidence.loadReport.*` 历史写法的夹具选择；至少 F-04 覆盖现网顶层写法，若可加 1 条历史写法验证兼容性。
- 明确 `UNKNOWN`/`DRIFT` 的测试边界（见 §5.4）：当前 DB CHECK 约束不允许 `market_session.status` or `market_ready_evidence.status` 取 `UNKNOWN`/`DRIFT`，真实后端不可构造（不改 schema 的前提下），由单元测试覆盖并记 NOT RUN。

---

## 4. 真实后端 smoke 用例（API→UI 断言）

### 4.1 执行约定

- 所有请求经 console dev 代理（同源 `http://127.0.0.1:<port>/api/...`）或直接对 lab 后端（cookie/dev 身份）；**只发 GET**；记录请求 URL（脱敏参数）、HTTP 状态、错误包络 `{error:{code,message,requestId}}` 关键字段；不记录 Cookie/Authorization/nonce。
- 每个用例先做 API 断言（用 `preflight.mjs` 或 curl/浏览器 fetch 记录），再在控制台页面断言 UI 文案/DOM（选择器见 §5.2）。
- 所有对象 ID 写入证据（`sessionId`/`resourceId`/`grantId`/`assignmentId`/`leaseId`/`manifestRef`），并标明环境标签 `lab`/`integration`。
- 任何浏览器/页面操作都只读：若发现网络请求出现非 GET，立即停止并记 FAIL。

### 4.2 UI-A 交付会话（页面：运行中心 → 交付会话）

| 用例 | 夹具/前置 | API 请求与期望 | UI 断言（真实页面） | 证据 |
|---|---|---|---|---|
| A-01 资源目录与选择 | F-01；可选空资源/空目录 | `GET /api/v1/market/dsh/resources?limit=100` → 200，`items[]` 含 `resourceId`/`tenantId`/`displayName`/`runtimeInstanceId`/`registrationStatus`/`attestation.state`（无 `resourceId` 的 legacy 项被 UI 过滤） | 打开「交付会话」；未选资源前显示「先选择 DSHResource」；下拉含 F-01（显示 `displayName · tenantId`）；选资源后自动带入 `tenantId`；资源目录为空时显示「暂无已注册 DSHResource」 | API 样例（脱敏）+ 截图 |
| A-02 交付会话列表（默认待装载状态） | F-03 S_MANIFEST_READY；可选 LOADING/LOAD_FAILED | `GET /api/v1/market/sessions?resourceId=<F-01>&limit=100&tenantId=<tenant-a>`（无 `status`）→ 200，仅返回 `MANIFEST_READY`/`LOADING`/`LOAD_FAILED`（后端默认 pending 状态集）；每项含 `sessionId/status/tenantId/manifestRef/expiresAt/resourceId` | 列表按资源展示；`MANIFEST_READY` 徽标「待装载 · Manifest 就绪（MANIFEST_READY）」；`LOADING`「待装载 · 装载中（LOADING）」；不得出现「已装载/Ready」；Metrics 待装载/失败数正确；无 `assignmentId` 时显示「未记录」 | API 样例 + 截图 |
| A-03 READY / DEGRADED_READY 状态筛选与徽标 | F-04 S_READY、F-05 S_DEGRADED | 选 `status=READY` → `GET …&status=READY` 返回 F-04（200）；选 `status=DEGRADED_READY` 返回 F-05；`status` 非法值不在 UI 选项内 | 选 READY：徽标「已装载 · Ready（READY）」；选 DEGRADED_READY：徽标「已装载 · 降级就绪（DEGRADED_READY）」且不冒充绿色 Ready；切换筛选时列表加载/空态正确；记录「全部状态（未筛选）」不含 READY/DEGRADED_READY 的观察项 | API 样例 + 截图 |
| A-04 LOAD_FAILED 失败原因（有/无） | F-06 S_LOAD_FAILED | `GET …sessions?resourceId=…&status=LOAD_FAILED` 与 `GET …/manifest` | 列表项显示「装载失败（LOAD_FAILED）」；详情进入「装载失败原因」节：当前真实 DTO 无失败 code/message 字段 → 字段显示「未记录」且提示「未记录（原因未知）…」；若接口真实返回失败字段才显示 code/message（不得用 mock 伪造）；与 §5.3 字段映射一致 | API 样例 + 截图 |
| A-05 Manifest / 租约 / Grant / 交付链 / nonce 脱敏 | F-03 或 F-04（有 manifest+lease+grant；lease.nonce 用哨兵值） | `GET /api/v1/market/sessions/<sessionId>/manifest` → 200；响应含 `manifest`、`session`（sessionId/tenantId/status/sessionManifestDigest/revocationEpoch/manifestStatus/lease/grant/resource）、`lease`、`serverTime`；header `X-EAAGP-Manifest-Digest` 存在；`Cache-Control: no-store`；`session.grant` 含 grantId/status/expiresAt | 详情显示 Manifest digest/status/revocationEpoch；租约节：leaseId/sequence，nonce 显示「已下发（控制台不回显）」（或 `—`）；Grant 节固定提示「Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。」，`grantId`/`grantEffectiveStatus`/`grantExpiresAt` 有值或「未记录」；交付链各 ID 有值或「未记录」，缺 ID 不渲染对应跳转按钮；签名 Manifest `<pre class="json-view">` 中 `nonce` 值被替换为「已下发（控制台不回显）」，**页面 DOM 文本不得包含真实 nonce 哨兵值**；证据样例中 nonce 必须脱敏 | API 脱敏样例 + DOM 断言结果 + 截图（不含 nonce） |
| A-06 Grant 过期/撤销（如可构造） | F-10 | `GET …/manifest` → `session.grant.status` 为 `REVOKED`/`EXPIRED`（或 `grantEffectiveStatus` 字段，若有）；API 响应按实际 DTO 记录 | Grant 区状态标签显示 `REVOKED`/`EXPIRED`；Grant 提示仍显示；不因 Grant 状态推断/展示数据权限；页面保持只读；若夹具不可构造 → `NOT RUN` | API 样例 + 截图 |
| A-07 空状态 | F-12 | 资源下无匹配会话 → `GET …sessions?…` 返回 `{items:[]}`；无可选资源 → resources `items` 为空 | 分别显示「该资源暂无匹配会话」「暂无已注册 DSHResource」「先选择 DSHResource」；不显示假数据 | API 样例 + 截图 |
| A-08 403 / 404 / 错误态 | F-02 负向资源；或真实 SSO 下的 UI-A 列表；不存在 sessionId；错误后端/断开 | ① 真实 SSO 人类身份请求 `GET /api/v1/market/sessions?resourceId=…` → 403 `NODE_IDENTITY_REQUIRED`（已知 handler 事实，记录为环境阻塞/缺陷线索）；② 资源门禁失败（如 tenantId 改为不匹配、attestation 缺失/过期、SUSPENDED）→ 403 `SHR_*`（如 `SHR_TENANT_MISMATCH`）；③ `GET /api/v1/market/sessions/<不存在>/manifest` → 404 `SESSION_NOT_FOUND`；④ 后端不可达/代理错误 → 5xx/网络错误 | 列表/Manifest ErrorBlock 显示脱敏 API code/message 与 HTTP 状态；错误文案含「无权限或 PDP/PEP 拒绝」（403）、「资源或会话不存在，或无权访问」（404）；不伪造数据；404 页面路径若无法由真实页面触发（需列表项随后被删）则 API 断言 + 记 E2E 条件项 | API 样例 + 截图 |
| A-09 租户/资源范围 | F-01/F-08 | 列表请求始终带 `resourceId`；`tenantId` 由资源带入；改 tenantId 为 `tenant-b`（`AUTH_DISABLED` 下）→ 期望 403 `SHR_TENANT_MISMATCH` 或空（按实际记录）；不得跨资源/全局枚举 | 页面错误/空态与 API 一致；不展示其他资源或其他租户会话；不提供全局会话列表入口 | API 样例 + 截图 |
| A-10 终态 Manifest 错误（可选） | 会话 `TERMINATED`（或 closed 状态） | `GET /api/v1/market/sessions/<terminated>/manifest` → 409 `SESSION_TERMINATED` | 详情 ErrorBlock 显示 HTTP 409/code；不冒充可装载；如无该夹具记 NOT RUN | API 样例 + 截图 |

### 4.3 UI-B 会话可观测性（页面：运行中心 → 会话可观测性）

| 用例 | 夹具/前置 | API 请求与期望 | UI 断言 | 证据 |
|---|---|---|---|---|
| B-01 登录态/租户与列表 | F-01..F-12；`/auth/me`、`/auth/tenants` 可达 | `GET /auth/me`、`GET /auth/tenants`；`GET /api/v1/tenants/<tenant-a>/sessions?limit=100` → 200 `{items,nextCursor,ignoredFilters?}`；列表 DTO 无 loadReport | 页面显示当前租户（登录态成员）；Metrics「Loaded/Ready」固定「未记录」；列表行按 status 展示投影：`MANIFEST_READY/LOADING/SESSION_CREATING`→「待装载」warning；`LOAD_FAILED`→「加载失败 LOAD_FAILED」danger；`READY`→「未记录」neutral（raw `READY` 仍显示，不绿色）；`DEGRADED_READY`→「未记录」warning（raw 状态显示）；role/release/node 缺失显示「未记录 <REASON>」；缺失列显示项数 | API 样例 + 截图 |
| B-02 Ready 仅由 loadReport/loaded 支撑 | F-04 S_READY；F-07 S_NO_REPORT | `GET /api/v1/tenants/<tenant-a>/sessions/<S_READY>` → `skillLoad.status=READY`、`loaded.length>0`、`degraded=[]`、`failures=[]`；`GET …/<S_NO_REPORT>` → `skillLoad.loaded/degraded/failures` 均空、`missingReason=READY_EVIDENCE_NOT_RECORDED`，`missing[]` 含 `READY_EVIDENCE_NOT_RECORDED`；`node.assignment.assignmentId` 有值 | S_READY：详情 `[data-testid="delivery-projection"]` `data-projection="loaded"`、`data-load-report="yes"`、绿色 `platform-status--success`「Loaded / Ready」，Ready 计数 1，loaded 表渲染，`localPathNote`（若有）只折叠在证据附注；S_NO_REPORT：`data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、tone neutral、Ready 计数 0，note 明示只有 Assignment/SessionManifest；不出现绿色 Ready | API 样例 + 截图 |
| B-03 DEGRADED_READY / LOAD_FAILED 与 code·message | F-05 S_DEGRADED、F-06 S_LOAD_FAILED | 详情 `skillLoad.status`/`errorCode`、`degraded[]`/`failures[]` 各含 `code`+`message`；`missing` 无 `READY_EVIDENCE_NOT_RECORDED`（有报告） | S_DEGRADED：`data-projection="degraded"`，label「降级就绪 DEGRADED_READY」，warning 非绿色；degraded 表 `data-field="code"` 与 `data-field="failure-reason"` 显示 `code · message`；S_LOAD_FAILED：`data-projection="load_failed"`，label「加载失败 LOAD_FAILED」，danger；failures 表同样显示 code 与 `code · message`；条目缺 code/message 时对应单元格显示「未记录」 | API 样例 + 截图 |
| B-04 UNKNOWN / DRIFT 断言与测试边界 | 无（当前 DB 约束不可构造） | 查看 `market_session_status_chk`（仅 11 个会话状态）与 `market_ready_evidence_status_chk`（`READY`/`DEGRADED_READY`/`FAILED`）；不改 schema | 期望 UI：`data-projection="unknown"` label「未知 UNKNOWN」warning；`data-projection="drift"` label「漂移 DRIFT」danger；均不绿色。真实后端**不可构造** → 记 `NOT RUN（schema 约束；由 console 单测覆盖）`，不伪造夹具、不改后端 | 约束/代码引用 + 单测证据引用 |
| B-05 资源/节点/attestation 缺失原因 | F-02/F-09（无节点绑定、assignment 缺失、未注册、attestationDigest 缺失、有/无 digest） | 详情 `node` 为 null 或字段缺失；`missing[]` 含 `NODE_BINDING_NOT_RECORDED`/`ASSIGNMENT_NOT_RECORDED`/`READY_EVIDENCE_NOT_RECORDED` 等；`attestationDigest` 存在/为 null | 无 node：`NullSection` + MissingNote（代码 + 中文说明）；无 assignment：`ASSIGNMENT_NOT_RECORDED` MissingNote；`registrationStatus` 非 `REGISTERED`：gap `NODE_NOT_REGISTERED` 且文案含实际状态；`attestationDigest` 缺失：gap `ATTESTATION_NOT_RECORDED`「attestation 未记录：attestationDigest 缺失，不能证明节点证明仍有效。」；有 digest：仅显示 digest 摘要，**不推断健康/过期/有效**（DTO 未提供，P1 待 B 契约）；资源/节点缺失原因按 `resourceAvailabilityGaps` 显示 `RESOURCE_ID_MISSING`/`NODE_ID_MISSING`（如可构造） | API 样例 + 截图 |
| B-06 缺失语义（null + reason，不 500） | F-11 legacy 会话（无 manifest/grant/task/runtimeSession 等） | `GET /api/v1/tenants/<tenant>/sessions/<sessionId>` → **200**（缺数据不得 500）；`missing[]` 元素 `{field,reason}`；`runtimeSession.missingReason` 等 | 各区块显示「未记录」+ backend reason 原文 + `MISSING_REASON_LABELS` 中文说明；缺失项表（`missing`）逐行显示 field/reason/说明；不补默认值、不伪造；无 5xx | API 样例 + 截图 |
| B-07 空 / 加载 / 401 / 403 / 404 | F-12；账户权限/成员条件见 §2.2/F-08 | ① 无 token 请求 `GET /api/v1/tenants/<tenant-a>/sessions` → 401；② 跨租户 `GET /api/v1/tenants/<tenant-b>/sessions`（账号非 tenant-b 成员）→ 403 `AUTHZ_DENIED`（含 requestId）；③ `GET /api/v1/tenants/<tenant-a>/sessions/<tenant-b 的 sessionId>` → 404 `RESOURCE_NOT_FOUND`；④ 空租户/筛选无结果 → 200 `{items:[]}`；⑤ 慢响应 → LoadingBlock（可选） | 空列表：EmptyBlock「该租户暂无匹配会话」；加载：LoadingBlock「正在读取租户会话…」/「正在读取会话详情（9 类信息）…」；403：`SessionErrorState`「无权访问该租户（403）」+ code + `HTTP 403` + requestId + message；404：详情「会话不存在（404）」；401：无 cookie 时 `/auth/me` 会触发全局 `get` 跳 `/auth/wecom/login`，页面级 401 状态只能在会话失效后或组件测试验证（如实记录触发方式/边界）；5xx/网络：只在环境 owner 允许的故障注入下验证，否则 NOT RUN | API 样例 + 截图（如触发） |
| B-08 只读与状态不变 | 任一用例 | 联调前后记录目标会话 `market_session.status`、`market_lease.status`、`task_run.status`（如有只读 DB 访问则查询；否则由 API 前后响应比对状态字段） | 页面无创建/装载/终止/重试按钮；执行过程网络仅 GET（UI-B 页面仅 GET /auth/me、/auth/tenants、/tenants/:id/sessions、/tenants/:id/sessions/:sessionId）；查询前后状态字段一致；不触发 LOADING | 前后状态快照 + 网络请求清单 |
| B-09 租户筛选/分页/ignoredFilters | `status`/`roleId`/`resourceId`/`cursor` | `GET /api/v1/tenants/<tenant>/sessions?status=<值>&roleId=…&resourceId=…&limit=100`；不支持的 `status` 值应在 `ignoredFilters` 返回且不 500 | 页面筛选请求路径正确；`ignoredFilters` 非空时页面有提示文案；无 nextCursor 时不显示「下一页」；空结果 EmptyBlock | API 样例 + 截图 |

### 4.4 对照 B 线字段映射的核对清单（`docs/ops/p11-dto-field-map-20261215.md`）

| 字段 | 真实 DTO 现状（核对基线） | UI 预期 | 12-16 断言方式 |
|---|---|---|---|
| UI-A 顶层 failure reason | `GET /api/v1/market/sessions` 列表/Manifest 均无失败原因字段 | `LOAD_FAILED` 详情/列表显示「未记录（原因未知）」，不编造 | 真实 API 响应断言不存在失败字段 + 页面显示未记录；不要求 UI-A 正向 code/message（那是 UI-B `skillLoad.failures` 职责） |
| UI-A `assignmentId`/`buildArtifactId` | 列表/Manifest DTO 未返回（`buildArtifactId` 可能来自 manifest 正文时才展示） | 缺失显示「未记录」，不渲染对应跳转按钮；不推断 | 字段取值为 `未记录`；仅当真实响应/manifest 含对应字段时展示 |
| UI-A `lease.nonce` | Manifest 响应/正文含 nonce | 页面将 nonce 值替换为「已下发（控制台不回显）」；证据不落真值 | DOM `innerText` 不含哨兵 nonce 值；API 样例脱敏 |
| UI-B `attestationDigest` | 只有 digest，无 state/expiry/valid | 显示 digest 或「未记录」；不推断 attestation 健康；缺失时给 `ATTESTATION_NOT_RECORDED` gap | 见 B-05；列出「attestation health 未补前显示未记录/不推断」 |
| UI-B `loadReport/loaded` | 详情 `skillLoad` 折入 `evidence.loaded`（现网顶层，兼容历史 `evidence.loadReport`） | 绿色 Ready 仅由 loaded 报告支撑 | 见 B-02 |
| UI-B `skillLoad.degraded/failures` | 详情返回 `code`/`message` | 显示 `code · message`，缺失「未记录」 | 见 B-03 |
| UI-B 列表 `status=READY` | 列表 DTO 无 loadReport | 列表行显示「未记录」，不把 status=READY 计为已装载；指标「Loaded/Ready」固定「未记录」 | 见 B-01 |
| UI-B `node.assignment.assignmentId` | 详情已有 | 有则展示；缺失显示 `ASSIGNMENT_NOT_RECORDED` | 见 B-02/B-05 |

---

## 5. 浏览器 E2E 用例（页面级）

### 5.1 运行环境与方式（A/C 准备）

- 环境：Node（≥20；本机可用 Node v24），Chrome/Chromium（`CHROME_PATH` 可覆盖；默认 `C:\Program Files\Google\Chrome\Application\chrome.exe`）。
- **方案 A（推荐，零新增依赖）**：复用 `console/scripts/validate-ui.mjs` 的 CDP 模式：headless Chrome (`--headless=new --remote-debugging-port=... --user-data-dir=<临时目录>`) + WebSocket + `Runtime.evaluate`/`Page.captureScreenshot`；可把本次 E2E 脚本作为 lab 外部脚本放在 `.tasks/in-progress/P11-UI-SMOKE/`（仅骨架/说明，不纳入产品构建与依赖）。本次仅提供计划与只读预检骨架，**E2E 脚本在环境到位后按此执行**。
- **方案 B（可选）**：若环境 owner/A/C 另有 Playwright 运行环境，可在临时工具目录使用 Playwright；**不向 console/package.json 增加依赖**；截图/录屏规范相同。
- `console` 启动（见 §7）：`GOVERNANCE_API_URL=<lab 后端>` + `npm run dev`（Vite dev proxy 代理 `/api`、`/healthz`、`/auth`；`vite preview` 没有配置 proxy，不能直接用 preview 指向 lab 后端，除非另加反向代理）。
- 登录：
  - 真实 SSO 模式：在浏览器配置文件里人工完成一次企业微信 OAuth 登录，会话 cookie 留在临时 Chrome profile（不复制到仓库/证据）；或由环境 owner 提供测试登录入口。
  - `AUTH_DISABLED=true` 模式：无需登录，`/auth/me` 返回 dev admin，租户默认 `default`。
- 页面无 URL 路由：所有导航通过侧栏按钮点击完成（`运行中心` → `交付会话` / `会话可观测性`）；用 `data-current-view`、`data-view`、`data-session-id`、`data-projection`、`data-load-report`、`data-testid="delivery-projection"`、`data-field="code"`、`data-field="failure-reason"` 等属性定位断言。

### 5.2 稳定选择器 / 断言锚点

| 页面 | 锚点 |
|---|---|
| 全局 | `.global-nav button`（左栏一级导航）；`.workspace-nav nav button`（二级导航）；`.main-stage[data-current-view]`；`.workspace-body .view-content h1` |
| UI-A | `section[data-view="delivery-sessions"]`；`select[aria-label="选择 DSHResource"]`；`input[aria-label="租户"]`；`select[aria-label="会话状态筛选"]`；`.task-item`（含 `.platform-status` 徽标与文本）；`.task-detail`；`.json-view`（签名 Manifest）；文本「Grant 只是使用权，不等于数据权限（数据/工具访问仍需 PDP/PEP）。」；`.platform-error`/`.platform-empty`/`.platform-loading`（`PlatformStates`） |
| UI-B | `section[data-view="sessions"]`；`[data-session-id]`（详情）；`[data-testid="delivery-projection"]` + `data-projection`/`data-load-report`；`.obs-projection .platform-status--success`；`.obs-session-table tbody tr`（列表）；`.obs-section[data-info="6"]`（Skill 装载）；`.obs-failure-reason[data-field="failure-reason"]` 与 `[data-field="code"]`；`.obs-gap-list`；`.obs-null`/`.obs-missing-note`；`.platform-error[role="alert"]`；`.platform-empty`/`.platform-loading` |

### 5.3 E2E-A：交付会话流程

| 步骤 | 操作（真实页面） | 断言 | 截图/证据名 |
|---|---|---|---|
| E2E-A1 | 打开 console → 点击一级「运行中心」→ 二级「交付会话」 | `data-current-view="delivery-sessions"`；标题「交付会话」；资源下拉从真实 `/api/v1/market/dsh/resources` 加载（非空或空态文案） | `e2e-a01-navigate.png` |
| E2E-A2 | 选择 F-01 DSHResource；查看默认列表（待装载状态集）；等待加载完成 | 列表项含 F-03 等；徽标文案为「待装载 · Manifest 就绪（MANIFEST_READY）」等；无绿色「已装载 Ready」；页面无写操作按钮 | `e2e-a02-list-pending.png` |
| E2E-A3 | 分别选择「会话状态筛选」`READY`、`DEGRADED_READY`、`LOAD_FAILED` | 对应列表项徽标/文案符合 §4.2 A-03/A-04；验证 Assigned/待装载 vs Loaded/Ready 区分；记录「全部状态」仅 pending 的观察 | `e2e-a03-ready.png`、`e2e-a03-degraded.png`、`e2e-a03-failed.png` |
| E2E-A4 | 点击 F-03/F-04 会话 → 查看详情（投影、digest、租约、Grant、交付链、签名 Manifest） | 投影/状态正确；租约 nonce 显示「已下发（控制台不回显）」；Grant 提示固定文案出现；`grantId`/`grantEffectiveStatus`/`grantExpiresAt` 与 API 一致；交付链缺失 ID 显示「未记录」且无跳转按钮；Manifest JSON 中 nonce 值已替换，`document.body.innerText` 不含哨兵值 | `e2e-a04-detail-manifest-grant.png`（注意画面不含 nonce） |
| E2E-A5 | 点击 F-06 LOAD_FAILED 会话 → 查看失败原因节 | code/message 当前 DTO 下为「未记录」+「未记录（原因未知）」提示；状态仍 `LOAD_FAILED`，不冒充 Ready | `e2e-a05-load-failed.png` |
| E2E-A6 | 空/错误态：选择无会话资源或状态筛选无结果；触发 403（租户不匹配/真实 SSO list/负向资源）；触发 404（如可）；断开/错误后端（如允许） | `EmptyBlock`/`ErrorBlock` 文案与 HTTP/code/message 符合 §4.2 A-07/A-08；不展示假数据；无法由真实页面稳定触发的 404/后端错误记「API 断言 + E2E NOT RUN（触发条件）」 | `e2e-a06-empty.png`、`e2e-a06-403.png`（如触发） |
| E2E-A7 | 只读检查：切换状态/刷新/查看详情期间抓取 Network 请求 | 仅 GET（`/api/v1/market/dsh/resources`、`/api/v1/market/sessions`、`.../manifest`）；无 POST/PUT/DELETE；无创建/装载/终止入口 | `e2e-a07-network.txt` |

### 5.4 E2E-B：会话可观测性流程

| 步骤 | 操作（真实页面） | 断言 | 截图/证据名 |
|---|---|---|---|
| E2E-B1 | 打开 console → 点击一级「运行中心」→ 二级「会话可观测性」 | `data-current-view="sessions"`；标题「会话可观测性」；租户来自登录态（`/auth/me`/`/auth/tenants`）；指标「Loaded/Ready」显示「未记录」；列表含夹具会话 | `e2e-b01-list.png` |
| E2E-B2 | 点击 F-04 S_READY 行 → 详情 | `data-session-id` 正确；`[data-testid="delivery-projection"]` `data-projection="loaded"`、`data-load-report="yes"`；绿色 `platform-status--success`「Loaded / Ready」；Ready 计数 1；`skillLoad` loaded 表有行；展开 manifest 折叠体正常（如展开需检查 nonce，见 §8 风险） | `e2e-b02-ready-detail.png` |
| E2E-B3 | 返回列表 → 点击 F-07 S_NO_REPORT 行 | `data-projection="unrecorded"`、`data-load-report="no"`、label「未记录」、非 success；note 说明只有 Assignment/SessionManifest；Ready 计数 0 | `e2e-b03-unrecorded-detail.png` |
| E2E-B4 | 返回列表 → 点击 F-05 S_DEGRADED 行、F-06 S_LOAD_FAILED 行 | F-05：`data-projection="degraded"`、label「降级就绪 DEGRADED_READY」、非 success；degraded 表 `code · message`；F-06：`data-projection="load_failed"`、label「加载失败 LOAD_FAILED」、danger；failures 表 `code` 与 `code · message`；空字段显示「未记录」 | `e2e-b04-degraded.png`、`e2e-b04-failed.png` |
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
3. **API 响应脱敏样例**：列表（UI-A/UI-B）、Manifest、UI-B 详情（至少 F-04/F-05/F-06/F-07/F-09 各 1 份；F-11 可选）；已脱敏（nonce → `[REDACTED_NONCE]` 或删除；无 Cookie/Authorization）。
4. **浏览器截图/录屏**：按 §5.5 命名，覆盖 E2E-A1..A7、B1..B7 可执行项；失败项保留失败截图并标注。
5. **断言结果表**：每个用例（A-01..A-10、B-01..B-09、E2E-A/B）标记 `PASS` / `FAIL` / `BLOCKED` / `NOT RUN`，附证据文件、实际值、期望值差异。
6. **通过/失败记录与缺陷**：FAIL/BLOCKED 写明：现象、期望、真实 API 响应摘要（脱敏）、是否环境/夹具问题、是否产品缺陷、建议后续（缺陷单/契约变更/B 线排期）；**不静默跳过**。
7. **环境不可得时的记录**：若 12-16 环境未就绪，证据文件写明「环境未提供：× 项；已执行：预检/命令；结果：NOT RUN」，不得用单元测试、mock 或历史记录替代真实联调结论。
8. **边界声明**：证据文件固定声明「本证据仅覆盖 lab/integration 联调，不构成生产验收，不改变 P11 准入状态（CONDITIONALLY ADMITTED / CONDITIONAL ACCEPT 等既有状态保持）」。

### 6.2 退出条件（12-16 联调完成判定）

**必须全部满足（lab/integration）**：
- [ ] 环境标签/后端 URL/认证方式/测试账号/租户成员已记录，且非生产；未使用生产凭据/数据。
- [ ] F-01～F-12 夹具可执行项已确认并记录（不可构造项如 UNKNOWN/DRIFT、Grant 过期/撤销、跨租户 403 等已标注 `NOT RUN（原因）` 或 `BLOCKED`，不伪造）。
- [ ] UI-A：资源选择/列表徽标（待装载 vs Loaded/Ready vs DEGRADED_READY vs LOAD_FAILED）、失败原因有/无（无记录显示「未记录（原因未知）」）、Grant 提示、Manifest 不渲染真实 nonce、空/403/404/错误态均有 PASS/FAIL 记录与证据。
- [ ] UI-B：Ready 仅由 loadReport/loaded 支撑（assignment/manifest/status=READY 不算）、DEGRADED_READY/LOAD_FAILED（以及 UNKNOWN/DRIFT 边界说明）、failures/degraded code·message、资源/节点/attestation 缺失原因、空/加载/错误/403/404 均有 PASS/FAIL/NOT RUN 记录与证据。
- [ ] 浏览器 E2E：页面级导航/列表/详情/Manifest/租约/Grant 与 UI-B 列表/详情/loadReport/失败原因/空错误状态按 §5 执行，截图/证据保存到 `.tasks/in-progress/P11-UI-SMOKE/`；只读检查通过（仅 GET、无写副作用）。
- [ ] 所有 FAIL/BLOCKED 已记录并给出下一步；没有把未执行项写成通过；证据中无敏感信息泄漏（尤其 nonce/cookie）。
- [ ] B 线字段映射/夹具口径确认记录已归档（或明确列出未确认项与影响）。

**失败/条件出口**：
- 任一 P0 断言失败（如 Ready 无 loadReport 仍显示绿色、真实 nonce 泄漏到页面/证据、列表状态文案错、403/404 状态未处理）→ 本次联调结论为 **FAIL（有缺陷）**，按缺陷单跟进，P11 不转完整验收；不修改产品代码以「凑绿」（本任务边界）。
- 仅环境/夹具缺失导致未执行 → 结论为 **NOT RUN / BLOCKED（原因）**，不冒充通过；待环境补齐后重跑同一清单。

**明确不产出的结论**：不写生产验收、不写生产准入、不改变 P11 生产闭环判断；不把夹具页当验收入口。

---

## 7. 命令/脚本骨架（可选，实际执行前按环境填写）

> PowerShell 为例；所有 URL/凭据用环境变量，不写入仓库 `.env` 或证据文件。清理/回滚见 §7.5。

### 7.1 环境变量（只在当前 shell）

```powershell
$env:LAB_GOVERNANCE_URL = "https://<lab-host>:<port>"   # 必须是 lab/integration，禁止生产
$env:CHROME_PATH = "C:\Program Files\Google\Chrome\Application\chrome.exe"  # 可选
# 真实 SSO 模式：从浏览器会话临时取出 cookie，仅放当前进程/临时文件（不入库、不进证据）
# $env:LAB_COOKIE = "<session-cookie>"
# AUTH_DISABLED=true 模式：无需 cookie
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

说明：`preflight.mjs` 仅在 `/auth/me` 成功（或 `AUTH_DISABLED=true` dev 身份）时才请求会话/Manifest；避免未认证/非 human 身份调用 `GET …/manifest` 触发 `LOADING` 写副作用。它**不是**验收脚本，只做环境/夹具/只读预检。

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
- 浏览器登录：SSO 模式先在 Chrome 完成登录；`AUTH_DISABLED=true` 模式直接访问 `http://127.0.0.1:5173/`。

### 7.4 执行顺序

1. 填 §2.1 环境事实清单 + 收集夹具 ID（F-01..F-12 清单，B 线确认）；
2. 跑 §7.2 预检（`/healthz`、`/auth/me`、`/auth/tenants`、资源/会话/Manifest/可观测性只读探针）；
3. 启动 `console` dev（§7.3），按 §4.2 UI-A → §4.3 UI-B 顺序做 API 断言 + 页面断言（每条记录证据文件）；
4. 按 §5 执行浏览器 E2E（A1→A7、B1→B7），保存截图/录屏/网络/状态快照；
5. 汇总结果到 `.tasks/in-progress/P11-UI-SMOKE/evidence.md`：对象 ID、脱敏 API 样例、截图索引、PASS/FAIL/NOT RUN、缺陷/观察项；
6. 退出条件核对（§6.2），必要时向 Owner 报告 FAIL/BLOCKED 清单；不修改产品代码/后端。

### 7.5 清理与回滚

- 停止 Vite dev 进程与 headless Chrome；删除临时 Chrome profile（参考 `validate-ui.mjs` 的 `rm` 清理）。
- 清除当前 shell 的 `GOVERNANCE_API_URL`/`LAB_COOKIE` 等临时环境变量；删除临时 cookie 文件；确认 `git status` 不包含 `.env`/cookie/日志/截图外的运行时文件。
- 夹具清理按 §2.1 E-09 与 Owner/环境 owner 约定执行（默认不删除共享 lab 数据；只清理本次创建的临时对象/按标记保留待复盘）；**不执行生产清理/回滚**。
- 本任务只交付 docs + `.tasks/in-progress/P11-UI-SMOKE/` 模板/只读骨架；回滚方式为删除本次新增文档/模板文件或回退本分支提交；不改产品/后端/数据库/契约，无需运行时回滚。

---

## 8. 已知风险、观察项与待确认

| # | 事项 | 影响/处理 |
|---|---|---|
| R-01 | **UI-A 列表人类 SSO 现状 403**：`GET /api/v1/market/sessions` handler 仅允许 authDisabled / node / service；真实 SSO 人类调用返回 403 `NODE_IDENTITY_REQUIRED` | 12-16 前由 Owner/环境 owner 确认 lab 认证模式（`AUTH_DISABLED=true` 或其它合法方式）；若无法满足，UI-A 正向列表/详情用例 `BLOCKED`，仅能验证 403 错误态；不在本任务改后端 |
| R-02 | **UI-A 默认状态筛选**：无 `status` 时后端只返回 `MANIFEST_READY`/`LOADING`/`LOAD_FAILED` | READY/DEGRADED_READY 必须通过状态筛选验证；在证据中记录该行为，避免误判「缺会话」 |
| R-03 | **UI-A 失败原因/assignmentId/buildArtifactId 缺字段** | 按 B 线字段映射：当前显示「未记录」是正确行为；UI-A 正向 code/message 不作为真实后端断言；若产品要求另开契约变更 |
| R-04 | **UI-B UNKNOWN/DRIFT 真实后端不可构造** | `market_session_status_chk`/`market_ready_evidence_status_chk` 不允许；不可构造时记 `NOT RUN（schema 约束；由 console 单测覆盖）`，不伪造夹具、不改 schema |
| R-05 | **UI-B Manifest 原文可能显示 lease.nonce**：`SessionObservabilityPage.tsx` 展开 `data.manifest.manifest` 时直接 `JSON.stringify`，无 nonce 脱敏；后端签名 Manifest 正文含 `lease.nonce`（`session-manifest.ts` 构建） | 12-16 联调时在 UI-B 展开 Manifest 原文，若真实响应/页面出现真实 nonce，**记录为安全/缺陷观察项**（本任务不改代码）；证据样例必须脱敏；不要把该现象写成「页面不渲染 lease nonce」通过 |
| R-06 | **attestation health 字段缺失** | DTO 只有 digest；UI 不推断有效/健康，显示 digest 或未记录；P1 待 B 线契约 |
| R-07 | **UI-A 资源门禁** | 主资源须 `REGISTERED` + attestation 有效；负向资源（SUSPENDED/expired/missing/tenant mismatch）用于 403 错误态；夹具需与 B 线/环境 owner 对齐 |
| R-08 | **403/404 浏览器触发条件** | UI-B 租户下拉只列成员租户，跨租户 403 需无成员账号或 `/auth/tenants` 不返回该租户；404 需列表后会话被删（或直接 API）；不可稳定触发时 API 断言 + 组件测试证据，E2E 记 `NOT RUN（触发条件）` |
| R-09 | **preview 无 proxy** | 用 dev 或另加反向代理；不要误用 `npm run preview` 导致 `/api` 404 误判 |
| R-10 | **B 线夹具确认未完成** | 本计划按现有 DTO/契约编写；12-16 前请 B 线确认 §3 字段/夹具说明与期望样例；未确认项在证据中列出 |

---

## 9. 参考（基线 `2425c29`）

- `docs/ops/p11-dto-field-map-20261215.md`（140 字段映射/140 结论；139 联调口径）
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
