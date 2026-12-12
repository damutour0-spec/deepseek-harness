# 旧资产 ID → 权威版本对照（GAPA-R2-01）

- 任务卡：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1 `GAPA-R2-01`
- 状态：实验室实现，未合并；生产仍 **NOT ADMITTED**
- 迁移：`governance/db/migration-v70-legacy-asset-version-map.sql`（expand-only / 只追加）
- 代码：`governance/src/legacy-asset-map.ts`
- 测试：`governance/test/legacy-asset-version-map.test.mjs`

## 1. 目的

旧单表 `asset(id, version, kind, ...)` 不再作为新 Release 的权威来源。本卡只做一件事：把旧 `(id, version)`
对到权威 `asset_definition` / `asset_version`，把对照时的 `content_digest` 固定在只追加的对照表里，并让
「未映射」成为可单独列出的清单。停写旧 `asset` 属于 `GAPA-R2-03`，`GET /assets` 改投影属于 `GAPA-R2-04`，
本卡都不改。

## 2. 数据模型

新表 `legacy_asset_version_map`：

| 列 | 说明 |
|---|---|
| `legacy_asset_id` / `legacy_version` | 旧 `asset` 的 `(id, version)`，联合主键的一部分 |
| `legacy_kind` | 旧 `asset.kind`，仅作对照上下文，不参与判定 |
| `authoritative_asset_id` | 权威 `asset_definition.id`；`UNMAPPED` 时为 NULL |
| `authoritative_version_id` | 权威 `asset_version.id`；`UNMAPPED` 时为 NULL |
| `content_digest` | 对照时权威版本的 `asset_version.content_digest`；`UNMAPPED` 时为 NULL |
| `mapping_status` | `MAPPED` / `UNMAPPED` |
| `mapping_revision` | 同一对旧 ID/版本的第几次对照，从 1 开始；联合主键的第三列 |
| `mapped_at` / `mapped_by` / `notes` | 对照时间、执行者、`UNMAPPED` 原因 |

约束与视图：

- `legacy_asset_version_map_target_check`：`MAPPED` 必须同时有权威 asset/version 和非空 Digest；`UNMAPPED`
  三列必须为 NULL。缺 Digest 的权威版本不会被写成 `MAPPED`。
- 主键 `(legacy_asset_id, legacy_version, mapping_revision)`：同一对重复写同一 revision 会失败，
  不会静默覆盖。
- `legacy_asset_version_map_current`：每对旧 ID/版本的 `mapping_revision` 最大行；读取只认这个视图。

## 3. 读写语义

- `backfillLegacyAssetVersionMap(db, { mappedBy? })`：读旧 `asset`，按 `(asset_id, version)` 找权威版本，
  **只 INSERT**。目标与 Digest 未变的对不产生新 revision；目标后来出现或变化时追加下一 revision
  （append-only remap）。权威版本缺失记 `UNMAPPED` + `AUTHORITATIVE_VERSION_MISSING`；权威行 Digest
  缺失记 `UNMAPPED` + `AUTHORITATIVE_VERSION_DIGEST_MISSING`。可重复执行、可中断续跑。
- `getLegacyAssetVersionMapEntry(db, id, version)`：读最新对照行。
- `listUnmappedLegacyAssets(db)`：以当前旧 `asset` 行为准，返回最新对照不是 `MAPPED` 的旧 ID/版本；
  这是单独的未映射清单，不与已对照样本混在一起。
- `resolveLegacyAssetVersion(db, id, version)`：Release 引用侧的解析入口。未对照、`UNMAPPED`、
  权威行缺失、目标身份不符、Digest 漂移全部 `resolved:false` 失败关闭；只有四者都对上才返回权威
  ID/版本/Digest。
- `verifyLegacyAssetVersionMap(db)`：对账最新 `MAPPED` 行与权威行，返回 `valid`、计数与问题清单
  （`AUTHORITATIVE_VERSION_MISSING` / `TARGET_MISMATCH` / `DIGEST_MISMATCH`）。

## 4. 边界与未覆盖

- 本卡不改 `POST /assets`，不碰 `node-agent/**`，不切 `AUTHZ_PEP_MODE`，不设置 `MARKET_*`。
- 对照按精确 `(asset_id, version)` 匹配；没有跨版本或「同内容不同版本号」的模糊匹配。
- 表只追加由实现与测试保证，没有加数据库触发器/RULE（共享迁移 runner 以 `;` 切分，不能承载 PL/pgSQL
  块）；`GAPA-R2-02` 之后如需列级防护另行决定。
- 对照完成后，未映射行仍留在旧 `asset` 可读；它们不会被新的 Release 引用，因为解析入口失败关闭。
- 本卡没有接线新的消费方；`resolveLegacyAssetVersion` 供后续 Release 闭包/`GAPA-R2-03` 使用。
- 不执行生产迁移、不连生产库；证据在一次性 `postgres:16` 隔离库上。

## 5. 回滚

停止读取对照表即可；不删除对照表来伪装从未对照。旧 `asset` 行与权威 `asset_version` 的内容、
`content_digest` 未被本卡改写，回滚不依赖数据恢复。迁移本身是加表/加视图/加索引，回退应用版本即可，
不需要 DROP。
