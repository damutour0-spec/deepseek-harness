# ITEM-102 — CI 嵌入式 PG before-hook 端口/种子健壮性（低风险测试改造）

## 基线与环境

- 分支：`feat/item-102-embedded-pg-robustness`，基线 `2083295`（`origin/feat/eaagp001-ontology-skill`，`git fetch origin --prune` 后确认其为最新 feat）。
- 范围：仅 `governance/test/**`、`governance/scripts/**`（测试与测试脚本）与 `.tasks/in-progress/ITEM102/**`；未改产品源码、`governance/db/**`、迁移 v72–v80，未连接生产。
- 运行环境：Windows 11 x64（NT 10.0.26300.0，宿主 `DESKTOP-FM5A8SQ`）、Node `v24.19.0`、npm `11.17.0`。
- 嵌入式 PostgreSQL：`embedded-postgres@18.4.0-beta.17`（`@embedded-postgres/windows-x64@18.4.0-beta.17`），服务端 `PostgreSQL 18.4 on x86_64-windows`。
- 真实性边界：隔离临时数据库与测试脚本；不代表生产验收，不宣称准入。

## 发现的问题

1. `freePort()` 绑定临时端口后立即关闭，存在 TOCTOU：并行测试文件之间可能拿到同一端口；PostgreSQL 在 IPv4 绑定失败时仍可能监听 IPv6 并打印 ready，原实现会把这种半占用当作启动成功。
2. 只有 `bootEmbeddedPostgres` 会做 3 次 `EADDRINUSE` 重试；约 90 个测试直接用 `new EmbeddedPostgres()` + `initialise()`/`start()`，没有端口占用重试或半启动清理。
3. 部分测试/脚本使用固定端口（`skill-manifest-pg` 55441、`task-run-review` 55461、`test-runtime` 55432、`mtls-live-check` 55433、`test-ui-runtime` 55434）或自写 `freePort`，与并行/重复运行冲突；启动后仍使用启动前的局部 `port` 常量，无法感知 reassign。
4. 数据目录多用 `pid` 命名：崩溃残留目录在 PID 复用时会触发 `initdb: directory ... exists but is not empty`；同进程并发实例同名目录也会互删。
5. Windows 上 `embedded-postgres` 原 `stop()` 走 `taskkill /f /t`；子进程退出但 stdio 管道可能被子进程（io_worker）占用，导致 `start()` 的 `close` 事件/测试进程退出偶发挂起；`taskkill /f` 还会遗留 `postgres.exe --forkchild="io_worker"`。原实现 `start()` 也不处理超时。
6. 每个实例原本没有显式的“同请求目录冲突自动隔离”和“重试拿到全新目录（清空旧种子）”保证；共享夹具（`p1-knowledge-fixtures` / `p1-context-fixtures` / `sec-approvals-fixture`）各自复制 `freePort`。

## 改动

### 共享 helper（`governance/test/embedded-pg-lifecycle.mjs`）

- `freePort()`：绑定 127.0.0.1 探测空闲端口，同时验证 IPv4/IPv6 loopback 可用（支持不可用回退），避免复用本进程近期端口；最多探测 20 次。
- `EmbeddedPostgres`：
  - 未给端口或端口冲突（预检发现或启动日志报告 bind 冲突）时自动动态分配新端口，并更新 `this.options.port`；
  - 启动前/启动后双重可用性检查；`start()` 显式竞速 `exit`/`error`/60s 超时，防止子进程已退出但 `close` 被孙进程管道拖住时永久挂起；
  - 端口占用、共享内存/锁文件、共享库/文件占用、残留非空目录等瞬时失败有限重试（最多 4 次）；每次重试清理半启动进程与本次数据目录，改用新端口 + 全新数据目录（带随机后缀）；编码/locale 等语义错误不重试，原样抛出，保留既有 SQL_ASCII 回退逻辑；
  - 失败信息包含尝试次数、已尝试端口与原始日志；
  - 每实例独占数据目录：未提供时生成 `pid + uuid` 默认目录；同进程并发复用同一请求目录时自动追加后缀；`persistent: false` 在初始化前/失败/stop 时清理本次目录（保留 `persistent: true` 调用方目录）；`dataDirs` 暴露本次实例目录；
  - Windows 正常停库优先调用同目录 `pg_ctl -m fast` 优雅停止，回收 worker 子进程，失败再回退 `super.stop()`/`taskkill`；失败清理同样优先 `pg_ctl`；退出/终止时释放 stdio 与监听器；
  - `bootEmbeddedPostgres` 失败时 `stop()` 清理实例，避免定时器使进程悬挂。
  - 每个实例是独立 PostgreSQL 集群（独立数据目录 + 独立端口），因此同名数据库与种子数据在实例间天然隔离；重试使用全新目录，不会带入上一次残留种子。
- 新增 `governance/test/embedded-pg-lifecycle.test.mjs`：覆盖并发 `freePort` 唯一性、请求端口被占用时动态换端口与目录清理、非空残留目录触发重试并改用独立目录、同请求目录/同库名并发实例种子隔离。

### 调用方（仅测试/测试脚本）

- 统一 `freePort`：移除测试与夹具中重复的本地实现（含 `automation-dispatch` 等内联分配），从共享 helper 导入；6 个环境变量覆盖（`TEST_PG_PORT_*`）改为“覆盖端口作为首选，占用时回退动态分配”；`p1-knowledge-fixtures` / `p1-context-fixtures` 保留 `freePort` 导出并转导共享实现。
- 所有直接 `new EmbeddedPostgres` 的测试在 `await epg.start()` 后同步 `port = epg.options.port`（或 `PORT`/`PG_PORT`/`embeddedPort`）；固定端口用例改为默认动态分配（`skill-manifest-pg`、`task-run-review`、`test-runtime`、`mtls-live-check`、`test-ui-runtime`），`TEST_*_PG_PORT` 环境变量仍优先。
- 两个直连 `embedded-postgres` 的测试（`ac-get-lifecycle-pdp`、`acx-a-type-knowledge-reference-closure`）改走共享 helper。
- 未改任何断言、未跳过/删除任何测试：`git diff -U0` 中 `assert.` 变更行 0，`test(`/`it(` 声明变更行 0。

## 受影响测试清单与结果

- 使用 `embedded-pg-lifecycle` 的测试文件共 **112** 个（含新增 helper 回归），完整清单见同目录 `affected-tests.txt`。
- 其中 2 个文件在 Windows 分支强制要求 Docker `postgres:16`（注释说明中文用户名下 embedded initdb 失败）：`acx-a-type-knowledge-verify.test.mjs`、`acx-a-type-ontology-release-closure.test.mjs`；本次本机 Docker 守护进程不可用，**NOT RUN**（文件已做端口/导入改造并通过语法检查；Ubuntu CI 覆盖）。
- 其余 **110** 个文件并发 8 运行一次（命令见下；`GAPA_R2_APP_WRITE_PG=embedded`、`ACX_CONTEXT_VERIFY_PG=embedded`、`ACX_B_M2_PG_MODE=embedded` 为测试自带非 Docker 分支）：
  - `node --import tsx --test --test-concurrency=8 <110 files>`
  - 汇总：**tests 993 / pass 988 / fail 5 / cancelled 0 / skipped 0，duration 2287.1s**（hosted 环境为本机同时有其他测试会话并发）。
  - 5 个失败全部来自同一文件 `skill-eval-fixture-binding.test.mjs` 的 `before` hook 达到其自带 `{ timeout: 180_000 }`；其余 109 个文件全部通过。该文件单独重跑 **5/5 pass（23.1s）**，确认是并发资源竞争下的自带超时，不是断言失败。
- 关键易抖套件并发重复 3 轮（含新增 helper 回归；`node --import tsx --test --test-concurrency=5 test/embedded-pg-lifecycle.test.mjs test/asset-v2-lifecycle.test.mjs test/p1-manifest-knowledge-context.test.mjs test/skill-manifest-pg.test.mjs test/task-run-review.test.mjs`）：
  - 第 1 轮：**48/48 pass**，54.8s
  - 第 2 轮：**48/48 pass**，58.7s
  - 第 3 轮：**48/48 pass**，52.8s
- 端口占用回退集成验证：父进程真实占用 55491/55492 后，以 `TEST_PG_PORT_MANIFEST=55491`、`TEST_PG_PORT_RUN_REVIEW=55492` 运行 `skill-manifest-pg` + `task-run-review`：输出 `[embedded-pg] requested port 55491/55492 is already in use; using dynamically allocated port 54791/54792`，**17/17 pass**。
- 新增 helper 回归（最终版，含 Windows 优雅停库）：**4/4 pass**（18.2s），运行后未新增残留 `postgres.exe` 进程。
- 其他受影响的测试脚本/入口：
  - `governance npm run test:runtime`（`TEST_GOV_PORT=39001`，PG 端口动态）：**通过**（`✓ Runtime regression suites passed`，44s）。
  - `governance npm run test:mtls`（`TEST_MTLS_GOV_PORT=39002`，PG 端口动态，PATH 加 Git OpenSSL）：**通过**（`"ok": true`，10 项检查全 true，36s）。
  - `governance npm run test:ui`（`TEST_UI_GOV_PORT=39003`、`TEST_UI_PG_PORT=0` 动态、`UI_TEST_PORT=39004`、本机 Chrome）：**通过**（`✓ Hermetic UI regression suites passed`，244s）。
- 静态/卫生检查：
  - `node --check` 检查 `governance` 下 262 个 `.mjs`（排除 `node_modules`/`.bak`）：**0 失败**。
  - `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`：**exit 0**。
  - `git diff --check`：**exit 0**。
  - 变更范围：仅 `governance/test/**`（106 个既有测试/夹具 + 1 个新增 helper 回归）与 `governance/scripts/**`（3 个测试脚本），共 110 个文件；无 `src`/`db`/迁移改动。

## 未执行 / 未覆盖 / 风险

- 上述 2 个 Docker-only 测试文件未在本机 Windows 运行（Docker 守护进程不可用）；Ubuntu CI 或启用 Docker 后应覆盖，故合并前需等 CI 绿与独立 QA。
- 全量 110 文件并发 8 的 `skill-eval-fixture-binding` 在其自带 180s before 超时下失败，单独重跑通过；Linux CI 更快的 initdb/磁盘应无此问题，但作为已知环境边界披露。
- 本机全量并发时其他会话也曾运行测试；未对共享机器上的其他进程做清理。本轮之前由旧版 `taskkill /f` 遗留的个位数 `io_worker` 进程未强行归因清理；新版 helper 已验证不再新增残留。
- 未改生产行为、未改迁移 v72–v80、未改断言/未跳过测试、未触碰生产。

## 回滚

- 单 PR 仅测试与测试脚本改动：`git revert <merge/squash commit>` 即可完全回滚；无数据库迁移、无生产配置/数据变更。
- 分支：`feat/item-102-embedded-pg-robustness`；合并前保持不合并，等待 CI 绿 + 独立 QA。
