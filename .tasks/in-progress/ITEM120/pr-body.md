## 摘要

AC-M2 item 120（PR #99 后续，低风险 docs + 测试路径；不改产品逻辑、迁移或契约语义）。

- 基线：`origin/feat/eaagp001-ontology-skill` @ `855efb2`（含 `aa757e6`）
- 分支：`damutour0-spec/item-120-ac-m2-followup`
- 关联：PR #99（引入 `ONT_MANIFEST_ENTRY_INVALID`）；无新增 Requirement ID，属 AC-M2 follow-up

## 改动

1. `docs/contracts/phase2-ontology-artifact-delivery.md` §7 错误码表：把 `ONT_MANIFEST_ENTRY_INVALID` 的 422 行从过时的“现由 delivery 的 `MF_INVALID_ENTRY` 表达”改为实际语义：
   - ReleaseManifest 的 ONTOLOGY Entry 不能进入可消费 Release；
   - 精确版本未 `PUBLISHED`（在组包 409 之前以 422 拒绝，不落 `release_manifest` 行、不改旧 Digest）；
   - Entry 身份不完整/非法（缺 `assetVersionId`、`version` 非不可变 `x.y.z` 或 `latest`/`stable`、`digest` 非 `sha256:<64hex>`）；
   - 注明 SessionManifest 的 Entry 形状校验仍用 `MF_INVALID_ENTRY`。

   实现依据：`governance/src/ontology-delivery.ts` `collectOntologyManifestEntries`、`governance/src/ontology-release-closure.ts` `bindOntologyReleaseEntry`；测试依据：`acx-a-type-ontology-release-closure.test.mjs`、`acx-a-type-ontology-verify.test.mjs`。

2. `governance/test/acx-a-type-ontology-release-closure.test.mjs`：`PG_DIR` 默认值由 `join('C:\\tmp', ...)` 改为 `join(tmpdir(), 'acx-ont-rel-<pid>')` 形式（`tmpdir`/`join` 已导入）；Linux 下为 `/tmp/acx-ont-rel-<pid>`，Windows 下为系统临时目录。同步更新文件头注释。
   全库 grep（`C:[\\/]+tmp`、`PG_DIR`、`PGDATA`/`databaseDir`）确认测试/脚本中没有其它 `C:\tmp`/`C:\\tmp` 硬编码；其它 `PG_DIR` 使用 `os.tmpdir()`、`embeddedDataDir()` 或仓库相对 `../.pgdata-*`。

## 负责目录 / 接口影响

- 负责目录：`docs/contracts/phase2-ontology-artifact-delivery.md`、`governance/test/acx-a-type-ontology-release-closure.test.mjs`、`.tasks/in-progress/ITEM120/`
- 接口影响：无。未改 `governance/src` 产品代码、迁移（v72–v80）、契约语义或事件/错误码词表。

## 测试结果

- Linux embedded PostgreSQL（WSL SUSE Linux Enterprise Server 15 SP6, kernel 6.18.58.1-microsoft-standard-WSL2, Node v24.19.0；embedded-postgres 18.4.0-beta.17 = PostgreSQL 18.4 x86_64-pc-linux-gnu, UTF8）：`node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-ontology-release-closure.test.mjs` → 退出码 0，**3 pass / 0 fail**；默认 `PG_DIR=/tmp/acx-ont-rel-<pid>`，initdb 实际创建 `/tmp/acx-ont-rel-60`。日志：`.tasks/in-progress/ITEM120/linux-embedded-test.txt`。
- Windows embedded PostgreSQL 18.4（x86_64-windows, msvc-19.44, UTF8, 85 migrations）：`node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-ontology-verify.test.mjs` → 退出码 0，**2 pass / 0 fail**；反向矩阵含 `ONT_MANIFEST_ENTRY_INVALID` 422（未发布精确版本，`details.lifecycleState=FROZEN`、不落 `release_manifest` 行）。日志：`.tasks/in-progress/ITEM120/win-ontology-verify.txt`。
- `tsc --noEmit`：退出码 0。
- `git diff --check`：无输出（干净）。

## 未覆盖 / NOT RUN

- 修改后测试的 Windows Docker `postgres:16` 分支：**NOT RUN**（本机 Docker daemon `dockerDesktopLinuxEngine` 未运行）；本机已用 WSL Linux embedded PG 18.4 实跑该测试覆盖非 Windows 路径，CI `ubuntu-latest` 会再独立覆盖 Linux embedded 路径。
- 全量 `npm test`：**NOT RUN**；本次只跑相关 ontology 测试 + `tsc --noEmit`。
- 生产环境 / 生产迁移：未触碰，**NOT RUN**；本 PR 不称准入（**NOT ADMITTED**）。

## 证据

- `.tasks/in-progress/ITEM120/evidence.md`
- `.tasks/in-progress/ITEM120/linux-embedded-test.txt`
- `.tasks/in-progress/ITEM120/win-ontology-verify.txt`
- `.tasks/in-progress/ITEM120/npm-ci-windows.txt`

## 回滚方式

- 回滚单个提交即可（docs 行与测试路径改动相互独立、无数据/迁移影响）；恢复 `PG_DIR` 原值需回滚测试提交。
