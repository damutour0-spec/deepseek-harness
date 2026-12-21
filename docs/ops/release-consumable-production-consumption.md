# `release.CONSUMABLE` 生产消费归属（ACX-A-REL-02）与 REL-03 暂存清理边界

- 文档性质：归属澄清与运维边界说明（docs/ops，ITEM 105）。不新增产品语义，不改既有验收结论，不称准入。
- 基线：本卡 rebase 到 `origin/feat/eaagp001-ontology-skill` @ `28ba0bd`（初始基于 `f90bddb`，PR #90 已含 `ACX-A-REL-03`）；复核时 PR #137 的 base 已到 `9b9593f`（其后主线继续推进，本次更新 fetch 到 `6df2f50`）。
- 生产状态：未部署、未连接生产对象存储，生产仍 **NOT ADMITTED**。

## 1. 归属划分

| 能力 | 归属 | 当前事实与证据 |
|---|---|---|
| `artifact_release_pointer` 写入、`release.CONSUMABLE` 指针提交（暂存 → 回读核对 Digest/大小 → 单独提交指针） | `ACX-A-REL-03`（PR #90） | 实现：`governance/src/artifact-release.ts`、`governance/db/migration-v74-artifact-release-pointer.sql`。只证明指针已核对；不接线运行时消费。 |
| **`release.CONSUMABLE` 的生产消费**（谁能读、何时消费、消费后可观察事实、五类失败与重放入口） | **`ACX-A-REL-02`**（及后续发布路径） | 现有证据：`.tasks/in-progress/ACX-A-REL-02/delivery.md` 与 `test-stdout.txt`（隔离库 lab 五类失败记录）。**实验室记录不是生产接线**；本轮生产消费仍 **NOT RUN**。 |
| 未被引用的过期 `staging.*` 对象清理（staging GC） | ITEM 105（REL-03 后续运维能力） | 实现：`governance/src/staging-gc.ts`、`governance/scripts/staging-gc.mjs`；证据：`.tasks/in-progress/ITEM105/`。只删无引用暂存，不消费 Release。 |

`release.CONSUMABLE` 是 `artifact_release_pointer.release_state` 的核对状态，不是运行时消费入口，也不是 `package_release` 的审批/灰度/激活状态词。`asset_version.lifecycle_state` 的 `FROZEN`/`EVALUATED`/`PUBLISHED` 同样不是 `release.CONSUMABLE`（见 `ACX-A-REL-02/delivery.md` 开头以及 `governance/db/migration-v74-artifact-release-pointer.sql` 注释）。生产消费方尚未由 REL-03 接线，归 `ACX-A-REL-02` 及后续发布路径负责；这是既有结论，本文不改写。

## 2. 与 REL-03 staging GC 的区分

staging GC 是清理动作，不是消费动作：

- 只作用于本地 `file://` 对象目录（`governance/src/storage.ts` 的 `createFileObjectStore`）中文件名形如 `staging.<32 位小写十六进制>` 的普通文件；符号链接、目录和其他名字不碰。
- 只删除同时满足以下条件的对象：mtime 早于安全窗口（默认 `3600` 秒）、且删除前在该数据库连接里重新查询 `artifact_release_pointer.object_uri` 与 `skill_bundle.object_uri` 都没有引用它。
- 默认 `dryRun=true`（只报告，不删除、不写审计）；只有显式 `dryRun:false` 或 CLI `--apply` 才删除。单次 `apply` 默认最多删除 `100` 个（上限 `1000`），并用 Postgres advisory lock 串行化并发 GC 调用。
- `apply` 结束后向 `authz_log` **只追加一条 INSERT** 审计（遵循 v75 对追加表的只 INSERT 约定，见 `governance/db/migration-v75-audit-append-only-revoke.sql`）；`dry-run` 只读、不写审计。
- 不删被指针或记录引用的对象，不改 `artifact_release_pointer`、`skill_bundle`、`package_release`、Outbox 或生命周期事实，不改 `release.CONSUMABLE` 的语义，也不把任何运行时装成可消费。
- 无新增迁移：沿用现有 `artifact_release_pointer`（v74）与 `skill_bundle`（v31）表；不修改 v72–v80 迁移文本。

使用与安全前提：

```sh
# 在 governance/ 下，默认 dry-run（先核对，不删除）
DATABASE_URL=postgres://... STORAGE_DIR=/path/to/storage \
  node --import tsx scripts/staging-gc.mjs --dry-run
# 显式 apply（默认窗口 3600 秒、批量 100）
DATABASE_URL=postgres://... STORAGE_DIR=/path/to/storage \
  node --import tsx scripts/staging-gc.mjs --apply --min-age-seconds=3600 --max-batch=100
```

- 仅支持本地文件存储；生产 MinIO/S3 对象存储未实现，**NOT RUN**，不要在未核对的生产环境直接执行。
- `STORAGE_DIR`/`--root` 必须与治理面实际对象目录一致；缺失 `artifact_release_pointer` 或 `skill_bundle` 时失败关闭、不删除。
- 安全窗口用于降低与在途发布/冻结的竞争；窗口应大于最长在途发布请求时间，并配合删除前的引用复查与 mtime/size 复核。

## 3. 引用与证据

- 契约/说明：`docs/contracts/phase2-p1-schema-release-closure.md` §5（不把 Schema 写成 `release.CONSUMABLE` 准入）、`docs/assets/skill-content-addressing-and-release-manifest.md` §1（`staging.<random>` 暂存与回读）。
- REL-03：`governance/src/artifact-release.ts`、`governance/db/migration-v74-artifact-release-pointer.sql`、`governance/test/acx-a-rel-03-artifact-release.test.mjs`。
- REL-02：`.tasks/in-progress/ACX-A-REL-02/delivery.md`、`.tasks/in-progress/ACX-A-REL-02/test-stdout.txt`、`governance/test/acx-a-rel-02-five-failures.test.mjs`。
- ITEM 105 证据：`.tasks/in-progress/ITEM105/report.md`（含隔离测试、`tsc`、`git diff --check` 与生产/对象存储 NOT RUN 边界）。

## 4. 本文件不声称的事

- 不声称 `release.CONSUMABLE` 已有生产消费方或已完成生产接线。
- 不声称 staging GC 改变发布语义、替代 REL-02、或构成任何准入。
- 不声称生产对象存储（MinIO/S3）已覆盖或已验证。
