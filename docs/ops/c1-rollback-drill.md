# C1 回滚演练：`RUNTIME_IDENTITY_MODE=enforce` → `shadow`（非生产 LAB，2026-12-08）

> **一句话：在隔离 LAB 中完成 C1 机械回滚演练，回滚耗时 4.49 s（目标 <5 分钟），恢复后容器 env / 配置摘要 / 镜像 / 迁移账本 / 数据库容器全部回到演练前基线；心跳探针由 enforce 的 `401 RUNTIME_IDENTITY_REQUIRED` 恢复为 shadow 折叠后的 `404 NODE_NOT_FOUND`。本演练不连接生产、未改生产 `.env.prod`，也不改变 C1 的验收/准入状态。**

| 项 | 值 |
|---|---|
| 任务 | C1 enforce → shadow 非生产回滚演练（AC8 机械部分） |
| 执行 | EAAGP Ops Agent（subagent），2026-12-08 |
| 环境 | 本机隔离 LAB：Docker 29.9.2 / Compose v5.6.1，compose project `c1rb-drill` |
| 镜像 | `eaagp-governance:c1-56a231b` → `sha256:624862f2bc78643c4038ba9f8d34a1eeb17cfc93ece0b11ca11642e47ec6feeb` |
| run_id | `20261208T020451Z`（UTC）；窗口 `02:04:49–02:05:04Z` = `10:04:49–10:05:04 +08` |
| 基线 | HEAD `6c55a46`（任务所述 `ec31392` 之后又有 C1 证据/复核提交；本演练未改代码） |
| 结论 | **PASS（LAB 机械回滚）**；回滚 **4.49 s**，目标 300 s，余量 **66.8×**；生产影响 **0** |
| 证据 | [`docs/ops/evidence/c1-rollback-drill-20261208/`](evidence/c1-rollback-drill-20261208/README.md)（含 `SHA256SUMS`） |

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| enforce 生效 | 容器 `RUNTIME_IDENTITY_MODE=enforce`；容器内 `runtimeIdentityMode(process.env)=enforce`；healthz 200 |
| enforce 应用耗时 | **4.21 s**（compose 启动 → healthz 200） |
| 回滚到 shadow | 容器 env 无 `RUNTIME_IDENTITY_MODE`；模块解析 `shadow`；healthz 200 |
| **回滚耗时** | **4.49 s**（compose 启动 → healthz 200 + env 空 + 模块 shadow 同时成立）；命令本身 3.88 s，之后 0.62 s 完成收敛 |
| 目标 <5 分钟 | **PASS**，300 s / 4.49 s ≈ 66.8 倍余量 |
| 环境不变 | 三阶段 env 排序摘要：`5f2083ff…`（基线）→ `1194bb92…`（enforce，仅多一行 `RUNTIME_IDENTITY_MODE=enforce`）→ `5f2083ff…`（回滚）；基线↔回滚 diff **空** |
| 容器配置不变 | compose `config-hash`：`0c10c829…` → `ce83478e…` → `0c10c829…`；镜像 digest 三阶段相同；`RestartCount=0` |
| 迁移不变 | 三阶段均 `70` 条；账本有序文件名 md5 `bd85933d…`；`max(applied_at)=2026-12-08 01:57:48.860094+00`；启动日志均 `applied=0 skipped=70 total=70` |
| 数据库容器 | `postgres` 容器 ID / StartedAt 三阶段未变，未被重建或重启 |
| 行为回退 | 无凭据心跳：`404 NODE_NOT_FOUND`（shadow）→ `401 RUNTIME_IDENTITY_REQUIRED`（enforce）→ `404 NODE_NOT_FOUND`（回滚） |
| 数据副作用 | 仅 enforce 探针写入 1 条运行侧 DENY 审计（`runtime_audit_event` 1→2）；无业务写入、无 schema 变更 |
| 生产影响 | **无**：未连接 `10.0.6.185`，未读写 `.env.prod`，未重建生产容器 |

## 1. 范围与边界

**做**：在本机 Docker 中以独立 compose project 重建一套“含 C1 代码”的治理面 LAB，执行 enforce 生效 → healthz → 回滚 shadow → healthz，测量机械耗时，逐项比对环境/容器/迁移。

**不做（明确边界）**：

- 不连接生产 `10.0.6.185` / `/opt/eaagp/deploy`，不执行任何 SSH、`docker -H`、远程 compose 或 SQL。
- 不读取、不修改生产 `.env.prod`；本机既有 `deploy` 栈（`deploy-governance-1` / `deploy-postgres-1`）仅做过只读查询与 `docker ps/inspect`，未重建、未改配置。
- 不改生产 compose、镜像、gate、DB；不部署、不 push 镜像。
- 不把本演练当作 C1 生产验收：AC8 的批准链、生产 `.env.prod` 文件级恢复、完整行为矩阵仍需独立执行/签署。

## 2. LAB 环境

### 2.1 为什么另起隔离栈

本机已运行的 `deploy` 栈（`deploy-governance-1`，5 天）镜像构建于 **2026-11-13**，`/app/dist/runtime-identity/` **不存在**——它是 P1-7 之前的旧栈，`RUNTIME_IDENTITY_MODE` 在该镜像中没有任何效果，用它演练会得到“改了也没变化”的假结论。因此另起独立 project，不改动旧栈。

| 项 | 配置 |
|---|---|
| compose project | `c1rb-drill`（独立网络、独立卷 `c1rb-drill_pgdata`） |
| 基础文件 | [`deploy/docker-compose.yml`](../../deploy/docker-compose.yml) |
| 覆盖层（本机未提交） | `.runtime/c1-rollback-drill/override.yml`：镜像固定、宿主端口 `13000:3000` / `15432:5432` / `14222:4222`、不挂 initdb `schema.sql`（由镜像自身 `schema.sql` + 70 个迁移从空库建到 70） |
| enforce 覆盖层 | `.runtime/c1-rollback-drill/override-enforce.yml`：仅注入 `RUNTIME_IDENTITY_MODE: enforce` |
| 数据库 | `postgres:16`，空卷启动；`migrate-and-start` 首次 `applied=70 skipped=0 total=70` |
| 认证 | `AUTH_DISABLED=true`（仅为让无凭据探针到达心跳路由；**生产为 false**，见 §6） |
| 镜像 | `eaagp-governance:c1-56a231b`，built `2026-12-03T14:40:24Z` |

### 2.2 镜像来源与 HEAD 关系

- 镜像 tag 指向提交 `56a231b`（`c1-image` 等分支），该分支包含 G1-B（`ad2abd2`/`c8b1962`）与 G1-OL（`93487ee`/`2967399`）代码；`/app/dist/runtime-identity/` 有 13 个文件，`audience-registry.js` 存在。
- 该分支有 **10 个提交不在当前 HEAD**（G1-OL 审计细节、QA 文档）；当前 HEAD（`6c55a46`）有 33 个提交不在该分支（D1-3 观测、C1 证据/复核等，以文档为主）。**代码未逐字节等同 HEAD**，但**迁移清单完全一致**：两边均为 70 条，清单 sha256 = `926cb078cce00e1aef8c60fe2513bb0139646ba6715d17ff2816b0fff619aff5`。
- 生产镜像为 `sha256:055be0b3…`（built 2026-12-04），与本 LAB 镜像相差一天；本演练**不声称**与生产镜像逐字节一致（见 §6/§8）。

## 3. 演练步骤与时间线

所有时间为 UTC；本机时区为 +08。测试命令均从 `deploy/` 目录执行，仅作用于 project `c1rb-drill`。

| # | UTC | 动作 | 结果 / 耗时 |
|---|---|---|---|
| 0 | 02:04:49.482 | 基线捕获（shadow） | healthz 200 ×3；env 摘要 `5f2083ff…`；迁移 70；心跳探针 404 |
| 1 | 02:04:51.595 | **enforce**：`compose ... -f override-enforce.yml up -d --no-deps governance` | compose exit 0，容器重建 |
| 2 | 02:04:55.496 | compose 返回 | 自步骤 1 起 **3.90 s** |
| 3 | 02:04:55.808 | enforce healthz 200 | 自步骤 1 起 **4.21 s**；`RUNTIME_IDENTITY_MODE=enforce`；模块 `enforce` |
| 4 | 02:04:56.2–57.9 | enforce 全量捕获 | 心跳探针 **401 `RUNTIME_IDENTITY_REQUIRED`**；迁移仍 70 |
| 5 | 02:04:57.881 | **回滚**：去掉 enforce 覆盖层，`compose ... -f override.yml up -d --no-deps governance` | compose exit 0，容器重建 |
| 6 | 02:05:01.757 | compose 返回 | 自步骤 5 起 **3.88 s** |
| 7 | 02:05:02.374 | **shadow 恢复确认**（healthz 200 + env 空 + 模块 shadow） | 自步骤 5 起 **4.49 s**；距 compose 返回 0.62 s |
| 8 | 02:05:02.6–05:04.2 | 回滚全量捕获 | 心跳探针回到 **404**；env 摘要回到 `5f2083ff…`；迁移 70 |

> 首次尝试因本机捕获脚本漏加隔离覆盖层（enforce 阶段误用默认端口/镜像）而中止，未产生有效数据，已丢弃；本文全部数据来自上表 `run_id=20261208T020451Z` 的完整运行。

## 4. 不变量验证（env / 容器 / 迁移）

### 4.1 环境变量

口径：容器 `env` 排序、排除随容器 ID 变化的 `HOSTNAME`，对文本做 SHA-256。

| 阶段 | env 摘要 | `RUNTIME_IDENTITY_MODE` | 模块解析 |
|---|---|---|---|
| baseline | `5f2083ff…c7a5f8` | `<unset>` | `shadow` |
| enforce | `1194bb92…8fcc4e` | `enforce` | `enforce` |
| rollback | `5f2083ff…c7a5f8` | `<unset>` | `shadow` |

- baseline ↔ rollback 的 env 逐行 diff：**空**。
- baseline ↔ enforce 的 env diff：**仅 `+ RUNTIME_IDENTITY_MODE=enforce`**（`compare.txt` 有原始行）。
- 即 enforce 只增加一个键，回滚后逐项恢复；没有 `AUTH_DISABLED`、`MARKET_*`、`KNOWLEDGE_RELEVANCE_*` 等变化。

### 4.2 容器与镜像

| 项 | baseline | enforce | rollback | 判定 |
|---|---|---|---|---|
| 镜像 digest | `sha256:624862f2…6feeb` | 同左 | 同左 | 不变 |
| `RestartCount` | 0 | 0 | 0 | 不变 |
| compose `config-hash` | `0c10c829…9d06b` | `ce83478e…69192` | `0c10c829…9d06b` | 回滚后与基线一致 |
| governance 容器 ID | `946b51d4…` | `3eb6cc89…` | `59e9e4b0…` | **每次重建都变（预期）** |
| healthz | 200 | 200 | 200 | 恢复 |

> **“容器不变”的口径**：回滚方式就是 `up -d --no-deps governance` 重建容器，容器 ID / StartedAt 必然变化；可验证的不变量是**镜像 digest、compose 配置摘要、env 摘要、RestartCount、healthz**。把“容器 ID 不变”当作回滚成功条件是不成立的。数据库容器（`postgres`）三阶段 ID/StartedAt 均未变。

### 4.3 迁移与数据库

| 项 | baseline | enforce | rollback |
|---|---|---|---|
| `schema_migrations` 行数 | 70 | 70 | 70 |
| 有序文件名 md5 | `bd85933d…47308` | 同左 | 同左 |
| `max(applied_at)` | `2026-12-08 01:57:48.860094+00` | 同左 | 同左 |
| 启动日志 | `applied=0 skipped=70 total=70` | 同左 | 同左 |
| `postgres` 容器 | `37b4cfc0…` / `01:57:38.799Z` | 未变 | 未变 |

- 两次重建都执行了迁移器，但均 `applied=0`：C1 切换**不触发任何迁移**。
- 无 DDL、无 `DROP`、无 `schema_migrations` 改写；未删审计/审批/业务数据。
- 唯一数据变化：enforce 的 401 探针写入 1 条运行侧 DENY 审计（`runtime_audit_event` 1→2），属预期留证，不是回滚副作用。

### 4.4 行为回退

探针：`POST /api/v1/nodes/probe-no-such-node/heartbeat`（无凭据、无 RIT）。该路由调用 `authorizeRuntimeOperation(..., requireIdentity:true)`：

- `shadow`：无 RIT 不阻断，请求继续 → 节点不存在 → `404 NODE_NOT_FOUND`；
- `enforce`：无 RIT 直接拒绝 → `401 RUNTIME_IDENTITY_REQUIRED`。

| 阶段 | 状态码 | 响应 |
|---|---|---|
| baseline | 404 | `NODE_NOT_FOUND` |
| enforce | 401 | `RUNTIME_IDENTITY_REQUIRED` |
| rollback | 404 | `NODE_NOT_FOUND` |

这证明回滚不仅改了 env 字符串，**运行期判定路径也回到了 shadow 的折叠语义**。

## 5. 耗时口径与目标

- **回滚耗时定义**：从执行回滚 compose 命令起，到 `healthz=200` **且** 容器 `RUNTIME_IDENTITY_MODE` 为空 **且** 容器内模块解析为 `shadow` 同时成立为止。即“机械回滚 + 生效确认”，不含人工判断/审批/交接。
- 实测 **4.49 s**（compose 3.88 s + 0.62 s 收敛），目标 300 s，**PASS**，余量 66.8×。
- 对照：生产 enforce 变更记录（[`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md) §2）中 compose 开始到 healthz 200 约 **14 s**；LAB 更快是因为本机镜像已在本地、无跨机 I/O。**生产回滚应按 10–30 s 量级预估，而不是 4.5 s。**
- 本演练**未测量**“发现异常 → 决定回滚 → 通知/审批”的人工时间；生产 AC8-08 的“恢复后 5 分钟错误率”也未测（LAB 无业务流量）。

## 6. LAB 与生产差异

| 维度 | 本 LAB | 生产（按 C1 执行记录） |
|---|---|---|
| 位置/编排 | 本机 Docker Desktop，compose project `c1rb-drill` | `10.0.6.185` `/opt/eaagp/deploy`，`docker-compose.prod.yml` + `.env.prod` |
| 镜像 | `c1-56a231b` / `624862f2…`（2026-12-03） | `055be0b3…`（2026-12-04）；**未验证逐字节等价**，迁移集相同（70） |
| env 来源 | compose `environment:`（无 env 文件） | `.env.prod`（46→47 行，追加 `RUNTIME_IDENTITY_MODE=enforce`） |
| 认证 | `AUTH_DISABLED=true` | `AUTH_DISABLED=false` |
| 数据库 | 空卷首次建库；70 迁移；无业务数据 | 既有库；70 迁移；真实审批/审计/Grant/Session 数据 |
| 节点/RIT | 无节点 agent、无 RIT 签发/续期、无 mTLS 流量 | `node.win.1`/`dsh.win.1` 在线，RIT 续期 PERMIT，mTLS 节点流量 |
| 入口 | 直连 `127.0.0.1:13000` | Caddy / HTTPS，经反向代理 |
| 密钥 | dev `JWT_SECRET`/DB 口令、本地 dev PEM；RIT 密钥对每次启动重新生成（三次 kid 均不同） | 生产密钥/证书；RIT keyring 持久 |
| 其他 gate | `MARKET_*`、`KNOWLEDGE_RELEVANCE_*`、`AUTHZ_PEP_*` 未开 | 同样未开（C1 窗口内）；`AUTHZ_PEP_MODE` 未设 |
| 规模 | 单容器、单库、无并发 | 单容器但真实流量/数据；回滚需考虑 Caddy 与客户端重连 |

> 因此本演练证明的是**控制面机械动作可回滚**，不是“生产回滚一定 4.5 s”或“生产业务零影响”。

## 7. 对照 C1-AC8 的覆盖情况

| AC8 项 | 本演练 | 说明 |
|---|---|---|
| AC8-01 触发条件 + 批准人 | **PARTIAL** | 文档化触发条件已有；LAB 无值班/批准人流程，未演练“谁批准回滚” |
| AC8-02 回滚前留证 | **PASS（LAB）** | 回滚前完整捕获 env/镜像/healthz/迁移/审计 |
| AC8-03 恢复 env 逐字节 | **PARTIAL** | LAB 无 `.env.prod`；以容器 env 摘要/diff 证明等价。**生产文件级 `cp`+`cmp` 未执行** |
| AC8-04 重建容器 running / RestartCount=0 | **PASS** | compose exit 0，running，restart 0 |
| AC8-05 模式回退（env 空 / 默认 shadow） | **PASS** | printenv 空 + 模块 `shadow` |
| AC8-06 行为回退 | **PARTIAL** | 无 RIT 心跳 404↔401 已证；**mTLS 心跳、带 RIT、错误受众、`shadowFolded` 审计未覆盖** |
| AC8-07 无 DB 回退 | **PASS** | 70/70、账本 md5/`applied_at` 不变、`applied=0` |
| AC8-08 耗时与影响 | **PARTIAL** | 耗时 4.49 s PASS；恢复后 5 分钟错误率/业务指标 **NOT MEASURED** |

## 8. 未覆盖项（NOT RUN）

1. **生产 `.env.prod` 文件级恢复**：LAB 用 compose env，未演练 `cp .env.prod.bak …` + `cmp` 逐字节校验（AC8-03 的生产形态）。
2. **AC8-06 完整矩阵**：mTLS 无 RIT 心跳在 shadow 下 200 / enforce 下 401；带 RIT 心跳 200；错误受众仍 401；受众拒绝审计 `shadowFolded=true`。LAB 无节点证书、无 RIT，未执行。
3. **RIT 生命周期**：enforce 下签发/续期/撤销/纪元对回滚的影响；生产窗口内有一次续期 PERMIT，LAB 无对应流量。
4. **恢复后 5 分钟错误率**：无业务流量，未计算 4xx/5xx/延迟。
5. **人工决策耗时**：只测机械耗时；“发现→批准→执行”的组织耗时未测。
6. **生产镜像/代码逐字节一致**：LAB 镜像来自 `c1-image` 分支（10 个提交不在 HEAD），迁移集相同但代码未比对。
7. **多副本/HA/滚动更新**：LAB 单容器；生产回滚在单容器下完成，但未验证并发连接/客户端重连。
8. **生产数据完整性**：LAB 库为新建；未在真实数据量下验证回滚不误删/不改写。
9. **生产回滚脚本 `rollback.sh`**：C1 执行记录中仅 `bash -n` 通过，**未在 LAB 或生产执行**；本演练用 compose 原生命令完成等价动作。

## 9. 证据与复现

已提交证据：[`docs/ops/evidence/c1-rollback-drill-20261208/`](evidence/c1-rollback-drill-20261208/README.md)

| 文件 | 内容 |
|---|---|
| `baseline-key.txt` / `enforce-key.txt` / `rollback-key.txt` | 三阶段关键字段（容器/镜像/config-hash/env 摘要/healthz/迁移/行为探针） |
| `timeline.txt` | UTC 时间线、耗时、容器与数据库不变量 |
| `compare.txt` | env diff、不变量对照、耗时结论 |
| `enforce-up.txt` / `rollback-up.txt` | 两次 compose 重建的进度行 |
| `SHA256SUMS` | 上述文件哈希 |

证据已脱敏：不提交容器 env 键值、开发口令、RIT 公/私钥材料；原始捕获保留在本机 `.runtime/c1-rollback-drill/evidence/`（gitignored）。

复现（只在 LAB）：

```powershell
cd "E:\work\deepseek harness\deploy"

# 起隔离栈
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml up -d
curl.exe -s -o NUL -w "%{http_code}`n" http://127.0.0.1:13000/healthz

# enforce
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml `
  -f ..\.runtime\c1-rollback-drill\override-enforce.yml up -d --no-deps governance

# 回滚 shadow
docker compose -p c1rb-drill -f docker-compose.yml `
  -f ..\.runtime\c1-rollback-drill\override.yml up -d --no-deps governance

# 核对
docker exec c1rb-drill-governance-1 printenv RUNTIME_IDENTITY_MODE   # 回滚后为空
docker exec c1rb-drill-postgres-1 psql -X -A -t -U mfg -d mfg_governance `
  -c "select count(*) from schema_migrations;"                        # 70
docker logs c1rb-drill-governance-1 2>&1 | Select-String '\[migrate\]' # applied=0 skipped=70
```

> 演练后 LAB 栈保留运行以便复核；`docker compose -p c1rb-drill down` 可清理（不要加 `-v`，否则删除证据卷）。清理/重建均不影响既有 `deploy` 栈与生产。

## 10. 结论与建议

1. **机械回滚可用**：enforce → shadow 只需重建 governance 容器；4.49 s 完成并确认，远低于 5 分钟目标；镜像、env、配置摘要、迁移、数据库容器均回到基线。
2. **回滚不是零动作**：会重建 governance 容器（ID/StartedAt 变化），期间 healthz 短暂不可用；生产应把这几秒计入窗口，并避免与节点心跳/RIT 续期窗口重叠。
3. **迁移无风险**：C1 切换不触发迁移（`applied=0`），回滚不需要 DB 回退；不得借回滚删审计/审批/业务数据。
4. **本演练不能替代 AC8 生产验收**：仍需在授权窗口内执行 `.env.prod` 逐字节恢复、AC8-06 行为矩阵、恢复后 5 分钟观测，并由 QA/SEC 独立复核；按 [QA/SEC C1 复核](sec-qa-c1-enforce-review.md)，AC8 仍为 **NOT RUN**。
5. **建议**：把本 LAB 步骤固化为生产回滚脚本的 dry-run；生产回滚前预置 `.env.prod.bak` 与 `cmp` 校验，回滚后用 `printenv`/`runtimeIdentityMode` 双确认，而不是只看 healthz。

## 11. 附录：LAB 覆盖层（可复现）

`.runtime/c1-rollback-drill/override.yml`（隔离拓扑）：

```yaml
services:
  postgres:
    ports: !override
      - "15432:5432"
    volumes: !override
      - pgdata:/var/lib/postgresql/data
  nats:
    ports: !override
      - "14222:4222"
  governance:
    image: eaagp-governance:c1-56a231b
    environment:
      AUTH_DISABLED: "true"
    ports: !override
      - "13000:3000"
```

`.runtime/c1-rollback-drill/override-enforce.yml`（仅 enforce 阶段叠加）：

```yaml
services:
  governance:
    environment:
      RUNTIME_IDENTITY_MODE: "enforce"
```

> 覆盖层不定义 `build` 覆盖：compose 会沿用基础文件的 `build:` 上下文，但因 `image:` 已存在且未传 `--build`，实际不重建镜像（若镜像缺失则可能触发构建；演练前请先 `docker image inspect eaagp-governance:c1-56a231b`）。

