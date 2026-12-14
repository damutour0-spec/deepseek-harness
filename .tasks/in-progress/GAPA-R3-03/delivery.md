# GAPA-R3-03 冻结事务内 hard 环兜底复查（lab）

基线：`origin/feat/eaagp001-ontology-skill` @ `04e2661`（已含 PR #88 `GAPA-R3-01.DELIVER`、PR #86 `GAPA-R3-01.TXN`、R3-02 写边拒绝）。
本分支：`lab/gapa-r3-03-hard-cycle-txn`。未合并、不碰生产、不新增表。

## 交付

- `governance/src/asset-lifecycle.ts`
  - 新增 `hardCycleInFreezeClosure(client, versionId)`：在调用方事务内只读 `asset_dependencies`，
    只取 `normalizeRelationType(row)==='hard'` 的边（含按 `required` 归一成 hard 的历史 `uses`），
    从待冻结版本做起点的迭代 DFS，发现回边即返回环路径（首尾同节点）。Weak/Derived 边不参与。
  - `recordFrozenAssetVersionFacts` 在写任何 FROZEN 事实（投影/生命周期事件/业务审计/Outbox）之前调用该复查；
    有 hard 环抛 `422 DEPENDENCY_HARD_CYCLE`，由既有冻结路由的 `ROLLBACK` 整笔回滚。
    因此版本行、依赖边、`asset_definition.current_version`、事件、审计、Outbox 都不会留下。
- `governance/test/gapa-r3-03-freeze-hard-cycle.test.mjs`：一次性 embedded-postgres 隔离库覆盖 6 个用例。
- `docs/contracts/asset-lifecycle-events.md` §7：登记本次变更。

未改 R3-02 的写路径拒绝（`governance/src/dependencies/dependency-service.ts` 一行未动），只复用其
`normalizeRelationType`；不改 Weak/Derived 语义；不加新表；不改迁移。

## 语义

- 复查范围是**本次冻结版本的 hard 依赖闭包**，不是全库。无关的历史 hard 环不会把正常 freeze 变成全局失败。
- 只有整条环上的边全为 hard 才算 hard 环；弱环、派生环，以及 hard+weak 混合环都不按 hard 阻断。
- 兜底针对 R3-02 写锁覆盖不到的场景：历史边、写入任务上线前留下的环、长环并发。

## 测试（实际执行）

环境：Windows，Node `v24.19.0`，`governance/` 下运行。一次性隔离库用仓库自带 `embedded-postgres` 18.4。
本机中文用户名/安装路径会让 embedded `initdb` 把路径按 GBK 写进 UTF8 集群而失败；证据运行改用
`E:\repo`（指向工作区的 ASCII junction）+ `node --preserve-symlinks --preserve-symlinks-main`
让二进制路径保持 ASCII，并把 `TMP`/`TEMP` 指到 ASCII 目录。**未提交该本机适配**，CI/Linux 默认路径无需处理。
**未使用 `postgres:16` 镜像**（本机 Docker daemon 未运行），隔离库为 embedded-postgres 18.4。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test test/gapa-r3-03-freeze-hard-cycle.test.mjs` | 6 PASS / 0 FAIL |
| `node --import tsx --test test/gapa-r3-01-txn.test.mjs` | 7 PASS / 0 FAIL |
| `node --import tsx --test test/gapa-r3-02-hard-cycle.test.mjs` | 1 PASS / 0 FAIL |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 0 errors |

新测试覆盖：

1. 依赖闭包含 hard 环（直接写库的 A↔B）→ freeze 路由 422 `DEPENDENCY_HARD_CYCLE`；
   版本行/依赖边/事件/审计/Outbox 都不在，`current_version` 未变，预置环边未被删改。
2. 正常（无环）版本 freeze 成功，投影 FROZEN + 事件 + 审计 + Outbox 各 1。
3. Weak 环不按 Hard 阻断：冻结成功并写入生命周期事实。
4. Derived 环不按 Hard 阻断：冻结成功并写入生命周期事实。
5. hard+weak 混合环（任一边不是 hard）不按 Hard 阻断。
6. 无关历史 hard 环不把正常 freeze 变成全局失败（复查只针对本版本闭包）。

## 未覆盖 / 保留

- `POST /api/v1/build-artifacts` 未单独加复查。卡面交付物是“放进 R3-01 冻结事务的复查”；hard 环版本
  无法冻结，也就无法通过评估/发布进入构建闭包。若后续要求构建入口独立兜底，另开单。
- Studio / Schema / Knowledge / Context 等复用 `freezeAssetVersion` 但不写生命周期事件的冻结入口，
  不在本卡“R3-01 冻结事务”范围内；未改其语义。
- 冻结失败响应经既有 `fail()` 只回 `{ code, message }`，`cyclePath` 在 `error.details` 里未透出到 HTTP；
  与现有冻结路由错误形状一致。
- 未改 R3-02 的写路径拒绝，未新增表。

## 回滚

与 `GAPA-R3-01.TXN` 一起退回新的写路径；不单独关掉复查而保留冻结。
本 PR 可用 revert 撤回（单个 commit），不删既有生命周期事件。
