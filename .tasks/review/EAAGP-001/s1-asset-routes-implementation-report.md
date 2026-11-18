# EAAGP-001 S1 实施报告：资产路由扩展（/api/v1）

- 日期：2026-11-18
- 执行者：Full-stack Developer Agent
- HEAD：`c0bdd245e836c9d55644f8d0d95e8284d72a772d`（`feat(sec): 003 S1 role_assignment 租户化`）
- 设计依据：`implementation-slices.md` §4 S1、§14（P0-1／P0-2）、`architecture-design-package.md` §4.9／§6.2、`adr-contract-drafts.md`、`data-contracts.schema.json`
- 边界：只修改 `governance/` 与 `EAAGP-001/` 设计证据；未 commit／push；未修改 `role_assignment`／`policy.ts`。
- 背景注意：本工作区同时存在 EAAGP-002 B 阶段在途修改（`index.ts` 的 `registerRoleDefinitions`、`migrations.mjs` 的 `migration-v37-rbr-role-definition.sql`）。本报告只声明 S1 相关改动。

## 1. 交付内容

### 1.1 路由（全部在 `/api/v1` 前缀内；P0-1 不新增无前缀 `/assets` 同名族）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/v1/assets` | 服务端筛选：`canonicalKind`（`kind` 别名）／`q`／`name`／`tags`（逗号或重复参数）／`ownerId`／`status`；keyset 游标 `cursor`＋`limit`；`totalCount`；租户 scope + 有效 ShareGrant 可见性；`accessSource=OWNER|SHARE` |
| POST | `/api/v1/assets` | 保留并写入 `canonicalKind`／`tags`／`source`／`license`／`revision`；租户从认证上下文派生；写 `ast.definition.create` 审计 |
| GET | `/api/v1/assets/:id` | 详情：版本、授权范围内引用、`auditAvailable`；跨租户不可见 → 404 + 拒绝审计；共享访问原文按 Grant 动作脱敏 |
| PATCH | `/api/v1/assets/:id` | 目录元数据修改；`revision` 乐观锁（409 `ASSET_REVISION_CONFLICT`）；写 `ast.definition.update` 审计；canonical 六段键幂等 |
| GET | `/api/v1/assets/:id/versions` | 版本列表；`status`／`cursor`／`limit`；版本级可见性过滤 |
| GET | `/api/v1/asset-versions/:versionId` | 版本详情；元数据与冻结原文分离（`ast.content.read` 才返回 `schema/deps/acl/source`，否则 `contentRedacted=true`） |
| GET | `/api/v1/asset-versions/:versionId/references` | 授权范围内 direct／inbound＋outbound 引用与 RolePackage 引用 |
| POST | `/api/v1/asset-shares` | 创建 ShareGrant；动作仅 `ast.version.read`／`ast.content.read`；有效期 ≤ 90 天；grantee 至少一种且禁止通配；写 `ast.share.create` 审计；canonical 六段键幂等 |
| GET | `/api/v1/asset-shares` | owner／grantee 可见列表；`versionId`／`granteeTenantId`／`status`／游标 |
| GET | `/api/v1/asset-shares/:id` | 可见详情；不可见 → 404 + 拒绝审计 |
| DELETE | `/api/v1/asset-shares/:id` | 逻辑撤销：`revision`＋`reason`，`revokedAt/revokedBy`，revision+1，保留审计；再撤 409 `SHARE_ALREADY_REVOKED` |
| GET | `/api/v1/asset-audit-events` | 审计读取；`admin/auditor` 才可读；租户 scope；`assetId`／`versionId`／`action`／`outcome`／`actorId`／`from`／`to`／游标；事件形状对齐 003 `$defs.auditEvent` 26 字段 |

### 1.2 数据与幂等

- 新增 Migration：`governance/db/migration-v36-asset-identity-s1.sql`，已注册到 `db/migrations.mjs`：
  - `asset_definition.canonical_kind`（历史 kind 就地归一，原 `kind` 保留）+ `revision`；
  - `share_grant`（versionId→assetVersion、actions JSONB、expiresAt、revokedAt/By/reason、revision、索引）；
  - `asset_audit_event`（26 字段镜像、`(chain_id, sequence)` 唯一、outcome/actor/classification CHECK、按租户/资源/动作索引）。
  - 全部 `IF NOT EXISTS`／带条件回填，可重跑（由 `sec-approvals-migration` 的整套重放测试覆盖）。
- 幂等：`governance/src/idempotency.ts` 扩展 `ASSET_IDEMPOTENCY_PREFIXES = ['/api/v1/assets','/api/v1/asset-shares']`，写方法扩展为 `POST`＋`PATCH`；唯一键仍为 SEC-ADR-09 六段键 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`，`requestHash` 独立比较；旧全局 `request_idempotency` 钩子对非资产路由保持原行为。
- 新增源码（`governance/src/assets/`）：`identity.ts`、`access.ts`、`audit-service.ts`、`catalog-service.ts`、`share-grant-service.ts`、`routes.ts`；`index.ts` 挂载 `registerAssetIdentityRoutes`。

### 1.3 安全与错误口径

- 租户只取认证上下文；`tenantId` 仅为选择器，非成员 → 403 `TENANT_ACCESS_DENIED`；跨租户对象按 404 防存在性泄露。
- 不可见访问写 `asset_audit_event`（`outcome=DENY`），响应带 `requestId`＋本地 scope 守卫 `decisionId`（`dec_local_*`）。
- **`decisionId` 是本地 scope 守卫证据，不是 EAAGP-003 PDP Decision**；PEP/PDP 逐路由接线属 003 S2 波次，见 §4 NOT RUN。

## 2. 证据（E0 固定夹具，真实 PostgreSQL / embedded-postgres）

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 0 error |
| 新增 S1 测试 | `node --import tsx --test --test-concurrency=1 test/asset-routes-s1.test.mjs` | 6/6 PASS |
| 幂等／迁移回归 | `node --import tsx --test --test-concurrency=1 test/sec-pdp-idempotency.test.mjs test/sec-approvals-migration.test.mjs` | 32/32 PASS |
| 路由安全注册表 | `node --import tsx --test test/route-security-registry.test.mjs` | 7/7 PASS |
| 全量回归 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | 624 项中 623 PASS；唯一失败是长跑中 `sec-role-grant-single-tenant-auth-disabled.test.mjs` 的 teardown 卡住被人工释放（该文件 2/2 断言已先 PASS，单独重跑 2/2 PASS）；无 S1 断言回归 |

新增测试覆盖：服务端筛选与稳定翻页；POST 元数据保留；PATCH revision 冲突与幂等重放不二次写入；跨租户目录/详情/版本 404＋拒绝审计；共享动作/期限校验；共享后目录/原文可见；撤销后下一请求立即不可见；审计读取租户隔离与非 auditor 403；P0-1 不注册无前缀 `/assets`。

## 3. 回滚

1. 从 `index.ts` 移除 `registerAssetIdentityRoutes` 挂载，删除 `governance/src/assets/`；
2. 恢复 `v1.ts` 中 `/api/v1/assets` GET／POST／详情旧实现与 `idempotency.ts` 旧前缀/方法集合；
3. 从 `db/migrations.mjs` 移除 `migration-v36-asset-identity-s1.sql`（已执行环境按 expand 只增列/表处理，不删除审计与撤销记录）；
4. 发生错误授权时立即撤销对应 ShareGrant（逻辑撤销），不改写历史审计。

## 4. NOT RUN（未覆盖／未验证）

- **EAAGP-003 PEP/PDP 逐路由接线**：S1 当前只做认证上下文 + 租户 scope + ShareGrant 的最小授权闭包；`ast.*` 动作未送 PDP 求值，`decisionId` 非 PDP Decision。属 003 S2 波次。
- **Console／浏览器 E2E**：本任务仅后端路由与测试；`console/` 未改。
- **真实企业 SSO / 多租户成员数据回填演练**：测试使用固定 `x-test-auth` 夹具，不代表生产身份链路。
- **真实 DSH／节点外部系统**：无（S1 不涉及）。
- **历史 kind 异常报告**：migration 只做归一，未生成 `data_migration_exceptions` 级别的异常报表。
- **S2 生命周期**（版本 deprecated／replacedBy、冻结不可变触发器）：不在 S1 范围。
- **生产环境验收**：未部署、未对生产数据库执行 migration。

## 5. 全量回归记录

- 第一次全量使用默认并发（`test/*.test.mjs`）时，embedded-postgres 在并发初始化下大量失败（`initdb: could not find suitable text search configuration`、进程被终止、超时），失败均属环境资源竞争，未出现断言回归；该次结果不作为验收证据。
- 最终证据：`--test-concurrency=1` 全量运行（日志 `governance/.tmp/asset-s1-full-test-20261118.log`）：
  - `tests 624 / pass 623 / fail 1 / duration 1917s`；
  - 唯一失败项是 `test/sec-role-grant-single-tenant-auth-disabled.test.mjs` 在长跑中 `after()` teardown 挂起（无 DB 进程、无新输出），为避免阻塞后续文件人工释放该子进程，runner 记为文件级失败；该文件两条断言在释放前均已 PASS，且单独重跑结果为 `tests 2 / pass 2 / fail 0`；
  - 其余 622 项全部 PASS，覆盖 `sec-pdp-idempotency`、`sec-approvals-*`、`role-assignment-tenant`、`market-*`、`deliv-*`、`automation-*`、`flt-*`、`skill-manifest*`、`task-run-review`、`tenant-admin-auth` 等；S1 新增测试 6/6 PASS。
- 根 `npm run test:core`（含 console build/lint、node-agent、runtime/mtls）本卡未执行：范围只到 `governance/`，`console/` 与 `node-agent/` 未修改。
