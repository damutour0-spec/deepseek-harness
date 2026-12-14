# GET /assets 权威投影（GAPA-R2-04）

- 任务卡：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.3 `GAPA-R2-04`
- 状态：实验室读路径。生产仍 **NOT ADMITTED**
- 代码：`governance/src/legacy-asset-read.ts`，由 `governance/src/assets.ts` 的 `GET /assets` 与 `GET /assets/:id` 调用
- 测试：`governance/test/gapa-r2-04-asset-read-projection.test.mjs`

本卡只改读。不删除旧表 `asset`，不改它的列，不写删除日期或退出日期。退出窗口仍是 HD-2，本卡不规定日期。`POST /assets` 仍是 GAPA-R2-03 的权威写路径，投影代码不插入新事实。

## 1. 读哪些行

`GET /assets` 返回一个数组，按 `id`、`version` 排序：

- 权威资产：`asset_definition.current_version` 对应的那一行 `asset_version`。只存在于权威表、没有旧行的对象也在这里。
- 未映射历史行：旧表 `asset` 里，最新对照不是 `MAPPED` 的行（含从未对照）。已映射的旧行不另回一份，避免同一个对象出现两次。

`GET /assets/:id`：

- 路径 ID 是权威 `asset_definition.id` 时，返回当前版本；`?version=` 指定该资产的某个版本。
- 路径 ID 是旧 ID 且最新对照为 `MAPPED` 时，返回对照指向的权威版本。响应里的 `id` 是权威资产 ID，可以和路径里的旧 ID 不同。
- 对照指向的权威行不存在时返回 404，不用旧行冒充已映射对象。
- 其余命中的旧行按未映射历史行返回。没有则 404，正文仍是 `{ "error": "not_found", "id": "<路径 id>" }`。

`?kind=` 仍按 `kind` 过滤，空值表示不过滤。

## 2. 与旧契约兼容的字段

列表和详情都保留旧行上的这些名字：`id`、`kind`、`name`、`version`、`status`、`updated_at`、`owner`、`tags`、`schema`、`deps`、`acl_roles`、`acl_scopes`、`created_at`。

`id` 仍是资产 ID，不是 `asset_version.id`。已映射对象的 `id` 取权威 `asset_definition.id`。

另外带上和权威 GET 对齐的身份字段：

| 投影字段 | 权威 GET |
|---|---|
| `id` / `authoritativeAssetId` | `GET /api/v1/assets/:id` 的 `id` |
| `authoritativeVersionId` | `GET /api/v1/asset-versions/:versionId` 的 `id` |
| `version` | 版本详情的 `version` |
| `contentDigest` 与 `content_digest` | 版本详情的 `contentDigest`（同一字符串） |
| `tenantId` 与 `tenant_id` | 版本详情的 `tenantId`，以及资产详情的 `tenant_id` |

`acl_roles` 来自权威 `acl.roles`。`acl_scopes` 来自 `acl.dataScopes`，没有该键时用 `acl.scopes`。这与 GAPA-R2-03 的创建响应一致。

## 3. 未映射标记

未映射历史行多两个字段，名字不占用旧表的列：

| 字段 | 值 | 含义 |
|---|---|---|
| `mappingStatus` | `UNMAPPED` | 与 `legacy_asset_version_map.mapping_status` 的词表相同。表示这行没有可用的权威版本 |
| `readOnly` | `true` | 这行只从旧表读出。投影不会把它写成新事实 |

已映射对象和只存在于权威表的对象不带这两个字段。未映射行的 `contentDigest`、`tenantId`、`authoritativeAssetId`、`authoritativeVersionId` 都是 `null`：旧表没有 Digest，也没有权威租户，投影不补 `default`。

`mappingStatus` 不是删除标记，也不是退出日期。

## 4. 不写新事实

`legacy-asset-read.ts` 只有 SELECT。`GET /assets` 不插入对照行，不增加旧表或权威表的行。

`POST /assets` 仍只进入权威表（GAPA-R2-03）。投影路径没有自己的 POST。未映射行没有 `asset_version`，`POST /api/v1/assets/:id/versions/:version/publish` 找不到版本，不会发布。`resolveLegacyAssetVersion` 对未映射和从未对照的旧 ID 仍然失败关闭。
