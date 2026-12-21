# ACX-B-M2 PG16 复跑记录（item 109，lab）

| 项 | 内容 |
|---|---|
| 文档 ID | `ACX-B-M2-PG16-RERUN-2026-12-15` |
| 任务 | item 109 — PG16 复跑 ACX-B-M2（测试/证据改动；不改产品逻辑、不改 M2 测试断言） |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `8ae4ef8`（含 PR #108、#109 合并后的最新 `feat`） |
| 分支 | `lab/acx-b-m2-pg16-rerun` |
| PR | PR #111（base `feat/eaagp001-ontology-skill`；不合并，L1 需独立 QA） |
| 测试文件 SHA256 | `3640436C2BDDB958663B5F192FD67CC932C9019D13DE446ED6B6267D72E33125`（Git blob LF，commit `70ae9a0`） |
| 性质 | **LAB 证据**，不是生产准入，不写 `release.CONSUMABLE` |

> **item 137 后续更新（2026-12-21）**：测试默认 Docker 镜像 tag 已从浮动 `postgres:16` 固定为 `postgres:16.16`（`governance/test/acx-b-m2-consistency.test.mjs`，断言未改）。本文第 1~3 节保留 item 109 当时的记录：CI 日志中的 `image=postgres:16` 是当时默认 tag，实际 `server_version=16.16`；本地仍为 embedded 18.4、PG16 NOT RUN。item 137 的镜像 tag/digest 来源、口径更新与本地验证见 [`../ITEM137/evidence.md`](../ITEM137/evidence.md)。

## 1. 测试改动（只改测试，不放宽断言）

`governance/test/acx-b-m2-consistency.test.mjs` 新增运行路径选择，M2-1 ~ M2-7 的断言保持不变：

- 默认 `ACX_B_M2_PG_MODE=auto`：先探测 `docker info --format '{{.ServerVersion}}'`。
  - Docker 可用：启动一次性 `postgres:16` 容器（item 109 当时默认 `ACX_B_M2_PG_IMAGE=postgres:16`；
    item 137 起固定为 `postgres:16.16`；动态映射 `127.0.0.1::5432`），跑完迁移后执行同一套断言；
    日志打印 `mode=docker`、镜像 tag、`server_version` 与完整 `version()`；结束后 `docker rm -f`。
  - Docker 不可用或启动失败：回退 embedded-postgres，日志如实打印实际 `server_version`、
    回退原因，并明确打印 `PG16 NOT RUN`。
- 环境变量 `ACX_B_M2_DATABASE_URL` / `ACX_B_M2_PG_URL`：强制指定外部一次性 PostgreSQL URL。
- 环境变量 `ACX_B_M2_PG_MODE=docker|embedded|auto`、`ACX_B_M2_PG_IMAGE` 可覆盖默认探测与镜像 tag。
- 证据 JSON 新增 `pgServerVersion` / `pgMode` / `pgImage` / `pg16` /（回退时）`pgFallbackReason`，
  `note` 如实记录实际提供者；原 `pgVersion` 保留。

## 2. 本地复跑（Windows，Docker 不可用 → embedded 回退）

- 本机 `docker info` 失败：
  `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.`
  即本机 Docker daemon 不可用；测试按设计回退 embedded。
- 实际数据库：`mode=embedded`，`server_version=18.4`，
  `version()=PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`
  （`embedded-postgres@18.4.0-beta.17`）。
- 结果：**7 passed / 0 failed**（`tests 7`、`pass 7`、`fail 0`，约 12.1s）；`tsc --noEmit` 退出码 0。
- 日志明确打印：`PG16 NOT RUN: actual server_version=18.4 (mode=embedded)`。
- **本地结论：PG16 NOT RUN locally；embedded 18.4 实跑通过。**
- 原始记录：
  - `.tasks/in-progress/ACX-B-M2/acx-b-m2-rerun-local.txt`（完整 stdout/stderr）
  - `.tasks/in-progress/ACX-B-M2/acx-b-m2-rerun-local-evidence.json`（本次结构化证据，`pgMode=embedded`、`pgServerVersion=18.4`、`pg16=false`）

复现命令（Windows lab；ASCII `Z:` 数据目录规避中文用户名 initdb 问题）：

```powershell
subst Z: "<repo>/governance"
$env:ACX_B_M2_PGDATA = "Z:\.pgdata-acx-b-m2-local"
node --import tsx "Z:\test\acx-b-m2-consistency.test.mjs"
subst Z: /D
```

## 3. CI 复跑（ubuntu-latest，Docker PG16 路径）—— **PASS**

| 项 | 值 |
|---|---|
| Run 链接 | https://github.com/damutour0-spec/deepseek-harness/actions/runs/49454873039 |
| Workflow / 事件 | `regression` / `pull_request`（PR #111） |
| Commit | `70ae9a071842afaeeb80599e2fb5c1605a54fb73` |
| 结论 | **success**（job `regression` 7m0s） |
| 时间（UTC） | 2026-12-15T03:25:30Z 创建，2026-12-15T03:32:35Z 完成（+08:00 为 11:25:30 ~ 11:32:35） |
| 实际环境（日志） | `mode=docker image=postgres:16 server_version=16.16 (Debian 16.16-1.pgdg13+1)` |
| 完整版本 | `PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit` |
| 证据 JSON 字段 | `pgMode=docker`、`pgImage=postgres:16`、`pgServerVersion=16.16 (Debian 16.16-1.pgdg13+1)`、`pg16=true` |

日志原文（2026-12-15T03:26:55Z，`Run complete regression`）：

```text
[acx-b-m2][env] mode=docker image=postgres:16 server_version=16.16 (Debian 16.16-1.pgdg13+1) version=PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
[acx-b-m2][env] PG16 RUN: server_version=16.16 (Debian 16.16-1.pgdg13+1) (mode=docker, image=postgres:16)
```

同一日志中 M2 用例结果：`ok 1` ~ `ok 7`（M2-1 ~ M2-7 全部通过），`ok 66 - acx-b-m2 consistency`。

- 证据摘录：`.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-ci-log-excerpt.txt`
- 结构化证据（从 CI 日志 `ACX_B_M2_EVIDENCE` 提取，JSON 校验通过）：
  `.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-ci-evidence.json`
  （注：TAP 日志把 `duplicateError` 中的 `\"` 转义成了 `\\"`；提取时只还原该转义，其余字段原样。）
- **CI 结论：regression 在 Docker `postgres:16`（实际 server_version `16.16`）上实跑 ACX-B-M2 全 7 例通过，PG16 复跑完成。**
- 说明：测试日志打印的是镜像 tag（`postgres:16`），未记录镜像 digest；实际服务端版本以日志的 `server_version=16.16` 为准。item 137 起默认 tag 固定为 `postgres:16.16`，并在 [`../ITEM137/evidence.md`](../ITEM137/evidence.md) 记录 Docker Hub tag/digest 与来源。

## 4. 边界

- 未改产品逻辑、未改 M2 测试断言、未改 M2-1 ~ M2-7 语义、未碰生产、未写 `release.CONSUMABLE`。
- 仅在测试中增加数据库提供者选择与证据元数据；原 `acx-b-m2-evidence.json`（embedded 18.4 原取证）保留不改。
