# GAPA-R3-03 冻结/构建事务内 hard 环兜底复查（lab）

基线：`origin/feat/eaagp001-ontology-skill` @ `04e2661`（已含 PR #88 `GAPA-R3-01.DELIVER`、PR #86 `GAPA-R3-01.TXN`、R3-02 写边拒绝）。
本分支：`lab/gapa-r3-03-hard-cycle-txn`，PR #89。未合并、不碰生产、不新增表。

迭代记录：
- 2026-12-14 初版：R3-01 冻结事务复查 + 6 个隔离库用例。
- 2026-12-14 QA 第一轮 CONDITIONAL PASS：补 `freezeAssetVersion`（Studio/Variant 等落版入口）与 `POST /api/v1/build-artifacts`，用例扩到 12。
- 2026-12-14 QA 第二轮 CONDITIONAL PASS：补 `freezeOntologyVersion`（ontology `uses_tool`/`imports` 边）与
  `POST /api/v1/tool-build-artifacts`，用例扩到 16，并如实列出仍保留入口。

## 交付

- `governance/src/asset-lifecycle.ts`
  - `findHardCycleInDependencyClosure(db, versionId)`：事务内只读 `asset_dependencies`，只取
    `normalizeRelationType(row)==='hard'` 的边（含按 `required` 归一成 hard 的历史 `uses`），
    从待复查版本做起点的迭代 DFS；发现回边返回环路径（首尾同节点）。Weak/Derived 不参与。
  - `assertNoHardCycleInDependencyClosure`（单版本）/ `assertNoHardCycleInVersionClosures`（多目标）：
    有环抛 `422 DEPENDENCY_HARD_CYCLE`。
  - `recordFrozenAssetVersionFacts` 写 FROZEN 事实前调用复查（R3-01 冻结事务）。
- `governance/src/asset-production.ts`
  - `freezeAssetVersion` 在写版本行与依赖边后、skill 物化与 definition 指针更新前调用复查。既有冻结路由、
    Studio draft 冻结、Variant 物化、Schema、Knowledge、Context 都复用本函数。
- `governance/src/v1.ts`
  - `POST /api/v1/build-artifacts` 在 `INSERT build_artifact` 前，对目标版本集合（`role_package_assets` 绑定 +
    ontology/tool/knowledge/context 精确版本）复查；命中 422，不写产物。
- `governance/src/ontology-delivery.ts`
  - `freezeOntologyVersion` 在依赖边写入之后、生命周期事件与 definition 指针之前调用单版本复查。
    Ontology 的 `uses_tool` / `imports` 边按 `normalizeRelationType`（unknown + required=true）归一为 hard，
    与资产冻结同口径；命中 422，整笔回滚（版本/spec/artifact/边/事件/指针都不留）。
- `governance/src/tools/tool-delivery.ts`
  - `createToolBuildArtifact`（`POST /api/v1/tool-build-artifacts`）在 `INSERT build_artifact` 前，对
    `dependency_manifest.tools` + `role_package_assets` 目标版本复查；命中 422，不写产物。
- `governance/test/gapa-r3-03-freeze-hard-cycle.test.mjs`：16 个隔离库用例。
- `docs/contracts/asset-lifecycle-events.md` §7：登记。

未改 R3-02 的写路径拒绝（`governance/src/dependencies/dependency-service.ts` 一行未动），只复用其
`normalizeRelationType`；不改 Weak/Derived 语义；不加新表；不改迁移。

## 已复查的落版/构建入口

| 入口 | 复查来源 |
|---|---|
| `POST /api/v1/assets/:id/versions` | `freezeAssetVersion` + `recordFrozenAssetVersionFacts` |
| `POST /api/v1/assets/:id/drafts/:draftId/freeze` | `freezeAssetVersion` + `recordFrozenAssetVersionFacts` |
| `POST /api/v1/studio/drafts/:draftId/freeze` | `freezeAssetVersion` |
| `POST /api/v1/variants/:id/materialize` | `freezeAssetVersion` |
| Schema 版本创建（`/schemas*`） | `freezeAssetVersion` |
| Knowledge 版本 | `freezeAssetVersion`（`deps: []`，复查 no-op） |
| Context Provider 版本 | `freezeAssetVersion`（`deps: []`，复查 no-op） |
| `POST /api/v1/assets/:assetId/ontology-versions` | `freezeOntologyVersion` |
| `POST /api/v1/build-artifacts` | 构建入口逐目标版本复查 |
| `POST /api/v1/tool-build-artifacts` | 构建入口逐目标版本复查 |

## 仍保留（未加同一道复查）

- `POST /api/v1/role-packages/:rolePackageId/ontology-build-artifacts`（P0-4 additive 入口，
  `createOntologyBuildArtifact`）。它也会 INSERT `build_artifact`，但本轮卡面点名的是
  `POST /api/v1/build-artifacts` 与 `POST /api/v1/tool-build-artifacts`。若后续要求收口，可在其
  `INSERT` 前复用 `assertNoHardCycleInVersionClosures`（目标来自 `resolveRolePackageDependencyClosure`
  的 ontologies/tools 与 `role_package_assets`）。
- Knowledge/Context 仍直接写 `recordLifecycleEvent`（`deps` 为空），不经过 `recordFrozenAssetVersionFacts`；
  本轮只记录现状（见下节），未重写为事实写入函数。
- 冻结失败响应经既有 `fail()` / `assetRouteHandler` 只回 `{ code, message }`，`cyclePath` 在
  `error.details` 里未透出到 HTTP；与现有冻结路由错误形状一致。
- 未改 R3-02 的写路径拒绝，未新增表。

## Knowledge / Context 直接写生命周期事件的现状

- `governance/src/knowledge/knowledge-version.ts`：`freezeAssetVersion`（`deps: []`）后直接在**同一事务**
  调用 `recordLifecycleEvent` 写 FROZEN 事件（idempotencyKey `asset-lifecycle:freeze:{versionId}:{digest}`），
  **不**经过 `recordFrozenAssetVersionFacts`。
- `governance/src/context/context-provider-version.ts`：同样 `freezeAssetVersion`（`deps: []`）后直接
  `recordLifecycleEvent`（idempotencyKey `context-provider:freeze:{versionId}:{digest}`），**不**经过
  `recordFrozenAssetVersionFacts`。
- 两条路径的依赖闭包为空，不会引入 hard 环；本轮不重写它们的写入方式，只保证共用
  `freezeAssetVersion` 的落版复查（无环时 no-op）。它们直接写事件是本卡的范围外现状，已在此记录。

## 语义

- 复查范围是**目标版本自己的 hard 依赖闭包**，不是全库；无关历史 hard 环不会把正常落版/构建变成全局失败。
- 只有整条环上的边全为 hard 才算 hard 环；弱环、派生环、hard+weak 混合环都不按 hard 阻断。
- 兜底针对 R3-02 写锁覆盖不到的场景：历史边、写入任务上线前留下的环、长环并发。

## 测试（实际执行，本轮重跑）

环境：Windows，Node `v24.19.0`，`governance/` 下运行。一次性隔离库用仓库自带 `embedded-postgres` 18.4。
本机中文用户名/安装路径会让 embedded `initdb` 把路径按 GBK 写进 UTF8 集群而失败；证据运行改用
`E:\repo`（指向工作区的 ASCII junction）+ `node --preserve-symlinks --preserve-symlinks-main`
让二进制路径保持 ASCII，并把 `TMP`/`TEMP` 指到 ASCII 目录。**未提交该本机适配**，CI/Linux 默认路径无需处理。
**未使用 `postgres:16` 镜像**（本机 Docker daemon 未运行），隔离库为 embedded-postgres 18.4。

| 命令 | 结果 |
|---|---|
| `node --import tsx --test test/gapa-r3-03-freeze-hard-cycle.test.mjs` | 16 PASS / 0 FAIL |
| `node --import tsx --test test/gapa-r3-01-txn.test.mjs` | 7 PASS / 0 FAIL |
| `node --import tsx --test test/gapa-r3-02-hard-cycle.test.mjs` | 1 PASS / 0 FAIL |
| `node --import tsx --test test/phase2-ontology-wiring.test.mjs` | 4 PASS / 0 FAIL |
| `node --import tsx --test test/phase2-ontology-delivery.test.mjs` | 9 PASS / 0 FAIL |
| `node --import tsx --test test/phase2-ontology-delivery-gate.test.mjs` | 7 PASS / 0 FAIL |
| `node --import tsx --test test/asset-ontology-s5.test.mjs` | 7 PASS / 0 FAIL |
| `node --import tsx --test test/p1-tool-asset-v2.test.mjs` | 11 PASS / 0 FAIL |
| `node --import tsx --test test/p1-c2-tool-only-manifest.test.mjs` | 2 PASS / 0 FAIL |
| `node --import tsx --test test/p1-buildartifact-knowledge-digest.test.mjs` | 6 PASS / 0 FAIL |
| `node --import tsx --test test/rs0-f1-ontology-freeze.test.mjs` | 4 PASS / 0 FAIL |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | 0 errors |

（QA 第一轮已跑并保持通过：asset-variant-s6 5、asset-schema-s4 7、p1-context-provider 12、
p1-knowledge-asset 10、asset-dependency-s7 5、asset-version-freeze-conflict 4、asset-version-lifecycle 9。）

16 个隔离库用例覆盖：

1. 依赖闭包含 hard 环（直接写库的 A↔B）→ freeze 路由 422 `DEPENDENCY_HARD_CYCLE`；
   版本行/依赖边/事件/审计/Outbox 都不在，`current_version` 未变，预置环边未被删改。
2. 正常（无环）版本 freeze 成功，投影 FROZEN + 事件 + 审计 + Outbox 各 1。
3. Weak 环不按 Hard 阻断。
4. Derived 环不按 Hard 阻断。
5. hard+weak 混合环（任一边不是 hard）不按 Hard 阻断。
6. 无关历史 hard 环不把正常 freeze 变成全局失败。
7. 三节点 hard 环（A→B→C→A）拒绝冻结，无版本/边，预置环边原样。
8. 历史 `uses` 边（`required=true`）按 `normalizeRelationType` 归一为 hard，闭包含环拒绝冻结；
   历史边 `relation_type` 不被改写。
9. Studio draft 冻结：hard 环依赖闭包被拒，版本/边/definition 指针都不留。
10. Variant 物化：hard 环依赖闭包被拒，物化行/版本/边都不留。
11. 构建入口：目标版本含 hard 环 → 422，不写 `build_artifact`。
12. 构建入口：目标版本无 hard 环 → 200，写入 `build_artifact`。
13. Ontology 冻结：被引用的 Tool 版本间已有 hard 环，Ontology 的 `uses_tool` 闭包命中 →
    422，版本/spec/artifact/边/事件/definition 指针都不留，预置 Tool 环边原样。
14. Ontology 冻结：移除 Tool 间 hard 环后正常落版，版本/spec/artifact/事件/边与指针齐全。
15. `tool-build-artifacts`：被绑定的 Tool 版本进入 hard 环 → 422，不写 `build_artifact`。
16. `tool-build-artifacts`：无 hard 环 → 200，写入 `build_artifact`。

## 回滚

与 `GAPA-R3-01.TXN` 一起退回新的写路径；不单独关掉复查而保留冻结。
本 PR 可按 commit revert，不删既有生命周期事件。
