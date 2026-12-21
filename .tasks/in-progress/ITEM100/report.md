# ITEM100 — 迁移末尾断言健壮性（legacy-asset-version-map）

## 范围

- 基线：`origin/feat/eaagp001-ontology-skill` @ `96bed86`（先 `git fetch --prune`；fetch 后远端 tip 为 `96bed86`）。
- 分支：`damutour0-spec/item-100-migration-tail-robustness`（从 `96bed86` 新建）。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/136 （未合并；等待 CI 绿与独立 QA）。
- 只新增本目录证据，未改产品源码、迁移、契约或测试断言；未碰生产；不称准入（**NOT ADMITTED**）。

## 核查结论：断言在基线上已满足本项要求

`governance/test/legacy-asset-version-map.test.mjs` 在 `96bed86` 上**已不再**断言「v70 是 migrations 末尾」：

- 已由主线既有提交 `01cacbc`（2026-12-14，`test(governance): 不再要求 v70 必须是最后一条迁移`，经 PR #101 合入 `feat/eaagp001-ontology-skill`）修复；`git merge-base --is-ancestor 01cacbc 96bed86` 退出码 0。
- 原断言为 `assert.equal(migrations.at(-1), V73)`；现为：
  - `assert.equal(migrations.includes(V70), true)`；
  - `const v70Index = migrations.indexOf(V70)`，遍历 `migrations.entries()`，对每个可解析为 `migration-vN` 且 `N > 70` 的迁移断言 `index > v70Index`（`${file} must be registered after ${V70}`）；
  - `before` 钩子另有 `assert.ok(v70Index > 0, 'GAPA-R2-01 migration must be registered in db/migrations.mjs')`，并只应用 `migrations.slice(0, v70Index)` 后单独应用 v70，不依赖末尾位置。
- 其它原断言均保留且未放宽：只新增 append-only 表与最新 revision 视图、可重复执行/幂等、expand-only 快照一致、约束、backfill/remap、读取失败关闭、对账 Digest 漂移、以及反向检查迁移/实现无全表重写（`DROP`/`UPDATE`/`DELETE`/`ALTER` 检查）。
- 本次不再重复改动同一处已正确的断言，避免无意义测试改动；新增证据证明现在及未来追加迁移不会再触发该测试的末尾断言失败。

## 验证（本机 Windows，Node v24.19.0，embedded-postgres 18.4.0-beta.17）

| 命令 / 检查 | 结果 |
| --- | --- |
| `node --import tsx --test --test-reporter=spec test/legacy-asset-version-map.test.mjs` | **9 pass / 0 fail**，exit 0（duration ~19.5s） |
| legacy + `p17-rit-migration` + `gapc-p0-03-listing-authority` + `gapc-p0-04-grant-authority` + `gapc-p0-02-role-package-authority` + `acx-run-td-02-task-definition`（`--test-concurrency=1`） | **39 pass / 0 fail**，exit 0（duration ~150.6s） |
| 追加合成 v81/v82 后复刻登记断言谓词（不改文件） | `baseline=true`、`withFuture=true`；当前迁移数 86，末尾为 v80，exit 0 |
| `npx tsc -p tsconfig.json --noEmit`（governance） | exit 0 |
| `git diff --check`（含分支级） | exit 0（无输出） |

说明：本机测试使用 embedded PostgreSQL（非持久、临时端口、一次性隔离库）。测试输出保留在：

- [legacy-asset-version-map.test.out.txt](./legacy-asset-version-map.test.out.txt)
- [related-migration-tests.txt](./related-migration-tests.txt)
- [future-migration-simulation.txt](./future-migration-simulation.txt)

## 未做 / 未覆盖

- 未改产品逻辑、迁移（含 v72–v80）或测试断言；未跑全量 `npm test`（本项只要求该测试与相关迁移注册/p17/子集顺序测试）。
- 未合并；等待 CI 绿与独立 QA。未触碰生产。
