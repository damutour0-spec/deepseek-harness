# ACX-A-TYPE-SCHEMA.SEED 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SCHEMA.SEED`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1） |
| 状态 | 实验室实现与迁移验收完成；未合并 |
| 日期 | 2026-12-12 |
| 环境 | 一次性 `postgres:16`（PostgreSQL 16.15，Docker 容器 `acx-schema-seed-pg`，验收后已删除）；Node v24.19.0 |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `add8785` |
| 证据性质 | 隔离库迁移与种子查询。不是生产验收；生产准入仍 **NOT ADMITTED** |

## 1. 改动

- 新增 `governance/db/migration-v71-acx-a-type-schema-seed.sql`（expand-only、幂等）。
- `governance/db/migrations.mjs` 登记 v71。

## 2. 验收步骤（实际执行）

1. 在一次性 `postgres:16` 容器中按 `migrations.mjs` 顺序应用 `schema.sql` + v31..v70（共 76 个文件）。全部成功；输出中的 `NOTICE ... already exists, skipping` 是既有迁移的可重放提示，不是失败。
2. 应用 v71 前查询基线：
   - `SELECT count(*) FROM asset_type WHERE code='schema'` → `0`
   - `SELECT count(*) FROM asset_type_schema WHERE asset_type_code='schema'` → `0`
3. 应用 `migration-v71-acx-a-type-schema-seed.sql`，再原样重放一次（幂等验证）。
4. 迁移后查询种子行（`psql -x`）：

```text
code                | schema
display_name        | Schema
schema_version      | eaagp.schema/v1
content_model       | hybrid
manifest_type       | <NULL>
delivery_channels   | []
lifecycle_policy    | {"requiresApproval": false}
limits              | {"sourceBytes": 1048576}
status              | active
type_schema_version | eaagp.schema/v1
dollar_schema       | https://json-schema.org/draft/2020-12/schema
dialect             | json-schema
dialect_version     | 2020-12
skeleton            | true
validator_id        | asset-type-structural-skeleton/v1
```

5. 重放后计数：`asset_type=1`、`asset_type_schema=1`，不重复插入。
6. 既有 v53/v58 类型行未改动：迁移后 `asset_type` 共 7 行（原 6 行 + `schema`），code 为 `context / knowledge / mcp-server / ontology / schema / skill / tool`。
7. `git diff --check` 干净。

## 3. 反向核对

- 迁移前 `asset_type.code=schema` 不存在（第 2 步计数为 0）。缺行是真实缺口，不把它写成已完成。
- 只在 `asset_type` / `asset_type_schema` 追加行；不 UPDATE/DELETE 既有行，不修改 `migration-v53` / `migration-v58` 原文件。
- 种子没有把 `manifest_type` 写成 `SCHEMA`：`session-manifest.ts` 的 `EntryType` 没有 SCHEMA，Schema 不是 SessionManifest 条目。

## 4. 未覆盖 / 残余

- **NOT RUN**：`npm test` / 全量回归 / `tsc`。本单没有 TS 改动，卡里未列测试命令；治理测试套件未在本 worktree 重跑。
- `POST /api/v1/schemas`（`governance/src/schemas/schema-service.ts`）仍未写 `asset_type_code` / `type_schema_version`；本卡按要求不改冻结写入。Release 闭包由 `ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE` 另做。
- 种子 `lifecycle_policy.requiresApproval=false` 与 v53/v58 一致，M2 §8 审批边界未变；Schema 不得因此被写成已进入可消费 Release。
- 未连接生产、未执行生产迁移、未切换 `AUTHZ_PEP_MODE` / `MARKET_*`、未改 workflow。
