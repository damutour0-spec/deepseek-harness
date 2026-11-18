# EAAGP-001 S2：版本生命周期（deprecate / 引用保护）

- 日期：2026-11-18
- 切片：EAAGP-001 S2（[`implementation-slices.md`](../../.tasks/review/EAAGP-001/implementation-slices.md) §5）
- 范围：`governance/`（DB Migration、Service、路由、测试、文档）；未改契约方向、未 commit/push
- 状态：资产侧生命周期与引用保护的 E0 后端闭环已交付；**不可变 UPDATE/DELETE 触发器与 Console/UI 未交付**（见 §7 NOT RUN）

## 1. 交付内容

### 1.1 DB（expand）

`governance/db/migration-v38-asset-version-lifecycle.sql`（已在 `db/migrations.mjs` 登记）：

| 列 | 语义 |
|---|---|
| `asset_version.status` | `ACTIVE` / `DEPRECATED`（列级 CHECK）；历史行按默认 `ACTIVE` 保留 |
| `asset_version.replaced_by_version_id` | 自引用 FK（替换目标必须存在）+ 列级 CHECK（不能指向自己） |
| `asset_version.deprecated_at` / `deprecated_by` / `deprecation_reason` | 废弃证据（`detail` 上限 500 字符） |
| `asset_version.lifecycle_revision` | 生命周期乐观版本号（每次废弃 +1） |
| `idx_asset_version_lifecycle` | `(asset_id, status)` 查询索引 |

Migration 只做 expand，不重写冻结正文／`content_digest`，可重复执行（`IF NOT EXISTS` / 默认值）。共享 runner 以分号切分 SQL，因此 **不能用 PL/pgSQL 触发器块**；不可变内容触发器与设计 S2 的 DB 项按 NOT RUN 保留。

### 1.2 API

`POST /api/v1/assets/:id/versions/:version/deprecate`

请求体：

```json
{ "replacedBy": "asset.a@2.0.0", "reason": "superseded by 2.0.0", "tenantId": "tenant-a" }
```

- `replacedBy` 接受精确 versionId（`asset@version`）；也接受同资产内的 version 标签。
- 租户从认证上下文派生；`tenantId` 只是选择器，非成员 → 403 `TENANT_ACCESS_DENIED`；跨租户对象 → 404（防枚举）+ 拒绝审计。
- 只有 human 主体可废弃（`AUTH_DISABLED=true` 的 dev 身份除外，仅本地）。
- 成功返回：

```json
{
  "versionId": "asset.a@1.0.0",
  "lifecycleStatus": "DEPRECATED",
  "consumable": false,
  "replacedBy": "asset.a@2.0.0",
  "contentDigest": "sha256:…",
  "deprecatedAt": "…",
  "deprecatedBy": "u.owner-a",
  "deprecationReason": "…",
  "lifecycleRevision": 2
}
```

- 重复 deprecate 且 `replacedBy` 相同 → 200 + `idempotentReplay: true`（不重复写审计）；`replacedBy` 不同 → 409 `ASSET_VERSION_DEPRECATION_CONFLICT`。
- 错误码：

| HTTP | code | 触发 |
|---|---|---|
| 404 | `ASSET_NOT_FOUND` / `ASSET_VERSION_NOT_FOUND` | 资产/版本不存在或跨租户（带 `decisionId`） |
| 422 | `ASSET_REPLACED_BY_INVALID` | `replacedBy` 非字符串/非精确 ID/跨资产 |
| 422 | `ASSET_REPLACED_BY_NOT_FOUND` | 替换目标不存在 |
| 422 | `ASSET_REPLACED_BY_SELF` | 替换目标 = 自身 |
| 422 | `ASSET_REPLACED_BY_DEPRECATED` | 替换目标已废弃 |
| 409 | `ASSET_VERSION_REPLACEMENT_CYCLE` | 替换链成环 |
| 422 | `ASSET_DEPRECATION_REASON_INVALID` | `reason` 不是字符串 |
| 409 | `ASSET_VERSION_DEPRECATION_CONFLICT` | 已废弃但 `replacedBy` 不同 |

版本列表／详情（`GET /api/v1/assets/:id/versions`、`GET /api/v1/asset-versions/:versionId`）新增：

- `lifecycleStatus`、`consumable`、`replacedBy`、`deprecatedAt`、`deprecatedBy`、`deprecationReason`、`lifecycleRevision`、`contentDigest`；
- 列表支持 `?lifecycleStatus=ACTIVE|DEPRECATED`（与 S1 的 `?status=` 评估状态过滤分离，非法值 400 `ASSET_LIFECYCLE_STATUS_INVALID`）；
- 历史读取始终返回原 `contentDigest` 与冻结正文（OWNER 或持 `ast.content.read` 的共享访问者）。

### 1.3 引用保护（新消费拒绝，历史复现保留）

| 新消费入口 | 行为 | 错误 |
|---|---|---|
| `POST /api/v1/roles/:id/packages`（RolePackage 组包） | 引用已废弃版本拒绝 | 409 `ASSET_VERSION_DEPRECATED`（消息带 `replacedBy`） |
| `POST /api/v1/assets/:id/versions`（新冻结依赖） | 依赖已废弃版本拒绝 | 422 `DEPENDENCY_VERSION_DEPRECATED` |
| `POST /api/v1/variants`（Variant 派生） | parent 已废弃拒绝 | 409 `ASSET_VERSION_DEPRECATED` |
| `POST /api/v1/variants/:id/materialize`（物化） | parent 已废弃拒绝 | 409 `ASSET_VERSION_DEPRECATED` |
| `POST /api/v1/assets/:id/versions/:version/publish` | 已废弃版本不可再发布 | 409 `ASSET_VERSION_DEPRECATED` |

历史复现：既有 `role_package_assets` 行、`asset_dependencies` 行与版本正文不被改写；`GET /api/v1/asset-versions/:versionId/references` 仍返回历史 RolePackage 引用及其 `contentDigest`。

### 1.4 幂等（复用 `idempotency.ts` 六段键）

- 新写路由位于 `/api/v1/assets` 前缀内，`POST` 由 `assetIdempotencyPreHandler/onSend` 覆盖，唯一键仍是
  `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)`；`requestHash` 独立比较。
- 实测 `route_template = /api/v1/assets/:id/versions/:version/deprecate`，`state=SUCCEEDED`、`legacy_state=NOT_LEGACY`、
  `expires_at` 有值；旧全局表 `request_idempotency` 不写。
- 同键同载荷回放首响应（`x-idempotency-replayed: true`），不二次执行、不二次写审计。

### 1.5 审计

- `ast.version.deprecate` 成功事件（`asset_audit_event`，`outcome=SUCCEEDED`）在业务事务内写入，含替换目标 digest；
- 拒绝事件（`outcome=DENY`）用本地 scope 守卫 `decisionId`，可在 `GET /api/v1/asset-audit-events?action=ast.version.deprecate` 查询；
- `action-registry`（EAAGP-003）已登记 `ast.version.deprecate` / `ast.version.consume`，本卡未改 Action 注册表。

## 2. 代码变更

| 文件 | 变更 |
|---|---|
| `governance/db/migration-v38-asset-version-lifecycle.sql` | 新增（expand） |
| `governance/db/migrations.mjs` | 登记 v38 |
| `governance/src/assets/version-lifecycle.ts` | 新增：deprecate 事务、替换链校验、消费守卫、视图 |
| `governance/src/assets/routes.ts` | 新增 deprecate 路由 |
| `governance/src/assets/access.ts` | 版本视图补生命周期字段 |
| `governance/src/assets/identity.ts` | 补 freeze/publish/deprecate/consume Action 常量 |
| `governance/src/asset-production.ts` | 新冻结依赖／物化 parent 的废弃检查 |
| `governance/src/v1.ts` | 组包、Variant 派生、publish 的废弃检查 |
| `governance/test/asset-version-lifecycle.test.mjs` | 新增 9 项 E0 测试 |

## 3. 验证（2026-11-18，项目 Node v24.19.0，`governance/` workdir）

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **0 error** |
| 新增 S2 测试 | `node --import tsx --test --test-concurrency=1 test/asset-version-lifecycle.test.mjs` | **9/9 PASS** |
| S1 回归 | `... test/asset-routes-s1.test.mjs` | **6/6 PASS** |
| 幂等/PDP 回归 | `... test/sec-pdp-idempotency.test.mjs` | **24/24 PASS** |
| governance 全量 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | 见 §4 |

### 4. 全量回归

2026-11-18 最终一次无并发干扰的完整运行：

- 命令：`node --import tsx --test --test-concurrency=1 test/*.test.mjs`（workdir `governance`，65 个测试文件）
- 结果：**tests 648 / pass 648 / fail 0，exit 0，duration ≈ 783s**
- 日志：`governance/.tmp/s2-full-test-fresh-20261118.log`

> 全量为本地 embedded-postgres 隔离运行；不含真实企业 SSO／生产库／浏览器 E2E。
> 首次全量运行（`s2-full-test-final-20261118.log`）曾出现 `skill-manifest-pg` 端口竞争
> （同工作区其它任务并发跑测试，`could not bind ... 55441`）；该文件单独重跑 6/6 PASS，
> 最终全量无失败。

## 5. 回滚

1. 停止 deprecate／引用保护入口（回退 `v1.ts`、`asset-production.ts`、`assets/routes.ts` 的相关检查）；
2. 保留 `asset_version` 生命周期列与历史审计（expand 列不删除）；
3. 若发生错误废弃：roll-forward 新建正确版本并改 `replacedBy`（需先修复替换链），**不删除**已写审计与历史版本；
4. Migration 回滚只停止新写，不 DROP 列（destructive contract 需单独审批）。

## 6. 与 EAAGP-002／003 的边界

- 组包端到端（EAAGP-002 RolePackage 闭包、packageDigest）未联调；本卡只声明资产侧契约测试通过。
- `decisionId` 仍是资产本地 scope 守卫证据；EAAGP-003 PEP/PDP 逐路由接线在 003 S2 波次，见
  [`route-pep-pdp-wiring.md`](./route-pep-pdp-wiring.md)。

## 7. NOT RUN

| 项 | 状态 | 原因 |
|---|---|---|
| 冻结内容 UPDATE/DELETE 数据库触发器 | **NOT RUN** | 共享 Migration runner 按 `;` 切分，不能承载 PL/pgSQL；service 层已做引用保护 |
| 历史 `data_migration_exceptions` 异常报表 | **NOT RUN** | 本卡无历史异常数据；列默认 ACTIVE，未做异常扫描 |
| 并发冻结／同键 IN_PROGRESS 的双线程压测 | **NOT RUN** | 幂等基座已由 `sec-pdp-idempotency` 覆盖；本卡未新增并发冻结用例 |
| Console／浏览器（Draft 编辑器、冻结确认、版本详情 UI） | **NOT RUN** | 本卡只交付后端；`console/` 未改 |
| EAAGP-002 组包端到端／packageDigest | **NOT RUN** | 跨域联调不在本卡 |
| 生产库 Migration／真实企业身份 | **NOT RUN** | 未部署 |
