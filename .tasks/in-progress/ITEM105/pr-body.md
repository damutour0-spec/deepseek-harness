## 目标与范围（ITEM 105 / REL-03 残余）

- Requirement ID：无新增 REQ 编号（ITEM 105 / `ACX-A-REL-03` 后续；`release.CONSUMABLE` 生产消费仍归 `ACX-A-REL-02`）。
- 基线：`origin/feat/eaagp001-ontology-skill` @ `f90bddb`（`git fetch origin --prune` 后最新 feat；已含 PR #90 / REL-03）。
- 分支：`damutour0-spec/item-105-rel03-staging-gc`。
- 新增安全 staging GC：只清理**未被任何 `artifact_release_pointer` / `skill_bundle` 引用**、且 mtime 早于安全窗口（默认 3600 秒）的本地 `staging.<32 hex>` 对象；默认 `dryRun=true`，apply 单次最多 100（上限 1000），Postgres advisory lock 串行化并发调用，删除前复查引用与文件状态，写入 `authz_log` 只 INSERT 审计。CLI：`governance/scripts/staging-gc.mjs`（默认 dry-run，显式 `--apply` 才删）。
- 新增 docs 独立条目 `docs/ops/release-consumable-production-consumption.md`：说明 `release.CONSUMABLE` 生产消费归 `ACX-A-REL-02`，与 REL-03 staging GC 区分；`docs/ops/README.md` 登记索引。
- 无新增迁移；未改 v72–v80 迁移文本；未改产品发布语义/指针/consumable；未改 B 文件、`node-agent`、console、生产。不称准入（生产仍 **NOT ADMITTED**）。

## 负责目录与接口影响

- `governance/src/staging-gc.ts`（新增服务函数 `runStagingGc`）
- `governance/scripts/staging-gc.mjs`（新增运维 CLI，默认 dry-run）
- `governance/test/staging-gc.test.mjs`（新增隔离测试）
- `governance/src/storage.ts`（仅导出既有 `storageRoot` 与 `STAGING_PREFIX`，`putStaging` 行为不变）
- `docs/ops/release-consumable-production-consumption.md`、`docs/ops/README.md`
- `.tasks/in-progress/ITEM105/`（证据）
- 接口影响：仅新增运维服务函数/CLI 与文档；不改 HTTP API、数据库 schema/迁移、事件、发布指针、consumer 接线。

## 验证证据

| 检查 | 结果 | 证据 |
|---|---|---|
| `governance/test/staging-gc.test.mjs`（embedded PG 18.4，隔离库/临时目录，含 CLI） | **7 pass / 0 fail**，exit 0 | `.tasks/in-progress/ITEM105/staging-gc.test.out.txt` |
| `governance/test/acx-a-rel-03-artifact-release.test.mjs` + `test/acx-a-rel-02-five-failures.test.mjs`（embedded PG） | **9 pass / 0 fail**（2 + 7），exit 0 | `.tasks/in-progress/ITEM105/related-tests.out.txt` |
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | exit 0 | `.tasks/in-progress/ITEM105/tsc.out.txt` |
| `node --check`（新增 test/script） | 均 exit 0 | `.tasks/in-progress/ITEM105/report.md` |
| `git diff --check` | exit 0（无输出） | `.tasks/in-progress/ITEM105/report.md` |

测试断言真实文件存在/删除、数据库指针/`skill_bundle`/审计行状态；覆盖未引用且过期删除、被引用保留、窗口内保留、非 staging 不受影响、dry-run 不删不审计、幂等重跑、`maxBatch` 上限、并发重复调用、参数校验与 CLI 入口。

## 未覆盖项与风险

- **生产与生产对象存储（MinIO/S3）：NOT RUN**；当前仅实现本地 `file://` 目录 GC，生产对象存储未适配，不应在未核对的生产直接执行。
- 未跑全量 `npm test` / `test:core` / `test:ui`（本项只要求相关与新增测试）；未改 B 文件/node-agent/console。
- 发布/冻结路径不使用 GC 的 advisory lock，依赖安全窗口（默认 3600 秒，应大于最长在途请求时间）+ 删除前引用复查 + mtime/size 复核降低竞争；窗口配置过小会削弱保护。
- 审计插入失败时删除已发生、CLI 非零退出并输出报告；不新增迁移建审计表。

## 回滚方式

- `git revert` 本 PR（或删除新增 GC/文档/证据文件并还原 `storage.ts`、`docs/ops/README.md`）；无数据库迁移、无生产配置/数据/对象存储变更；GC 默认 dry-run，未在生产执行清理。
