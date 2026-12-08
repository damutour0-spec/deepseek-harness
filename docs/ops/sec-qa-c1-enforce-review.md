# C1 Enforce 独立 QA+SEC 复核（`RUNTIME_IDENTITY_MODE=enforce`，2026-12-08）

- 复核类型：**QA 独立复算 + SEC 安全评审（合并、只读）**；不部署、不改配置/数据、不重跑变更、不回滚
- 授权：**Human 明确授权「enforce 后补签」**——即允许在生产变更**已发生**后由独立 Agent 补做复核与签署；本报告是按该授权出具的**事后代理签署**，不等于 Human 签署，也不等于签核清单门禁已满足
- 复核对象：
  - 执行记录 [`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md)——复核时 sha256 `ab1293c4…b1414`（`12148 B`，当时未入库）；**复核期间已入库并于 `62cff52` 更新 E1**，现 sha256 `15dd11128619b55cdd4d4a8f0006ce89a66baeb70377ee7859d49135b7b5a1d3`（`12241 B`，HEAD `62cff52`）
  - 服务器证据 `/opt/eaagp/evidence/c1-enforce/`（**23 文件**；`SHA256SUMS` 22 条 = 22/22 `OK`）。其 `README.md`（sha `ab1293c4…`，`12148 B`）是 `01:49:51Z` 的**封存快照**，与复核时刻的工作区文本**逐字节相同**；其后 Human 接受 E1 的改动只存在于 git（`62cff52`），服务器封存件**按设计不追写**（见 O-8）
- 复核基线：**HEAD `076e710` → 复核期间被移至 `9d698fa` → `62cff52`**；任务书标注的 `ec31392` 是上述提交的祖先，其间的提交均为 C1-B/C1 文档提交，未改变本报告复核对象以外的生产事实
- 复核窗口：`2026-12-08T01:54–02:00Z`（`09:54–10:00 +08`），只读
- 执行人（被复核）：**Ops / 刘国良（`00002018`）**；复核人：**独立 Agent 会话**（未参与执行、未使用执行人身份，见 §1.2）
- 主机/对象：`10.0.6.185`（`EAAGP`）；`deploy-governance-1`、`deploy-postgres-1`；库 `mfg_governance`
- 边界：本报告**不构成生产准入、C1 完整验收（AC7/AC8 全绿）、四眼验收或 Go-Live 批准**；生产准入仍 **`NOT ADMITTED`**

> **一句话结论：`CONDITIONAL`。** `enforce` 确实已生效且**未发现任何回归**（模式、容器、健康、心跳、RIT、5xx、审计、副作用、备份逐项独立复算一致）；E1（22 h）已由 **Human 于 2026-12-08 正式接受为 override**（`62cff52`，不补 2 h、不回滚 shadow），其余 E2–E5 如实保留；但 AC7-08/09 负向矩阵、AC8 回滚演练、B-1 定性与变更单/具名签署仍**未满足或 NOT RUN**。因此：**接受"enforce 已生效"这一事实，拒绝把"C1 验收通过"或"生产准入"写成事实。**

---

## 0. 结论摘要

| # | 复核项 | 独立结论 |
|---|---|---|
| 1 | `RUNTIME_IDENTITY_MODE=enforce`（`.env.prod` / 容器 env / 容器内进程） | **PASS** — 三者均为 `enforce`（§2.1） |
| 2 | `.env.prod` 变更最小性（唯一新增一行） | **PASS（独立复现）** — 从当前文件删除该行后逐字节等于备份（`35f68ed1…e91d6d`） |
| 3 | 回滚备份可用性 | **PASS** — 备份 46 行/2885 B/mode 600/sha 与基线一致；`rollback.sh`（sha `b87fdc67…`）`bash -n` 通过；**未演练** |
| 4 | healthz | **PASS** — 200×3（2.9–6.0 ms）；证据内另有 200×5 |
| 5 | 迁移 | **PASS** — 70→70，未执行迁移（`applied=0 skipped=70`），最新 `migration-v64-p1-tenant-config.sql` |
| 6 | 节点心跳 / 实例状态 | **PASS** — 变更后 298 次（node 149 + instance 149），最大间隔 **15.007 s**，`>300 s` **0** |
| 7 | RIT | **PASS** — 变更后 1 次 `PERMIT`（`01:37:48.747Z`，TTL 1799 s，audience/scope 正确），失败 **0**，72 h 非 `PERMIT` **0** |
| 8 | 5xx / 4xx | **PASS** — 5xx **0**、`level 50/40` **0**；401 全部归因为无凭据探测（24 证据窗口 + 2 本次） |
| 9 | 审计 | **PASS** — `runtime_audit_event` 变更后 299 条全 `PERMIT`、`DENY` 0；无 `AUDIENCE_MISMATCH`/`RUNTIME_IDENTITY_REQUIRED`/`shadowFolded` |
| 10 | 副作用（业务/审批/配置） | **PASS** — grant 19 / listing 17 / approvals 33 / approval_decisions 34 / session 72 / tenant_config 1；`MARKET_*`/`KNOWLEDGE_RELEVANCE_*`/`AUTHZ_PEP_*`/`AUTH_DISABLED` 未变；compose sha 与仓库一致 |
| 11 | E1–E5 例外 | **E1 Human accepted / override**（`62cff52`）；**E2 接受为 N/A、E3 接受为残余但需定性、E4 需补证、E5 接受为授权事实**（§4） |
| 12 | C1 签核清单 1–7 | **1 Human 接受例外（不等于"24 h 完成"）/ 2 部分 / 3 部分 / 4 未满足 / 5 本次补做代理签署 / 6 满足（Human 指令）/ 7 未满足** |
| 13 | AC7（12 项） | **PASS 7 / PARTIAL 1 / NOT RUN 2 / NOT VERIFIED 1 / 未满足 1**（§3.1） |
| 14 | AC8（8 项） | **未演练**；仅备份可复原性与"无迁移"两项已具证据（§3.2） |
| 15 | 本次复核结论 | **`CONDITIONAL`**（§6） |
| 16 | 生产准入 | **`NOT ADMITTED`（不变）** |

---

## 1. 复核范围、独立性与边界

### 1.1 实际执行的只读动作

1. **SSH 只读**：`ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185`；仅 `sha256sum`/`grep`/`stat`/`ls`/`cat`/`find`/`cmp`/`bash -n`/`curl GET|无凭据 POST`/`docker inspect|logs|exec printenv|node -e`。
2. **DB**：`docker exec deploy-postgres-1 psql -U mfg -d mfg_governance`，**全部 `SELECT`**；无 `INSERT/UPDATE/DELETE/DDL`，无 `VACUUM`/`ANALYZE`。
3. **容器内求值**：`docker exec -w /app deploy-governance-1 node --input-type=module -e '…import("/app/dist/runtime-identity/pep.js")…'`，直接读取已部署代码判定模式；**未落任何探针文件**。
4. **证据目录**：`sha256sum -c SHA256SUMS`（22/22 `OK`）、逐文件 `cat`/`grep`、`stat`；未写、未改、未补录。
5. **两个无凭据 HTTP 探测**（不写库、不过路由 PEP）：`POST /api/v1/runtime/resolve {}` → `401 {"error":"unauthorized"}`；`GET /api/v1/runtime/identity/keys` → `401`。**本次自行产生的 401 已在日志口径中单列（§2.8）**。
6. **对账**：服务器 `README.md` 与工作区执行记录做 sha256 逐字节比对；服务器 `docker-compose.prod.yml` 与仓库 `deploy/docker-compose.prod.yml` 做 sha256 比对。

### 1.2 独立性

- 本报告由**独立 Agent 会话**完成，**未参与** 2026-12-08 09:28–09:49（+08）的追加一行、compose 重建、快照采集、脚本编写；**未使用**执行人 `00002018` 的企微/浏览器/会话身份；**未重启/未重建/未改 env**。
- 与执行侧共享的仅是**基础设施访问路径**（部署密钥、`cocomao`、`docker` 组、`mfg` 只读查询），不构成执行角色共享。
- 签核清单 §1.1 的职责分离要求「Ops 不得兼任 QA/SEC」：本 Agent 与被复核执行人**不同会话、不同角色**，分离成立；但**具名人类 QA（黄国庆 `00001509`）与具名 SEC 仍未签署**——这正是 E4 仍为"需补证"的原因，本报告不替代具名签署（§7 C-5）。
- **限制**：无法用密码学方法证明 01:30:49Z 执行追加一行的人就是 `00002018` 本人；该点依赖 Human 指令、执行记录、服务器证据与时间戳链的相互印证。本报告不把"执行人身份"写成超出证据能力的结论。

### 1.3 本次未执行（`NOT RUN` / `NOT VERIFIED`）

1. **未重跑**变更（未再追加、未再重建容器），**未回滚**，**未做回滚演练**。
2. **未执行 AC7-08/09 负向矩阵**（mTLS 无 RIT、错受众、scope 不足、纯 Bearer 跨受众、human JWT、mTLS-only）：需节点侧证书/RIT 夹具与受控请求，本次为只读复核。
3. **未做 AC7-11 四眼/控制台 human SSO 只读访达**（无 SSO 身份）；仅能证明审批/业务表**零写入**（§2.9）。
4. **未取得节点侧日志**（`resident.log` 的 `RIT ready`）：节点机不在本机可读范围，RIT 结论仅来自治理面 `runtime_audit_event`。
5. **未验证** 24 h 连续观测：原始窗口在 `H22` 后中断（§4 E1），且复核期间该数据包被并发写入破坏（§5 H-1）。
6. **未跑代码回归**（`npm test`/`tsc`）：本次是生产证据复核，不是代码测试。

---

## 2. 独立复算（逐项对照执行记录的断言）

> 采集时刻 `2026-12-08T01:54:22Z–01:57:00Z`（变更后约 23–26 分钟）。所有值为本次**自行查询**结果，不引用执行记录的数字。

### 2.1 模式与 `.env.prod`（含 append-only 独立证明）

| 项 | 本次实测 | 与执行记录 |
|---|---|---|
| `.env.prod` sha256 | `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688` | 一致（`b64e2353…fb688`） |
| 行数 / 字节 / mode / mtime | 47 / 2915 / **600** / `2026-12-08T01:30:49.742Z` | 一致 |
| `grep -c '^RUNTIME_IDENTITY_MODE='` | **1**，值 `enforce` | 一致 |
| 备份 `.env.prod.bak-c1-enforce-20261208T012950Z` | 46 行 / 2885 B / mode 600 / sha `35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d` | 一致（=变更前基线） |
| **append-only 独立证明** | 对当前文件执行 `grep -v '^RUNTIME_IDENTITY_MODE=' \| sha256sum` → **`35f68ed1…e91d6d`**，与备份**逐字节相同** | 独立成立（不需信任执行侧 `ONLY_ADDED_LINE=true`） |
| CRLF | 0 | 一致 |
| 容器 env | `RUNTIME_IDENTITY_MODE=enforce`；`AUTH_DISABLED=false`；`RUNTIME_IDENTITY_LEGACY_JWT`/`RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` 空；`MARKET_*`/`KNOWLEDGE_RELEVANCE_*`/`AUTHZ_PEP_*` 各 0 键 | 一致 |
| 容器内进程判定 | `runtimeIdentityMode(process.env)=enforce`；`/app/dist/runtime-identity/audience-registry.js` 存在（15799 B） | 一致（AC7-03 成立） |

**判定：PASS。** 这是本次复核最强的证据——**"只加了一行"不需要信任执行人**，任何人从当前文件与备份即可复现。

### 2.2 容器与镜像

| 项 | 实测 | 执行记录 |
|---|---|---|
| 状态 / 重启 | `running` / `RestartCount=0` | 一致 |
| `StartedAt` / `Created` | `2026-12-08T01:31:11.939706Z` / `01:31:01.162726Z` | 一致 |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`（未变） | 一致 |
| compose | `/opt/eaagp/deploy/docker-compose.prod.yml` sha `e9bb19f5…6e38`，8895 B — **与仓库 `deploy/docker-compose.prod.yml` 完全相同** | 一致（未改 compose） |

### 2.3 健康与迁移

- healthz：**200 ×3**（`0.002889 / 0.003164 / 0.006024 s`）；证据内另有 200 ×5（0.003–0.004 s）。
- 迁移：`schema_migrations` = **70**；最新 `migration-v64-p1-tenant-config.sql`（`2026-12-02T05:59:46Z`）。变更窗口 `applied=0 skipped=70` 与"70→70"一致，**无新迁移**。

### 2.4 节点心跳（变更后窗口）

| 指标 | 实测 |
|---|---|
| 事件 | `runtime.node.heartbeat` **149** + `runtime.instance.heartbeat` **149**（均 `PERMIT/HEARTBEAT_ACCEPTED`） |
| 最大间隔 | **15.007 s** |
| `>300 s` 断档 | **0**；`>60 s` **0** |
| 节点 | `node.win.1` = `registered` / `enrolled` / `revocation_epoch=1` / 证书指纹 `C3:2B:8A…CE:6A` / `last_seen` 年龄 **1 s** |
| 实例 | `dsh.win.1` = `ready`、`0.2.2-rc.1`、`accept_new_tasks=true`、心跳年龄 **1 s** |
| 逐小时 | `00Z` 722、`01Z` 672，非 `PERMIT` **0** |

> **口径说明（非差异）**：执行记录写"变更后 105 次心跳"，其证据 `S03` 同时写 `heartbeat_events_since_change=102`。本次统计 **298 = node 149 + instance 149**；若按**单一动作类型**计，同一时刻约 **149**，与 `S03` 的 102（更早 7 分钟）**同频（≈1 次/10 s/类型）**。两套数字是**计数口径不同**，不是数据矛盾；但建议后续证据显式标注"按类型/合计"（O-2）。

### 2.5 RIT

| 项 | 实测 |
|---|---|
| 变更后签发 | **1 次**：`2026-12-08T01:37:48.747Z` `PERMIT` `RUNTIME_IDENTITY_ISSUED`，`exp 02:07:48Z`、TTL **1799 s**（旧 token 01:38:48 到期前 60 s） |
| audience / kind | `eaagp-gateway` / `node` |
| scope | `["qms.tool.invoke","mkt.session.read"]`（与预期一致） |
| resourceId | `dshres.tenant-a.node.win.1.dsh.win.1` |
| 72 h 非 `PERMIT` | **0**（72 h 共 71 次签发，全 `PERMIT`） |

### 2.6 5xx / 4xx（变更后 `2026-12-08T01:31:00Z` 起）

| 指标 | 实测 |
|---|---|
| 日志行数 | 3 440（执行记录在 `01:48` 时为 2 494，正常增长） |
| `statusCode` | 200 = **1691**、401 = **26**、其余 4xx = **0**、5xx = **0** |
| `level` | 仅 `30`；**`50`/`40` = 0** |
| 26 个 401 归因 | 24 个 = 证据窗口内 Ops 探测（20×`POST /runtime/resolve` + 4×`GET /identity/keys`，`remote=172.18.0.5`）；**2 个 = 本次复核探测**（同两路由）。**业务 401/403/409 = 0** |
| 敏感词 | `RUNTIME_IDENTITY_REQUIRED` / `AUDIENCE_MISMATCH` / `shadowFolded` 日志 **0** |

### 2.7 审计

- `runtime_audit_event`（变更后 299 条）：node 心跳 149 + instance 心跳 149 + RIT 1，**全部 `PERMIT`，`DENY` 0**；72 h 内 `DENY` 亦 **0**。
- 行结构抽样（`runtime.node.heartbeat`）：`runtime_identity=runtime:node:node.win.1`、`reason_code=HEARTBEAT_ACCEPTED`、`details={"capabilityCount":2}`；另五个 actor 字段为空（心跳场景预期）。**无 token/密钥明文**。
- 带 `shadowFolded` 的 PEP 审计行：**0**（无被折叠/拒绝的请求）。

### 2.8 授权决策（B-1 形态）

| 项 | 实测（变更后） |
|---|---|
| 决策 | `DENY` **98**、`PERMIT` **0**，reason 全为 `NO_ROLE_ASSIGNMENT` |
| 维度 | `subject=node.win.1`、`subject_kind=node`、`action=mkt.session.read`、`resource=market:*`、`routeId=mkt.session.list` |
| `environment` | `pepMode=shadow`、`enforced=false`、`runtimeActor=null`（98/98） |
| 历史 | `mkt.session.read` 累计 **54 192** 条、首条 `2026-11-19`、`PERMIT` 269、末次 `PERMIT=2026-12-04T02:56:33Z` |

> **SEC 口径提示（O-3）**：这些行仍写 `pepMode=shadow/enforced=false`，因为该路由走的是 **market authz PEP**（`AUTHZ_PEP_MODE` 未设 → 仍 shadow），**不是** runtime identity gate。C1 的 `enforce` **只覆盖 runtime identity PEP**（`docs/ops/c1-enforce-readiness-package.md` §0-7）。**因此任何"C1 已全局 enforce"的表述都是错的**；审计读表时必须区分两个 PEP，否则会把 `enforced=false` 误读成"enforce 没生效"。

### 2.9 副作用与数据完整性

| 表 | 实测 | 参照（AP-2/基线） |
|---|---|---|
| `market_grant` / `market_listing` | 19 / 17 | 19 / 17（未变） |
| `approvals` / `approval_decisions` | 33 / 34 | 33 / 34（未变） |
| `market_session` | 72（24 h 新建 **0**） | 72（未变） |
| `tenant_config` | 1（`tenant-a/market.subscription.required=true/revision=1`） | 1（未变） |
| `authz_log` | 1 532 | 1 532 量级（长期累积） |
| `tool_invocations`（24 h） | **0** | C 类 N/A 的根据 |

### 2.10 证据包完整性

- `/opt/eaagp/evidence/c1-enforce/`：**23 文件**（`pre` 8 / `runtime` 11 / `post` 2 / `README.md` / `SHA256SUMS`），manifest **22 条**、`sha256sum -c` **22/22 OK**（manifest 自条目除外，与仓库惯例一致）。
- `README.md` sha `ab1293c4…`（`12148 B`）= 复核时刻工作区执行记录同 sha → 封存内容与执行记录一致。**其后 Human 接受 E1 的文本只进了 git（`62cff52`，现 sha `15dd1112…`/`12241 B`）**，服务器封存件按"证据不追写"原则保持 `01:49:51Z` 状态（O-8）。
- 文件 mtime：`S03` `01:48:10Z`、`post/00-final-verify` `01:48:42Z`、`README.md`/`SHA256SUMS` `01:49:51Z` → 证据在窗口结束后 2 分钟内封存，时间线自洽。
- 证据包**不含** `.env.prod` 备份、不含密钥私钥（`grep` 扫描 `password|secret|BEGIN PRIVATE KEY|JWT_SECRET` 无命中，唯一命中是标题文字 "no secrets"）→ **无敏感物泄露**。

---

## 3. AC7 / AC8 逐项

> 判据引自 [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) §4.1/§4.2。

### 3.1 AC7（生产边界，12 项）

| 项 | 要求 | 结论 | 依据/缺口 |
|---|---|---|---|
| C1-AC7-01 | 变更单含窗口/范围/操作人/见证人/回滚责任人 + Human 签署 | **未满足** | 无正式变更单、**无见证人**；只有 Human 指令 + Ops 执行记录（E4/E5） |
| C1-AC7-02 | 变更前基线 | **PASS** | `pre/00-baseline.txt`、`01-backup-and-rit.txt`；本次独立复核一致 |
| C1-AC7-03 | 镜像含 G1-B/G1-OL | **PASS** | `audience-registry.js` 存在（15799 B），无注册表断言错误 |
| C1-AC7-04 | env 最小变更 | **PASS** | append-only 独立复现（§2.1） |
| C1-AC7-05 | 容器生效 | **PASS** | running/restart 0/`printenv=enforce`/`LEGACY_JWT` 空 |
| C1-AC7-06 | 健康 | **PASS** | healthz 200 ×5（证据）+ ×3（本次）；无启动断言/迁移错误 |
| C1-AC7-07 | 正向路径（心跳 200、QMS `tools/call` 200、gateway check 200） | **PARTIAL** | 心跳路径由 298 条 `PERMIT` 审计证明；**QMS/gateway 调用 24 h = 0，未取得 200 证据** |
| C1-AC7-08 | 负向路径（mTLS 无 RIT / 错受众 / scope 不足 / 纯 Bearer / human JWT / 无凭据） | **NOT RUN（仅 1/6）** | 仅验证"无凭据 → 401"；其余 5 类未测 |
| C1-AC7-09 | mTLS-only 拒绝 | **NOT RUN** | 需已登记节点证书 + 无 RIT 的受控请求 |
| C1-AC7-10 | 审计证据（六字段/`reason_code`/`shadowFolded=false`/无明文） | **PASS（抽样）** | `runtime_identity` 有值、`reason_code` 有值、无明文、无 `shadowFolded` 行；`requestIdTag` 未单独核 |
| C1-AC7-11 | 四眼/控制台不受影响（human SSO 只读 200） | **NOT VERIFIED** | 无 SSO 身份；仅证明审批/业务表零写入（19/17/33/34 未变） |
| C1-AC7-12 | 无副作用 | **PASS** | `MARKET_*`/`KNOWLEDGE_RELEVANCE_*`/`AUTH_DISABLED` 未变；迁移 70；`tenant_config` 1 行未变 |

**AC7 合计：PASS 7（-02/-03/-04/-05/-06/-10/-12）/ PARTIAL 1（-07）/ NOT RUN 2（-08、-09）/ NOT VERIFIED 1（-11）/ 未满足 1（-01）。→ 不构成 AC7 PASS。**
按 §4.1 的 PASS 定义（01…12 全部满足），**AC7 = NOT PASS**。

### 3.2 AC8（回滚，8 项）

| 项 | 要求 | 结论 |
|---|---|---|
| C1-AC8-01 | 触发条件（文档 + Human/值班确认） | **PARTIAL** — 文档已写（healthz/心跳/RIT/5xx 四条件）；**无回滚批准人记录** |
| C1-AC8-02 | 回滚前留证 | **N/A（未回滚）** |
| C1-AC8-03 | 恢复 env 逐字节 | **就绪（未演练）** — 备份 sha = 基线；本次已证明"删行 = 备份"等价可复原 |
| C1-AC8-04 | 重建容器 | **未演练（有代理证据）** — 本次变更的重建本身：compose exit 0、→ healthz 200 用 **14 s** |
| C1-AC8-05 | 模式回退为空（shadow） | **未演练** |
| C1-AC8-06 | 行为回退（mTLS 无 RIT 心跳恢复 200） | **NOT RUN** |
| C1-AC8-07 | 无 DB 回退 | **PASS（适用）** — C1 无迁移，70→70；未删表/未改迁移 |
| C1-AC8-08 | 耗时 ≤15 min + 恢复后 5 min 错误率 | **NOT RUN** — `rollback.sh` 轮询上限 180 s，理论可满足；**未计时** |

**AC8 合计：未演练。** 按 §4.2 的 PASS 定义，**AC8 = NOT PASS**。

---

## 4. 例外 E1–E5 逐项判定

| # | 例外 | 本次独立核对 | 判定 |
|---|---|---|---|
| **E1** | 观测仅 **22 h**（末条 `H22` `01:05:08Z`，应至 `03:00:00Z`） | **属实**：`c1-b-shadow/…/hourly/` 为 `T00 + H01…H22` 共 23 条；`T0 03:00:00Z → 01:05:08Z = 22 h 05 m 08 s = 92.0%`；`H23`(02:05)/`H24`(03:05) **不存在**。复核期间曾出现事后补采 `H23E`（`01:57:11Z`）污染封存包（§5 H-1），**已移除并登记 incident**。本次对 `H22` 末点做了**独立抽样复核**：`00:05:08Z–01:05:08Z` 心跳 **718**（=360×2 双类型）、max gap **15.032 s**、RIT **2**、`authz DENY` **240**（`H22` 记 360/15/2/239）→ **`H22` 自述值可复现** | **Human accepted / override（`62cff52`，2026-12-08）** — 不再补 2 h shadow、不回滚 shadow；**该例外不得被改写成"24 h 观测完成"**；原窗口数据不得拼接 |
| **E2** | C 类指标 **N/A** | **属实**：`tool_invocations` 24 h **0**、`market_session`/`market_lease` 24 h **0**、`/runtime/resolve` 决策 **0**、业务 4xx **0** → 确无业务流量与可比基线 | **接受为 N/A** — 执行记录**没有**把它写成 PASS，正确；任何后续签核必须保持 `N/A` |
| **E3** | **B-1 未修**（`mkt.session.list` / `NO_ROLE_ASSIGNMENT`） | **属实且形态一致**：98 条 `DENY` 全同路由/动作/原因，`pepMode=shadow`；历史 54 192 条自 `2026-11-19`，末次 `PERMIT` `2026-12-04T02:56:33Z` → **长期既有，非本次回归**；该路由**不经** runtime identity PEP | **接受为既有残余**（与本次变更无因果关系），**但拒绝闭环** — 仍需 Architect+SEC 定性；不得写成"已修复/已接受风险" |
| **E4** | **QA/SEC 未签**、无回滚演练、无变更单 | **属实**：签核清单 4/5/7 未完成（1 已由 Human 接受例外）；本次仅提供**代理签署**，无具名 QA（`00001509`）/SEC 文书 | **需补证** — 本报告覆盖"独立复算"部分，但**不能**把具名签署与变更单补成"已完成" |
| **E5** | **Human 授权 override** | **属实（以 Human 指令为据）**：执行记录与任务书均记载"停止观测、切 enforce、必须带回滚"；另有 2026-12-08「接受 E1 例外」的书面记录（`62cff52`） | **接受为对"动作"的授权**，**明确不等于**签核清单 §4 门禁已满足；须补变更单（C-5） |

> 按 Human 指示：**E1 记为 Human accepted / override**；**E2–E5 如实保留**（不接受为"已通过"）。E1 的接受**只**关闭"24 h 连续"这一项，不改变事实表述，也不外溢到其他门禁。
---

## 5. 本次新发现（O 系列，非阻断但须入账）

| # | 级别 | 发现 | 影响 / 处置 |
|---|---|---|---|
| **H-1** | **HIGH → 已收口（留残余）** | 复核期间 `2026-12-08T01:57:16+08`，有进程向 `/opt/eaagp/evidence/c1-b-shadow/T0-20261207-1100/hourly/` 写入 `H23E.txt` **并追加 `hourly/index.tsv` 一行**，且未重封 `SHA256SUMS` → 该包出现 **1 条 FAILED**（`./hourly/index.tsv`，期望 `a6f250cd…`，实际 `f2d052b4…`） | **已处置（2026-12-08 `09:59+08`）**：`H23E` 与其 `index.tsv` 行已移除、`index.tsv` 恢复 H22 止；原始破损 manifest 保留为 `SHA256SUMS.original-broken-20261208`；新增 `INCIDENT-20261208-H23E.md` 记录成因/影响/边界，并**重封**当前文件（含 incident 说明），`sha256sum -c` 现 **全 OK**，`H24E` 定时已取消。**残余**：原封存哈希不可复原（原始 manifest 仅存档），故 `H22` 及之前数据的完整性只能由"重封 + incident 说明"背书；本次已用独立抽样复算 `H22` 末点自述值（§4 E1）作为交叉印证 |
| O-1 | ~~MEDIUM（记录）~~ **已解决** | 执行记录 `docs/ops/c1-enforce-execution-20261208.md` 原为 **untracked**，而文档自称"仓库本文件" | **已入库**：`9d698fa`（原始执行证据）+ `62cff52`（Human 接受 E1 的更新）；现工作区 sha `15dd1112…`/`12241 B`，引用链闭合 |
| O-2 | LOW（口径） | 心跳计数"105"为**单一动作类型**口径（`S03=102`），本次合计为 298 | 建议证据表显式标注"按类型/合计"，避免 QA 复算误判为不一致 |
| O-3 | MEDIUM（口径） | `authorization_decisions.environment.pepMode` 仍为 `shadow`/`enforced=false`（market PEP），易被误读为"C1 未生效" | 审计读表须区分 **runtime identity PEP（已 enforce）** 与 **market authz PEP（仍 shadow）**；建议在审计说明中固化该口径 |
| O-4 | LOW（权限） | 证据目录 `drwxrwxr-x cocomao`（775），与 AP-2 案例的 `750` 加固不一致 | 无敏感物（已扫描），仅建议统一为 `750`；**本次未改动** |
| O-5 | INFO（卫生） | `pre/baseline.sh` 会把 401 响应体写入 `/tmp/c1-resolve-body.$$`（临时文件，非密钥） | 无泄露；建议后续脚本改用管道 |
| O-6 | INFO（范围） | 执行记录 §5 已写"15 分钟观测"，但签核清单要求 24 h P0 连续——两者不同量级 | 本报告已在 §6 明确区分"切换有效性"与"验收完整性" |
| O-8 | INFO（封存） | 服务器 `c1-enforce/README.md` 仍是 `01:49:51Z` 的封存件（`ab1293c4…`），不含 `62cff52` 的 E1 接受文本 | 属预期的"证据不追写"；建议以后把 Human 接受/变更记录作为**独立文件**再封存一份，避免"执行记录与封存件不同 sha"被误读为篡改 |

---

## 6. 结论：`CONDITIONAL`，以及两种状态的区别

### 6.1 判定

**`CONDITIONAL`（有条件接受）。**

- **接受**：`RUNTIME_IDENTITY_MODE=enforce` **已经真实生效**，执行动作**最小、可逆、无回归**；在变更后 23–26 分钟的独立复算中，模式/容器/健康/迁移/心跳/RIT/5xx/审计/副作用/备份**全部与执行记录一致**，未发现伪造、漂移或范围外写入。
- **接受（例外）**：**E1（22 h，92.0%）已由 Human 于 2026-12-08 明确接受为 override**（`62cff52`）：不补 2 h shadow、不回滚 shadow、`H23E` 不计入窗口。该接受**只关闭"24 h 连续"这一项门禁**，**不改变**"24 h 观测未完成"这一事实，也不外溢到 AC7/AC8/B-1。
- **拒绝**：把下列任一项写成事实——"C1 验收通过（AC7 PASS）"、"24 h 观测完成"、"回滚已演练"、"QA/SEC 已具名签署"、"生产准入"。这些均**未满足**。
- **理由**：签核清单 7 项中 **4（回滚演练）、7（变更单/见证人）明确未满足**，1 由 Human 接受例外、5 由本次补做代理签署但仍缺具名；AC7 的负向矩阵（-08/-09）与 AC8 全项 **NOT RUN**；B-1 未定性。

### 6.2 "enforce 已生效" ≠ "生产准入"

| 维度 | **enforce 已生效（本报告确认）** | **生产准入（本报告不确认）** |
|---|---|---|
| 含义 | 一个进程级开关已在生产容器内为 `enforce`，且运行态未见回归 | 系统获准承载生产业务并对外承诺 SLA/合规 |
| 证据 | `.env.prod` + 容器 env + 容器内 `runtimeIdentityMode()` 三重一致；healthz/心跳/RIT/5xx/审计/副作用全绿 | 需要 AC7 **全绿** + AC8 **演练通过** + 24 h 观测 + B-1 定性 + 具名 QA/SEC + 变更单 + Human Go-Live |
| 本次结论 | **成立** | **`NOT ADMITTED`（不变）** |
| 易混淆点 | — | ① C1 只覆盖 **runtime identity PEP**，market authz PEP 仍 shadow（O-3）；② 生产 24 h 内 `/runtime/resolve` 业务流量为 **0**，enforce 的**负向拒绝行为尚未被真实流量验证**；③ 无 C 类业务指标（E2 N/A） |

> 换句话说：**开关拨过去了，机器没坏；但这不等于这套门禁被证明"该拒的都会拒"，更不等于可以对外交付。**

---

## 7. 补证条件（关闭 `CONDITIONAL` 所需）

| # | 条件 | 验收方式 | 责任 |
|---|---|---|---|
| **C-1** | **enforce 后 24 h 运行态观察（建议，非阻断）**：以 `2026-12-08T01:31:11Z` 为起点观察 RIT 续期（每 30 min，≥48 次）、心跳连续性、5xx、401/403 分布；如需逐小时证据，写入**新目录**并封 `SHA256SUMS`。**明确：这与 E1 无关**——E1 的 shadow 24 h 已由 Human 接受为例外、不再补 2 h，`H23E` 也**不得**被当作 `H23` | 观察小结（可只出汇总）+ 无新异常 | Ops / QA |
| **C-2** | **回滚演练（非生产）**：AC8-01…08 全项，含 AC8-06 行为回退（mTLS 无 RIT 心跳恢复 200）与 AC8-08 计时（目标 ≤15 min） | 演练日志 + 计时 + 回滚后 `printenv` 为空 + healthz 200 | Ops + QA |
| **C-3** | **负向矩阵**（AC7-08/09）在 LAB 执行：mTLS 无 RIT→401 `RUNTIME_IDENTITY_REQUIRED`；错受众→401 `AUDIENCE_MISMATCH`；scope 不足→403；纯 Bearer 跨受众→401；human JWT→401 `LEGACY_JWT_FORBIDDEN`；mTLS-only→401 | 每用例请求/响应 + 审计行（`shadowFolded=false`） | Architect + QA |
| **C-4** | **B-1 定性**：`mkt.session.list`/`NO_ROLE_ASSIGNMENT` 由 Architect+SEC 出结论（是否应 PERMIT、是否缺角色绑定、是否影响 C1 口径） | 定性文档 + 决策 | Architect + SEC |
| **C-5** | **变更单与具名签署补齐**：窗口 ID、范围（仅 `RUNTIME_IDENTITY_MODE`）、操作人/见证人/回滚批准人、Human 签署；**记录本次 Human override 的原话与时间（含 E1 接受）**；具名 QA（`00001509`）/SEC 签署，或由 Human 书面确认"接受本 Agent 的代理签署" | 变更单 + 签署归档 | Manager + Human + QA/SEC |
| **C-6** | **记录与证据收尾**：执行记录入库 **已完成**（`9d698fa`/`62cff52`）；本复核入库；证据目录权限统一（O-4）；`c1-b-shadow` 已重封并留 `INCIDENT-20261208-H23E.md`（H-1 已收口，残余为原哈希不可复原）；建议将 E1 接受文本单独封存一份（O-8） | git 提交 + 两处 `sha256sum -c` OK | Ops / Manager |
| **C-7** | 若 Human 要求"此刻即可用"，需**单独**出具 Go-Live 决定，且明确 ①C1 只覆盖 runtime identity PEP；②负向路径未在真实流量验证；③C 类 N/A；④E1 为例外接受 | Human 决定 | Human |

**建议的落地顺序**：C-6（收尾证据，已完成大半）→ C-2/C-3（LAB 演练，当前最大缺口）→ C-4（B-1）→ C-5（补单/签署）→ C-1（并行观察）→ 重新签署。**E1 不再列为待补项。**

---

## 8. 复现（不打印密钥）

```bash
# 1) 模式三重一致
ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185
cd /opt/eaagp/deploy
sha256sum .env.prod                                   # b64e2353…efb688
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod           # 1
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE      # enforce
docker exec -w /app deploy-governance-1 node --input-type=module -e \
  'const m=await import("/app/dist/runtime-identity/pep.js");console.log(m.runtimeIdentityMode(process.env))'

# 2) append-only 独立证明（不落文件）
grep -v '^RUNTIME_IDENTITY_MODE=' .env.prod | sha256sum
sha256sum .env.prod.bak-c1-enforce-20261208T012950Z   # 两者必须相同 = 35f68ed1…e91d6d

# 3) 健康 / 迁移 / 节点 / 心跳间隔
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance \
  -c "select count(*) from schema_migrations"
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance \
  -c "select id,status,coalesce(extract(epoch from now()-last_seen)::int,-1) from node where id='node.win.1'"
# 心跳最大间隔（自 01:31:00Z）
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance -c "
with h as (select occurred_at from runtime_audit_event
           where occurred_at>='2026-12-08T01:31:00Z' and reason_code='HEARTBEAT_ACCEPTED')
select count(*), max(gap), count(*) filter (where gap>300)
from (select extract(epoch from occurred_at-lag(occurred_at) over (order by occurred_at)) gap from h) g"

# 4) 5xx / 无凭据 401（后者会自增 401 计数，需在口径中扣除）
docker logs --since 2026-12-08T01:31:00Z deploy-governance-1 2>&1 | grep -c '"statusCode":5'
curl -sS -X POST -H 'content-type: application/json' -d '{}' \
  -w ' http=%{http_code}\n' http://127.0.0.1:8080/api/v1/runtime/resolve

# 5) 证据封存
cd /opt/eaagp/evidence/c1-enforce && sha256sum -c SHA256SUMS | tail -3
bash -n runtime/rollback.sh && echo syntax_ok
```

---

## 9. 签署

```
C1 Enforce 复核结论（事后代理签署）：
窗口：变更 2026-12-08T01:28–01:49Z（+08 09:28–09:49）；本次复核 2026-12-08T01:54–02:00Z
生效性：PASS（mode/容器/healthz/迁移/心跳/RIT/5xx/审计/副作用/备份 逐项独立复算一致）
C1 验收（AC7）：NOT PASS（PASS 7 / PARTIAL 1 / NOT RUN 2 / NOT VERIFIED 1 / 未满足 1）
C1 回滚（AC8）：NOT PASS（未演练）
E1–E5：E1 Human accepted / override（62cff52，不补 2h、不回滚 shadow、H23E 不计入）；E2 接受为 N/A；
        E3 接受为既有残余、需定性；E4 需补证；E5 接受为授权事实
结论：CONDITIONAL — 接受"enforce 已生效"；拒绝"C1 验收通过""24h 观测完成""生产准入"
生产准入：NOT ADMITTED（不变）
建议：按 §7 C-1…C-7 补证（当前最大缺口 C-2 回滚演练、C-3 负向矩阵、C-4 B-1）后重新签署
签署：QA+SEC 独立 Agent（代理；具名 QA 黄国庆 00001509 / SEC 仍待签）
Human：本轮授权为"enforce 后补签"并已接受 E1 例外；Go-Live 需单独决定
```

---

## 10. 复核证据留痕

- 本次复核产生的命令与原始输出仅留在工作区临时目录 `.tmp/c1-review/`（`probe1..probe5.sh` 与 `*.out.txt`，**未提交**），可复现 §8。
- 本报告不修改执行记录，不改生产任何对象；对服务器只做读取与两个无凭据探测。
- 入库：本报告与 `docs/ops/README.md` 索引行已提交（commit `b2b31f9`）；**未 push**——复核时分支 `docs/d-h-erp-ssh-rotation-runbook` 相对 `origin` **ahead 10 / behind 4**，push 需先合并远端 4 个提交，超出只读复核范围，留给 Manager 处理。
- 相关：[`c1-enforce-execution-20261208.md`](c1-enforce-execution-20261208.md)、[`c1-b-shadow-observation-signoff.md`](c1-b-shadow-observation-signoff.md)、[`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md)、[`c1-b-t0-baseline-20261207.md`](c1-b-t0-baseline-20261207.md)、[`c1-b-c-traffic-fixture-plan.md`](c1-b-c-traffic-fixture-plan.md)、[`d2-rit-enforce-staged-plan.md`](d2-rit-enforce-staged-plan.md)
