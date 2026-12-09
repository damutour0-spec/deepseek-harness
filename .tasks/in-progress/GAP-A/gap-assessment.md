# GAP-A 主线 A（资产中心生产化）差距盘点

- 评估日期：2026-12-09
- 代码：`120110f0998ff67a1c47363b2a5618e1a07f7558`（分支 `damutour0-spec/gap-a`）
- 范围：只读盘点。未改生产代码，未连接生产库，未启动治理面或控制台。
- 等级：S0 未实现 / S1 原型 / S2 已实现未完整验证 / S3 集成验证 / S4 场景验收 / S5 生产就绪。
- 约束：Mock、静态页、手工 SQL、临时 Fixture、以及本轮未重跑的单元测试，一律不能记 S4 或 S5。生产准入板仍是 NOT ADMITTED（2026-12-07 只读复核），因此本盘点没有 S5。

## Owner 评审注记（2026-12-09，不改下列证据）

Owner 接受本盘点为当前差距基线，同时判定主线 A 生产化验收不通过。八维评级保持原文：UI、API、数据模型、生命周期、依赖、安全、运行时为 S2，运维为 S1；没有 S4 或 S5。

下文 §0 和差距清单 G1 记录的是本工作树当时看不到 `docs/architecture/00`–`03`。该事实已被后续合并取代：PR #38 于 `cb4c7d00b030d59f434fc5027cab2f2e0c275d5d` 把这些基线与 ADR-002 合入 `feat/eaagp001-ontology-skill`。G1 不再是当前缺口，也不进入整改任务。当前状态、门禁视图和整改规划见同目录 `review-addendum.md` 与 `remediation-plan-v1.md`。本注记不改写下面的代码证据。

## 0. 基线与本轮证据边界

任务点名的四份架构基线在本工作树不存在：

- `docs/architecture/00-architecture-baseline.md`
- `docs/architecture/01-acceptance-criteria.md`
- `docs/architecture/02-domain-ownership-and-integration.md`
- `docs/architecture/03-cross-domain-contracts.md`

`docs/architecture/` 里只有蓝图、技术方案和 v3.1/v3.2 方案设计。代码自己引用的冻结输入是：

- `docs/planning/P0-1-对象边界与契约冻结.md`（生命周期目标链、类型、权限边界）
- `docs/planning/EAAGP-PHASE2-架构草案-v0.1.md`（Asset Model V2 表）
- `docs/planning/EAAGP-PHASE2-方向决策稿-v1.0.md`（主线 A：Asset Center V2 + Ontology M1）
- `.tasks/review/EAAGP-001/architecture-design-package.md` 与 `implementation-slices.md`

本盘点以这些仍在仓库里、且被 `governance/src/asset-lifecycle.ts`、`asset-permission.ts`、`migration-v53-phase2-asset-v2.sql` 引用的文档为对照，不把设计文档里的“已实现”当成证据。

本轮没有运行截图，也没有新的 API 调用记录。自动化测试只做了源码清点，没有重跑。因此最高只标到 S2：代码和迁移在树里，集成与场景验收本轮 NOT RUN。

域归属（代码注释，不是自然人）：资产域适配 EAAGP-001；Action Registry、六段幂等键、SEC 审批契约 EAAGP-003。P0 业务关闭（2026-11-25）不等于这八个生产化维度已验收。

## 1. 八维度摘要

| # | 维度 | 等级 | 一句话 |
| --- | --- | --- | --- |
| 1 | UI / Studio | S2 | 控制台页面已挂到真实 `/api/v1` 草稿与目录接口，有空态和错误条；本轮没有浏览器走查，且存在未挂载的第二套 Studio 组件。 |
| 2 | API | S2 | `/api/v1` 资产、生命周期、依赖、Manifest 路由是真实后端，有错误码和资产前缀幂等；草稿与评估列表没有租户谓词。 |
| 3 | 数据模型 | S2 | Asset Model V2 表在 v53 落地，但旧 `asset` 表和 `asset_definition` 仍并存；冻结内容没有数据库触发器。 |
| 4 | 资产生命周期 | S2 | `DRAFT→VALIDATED→FROZEN→EVALUATED→APPROVED→PUBLISHED→DEPRECATED` 在显式 API 里有事务迁移；没有构建、可逆停用、归档，冻结观察器不在同一事务。 |
| 5 | 依赖管理 | S2 | 环、缺失目标、不兼容闭包都有服务和路由；写入 hard 边时环只告警，不拒绝。 |
| 6 | 安全治理 | S2 | 全局身份门、目录租户过滤、AssetPermission、ShareGrant、审计链、明文秘密扫描已在代码中；SEC 审批号不核销审批单，资产 PEP 仍是本地守卫。 |
| 7 | 运行时集成 | S2 | ReleaseManifest 可签发和验签，节点按 `dependency_manifest` 生成 Cordis patch；本轮没有真实 DSH 装载或执行。 |
| 8 | 运维能力 | S1 | 平台发布窗口有备份和回滚脚本；资产目录没有自己的监控、告警、备份和版本回滚。 |

最大缺口：控制台实际读取的草稿接口，以及评估列表，按资产 id 全表返回，不校验租户；同一产品里还留着无租户的旧 `asset` 表。在这条路径收口之前，不能把主线 A 标成集成已验证。

## 2. 分维度证据

### 2.1 UI / Studio — S2

挂载点是 `console/src/components/platform/PlatformPage.tsx`。资产中心六页和各 Studio 都有 case：

- M1 六页：`asset-overview`、`asset-registry`、`asset-detail`、`ontology-editor`、`asset-evaluation`、`asset-publication`（约 61–66 行）
- Studio：`connector-studio`、`schema-studio`、`tool-studio`、`skill-studio`、`ontology-studio`、`knowledge-studio`、`modeling-studio`（约 68–74 行）

数据路径是真实接口，不是内置列表。`console/src/components/platform/useStudio.ts` 读取 `GET /api/v1/assets?limit=100&kind=`、`GET /api/v1/assets/:id/drafts`，保存走 `PUT .../drafts/:draftId`，校验和冻结走 `/api/v1/studio/drafts/:id/validate` 与 `.../freeze`。Skill 页 `SkillWorkspace.tsx`、本体页 `OntologyWorkspace.tsx` 再调用 `/api/v1/skill-studio/drafts/...` 与 `/api/v1/ontology-studio/drafts/...`。Tool 页通过 `studios/tool/toolApi.ts` 调 `/api/v1/tool-studio/drafts/...`。

反馈与错误：

- 各 `components/studios/*/*Studio.tsx` 有 `studio-error-banner`。
- 资产工作台 `OntologyEditorPage.tsx` 使用 `AssetApiErrorState`、加载块和空列表，编译 404 时不伪造 Compiled JSON。
- `asset-workbench/__tests__/M1ViewsSmoke.test.tsx` 要求六页在空响应时渲染空态。
- `AuthoringStudios.tsx` 的固定夹具文案写明“未调用生产系统 / 未调用模型”。这是程序夹具，不能当成场景验收。

差距：

- `components/studios/skill/SkillStudio.tsx` 与 `components/studios/ontology/OntologyStudio.tsx` 没有被 `PlatformPage` 引用。线上 Skill/本体用的是 `SkillWorkspace` / `OntologyWorkspace`。两套页面并存。
- 本轮没有打开控制台，没有截图，没有对空态、错误态、跨页状态做浏览器走查。
- 达到 S3：在隔离治理面上一遍点通目录、草稿保存、校验失败、冻结冲突，并留下请求记录。达到 S4：用一条真实资产业务场景（不是固定夹具）由验收人签字。

### 2.2 API — S2

真实路由（治理面 Fastify，不是静态桩）：

| 能力 | 位置 | 路径 |
| --- | --- | --- |
| 旧目录 | `governance/src/assets.ts` `registerAssets` | `GET/POST /assets`、`POST /assets/:id/deprecate` |
| 生产目录 | `governance/src/v1.ts`、`governance/src/assets/routes.ts` | `GET/POST /api/v1/assets`、`GET /api/v1/assets/:id`、`POST /api/v1/assets/:id/versions`、`POST .../publish`、`POST .../deprecate` |
| 草稿 / 冻结 / 评估 | `governance/src/asset-production.ts` `registerAssetProduction` | `GET/POST /api/v1/assets/:id/drafts`、`PUT .../drafts/:draftId`、`POST .../freeze`、`POST /api/v1/asset-evaluation-runs`、`GET /api/v1/asset-evaluation-runs`、`GET /api/v1/evaluation-runs` |
| 生命周期 | `governance/src/asset-lifecycle.ts` | `GET/POST /api/v1/asset-versions/:versionId/lifecycle` |
| 依赖 | `governance/src/dependencies/routes.ts` | `GET /api/v1/dependency-graph/cycle-detection` 等 |
| Manifest | `asset-production.ts` 约 781–806 行 | `POST /api/v1/releases/:releaseId/release-manifests`、`POST /api/v1/release-manifests/:id/verify` |
| Studio | `skill-studio.ts`、`tool-studio.ts`、`ontology-studio.ts` 等 | `/api/v1/*-studio/drafts/:draftId/...` |

装配：`governance/src/index.ts` 同时注册 `registerAssets`、`registerAssetProduction`、`registerAssetIdentityRoutes`，以及 SEC 吊销和审批。

鉴权：`governance/src/global-runtime-auth.ts` 的 `onRequest` 门覆盖非公开路径。公开前缀只有 `/healthz`、`/admin`、企业微信登录。`AUTH_DISABLED=true` 注入 dev admin，注释写明生产配置禁止打开。

校验与错误码：草稿修订冲突 `DRAFT_REVISION_CONFLICT`（409），缺修订 `DRAFT_REVISION_REQUIRED`（400），明文秘密 `SECRET_CONTENT_DETECTED`（422），生命周期非法迁移 `ASSET_LIFECYCLE_TRANSITION_INVALID`（409）。`assetRouteHandler`（`assets/audit-service.ts` 约 298 行）把拒绝收成 `{ error: { code, message, requestId, decisionId } }`。

幂等：`governance/src/idempotency.ts` 对 `/api/v1/assets` 与 `/api/v1/asset-shares` 使用六段键 `(tenant, actor_kind, actor_id, method, route_template, idempotency_key)`。旧的全局 `request_idempotency` 仍留给非资产 POST，没有收成第二套资产协议。显式生命周期在同一事务里按目标状态回放，重复迁移不重复记账（`asset-lifecycle.ts` 约 466–498 行）。

差距：

- `GET /api/v1/assets/:id/drafts`（`asset-production.ts` 737 行）是 `SELECT * FROM asset_drafts WHERE asset_id=$1`，没有租户条件，也没有包进 `assetRouteHandler`。
- `POST` 创建草稿只检查 `asset_definition.id` 存在（738–743 行），不检查调用方租户。
- `GET /api/v1/asset-evaluation-runs` 与 `GET /api/v1/evaluation-runs`（765–772 行）按版本或全表 `LIMIT 200`，没有租户谓词。控制台 `useStudio` 正是读草稿这条路径。
- 旧 `/assets` 错误形如 `{ error: 'not_found' }`，与 `/api/v1` 的 `error.code` 不一致，也没有幂等键。
- 本轮未对上述路径做带身份的调用。既有集成测试在 `governance/test/asset-routes-s1.test.mjs`、`asset-v2-lifecycle.test.mjs` 等，文件头写明使用 embedded-postgres 和 E0 夹具，不代表生产验收。本轮 NOT RUN。
- 达到 S3：用一次性 Postgres 重跑资产路由测试，并记录一次跨租户读草稿必须 404、同租户写草稿 2xx 的调用。达到 S4 仍要业务场景，而不是这组测试 PASS。

### 2.3 数据模型 — S2

三套身份同时在库里：

| 模型 | 迁移 / schema | 表 | 状态词 |
| --- | --- | --- | --- |
| M0 统一注册 | `governance/db/schema.sql` 约 5–20 行 | `asset`（主键 id，另有 version 列，唯一 `(id, version)`） | `active` / `deprecated` |
| v3.1 五层 | `governance/db/migration-v31.sql` | `asset_definition`、`asset_version`、`variant`，以及后续角色包 / 构建物 | definition：`draft/active/deprecated`；version 后来为 `ACTIVE/DEPRECATED` |
| Asset Model V2 | `governance/db/migration-v53-phase2-asset-v2.sql` | `asset_type`、`asset_type_schema`、`asset_type_evaluator`、`asset_type_adapter`、`asset_artifact`、`asset_permission`、`asset_lifecycle_event`；并给 `asset_version` 加 `lifecycle_state` | 见 2.4 |

v31 注释写明 additive、不改旧 `asset` / `preset`。v53 注释写明不建第二套 Catalog，类型表挂在既有 `asset_definition` / `asset_version` 上。这个目标和代码现状不一致：`registerAssets` 仍向 `asset` 插入，`/api/v1` 使用 `asset_definition`。这是两套目录，不是一份投影。

其他相关表：`asset_drafts`、`asset_dependencies`（`migration-v31-detailed.sql`），`asset_evaluation_runs`（`migration-v31-asset-production.sql`），`asset_audit_event`（`migration-v36-asset-identity-s1.sql`），`share_grant` 由共享授权服务写入，`asset_candidates`（v47），`asset_health_snapshots`（v39）。当前迁移文件一直到 `migration-v65-task-run-artifact.sql`。本轮没有连库核对生产已应用到哪一版。

不可变：`migration-v38-asset-version-lifecycle.sql` 第 8–11 行写明设计要求的冻结内容触发器没有加，因为共享迁移器按分号切分，放不下 PL/pgSQL。保护只在服务层。`asset_version.schema` 仍是 JSONB，和“类型化详情 + 有界 JSONB”的方向并存；v53 把大对象挪到 `asset_artifact`，但没有证据表明旧 JSON 已停止作为权威内容。

差距：旧表仍可写；冻结内容可以被任何持有数据库权限的 SQL 改掉；本轮没有迁移重放记录。达到 S3：在空库重放全部迁移两次，确认旧 `asset` 不再被新 API 写入，并证明冻结行的内容列更新会被拒绝。达到 S4：用一条已发布资产证明历史 digest 在迁移后不变。

### 2.4 资产生命周期 — S2

P0-1 §2.1 的目标链在 `governance/src/asset-lifecycle.ts` 第 39–53 行：

`DRAFT → VALIDATED → FROZEN → EVALUATED → APPROVED → PUBLISHED → DEPRECATED`

显式 `POST /api/v1/asset-versions/:versionId/lifecycle` 在一个事务里锁版本行、校验迁移、写 `asset_lifecycle_event`、更新投影、写 `asset_audit_event`。`DEPRECATED` 没有出边。`EVALUATED` / `PUBLISHED` 要求同一 digest 的通过评估。类型 `lifecycle_policy.requiresApproval === true` 时，发布要求 body 里带 `approvalId`。

和任务清单的对照：

| 任务状态 | 代码 | 结论 |
| --- | --- | --- |
| 草稿 | `asset_drafts` + 生命周期 `DRAFT` | 有。版本 API 不能把状态设回 DRAFT（`VERSION_LIFECYCLE_TARGETS` 不含 DRAFT/VALIDATED）。 |
| 验证 | `VALIDATED`，以及 `studio_validation_runs` | 迁移表有 DRAFT→VALIDATED，但是版本 API 设不了 VALIDATED。校验记录和生命周期状态是两条线。 |
| 构建 | 无此生命周期状态 | `build_artifact`、`asset_artifact.kind=COMPILED`、`POST /api/v1/tool-build-artifacts` 是旁路对象，不是版本状态。 |
| 冻结 | `FROZEN` | 有。既有冻结路由靠 `onSend` 观察器补事件（同文件约 18–21、667–671 行），与业务写不同事务。 |
| 发布 | `PUBLISHED` | 有，且会把旧 `status` 同步成既有含义。 |
| 停用 | 无独立停用 | 只有单向 `DEPRECATED`。`asset_type.status` 可以是 `disabled`，那是类型注册，不是版本停用。 |
| 归档 | 无资产归档 | `role_definition` 有 `ARCHIVED`。任务归档接口在 `tasks.ts` 返回 410。 |

测试：`governance/test/asset-v2-lifecycle.test.mjs` 覆盖投影、非法迁移、幂等和跨租户 404。文件头写明 E0 夹具，不代表生产验收。本轮 NOT RUN。

达到 S3：隔离库里走通草稿→校验→冻结→评估→发布→废弃，并证明观察器失败时不会出现“已冻结但无事件”。达到 S4：停用与归档要么正式映射到 DEPRECATED 并写进验收口径，要么做成可逆停用和只读归档后再做场景验收。

### 2.5 依赖管理 — S2

实现：

- 边：`governance/src/dependencies/dependency-service.ts`。关系 `hard` / `weak` / `derived`。写边要求源版本属于调用者租户，目标版本对调用者可见。
- 环：`cycle-detector.ts`，`GET /api/v1/dependency-graph/cycle-detection`。
- 缺失：`role-closure-service.ts` 对不存在的 knowledge snapshot 返回 `422 CLOSURE_MISSING_TARGET`；硬环返回 `422 CLOSURE_CYCLE`。
- 不兼容：同文件把兼容性结果收成 `422 CLOSURE_INCOMPATIBLE`。Schema import 环在 `schemas/schema-service.ts` 返回 `400 SCHEMA_IMPORT_CYCLE`。Skill 草稿有拓扑排序和 `cycleMembers`（`skill-studio.ts`）。
- 建议：`recommendation-engine.ts` 对不兼容变更给出升级 / 重评 / 人工复核，不自动改版本。

差距：`dependency-service.ts` 第 7 行写明，添加 hard 边形成环时仍写入，只在响应里给 `cycleWarning`，把阻断留给图分析和冻结门禁。版本冲突没有独立的“依赖版本区间求解器”；精确版本靠闭包和 digest。本轮没有拿一组互相依赖的真实资产跑环和不兼容变更。

达到 S3：同一隔离库里证明 hard 环在写入或冻结时被拒绝（二选一，并固定口径），缺失目标 422，不兼容变更不能进入新的生产引用。达到 S4：用一条会破坏下游岗位包的不兼容变更做场景验收。

### 2.6 安全治理 — S2

已有代码：

- 身份：`registerGlobalRuntimeIdentityGate`（见 2.2）。
- 目录租户：`governance/src/assets/catalog-service.ts` 只列出本租户或有效 `share_grant`（动作 `ast.version.read`）。不可见资产对外 404。
- 共享：`governance/src/assets/access.ts`。跨租户只认未撤销、未过期、动作匹配的 ShareGrant。注释写明资产 PEP adapter 属 EAAGP-003，本模块是本地闭包。
- 资产权限：`asset_permission` 的 VIEW / EDIT / MAINTAIN，显式 DENY 优先。`requireAssetPermission` 用在生命周期、权限授予、部分本体和知识 API。`asset-permission.ts` 第 18–19 行写明这不是 SEC PDP，也不改既有 PEP。
- 审计：`asset_audit_event` 按 `tenantId:yyyy-mm-dd:a` 链追加，`prevEventHash` / `eventHash`。拒绝审计由 `assetRouteHandler` 触发。
- 秘密：`asset-production.ts` `secretFindings` 在冻结时拒绝形如 password / api_key / access_token 的明文字段，要求 `secretRef`（约 71–113 行）。扫描是键名启发式。
- 审批路由：`registerSecApprovals` 存在。生命周期在目标为 `APPROVED` 时要求 body 带非空 `approvalId`（`asset-lifecycle.ts` 450–452 行），发布时若类型策略要求审批也检查这个字符串。

差距：

- `approvalId` 不查询 SEC 审批表。调用方可以提交任意字符串。这不是 SEC 决定核销。
- 资产路由的 `decisionId` 来自 `asset-local-scope-guard-v1`（`audit-service.ts` 第 9–10 行），不是 EAAGP-003 PDP。
- 草稿和评估列表绕过目录租户过滤（见 2.2）。全局身份门只证明“有人登录”，不证明“能看这行草稿”。
- 旧 `/assets` 没有租户列检查。
- 数据库层没有冻结内容触发器（见 2.3）。
- 本轮没有越权调用记录。`governance/test/asset-v2-permission.test.mjs`、`asset-routes-s1.test.mjs` 存在，NOT RUN。

达到 S3：跨租户草稿、评估列表、旧 `/assets` 全部 404 或 403，并有拒绝审计；`approvalId` 必须对应本租户、未过期、动作匹配的 SEC 审批。达到 S4：用双人审批和撤权后的下一请求做场景验收。达到 S5 还要生产准入打开，且生产禁止 `AUTH_DISABLED`。

### 2.7 运行时集成 — S2

Manifest：`issueReleaseManifest` / `getActiveReleaseManifest` / `verify` 在 `asset-production.ts`。签发写入 `release_manifest`，带 `content_digest` 和签名；超过 256 KiB 返回 `MF_TOO_LARGE`。验签使用发布签名配置的公钥。同文件评估绑定会在 release digest 与 artifact digest 不一致时返回 `409 RELEASE_DIGEST_MISMATCH`。

节点：`node-agent/node-agent.mjs` 的 `artifactPayload`（约 881–892 行）从 `dependency_manifest.patch`、`profile_bundle_refs`、编译器版本、运行时版本组装载荷；仅当工件声明 `eaagp.build-content-digest/v2` 时把 knowledge 精确依赖纳入摘要。随后 `runtimePatch` 写成 `cordis.patch.yml`，并追加本机安全关闭项（session log、插件清单等）。Ontology 依赖从 `dependency_manifest.ontologies` 读取（约 1351 行）。

差距：Manifest 准确性和 DSH 是否真的按该 patch 装载、执行，本轮没有进程证据。`node-agent/test/erp-mcp.e2e.test.mjs` 等测试描述了 `dsh --profile sdk`，本轮 NOT RUN。控制台固定夹具明确不声称生产连接成功。节点安全 patch 在签名之后追加，发布包不能把它签进去；这是部署策略，不是 Manifest 与运行时逐字段对账的现场记录。

达到 S3：一次隔离节点拉取指定 ReleaseManifest，校验 digest，启动 DSH，并记录实际工具集与 Manifest 条目一致。达到 S4：同一条业务任务在该装载上跑完并留下运行回执。

### 2.8 运维能力 — S1

能找到的是平台级窗口，不是资产中心运维：

- `deploy/deploy-p1.sh`、`deploy/rollback-p1.sh`：发布窗口把文件备份到 `/opt/eaagp/backups/p1-<stamp>`。
- `deploy/lab/c1-ac8-drill/drill.mjs`：实验室环境文件的字节级还原演练，不是资产版本回滚。
- `governance/src/fleet-v1.ts` 有 `rollbackArtifact`，对象是节点期望状态，不是目录里的 AssetVersion。
- `governance/src/knowledge-studio.ts` 有草稿 snapshot rollback。
- `governance/src/knowledge/relevance-observability.ts` 输出知识检索的 Prometheus 文本，没有资产冻结失败、评估失败或租户拒绝的告警规则。

资产版本废弃是单向的，没有“回到上一已发布版本”的目录 API。失败恢复目前只有草稿修订冲突（409）和生命周期幂等回放。没有资产表备份作业，也没有资产异常告警。

这是原型级运维借用，所以是 S1，不是 S2。达到 S2：写明资产目录的备份对象、保留期、失败告警和版本回退步骤，并在隔离环境演练一次。达到 S3：演练记录包含备份校验和恢复后的 digest 对比。S4/S5 需要生产准入和值班告警，当前不具备。

## 3. 与基线的差距清单

| ID | 对照 | 差距 | 等级影响 |
| --- | --- | --- | --- |
| G1 | 任务点名的四份 `docs/architecture/0*.md` | 仓库中不存在。后续验收没有一份同名基线可引用。 | 盘点口径风险 |
| G2 | P0-1 / v53：不建第二套 Catalog | `asset` 与 `asset_definition` 双写路径仍在。`schema.sql` 的 `asset` 由 `/assets` 继续 CRUD。 | 数据模型停在 S2 |
| G3 | 架构设计包 6.1：冻结内容数据库触发器 | `migration-v38` 明确未建触发器。不可变只在服务层。 | 数据模型 / 安全停在 S2 |
| G4 | 目录租户隔离（`catalog-service` 已做到的那条） | 草稿 GET/POST 与两条评估列表没有租户谓词。UI 读的是这条。 | 安全与 API 的最大缺口 |
| G5 | EAAGP-003 PEP/PDP | 资产决策仍是 `asset-local-scope-guard-v1`。`access.ts`、`audit-service.ts` 写明 PEP 接线 NOT RUN。 | 安全停在 S2 |
| G6 | SEC 审批 | `approvalId` 只检查非空并写入 `asset_version.approval_id`，不核销 `sec` 审批单。 | 安全子项实际是 S1 |
| G7 | P0-1 生命周期投影 | 显式 API 有事务；既有冻结/发布仍靠 `onSend` 补事件，可能与业务提交分叉。 | 生命周期停在 S2 |
| G8 | 任务要求的构建 / 停用 / 归档 | 无 BUILD、无可逆停用、无资产归档。 | 生命周期相对任务清单不完整 |
| G9 | 依赖硬环不得进入生产 | 写 hard 边只返回 `cycleWarning`，闭包阶段才 422。两套口径。 | 依赖停在 S2 |
| G10 | Manifest 被 DSH 真实装载 | 签发、验签、patch 生成在代码里。没有本轮装载回执。 | 运行时停在 S2 |
| G11 | 生产运维 | 无资产监控、告警、备份、版本回滚。平台备份脚本不能代替。 | 运维 S1 |
| G12 | 单套 Studio | Skill / Ontology 的 `components/studios/*` 未挂到 `PlatformPage`，与 Workspace 重复。 | UI 停在 S2 |
| G13 | 生产就绪 | 准入板 NOT ADMITTED。P0 关闭和历史测试 PASS 不抬这个等级。 | 禁止 S5 |

## 4. 优先补齐

1. 先收口 G4。给 `/api/v1/assets/:id/drafts`、评估列表补上与目录相同的租户和 ShareGrant 判定，拒绝写审计。这是控制台正在调用的路径。
2. 收口 G2。新写入只进 `asset_definition` / `asset_version`。`/assets` 改为只读投影或下线，避免第三套 id。
3. 收口 G6 和 G5。发布和 APPROVED 必须引用本租户有效 SEC 审批；资产读写点改调已登记的 action，未登记继续 403。
4. 固定 G9 口径。hard 环在写边或冻结时拒绝，不要一边写入一边只告警。
5. 补 G3 的等价约束。在迁移器允许的前提下拒绝已冻结内容列的 UPDATE/DELETE；做不到触发器，就要有单独的、可重放的数据库约束任务，不能继续只靠约定。
6. 把 G8 写进下一张任务单：构建是旁路产物还是版本状态；停用是否等于 DEPRECATED；归档是否要做。不要在 UI 上发明第四套状态词。
7. G11 在隔离环境做一次资产表备份和按 digest 恢复。在此之前运维保持 S1。
8. 补上 G1 的基线文件，或正式把 P0-1 与 EAAGP-001 架构包指定为替代基线，避免下一轮再对空路径。

下一等级的共同门槛：隔离 Postgres 上的集成记录（S3），然后是不含固定夹具冒充的业务场景签字（S4）。生产准入未打开之前，没有任何一项可以标 S5。

## 5. 本轮未执行

- 未启动 governance，未请求 `/api/v1/assets` 或草稿接口，无 HTTP 记录。
- 未打开控制台，无截图。
- 未重跑 `governance/test/asset-*.test.mjs`、`asset-v2-*.test.mjs`、`p1-*-asset*.test.mjs`，也未跑 node-agent 的 DSH 测试。
- 未连接生产 Postgres，未读取生产迁移版本。
- 根目录未跟踪的 `package-lock.json` 与本盘点无关，不纳入交付。
