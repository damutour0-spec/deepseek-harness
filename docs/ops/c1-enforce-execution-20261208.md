# C1 Enforce 执行记录（`RUNTIME_IDENTITY_MODE=enforce`，2026-12-08）

- 授权：**Human 明确授权**「停止观测、切 C1 enforce」，要求**必须带回滚**；执行人 **Ops / 刘国良（00002018）**
- 窗口：`2026-12-08T09:28–09:49 +08`（`2026-12-08T01:28–01:49Z`），受控窗口，单次变更
- 对象：生产 `deploy-governance-1`（`10.0.6.185` / `/opt/eaagp/deploy`），库 `mfg_governance`（`deploy-postgres-1`）
- 变更：`.env.prod` 追加**唯一一行** `RUNTIME_IDENTITY_MODE=enforce` → 重建 governance
- 结论：**enforce 已生效且 15 分钟观测通过；未触发回滚**
- 变更单：[`c1-enforce-change-record-20261208.md`](c1-enforce-change-record-20261208.md)（C-5 事后补制；**见证人黄国庆（00001509）与 Human 待签署，未代签**）
- 证据：仓库本文件；服务器 `/opt/eaagp/evidence/c1-enforce/`（含 `SHA256SUMS`）

## 0. 结论摘要

| 项 | 结果 |
|---|---|
| 变更前模式 | `RUNTIME_IDENTITY_MODE` 未设（`.env.prod` 0 行 / 容器 `<unset>`）→ 生效 **shadow** |
| 变更后模式 | 容器 env **`enforce`**；容器内 `runtimeIdentityMode(process.env)` = **`enforce`** |
| `.env.prod` | `35f68ed1…e91d6d`（46 行）→ `b64e2353…fb688`（47 行）；diff 仅 `+RUNTIME_IDENTITY_MODE=enforce`；mode 600 |
| 镜像 | `sha256:055be0b3…4ac46` **未变**（`deploy-governance@sha256:055be0b3…`） |
| 迁移 | **70 → 70**（`applied=0 skipped=70 total=70`），未执行任何迁移 |
| 容器 | running、`RestartCount=0`、started `2026-12-08T01:31:11Z`；healthz 200（距 compose 开始约 14 s） |
| 节点心跳 | `node.win.1=registered`、`dsh.win.1=ready`；变更后 105 次心跳、**最大间隔 15 s、0 次 >300 s** |
| RIT | 变更后 1 次续期 **PERMIT**（`01:37:48.747Z`，`exp 02:07:48Z`，TTL 1799 s，旧 token 到期前 60 s）；失败 **0** |
| `/runtime/resolve` 无凭据 | **401**（`{"error":"unauthorized"}`）；公钥端点匿名 **401**（既有行为） |
| 5xx | **0**（变更后 2 494 行日志，`level=50/40` 均 0） |
| 业务/审批影响 | 四眼/控制台无写入；`AUTHZ_PEP_*`、`MARKET_*`、`KNOWLEDGE_RELEVANCE_*` 未改 |
| 回滚 | **未触发**；R1 脚本与逐字节备份已就绪并语法校验 |

## 1. 变更前基线（`2026-12-08T01:28:52Z`，只读）

| # | 项 | 值 |
|---|---|---|
| 1 | `RUNTIME_IDENTITY_MODE`（`.env.prod` / 容器） | 0 行 / `<unset>` → **shadow** |
| 2 | `.env.prod` | sha256 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`；46 行；2 885 B；mode 600；mtime `2026-12-04 12:01:54.348 +08`（与授权 B 基线逐项一致） |
| 3 | 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`；built `2026-12-04T01:51:04+08` |
| 4 | 容器 | running、restart 0、started `2026-12-04T04:02:04.571Z` |
| 5 | healthz | 200 ×3（0.0038–0.0052 s） |
| 6 | 迁移 | **70**；最新 `migration-v64-p1-tenant-config.sql`（`2026-12-02T05:59:46Z`） |
| 7 | `node.win.1` | `registered` / `enrolled` / epoch 1；`last_seen` 年龄 **1 s**；`dsh.win.1` `ready`、`0.2.2-rc.1`、`accept_new_tasks=true` |
| 8 | 心跳（T0 起） | 8 091 次、最大间隔 **15 s** |
| 9 | RIT 最近签发 | `2026-12-08T01:08:48.280Z`，`PERMIT`，`exp 01:38:48Z`，TTL 1 800 s；24 h 签发 51、非 PERMIT **0**；7 天失败 **0** |
| 10 | HTTP（1 h） | 8 174 行；`statusCode` 5xx **0**、4xx `401=2`（仅本 Agent 探测） |
| 11 | 无凭据 `/runtime/resolve` | **401** `{"error":"unauthorized"}`（全局门，先于路由 PEP） |
| 12 | 审计/授权 | `runtime_audit_event` DENY 1 h **0**；`authorization_decisions` 1 h **240 DENY / 0 PERMIT**，全部 `NO_ROLE_ASSIGNMENT`（既有 **B-1**） |
| 13 | 观测窗口 | C1-B T0 `2026-12-07T03:00:00Z`；快照 H01–H22，末条 `2026-12-08T01:05:08Z`；**实际覆盖 22 h 05 m 08 s** |

备份：`cp -p .env.prod .env.prod.bak-c1-enforce-20261208T012950Z` → sha 与源一致、`cmp` 逐字节一致、46 行、mode 600（`pre/01-backup-and-rit.txt`）。

## 2. 变更动作

1. **追加一行**（`2026-12-08T01:30:49Z`）：`.env.prod` 以 LF 结尾，直接追加 `RUNTIME_IDENTITY_MODE=enforce\n`（无空行、无 CRLF）。
2. **校验**：行数 46→47；sha `35f68ed1…`→`b64e2353…`；`grep -c '^RUNTIME_IDENTITY_MODE='`=1；**only-added-lines diff** 仅 `+RUNTIME_IDENTITY_MODE=enforce`；删除该行后与备份 `cmp` 逐字节一致（`ONLY_ADDED_LINE=true`，`APPEND_CHECK=PASS`）。
3. **重建**（`2026-12-08T01:31:00Z`）：`docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance` → `Recreate / Recreated / Starting / Started`，compose exit 0。
4. **生效**（`01:31:11.94Z` 启动，`01:31:14Z` healthz 200；距 compose 开始约 14 s）：`[migrate] 完成 applied=0 skipped=70 total=70`；无启动断言错误；容器 env `RUNTIME_IDENTITY_MODE=enforce`。
5. **运行期证明**：`/app/dist/runtime-identity/audience-registry.js` 存在（G1-B 代码）；容器内 `import('/app/dist/runtime-identity/pep.js')` 调 `runtimeIdentityMode(process.env)` → **`enforce`**（`post/01-runtime-mode.txt`）。

## 3. 验证（15 分钟，每 5 分钟快照）

窗口 `2026-12-08T01:31:48Z → 01:48:10Z`（16 次 1 分钟检查 + S00–S03 四次快照），全部 `OK/PASS`：

| 快照 | UTC | healthz | 模式 | 节点/实例 | 心跳 max gap | RIT 签发/失败 | 5xx | resolve | 判定 |
|---|---|---|---|---|---|---|---|---|---|
| S00 | 01:31:48 | 200 | enforce | registered/ready | 15 s | 0/0 | 0 | 401 | PASS |
| S01 | 01:37:36 | 200 | enforce | registered/ready | 15 s | 0/0 | 0 | 401 | PASS |
| S02 | 01:42:49 | 200 | enforce | registered/ready | 15 s | **1**/0 | 0 | 401 | PASS |
| S03 | 01:48:03 | 200 | enforce | registered/ready | 15 s | 1/0 | 0 | 401 | PASS |

终态核验（`01:48:25–42Z`）：

- healthz 200 ×5（0.0033–0.0042 s）；容器 running、restart 0、镜像未变。
- `node.win.1` `last_seen` 年龄 13 s；`dsh.win.1` `ready`、心跳年龄 13 s；变更后心跳 105 次、max gap **15 s**、`>300s` **0**。
- RIT 续期 `01:37:48.747Z` `PERMIT`（TTL 1799 s，旧 token `01:38:48` 到期前 60 s）；变更后非 PERMIT **0**。
- HTTP：`200=1217`、`401=24`、其余 4xx **0**、5xx **0**；`level=50/40` **0**。
  - 24 个 401 **全部为本 Agent 的无凭据探测**：20×`POST /api/v1/runtime/resolve`、4×`GET /api/v1/runtime/identity/keys`（经 Caddy，`remote=172.18.0.5`）；**无业务 401/403/409**。
- 审计：`runtime_audit_event` DENY **0** / PERMIT 211；带 `shadowFolded` 的 PEP 审计行 **0**（无被折叠/拒绝的请求）。
- B-1 未变：`authorization_decisions` 69 DENY / 0 PERMIT，reason 全为 `NO_ROLE_ASSIGNMENT`（`mkt.session.list`，不经本 PEP）。
- 迁移仍 70；`.env.prod` 中 `MARKET_*`=0、`KNOWLEDGE_RELEVANCE_*`=0；`AUTH_DISABLED=false`；`RUNTIME_IDENTITY_LEGACY_JWT`/`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 未设。

## 4. 回滚（未触发，已就绪）

- **触发条件**（任一）：healthz≠200、节点心跳中断（>5 min）、RIT 续期失败/过期、出现未解释 5xx。本窗口**均未发生**。
- **R1 方案**：`cp -p .env.prod.bak-c1-enforce-20261208T012950Z .env.prod` → `cmp` 逐字节校验 → `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance` → healthz 200 → `printenv RUNTIME_IDENTITY_MODE` 为空（shadow）。
- 脚本：服务器 `/opt/eaagp/evidence/c1-enforce/runtime/rollback.sh`（`bash -n` 通过；未执行）；备份 sha 与基线一致，恢复后 sha 必为 `35f68ed1…`。
- 无 DB 回滚：C1 不涉及迁移；不删审计/审批/业务数据。

## 5. 例外与偏差（必须在签核中保留）

| # | 例外 | 事实 | 影响/处置 |
|---|---|---|---|
| E1 | **观测仅 22 h（H22）** | 24 h 窗口应至 `2026-12-08T03:00:00Z`；实际最后快照 H22 `01:05:08Z`，覆盖 **22 h 05 m（92.0%）**，缺 H23/H24；Manager 已停观测调度 | **Human 于 2026-12-08 明确接受 E1 例外**：22h shadow + enforce 运行态检测（H23E 不计入 24h 窗口，且已从封存包移除并登记 incident）；不再补 2h shadow |
| E2 | **C 类 N/A** | 401/403 率、会话创建/续租失败率、工具成功率、p95 延迟：无业务流量与可比基线 | 记 **N/A，不记 PASS**；本窗口 4xx 仅 Ops 探测（24×401），无业务 4xx |
| E3 | **B-1 未修** | `mkt.session.list` / `NO_ROLE_ASSIGNMENT` 自 2026-11-19 持续；变更后 69 DENY / 0 PERMIT 仍全部同一原因；该路由**不经过**本 PEP | 切 enforce **未改变**其行为，非本次回归；仍需 Architect+SEC 定性 |
| E4 | **QA/SEC 未签** | 签核清单 4（生产回滚演练）、5（具名 QA/SEC）、7（变更单签署）未完成；1 已由 Human 接受例外；5 仅有独立 Agent 代理复核（[`sec-qa-c1-enforce-review.md`](sec-qa-c1-enforce-review.md)，具名 QA `00001509`/SEC 未签） | Human override 放行；风险由 Human 接受，记录在案。**2026-12-08 补制变更单 [`c1-enforce-change-record-20261208.md`](c1-enforce-change-record-20261208.md)（`PARTIAL`：见证人/Human 待签，未代签）；生产回滚演练、具名 QA/SEC 签署仍缺** |
| E5 | **Human 授权 override** | 指令直接要求「停止观测并切 C1 enforce」，执行人 Ops/刘国良，要求带回滚 | 这是对[观测签核清单](c1-b-shadow-observation-signoff.md) §4 放行门禁 1–6 的**显式豁免**，不等于门禁已满足 |

> A1「27.18 h 离线 FAIL」历史记录保持原样，未修改、未重算；本窗口结论仅覆盖 enforce 切换后的 15 分钟运行态。

## 6. 边界（明确未做）

- 未改 `MARKET_*`、`KNOWLEDGE_RELEVANCE_*`、`AUTHZ_PEP_*`、`RUNTIME_IDENTITY_LEGACY_JWT`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`、`AUTH_DISABLED`。
- 未执行迁移（70→70）、未改 compose、未改镜像、未改 DB schema。
- 未做业务写入：仅 `SELECT`、匿名/无凭据 `POST|GET`、`docker inspect/exec/logs`；唯一写入为 `.env.prod` 一行与容器重建；证据写 `/opt/eaagp/evidence/`。
- 未删除/修改审计、审批、Grant、Session；未做节点解登记/吊销。
- 未做回滚演练（生产回滚脚本已就绪但未运行）；未取得 QA/SEC 签署。

## 7. 证据与复现

服务器 `/opt/eaagp/evidence/c1-enforce/`（`cocomao` 可读，`SHA256SUMS` 可 `sha256sum -c`）：

| 文件 | 内容 |
|---|---|
| `pre/00-baseline.txt` | 变更前完整基线（env/镜像/健康/迁移/节点/RIT/审计/HTTP） |
| `pre/01-backup-and-rit.txt` | `.env.prod` 备份与逐字节校验、RIT 明细 |
| `pre/02-baseline-corrections.txt` | `statusCode` 口径修正、`authorization_decisions` 列名、401 响应头 |
| `pre/03-env-append.txt` | 追加一行前后 sha/行数、only-added-line diff、`ONLY_ADDED_LINE=true` |
| `pre/observation-index.tsv`、`pre/H22.txt` | 22 h 观测窗口末条与索引（自 c1-b-shadow 复制） |
| `runtime/00-rebuild.txt` | compose 重建、healthz 恢复、容器 env、启动日志（已过滤敏感词） |
| `runtime/S00–S03.txt`、`runtime/index.tsv` | 四次 5 分钟快照与索引 |
| `runtime/monitor.tsv` | 16 次 1 分钟检查（healthz/模式/节点年龄/5xx/RIT/判定） |
| `runtime/snapshot.sh`、`watch.sh`、`rollback.sh` | 快照、观测、回滚脚本（只读/回滚，均未含密钥） |
| `post/00-final-verify.txt` | 终态核验（env/镜像/迁移/心跳/RIT/HTTP 分布/4xx 路由） |
| `post/01-runtime-mode.txt` | 容器内 `runtimeIdentityMode(process.env)=enforce`、G1-B 代码存在 |

复现（不打印密钥）：

```bash
cd /opt/eaagp/deploy
sha256sum .env.prod                                  # b64e2353…fb688
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod          # 1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE   # enforce
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # 200
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c \
  "select count(*) from schema_migrations"           # 70
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c \
  "select id,status,last_seen from node where id='node.win.1'"
docker logs --since 2026-12-08T01:31:00Z deploy-governance-1 2>&1 | grep -c '"statusCode":5'   # 0
```

## 8. 后续（建议，不在本窗口）

1. 由 QA 独立复算本包、SEC 出具 enforce 书面结论；把 E1–E5 写入签核备注（或补足 24 h 后再签发）。
2. **见证人黄国庆（00001509）逐项确认并签署变更单 W-1…W-5；Human 签署变更单**（`c1-enforce-change-record-20261208.md` §6/§10）。
3. 继续观察心跳/RIT/5xx（建议至少 24 h），下一节点 RIT 续期 `01:37:48Z + 30 min`。
4. 对 B-1（`mkt.session.list` / `NO_ROLE_ASSIGNMENT`）单独立项定性。
5. 择期做一次**非生产**回滚演练并留证（AC8）；LAB 机械部分已另见 [`c1-rollback-drill.md`](c1-rollback-drill.md)，生产文件级恢复/完整行为矩阵仍 `NOT RUN`。
