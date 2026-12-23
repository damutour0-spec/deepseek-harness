# P11-B-HUMAN-READ 契约与证据（item 160，2026-12-23）

- 任务：item 160 `P11-B-HUMAN-READ` —— 修复 human admin `GET /api/v1/market/sessions` 返回 `403 NODE_IDENTITY_REQUIRED`，解除 **UI-A human E2E BLOCKED**（P11 下一步计划 `docs/ops/p11-next-160-140-plan-20261223.md` §1）。
- 分支：`feat/p11-b-human-read-20261223`；基线：主线 `feat/eaagp001-ontology-skill` @ `c23c15e`（不 force、不推主线）。
- 代码提交：`cf08d23`；本文件随后的文档提交进入同一 PR。
- PR：**#144** — https://github.com/damutour0-spec/deepseek-harness/pull/144 （base `feat/eaagp001-ontology-skill`）
- 工作树：`E:\work\deepseek harness\.wt-p11-human-read`（独立 worktree；避免 `.tmp` 继承 ACL 影响 embedded-postgres）。
- 状态：**实现与定向/回归测试完成，待 PR 复核**；不部署、不碰生产、不改 `AUTHZ_PEP_MODE` / `MARKET_*`、不使用 `AUTH_DISABLED`；不改变 P11 准入/验收状态。
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；embedded-postgres `PostgreSQL 18.4`（动态端口、独立数据目录，真实 `governance/db/migrations.mjs` 全量迁移，最新登记 v80）。`TMP`/`TEMP` 指向 worktree 内目录、`--test-concurrency=1`。

## 1. 问题与根因

- 路由登记（`governance/src/route-security.ts`）：`mkt.session.list` / `mkt.session.manifest` 为 **human** 主体 + `mkt.session.read`（资源投影 `market:*` / `market-session:<id>`）；OBS-7 内置会话只读基线（`governance/src/pdp.ts`）已为 `admin` / `tenant-gateway-admin` / `tenant-admin` 提供 `EXPLICIT_ALLOW`。
- handler（`governance/src/delivery/session-api.ts`）：
  - `GET /api/v1/market/sessions` 在认证开启时只接受 `auth.nodeId` / `auth.serviceId`，其余（含 human admin）在入口 `403 NODE_IDENTITY_REQUIRED`（`listing sessions requires a resource identity`）；
  - `GET .../:sessionId/manifest` 的 `humanRead` 依赖 `hasAction`（`roles` 含 `admin` 或 `actions/permissions`），且不校验 PDP、不校验会话租户成员。
- 结论：这是**路由登记/PDP 与 handler 口径不一致**，不是环境故障、不是登录失败（见 `docs/ops/p11-backend-smoke-fixtures-20261216.md` §3–§5、`docs/ops/p11-backend-smoke-plan-20261216.md` §2.2）。
- 历史口径（B-1 部署包 / P0-7 QA）曾记录 human legacy 列表 403「设计如此」；item 160 是 Owner 在 2026-12-23 明确批准的**口径变更**（`docs/ops/p11-next-160-140-plan-20261223.md`），本 PR 按新口径实现。

## 2. 契约 delta（行为口径）

### 2.1 `GET /api/v1/market/sessions`

| 身份 | 行为（认证开启，`AUTH_DISABLED=false`） |
|---|---|
| human（`auth.userId`） | ① 认证：无 token → `401`（生产全局 onRequest；handler 兜底 `AUTHENTICATION_REQUIRED`）；② **PDP**：`mkt.session.read` on `market:*`（`route-PEP` Decision 复用；未装配/`AUTHZ_PEP_MODE=off` 时同一 `evaluateRoutePep` 补算），非 `PERMIT` → `403 AUTHZ_DENIED`（enforce 下由 PEP 先 `403 ACTION_DENIED`）；③ **租户成员**：`tenantId`（query，缺省取 default/first 成员租户）必须在 `auth.tenantIds` 内，否则 `403 AUTHZ_DENIED`；④ **资源门禁**：`evaluateSessionResourceAccess`（human identity = `userId` + `tenantId` + `tenantIds`），负向资源仍 `403 SHR_*`；⑤ 查询并返回本租户 + 该 `resourceId` 的会话摘要 |
| node mTLS（`auth.nodeId`） | **行为不变**：租户取自 `auth.tenantId`（缺失 403）；既有资源门禁 + 摘要列表；shadow 下 legacy 轮询仍 200（旧口径）；enforce 下既有行为不变（本 PR 不改节点路由/不切开关） |
| service（`auth.serviceId`） | **行为不变**：租户来自 `serviceTenantId`/`SERVICE_TENANT_ID`；资源门禁 + 摘要列表 |
| 无任何身份 | `401 AUTHENTICATION_REQUIRED`（生产全局门更早返回 `401 unauthorized`） |

- 请求仍要求 `resourceId`（query 或 `X-DSH-Resource-Id`），缺失 `400 SES_RESOURCE_REQUIRED`；`status` 缺省仍为 `PENDING_SESSION_STATUSES = ['MANIFEST_READY','LOADING','LOAD_FAILED']`，`status=READY`/`DEGRADED_READY` 需显式带；`limit` 行为不变。
- **DTO 不变**：`{ items: [{ sessionId, status, tenantId, manifestRef, expiresAt, resourceId }], nextCursor: null }`（六字段；无 `assignmentId` / `buildArtifactId` / failure reason / `skillLoad`）。`manifestRef = /api/v1/market/sessions/<id>/manifest`。
- 跨租户：`tenantId` 非成员 → `403 AUTHZ_DENIED`；未指定 `tenantId` 且资源属其他租户 → 资源门禁 `403 SHR_TENANT_MISMATCH`；不返回他租户会话。
- 既有 `GET /api/v1/tenants/:tenantId/sessions` 与详情（Observability）**未改**（human-only + PDP + 成员校验；回归通过）。

### 2.2 `GET /api/v1/market/sessions/:sessionId/manifest`

| 身份 | 行为 |
|---|---|
| human（`auth.userId`，非 node/service） | 会话不存在/ `tenantId !== resourceTenantId` → `404 SESSION_NOT_FOUND`；**会话租户不在调用方成员资格内 → `404 SESSION_NOT_FOUND`**（防枚举，不泄露存在性）；**PDP** `mkt.session.read` on `market-session:<sessionId>` 非 `PERMIT` → `403 AUTHZ_DENIED`；通过后走 `humanRead`：**不执行资源门禁、不触发 `markSessionLoading`**；响应形状 `{ manifest, session, lease, serverTime }` 不变（`session.grant` 仅 `{grantId,status,expiresAt}`；`session.resource` 含 attestation 字段） |
| node mTLS / service | **行为不变**：会话绑定资源身份 + 资源门禁；`MANIFEST_READY` → `LOADING` 副作用保持；`TERMINATED` 等关闭中状态 `409 SESSION_TERMINATED` 保持 |
| 无任何身份 | `401 AUTHENTICATION_REQUIRED`（生产全局门 `401 unauthorized`） |

- **授权依据移除 `hasAction` 捷径**：不再用 `roles`/`actions`/`permissions` 判断 humanRead，统一只认 PDP（含 OBS-7 基线 / DB `policy`）。
- 不新增 `GET /api/v1/market/sessions/:id` 详情端点：现有 UI-A 调用清单只使用 `GET /market/dsh/resources`、`GET /market/sessions`、`GET /market/sessions/:id/manifest`；详情/可观测读取由既有 `GET /api/v1/tenants/:tenantId/sessions*` 提供。

### 2.3 授权 / 策略口径（无生产策略变更）

- **不新增/修改 DB `policy` 行、`BUILTIN_POLICY_ROWS`、角色或租户**。
- 管理员/租户管理员沿用既有 OBS-7 会话只读基线：`admin` / `tenant-gateway-admin` / `tenant-admin` × `mkt.session.read` × `market:*` / `market-session:*`。
- 普通租户成员（含会话 `principal_user_id` owner）**仍需 DB `policy` 显式 allow**；不会因为「是租户成员」获得隐式放行（保持既有 PDP「无 allow 即 DENY」语义）。
- 本 PR 未引入「任意租户成员默认可读」的基线放宽；如 Owner/SEC 需要该口径，应另开策略变更并评审（本 PR 不直接改生产）。
- `route-security.ts` 仅做登记口径对齐：`mkt.session.list` / `mkt.session.manifest` 的 `enforcement` 由 `global-auth` 更新为 `route-guard`，`pep` 描述更新；`principal` / `caller` / `action` / `resourceResolver` / `tenantScope` / `audit` 不变（启动门禁与 registry 测试通过）。
- 依赖范围：handler 只复用 `route-PEP` Decision 与 `evaluateRoutePep`/`evaluateDecision`；不绕过 PDP，不因 `AUTHZ_PEP_MODE=off` 放行（fallback 仍 fail-closed），不改开关。
- **已知边界（既有口径，非本 PR 引入）**：`global-runtime-auth.ts` 按**默认租户**加载角色（`role_assignment` 查询绑定 `defaultTenantId`）；PDP 管理员基线按角色匹配、**不按 query `tenantId` 授权**；租户隔离由 handler 的成员校验执行（与 Observability `authorizeTenantRead` 同口径）。因此：非成员仍 403；但一个属于多个租户、且默认租户持管理员角色的用户，可读其**同为成员**的其他租户（`tenantId` 必须在其成员资格内）。若要按租户分别加载/判定角色，需另开认证/角色模型变更（超出 item 160，本 PR 未改）。

## 3. 实现与改动文件

| 文件 | 变化 |
|---|---|
| `governance/src/delivery/session-api.ts` | 新增 `requireHumanSessionRead`（handler 级 PDP 门，复用 route-PEP/fallback）、`humanTenantIdsOf`；list human 分支（PDP → 租户成员 → 资源门禁 → 摘要六字段）；list 无身份 `401 AUTHENTICATION_REQUIRED`；manifest humanRead 改为 PDP + 会话租户成员（跨租户 `404`）、移除 `hasAction` 判定、保留 `markSessionLoading` 仅非 humanRead；节点/服务分支不变 |
| `governance/src/route-security.ts` | `mkt.session.list` / `mkt.session.manifest` 元数据与注释对齐（`enforcement: route-guard`、`pep` 描述、item 160 边界说明）；不新增/放宽 Action/角色/租户 |
| `governance/test/p11-b-human-read.test.mjs` | **新增 12 例**：fake DB + 真实 PDP/PEP/handler/资源门禁；覆盖正向（admin/tenant-admin/owner+DB policy）、DTO 六字段、状态筛选、无权限、跨租户、无成员、未认证、负向资源、Manifest humanRead 无 LOADING / 节点仍 LOADING、跨租户 404、节点/服务 legacy 回归、节点专用路由回归、无 PEP fallback、enforce 白名单 |
| `governance/test/b-1-node-session-discovery.test.mjs` | 兼容用例更新：legacy 节点行为不变；human admin 按 item 160 走 PDP 放行（原 `403 NODE_IDENTITY_REQUIRED` 断言替换为 `200` + Decision `PERMIT/EXPLICIT_ALLOW`） |
| `governance/test/deliv-session-e2.test.mjs` | **新增 4 例**（embedded-postgres 18.4 + 全量迁移 + 真实 HTTP/签名/Lease）：human admin 本租户 list + MANIFEST_READY Manifest 不触发 LOADING；未认证 401 / 普通成员无 policy 403 / 跨租户 403·404；资源暂停后 human list `403 SHR_RESOURCE_SUSPENDED` |
| `docs/ops/p11-b-human-read-evidence-20261223.md` | 本文件（契约 delta + 证据） |

**未改**（边界核对）：`governance/src/pdp.ts`（策略基线/决策）、`governance/src/pep.ts`、`governance/src/grant-authority.ts`、`governance/src/market/grant.ts`、`governance/src/delivery/session-observability.ts`、`governance/src/index.ts`、任何迁移 SQL / `db/migrations.mjs`、`governance/db/*`、node-agent、console、`AUTHZ_PEP_MODE`/`MARKET_*`/生产配置/生产策略行。**无新增迁移**（v80 仍最新）。

## 4. 负向 / 安全矩阵（有测试证据）

| 场景 | 期望 | 实际结果 | 证据 |
|---|---|---|---|
| human admin / tenant-admin 本租户 list | 200，仅本租户/资源 | PASS（PDP `PERMIT/EXPLICIT_ALLOW`，shadow + enforce） | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| 租户成员（owner）持 DB policy allow | 200（`policy:<id>` 显式 allow） | PASS | `p11-b-human-read.test.mjs` |
| 同租户普通成员无 DB policy | 403 `AUTHZ_DENIED`（`NO_MATCHING_POLICY`），不查会话、不进资源门禁 | PASS（shadow、enforce、无 PEP fallback） | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| 跨租户 admin（tenant-b 访问 tenant-a） | 403 `AUTHZ_DENIED`（指定 tenantId）/ 403 `SHR_TENANT_MISMATCH`（默认租户） | PASS | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| 无租户成员资格 | list 403；Manifest 404 | PASS | `p11-b-human-read.test.mjs` |
| 未认证 list / manifest | 401 | PASS（handler `AUTHENTICATION_REQUIRED`；生产全局门更早 401） | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| 负向资源 SUSPENDED / 未知资源 | 403 `SHR_RESOURCE_SUSPENDED` / `SHR_RESOURCE_NOT_REGISTERED` | PASS | `p11-b-human-read.test.mjs`、`deliv-session-e2`（资源暂停后 human list） |
| Manifest 跨租户/无成员 | 404 `SESSION_NOT_FOUND`，无 `manifest` 字段 | PASS | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| human 读 `MANIFEST_READY` Manifest | 200 且状态保持 `MANIFEST_READY`，无 `UPDATE ... LOADING` | PASS | `p11-b-human-read.test.mjs`、`deliv-session-e2` |
| 节点 legacy 列表 / 服务列表 | 200（shadow 旧口径） | PASS | `b-1-node-session-discovery`、`p11-b-human-read`、`deliv-session-e2` |
| 节点专用 `GET /nodes/:nodeId/sessions` | 节点 + policy → 200；human → 403 `NODE_IDENTITY_REQUIRED` | PASS | `b-1-node-session-discovery`、`p11-b-human-read` |
| 无 route-PEP / `AUTHZ_PEP_MODE=off` | 同 PDP 判定（admin 200、operator 403），不回退角色捷径、不写 Decision 行 | PASS | `p11-b-human-read.test.mjs` |
| `AUTHZ_PEP_MODE` shadow vs enforce（仅路由白名单 LAB） | 同主体矩阵一致；enforce 下普通成员 PEP 先 `403 ACTION_DENIED`；跨租户仍 handler 403 | PASS | `p11-b-human-read.test.mjs` |
| 既有 Observability / E-01 / P0-05 / RIT / Lease | 不回归 | PASS（见 §5 回归清单） | 见 §5 |

## 5. 实际执行的测试与结果（2026-12-23）

### 5.1 构建

| 命令 | 结果 |
|---|---|
| `cd governance && npm run build`（`tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs`） | **PASS**（tsc 0 错；复制 2 个 ERP asset） |

### 5.2 新增 / 定向

| 命令（`governance/`，`node --import tsx --test ...`） | 结果 |
|---|---|
| `test/p11-b-human-read.test.mjs` | **12/12 PASS** |
| `test/b-1-node-session-discovery.test.mjs` | **9/9 PASS** |
| `--test-concurrency=1 test/deliv-session-e2.test.mjs`（embedded PG 18.4 + 全量迁移，~23s） | **13/13 PASS** |

### 5.3 相关回归（定向文件）

| 命令（`governance/`） | 结果 |
|---|---|
| `test/route-pep.test.mjs test/route-security-registry.test.mjs test/gapc-p0-05-grant-authority.test.mjs` | **43/43 PASS** |
| `--test-concurrency=1 test/session-artifact-content.test.mjs test/session-observability.test.mjs test/gapc-p0-05-grant-decisions-db.test.mjs`（~92s） | **43/43 PASS** |
| `--test-concurrency=1 test/c1-ac7-negative-matrix.test.mjs test/session-authz-decision.test.mjs`（~46s） | **26/26 PASS** |
| `--test-concurrency=1 test/lease-authz.test.mjs test/p1-7b-bearer-rit.test.mjs`（~58s） | **25/25 PASS** |

合计实际执行 **171 个测试用例全部 PASS**（12+9+43+13+43+26+25；不含 5.1 构建）。

### 5.4 真实性与范围声明

- `p11-b-human-read.test.mjs`：Fastify inject + 内存 DB 替身；PEP/PDP/handler/资源门禁均为生产代码，仅数据层替身；不启动真实 PostgreSQL。
- `deliv-session-e2.test.mjs`：真实 embedded-postgres + 全量迁移 + 真实 Fastify HTTP + 真实 Ed25519 Manifest/Lease/Ready 链路；身份用 HTTP 头注入代替生产 mTLS/SSO（测试替身）；资源/租户为测试夹具，不代表生产数据。
- `session-observability` / `session-artifact-content` / `gapc-p0-05-grant-decisions-db` / `c1-ac7-negative-matrix` / `lease-authz` / `p1-7b-bearer-rit` 均为既有真实 PG 测试，未改其业务代码。
- 以上均为**本地测试/夹具结果**，不构成 lab/integration 联调、不构成生产验收、不改变 P11 准入状态。

## 6. 未覆盖 / NOT RUN

| 项 | 状态 | 说明 |
|---|---|---|
| UI-A human 浏览器 E2E（原 BLOCKED） | **NOT RUN（待 A/C 补做）** | 本 PR 只看后端口径；真实 企业微信 SSO / lab human admin / 浏览器页面（E2E-A1..A7）由 A/C 在 lab/integration 补跑；**不得用 `AUTH_DISABLED`** |
| lab/integration 真实环境部署 + 真实 human token 调用 | **NOT RUN** | 不部署、不碰生产；本机未起 lab 环境；证据仅限本地测试 |
| `AUTHZ_PEP_MODE=enforce` 生产切换 / 全量生产路由 enforce | **NOT RUN / 未改开关** | 仅在测试路由白名单（`mkt.session.list,mkt.session.manifest`）验证 shadow/enforce 同口径 |
| 完整 `npm test` / `npm run test:core` / `npm run test:ui` | **NOT RUN** | 只跑 §5 定向 + 相关回归；未在默认并发下重跑全量 embedded-PG 套件（P0-05 已记录并发初始化超时风险） |
| `GET /api/v1/market/sessions/:id` 详情 | **不存在 / 未新增** | 不在 UI-A 调用清单；未扩大 API 面 |
| 普通租户成员默认基线放行 | **未做（需 Owner/SEC 决策）** | 当前必须 DB `policy` 显式 allow；本 PR 不擅自放宽角色/租户/策略 |
| 多租户成员「按租户分别加载/判定角色」 | **未改（既有边界，见 §2.3）** | 全局身份门按默认租户加载角色；租户隔离仍由 handler 成员校验执行；跨租户非成员仍 403/404。若需按租户角色授权，另开认证/角色模型变更 |
| 真实多租户生产数据 / 跨租户真实成员关系验收 | **NOT RUN** | 仅测试夹具；生产验证由 Owner/QA/SEC 另定 |
| F-03 humanRead Manifest 的真实 lab 取证 | **NOT RUN** | 本地测试已覆盖 `MANIFEST_READY` humanRead 无 LOADING；lab 取证由 A/C 补 |
| `p11-backend-smoke-*` 文档同步 | **待 A/C 更新** | 12-16 文档仍记「human 403 = 已知 BLOCKED」为历史口径；建议 A/C 复跑 139 时同步 §A-08/E2E-A |

## 7. 回滚

- 无迁移、无 schema、无配置/开关、无策略/数据变更；回滚 = revert 本 PR 的代码/测试/文档提交（或关闭 PR 不合入）。
- 单独回滚行为：还原 `governance/src/delivery/session-api.ts` 与 `governance/src/route-security.ts` 即回到 human list `403 NODE_IDENTITY_REQUIRED` 旧口径（UI-A human E2E 会重新 BLOCKED）；无状态残留。测试/文档可一并还原或保留。
- 回滚不涉及数据库/生产部署；本次未部署，未写入任何生产库/生产策略。

## 8. 交付与后续

- PR #144：https://github.com/damutour0-spec/deepseek-harness/pull/144 （含本文件；不 force、不推主线）。
- **通知 A/C**：UI-A human E2E 的 BLOCKED 由本 PR 解除；请在 lab/integration 用真实 human admin 补 `GET /api/v1/market/sessions`（带 `resourceId`/`tenantId`）与 `GET .../manifest`（含 F-03 `MANIFEST_READY` humanRead 不产生 LOADING）的 API/浏览器 E2E，并同步 12-16 的 A-08 / E2E-A 证据口径。
- 后续（非本 PR）：若 Owner/SEC 决定「任意租户成员默认可读」，另行策略变更评审；140 attestation health 为独立 PR（`docs/ops/p11-next-160-140-plan-20261223.md` §2）。
- 边界声明：本证据只覆盖本地测试与夹具，不构成生产验收，不改变 P11 既有准入/验收状态；不替代 Owner/QA/SEC 独立验收。
