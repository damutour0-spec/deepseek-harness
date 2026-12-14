# P1 Schema Release 闭包（ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE）

- 状态：实验室实现（LAB）。**不是生产验收；生产准入仍 NOT ADMITTED**
- 任务卡：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5 `ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE`
- 上游：`ACX-A-TYPE-SCHEMA.SEED`（v71 种子行已合）、`GAPA-R2-02`（内容列不可变）
- 实现：`governance/src/schemas/schema-release-closure.ts`、`governance/src/schemas/routes.ts`、
  `governance/src/asset-production.ts`、`governance/src/delivery/session-manifest.ts`、
  `governance/src/delivery/knowledge-context-entry.ts`
- 测试：`governance/test/acx-a-type-schema-release-closure.test.mjs`

## 1. Schema 种子行

`asset_type.code='schema'` 与 `asset_type_schema(asset_type_code='schema', schema_version='eaagp.schema/v1')`
已由 `governance/db/migration-v71-acx-a-type-schema-seed.sql` 种下。Release 闭包只读该种子行，不重做迁移：

- `x-schema-dialect = 'json-schema'`
- `x-schema-dialect-version = '2020-12'`
- `manifest_type = NULL`（Schema 不是 SessionManifest 条目）
- `delivery_channels = []`（Schema 不直接向节点下发）

缺种子行或方言档位漂移时，Release 闭包以 `409 SCHEMA_SEED_MISSING` /
`409 SCHEMA_SEED_DIALECT_MISMATCH` fail-closed，不伪造种子。

## 2. Release 闭包字段

Schema 进入可消费 Release 的引用事实（`SCHEMA` 条目，治理面闭包，不经 SessionManifest 下发）：

| 字段 | 内容 |
|---|---|
| `seed` | 种子行：`code=schema`、`typeSchemaVersion=eaagp.schema/v1`、`dialect=json-schema`、`dialectVersion=2020-12`、`validatorId`、`manifestType=null`、`deliveryChannels=[]` |
| `exactVersion` | 被引用 Schema AssetVersion：`assetId`、`assetVersionId`、`version`（拒绝 `latest/stable`） |
| `identity` | 资产定义租户与调用租户一致 |
| `contentIntegrity` | `digest` = `asset_version.content_digest`；按冻结信封 `{schema,deps,acl,source}` 复算必须相等 |
| `importClosure` | `schema_imports` 精确导入闭包：`importedVersionId`、`importedDigest`、`contentDigest`、`required`、`closureDigest`、`algorithmVersion` |

Release 条目形状（`release_manifest.manifest.entries[]`）：

```json
{
  "type": "SCHEMA",
  "ref": "<schema assetId>",
  "assetId": "<schema assetId>",
  "assetVersionId": "<schema assetId>@<version>",
  "version": "<exact version>",
  "digest": "sha256:<asset_version.content_digest>",
  "delivery": "CONFIG",
  "mandatory": true,
  "metadata": {
    "seed": { "code": "schema", "typeSchemaVersion": "eaagp.schema/v1", "dialect": "json-schema", "dialectVersion": "2020-12", "manifestType": null, "deliveryChannels": [], "validatorId": "asset-type-structural-skeleton/v1" },
    "schemaVersion": "eaagp.schema/v1",
    "dialect": "json-schema",
    "dialectVersion": "2020-12",
    "contentDigest": "sha256:<asset_version.content_digest>",
    "importClosureDigest": "sha256:<closure digest>",
    "imports": [{ "schemaVersionId": "…", "importedVersionId": "…", "importedDigest": "…", "contentDigest": "…", "required": true }]
  }
}
```

## 3. 引用来源与接口

- `role_package_assets.usage_type='schemas'` 的精确 Schema 版本；
- RolePackage 绑定 Tool 精确版本后，`tool_runtime_bindings.schema_version_id` 指向的 Schema 版本；
- 只读查询：`GET /api/v1/schemas/:id/release-reference[?versionId=<exact version>]` 返回同一闭包
  对象与 `releaseEntry`。该路由按调用方租户 scope 鉴权：跨租户/非成员/无租户 membership 分别返回
  隐藏 404 `ASSET_NOT_FOUND` / 403 `TENANT_ACCESS_DENIED` / 403 `TENANT_MEMBERSHIP_REQUIRED`，
  响应不返回 Schema 正文、种子行、导入边或 Digest；只有同租户拥有者（或可见授权）可读取闭包。

`SCHEMA` 条目保留在 ReleaseManifest 并由签名覆盖；`buildSessionManifest` 在签发 SessionManifest 时
排除 `SCHEMA` 条目（`manifest_type=NULL`，不是节点交付条目）。旧 Release/旧 Digest 不改写。

## 4. 不变量与拒绝码

| 不变量 | 违反时错误码 |
|---|---|
| 种子行存在且 `json-schema/2020-12`、`manifest_type=NULL`、`delivery_channels=[]` | `SCHEMA_SEED_MISSING` / `SCHEMA_SEED_DIALECT_MISMATCH` / `SCHEMA_SEED_MANIFEST_TYPE_INVALID` / `SCHEMA_SEED_DELIVERY_CHANNEL_INVALID` |
| 被引用版本是精确 Schema 版本且同租户 | `SCHEMA_RELEASE_TARGET_INVALID` / `SCHEMA_RELEASE_TENANT_MISMATCH` / `SCHEMA_RELEASE_CLOSURE_INCOMPLETE` |
| `content_digest` 与冻结信封复算一致 | `SCHEMA_RELEASE_CONTENT_INTEGRITY_INVALID` |
| `schema_imports.imported_digest === 被导入版本 content_digest` | `SCHEMA_IMPORT_DIGEST_MISMATCH`（写路径 409 与新闭包 409） |
| 自导入被拒（含导入链自导入/环） | `SCHEMA_IMPORT_SELF`（任一边 `schemaVersionId === importedVersionId`，写路径 422、数据库 CHECK、Entry 校验 422） |
| import 闭包无环、不截断、不缺失 | `SCHEMA_IMPORT_CYCLE`（写路径 `pathBetween`、Release 闭包 `computeSchemaImportClosure`、Entry 层导入图 DFS 均拒绝 A→B→A 或更长的链式环）/ `SCHEMA_IMPORT_CLOSURE_PARTIAL` / `SCHEMA_IMPORT_TARGET_NOT_FOUND` |
| 同一 Schema 资产不出现多个被引用版本 | `SCHEMA_RELEASE_VERSION_CONFLICT` |

## 5. 边界与回滚

- 条目层 `assertSchemaReleaseEntry` 不只比对根版本：`metadata.imports` 的全部边都参与自导入与环检测，
  A 导入 B、B 导入 A（以及 A→B→C→B 等不经过根版本的环）都会以 `SCHEMA_IMPORT_CYCLE` 拒绝；
  数据库 CHECK/`schema_imports` 唯一键不替代这里对存储行篡改的防御。
- 不重做 v71 种子迁移；不改冻结写入顺序；不改 `node-agent/**`；不改旧 Digest；不新增迁移；不碰生产。
- `lifecycle_policy.requiresApproval=false` 与 M2 §8 审批边界保持未决；本卡不把 Schema 写成
  `release.CONSUMABLE` 准入。
- 回滚：停止把新的 Schema 放进可消费 Release；不改旧 Digest；代码可 `git revert`。
