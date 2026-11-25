# v60 迁移说明：knowledge_index_build（P1-3，expand-only）

- 文件：`governance/db/migration-v60-knowledge-index-build.sql`
- 登记：`governance/db/migrations.mjs`（`migration-v58-p1-asset-types.sql` 之后；与并行 P1-6 v61 互不依赖）
- 状态：已实现，测试覆盖可重入；**真实环境部署 NOT RUN（本卡不部署）**
- 依据：[`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md) §5/§6、
  [ADR-0015](../adr/0015-knowledge-version-index-build-separation.md)

## 1. 变更内容

### 1.1 新表 `knowledge_index_build`

一行 = 外部引擎对某个不可变 Knowledge Version 的**一次**构建事实。

| 列组 | 列 | 说明 |
|---|---|---|
| 标识 | `index_build_id` (PK)、`tenant_id`、`asset_id` (FK asset_definition)、`asset_version_id` (FK asset_version) | 租户/资产/版本绑定；跨租户由服务层 404 |
| 快照 digest | `content_digest`、`document_manifest_digest`、`build_spec_digest`、`engine_config_digest` | 构建时快照；必须等于 Version 权威 digest；`kib_*_digest_chk` 要求 `sha256:` 前缀 |
| 引擎 | `provider_ref`、`engine`、`engine_version`、`engine_dataset_id`、`engine_index_version` | 引擎返回的代次，**不是** EAAGP 版本权威 |
| 状态 | `status`（9 值 CHECK）、`status_reason` | PENDING/BUILDING/BUILT/VERIFYING/VERIFIED/PUBLISHED/DEPRECATED/FAILED/VERIFY_FAILED |
| 计数 | `document_count`、`chunk_count`（≥0） | 与 manifest 一致 |
| 验证 | `verification_digest`、`verification_probe` JSONB、`build_evidence` JSONB | 探针/结果摘要；不得含正文 |
| 幂等/审计 | `idempotency_key`、`requested_by`、`requested_at` | 同租户同 key 唯一 |
| 时间/版本 | `built_at/verified_at/published_at/deprecated_at/deprecated_by/deprecate_reason`、`revision`、`created_at/updated_at` | `revision` 乐观锁 |

约束：

- `kib_published_fields_chk`：`PUBLISHED` 必须有 `engine_index_version` + `verified_at`；
- `kib_deprecated_fields_chk`：`DEPRECATED` 必须有 `deprecated_at`。

### 1.2 索引

| 索引 | 用途 |
|---|---|
| `kib_idem_uq (tenant_id, idempotency_key)` UNIQUE | 幂等键唯一 |
| `kib_spec_uq (asset_version_id, provider_ref, build_spec_digest) WHERE status NOT IN ('FAILED','VERIFY_FAILED')` UNIQUE | 同 spec 只允许一个非失败 build；失败后可重试 |
| `kib_version_idx (asset_version_id, status)` | 版本维度列表 |
| `kib_tenant_status_idx (tenant_id, status, created_at DESC)` | 租户/状态巡检 |
| `kib_asset_idx (asset_id, created_at DESC)` | 资产维度追溯 |

### 1.3 新表 `knowledge_index_build_event`（append-only）

`event_id` PK、`idempotency_key` UNIQUE、`tenant_id`、`index_build_id` FK、`from_status/to_status`（词表 CHECK）、
`actor_type/actor/reason/occurred_at/created_at`；索引 `kib_event_build_idx`、`kib_event_tenant_time_idx`。

- 投影（`knowledge_index_build.status/revision`）与事件在同一事务写；
- 事件 idempotency key 示例：`kib:build:<id>`、`kib:built:<id>:<engineIndexVersion>`、`kib:verify:<id>`、
  `kib:verified:<id>:<verificationDigest>`、`kib:publish:<id>:<verificationDigest>`、`kib:deprecate:<id>:<reasonDigest>`、
  创建事件 `kib:create:<id>`（`from=null,to=PENDING`）。

## 2. 应用顺序

`migrations.mjs` 明确顺序（与既有 v53/v58/v59 无破坏性依赖）：

```text
... v56 / v57 / v59 / v58 / v60（本迁移） / v61（P1-6，可并行，互不依赖）
```

- 迁移 runner 先剥离 `--` 行注释、再按 `;` 切分；本文件不使用 `DO` 块/函数/触发器；
- 本迁移**不修改** `asset_definition` / `asset_version` / `asset_artifact` / `asset_type*`，
  不改写任何既有行；旧 Knowledge（v1）资产保持可读。

## 3. 执行

**共享 runner（生产/本地一致）：**

```bash
cd governance
node scripts/migrate-up.mjs
```

**隔离测试库（测试代码路径）：** 按 `governance/db/migrations.mjs` 顺序应用全部迁移（含 v60）。

**可重入性：** 全部为 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`；
重复应用两次不重复建表/索引、不产生数据（测试 `p1-knowledge-asset.test.mjs` 已锁定）。

## 4. 迁移后校验（只读）

```sql
SELECT table_name FROM information_schema.tables
 WHERE table_name IN ('knowledge_index_build','knowledge_index_build_event');

SELECT indexname, indexdef FROM pg_indexes
 WHERE tablename='knowledge_index_build' ORDER BY indexname;

SELECT column_name, data_type, is_nullable FROM information_schema.columns
 WHERE table_name='knowledge_index_build' ORDER BY ordinal_position;

-- 状态词表自检（应返回 0 行）
SELECT status FROM knowledge_index_build
 WHERE status NOT IN ('PENDING','BUILDING','BUILT','VERIFYING','VERIFIED','PUBLISHED','DEPRECATED','FAILED','VERIFY_FAILED');
```

## 5. 回滚

前提：

1. 停用知识写路由/构建任务（不新建/不 verify/publish/deprecate）；
2. 确认 P1-5 尚未引用 `knowledge_index_build`（P1-5 前默认无 Manifest/RolePackage 引用）；
3. 已完成取证/备份（如有已发布 build）。

```sql
DROP TABLE IF EXISTS knowledge_index_build_event;
DROP TABLE IF EXISTS knowledge_index_build;
```

- **不删除** `asset_version` / `asset_artifact` / `asset_lifecycle_event` / `asset_audit_event`：
  已冻结 Knowledge Version 与 Document Manifest 是历史事实，删表后仍可读；
- 重新升级后 build 事实不可自动恢复（需按 Version + engineConfig 重建，重建产生新 `index_build_id`，
  符合 ADR-0015「重建不产生新版本」）；
- 回滚后 Manifest 不得引用 KNOWLEDGE Entry（P1-5 未实现，无影响）。

## 6. 风险与容量

- 表为**追加型事实表**，行数随「Version × 引擎配置 × 重建次数」增长；常用查询均有索引；
- `kib_spec_uq` 为部分唯一索引，`FAILED/VERIFY_FAILED` 不占用；`DEPRECATED` 占用（同 spec 不能再次插入，
  服务层返回 409 `KNOWLEDGE_INDEX_BUILD_DUPLICATE`，重建需新 engineConfig）；
- `verification_probe/build_evidence` 为 JSONB，服务层限制为有界摘要（不含正文），建议后续加长度约束（本卡未加）。

## 7. NOT RUN

- 生产/共享环境迁移执行、压测、容量评估：**NOT RUN**；
- 迁移回滚演练：**NOT RUN**（仅评审 SQL，未在非测试库执行）。
