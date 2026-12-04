# ONTOLOGY-PAYLOAD-FIX 修复证据

日期：2026-12-04。执行人：Grok（本任务 worker）。
PR：https://github.com/damutour0-spec/deepseek-harness/pull/19

## 1. 环境

- Node `v24.19.0`（`C:\Program Files\nodejs\node.exe`）。`governance` 目录执行 `npm ci`（105 packages）。未把根目录未跟踪的 `package-lock.json` 纳入提交。
- 一次性容器 `ontology-payload-pg`（postgres:16，仅 `127.0.0.1:55483`）。`node scripts/migrate-up.mjs` 结果 `applied=70 skipped=0 total=70`。
- 治理面：`AUTH_DISABLED=true`、`PORT=13107`、`DATABASE_URL=postgres://gov:gov@127.0.0.1:55483/governance`、`NATS_URL=nats://127.0.0.1:1`，`node --import tsx src/index.ts`。监听 `http://127.0.0.1:13107`。NATS 指到无服务端口，避免 outbox 发到本机 4222 上的生产 NATS。
- 未使用端口 5432，未改 `deploy-postgres-1` / `deploy-governance-1`。测完已停治理进程并 `docker rm -f ontology-payload-pg`。

服务端口径（未改）：`governance/src/ontology-studio.ts` 在 `name`、`uri` 或 `source` 去空白后为空时返回 HTTP 400 `OBJECT_TYPE_FIELDS_REQUIRED`。

## 2. 修复前（同一治理面，未改脚本）

| 命令 | 退出码 | 摘要 | 唯一失败 |
|---|---|---|---|
| `BASE_URL=http://127.0.0.1:13107 node scripts/seed-demo-data.mjs` | **1** | `ok=10 controlled=0 fail=1` | `create object-type WorkOrder` HTTP 400 |
| `BASE_URL=http://127.0.0.1:13107 node governance/scripts/demo-walkthrough-test.mjs` | **1** | **PASS=44 FAIL=1 SKIP=1** | `[Ontology] create object-type` HTTP 400 `OBJECT_TYPE_FIELDS_REQUIRED`（`name, uri and source are required`） |

与 PR #17 复验记录一致。修复前 walkthrough 没有记 `[Ontology] add property`：创建失败时响应里没有 object-type id，`if (otId)` 不进入该步。也没有记 `create relation`：Machine 的创建同样缺 `source`，响应里没有 id。

## 3. 修复后（同一治理面，只改了两处脚本的载荷）

| 命令 | 退出码 | 摘要 | object-type |
|---|---|---|---|
| `BASE_URL=http://127.0.0.1:13107 node scripts/seed-demo-data.mjs` | **0** | `ok=11 controlled=0 fail=0` | `create object-type WorkOrder` HTTP 200 |
| `BASE_URL=http://127.0.0.1:13107 node governance/scripts/demo-walkthrough-test.mjs` | **0** | **PASS=46 FAIL=0 SKIP=1** | `[Ontology] create object-type` HTTP 200 |

没有 FAILURES 段。服务端校验代码和用例允许列表都没有改。

PASS 从 44 变为 46，是因为原来的 1 条 FAIL 变成 PASS，并且创建成功后 `add property` 才被执行并记为 PASS（HTTP 400，原允许列表含 400）。SKIP 仍是 `[Knowledge] search — no snapshotId`（`create snapshot` HTTP 409，原允许列表含 409）。这不是本次 object-type 失败项。

`create relation` 修后仍然没有记入结果。Machine 载荷已带 `source`，但脚本用 `ot2.json.id` 取 id，而接口返回 `{ objectType, draft }`。修前这一步同样到不了。按本单边界没有改取 id 的代码。

## 4. 对照

| 脚本 | 修复前 | 修复后 |
|---|---|---|
| seed-demo-data | 退出码 1；`ok=10 fail=1`；`create object-type WorkOrder` HTTP 400 | 退出码 0；`ok=11 fail=0`；该步 HTTP 200 |
| demo-walkthrough-test | 退出码 1；PASS=44 FAIL=1 SKIP=1；唯一 FAIL 为 create object-type HTTP 400 | 退出码 0；PASS=46 FAIL=0 SKIP=1；该步 HTTP 200 |
