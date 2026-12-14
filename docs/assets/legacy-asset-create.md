# 旧创建口只写权威表（GAPA-R2-03）

- 任务卡：GAPA-R2-03
- 状态：实验室实现，未合并；生产仍 **NOT ADMITTED**
- 代码：`governance/src/canonical-asset-create.ts`、`governance/src/assets.ts`、`governance/src/semantics.ts`
- 测试：`governance/test/gapa-r2-03-canonical-create.test.mjs`

`GET /semantics` 仍只读旧表 `asset`。`GET /assets` 的权威投影在 GAPA-R2-04，见 `docs/assets/legacy-asset-read-projection.md`。本契约不改读路径。

## 1. 创建

`POST /assets`、`POST /semantics/metrics`、`POST /semantics/ontologies` 在一个事务里写入 `asset_definition` 与 `asset_version`。不 `INSERT` 旧表 `asset`。权威写失败则整笔回滚，不回落旧 `INSERT`。

`id` 是权威 `asset_definition.id`。版本 ID 是 `${id}@${version}`。

成功响应保留旧行字段，并增加：

| 字段 | 含义 |
|---|---|
| `authoritativeAssetId` | 权威 `asset_definition.id`，与响应 `id` 相同 |
| `authoritativeVersionId` | 权威 `asset_version.id`，形如 `skill.example@1.2.3` |
| `contentDigest` | 该版本 `content_digest`，形如 `sha256:` 加 64 位十六进制 |

同一资产同一版本再次创建返回 **409**，正文为：

```json
{
  "error": "authoritative_asset_exists",
  "id": "<asset id>",
  "version": "<version>",
  "authoritativeAssetId": "<asset id>",
  "authoritativeVersionId": "<asset id>@<version>"
}
```

`LEGACY_WRITE_GUARD_MODE=enforce` 时这些写口在进入处理器之前返回 **410** `LEGACY_WRITE_DISABLED`，两表都不增加行。`warn` 与 `off` 进入处理器，并且仍然只写权威表。

## 2. ACL

请求体仍用 `acl.roles` 与 `acl.dataScopes`。写入 `asset_version.acl` 时同时放 `scopes` 与 `dataScopes`，两份是同一数组。`context-service`、`domain-studios`、`knowledge-studio` 读 `acl.scopes`；只写 `dataScopes` 时 `scopes` 为空，空数组表示不限制。响应里的 `acl_scopes` 仍是这份范围。

## 3. 废弃

`POST /assets/:id/deprecate`：

- 旧表已有该 `id`：只 `UPDATE asset.status='deprecated'`，返回旧行。
- 旧表没有、权威定义有：只 `UPDATE asset_definition.status='deprecated'`，返回与创建响应对齐的字段，`status` 为 `deprecated`。不改 `asset_version` 内容列，不产生新身份。
- 两边都没有：404 `{ "error": "not_found", "id": "<id>" }`。
- `enforce`：410，处理器不执行，权威 `status` 不变。
