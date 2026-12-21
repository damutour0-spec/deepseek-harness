# AC-M2 item 120 — ONTOLOGY 错误码表同步 + Linux embedded PG_DIR（跨平台）

状态：文档 + 测试路径修复。未改产品逻辑、迁移（v72–v80）或契约语义，未合并，未碰生产，不称准入（**NOT ADMITTED**）。

- PR：https://github.com/damutour0-spec/deepseek-harness/pull/129
- 分支：`damutour0-spec/item-120-ac-m2-followup`
- 基线：`origin/feat/eaagp001-ontology-skill` @ `855efb2`（含 `aa757e6`）
- 代码/文档头：`0ea3465`（本证据提交之前）
- 关联：PR #99（`lab/acx-a-type-ontology-release-closure`，引入 `ONT_MANIFEST_ENTRY_INVALID`）

## 1. ONTOLOGY 错误码表同步

文件：`docs/contracts/phase2-ontology-artifact-delivery.md` §7 错误码表。

改前该行把 `ONT_MANIFEST_ENTRY_INVALID` 写成“ONTOLOGY Entry 形状不可用（现由 delivery 的 `MF_INVALID_ENTRY` 表达）”，与 PR #99 后的实现/测试不符。按实现与测试实际语义改为：

- `ONT_MANIFEST_ENTRY_INVALID` = **422**，ReleaseManifest 的 ONTOLOGY Entry 不能进入可消费 Release：
  1. 精确 Ontology 版本未 `PUBLISHED`：`governance/src/ontology-delivery.ts` `collectOntologyManifestEntries` 在精确版本预览时即抛 422（在组包 409 门禁之前拒绝），`details` 含 `assetVersionId` 与 `lifecycleState`；失败不落 `release_manifest` 行，不改旧 Digest。
  2. 已解析 Entry 身份不完整/非法：`governance/src/ontology-release-closure.ts` `bindOntologyReleaseEntry` 在缺 `assetVersionId`、已解析 `version` 非不可变 `x.y.z`（或为 `latest`/`stable`）、`digest` 非 `sha256:<64hex>` 时抛 422；以及 `lifecycleState !== 'PUBLISHED'` 时抛 422。
     - Grok 复核澄清（已同步文档行）：这是 binder 对已解析版本字符串/摘要的防御性校验；HTTP/RolePackage 请求中的 `@latest` 等非精确引用在更早的 `loadOntologyVersionForPackage` 精确依赖门即返回 422 `ONT_EXACT_DEPENDENCY_REQUIRED`（见 `acx-a-type-ontology-verify.test.mjs` 的 `reverseRows.latest`），不会走到本码。
- 同时注明：SessionManifest 的 Entry 形状校验仍用 `MF_INVALID_ENTRY`（`governance/src/delivery/session-manifest.ts`），与 ReleaseManifest 签发路径的 `ONT_MANIFEST_ENTRY_INVALID` 区分。
- 测试依据：`governance/test/acx-a-type-ontology-release-closure.test.mjs`（反向：未 PUBLISHED 精确版本 → 422 `ONT_MANIFEST_ENTRY_INVALID`、`details.lifecycleState` 非 `PUBLISHED`、`release_manifest` 行数为 0）、`governance/test/acx-a-type-ontology-verify.test.mjs`（反向矩阵 `unpublished` 行断言 422/`ONT_MANIFEST_ENTRY_INVALID`）。

未改任何产品代码、错误码常量表或事件/词表；仅同步文档行。

## 2. PG_DIR / `C:\tmp` 硬编码检查与修复

全库搜索（测试/脚本）：

- `C:[\\/]+tmp`（大小写/单双反斜杠）修复前仅 1 处：`governance/test/acx-a-type-ontology-release-closure.test.mjs` 的 `join('C:\\tmp', ...)`；修复后为 0 处。
- `PG_DIR`、`PGDATA`、`databaseDir:` 等定义已检查：其余测试使用 `os.tmpdir()`（如 `acx-a-type-knowledge-reference-closure.test.mjs`）、共享 helper `embeddedDataDir()`（`embedded-pg-lifecycle.mjs`）或仓库相对路径 `join(HERE, '../.pgdata-test-...')`，均为跨平台写法，无 Windows 文本路径残留。
- 旁注：`eval/headless-replay.mjs` 含有本机 `C:/Users/刘国良/...` DSH 路径，但它不是 `PG_DIR` 也不是 `C:\tmp` 数据目录，属本卡范围外，未修改。

修改文件：`governance/test/acx-a-type-ontology-release-closure.test.mjs`

- 改前：`const PG_DIR = process.env.ACX_ONTOLOGY_RELEASE_PGDATA || join('C:\\tmp', ...)`（第二参数为 `acx-ont-rel-<pid>` 模板字符串）
- 改后：`const PG_DIR = process.env.ACX_ONTOLOGY_RELEASE_PGDATA || join(tmpdir(), ...)`（第二参数同为 `acx-ont-rel-<pid>`；`tmpdir` 与 `join` 原本已导入）
- 结果：Linux 默认 `/tmp/acx-ont-rel-<pid>`（ASCII 路径，满足 embedded PostgreSQL initdb 要求）；Windows 默认系统临时目录；`ACX_ONTOLOGY_RELEASE_PGDATA` 覆盖开关保留。
- 同步更新文件头数据库证据注释：嵌入分支数据目录取 `os.tmpdir()/acx-ont-rel-<pid>`，Linux 路径由 CI `ubuntu-latest` 覆盖。

## 3. 验证

### 3.1 Linux embedded PostgreSQL 实跑（本机 WSL，真跑）

环境：WSL `SUSE-Linux-Enterprise-15-SP6`（`SUSE Linux Enterprise Server 15 SP6`，`Linux ... 6.18.58.1-microsoft-standard-WSL2 x86_64`），Node `v24.19.0`；`embedded-postgres@18.4.0-beta.17`（PostgreSQL **18.4** on `x86_64-pc-linux-gnu`，`server_encoding=UTF8`）；迁移树在 Linux ext4 的 `/tmp/item120/gov`（避免 DrvFs 权限问题），`npm ci` 成功。

命令（`governance` 目录）：

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-ontology-release-closure.test.mjs
```

结果：退出码 0，**3 pass / 0 fail**（`duration_ms` 5123.65）。默认路径实测 `PG_DIR=/tmp/acx-ont-rel-<pid>`；initdb 日志显示 `creating directory /tmp/acx-ont-rel-60`，无 `C:\tmp` 路径残留。完整 stdout/stderr 见 [linux-embedded-test.txt](./linux-embedded-test.txt)。

### 3.2 Windows embedded PostgreSQL（语义回归，真跑）

环境：Windows x86_64，Node `v24.19.0`；`embedded-postgres@18.4.0-beta.17`（PostgreSQL **18.4** on `x86_64-windows`，msvc-19.44，`server_encoding=UTF8`）；85 条迁移全部应用。

命令（`governance` 目录）：

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/acx-a-type-ontology-verify.test.mjs
```

结果：退出码 0，**2 pass / 0 fail**（`duration_ms` 22476.85）。反向矩阵实测 `ONT_MANIFEST_ENTRY_INVALID`：422、`details.assetVersionId=assetv_ontology_erp_kitting_unpublished_20261214`、`details.lifecycleState=FROZEN`、`release_manifest` 行数 0、`content_digest`/`compiled_digest` 前后不变。完整输出见 [win-ontology-verify.txt](./win-ontology-verify.txt)。

### 3.3 静态检查

- `governance> node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`：退出码 0。
- `git diff --check`：无输出（干净）；分支级 `git diff --check origin/feat/eaagp001-ontology-skill...HEAD` 亦干净（退出码 0）。
  - 披露（Grok 复核 PR #129 发现并已修复）：`0ea3465` 当时 `git diff --check` 只查了未跟踪证据目录之外的工作树 diff，是干净的；后续提交的三份证据日志原样保留了 initdb / npm 输出的行尾空格，使针对分支的 `git diff --check origin/...HEAD` 退出 2。已在后续修复中清掉 `linux-embedded-test.txt`、`win-ontology-verify.txt`、`npm-ci-windows.txt` 的尾部空白，重跑工作树与分支级 diff --check 均为退出码 0（无输出）。
- 修复后全库 grep `C:[\\/]+tmp`：0 处。
- Windows `npm ci` 安装记录：[npm-ci-windows.txt](./npm-ci-windows.txt)（已清尾部空白）。

### 3.4 未运行 / 未覆盖（NOT RUN）

- 修改后测试的仓库自带 Windows 分支（一次性 Docker `postgres:16`）：**NOT RUN**。本机 Docker daemon 未运行（`docker ps`：`failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified`）。该分支只影响 Windows 上的 Docker 数据库启动；本机已在 WSL Linux 上用 embedded PostgreSQL 18.4 实跑同一测试文件（3/3 pass），CI `ubuntu-latest` 会再独立覆盖 Linux embedded 路径。
- 全量 `npm test`：**NOT RUN**。本卡只跑上述相关 ontology 测试与 `tsc --noEmit`。
- 生产环境 / 生产迁移 / 生产数据：未触碰，**NOT RUN**。
- CI 状态：PR 刚创建，CI 尚未完成（待 CI 绿 + 独立 QA 后由集成方合并）；本 Worker 不合并 PR。

## 4. 范围与回滚

- 修改/新增文件仅：`docs/contracts/phase2-ontology-artifact-delivery.md`、`governance/test/acx-a-type-ontology-release-closure.test.mjs`、`.tasks/in-progress/ITEM120/`。
- 未改 `governance/src` 产品逻辑、迁移、v72–v80、契约语义、事件或错误码词表；不碰生产。
- 回滚：回滚本 PR 对应提交即可（docs 行与测试路径相互独立）；无数据库迁移/数据影响，不需要数据回滚。
