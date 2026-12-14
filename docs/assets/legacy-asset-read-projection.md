# GET /assets 权威投影（GAPA-R2-04）

- 任务卡：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.3 `GAPA-R2-04`
- 状态：实验室读路径。生产仍 **NOT ADMITTED**
- 代码：`governance/src/legacy-asset-read.ts`，由 `governance/src/assets.ts` 的 `GET /assets` 与 `GET /assets/:id` 调用
- 测试：`governance/test/gapa-r2-04-asset-read-projection.test.mjs`

本卡只改读。不删除旧表 `asset`，不改它的列，不写删除日期或退出日期。退出窗口仍是 HD-2，本卡不规定日期。`POST /assets` 仍是 GAPA-R2-03 的权威写路径，投影代码不插入新事实。

## 1. 读哪些行

`GET /assets` 返回一个数组，按 `id`、`version` 排序：

- 本租户权威资产：`asset_definition.current_version` 对应的那一行 `asset_version`。只存在于权威表、没有旧行的对象也在这里。
- 跨租户：只投影仍有效、动作为 `ast.version.read` 的 ShareGrant **指向的那个 `asset_version`**。不因为资产上有一份旧版本 Grant，就改读 `current_version`。同一资产有多份 Grant 时，列表每个被授权版本一行；详情未指定 `version` 时取这些版本里 semver 最大的一条。
- 未映射历史行：旧表 `asset` 里，最新对照不是 `MAPPED` 的行（含从未对照）。
- 对照状态是 `MAPPED` 但权威版本行已经不在的历史行：仍返回，标记见 §3。不从列表里悄悄去掉。

同 `id` 同时有权威当前版本和历史行时，只保留权威当前版本。历史行不另列。优先级是权威行，不是旧表。

租户：与 `GET /api/v1/assets` 同一套范围。`assetTenantScope` 给出调用方的成员租户。本租户行带全文。跨租户行只带 Grant 那个版本的身份和 Digest。`schema`、`deps`、`acl_roles`、`acl_scopes` 只在 **OWNER** 或该版本的 Grant 含 `ast.content.read` 时返回；否则 `contentRedacted` 为 `true`，这四个字段不出现。已撤销或已过期的 Grant 不生效。`grantee_subject_id` 只对该主体生效，不扩成整个租户。

不是成员、也没有这份 Grant 时，详情是 **404** `{ "error": "not_found", "id" }`，正文不带对方的名称、Digest 或 `decisionId`。资产确实存在时，这次 404 与权威 `GET /api/v1/assets/:id` 一样写 `asset_audit_event`（`outcome=DENY`，`safe_reason_code=ASSET_NOT_FOUND`）。对象不存在则不写。用 `tenantId` 选择自己不属于的租户是 **403** `TENANT_ACCESS_DENIED`，没有成员资格是 **403** `TENANT_MEMBERSHIP_REQUIRED`；这两类与权威 GET 一样写拒绝审计。`AUTH_DISABLED=true` 且不选租户时范围不受限，仅限本地开发。

未映射历史行和目标缺失行没有租户列。认证开启时不返回它们，避免把无租户历史正文泄漏给每个成员。不受限范围仍返回。

`GET /assets/:id`：

- 路径 ID 是权威 `asset_definition.id` 且调用方是本租户时，返回当前版本；`?version=` 指定该资产的某个版本。跨租户时 `?version=` 必须就是 Grant 指向的版本，否则 404，不改用 `current_version`。调用方看不见时按上面的 404，不回落到同 id 的旧行。
- 路径 ID 是旧 ID 且未指定 `version` 时，在已映射的 `legacy_version` 里取 **semver 最大** 的一条（`string_to_array(version, '.')::int[] DESC`），与旧 GET 的默认版本一致。不再按文本升序取最小。
- 该条对照的权威版本还在时，返回权威身份。响应里的 `id` 是权威资产 ID，可以和路径里的旧 ID 不同。
- 该条对照的权威版本不在时，不改选更旧的已映射版本，返回目标缺失标记。旧表里没有对应行则 404。
- 未映射历史行在未指定 `version` 时同样取 semver 最大，不再用 `version` 文本降序。
- 没有命中则 404，正文仍是 `{ "error": "not_found", "id": "<路径 id>" }`。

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
| `mappingStatus` | `UNMAPPED` | 与对照表词表相同。这行没有可用的权威版本 |
| `mappingStatus` | `MAPPED_TARGET_MISSING` | 最新对照仍是 `MAPPED`，但 `authoritative_version_id` 在 `asset_version` 里已经不在。不是静默 404，也不把旧正文当成权威投影 |
| `readOnly` | `true` | 这行只从旧表读出。投影不会把它写成新事实 |

已映射成功的对象和只存在于权威表的对象不带这两个字段。历史行的 `contentDigest`、`tenantId`、`authoritativeAssetId`、`authoritativeVersionId` 都是 `null`：旧表没有 Digest，也没有权威租户，投影不补 `default`。目标缺失的行不能被发布：发布口按权威版本查找，找不到就是 404。

`mappingStatus` 不是删除标记，也不是退出日期。

## 4. 不写新事实

`legacy-asset-read.ts` 只有 SELECT。`GET /assets` 不插入对照行，不增加旧表或权威表的行。资产存在但调用方看不见，或租户选择被拒绝时，路由按权威 GET 追加一条 `asset_audit_event`。对象不存在不写。

`POST /assets` 仍只进入权威表（GAPA-R2-03）。投影路径没有自己的 POST。未映射行没有 `asset_version`，`POST /api/v1/assets/:id/versions/:version/publish` 找不到版本，不会发布。`resolveLegacyAssetVersion` 对未映射和从未对照的旧 ID 仍然失败关闭。

## 5. 测试环境

DSH QA 对 PR #87 判 CONDITIONAL PASS 时，用的是 embedded PostgreSQL 18.4，不是本卡写的 postgres:16。复验 d3983e4 时 Docker 未启动，改用 PostgreSQL 16.11，没有独立复核证据里的 16.15 版本串。内容过曝这次复跑在 `postgres:16` 镜像上重新执行了 `SELECT version()`，结果是 PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2)。库是空的 `mfg_gapa_r2_04` 与 `mfg_gapa_r2_03`，不连生产。记录见 `.tasks/in-progress/GAPA-R2-04/qa-conditional-pass-evidence.md`。
