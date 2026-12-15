# AC-M2 item 127 — SKILL 评估只接受当前修订的回归夹具

状态：代码、迁移和列出的测试已在 PR #113。本文件只补披露。未改产品代码，未改测试，未合并，未碰生产，未写 `release.CONSUMABLE`。

- PR：https://github.com/damutour0-spec/deepseek-harness/pull/113
- 分支：`damutour0-spec/item-127-skill-fixture-filter`
- 基线：`origin/feat/eaagp001-ontology-skill` 的 `4b1b6c7`（PR #110 合入，含 v75）
- 代码头：`bab4780`（本披露提交之前）
- 迁移：`governance/db/migration-v76-asset-version-draft-revision.sql`
- 登记：`governance/db/migrations.mjs` 中 v75（`migration-v75-audit-append-only-revoke.sql`）紧挨在前，v76 紧跟其后，中间不空号、不重复
- DSH 复核：CONDITIONAL PASS。代码、迁移、测试通过。独立重跑计数为 5/5、32/32、1/1、1/1、6/6、3/3、7/7、4/4，`tsc` 退出码 0。DSH 已验证 v76 单独应用、先 v75 再 v76、重放幂等，以及 v76 不把 v75 撤销过的权限授回去。差的是本披露。

## 全量 npm test

全量 `npm test`：**NOT RUN**。

原因：本卡只跑了下面列出的治理测试和 `tsc --noEmit`。仓库根的 `npm test`（governance 全套、node-agent、runtime、mTLS、console、UI）没有执行。这不是失败。DSH 也没有跑全量 `npm test`。

## 本机命令与结果

Node 为 `C:\Program Files\nodejs` 的 24.19.0。隔离库是一次性 Docker `postgres:16`，服务端 **PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2)**，用户 `mfg`，映射 `127.0.0.1:55473`。库名 `mfg_item127`、`mfg_skill_single`、`mfg_p17`。容器用完已删除。没有连接生产端口 5432。

### skill-eval-fixture-binding.test.mjs

`SKILL_EVAL_FIXTURE_DATABASE_URL` 指向 `mfg_item127`。5 pass / 0 fail。迁移 `applied=82`，顺序含 v75 然后 v76。服务端 16.15。

### skill-single-source.test.mjs

`SKILL_SINGLE_SOURCE_PG_URL` 指向 `mfg_skill_single`。1 pass / 0 fail。同一 PostgreSQL 16.15，`applied=82`。

### skill-manifest.test.mjs

32 pass / 0 fail。进程内测试，不连数据库。

### skill-type-matrix.test.mjs

1 pass / 0 fail。该文件不接受外部库。本机 UTF8 embedded initdb 因 Windows 用户名 GBK（`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`）失败后，测试自己回退 SQL_ASCII / **PostgreSQL 18.4**。迁移 `applied=82`，含 v75 然后 v76。`studioFixedRegression` 为通过，evidence 等于本次 `skill-regression-fixture` 运行 id。

### gapa-r2-00-app-write.test.mjs

7 pass / 0 fail。该文件自己拉起一次性 Docker `postgres:16`。

### tsc 与空白检查

`governance> node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` 退出码 0。

`git diff --check` 与 `git diff origin/feat/eaagp001-ontology-skill...HEAD --check` 都无输出，退出码 0。

### p17-rit-migration 与 PG16.15

官方文件 `governance/test/p17-rit-migration.test.mjs` 在本机 **没有跑完**。它只启动 embedded-postgres，没有外部库开关，也没有 SQL_ASCII 回退。3 个用例都在 `before` 的 initdb 失败：`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`。失败发生在任何 v59 / v75 / v76 断言之前。因此官方 p17 文件在本机是 initdb 失败，不是产品断言失败。

官方 p17 文件 **没有在 PostgreSQL 16.15 上执行**。它不能记成「p17 在 PG16.15 上 3/3 通过」。

同套分段和该文件里的断言在 PostgreSQL 16.15 上 **通过**。分段与文件里的 `before` 相同：v59 之前的迁移、插入历史 `node` 行、应用 v59、再应用 v59 之后的迁移（含 v75 与 v76）。断言覆盖 v59 紧跟 v57、`revocation_epoch` 回填与可重入、撤销表与运行审计列、epoch 递增，并确认 `asset_version.draft_revision` 已存在、`eaagp_app` 对 `runtime_audit_event` 的 UPDATE 仍为 false。输出：

```text
p17-pg16-replay ok server=16.15 (Debian 16.15-1.pgdg13+2) v59_after=migration-v57-p07-erp-write-idempotency.sql post_v59_includes_v76=yes draft_revision=yes runtime_audit_update=false
```

变基前，同一 PostgreSQL 16.15 上还验证过三种顺序：只应用 v76（列在，重放仍在，审计 UPDATE 仍授予，因为没应用 v75）；先应用 #110 的 v75 再应用 v76（列在，重放仍在，审计 REVOKE 仍在）；p17 那种先跳过 v59 的子集（当时 v76 在跳过集里，`draft_revision` 在，`revocation_epoch` 不在）。变基后的登记顺序以本节 PG16.15 分段结果为准：v75 在 v76 之前，v76 落在 v59 之后的那一段。

## 未覆盖 / 边界

- `domain-studios` 的冻结前置查询仍接受任意 `passed` 的 `test_kind`。`POST /api/v1/studio/drafts/:draftId/freeze` 在 `draft.kind === 'skill'` 时查询 `studio_test_runs`，条件是 `draft_id`、`draft_revision` 和 `status='passed'`，没有 `test_kind`。评估侧已经 fail-closed：`runAssetEvaluation` 只接受 `test_kind=skill-regression-fixture` 且修订号等于冻结时写入的 `asset_version.draft_revision`。这不是本次引入的，本次没有收紧这条冻结门。
- v76 之前已经存在的 `asset_version` 行，`draft_revision` 为 NULL。v76 只 `ADD COLUMN IF NOT EXISTS draft_revision INTEGER`，不回填。需要工作室夹具的 SKILL 版本（`kind=skill` 且 `source.studioValidationRequired`）在修订号为 NULL 时，`studioFixedRegression` 失败，evidence 为 `missing`。这是 fail-closed，按设计不回填。不要求工作室夹具的版本仍是 `{ id: 'not-required' }`。
- QA 观察：QA 本机 Docker 不可用，PostgreSQL 16.15 没有由 QA 独立复跑。全量 `npm test` 未跑（见上节，**NOT RUN**）。DSH 对 v76 单独应用、先 v75 再 v76、幂等和权限的验证不是这次 PG16.15 复跑。
- `studio_test_runs` 没有 `content_digest`。同一 `draft_revision` 上若绕过修订号改草稿正文，旧的 passed 仍可能被当成当前夹具证据。
- 生产环境、生产迁移、生产库：**NOT RUN**。未连接生产端口 5432。本证据不是生产准入（**NOT ADMITTED**）。PR 不在本卡合并。
