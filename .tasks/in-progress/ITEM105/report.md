# ITEM 105 — REL-03 残余：staging GC + docs REL-02 消费归属

## 范围与基线

- 基线：本卡 rebase 到 `origin/feat/eaagp001-ontology-skill` @ `28ba0bd`（初始基于 `f90bddb`；PR #137 与主线冲突后已 rebase 到 `28ba0bd`，见下）；复核时 PR #137 的 base 已到 `9b9593f`（其后主线继续推进，本次更新 fetch 到 `6df2f50`）。
- 分支：`damutour0-spec/item-105-rel03-staging-gc`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/137 （未合并；等待 CI 绿与独立 QA）。

### Rebase（2026-12-21）

- 主线 `origin/feat/eaagp001-ontology-skill` 已推进到 `28ba0bd`（含 RS-4 PR #132 等）；`git fetch origin --prune` 后将本分支 rebase 到 `28ba0bd`。
- 唯一冲突 `docs/ops/README.md`：同日 `2026-12-21` 索引表，保留主线 `rs-4-evidence-20261221.md` 条目与本次 `release-consumable-production-consumption.md` 条目（两边内容均保留，无删除主线条目）。
- rebase 后确认：新增 staging GC 源码/CLI/测试/docs/证据均在；相对 `28ba0bd` 仅本卡文件（`git diff --name-status 28ba0bd..HEAD`）；无产品发布语义变化、无新迁移、未改 v72–v80/B 文件/node-agent/生产。
- rebase 后重跑：staging-gc **7/7**、REL-03+REL-02 **9/9**、`tsc --noEmit` exit 0、`git diff --check 28ba0bd..HEAD` exit 0（输出见同目录文件与 checks.txt）。

### 复核修正（2026-12-21，Grok CONDITIONAL PASS 后续）

- 复核意见：docs/ops 条目与任务 report 的基线仍写 `f90bddb`，而本卡已 rebase 到 `28ba0bd`、PR #137 base 已到 `9b9593f`。本次只修正两处基线表述（说明本卡 rebase 到 `28ba0bd`、复核时 PR base 为 `9b9593f`、本次更新 fetch 到 `6df2f50`），不改 GC 代码/测试/docs 结论。
- 本次只重跑 `git diff --check`（文档改动，无需重跑测试）；结果 exit 0，无输出。
- 负责目录：`governance/src/staging-gc.ts`、`governance/scripts/staging-gc.mjs`、`governance/test/staging-gc.test.mjs`、`governance/src/storage.ts`（仅导出既有存储根/前缀常量，不改语义）、`docs/ops/release-consumable-production-consumption.md`、`docs/ops/README.md`、`.tasks/in-progress/ITEM105/`。
- 未改产品发布语义、指针、`release.CONSUMABLE`、`package_release`、Outbox、生命周期事实；无新增迁移（v74 指针表与 v31 `skill_bundle` 沿用）；未改 v72–v80 迁移文本；未改 B 文件、`node-agent`、console 或生产配置。不称准入，生产仍 **NOT ADMITTED**。

## 读到的实现与残留来源

对象存储今天只有本地目录实现：`governance/src/storage.ts` 的 `createFileObjectStore(root)` 在 `STORAGE_DIR ?? process.cwd()/storage` 下写入一次性 `staging.<randomBytes(16).hex>`（32 位小写十六进制），URI 为 `file://<resolved path>`；`putStaging` 不按 Digest 覆盖已有对象。当前 schema 中指向这些对象的记录列只有：

- `artifact_release_pointer.object_uri`（`migration-v74-artifact-release-pointer.sql`，ACX-A-REL-03 可消费发布指针；v75 对 `eaagp_app` 只保留 SELECT/INSERT）。
- `skill_bundle.object_uri`（`migration-v31-skill-manifest.sql`；`stageVerifiedSkillBundle` 在事务外暂存，`freezeSkillBundle` 在同一事务写行）。

可能的未引用 `staging.*` 残留路径：

1. `stageAndVerifyArtifactBytes`（`governance/src/artifact-release.ts`）：回读缺失/摘要或大小不符时调用 `safeRemove`，但 `safeRemove` 吞掉 `remove` 异常；如果对象存储删除失败，本次暂存仍留在目录里。
2. `publishVerifiedArtifactRelease`：暂存发生在指针数据库事务 `BEGIN` 之前；进程在暂存后、指针提交前终止/崩溃会留下未被引用的暂存。提交失败 catch 分支的 `deleteIfUnreferenced` 也是 best-effort，删除失败或进程在清理前退出同样留下暂存。
3. 幂等重放/并发同键：已存在同载荷指针时提前返回，不再暂存；并发插入撞唯一键 `23505` 的败者会先暂存自己的对象再 `deleteIfUnreferenced`，清理失败时残留未被引用的暂存（指针指向胜者对象，不会被 GC 影响）。
4. Skill 冻结：`asset-production.ts`、`domain-studios.ts`、`v1.ts`、`variants/materialization-service.ts` 都先 `stageVerifiedSkillBundle` 再开事务/做校验；校验失败、修订冲突、硬环/依赖/租户等事务内拒绝并回滚后，暂存对象不会随事务回滚，也没有被 `skill_bundle` 引用。

`release.CONSUMABLE` 的生产消费方尚未接线；该归属属于 `ACX-A-REL-02`（及后续发布路径），已在 `docs/ops/release-consumable-production-consumption.md` 独立说明，与本次 staging GC 清理能力区分。

## 新增 staging GC

### 服务函数 `governance/src/staging-gc.ts`

- 入口：`runStagingGc(pool, options)`；`options` 支持 `root`、`minAgeSeconds`（默认 `3600`，可配置）、`maxBatch`（默认 `100`，上限 `1000`）、`dryRun`（**默认 `true`**）、`actor`、`now`。
- 只扫描目录下普通文件且文件名严格匹配 `^staging\.[0-9a-f]{32}$`；符号链接、目录、其他名字（如 `staging.notes`、非 staging 对象）不碰。
- 年龄门槛：`mtime <= now - minAgeSeconds*1000` 才进入候选；窗口内对象计入 `tooRecent` 并保留。
- 引用保护：删除每个候选前，用同一数据库连接重新查询 `artifact_release_pointer` 与 `skill_bundle` 的 `object_uri`；命中任一表即保留并计入 `referenced`。表缺失或查询失败按失败关闭抛错，不继续删除；`STAGING_GC_REFERENCE_TABLES` 明确集中当前两个引用表，后续新增持 `object_uri` 的表必须先登记。
- 并发/原子性：`apply` 期间用 Postgres `pg_advisory_lock(105105001)` 串行化并发 GC 调用；删除前重新 `lstat` 核对 mtime/size/仍是普通文件且仍早于窗口，文件变化则跳过；`unlink` 的 `ENOENT` 计为 `vanished`，避免重复调用报错。
- 批量上限：按 mtime 最旧优先处理，达到 `maxBatch` 后停止并在报告中标记 `truncated: true`，下一轮继续。
- 审计：`apply` 结束向 `authz_log` 追加一条 INSERT（`action='staging.gc'`、`allowed=true`，`data_scope` 记录计数、删除文件 basename、截断/错误等；遵循 v75 只 INSERT 约定）。`dry-run` 不删除、不写审计。
- 不改任何 `artifact_release_pointer`/`skill_bundle`/`package_release`/生命周期/Outbox 行，不把任何运行时装成可消费。

### CLI `governance/scripts/staging-gc.mjs`

仅本地 `file://` 目录；默认 dry-run，只有显式 `--apply` 才删除；支持 `--root`、`--min-age-seconds`、`--max-batch`、`--actor`、`--help`。用法与安全前提（`DATABASE_URL`、`STORAGE_DIR`/`--root` 必须与治理面一致、缺引用表失败关闭、生产 MinIO/S3 未实现不适用）写入脚本头注释与 `docs/ops/release-consumable-production-consumption.md`。

## 验证

环境：Windows 11 x64、Node `v24.19.0`、npm `11.17.0`、embedded-postgres `18.4.0-beta.17`（PostgreSQL 18.4，一次性临时数据目录/端口/隔离库）。未连接生产库，未操作生产对象存储。

| 命令 / 检查 | 结果 | 证据 |
|---|---|---|
| `node --import tsx --test --test-concurrency=1 --test-reporter=spec test/staging-gc.test.mjs`（新增，embedded PG，含 CLI 入口） | **7 pass / 0 fail**，exit 0 | [staging-gc.test.out.txt](./staging-gc.test.out.txt) |
| `node --import tsx --test --test-concurrency=1 --test-reporter=spec test/acx-a-rel-03-artifact-release.test.mjs test/acx-a-rel-02-five-failures.test.mjs`（相关既有测试，embedded PG） | **9 pass / 0 fail**（2 + 7），exit 0 | [related-tests.out.txt](./related-tests.out.txt) |
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（governance） | exit 0，无输出 | [tsc.out.txt](./tsc.out.txt) |
| `node --check test/staging-gc.test.mjs`、`node --check scripts/staging-gc.mjs` | 均 exit 0 | [checks.txt](./checks.txt) |
| `git diff --cached --check`（新文件暂存后）、`git diff --check 28ba0bd..HEAD`（rebase 后） | exit 0，无输出 | [checks.txt](./checks.txt) |

新增测试覆盖（断言真实，不用 mock 代替文件/库状态）：

1. dry-run：未引用且过期 → 只进入 `wouldDelete`，文件仍在；被引用、窗口内、非 staging 均保留；不写审计。
2. apply：未引用且过期 → 真实删除；`artifact_release_pointer` 引用的旧文件、窗口内新文件、非 staging 文件保留；指针行与 `release.CONSUMABLE` 不变；写入 `authz_log` 审计（字段核对）；重复执行幂等（第二次不删，审计追加）。
3. `skill_bundle.object_uri` 引用保护：插入真实 `asset_definition`/`asset_version`/`skill_bundle` 行后，旧暂存文件保留且 `referenced=1`。
4. `maxBatch=2`：3 个过期未引用对象先删最旧 2 个并 `truncated=true`，下一轮删除剩余 1 个。
5. 并发 3 个 `runStagingGc` 调用：advisory lock 串行化，4 个未引用过期对象恰好各删一次，指针/新近/非 staging 保留，各自写审计，无错误。
6. 参数/根目录校验失败前不碰任何对象。
7. CLI 默认 dry-run 不删，`--apply` 才删且写审计。

## 文档

- 新增 `docs/ops/release-consumable-production-consumption.md`：明确 `release.CONSUMABLE` 的生产消费归 `ACX-A-REL-02`（及后续发布路径），REL-03 只负责暂存回读校验与指针提交，ITEM 105 staging GC 只是清理动作；引用 `phase2-p1-schema-release-closure.md` §5、`skill-content-addressing-and-release-manifest.md` §1、v74/v75、REL-02 与 REL-03 证据；不改既有结论。
- `docs/ops/README.md` 按维护规则新增 2026-12-21 索引行；已 grep 确认路径/引用位置合理。

## 未执行 / 未覆盖 / 风险边界

- **生产与生产对象存储（MinIO/S3）：NOT RUN**。本仓库只有本地 `file://` 对象存储实现；脚本未对生产存储做适配或演练，不应在生产直接运行。
- 未跑全量 `npm test` / `npm run test:core` / `npm run test:ui`；本项只要求相关测试与新增测试；未改 B 文件、`node-agent`、console。
- 未改数据库迁移，未跑生产迁移；未改 v72–v80。
- 并发安全：GC 调用之间已串行化，且删除前复查引用与文件状态；但发布/冻结路径本身不使用该 advisory lock，因此安全窗口 `minAgeSeconds`（默认 3600 秒）必须大于最长在途发布/冻结请求时间；窗口调得过小会削弱对在途暂存的保护。此边界已写入脚本与文档。
- 审计表按现有 v75 约定只 INSERT `authz_log`；若审计插入失败，文件删除结果保留在错误对象 `report` 中并由 CLI 以非零退出（未回滚已删除文件）。未新增迁移来建审计表。
- 未合并；等 CI 绿与独立 QA。

## 回滚

- 删除 `governance/src/staging-gc.ts`、`governance/scripts/staging-gc.mjs`、`governance/test/staging-gc.test.mjs`、`docs/ops/release-consumable-production-consumption.md`、`.tasks/in-progress/ITEM105/`，并还原 `governance/src/storage.ts` 与 `docs/ops/README.md` 即可（或 `git revert` 本 PR 提交）。
- 无数据库迁移、无生产配置/数据/对象存储变更；staging GC 默认 dry-run，未执行任何生产清理。
