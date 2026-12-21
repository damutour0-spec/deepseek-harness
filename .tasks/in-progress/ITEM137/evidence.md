# ITEM137 — ACX-B-M2 证据 PG16 口径更新 + postgres 镜像 tag 固定（lab）

| 项 | 内容 |
|---|---|
| 文档 ID | `ITEM137-ACX-B-M2-PG16-PIN-2026-12-21` |
| 任务 | item 137 — 更新 ACX-B-M2 证据 PG16 口径；固定 `acx-b-m2-consistency` 的 Docker postgres 镜像 tag（QA 观察：PR #111） |
| 分支 | `damutour0-spec/item-137-acx-b-m2-pg16-pin`（base `origin/feat/eaagp001-ontology-skill` @ `2083295ff9d1809a0b01b373558842a7ef6045cb`） |
| 性质 | **LAB 证据 + 文档/测试默认镜像小改**；不改产品源码/迁移/契约语义，不改 M2-1~M2-7 断言，不碰生产，不称准入 |

## 1. 改动内容

1. **镜像固定（测试）**：`governance/test/acx-b-m2-consistency.test.mjs` 的 `PG_IMAGE` 默认值由浮动 `postgres:16` 改为固定 tag `postgres:16.16`，同步文件头注释；外部覆盖 `ACX_B_M2_PG_IMAGE`（可传 `tag@sha256:...`）、`ACX_B_M2_PG_MODE=auto|docker|embedded`、`ACX_B_M2_DATABASE_URL` / `ACX_B_M2_PG_URL` 与 embedded fallback 逻辑保持不变；断言与 `pg16 = serverVersion.startsWith('16.')` 判定未改。
2. **口径更新（证据文档）**：`.tasks/in-progress/ACX-B-M2/acx-b-m2-verification.md` 第 1 节去掉「PG16 尚未覆盖」旧文案，改为：CI Docker 已复跑 PG16（实际 `server_version=16.16`；item 109 用当时默认 tag `postgres:16`，实际解析到 16.16），item 137 起默认镜像固定 `postgres:16.16`；本地 embedded 18.4 未跑 PG16（`PG16 NOT RUN locally`）；全量 `npm test` **NOT RUN**。同步更新头部数据库版本/测试文件哈希/§4.1/§6 与校验和。
3. **历史记录衔接**：`.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-rerun.md` 加入 item 137 更新说明；`docs/ops/acx-run-td-02-b-review-20261215.md` 第 3 节括注不再把 ACX-B-M2 写成 PG16 未覆盖（TD-02 自身范围仍为 NOT RUN/后续）。
4. 不修改历史证据 JSON/日志原文（`acx-b-m2-evidence.json`、`acx-b-m2-pg16-ci-*.{json,txt}` 等）。

## 2. 镜像 tag / digest 与来源

| 项 | 值 |
|---|---|
| 固定镜像 tag | `postgres:16.16`（Docker Hub 官方 `library/postgres`） |
| 查询来源 | `https://hub.docker.com/v2/repositories/library/postgres/tags/16.16`（Docker Hub Registry API v2 tag 元数据） |
| 查询时间 | 2026-12-21 11:17 +08:00 |
| tag 元数据 | `name=16.16`、`tag_status=active`、`tag_last_pushed=2026-12-19T10:08:36.455796Z`、`media_type=application/vnd.oci.image.index.v1+json` |
| tag（OCI image index）digest | `sha256:ecbbbb0453093dc78b6b392958709fe7a7c631c1e860f0123ef4938c2c5246ea` |
| linux/amd64 manifest digest | `sha256:73e58c1416f6a41db12def341b6ae0b2da6f279e7a8474c866ea7f81c5634986` |
| 代码固定口径 | 默认只固定 tag `postgres:16.16`；仓库测试镜像无既有 digest 固定约定，需要时可用 `ACX_B_M2_PG_IMAGE=postgres:16.16@sha256:<index digest>` 覆盖固定 digest |

> 说明：item 109 的 CI 日志（run 49454873039）记录 `image=postgres:16`、`server_version=16.16 (Debian 16.16-1.pgdg13+1)`，当时未记录镜像 digest；item 137 起默认 tag 固定为 `postgres:16.16`，避免浮动 tag 漂移，并在本文件记录查询到的 digest 与来源。

## 3. PG16 非断言门禁 / fallback 说明（保留，显式记录）

`ACX_B_M2_PG_MODE` 默认 `auto`：

- Docker 不可用或启动失败 → 回退 embedded-postgres，日志打印 `mode=embedded` 与实际 `server_version`、`fallback: ...`、`PG16 NOT RUN: ...`，M2-1~M2-7 用例仍按同一套断言执行并可全部通过；
- 证据 JSON 的 `pgMode` / `pgImage` / `pgServerVersion` / `pg16` /（回退时）`pgFallbackReason` 如实记录实际提供者与版本；
- **PG16 不是断言门禁**：`auto` 回退 embedded 时不会因未跑 PG16 而失败。要强制要求 Docker，需显式 `ACX_B_M2_PG_MODE=docker`，此时 Docker 不可用或启动失败会直接抛错（不会回退）；`ACX_B_M2_DATABASE_URL` / `ACX_B_M2_PG_URL` 指向外部一次性 PostgreSQL 时优先使用外部库。
- 本次按任务边界保留该设计（不弱化/不新增断言、不改变 PG16 必须运行时的判定），仅在证据中写明；不是生产准入。

## 4. 本地验证（Windows lab，2026-12-21）

环境：Windows，Node `v24.19.0`，工作目录 `governance/`；一次性数据目录 `.tasks/in-progress/ITEM137/pgdata-item137`（ASCII 路径），非生产、非共享库。`core.autocrlf=true`。

命令（默认 `ACX_B_M2_PG_MODE=auto`）：

```powershell
$env:ACX_B_M2_PGDATA = "<repo>/.tasks/in-progress/ITEM137/pgdata-item137"
$env:ACX_B_M2_EVIDENCE_PATH = "<repo>/.tasks/in-progress/ITEM137/acx-b-m2-item137-local-evidence.json"
node --import tsx test/acx-b-m2-consistency.test.mjs
```

结果：

| 项 | 结果 |
|---|---|
| 镜像 tag 固定后的测试（默认 auto） | **7 passed / 0 failed**（`tests 7`、`pass 7`、`fail 0`） |
| 实际数据库 | `mode=embedded`、`server_version=18.4`、`version=PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit` |
| 本地 PG16 | **NOT RUN**：日志 `PG16 NOT RUN: actual server_version=18.4 (mode=embedded)`；证据 JSON `pgMode=embedded`、`pg16=false` |
| Docker 分支（`postgres:16.16`） | **NOT RUN（本地）**：本机可探测到 Docker daemon（`docker info` 报 29.9.2），但 `docker run ... postgres:16.16` 在 300s 超时（`pgFallbackReason`: `Docker postgres:16.16 start failed: ... spawnSync docker ETIMEDOUT`）；随后显式 `docker pull postgres:16.16` 重试失败 `unexpected EOF`。测试按 `auto` 回退 embedded 并通过 |
| `tsc --noEmit` | exit 0（无输出） |
| `git diff --check` | 干净（无输出） |
| 全量 `npm test` | **NOT RUN**（本单未执行；由 PR CI / 集成门禁覆盖） |
| 测试文件 Git blob（LF）SHA256 | `1E4EC503BF2E8274EACAEA0743E083D1F5898B5D57070FAB48DFCC953FF36CBE`（Windows CRLF 工作树直算：`FD89B061014B21CB74D0CCF2B1740BCEC8A19DE1828FF288AD0B2750BFE30E62`） |

原始记录：

- `.tasks/in-progress/ITEM137/acx-b-m2-item137-local.txt`（完整 stdout/stderr；仅去除行尾空白以通过 `git diff --check`，内容未改）
- `.tasks/in-progress/ITEM137/acx-b-m2-item137-local-evidence.json`（结构化证据，含 `pgFallbackReason`）

CI PG16 已复跑记录（item 109）：run [49454873039](https://github.com/damutour0-spec/deepseek-harness/actions/runs/49454873039) 在 Docker `postgres:16`（实际 `server_version=16.16 (Debian 16.16-1.pgdg13+1)`）上 M2-1~7 全通过；本 PR 的 CI 将使用固定 tag `postgres:16.16` 重跑（结果以 PR 检查为准）。

## 5. 边界与未覆盖

- 只改 docs + 测试默认镜像 tag 及证据；未改产品源码、迁移（v72–v80）、契约语义、PDP/RIT/session/交付链路；未碰生产；不写 `release.CONSUMABLE`。
- 未弱化/删除任何断言，未改 PG16 强制运行判定；Docker 分支本地 NOT RUN、全量 `npm test` NOT RUN、PG16 覆盖与数据库级审计权限等既有残余仍以原证据为准，不称准入。
