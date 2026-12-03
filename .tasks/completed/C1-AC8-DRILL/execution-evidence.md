# C1-AC8-DRILL 执行证据

标注：**LAB**。这是本 worktree 上的非生产回滚演练和测试复跑。它不是生产验收，未连接 `10.0.6.185`，未读取或修改 `.env.prod`。

日期：2026-12-03。工作目录：当前 worktree 的 `governance/` 与 `deploy/lab/c1-ac8-drill/`。被测提交 `1824527`。相对 `origin/feat/eaagp001-ontology-skill`（`b64cd1a`）该提交是祖先，中间 20 个提交不改 `governance/src`、`governance/test` 或 `governance/package.json`。

## 1. 测试矩阵复跑

### 1.1 命令

宿主机 Node 为 `v24.19.0`（`C:\Program Files\nodejs\node.exe`）。在 `governance/` 下由 `deploy/lab/c1-ac8-drill/run-matrix.mjs` 顺序执行：

```text
node --import tsx --test test/<suite>.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

原始输出：`.tasks/in-progress/C1-AC8-DRILL/logs/matrix-*.txt`。计数见 `logs/matrix-summary.json`（从原始 reporter 行读出；runner 第一版正则没匹配到 ANSI 的 `ℹ` 行）。

### 1.2 宿主机结果（Node 24.19.0）

| 套件 | exit | tests | pass | fail | 耗时 |
|---|---:|---:|---:|---:|---:|
| g1b-endpoint-audience-registry | 0 | 11 | 11 | 0 | 1309 ms |
| g1b-audit-input-bounds | 0 | 10 | 10 | 0 | 415 ms |
| g1b-audit-denial-correlation | 0 | 12 | 12 | 0 | 502 ms |
| g1b-o7-max-param-length | 0 | 2 | 2 | 0 | 527 ms |
| g1b-hasroute-failclosed | 0 | 4 | 4 | 0 | 421 ms |
| p17-rit-pep | 1 | 15 | 0 | 15 | 1864 ms |
| p1-7b-bearer-rit | 1 | 17 | 0 | 17 | 2239 ms |
| p1-16-qms-mcp-http | 0 | 19 | 19 | 0 | 993 ms |
| p1-runtime-resolve | 1 | 35 | 0 | 35 | 1738 ms |
| tsc -p tsconfig.json --noEmit | 0 |  |  |  | 3356 ms |

`tsc` 无诊断输出。

§11（2026-12-02）记录 input-bounds 为 8/8、denial-correlation 为 10/10。本次树上这两套分别是 **10/10** 和 **12/12**，全部通过。这是当前用例数，不是把失败改记成历史数字。

### 1.3 三个失败的原因

`p17-rit-pep`、`p1-7b-bearer-rit`、`p1-runtime-resolve` 的 `before` 钩子在 `embedded-postgres` `initdb` 失败，断言没有执行。日志原文：

```text
initdb: could not find suitable text search configuration for locale "Chinese (Simplified)_China.936"
Encoding "GBK" implied by locale is not allowed as a server-side encoding.
FATAL: invalid byte sequence for encoding "UTF8": 0xc1 0xf5
```

`0xc1 0xf5` 是当前 Windows 账户名的 GBK 字节。initdb 把该账户名写入 UTF-8 簇时失败。这是本机账户区域设置导致的测试基建失败，不是这三套断言的失败。

### 1.4 Linux 复跑（同一份测试文件）

`node:24-bookworm` 拉取失败：`docker.m.daocloud.io` 对 manifest 返回 EOF。改用本机已有镜像 `node:22-slim`（容器内 `node -v` = **v22.23.4**），用户 `node`（非 root）。

发布包 `@embedded-postgres/linux-x64` 带有 `libpq.so.5.18` 等版本化库，缺少 SONAME 链接 `libpq.so.5`。在容器卷里补了 `libpq.so.5`、`libicu*.so.60`、`libecpg.so.6`、`libpgtypes.so.3` 后再跑。`ldd initdb` 无缺失库。

```text
node --import tsx --test test/p17-rit-pep.test.mjs          EXIT 0   15/15
node --import tsx --test test/p1-7b-bearer-rit.test.mjs     EXIT 0   17/17
node --import tsx --test test/p1-runtime-resolve.test.mjs   EXIT 0   35/35  duration_ms 25632
```

全文：`logs/matrix-linux-pg.txt`。

**矩阵结论（LAB）**：9 个套件的断言在能真正执行的环境里全部通过（6 套在 Windows Node 24，3 套在 Linux Node 22），`tsc` exit 0。Windows 上那 3 套的 exit 1 保留在原始日志里，原因是 initdb，不是断言。

## 2. AC8 演练装配

脚本：`deploy/lab/c1-ac8-drill/drill.mjs`（编排）和 `serve.mjs`（读 lab env，调用生产装配 `buildGovernanceApp`，只监听 `127.0.0.1:18080`）。不启动 NATS outbox。密钥和 env 在 `deploy/lab/c1-ac8-drill/runtime/`，该目录被 gitignore，不入库。

| 项 | LAB 事实 |
|---|---|
| Postgres | Docker 容器 `c1-ac8-lab-pg`，镜像 `postgres:16`，`127.0.0.1:55432`，库 `mfg_governance_lab`。`docker inspect`：`running restart=0 image=postgres:16`。演练结束已 `docker rm -f -v`。 |
| 迁移 | `node governance/scripts/migrate-up.mjs`。`applied=70 skipped=0 total=70`，含 `migration-v64-p1-tenant-config.sql`。 |
| 证书 / RIT | 演练时生成的测试 CA、服务端证书、客户端证书、Ed25519 测试密钥。客户端证书指纹 `58:BC:49:35:A4:B4:AA:AE:E4:19:72:DA:59:D1:84:73:09:98:91:8F:9B:60:AC:55:01:FC:71:D9:43:3E:AE:E7`。 |
| 节点 | `lab-node-c1-ac8` / `lab-tenant-c1-ac8`，`enrollment_status=enrolled`。 |
| 治理进程 | 宿主机 Node 24 进程，不是 `deploy-governance-1`。`printenv` 是该进程启动时打印自己的 `process.env`。 |
| MCP 放行 | lab env 设 `GATEWAY_MCP_ALLOW=lab-qms:ping`，使 shadow 下 B2 能走到 200，而不是后续 MCP 默认拒绝。 |

基线 env **没有** `RUNTIME_IDENTITY_MODE`、`RUNTIME_IDENTITY_LEGACY_JWT`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED`。`DEPLOYMENT_ENV` 未设置，因此不走生产配置断言。

基线 env：sha256 `e546bea277f65b0c6a0ee44bf76ca8b4e7c4fc83012bcc051540911af68951b5`，912 字节，11 行，`RUNTIME_IDENTITY_MODE` 行数 0。备份文件与基线逐字节相同。

结构化结果：`logs/drill-result.json`。进程输出：`logs/serve-shadow.txt`、`logs/serve-enforce.txt`、`logs/serve-rollback.txt`。时间线：`logs/drill-transcript.txt`。

## 3. 变更与回滚

回滚方式：**R1**。把 lab env 恢复成变更前备份的字节，然后重启治理进程。没有使用 R2（改成 `shadow`）、R4（换镜像）或删表。

1. 备份基线 env。
2. 只在文件末尾追加一行 `RUNTIME_IDENTITY_MODE=enforce`。追加后 sha256 `ba3d48d3e89238f31137dc87017fd654500cd44e534e507a40037f16d4565568`，942 字节，12 行，该键行数 1。与「基线字节 + 这一行」逐字节一致。
3. 重启。进程打印 `PRINTENV RUNTIME_IDENTITY_MODE="enforce"`（JSON 字符串，值正好是 `enforce`，没有空格或大小写变体）。pid `34128`。
4. 回滚开始 `2026-12-03T07:21:55.576Z`。用备份字节覆盖 lab env。`BYTE_IDENTICAL=true`，sha256 回到基线。
5. 重启。进程打印 `PRINTENV RUNTIME_IDENTITY_MODE=<unset>`。pid `39044`。
6. 第一次 healthz 在回滚开始后 **797 ms**。三连 healthz（间隔 5 秒）均为 200。探针结束距回滚开始 **10895 ms**。

## 4. 探针（测试证书 + 测试 RIT）

RIT 由 mTLS 节点向 `POST /api/v1/runtime/identity/token` 签发，scope `qms.tool.invoke`，resource `lab-resource-c1-ac8`。日志只记 jti 和 token sha256 前缀，不记 token。

| ID | shadow | enforce | 回滚后 |
|---|---|---|---|
| B0-1 无凭据心跳 | 401 `unauthorized` | 401 `unauthorized` | 401 `unauthorized` |
| B0-2 畸形 Bearer（`Bearer not-a-jwt`） | 401 `unauthorized` | 401 `unauthorized` | 401 `unauthorized` |
| B0-3 纯 Bearer resolve 受众 → `/gateway/mcp/check` | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 同左 | 同左 |
| B1 mTLS、无 RIT → 心跳 | 200 | 401 `RUNTIME_IDENTITY_REQUIRED` | 200 |
| B2 mTLS、无 RIT → `/gateway/mcp/check` | 200 `allowed=true` | 401 `RUNTIME_IDENTITY_REQUIRED` | 200 |
| A1 mTLS + gateway RIT → 心跳 | 200 | 200 | 200 |
| B7 mTLS + resolve 受众 RIT → `/gateway/mcp/check` | 200（折叠） | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 200（折叠） |

healthz：shadow、enforce、回滚后各连续 3 次 200，间隔 5 秒。

审计（`runtime_audit_event.details`）：

| 阶段 | 动作 | reason | shadowFolded | audienceGate |
|---|---|---|---|---|
| shadow B7 | `gateway.mcp` | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `true` | `route-pep` |
| enforce B7 | `gateway.mcp` | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `false` | `route-pep` |
| 回滚后 B7 | `gateway.mcp` | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `true` | `route-pep` |
| 全局门 B0-3 | `runtime.endpoint.audience` | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 字段不存在 | `endpoint-registry` |

全局门的受众拒绝不写 `shadowFolded`（代码只在路由 PEP 上写这个字段）。回滚后「仍 401」由 B0-3 证明；「shadowFolded=true」由回滚后的 B7 审计行证明。

带 RIT 的心跳在三个阶段都有 `runtime.node.heartbeat` / `PERMIT` / `HEARTBEAT_ACCEPTED`。

## 5. 数据库（AC8-07）

三次快照的 `schema_migrations` 都是 70 行，文件名集合 sha256 都是 `cf721d35750b63e757e7e92887a4a7dc5a838e9ba9d5ffc8ea52b2a7adbb2fd6`。`v64` 文件行数保持 1。`tenant_config` 行数保持 0。`node` 行数保持 1。

`max_filename=schema.sql` 是文件名的字典序，不是最后应用的迁移。v64 在集合里。

`runtime_audit_event` 行数：基线 0，回滚前 10，回滚后 13。增加来自探针写入。回滚没有删除这些行，也没有 DROP / DELETE / TRUNCATE。

## 6. 耗时与 healthz 观察（AC8-08）

| 标记 | 值 |
|---|---|
| 回滚开始 | 2026-12-03T07:21:55.576Z |
| 第一次 healthz 200 | +797 ms |
| 探针完成 | +10895 ms |
| 观察结束 | +311027 ms（含 5 分钟保持） |

回滚开始后保持进程，每 30 秒请求一次 `/healthz`。10 次都是 200，最后一次在 07:26:36Z（回滚后约 4.5 分钟）。循环在 5 分钟边界退出，没有第 11 次探针。生产错误率遥测 **NOT RUN**。

目标 ≤15 分钟：回滚到探针完成约 11 秒；连同 5 分钟 healthz 保持约 5.2 分钟。

## 7. C1-AC8 逐项（LAB，不是生产 PASS）

| ID | 判定 | 证据 |
|---|---|---|
| C1-AC8-01 | LAB 触发已记录。生产 Human/值班确认 **NOT RUN** | 本任务单就是演练触发。没有生产事件单。 |
| C1-AC8-02 | LAB 满足。生产 `.env.prod` **NOT RUN** | 回滚前 lab env sha256、`PRINTENV ...="enforce"`、healthz 3×200、审计 10 行。见 `drill-result.json` 的 `ac8_02`。 |
| C1-AC8-03 | LAB 满足 | 备份字节覆盖，`BYTE_IDENTICAL=true`，sha256 回到基线。 |
| C1-AC8-04 | LAB 部分满足。生产容器重建 **NOT RUN** | 治理服务是宿主机进程重启（pid 34128 → 39044），每次启动后保持服务直到脚本停止，没有崩溃循环。没有执行 `docker compose ... up -d --no-deps governance`，也没有 `docker inspect deploy-governance-1`。Postgres 容器 `restart=0` 只说明实验数据库。 |
| C1-AC8-05 | LAB 满足 | 回滚后 `PRINTENV RUNTIME_IDENTITY_MODE=<unset>`。B1 回到 200，与代码默认 shadow 一致。 |
| C1-AC8-06 | LAB 满足 | 回滚后 B1=200，A1=200，B0-3 仍 401，B7 审计 `shadowFolded=true`。 |
| C1-AC8-07 | LAB 满足 | 迁移集合哈希不变，v64 表保留且 0 行，节点行还在，审计只增不删。无 DROP。 |
| C1-AC8-08 | LAB 满足。生产 5 分钟错误率 **NOT RUN** | 见第 6 节。 |

回滚后 lab 进程环境里没有残留 `enforce`。

## 8. NOT RUN

- 生产主机 `10.0.6.185`、SSH、`.env.prod`、生产密钥、生产证书私钥、真实 token。
- §9 preflight 的生产命令（容器 `deploy-governance-1`、生产 Postgres、生产审计 24h）。
- AC7 全部（生产边界、四眼只读、生产正向路径）。
- 生产 AC8，以及 `docker compose -f docker-compose.prod.yml` 重建 governance。
- R4 镜像回滚。
- 生产节点真机 mTLS、长任务跨 TTL、`runtime.resolve` 端到端、D3 覆盖行写入、四眼真实投票。
- 生产错误率 / 5 分钟业务流量。本演练只有 lab `/healthz` 的 10 次探针。
- B0-2 用的是畸形 Bearer，不是一张签名正确但用户无效的 human JWT。
- 矩阵里未在本演练请求的用例（B4–B6、B8–B13、组 C 的生产误拒、组 D 的其余项、组 E 的限速与 503 故障注入）。
- `node:24-bookworm` 镜像（镜像站 EOF）。三套 Postgres 测试的成功复跑在 Node 22.23.4。

## 9. 回滚与清理

演练结束时 lab Postgres 容器已删除（含卷）。治理进程已停。测试私钥和 lab env 留在被忽略的 `deploy/lab/c1-ac8-drill/runtime/`，不进入 git。
