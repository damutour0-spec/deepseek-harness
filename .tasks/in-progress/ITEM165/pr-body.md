# Item 165 — 修复并发不同键发布 500/25P02（appendAssetAuditEvent 事务内重试 23505）

## 关联

- Task item: item 165（item 111 / PR #138 复现确认的独立产品缺陷）
- Requirement ID: REQ-SEC-008（发布/资产审计只追加且完整）、REQ-NFR-001（业务状态与 Outbox 同事务）、REQ-NFR-002（幂等/并发键）
- 基线: `feat/eaagp001-ontology-skill` @ `33bf8d5`（开发起点 `9b9593f` 含 PR #138；已 fetch 并 rebase 到最新主线）

## 负责目录

- `governance/src/assets/audit-service.ts`
- `governance/test/item165-concurrent-publish-audit.test.mjs`
- `governance/test/skill-manifest.test.mjs`（仅 fake DB 的审计 INSERT 桩对齐真实 PG `RETURNING` 语义）
- `.tasks/in-progress/ITEM165/`

未改迁移/v72–v80、B 文件、node-agent、生产配置；未改错误码/契约语义；未弱化审计只追加/幂等/原子性。

## 问题与修复

`appendAssetAuditEvent` 在显式事务内读到相同 `(chain_id, sequence)` 后捕获 `23505` 直接重试，但 PostgreSQL 已中止该事务，第二次查询返回 `25P02` → 并发不同键发布首试 HTTP 500。

修复为 `INSERT ... ON CONFLICT (chain_id, sequence) DO NOTHING RETURNING event_id`：冲突时 PostgreSQL 不抛错、不中止事务，返回 0 行后重读链尾重算并重试（最多 8 次）；审计仍与发布投影、生命周期事件、Outbox 同事务写入，非 23505 失败仍整笔回滚。未采用 SAVEPOINT，因为子事务会给审计行分配独立 `xmin`，破坏既有 item 111 / M2-1 的“同事务 xmin”证据；详见证据 `evidence.md` 的保存点与事务语义说明。

## 接口影响

- 无 API/错误码/契约/数据库 schema/迁移变更。
- 行为变化仅为：并发不同键发布不再出现 25P02 / 500；同键仍幂等只一份；每键各一份生命周期事件/审计/Outbox，Consumable 指针并发同键仍一份、不同键各一份。

## 测试结果

隔离 embedded PostgreSQL 18.4（Windows x64，Node v24.19.0），`--test-concurrency=1`：

- 修复前复现：`item165-concurrent-publish-audit.test.mjs` 失败，3 键并发返回 `[200, 500(25P02), 500(25P02)]`。
- 修复后新测试：1 pass / 0 fail（3 键并发全 200、不同键与同键四类事实 xmin 一致、审计链连续、审计失败整笔回滚、Consumable 指针同/异键、自动提交追加）。
- PR #139 CI 修复：`skill-manifest.test.mjs` 的 fake DB 对 `INSERT INTO asset_audit_event` 返回 `{ rows: [], rowCount: 1 }`，新代码以 `ON CONFLICT ... RETURNING event_id` 的 `rows.length > 0` 判成功而误判冲突；已改为返回 `{ rows: [{ event_id: params[0] }], rowCount: 1 }`，全库 grep 无其它同类测试桩。
- 回归（rebase 到 `33bf8d5` 后重跑，全部 0 fail）：
  - `skill-manifest.test.mjs`：32 pass / 0 fail（含 P2-2）。
  - `acx-b-m2-consistency.test.mjs`：7 pass / 0 fail（M2-1 四类事实 txid 全部一致）。
  - item 111 `item111-outbox-interrupt.test.mjs`：2 pass / 0 fail（并发不同键首试 PASS，已归档更新证据）。
  - `gapa-r3-01-txn` + `gapa-r3-01-interrupt` + `gapa-r3-01-deliver` + `acx-a-rel-03-artifact-release`：21 pass / 0 fail。
  - `acx-a-rel-02-five-failures` + `gapa-r2-02-audit-revoke` + `acx-b-m2-consistency`：15 pass / 0 fail。
  - `asset-v2-lifecycle` + `asset-routes-s1` + `asset-v2-permission` + `gapa-r3-04-retirement`：26 pass / 0 fail。
- `tsc --noEmit -p tsconfig.json` 退出码 0；`git diff --check origin/feat/eaagp001-ontology-skill HEAD` 干净。

## 证据路径

`.tasks/in-progress/ITEM165/`：

- `evidence.md`（修复说明、保存点方案与事务语义说明）
- `before-fix-repro.txt` / `before-fix-evidence.json`（失败复现）
- `after-fix-test.txt` / `after-fix-evidence.json` / `run-evidence.json`（修复后结果）
- `item111-regression.txt` / `item111-run-evidence-after-fix.json`
- `related-regression.txt` / `related-regression-2.txt` / `related-regression-3.txt`

## 未覆盖项

- Docker `postgres:16.16`：NOT RUN（本机 Docker 引擎管道不可用）；结果仅来自一次性 embedded PostgreSQL 18.4，不声称 PG16。
- 全量 `npm test`：NOT RUN。
- 独立 QA、合并与生产准入：未进行；本 PR 不称准入。

## 回滚方式

回退本次提交即可；仅改 `audit-service.ts`、新增测试和 ITEM165 证据，无迁移/数据回填。
