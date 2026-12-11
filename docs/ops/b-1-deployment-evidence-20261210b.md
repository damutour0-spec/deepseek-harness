# B-1 部署窗口执行证据（2026-12-10 b 窗口）

- 变更单：**`B-1-DEPLOY-20261208-01`**（[部署包 v2](b-1-deploy-package.md)）
- 窗口：**2026-12-10 14:00–17:00 CST（Human 延长；原 14:00–15:30）**
- 执行人：**刘国良（`00002018`）**（节点侧现场）；见证人：**黄国庆（`00001509`）**（在线）
- 治理面执行：**EAAGP 执行 Agent** 在 `cocomao@10.0.6.185` 执行 S0/B0b/G4–G5/G5b/G6、policy apply、Phase A/B 决策核对、证据汇总；节点侧 N1–N7 由刘国良现场执行
- 代码基线：**`R` = `023559646a5d08848d5ffab9f74d8485a2ffe953`**（tag `b1-r-0235596`）
- **部署镜像（复用，未重建）**：`eaagp-governance:b1-0235596` = **`sha256:a038a1f577a72bc587f9f6fe5b2b85b5598d6d8f13fd895bd593628469e4a3c2`**（created `2026-12-10T14:00:46+08:00`，92,809,938 B）
- 回滚锚点：`deploy-governance:rollback-b1` = **`sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`**（本窗口未改动）
- 治理面：容器 `deploy-governance-1`、`deploy-postgres-1`（库 `mfg_governance`）
- 服务器时钟：`2026-12-10T06:53:45Z` 起逐步留证；`date` 输出的 UTC/CST 一致
- 证据根：**`/opt/eaagp/evidence/b-1-20261210b/`**（`pre/ runtime/ policy/ post/ node/`）
- 节点侧 N1–N7 证据：**`node/`**（Human 转达转写，每文件首行注明 `transcribed from node.win.1 by Human, 2026-12-10; raw file remains on node`；原始文件留在 `node.win.1`），清单见 §10.1.1

> **最终状态：`B-1 部署与切换完成` / `T_switch = 2026-12-10T07:31:33Z` / policy id=18（target=1）/ 节点已切 nodes 路由 / 24h 观测自 T_switch 起算（本文件登记清单与基线）/ `AUTHZ_PEP_MODE` 未切、`MARKET_*` 未开、未做准入。**

---

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| S0 只读预检（F-13 A1–A4、env/compose、镜像、health、migrations、mode、policy、node） | **PASS** |
| B0b 备份（旧镜像锚点、全库 dump、policy/表快照、manifest） | **PASS** |
| 镜像来源（复用 `b1-0235596`，**未构建**） | **PASS**（sha `a038a1f5…`，dist 标记齐全） |
| G4 替换容器（`--no-build --no-deps --force-recreate`） | **DONE**（Recreated/Started；restart 0） |
| G5 启动健康 | **PASS**（healthz 200；`applied=0 skipped=70 total=70`；env/compose sha 不变） |
| G5b 5 分钟 C1 冒烟 | **PASS**（心跳 30+30 全 PERMIT；max gap 20.15s；TENANT_MISMATCH 0；5xx 0） |
| G6 新路由存在（human） | **PASS**（403 `NODE_IDENTITY_REQUIRED`，非 404） |
| V9 双分支 / V9b | **PASS**（400 `SES_RESOURCE_REQUIRED` / 403 `NODE_IDENTITY_REQUIRED` / 200） |
| Phase A 无 policy 403（节点身份） | **PASS**（403 `ACTION_DENIED` / `NO_MATCHING_POLICY`；DB DENY 行 `8081ea5f…`） |
| policy apply（`ba4b2dd8…`）/ 二次 apply | **PASS**（id=18，target=1；二次 `idempotent no-op`） |
| Phase B V4 / V6 / V7 | **PASS**（200 items=[]；403 `NODE_IDENTITY_MISMATCH`；403 `SHR_RESOURCE_NOT_REGISTERED`） |
| 节点 N1–N7 / `T_switch` | **PASS**（N6 `07:31:29.55Z`；`T_switch` `07:31:33Z`；15s 轮询建立；legacy 停止；节点证据 `node/` 见 §10.1.1） |
| 24h 观测（O1–O8） | **PASS**（24h 完成，见 §11.3；O1=0、O2=5,777/严格 5,762、O3 max 15.650s、O4=0/0、O5=0、O6 仅预期主体、O7 gap 15.346s/16.564s、O8 未变） |
| `AUTHZ_PEP_MODE` / `MARKET_*` / 准入 | **未动**（unset / 0 / 未做） |

---

## 1. 时间线（CST = UTC+8）

| CST | UTC | 动作 | 结果 |
|---|---|---|---|
| 14:53:45 | 06:53:45 | S0 只读预检开始 | 见 §2 |
| 14:54:14 | 06:54:14 | B0b 备份（pg_dump + sha + 快照） | PASS |
| **14:54:30** | **06:54:30** | **G4 部署开始**（retag b1 → `deploy-governance:latest`） | — |
| 14:54:42 | 06:54:42 | 容器 Started（新镜像） | running |
| 14:54:46 | 06:54:46 | G5 health 200 / migrations 70 / env 不变 | PASS |
| 14:55:20 | 06:55:20 | G6/V5 + V9 双分支 + V9b 探针 | 全符合 |
| 14:55:28 | 06:55:28 | G5b 5 分钟 C1 冒烟开始 | — |
| **14:58:44** | **06:58:44** | **Phase A 无 policy 403 到达**（DB DENY 行） | PASS |
| 15:00:09 | 07:00:09 | policy apply（第 1 次） | `INSERT 0 1`，id=18 |
| 15:00:12 | 07:00:12 | 二次 apply（幂等） | `idempotent no-op` |
| 15:00:30 | 07:00:30 | G5b 冒烟采集完成 | PASS |
| **15:02:42** | **07:02:42** | **Phase B 三探针**（V4/V6/V7） | 200/403/403；3×PERMIT |
| 15:08:01 | 07:08:01 | 节点侧 N2 停机（legacy 决策停止） | 计划内 |
| 15:13:53 | 07:13:53 | 节点任务重启（首次） | **仍轮询 legacy**（N6 未生效） |
| 15:19:40 | 07:19:40 | 治理面判定 N6 未生效并告警（节点仍在 legacy） | 见 §10 |
| 15:27:39 | 07:27:39 | 节点第二次停机（N5 写配置前） | legacy 最后一行 |
| 15:27:48 | 07:27:48 | 节点升级脚本失败：**stop 超时**（报告 `node-upgrade-20261210-152748.txt`） | **FAIL**（D-5；未到 N6） |
| 15:31:19 | 07:31:19 | 节点升级脚本重跑（报告 `...153119.txt`） | 成功（随后 N6） |
| **15:31:29.55** | **07:31:29.55** | **N6 启动**（task Running；`instanceId=dsh.win.1@07:31:29.811Z`） | — |
| **15:31:33** | **07:31:33** | **首个 nodes 路由 PERMIT（15s 轮询建立）** | **`T_switch`** |
| 15:37:10 | 07:37:10 | V11 五分钟判据采集（27 PERMIT / legacy 0） | PASS |
| 15:38:14 | 07:38:14 | `T_switch` 派生 + 24h 基线（`post/summary.txt`） | PASS |
| 15:38:36 | 07:38:36 | 证据封版（`README.md` + `SHA256SUMS`，77 项 `-c` 全 OK） | PASS |
| 15:49–15:51 | 07:49–07:51 | **归档补记**：Human 转达的 N5/N6/N7/日志/D-5 转写进 `node/`、新增 `post/probe-requestids.txt`；重封（`README.md` + `FILES.txt` + `SHA256SUMS`，**85 项** `sha256sum -c` 全 OK） | PASS |

---

## 2. S0 只读预检（PASS）

### 2.1 镜像 / 容器 / env

| 项 | 实测 |
|---|---|
| 旧容器镜像 | `sha256:055be0b3…4ac46`；running / restart 0；started `2026-12-10T06:20:14Z` |
| `deploy-governance:rollback-b1` | `sha256:055be0b3…4ac46`（created `2026-12-04T01:51:04+08:00`） |
| `eaagp-governance:b1-0235596` | `sha256:a038a1f5…a3c2`（created `2026-12-10T14:00:46+08:00`，92,809,938 B） |
| `.env.prod` | `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688`；47 行；`600 cocomao:cocomao 2915` |
| compose | `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38` |
| `RUNTIME_IDENTITY_MODE` | `enforce` |
| `AUTHZ_PEP_MODE` | `<unset>`；`.env.prod` 中 `grep -c`=0 |
| `MARKET_*` | `.env.prod` 中 0 |
| healthz / migrations | 200 / 70 |
| 旧源码 | `/opt/eaagp/governance` 11M / 638 文件；`src/route-security.ts` 不含 `mkt.session.node.list`（=0）→ 旧源码未被本窗口改动 |

### 2.2 F-13（A1–A4，S0）

| # | 查询 | 实测 |
|---|---|---|
| A1 | `policy#13` | 恰 1 行：`13 / node.win.1 / knowledge:knowledge.mfg-quality@1.0.0 / knowledge.retrieve / tenant-a / allow` |
| A2 | B-1 目标行 | **0** |
| A3 | `market-session:*` / `mkt.session.read` 域冲突 allow | **0 行** |
| A4 | policy 总数 | **1** |

表计数基线：policy 1 / tenant_config 1 / market_grant 19 / market_listing 17 / market_session 72 / approvals 33 / node 2 / authorization_decisions 65,440。

节点基线：`node.win.1` registered / tenant-a / heartbeat age 6.3s；最近 RIT `06:50:08.806Z` `PERMIT / RUNTIME_IDENTITY_ISSUED`；新路由历史决策 3 行（2 行 12-09 历史 + 1 行 12-10 06:06 human V5）；legacy 24h `DENY/NO_MATCHING_POLICY 76`、`DENY/NO_ROLE_ASSIGNMENT 2,077`、`PERMIT/EXPLICIT_ALLOW 4`。

> `NO_MATCHING_POLICY` 由 13:50 基线的 25 增至 76：增量来自 12-10 14:00–14:20 首次新镜像窗口与本轮部署后的 legacy 轮询（节点主体进入 policy 匹配面，属 V10 预期噪音），非异常。

### 2.3 b1 镜像 dist 标记（复用镜像的构建产物校验）

`runtime/dist-markers.txt`（按文件计数）：`mkt.session.node.list=2`、`market.node-session-list=2`、`nodes/:nodeId/sessions=2`、`requireNodeSessionRead=1`，末行 `B1_DIST_MARKERS_OK`。

---

## 3. B0b 备份

证据根 `pre/`：

| 项 | 结果 |
|---|---|
| 全库 dump | `pre/mfg_governance-b1b-before.dump`，**15,568,507 B**，sha256 `2a74a58ad6a515c7e788aa4492399625256785c59ccc466271fe428a178b8c3f`；TOC **976** entries；`pg_restore -l` 可读 |
| policy 快照 | `pre/policy-before.tsv`（1 行 `policy#13`） |
| 表计数 | `pre/table-counts.tsv`（与 §2.2 一致） |
| env/compose | `pre/env-compose.sha256`、`pre/env-lines.txt`=47、`pre/env-stat.txt`=600、`pre/runtime-mode-count.txt`=1、`pre/authz-pep-mode-count.txt`=0、`pre/market-count.txt`=0 |
| 旧镜像 / 回滚 tag | `pre/old-image.txt`、`pre/rollback-tag.txt` |
| b1 镜像 tag | `pre/b1-tag.txt`、`pre/b1-dist-markers.txt` |
| manifest | `pre/B0b-MANIFEST.txt` |

---

## 4. 部署（G4–G5，复用镜像、**未构建**）

| 项 | 实测 |
|---|---|
| 部署开始 | `G4_START_UTC=2026-12-10T06:54:30Z`；`G4_START_CST=2026-12-10T14:54:30+0800` |
| Compose | 2.40.3+ds1 |
| 候选镜像 | `deploy-governance:latest` = `sha256:a038a1f5…a3c2`（由 `eaagp-governance:b1-0235596` retag） |
| 命令 | `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-build --no-deps --force-recreate governance` |
| 输出 | `Recreate → Recreated → Starting → Started` |
| 容器 | running / **restart 0** / image `sha256:a038a1f5…` / started `06:54:42.908Z` |
| healthz | **200**（首次探测 2×2s 内） |
| migrations | **70**；`[migrate] 完成 applied=0 skipped=70 total=70` |
| env/compose | `b64e2353…` / `e9bb19f5…`，与 `pre/` 逐字节一致（`ENV_COMPOSE_UNCHANGED`） |
| 开关 | `RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE=<unset>` |
| 是否重新构建 | **否**（`--no-build`；镜像 created 时间仍为 14:00:46，未变） |

---

## 5. G5b 五分钟 C1 冒烟（`runtime/c1-smoke-g5b.txt`）

采集窗口 14:55:28→15:00:28（部署后约 40s 起，覆盖 5 分钟）：

| 指标 | 实测 | 判定 |
|---|---|---|
| `runtime.node.heartbeat` | 30 次，全 `PERMIT / HEARTBEAT_ACCEPTED` | PASS |
| `runtime.instance.heartbeat` | 30 次，全 `PERMIT / HEARTBEAT_ACCEPTED` | PASS |
| 心跳 max gap（node / instance，近 10 分钟） | **20.150s / 20.159s** | PASS（≤60s） |
| 心跳年龄 | 0.37s | PASS |
| 最近 RIT | `06:50:08.806Z` `PERMIT / RUNTIME_IDENTITY_ISSUED`（未过期，TTL 1800s） | PASS |
| `TENANT_MISMATCH`（审计 + 决策，近 10 分钟） | **0 / 0** | PASS |
| 5xx / 503（since up） | **0 / 0** | PASS |
| healthz / restart | 200 / 0 | PASS |

---

## 6. 探针（G6 / V5 / V9 / V9b）

`post/human-probes-summary.txt`（human JWT 夹具：`sub=00002018`、`aud=mfg-console`、TTL 300s，容器内生成、不落盘；标注 **TEST FIXTURE**，非真实 SSO 验收）。

| ID | 请求 | 实测 | 期望 | 判定 |
|---|---|---|---|---|
| G6/V5 | `GET /api/v1/nodes/node.win.1/sessions?resourceId=…`（human） | **403 `NODE_IDENTITY_REQUIRED`**；requestId `5f71dc06-1af2-4267-b2ea-4809b836d2b1` | 403（非 404） | PASS |
| V9-a | `GET /api/v1/market/sessions`（无 `resourceId`） | **400 `SES_RESOURCE_REQUIRED`**；requestId `e56aab30-bf92-4a70-aec1-62725fc1f56f` | 400 | PASS |
| V9-b | 同上（带 `resourceId`） | **403 `NODE_IDENTITY_REQUIRED`**；requestId `f0fcffde-5161-41af-ba8f-e9a2581c38fe` | 403 | PASS |
| V9b | `GET /api/v1/tenants/tenant-a/sessions` | **200**（items 非空） | 200 | PASS |

决策行（均 `pepMode=shadow`、`enforced=false`）：human `PERMIT / EXPLICIT_ALLOW`（4 条，含 V5/V9/V9b），`diff=PDP_LOOSER`。

---

## 7. Phase A：无 policy 403

- 节点侧（刘国良在 `node.win.1` 本机、mTLS 私钥不出节点）执行 `node-probes.ps1 -Phase A`：**HTTP 403 `ACTION_DENIED`，`reasonCode=NO_MATCHING_POLICY`**，routeId `mkt.session.node.list`。
- 治理面 DB 决策行（`post/phaseA-decision.tsv`）：

| decided_at (UTC) | subject | kind | tenant | resource | action | decision | reason | pepMode | enforced | diff | requestId |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 06:58:44.544804 | `node.win.1` | node | tenant-a | `market-session:*` | `mkt.session.read` | **DENY** | **NO_MATCHING_POLICY** | shadow | false | `PDP_STRICTER` | `8081ea5f-32e7-4dd9-84bd-a4d1e9420976` |

判定：**PASS**（无 policy → 403 且落 DENY 决策行）。

---

## 8. Policy apply（幂等）

`policy/sql.sha256` = **`ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29`**（9,758 B；与仓库工作区 `deploy/b-1-apply-policy.sql` 逐字节一致）。

| 步骤 | 实测 |
|---|---|
| 前置 F-13 冲突（§6.3 口径） | **0** |
| `policy#13` 基线 | 恰 1 行，与 S0 A1 逐字段一致 |
| policy 总数（前） | 1 |
| APPLY #1 | `PSQL_EXIT=0`；`NOTICE: exact allow row absent`；**`INSERT 0 1`，id=18** |
| 后置 | `NOTICE: post-conditions PASS (exact=1, data_scope=NULL, no market:*, no deny)`；policy 总数 **2** |
| 目标行 | `18 / node.win.1 / market-session:* / mkt.session.read / NULL / allow`；**TARGET_ROWS=1** |
| APPLY #2 | `PSQL_EXIT=0`；`NOTICE: exact allow row already exists; idempotent no-op`；`INSERT 0 0`；**TARGET_ROWS=1**（幂等 PASS） |

证据：`policy/{sql.sha256,apply.txt,apply-second.txt,after-apply-row.tsv,apply-summary.txt}`。

---

## 9. Phase B：有 policy 200/PERMIT 与负向 403

节点侧（刘国良，`node-probes.ps1 -Phase B`）：

| ID | 请求 | 实测 | 判定 |
|---|---|---|---|
| V4 | `node.win.1` + tenant-a resource | **HTTP 200，`items=[]`**（当前无 `MANIFEST_READY` 会话） | PASS |
| V6 | `:nodeId=node.lab.c1` | **HTTP 403 `NODE_IDENTITY_MISMATCH`** | PASS |
| V7 | `resourceId=dshres.tenant-b…` | **HTTP 403 `SHR_RESOURCE_NOT_REGISTERED`**（未返回 session） | PASS |
| 日志 | `resident.log` | 无 `会话清单拉取失败` / `list pending sessions failed` | PASS |

治理面 DB（`post/decisions-node-route-postB.tsv`，07:02:42Z，3 条）：

| decided_at (UTC) | subject | kind | tenant | resource | decision | reason | diff | pepMode | enforced | requestId |
|---|---|---|---|---|---|---|---|---|---|---|
| 07:02:42.014166 | `node.win.1` | node | tenant-a | `market-session:*` | **PERMIT** | **EXPLICIT_ALLOW** | **MATCH** | shadow | false | `e5db21dd-0201-48cf-a563-687bcb288f45` |
| 07:02:42.179143 | `node.win.1` | node | tenant-a | `market-session:*` | **PERMIT** | **EXPLICIT_ALLOW** | **MATCH** | shadow | false | `1a577fda-eeb1-4409-87c3-ee5a3960bd95` |
| 07:02:42.345919 | `node.win.1` | node | tenant-a | `market-session:*` | **PERMIT** | **EXPLICIT_ALLOW** | **MATCH** | shadow | false | `ae2782c0-3c44-461a-a9e1-43b84f93d508` |

> 口径：3 个探针在路由级 PDP 均为 PERMIT（同一 policy 行）；V6/V7 的 403 由 handler 的节点/租户 gate 返回，**不写 DENY 决策行**（与 human V5 的 PERMIT+403 同构）。requestId 与探针的逐一映射按执行顺序推定，节点侧 `probe-B-*.txt` 原文为权威。`runtimeActor=null` 属 B1-4 已知未达成，不作失败项。

---

## 10. 节点 N1–N7 与切换

### 10.1 N1–N7（节点侧 Ops 刘国良在 `node.win.1` 本机执行；证据为转达事实）

| # | 判据 | 回传实测 | 判定 |
|---|---|---|---|
| N1 | zip sha256 / size / `MANIFEST.package.version` / B-1 标记 | `da353ff1…67ccb` / **207,318 B** / `1.0.0-p1-25-b1` / `session-client.mjs` 含 `nodeSessions|pendingRoute` | PASS |
| N2 | 实际任务名已记录；无 `resident.mjs`/`node-agent.mjs` 进程 | 停机生效（legacy 决策与心跳同时停止，见 §10.2）；任务名未随本次回传（**节点侧补**） | PASS（停机事实） |
| N3 | 备份 `node-agent`/`bundles`/`config.env`/实际 `resident.env` | `C:\eaagp\backups\b1-node-<stamp>`（node-agent、bundles、config.env、resident.env） | PASS |
| N4 | 复制前后 `config.env`/`resident.env` sha 不变 | 回传确认不变 | PASS |
| N5 | `SESSION_PENDING_ROUTE=nodes` 恰 1 行；`NODE_ID=node.win.1`；UTF-8 no BOM | `matches=1`；**`RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`**（实际加载路径，非默认 `node-agent\resident.env`） | PASS |
| N6 | 任务 Running；日志无 `会话清单拉取失败`；`N6_START_UTC` 已记录 | `N6_START_UTC=2026-12-10T07:31:29.5537371Z`；`supervisorPid=176 / childPid=22588 / instanceId=dsh.win.1@07:31:29.811Z`；日志无错误 | PASS |
| N7 | 节点本机 mTLS 200 + items；治理面回填 PERMIT | 本机 `HTTP 200`、`items=[]`（`PROBE_DONE_UTC=07:43:04.202Z`；成功响应无 `x-request-id`）；治理面 DB 首条轮询 `PERMIT` 见 §11 | PASS |

> `node-agent/package.json` 仍为 `1.0.0-p1-24` 属**已知标注差异**，按部署包 §8 / 一页卡 N1 注不作为失败判据；发布物身份以 zip sha + size + `MANIFEST.package.version` + B-1 标记为准。

#### 10.1.1 节点侧证据文件（`node/`，Human 转达）

归档位置 `/opt/eaagp/evidence/b-1-20261210b/node/`。每个文件首行注明 `transcribed from node.win.1 by Human, 2026-12-10; raw file remains on node`；**这些是转达转写件，不是节点原始文件**（原始 txt / `resident.log` 仍在 `node.win.1`，本目录不含私钥、证书、`resident.env` 全文）。

| 文件 | 内容（转达） | 对应判据 | 备注 |
|---|---|---|---|
| `n5-config.txt` | `RESIDENT_CONFIG=C:\eaagp\secrets\resident.env`；`SESSION_PENDING_ROUTE=nodes matches=1`；`NODE_ID=node.win.1`；`INSTANCE_ID=dsh.win.1`；`TENANT_ID=tenant-a` | N5（含 D-7 实际路径） | 仅键值，无配置全文 |
| `n6-start.txt` | `N6_START_UTC=2026-12-10T07:31:29.5537371Z`；`TASK_STATE=Running`；`REPORT=...153119.txt` | N6 | `REPORT` 路径在转达中被省略，**未验证** |
| `n7-local-probe.txt` | `URL` / `HTTP=200` / `ITEMS=0` / `BODY` / `RIT=present` / `PROBE_DONE_UTC=07:43:04.202Z`；注明**成功响应无 `x-request-id`** | N7（节点侧） | 治理面在 DB 匹配到对应 PERMIT（§11.2 注） |
| `resident-log-tail30.txt` | `resident.log` tail-30 摘要：心跳正常；`会话清单拉取失败` / `list pending sessions failed` **0 命中** | N6 / W-6 日志判据 | 仅摘要，30 行原文未转达 |
| `failure-152748.txt` | 15:27:48 升级 **FAIL：stop 超时（D-5）**，未到 N6；由 15:31:19 运行取代 | D-5 | 摘要 |
| `N1-N7-relayed-facts.txt` | N1–N7 综合转达事实（封版时已有） | 总览 | — |

`REPORT` 路径说明：仓库脚本 [`deploy/b-1-node-upgrade.ps1`](../../deploy/b-1-node-upgrade.ps1) L16 生成 `node-upgrade-<yyyyMMdd-HHmmss>.txt`（目录 `C:\eaagp\evidence\b-1-node-upgrade\`），故 153119 应对应 `node-upgrade-20261210-153119.txt`；**这是按脚本模式推断，转达本身只给了 `...153119.txt`，未在节点上验证**。

> 归档与校验：`node/README.md` + `node/SHA256SUMS`（7/7 OK）；根 `SHA256SUMS` 覆盖 `node/SHA256SUMS`（85/85 OK）。

### 10.2 切换过程中的两次停机（计划内）

| 事件 | UTC | 观测 |
|---|---|---|
| 第一次停机（N2/N4） | legacy 最后一行 `07:08:01Z`；心跳断档 `07:08:09→07:13:51`（**341.9s**） | 首次重启 `07:13:53Z`**仍轮询 legacy** → `SESSION_PENDING_ROUTE` 未生效（见 D-5） |
| 第二次停机（写配置） | legacy 最后一行 `07:27:39Z`；心跳断档 `07:27:36→07:31:30`（**234.1s**） | N6 `07:31:29.55Z` 启动，`07:31:33Z` 首个 nodes 路由 PERMIT |
| 第二次停机的失败重试 | `15:27:48` 升级脚本 **stop 超时**（`node-upgrade-20261210-152748.txt`）→ `15:31:19` 重跑成功 | 失败运行未到 N6、未产生 nodes 路由流量；见 §12 D-5 |

切换后（`T_switch` 起）legacy `mkt.session.list` 新行 **0**，nodes 路由按 **15.0s** 稳定轮询。

### 10.3 V11 五分钟判据（`post/v11-5min.txt`，07:32:10→07:37:10Z）

| 指标 | 实测 | 阈值 | 判定 |
|---|---|---|---|
| 新路由 PERMIT 次数 | **27** | ≥10 | PASS |
| PERMIT max lag | **15.032s** | ≤60s | PASS |
| 新路由 DENY | **0** | 0 | PASS |
| legacy `mkt.session.list` 新行 | **0** | 0 | PASS |
| 主体/租户 | `node.win.1 / node / tenant-a` | 仅此 | PASS |
| 心跳 / RIT | 30+30 PERMIT；RIT 2 次 PERMIT | 全 PERMIT | PASS |
| 5xx / healthz / restart | 0 / 200 / 0 | 0 / 200 / 0 | PASS |
| `resident.log` | 无 `会话清单拉取失败` / `list pending sessions failed` | 无 | PASS |

### 10.4 W-6 复核项（节点切换；见证人逐项签，本文件不代签）

W-6 原文（部署包 §12.3）要求：实际任务名已记录且与 N2/N6 一致；`SESSION_PENDING_ROUTE=nodes` 恰 1 行（UTF-8 no BOM）；节点侧 N7 本机 200/items；治理面新路由 PERMIT 出现、5 分钟 ≥10 次、legacy 新行 0；`resident.log` 无 `会话清单拉取失败` / `list pending sessions failed`。

| W-6 子项 | 证据 | 状态 |
|---|---|---|
| `SESSION_PENDING_ROUTE=nodes` 恰 1 行 | `node/n5-config.txt`（`matches=1`）；2026-12-10 15:58 节点侧补证：`$b[0..2]` = `35 32 69`（`# E`，无 BOM） | 已具备，字节级无 BOM |
| 节点侧 N7 本机 200/items | `node/n7-local-probe.txt`（`HTTP=200` / `ITEMS=0`） | 已具备（成功响应无 `x-request-id`） |
| 治理面新路由 PERMIT 出现、5 分钟 ≥10 次、legacy 新行 0 | `post/v11-5min.txt`（27 次 / `15.032s` / legacy 0） | 已具备 |
| `resident.log` 无 `会话清单拉取失败` / `list pending sessions failed` | `node/resident-log-tail30.txt`（摘要，0 命中）；2026-12-10 15:58 节点侧补传 30 行原文，全为正常心跳 | 已具备，30 行原文已核 |
| 实际任务名已记录且与 N2/N6 一致 | 2026-12-10 15:58 节点侧补证：`MfgDshNodeAgentSystem` **Running**、`MfgDshNodeAgentResident` Ready | 已具备 |
| 切换时点唯一可复算（N6 ≤ `T_switch`、决策行 id/requestId 一致） | §11.1（间隔 3.813 s；三方文件一致） | 已具备 |

**复核结论**：W-6 的 6 个子项均已具备证据（任务名 Running、30 行日志、无 BOM 字节、N7 200、V11、T_switch 唯一）；见证人签署由黄国庆本人完成，本文件只登记证据状态，**不代签**。

**W-6 见证确认（2026-12-10，Human 转达）**：Human（li）转达黄国庆（00001509）已确认 W-6 六项证据与结论 → **W-6 CLOSED（Human-attested relay）**；正式签名/企业微信截图作为附件补入。该确认不替代 QA/SEC 具名签署或生产准入。



---

## 11. `T_switch` 与 24h 观测清单（O1–O8）

### 11.1 `T_switch` 派生（`post/T-switch.txt`、`post/summary.txt`）

| 项 | 值 |
|---|---|
| `N6_START_UTC` | `2026-12-10T07:31:29.5537371Z` |
| **`T_switch`** | **`2026-12-10T07:31:33Z`**（= 15:31:33 CST） |
| `T_switch` 决策行 id | `dec_649fe6a0-ffe3-4487-8bd9-a70edd734121` |
| `T_switch` requestId | `3cec0586-50a0-4c00-bd08-fe794e6155ee` |
| 校验 | `N6 ≤ T_switch`，且**未使用** V4 探针 `07:02:42Z`；首个轮询后间隔稳定 15.0s |
| N6 → 首个 PERMIT 间隔 | **3.813 s**（`07:31:29.5537371Z` → `07:31:33.366682Z`），归档时只读复核（`2026-12-10T07:47Z`） |
| 三方一致性 | `post/T-switch.txt`、`post/summary.txt`、`post/switch-detected.txt` 的 `dec_649fe6a0…` / `3cec0586…` 一致 |
| V4 探针（`07:02:42Z`） | 早于 N6 约 29 分钟，未被取用；`T_switch` 取的是 N6 之后首个节点轮询 PERMIT |

派生口径（部署包 §10）：`SELECT … FROM authorization_decisions WHERE routeId='mkt.session.node.list' AND subject='node.win.1' AND decision='PERMIT' AND decided_at >= '<N6_START_UTC>' ORDER BY decided_at ASC LIMIT 1`。

### 11.2 24h 观测（自 `T_switch` 起算；基线 `SUMMARY_UTC=07:38:09Z`）

| # | 指标 | 阈值 | 起算基线 | 状态 |
|---|---|---|---|---|
| O1 | 新路由 DENY（排除探针 requestId） | 0 | **0** | 起算通过 |
| O2 | 新路由 PERMIT 数/频率 | ≈5,760/24h；逐小时 ≥200/h | 基线 **31**（≈15s/次） | 起算通过 |
| O3 | PERMIT 轮询 max lag | ≤60s；>300s = 0 | **15.032s** | 起算通过 |
| O4 | 5xx / 503（since `T_switch`） | 0 / 0 | **0 / 0** | 起算通过 |
| O5 | legacy `mkt.session.list` 新行 | 0 | **0** | 起算通过 |
| O6 | 主体/租户 | 仅 `node.win.1 / node / tenant-a` | 仅此 | 起算通过 |
| O7 | 心跳 / RIT | max gap ≤60s；RIT `PERMIT` 未过期 | 心跳各 **40** 次全 PERMIT；max gap **15.060s / 15.064s**；最近 RIT `07:34:36Z` PERMIT | 起算通过 |
| O8 | 开关未变 | `AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；env sha 不变 | 三项均未变（`b64e2353…` / `e9bb19f5…`） | 起算通过 |

> **N7 复核探针在 `T_switch` 之后**：`node/n7-local-probe.txt` 的 `PROBE_DONE_UTC=07:43:04.202Z` 晚于 `T_switch`；治理面 DB 在 `07:43:04.657Z` 命中一条夹在 15 s 轮询之间的额外 `PERMIT / EXPLICIT_ALLOW`（`request_id=9b424d51-8618-4f3f-8bef-a1d0c5eb6cd8`）。该行已登记 `post/probe-requestids.txt`，O1/O2/O3 统计时排除（仅使 O2 少算 1 次 PERMIT；O1 仍为 0）。成功响应无 `x-request-id`，该 id 取自 `authorization_decisions.request_id`，**不保证与 HTTP 响应头同值**。

补充（未改项）：healthz **200**、容器 **running / restart 0**、migrations **70**、policy 总数 **2**（`13` 基线 + `18` 目标行）。

**24h 观测规则（必须按此继续，不得压缩）**：
- 逐小时快照 O1/O2 至 `post/hourly-<HH>.tsv`；24h 结束生成 `post/summary-final.txt`（含逐小时计数与 `T_switch` 复算）。
- 停止并上报/回滚：O1>0（不可归因）、O4>0、O5>0、**连续 2 个整点小时 O2 < 200/h**、O7 心跳断档 >5min、healthz 非 200 连续 >1min、发现未登记 env/compose 变更、节点被重注册/证书变更。
- 排障重放探针须把 `requestId` 追加到 `post/probe-requestids.txt`，O1/O2/O3 统计时排除。
- **观测完成 ≠ 准入**：`AUTHZ_PEP_MODE=enforce`、C1 AC7/AC8、具名 QA/SEC 签核仍是独立门禁。

逐小时快照命令（治理面，只读）：

```bash
E=/opt/eaagp/evidence/b-1-20261210b
T=$(sed -n 's/^T_SWITCH=//p' "$E/post/T-switch.txt")
HH=$(TZ=Asia/Shanghai date +%H)
docker exec deploy-postgres-1 psql -X -A -F '|' -U mfg -d mfg_governance \
  -c "SELECT '$HH' AS hour, count(*) FILTER (WHERE decision='PERMIT') AS permits, count(*) FILTER (WHERE decision='DENY') AS denies FROM authorization_decisions WHERE environment->>'routeId'='mkt.session.node.list' AND decided_at >= '$T'" \
  | tee "$E/post/hourly-$HH.tsv"
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance \
  -c "SELECT count(*) FROM authorization_decisions WHERE environment->>'routeId'='mkt.session.list' AND decided_at >= '$T'"   # 期望 0
```

### 11.3 24h 结果（2026-12-11 封版）

> 本节为 24h 观测结束后的归档补记（2026-12-11，只读复算）；完整报告见 [b-1-24h-acceptance-20261211.md](b-1-24h-acceptance-20261211.md)。观测期间**未部署、未改配置、未改数据库状态、未切 `AUTHZ_PEP_MODE`**。

| 项 | 值 |
|---|---|
| 窗口 | `2026-12-10T07:31:33Z` → **`2026-12-11T07:31:33Z`**（严格 24h，未拼接） |
| 封版摘要 | **`hourly/H24-final-summary-20261211T0735Z.txt`**（采集 `07:35Z`） |
| 小时快照 | `hourly/H01-20261210T0835Z.txt` … `hourly/H23-20261211T0635Z.txt`，**23/23 PASS**（health 200、legacy 0、PERMIT 39–40/10min） |
| 容器 / 镜像 | running、**restart 0**、`sha256:a038a1f5…a3c2`（24h 内未变） |

| # | 24h 实测（`T_switch` 起算） | 判定 |
|---|---|---|
| O1 新路由 DENY | **0** | PASS |
| O2 新路由 PERMIT | **5,777**（封版摘要口径；≈240.7/h）；严格 `[T,T+24h)` 复算 **5,762**；整点小时最低 **239/h**，无连续 <200/h | PASS |
| O3 PERMIT max lag | **15.650s**（无 >60s、无 >300s） | PASS |
| O4 5xx / 503 | **0 / 0**（`docker logs` 24h 195,849 行；`"statusCode":5`=0、`"statusCode":503`=0） | PASS |
| O5 legacy `mkt.session.list` | **0** 新行 | PASS |
| O6 主体 / 租户 | 仅 **`node.win.1 / node / tenant-a`** | PASS |
| O7 心跳 / RIT | node **8,637** / instance **8,637**，全 `PERMIT`；max gap **15.346s / 16.564s**；RIT **52** 次全 `PERMIT`；非 PERMIT **0**；`TENANT_MISMATCH` **0** | PASS |
| O8 开关 / 运行态 | `AUTHZ_PEP_MODE=<unset>`；`RUNTIME_IDENTITY_MODE=enforce`；env `b64e2353…` / compose `e9bb19f5…` 未变；health **200**；migrations **70**；policy 总数 **2**、**target=1** | PASS |

> **O2 口径差异（如实登记）**：封版摘要 `PERMIT=5777` 的查询为 `decided_at >= T_switch`（无上界），采集时点 `07:35Z`，含 `07:31:33Z→07:35Z` 约 3.5 分钟的 **15** 条轮询；严格 24h 窗口复算为 **5,762**，逐小时合计亦为 `119 + 240×20 + 239×3 + 126 = 5,762`。两者均远超阈值，**不改变 PASS**；正式引用精确 24h 值时以 **5,762** 为准，`5,777` 保留为封版摘要原值。

**24h 结论（技术）**：**B-1 24h PASS**——O1–O8 全达标，新路由稳定 ≈15s 轮询、legacy 归零、无 5xx、无心跳断档、开关与基线未漂移。**边界不变**：C 类（请求质量）**N/A**（无业务流量，N/A ≠ PASS）；**AC7-08/09（B-1 侧）已由 QA+SEC 代理复核判 `CONDITIONAL`**（B-1 路由生产负向 4/4 符合；C1 运行时身份负向仅 LAB 14/14、生产 `NOT RUN`；剩余项与具名签署见 [签认](b-1-ac7-ac8-signoff-20261211.md)）；**AC8 生产回滚计划 `PREPARED`、演练 `NOT RUN`**；`AUTHZ_PEP_MODE` 仍 unset、`MARKET_*` 未开；**生产准入 `NOT ADMITTED`**。

---

## 12. 偏差与发现

| # | 发现 | 影响 | 处置 |
|---|---|---|---|
| **D-1** | 本窗口按 Human 指示**复用已构建镜像** `eaagp-governance:b1-0235596`，未执行 G1 净源解包 / G2 构建 | 无构建动作，G1 时间门禁不适用；以镜像 sha（`a038a1f5…`）+ dist 标记（`B1_DIST_MARKERS_OK`）作为发布物身份判据 | 如实记录；未对源码做任何改动（`/opt/eaagp/governance` 仍为旧源码，本窗口无 build） |
| **D-2** | legacy 24h `NO_MATCHING_POLICY` 由 25 增至 76 | 节点主体进入 policy 匹配面后的预期噪音（V10） | 记录，不清理审计 |
| **D-3** | Phase B requestId 与 V4/V6/V7 的逐一映射按执行顺序推定 | 不影响判定（HTTP 码与 DB 行均为实测） | 节点侧 probe 原文为准 |
| **D-4** | 节点切换期间两次计划内停机：`07:08:01→07:13:51`（341.9s，首次重启仍 legacy）与 `07:27:39→07:31:30`（234.1s，写配置后重启） | 均在 `T_switch` 之前，不计入 24h O7；单次 < 5min | 记录；切换后心跳稳定 15s、max gap 15.06s |
| **D-5** | 节点切换的重试路径：`07:13:53Z` 首次重启后仍走 legacy（`SESSION_PENDING_ROUTE` 未生效，节点启动早于配置写入）；`15:27:48` 的升级重试又以 **stop 超时**结束（`node-upgrade-20261210-152748.txt`） | N6 首次未完成（`15:31:29Z` 才完成）；未产生错误 403 / nodes 路由流量 | 治理面告警后节点侧重做 N5→N6；清理 stale lock/stop 后 `15:31:19` 重跑成功（`...153119.txt`），`07:31:33Z` 生效，V11 PASS |
| **D-6** | 本窗口 G6/V5 产生 human `PERMIT` 决策行（shadow，`enforced=false`） | 属预期审计 | 保留，登记 requestId |
| **D-7** | 节点 `RESIDENT_CONFIG` 实际为 `C:\eaagp\secrets\resident.env`（非一页卡默认 `C:\eaagp\node-agent\resident.env`） | 写错文件则配置不生效（v2 已明确要求以 `RESIDENT_CONFIG` 为准）；本次已写入实际路径并验证 matches=1 | 记录；一页卡后续可补该实际路径示例 |

> **D-5 展开（2026-12-10 归档补记）**：
> - **失败运行**：`node-upgrade-20261210-152748.txt`（15:27:48 CST）以 **stop 超时**结束 —— `stop-resident.mjs` 未在脚本等待时间内退出，脚本按失败路径终止，**未进入 N6**（见 `node/failure-152748.txt`，摘要）。
> - **清理与重跑**：[`deploy/b-1-node-upgrade.ps1`](../../deploy/b-1-node-upgrade.ps1) L50–54 在停止后清理 `C:\eaagp\runtime\node-agent-resident.lock` / `.stop`（注释即 "stale supervisor lock/stop marker left by a timed-out stop"）并强杀残留 `eaagp` node 进程；`15:31:19` 重跑成功（`REPORT=...153119.txt`），`N6_START_UTC=07:31:29.5537371Z`。
> - **24h 口径**：两次运行都在 `T_switch`（`07:31:33Z`）之前，未产生 `mkt.session.node.list` 决策行，故不进入 O1/O2/O3 统计；D-5 的后果仅是窗口内多一次停机/重试，不改变切换结论。
> - **既有第一层（`07:13:53` 首启仍 legacy）** 保持不变：根因是配置写入晚于任务启动；处置同为先 N5 后 N6。

---

## 13. NOT RUN（明确未执行，不得写成 PASS）

- V8（生产无 service 证书；由 LAB 覆盖）
- 24h 完整观测：**已完成**（`T_switch=2026-12-10T07:31:33Z` → `2026-12-11T07:31:33Z`；结果见 §11.3 与 [24h 验收报告](b-1-24h-acceptance-20261211.md)，技术 **PASS**；C 类 N/A；AC7-08/09 的 C1 剩余生产负向与 AC8 生产演练仍 `NOT RUN`，B-1 侧已判 `CONDITIONAL`，见 [签认](b-1-ac7-ac8-signoff-20261211.md)）
- `AUTHZ_PEP_MODE` 设置、PEP enforce、D1-3、准入（**明确不做**）
- 生产 R1/R2/R3（未触发；本窗口节点切换成功、policy 保留、镜像不回滚）；AC8 计划见 [签认](b-1-ac7-ac8-signoff-20261211.md) §4，生产演练 `NOT RUN`
- 节点原始 txt / `resident.log` 30 行原文 / `REPORT` 完整路径：**未归档**（Human 转达转写，原始留在 `node.win.1`）；W-6 的"实际任务名"仍未回传（见 §10.4）

---

## 14. 证据清单

服务器 `/opt/eaagp/evidence/b-1-20261210b/`（`README.md` + `FILES.txt` + `SHA256SUMS`；**85 项** `sha256sum -c` 全 OK，`node/SHA256SUMS` 另 **7 项**全 OK）：

| 目录 | 关键文件 |
|---|---|
| `pre/` | `old-image.txt`、`rollback-tag.txt`、`b1-tag.txt`、`b1-dist-markers.txt`、`env-compose.sha256`、`f13-*`、`policy-before.tsv`、`table-counts.tsv`、`node-baseline.tsv`、`rit-last.tsv`、`legacy-24h.tsv`、`mfg_governance-b1b-before.dump` + `db-dump.sha256` + `db-dump-toc-head.txt`、`B0b-MANIFEST.txt` |
| `runtime/` | `g4-start.txt`、`up.txt`、`deploy-candidate-image.txt`、`g5-health.txt`、`g5-container.txt`、`g5-migrations.txt`、`g5-migrate-log.txt`、`g5-env-compose.sha256`、`g5-env-compose-check.txt`、`g5-runtime-mode.txt`、`g5-authz-pep-mode.txt`、`c1-smoke-g5b.txt`、`dist-markers.txt` |
| `policy/` | `sql.sha256`、`apply.txt`、`apply-second.txt`、`after-apply-row.tsv`、`policy-total-after.txt`、`apply-summary.txt` |
| `post/` | `human-probes-summary.txt`、`phaseA-poll.log`、`phaseA-decision.tsv`、`phaseA-status.txt`、`phase-b-summary.txt`、`decisions-node-route-postB.tsv`、`verify-postB.txt`、`final-state.txt`、`summary.txt`（`T_switch`/24h）、`probe-requestids.txt`（N7 复核探针排除） |
| `node/` | `N1-N7-relayed-facts.txt`（总览）；`n5-config.txt`（N5 键值）；`n6-start.txt`（`N6_START_UTC`/`TASK_STATE`/`REPORT`）；`n7-local-probe.txt`（本机 200/items=0/RIT；无 `x-request-id`；治理面 PERMIT 匹配）；`resident-log-tail30.txt`（心跳正常、无拉取失败）；`failure-152748.txt`（D-5 stop 超时）；`README.md`、`SHA256SUMS`（7 项） |

仓库：本文件；[部署包 v2](b-1-deploy-package.md)；[窗口确认](b-1-window-confirmation-20261210.md)；[节点侧一页卡](b-1-node-side-ops-card.md)；[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)（sha 未变 `ba4b2dd8…dd29`）。

**归档补记（2026-12-10 15:51 CST，EAAGP Ops Agent）**：新增 `node/` Human 转达证据（5 个文件 + `README.md` + `SHA256SUMS`）与 `post/probe-requestids.txt`；补 D-5 展开（§12）、W-6 复核项（§10.4）、`T_switch`/N6 复核（§11.1）；证据目录重封 85 项。**本次只写证据文本、只执行只读 SQL，未部署、未改任何配置或数据库状态。**

---

## 15. 签署（留空，不代签）

```
B-1 部署窗口 B-1-DEPLOY-20261208-01（2026-12-10）
结果：B-1 部署与切换完成；T_switch=2026-12-10T07:31:33Z；policy id=18（target=1）；24h 观测自 T_switch 起算

执行人（治理面）：刘国良（00002018） 签名：__________________  时间：____________（CST）
节点侧 Ops（N1–N7）：刘国良（00002018） 签名：__________________  时间：____________（CST）
见证人：黄国庆（00001509）          签名：__________________  时间：____________（CST）
                                   确认：☐ W-1 ☐ W-2 ☐ W-3 ☐ W-4 ☐ W-5 ☐ W-6 ☐ W-7
回滚批准人：Human                   签名：__________________  时间：____________（CST）
QA（独立复算）：E-6 豁免（准入前补） 签名：__________________  时间：____________（CST）
SEC（书面结论）：E-6 豁免（准入前补） 签名：__________________  时间：____________（CST）
```

---

## 16. 后续状态（2026-12-11）：AC7 签认与 AC8 计划

24h 封版后，QA+SEC 代理复核（只读/文档）出具 [AC7-08/09（B-1 侧）签认与 AC8 生产回滚计划](b-1-ac7-ac8-signoff-20261211.md)。本节只登记状态，**不改变本文件任何执行事实、数值与 `NOT RUN`**：

| 项 | 本文件归档时 | 2026-12-11 更新 |
|---|---|---|
| AC7-08/09（B-1 侧） | 待 QA/SEC 正式签 | **`CONDITIONAL`（代理）**：V3/V5/V6/V7 生产负向 4/4 + V9 双分支回归 2/2 符合；C1 运行时身份负向仅 LAB 14/14、生产 `NOT RUN`；AC7-09 在 B-1 路由 `N/A`（≠ PASS） |
| AC8 | 生产回滚未演练 | **计划 `PREPARED`**（R1–R4）；**生产演练仍 `NOT RUN`**；LAB R1 163.83 ms / R3 4.385 s 仅为机械证据 |
| QA/SEC 具名签署 | E-6 豁免（准入前补） | **仍待补**；代理结论不替代 |
| 生产准入 | `NOT ADMITTED` | **仍 `NOT ADMITTED`** |

> 本窗口事实不变：`T_switch=2026-12-10T07:31:33Z`、policy `id=18`（target=1）、节点已切 nodes 路由、24h O1–O8 全 PASS、`AUTHZ_PEP_MODE` 未切、`MARKET_*` 未开；**未触发回滚、未做回滚演练**。
