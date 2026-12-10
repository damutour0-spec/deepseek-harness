# C1 Enforce 正式变更单（`RUNTIME_IDENTITY_MODE=enforce`，2026-12-08）

- 变更编号：**`C1-ENFORCE-20261208-01`**（回滚沿用 `-01-R1`）
- 文档性质：**事后补制的正式变更单（C-5）**。生产变更已于 **2026-12-08 09:31 CST** 执行完毕；本单按 Human 授权补制，用于补齐
  [`c1-b-shadow-observation-signoff.md`](c1-b-shadow-observation-signoff.md) §4 门禁 7 / §5 签核清单 7 与 AC7-01 所缺的变更记录。
- 文档状态：**`DRAFT / PENDING SIGNATURE`（待签署）** — **所有签署栏（执行人/见证人/回滚批准人/Human/QA/SEC）均留空**，未代签、未预填签署时间；正文只记录执行事实，不把"已执行"写成"已签署"。
- 关联：[`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md)（执行记录）、[`sec-qa-c1-enforce-review.md`](sec-qa-c1-enforce-review.md)（独立 QA+SEC 复核，`CONDITIONAL`）、[`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md)（变更包/AC7/AC8）、[`c1-rollback-drill.md`](c1-rollback-drill.md)（非生产 LAB 机械回滚演练）
- 边界：**本单只记录一次已发生的配置变更**；不执行、不回滚、不改生产。**"enforce 生效"不等于"生产准入"**（§9），生产准入仍 **`NOT ADMITTED`**。

> **一句话：2026-12-08 09:31 CST，Ops/刘国良在生产 `deploy-governance-1` 的 `.env.prod` 追加唯一一行 `RUNTIME_IDENTITY_MODE=enforce` 并重建容器；enforce 已生效、15 分钟观测无 5xx/无心跳断档/RIT 续期 PERMIT、回滚备份与脚本就绪但未触发。本单因缺少见证人/Human 签署，仍为待签版本；enforce 生效不改变 C1 验收与生产准入结论。**

---

## 0. 变更摘要

| 项 | 值 |
|---|---|
| 变更编号 / 窗口 ID | `C1-ENFORCE-20261208-01` |
| 变更类型 | 生产配置级安全收紧（runtime identity PEP 模式 `shadow` → `enforce`）；单行 env 追加 + 容器重建 |
| 变更内容 | `/opt/eaagp/deploy/.env.prod` 追加**唯一一行** `RUNTIME_IDENTITY_MODE=enforce` |
| 变更时刻 | **2026-12-08 09:31 CST**（`2026-12-08T01:31:00Z` 开始重建；`01:31:11Z` 容器启动；`01:31:14Z` healthz 200） |
| 受控窗口 | **2026-12-08 09:28–09:49 CST**（`01:28–01:49Z`），单次变更，窗口内无并发发布 |
| 执行人 | **刘国良（`00002018`）**，Ops |
| 见证人 | **黄国庆（`00001509`）** — 指定，**待签署**（未参与执行；签署栏见 §10） |
| 回滚批准人 | **Human**；回滚执行 Ops；复核 QA（[签核清单](c1-b-shadow-observation-signoff.md) §6） |
| Human 授权 | ① 变更前 override：停止 shadow 观测、切 C1 enforce、必须带回滚；② 接受 E1 例外（`62cff52`）；③ **C-5：补制本变更单并指定见证人黄国庆 `00001509`** |
| 主机 / 目录 | `10.0.6.185`（EAAGP）/ `/opt/eaagp/deploy` |
| 对象 | 容器 `deploy-governance-1`；库 `mfg_governance`（`deploy-postgres-1`） |
| 备份 | `/opt/eaagp/deploy/.env.prod.bak-c1-enforce-20261208T012950Z`（46 行 / 2 885 B / mode 600 / sha `35f68ed1…e91d6d`） |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` — **未变**（未重建镜像） |
| 迁移 | **70 → 70**（`applied=0 skipped=70 total=70`），**未执行任何迁移** |
| 结果 | **已执行 / enforce 已生效 / 未触发回滚**；15 分钟观测全 `PASS` |
| 签署状态 | 执行人：**已执行（事实记录，签署栏待签）**；**见证人：待签署**；**Human：待签署**；QA/SEC 具名签署仍缺（见 §8 E4） |
| 生产准入 | **`NOT ADMITTED`（不变）** — 见 §9 |

---

## 1. 变更范围与边界

### 1.1 变什么

| 对象 | 变更前 | 变更后 | 是否本单范围 |
|---|---|---|---|
| `.env.prod` | 46 行 / 2 885 B；无 `RUNTIME_IDENTITY_MODE` | 47 行 / 2 915 B；**仅新增一行** `RUNTIME_IDENTITY_MODE=enforce` | **是（唯一写入）** |
| 容器 env | `<unset>` → 代码默认 `shadow` | `RUNTIME_IDENTITY_MODE=enforce` | 是（随重建生效） |
| 容器 | `deploy-governance-1` 重建 | `running`、`RestartCount=0` | 是（重建动作） |
| 镜像 | `sha256:055be0b3…4ac46` | **同左，未变** | 否 |
| DB schema / 迁移 | 70 | **70**，无新增迁移 | 否 |
| 其他开关 | `AUTH_DISABLED=false`；`MARKET_*`/`KNOWLEDGE_RELEVANCE_*`/`AUTHZ_PEP_*`/`RUNTIME_IDENTITY_LEGACY_JWT`/`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 均未设 | **全部不变** | 否 |

### 1.2 明确不改（本单硬边界）

- 不改 `AUTH_DISABLED`、`RUNTIME_IDENTITY_LEGACY_JWT`、`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE`（不得为兼容而放开 legacy/admin 签发）；
- 不改 `MARKET_*`、`KNOWLEDGE_RELEVANCE_*`、`AUTHZ_PEP_*`（market authz PEP 仍 `shadow`，见 §9 注）；
- 不改 compose（`docker-compose.prod.yml` sha `e9bb19f5…6e38` 未变）、不改镜像、不执行迁移、不改 DB schema；
- 不写业务数据：不新增/删除审批、Grant、Listing、Session，不做节点解登记/吊销；
- 不回滚、不补采 shadow 数据、不追写已封存证据（见 §8 E1）。

### 1.3 角色、授权与签署状态

| 角色 | 具名人 | 职责 | 本单状态 |
|---|---|---|---|
| Human（业务/生产负责人） | Human | 批准窗口/范围/回滚；接受 E1 例外；授权 C-5 补制本单与指定见证人 | **已授权**（变更 override + E1 + C-5）；**本单签署栏待签** |
| 执行人（Ops） | **刘国良（`00002018`）** | 备份、追加、重建、验证、留证 | **已执行**（`2026-12-08 09:31 CST`） |
| 见证人（第二人） | **黄国庆（`00001509`）** | 独立核对 §6 五项确认项、窗口/命令/输出/sha | **指定，待签署（未签署）** |
| 回滚批准人 | **Human** | 触发回滚的最终决定 | 已指定；本窗口**未触发** |
| 回滚责任人（执行） | **刘国良（`00002018`）** | 执行回滚、留证、复跑验证 | 已指定；本窗口**未触发** |
| QA / SEC | 具名 QA 待签；SEC 待签 | 独立复算、安全结论 | **仍缺具名签署**（代理复核见 `sec-qa-c1-enforce-review.md`） |

> **双人规则**：操作人 + 见证人；见证人对 §6 五项逐项确认后方可签署。**本文件不代签、不预填"已确认"**；执行侧的"已验证"只是证据，不等同见证人确认。
> **职责分离**：见证人核对不替代 QA 独立复算与 SEC 书面结论；黄国庆同时为签核清单中的 QA 角色时，仍须按 QA 程序另行出具独立复算（`sec-qa-c1-enforce-review.md` §1.2 / §7 C-5）。

---

## 2. 变更前基线（`2026-12-08T01:28:52Z`，只读）

| # | 项 | 值 |
|---|---|---|
| 1 | `RUNTIME_IDENTITY_MODE` | `.env.prod` 0 行 / 容器 `<unset>` → **代码默认 shadow** |
| 2 | `.env.prod` | sha256 `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d`；46 行；2 885 B；mode **600**；mtime `2026-12-04 12:01:54.348 +08` |
| 3 | 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`；built `2026-12-04T01:51:04+08` |
| 4 | 容器 | `running`、`RestartCount=0`、started `2026-12-04T04:02:04.571Z` |
| 5 | healthz | 200 ×3（0.0038–0.0052 s） |
| 6 | 迁移 | **70**；最新 `migration-v64-p1-tenant-config.sql`（`2026-12-02T05:59:46Z`） |
| 7 | 节点 / 实例 | `node.win.1` `registered`/`enrolled`/epoch 1，`last_seen` 年龄 1 s；`dsh.win.1` `ready`、`0.2.2-rc.1`、`accept_new_tasks=true` |
| 8 | RIT（最近签发） | `2026-12-08T01:08:48.280Z`、`PERMIT`、`exp 01:38:48Z`、TTL 1 800 s；24 h 签发 51、非 `PERMIT` 0；7 天失败 0 |
| 9 | HTTP（1 h） | 8 174 行；`statusCode` 5xx **0**、4xx `401=2`（仅 Ops 探测） |
| 10 | 审计 / 授权 | `runtime_audit_event` DENY 1 h 0；`authorization_decisions` 1 h 240 DENY / 0 PERMIT，全 `NO_ROLE_ASSIGNMENT`（既有 **B-1**） |
| 11 | shadow 观测窗口 | C1-B T0 `2026-12-07T03:00:00Z`；快照 `T00 + H01…H22`，末条 `2026-12-08T01:05:08Z`；覆盖 **22 h 05 m 08 s = 92.0%**（缺 H23/H24 → 例外 E1） |

备份（`2026-12-08T01:29:50Z`，追加前）：`cp -p .env.prod .env.prod.bak-c1-enforce-20261208T012950Z`
→ sha 与源一致、`cmp` 逐字节一致、46 行、mode 600（`pre/01-backup-and-rit.txt`）。

---

## 3. 变更动作与时间线

> 时间以服务器 UTC 为准，括号内为 **CST（UTC+8，Asia/Shanghai）**；"CST"在本单中一律指中国标准时间，不是美国中部时间。

| # | UTC | CST | 动作 | 结果 |
|---|---|---|---|---|
| 0 | `01:28:52` | `09:28:52` | 变更前只读基线 | 模式 `<unset>`/shadow；记录 sha/镜像/健康/迁移/节点/RIT |
| 1 | `01:29:50` | `09:29:50` | 备份 `.env.prod` | `cp -p` → `.env.prod.bak-c1-enforce-20261208T012950Z`；`cmp` 一致 |
| 2 | **`01:30:49`** | **`09:30:49`** | **追加一行**：`RUNTIME_IDENTITY_MODE=enforce\n` | 46→47 行；sha `35f68ed1…`→`b64e2353…`；`grep -c`=1；CRLF=0 |
| 3 | **`01:31:00`** | **`09:31:00`** | `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance` | `Recreate / Recreated / Starting / Started`；compose exit 0 |
| 4 | `01:31:11.94` | `09:31:11.94` | 容器启动 | `running`；`RestartCount=0`；`[migrate] applied=0 skipped=70 total=70` |
| 5 | **`01:31:14`** | **`09:31:14`** | healthz 200（距 compose 开始约 **14 s**） | 启动断言无错误 |
| 6 | `01:31:48` → `01:48:10` | `09:31:48`→`09:48:10` | 15 分钟观测：16 次 1 分钟检查 + S00–S03 四次快照 | 全部 `OK/PASS` |
| 7 | `01:48:25–42` | `09:48:25–42` | 终态核验 | healthz 200 ×5；心跳/RIT/5xx/审计/副作用逐项 |
| 8 | `01:49:51` | `09:49:51` | 证据封存（`README.md` + `SHA256SUMS`） | `/opt/eaagp/evidence/c1-enforce/` |

---

## 4. 变更前后 sha 与 append-only 证明

### 4.1 前后指纹

| 项 | 变更前 | 变更后 |
|---|---|---|
| `.env.prod` sha256 | `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` | `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688` |
| 行数 / 字节 | 46 / 2 885 | 47 / 2 915 |
| mode / CRLF | 600 / 0 | 600 / 0 |
| `grep -c '^RUNTIME_IDENTITY_MODE='` | 0 | **1**（值 `enforce`） |
| 备份文件 | `35f68ed1…e91d6d`（= 变更前） | 同左（未被改写） |

### 4.2 append-only 证明（三重，可独立复现）

1. **执行侧 only-added-line diff**：`diff` 仅 `+RUNTIME_IDENTITY_MODE=enforce`；`ONLY_ADDED_LINE=true` / `APPEND_CHECK=PASS`（`pre/03-env-append.txt`）。
2. **删除该行后逐字节等于备份**（独立复核复现，不依赖执行人自述）：
   ```bash
   cd /opt/eaagp/deploy
   grep -v '^RUNTIME_IDENTITY_MODE=' .env.prod | sha256sum
   # 期望 = 35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d
   sha256sum .env.prod.bak-c1-enforce-20261208T012950Z
   # 期望同上；两者相同 → 现有文件 = 备份 + 恰好一行
   ```
3. **结构性检查**：行数 46→47（+1）、字节 2 885→2 915（+30 = `RUNTIME_IDENTITY_MODE=enforce\n` 的字节数）、`grep -c` = 1、CRLF = 0、文件仍以 LF 结尾（无空行/无 CRLF）。
   > 复核报告 `sec-qa-c1-enforce-review.md` §2.1 已独立执行第 2 项并记录 "append-only 独立成立"。

### 4.3 生效证明（三重一致）

```bash
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE          # enforce
docker exec -w /app deploy-governance-1 node --input-type=module -e \
  'const m=await import("/app/dist/runtime-identity/pep.js");console.log(m.runtimeIdentityMode(process.env))'
# enforce
docker exec deploy-governance-1 test -s /app/dist/runtime-identity/audience-registry.js && echo G1B_CODE=yes
```

- 容器 env = `enforce`；容器内进程解析 `runtimeIdentityMode()` = `enforce`；G1-B 代码（`audience-registry.js`，15 799 B）存在。
- **注意**：`runtimeIdentityMode()` 对非法值/空串会**回退 `shadow`**（`pep.ts:63-67`），因此仅凭"配置过"不足以证明生效；本单以 `printenv` + 进程内解析双重核对。

---

## 5. 健康与运行态验证（15 分钟观测）

| 快照 | UTC | healthz | 模式 | 节点/实例 | 心跳 max gap | RIT 签发/失败 | 5xx | resolve | 判定 |
|---|---|---|---|---|---|---|---|---|---|
| S00 | `01:31:48` | 200 | enforce | registered/ready | 15 s | 0/0 | 0 | 401 | PASS |
| S01 | `01:37:36` | 200 | enforce | registered/ready | 15 s | 0/0 | 0 | 401 | PASS |
| S02 | `01:42:49` | 200 | enforce | registered/ready | 15 s | **1**/0 | 0 | 401 | PASS |
| S03 | `01:48:03` | 200 | enforce | registered/ready | 15 s | 1/0 | 0 | 401 | PASS |

终态核验（`01:48:25–42Z`）：

| 指标 | 结果 |
|---|---|
| 容器 / 镜像 | `running`、`RestartCount=0`、镜像 `055be0b3…` 未变（与 §2 相同） |
| healthz | 200 ×5（0.0033–0.0042 s）；变更后 14 s 内恢复 200 |
| 迁移 | 70；`applied=0 skipped=70`；无新迁移 |
| 节点心跳 | `node.win.1` `last_seen` 年龄 13 s；`dsh.win.1` `ready`、心跳年龄 13 s；变更后 **105 次**（单动作类型口径；独立复核按 node+instance 合计为 **298**）、max gap **15 s**（复核 15.007 s）、`>300 s` **0** |
| RIT | 变更后 1 次续期 `PERMIT`（`01:37:48.747Z`，`exp 02:07:48Z`，TTL 1799 s，旧 token 到期前 60 s）；`audience=eaagp-gateway`、`scope=qms.tool.invoke,mkt.session.read`；失败 **0**；72 h 非 `PERMIT` **0** |
| 5xx | **0**；`level=50/40` **0** |
| 4xx | 变更后 401 共 24 条，**全部为 Ops 无凭据探测**（20×`POST /api/v1/runtime/resolve` + 4×`GET /api/v1/runtime/identity/keys`，`remote=172.18.0.5`）；无业务 401/403/409。复核另产生 2 条同类探测（合计 26） |
| 审计 | `runtime_audit_event` 变更后 299 条，全 `PERMIT`、`DENY` 0；无 `shadowFolded` / `AUDIENCE_MISMATCH` / `RUNTIME_IDENTITY_REQUIRED` 行 |
| 业务副作用 | `market_grant` 19 / `market_listing` 17 / `approvals` 33 / `approval_decisions` 34 / `market_session` 72 / `tenant_config` 1 — 均未变 |
| `/runtime/resolve` 无凭据 | 401 `{"error":"unauthorized"}`（全局门，先于路由 PEP；与 mode 无关） |

> **口径说明（O-2）**：执行记录的"105 次"为**单动作类型**口径，独立复核的 298 为 **node + instance 合计**；二者同频，不是矛盾。后续签核引用时须标注口径。

---

## 6. 见证人确认项（**待黄国庆 `00001509` 逐项确认并签署**）

> 见证人应独立核对下列 5 项（可自行执行只读命令，命令见 §11），确认后在"见证人确认"栏勾选并签署；**本单不代填**。
> 执行侧证据与独立复核结论仅作为核对输入，不替代见证人本人确认。

| # | 确认项 | 期望 / 判据 | 执行侧证据 | 见证人确认 |
|---|---|---|---|---|
| W-1 | **enforce 生效** | 容器 `printenv RUNTIME_IDENTITY_MODE` = `enforce`；容器内 `runtimeIdentityMode()` = `enforce`；`.env.prod` 中该键恰好 1 行且值为 `enforce` | §4.3；`runtime/00-rebuild.txt`、`post/01-runtime-mode.txt` | ☐ 待确认　签名：______　时间：______ |
| W-2 | **healthz** | `GET /healthz` = 200；容器 `running`、`RestartCount=0`；无启动断言失败 | §3 第 5 行、§5 终态；`runtime/00-rebuild.txt` | ☐ 待确认　签名：______　时间：______ |
| W-3 | **节点心跳 / RIT** | `node.win.1` `registered`、`dsh.win.1` `ready`；心跳无 >5 min 断档（`>300 s` = 0）；变更后 RIT 至少 1 次 `PERMIT`、失败 0 | §5；`post/00-final-verify.txt` | ☐ 待确认　签名：______　时间：______ |
| W-4 | **无 5xx** | 变更后 `docker logs` 中 `statusCode` 5xx = **0**；`level=50/40` = 0；无未解释 4xx（401 仅探测） | §5；`post/00-final-verify.txt` | ☐ 待确认　签名：______　时间：______ |
| W-5 | **回滚备份就绪** | 备份文件存在、sha = `35f68ed1…e91d6d`、46 行、mode 600；`cmp` 与变更前一致；`rollback.sh` `bash -n` 通过；R1 步骤与 §7 一致 | §7；`pre/01-backup-and-rit.txt`、`runtime/rollback.sh` | ☐ 待确认　签名：______　时间：______ |

**见证人声明（待签署，勿预填）**：

```
本人 黄国庆（00001509）以第二人身份见证上述变更，已逐项独立核对 W-1…W-5：
☐ 全部符合　☐ 存在差异（差异说明：________________________________）
见证人签名：____________________　　签署时间：___________（CST）
```

---

## 7. 回滚方案（R1，**未触发**，已就绪）

- **触发条件（任一）**：healthz ≠ 200；节点心跳中断 >5 min；RIT 续期失败/过期；出现未解释 5xx；审计存储 503 持续；发现本窗口之外的 `.env.prod` 变更；Human/值班 Ops 判定业务不可接受。
- **本窗口均未发生**，故未执行回滚。

### 7.1 R1 步骤（生产，回滚时执行）

```bash
cd /opt/eaagp/deploy
# 1) 回滚前留证
sha256sum .env.prod; wc -l < .env.prod
# 2) 逐字节恢复（删除含 enforce 的整文件，恢复备份）
cp -p .env.prod.bak-c1-enforce-20261208T012950Z .env.prod
sha256sum .env.prod            # 必须 = 35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d
cmp -s .env.prod .env.prod.bak-c1-enforce-20261208T012950Z && echo BYTE_IDENTICAL=true
# 3) 重建 governance（不改 DB、不改 compose、不换镜像）
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps governance
# 4) 生效核对
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE || echo 'RUNTIME_IDENTITY_MODE=<unset>'
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
```

- 回滚后期望：`.env.prod` sha = 基线；容器 `running`/restart 0；`printenv` 为空（代码默认 `shadow`）；healthz 200；无 DB 回滚（C1 无迁移）。
- 回滚脚本：`/opt/eaagp/evidence/c1-enforce/runtime/rollback.sh`（sha `b87fdc67…`，`bash -n` 通过；**未在生产执行**）。
- **禁止**：R5（`RUNTIME_IDENTITY_LEGACY_JWT=allow`）降级、R6 删除审计/审批数据、用全库 dump 恢复来回滚 C1。

### 7.2 演练状态（必须分开写）

| 项 | 状态 |
|---|---|
| 生产回滚（`.env.prod` 文件级 `cp` + `cmp`） | **NOT RUN**（仅备份与脚本就绪 + 语法校验） |
| 非生产 LAB 机械回滚（enforce → shadow） | 已另行产出 `c1-rollback-drill.md`：enforce 4.21 s、回滚 4.49 s、env/镜像/迁移/DB 容器回到基线；**不连接生产、不改生产 `.env.prod`** |
| AC8-06 完整行为矩阵、恢复后 5 分钟错误率 | **NOT RUN** |
| 结论 | **AC8 未通过**；LAB 演练只证明"机械动作可回滚"，不构成生产回滚验收 |

---

## 8. 例外 E1–E5（**E1 = Human accepted**）

| # | 例外 | 事实 | 处置 / 签署状态 |
|---|---|---|---|
| **E1** | **shadow 观测仅 22 h 05 m（92.0%）** | 24 h 应至 `2026-12-08T03:00:00Z`；实际末条 `H22` `2026-12-08T01:05:08Z`，缺 H23/H24；Manager 已停观测调度 | **Human 于 2026-12-08 明确接受为例外 / override（`62cff52`）**：不补 2 h shadow、不回滚 shadow、`H23E` 不计入窗口（该文件复核期间被并发补写，已移除并登记 `INCIDENT-20261208-H23E.md`）。**该接受只关闭"24 h 连续"这一项，不得改写成"24 h 观测完成"** |
| **E2** | **C 类指标 N/A** | 无业务流量/可比基线：`tool_invocations` 24 h 0、`market_session`/`market_lease` 24 h 新建 0、`/runtime/resolve` 决策 0、业务 4xx 0 | 记 **N/A，不记 PASS**；后续签核须保持 N/A |
| **E3** | **B-1 未修（既有）** | `mkt.session.list` / `NO_ROLE_ASSIGNMENT` 自 `2026-11-19` 持续；变更后 98 条 DENY 全同原因，`pepMode=shadow`（market authz PEP，非本 C1 PEP）；该路由**不经** runtime identity PEP | **非本次回归**；与 enforce 无因果关系。**未闭环**：需 Architect + SEC 定性；不得写成"已修复/已接受风险" |
| **E4** | **QA/SEC 未签、生产回滚未演练、变更单此前缺失** | 签核清单 4（生产回滚演练）、5（具名 QA/SEC）、7（变更单签署）未完成；1 已由 Human 接受例外；5 仅有独立 Agent 代理复核 | 本单补齐"变更单"部分（**仅 PARTIAL：见证人/Human 待签**）；**E4 其余项仍需补证** — 不因本单存在而关闭 |
| **E5** | **Human 授权 override** | 指令直接要求"停止观测、切 C1 enforce、必须带回滚"；执行人 Ops/刘国良 | 这是对[签核清单](c1-b-shadow-observation-signoff.md) §4 放行门禁 1–6 的**显式豁免**，**不等于门禁已满足**；风险由 Human 接受并记录在案 |

> A1「27.18 h 离线 FAIL」历史记录保持原样，未修改、未重算；本单结论仅覆盖 enforce 切换后的运行态。

---

## 9. **"enforce 生效" ≠ "生产准入"**

| 维度 | **enforce 已生效（本单确认）** | **生产准入（本单不确认）** |
|---|---|---|
| 含义 | 一个进程级开关已在生产容器内为 `enforce`，且 15 分钟运行态无回归 | 系统获准承载生产业务并对外承诺 SLA/合规 |
| 证据 | `.env.prod` + 容器 env + 进程内 `runtimeIdentityMode()` 三重一致；healthz/心跳/RIT/5xx/审计/副作用 | 需 AC7 **全绿** + AC8 **演练通过** + 24 h 观测 + B-1 定性 + 具名 QA/SEC + 本单签署 + Human Go-Live |
| 结论 | **成立** | **`NOT ADMITTED`（不变）** |

**本单不改变以下事实（NC 系列，禁止合并表述）**：

- **NC-1**：`enforce` 只覆盖 **runtime identity PEP**；market authz PEP（`AUTHZ_PEP_MODE` 未设）仍 `shadow`，`authorization_decisions.environment.pepMode=shadow` 是**另一个 PEP**，不能读成"C1 未生效"（复核 O-3）。
- **NC-2**：AC7 仍 **NOT PASS**。复核结论为 PASS 7 / PARTIAL 1 / NOT RUN 2 / NOT VERIFIED 1 / 未满足 1；本单补制后 **AC7-01 由"未满足"变为"PARTIAL（签署待补）"**，其余不变：AC7-07 PARTIAL（QMS/gateway 24 h 调用 0）、AC7-08/09 **NOT RUN**、AC7-11 **NOT VERIFIED**。
- **NC-3**：AC8 仍 **NOT PASS**（生产回滚未演练、行为矩阵未测、5 分钟错误率未测）。
- **NC-4**：E2 为 **N/A**、E3 为**未定性既有残余**；生产 24 h 内 `/runtime/resolve` 业务流量为 **0**，enforce 的**负向拒绝行为尚未被真实流量验证**。
- **NC-5**：本单为**待签版本**；见证人/Human/具名 QA/SEC 未签，**不构成 C1 验收通过或 Go-Live 批准**。

---

## 10. 签署（**留空，待签；起草人不代签**）

```
C1 Enforce 变更单 C1-ENFORCE-20261208-01

执行人：刘国良（00002018）        签名：__________________  时间：____________（CST）
见证人：黄国庆（00001509）        签名：__________________  时间：____________（CST）
                                  确认：☐ W-1 ☐ W-2 ☐ W-3 ☐ W-4 ☐ W-5
回滚批准人：Human                 签名：__________________  时间：____________（CST）

Human（授权 C-5 补制本单 + 接受 E1 例外 + override 变更）：
                                  签名：__________________  时间：____________（CST）
QA（独立复算，签核清单 5）：      签名：__________________  时间：____________（CST）
SEC（书面允许 enforce）：         签名：__________________  时间：____________（CST）

起草：EAAGP Manager/Ops Agent（依 Human C-5 授权），2026-12-08
状态：DRAFT / PENDING SIGNATURE — 见证人与 Human 未签，本单不生效为"已签署变更单"
```

> 服务器封存件 `/opt/eaagp/evidence/c1-enforce/README.md` 是 `01:49:51Z` 的**执行记录封存快照**，按"证据不追写"原则不含本单；本单作为**独立文件**入库（见 `git log`），避免"执行记录与封存件不同 sha"被误读。

---

## 11. 复现命令（只读；不打印密钥）

```bash
ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185
cd /opt/eaagp/deploy

# W-1 模式三重一致
sha256sum .env.prod                                   # b64e2353…efb688
wc -l < .env.prod                                     # 47
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod           # 1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE            # enforce
docker exec -w /app deploy-governance-1 node --input-type=module -e \
  'const m=await import("/app/dist/runtime-identity/pep.js");console.log(m.runtimeIdentityMode(process.env))'

# append-only（删除该行后应等于备份）
grep -v '^RUNTIME_IDENTITY_MODE=' .env.prod | sha256sum   # 35f68ed1…e91d6d
sha256sum .env.prod.bak-c1-enforce-20261208T012950Z       # 同上

# W-2 healthz / 容器
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz   # 200
docker inspect -f '{{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1

# W-3 节点 / 心跳间隔（自 01:31:00Z）
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c \
  "select id,status,coalesce(extract(epoch from now()-last_seen)::int,-1) from node where id='node.win.1'"
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c "
with h as (select occurred_at from runtime_audit_event
           where occurred_at>='2026-12-08T01:31:00Z' and reason_code='HEARTBEAT_ACCEPTED')
select count(*), max(gap), count(*) filter (where gap>300)
from (select extract(epoch from occurred_at-lag(occurred_at) over (order by occurred_at)) gap from h) g"
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c \
  "select outcome,reason_code,count(*) from runtime_audit_event where occurred_at>='2026-12-08T01:31:00Z' group by 1,2"

# W-4 无 5xx
docker logs --since 2026-12-08T01:31:00Z deploy-governance-1 2>&1 | grep -c '"statusCode":5'   # 0

# W-5 回滚备份 / 脚本
sha256sum .env.prod.bak-c1-enforce-20261208T012950Z
bash -n /opt/eaagp/evidence/c1-enforce/runtime/rollback.sh && echo syntax_ok
```

---

## 12. 证据索引

| 证据 | 位置 |
|---|---|
| 执行记录（含逐项数值） | [`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md) |
| 独立 QA+SEC 复核（`CONDITIONAL`） | [`sec-qa-c1-enforce-review.md`](sec-qa-c1-enforce-review.md) |
| 变更包 / AC7 / AC8 / 回滚设计 | [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) |
| 签核清单 / 门禁 1–7 | [`c1-b-shadow-observation-signoff.md`](c1-b-shadow-observation-signoff.md) |
| 非生产 LAB 回滚演练 | [`c1-rollback-drill.md`](c1-rollback-drill.md) |
| 服务器证据包（23 文件，manifest 22 条 `sha256sum -c` 全 OK） | `/opt/eaagp/evidence/c1-enforce/`（`pre/`、`runtime/`、`post/`、`README.md`、`SHA256SUMS`） |
| 关键证据文件 | `pre/03-env-append.txt`（append-only）、`runtime/00-rebuild.txt`（重建/健康）、`post/00-final-verify.txt`（终态）、`post/01-runtime-mode.txt`（进程内模式）、`runtime/rollback.sh`（R1 脚本） |

---

## 13. 本单变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| v0.1-draft | 2026-12-08 | 首版：依 Human C-5 授权事后补制；记录变更内容/时间/窗口/备份/镜像/迁移/健康、前后 sha 与 append-only、见证人五项确认（待签）、R1 回滚、E1–E5、enforce≠准入边界；**见证人与 Human 签署栏留空** |
