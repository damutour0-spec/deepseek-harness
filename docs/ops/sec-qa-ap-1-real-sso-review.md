# SEC+QA 独立复核：AP-1 真人 SSO 403 补证（`f5dc1b5`）

- 复核类型：SEC + QA **只读独立复核**（不部署、不改代码/配置/数据、不执行 AP-2/C1）
- 授权：本任务为 AP-1 证据的只读复核；不构成部署、配置变更、业务写入或生产准入授权
- 复核对象：[`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)（commit `f5dc1b5`，2026-12-03）
- 服务器证据：`/opt/eaagp/evidence/ap1-real-sso-20261203/`（生产 `10.0.6.185`；`deploy-governance-1`，镜像 `sha256:48684e18…`）
- 复核时间：2026-12-03 10:20–10:30 CST（`2026-12-03T02:20Z`–`02:30Z`）
- 复核方法：文档逐条核对 → 服务器证据 7 文件大小/sha256/内容 → 生产 DB 只读 `SELECT` → 容器/镜像/env 只读 → 部署 `dist` 门序 → 删除后 URL 实测 → 与 [`sec-g-f1-review.md`](sec-g-f1-review.md) §10、[`sec-g-f2-review.md`](sec-g-f2-review.md) §9 的关闭条件对照
- 边界：见 §7；本报告不改变生产状态，不构成生产准入、C1/Enforce 放行或四眼验收

---

## 0. 结论摘要

**总体：CONDITIONAL PASS（安全实质 PASS；证据包与关闭记录附条件）。**

| 项 | 结论 |
|---|---|
| 服务器证据完整性 | **PASS** — 7/7 文件存在，大小与 sha256 与文档 §8.1 **完全一致**；目录 `700`、文件 `600`、`root:root` |
| A（真人）身份 | **PASS** — `/auth/me` 200；归档 7 个 requestId 的 `authorization_decisions` 均为 `subject=00001509` / `human` / `tenant-a`；`users` `active`、`user_tenants` `tenant-a` default |
| 6 入口 403 | **PASS** — 6/6 精确 requestId，服务端日志 `statusCode=403`；窗口内无 2xx/3xx/5xx；A 的响应 `code` 仅见未归档页面报告，B 夹具在同镜像记录 `FEATURE_DISABLED` |
| requestId ↔ decisions | **PASS** — 7/7 一一对应；6 个探针 decision id 与文档一致；`/auth/me` 文档写“—”但 DB 实有 `dec_1ec3ff4d…`（轻微） |
| 业务表零写入 | **PASS** — 4 表计数逐项一致；探针 ID 0；各业务表最大时间戳均早于探针；outbox/audit/tool 的探针 ID 均 0 |
| shadow DENY 性质 | **PASS（性质）/ CONDITIONAL（计数）** — 确为 shadow（`not enforced`）、`DENY`/`NO_MATCHING_POLICY`，不是 403 来源；归档轮次 7 条，但同一 SSO 窗口 `01:41` 轮次另有 7 条，合计 **14 条 human DENY**；文档“+7 / 唯一新增”低估 |
| `authz_log` +2 | **PASS** — 1519/1520 为 `node.node.win.1 / dsh.resource.attest`；探针时点后 0 行 |
| 一次性工具删除 | **PASS** — 主机 `GONE`、容器无 `ap1/`；4 个 URL 实测 200/491 B/`index.html` sha 一致 |
| **G-F1 关闭** | **YES** — 足以标记 `CLOSED (real SSO verified)` |
| **G-F2 关闭** | **YES（附限定）** — 403 已 real SSO 验证；`details.gate/operation` 仅由 B 夹具（同镜像/同部署）覆盖，A **未断言**；关闭记录不得表述为“A 已断言 details” |
| QA/SEC 签字 | **PARTIAL** — 本报告是一名 Agent 的 SEC+QA 合并复核；若流程要求 QA、SEC 两名独立签字人，仍缺第二人签署 |
| 生产准入 | **NOT ADMITTED（不变）** — AP-2/C1/四眼仍按原计划另行授权 |

> 一句话：**安全结论成立——真人 `00001509` 下 6/6 `403`、业务表零写入、服务端审计与 requestId 对得上；G-F1 可关闭；G-F2 可关闭但 details 必须归因于 B 夹具。证据包还有 3 处计数/捕获需要修正，页面报告/截图与双签仍需补归档或书面处置，故整体为 CONDITIONAL PASS。**

---

## 1. 复核范围与证据边界

### 1.1 本次实际执行

- 读文档：[`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)、[`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)、[`ap1-real-sso-probe-runbook.md`](ap1-real-sso-probe-runbook.md)、[`g-f1-grant-gate-default-failclosed.md`](g-f1-grant-gate-default-failclosed.md)、[`g-f2-application-submit-grant-gate.md`](g-f2-application-submit-grant-gate.md)、[`sec-g-f1-review.md`](sec-g-f1-review.md)、[`sec-g-f2-review.md`](sec-g-f2-review.md)、[`post-p1-open-items.md`](post-p1-open-items.md) §4.3/§4.4。
- 服务器证据：`sha256sum` + 逐文件内容读取；窗口日志逐行解析（580 条 `request completed`）。
- 生产只读 DB：`authorization_decisions`、`authz_log`、`market_grant`、`market_listing`、`approvals`、`approval_decisions`、`market_application`、`market_subscription`、`approval`、`market_session`、`outbox_events`、`audit_event`、`tool_invocations`、`tenant_config`、`users`、`user_tenants`、`oauth_login_state`；全部为 `SELECT`。
- 容器/镜像/env：`docker inspect`、`docker exec ... env`（仅逐项 `printenv`）、`/app/dist/market/{grant-api,application-api,application}.js` 门序核对。
- 删除后 URL 实测：`/tools/ap1/` 下 4 个路径 + 目录 + 根路径。
- 对照 SEC 关闭条件：G-F1 §10、G-F2 §9。

### 1.2 本次未执行（NOT RUN）

1. **未重跑探针**：未发送任何写路由请求；未用真人或夹具复测 403。
2. **未改生产**：未改 `.env.prod`/compose/容器 env/Secret，未开/关任何 gate，未部署/重建/重启，未写业务表，未执行 AP-2/C1。
3. **未取得页面报告/截图**：仓库与服务器证据目录均无页面报告 JSON、截图或一次性页面源文件；无法独立检查页面生成逻辑。
4. **未做全量回归**：未跑 `npm test`；本次是证据复核，不是代码回归。
5. **未证明“浏览器交互”本身**：服务端只能证明“该会话被解析为 `00001509`/`human`/`tenant-a`”；“由黄国庆本人在浏览器完成企微 SSO”仍依赖执行人陈述与 `oauth_login_state` 的时间相关性（§3.1），不是密码学证明。
6. **未做第二人签字**：本报告不替代 QA/SEC 双签（若治理要求）。

### 1.3 访问方式说明（只读，含一次临时副本）

- 证据目录为 `root:root 700`、文件 `600`，`cocomao` 直接不可读；本次通过 `docker exec deploy-governance-1`（容器内 root，证据目录以 RW 挂载在 `/data/node-task-evidence`）**只读**查看与 `sha256sum`。
- 为在本地逐行解析 301,657 B 的窗口日志，曾 `docker cp` 到宿主 `/tmp/ap1-gov.log`（sha256 与服务器一致），随后立即 `rm`；**未改证据目录、DB、容器、配置**。这是本次唯一的宿主临时写入，不构成生产变更。
- DB 全部为 `SELECT`；未执行 `INSERT/UPDATE/DELETE/DDL`。

---

## 2. 服务器证据完整性（与文档 §8.1 对照）

`/opt/eaagp/evidence/ap1-real-sso-20261203/`（目录 `drwx------ root root`）：

| 文件 | 大小（文档/实测） | sha256（实测 = 文档 §8.1） | 判定 |
|---|---:|---|---|
| `governance-probe-window.log` | 301657 / 301657 | `1ddc1ada55dd80740e4f529e10632f6501ceac490a20efd4c48864a23c7513c0` | **一致** |
| `probe-requests.txt` | 5661 / 5661 | `cca2c3ac65fdfaf83b05c98fe460071361c4da162d71fab3bdfb60881c320be8` | **一致** |
| `authorization-decisions.txt` | 985 / 985 | `dace7d3d8dc8041e671dfc198cbb0d1a261b59aff0f338e0393eab3892c1acd8` | **一致** |
| `db-counts.txt` | 853 / 853 | `78d053bf6774b7c481b6246ed3ce6ca4744e8b92fec6f453dd328bad157133ff` | **一致** |
| `env-healthz.txt` | 155 / 155 | `1d87d633fb66e3c0ca2894d3851f269aaa6d3bce1bf93b6bd7def2b755431668` | **一致** |
| `pre-delete.txt` | 1433 / 1433 | `69132d4bb6a5ad99b8af921b588971aadb281ff741727520777e655a1405d256` | **一致** |
| `post-delete.txt` | 768 / 768 | `8f2193cb10db9ab77f77be315f0c5ac3c53b52026f80d8567105d1b025abb4e3` | **一致** |

文件权限 `-rw------- root root`，与文档一致。**服务器证据的完整性与不可抵赖性（至少“未被事后改动”）在本机复核范围内成立。**

> 注：`env-healthz.txt` 实际只含 `AUTH_DISABLED=false`、镜像 digest、`healthz=200` 三节；**不含** `MARKET_*` 或 `RUNTIME_IDENTITY_MODE`。文档 §8.1 声称该文件复核了这两项，属于**文档表述与证据文件不一致**（见 §4 D-2）；本次另行实时核对容器 env，结论仍为 UNSET（§3.6）。

---

## 3. 逐项核对

### 3.1 身份：`00001509` / `human` / `tenant-a`

| 证据 | 实测 | 判定 |
|---|---|---|
| `/auth/me` 请求 | `GET /auth/me`，requestId `2262116a-9990-4dec-b7f2-61b2bbea01a6`，`2026-12-03T01:43:09.515Z`，日志 `statusCode=200` | **200** |
| `/auth/me` 服务端决策 | `2026-12-03T01:43:09.522Z`，同 requestId，`subject=00001509`、`subject_kind=human`、`tenant_id=tenant-a`、`action=sec.membership.read`、`DENY/NO_MATCHING_POLICY`、`dec_1ec3ff4d-c58a-42d5-b4af-a2fdcc1b6290` | **主体/租户成立** |
| 6 个写请求决策 | 6/6 同 requestId 均 `subject=00001509` / `human` / `tenant-a`（§3.3） | **6/6** |
| `users` 行 | `00001509` / 黄国庆 / `status=active` / `synced_at=2026-12-03T01:33:12.029Z` | **active** |
| `user_tenants` | `00001509` → `tenant-a`，`is_default=true` | **默认 tenant-a** |
| 前一轮 `/auth/me` | requestId `7632d567-4a0a-413e-a32c-cb5c653b4f04`，`01:41:34.035Z`，日志 200；决策行 `01:41:34.035Z` 同主体/租户 | **一致** |
| `oauth_login_state` | `2026-12-03T01:33:11.199Z` 创建、`01:33:11.422Z` 消费；`users.synced_at=01:33:12.029Z` 紧随其后；另一条 `01:33:14.649Z` 消费对应 `10043051` 的 `synced_at=01:33:15.710Z` | **时间相关，间接佐证** |

结论：**服务端身份判定 PASS**。`/auth/me` 的 200 与 `authorization_decisions` 的 `subject=00001509` 是同一 requestId 的服务端记录，不是页面自述；这比“页面显示 userId”更强。

限制：`oauth_login_state` 只有 `state_hash/browser_nonce_hash`，**没有 user_id**，因此“`01:33:11` 的 OAuth 消费就是黄国庆本人”仍属时间相关性推断；`users.synced_at` 也不是登录审计。真正能证明“本人在浏览器交互”的截图/页面报告未归档（§4 D-4）。**“真人 SSO”中的“交互式”部分是执行人陈述 + 间接佐证，不是密码学证明；这不影响“服务端会话主体=00001509”的结论。**

### 3.2 六个入口：6/6 `403`

归档轮次（`2026-12-03T01:43:10Z`）逐项：

| # | ID | Method / Path | requestId | 服务端日志 | shadow PEP |
|---|---|---|---|---|---|
| 1 | `G-F1-create` | `POST /api/v1/market/agent-grants` | `29ab68bd-caff-4d51-af04-50ad8e8f2e70` | `statusCode=403` | `DENY/NO_MATCHING_POLICY`，`not enforced` |
| 2 | `G-F1-submit` | `POST .../agent-grants/agr.ap1-probe/submit` | `354df184-0a57-4df6-819d-ccd0bb96ea62` | `403` | 同上 |
| 3 | `G-F1-revoke` | `POST .../agr.ap1-probe/revoke` | `fb4acf53-8ab5-4998-8938-7845f1feff6a` | `403` | 同上 |
| 4 | `G-F1-expire` | `POST .../agr.ap1-probe/expire` | `a6c1e8f0-423a-4099-9e41-d7843293fce1` | `403` | 同上 |
| 5 | `G-F1-activate` | `POST .../agr.ap1-probe/activate` | `524b2ecf-e156-4e32-994f-8931f4061f3b` | `403` | 同上 |
| 6 | `G-F2-submit` | `POST /api/v1/market/applications/appl.ap1-probe/submit` | `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4` | `403` | 同上 |

独立解析 `governance-probe-window.log`：

- 580 条 `incoming request` / 580 条 `request completed`；状态分布 **568×200、12×403、0 其他 4xx、0 5xx**。
- 12×403 = 归档轮次 6 条 + `01:41:43Z` 前一轮 6 条；两条轮次均无 2xx/3xx。
- 归档 7 个 requestId（含 `/auth/me`）均恰好 3 行：`incoming request` →（6 个写请求）`pep_shadow_diff` → `request completed`。
- 6 个写请求的 `responseTime` 为 6.7–8.5 ms，符合“handler 第一条语句即 403”的形态。

`code=FEATURE_DISABLED` 的证据边界：

- 服务端日志只记录 `statusCode=403`，**不记录响应 body/code**；A 的 `code` 只见于未归档的页面报告（§4 D-4）。
- 但部署镜像 `sha256:48684e18…` 的 `dist` 已核对：`grant-api.js` 的 5 个写 handler 首行均为 `assertWritesEnabled(enabled)`（行 122/193/220/240/258）；`application-api.js` 的 submit handler 首行是 `assertWritesEnabled(grantEnabled, 'market.grant.enabled', {gate,operation})`（行 92），随后才是 Application gate/授权/租户/幂等。
- B 夹具在**同一镜像、同一容器**（`StartedAt=2026-12-02T05:59:46Z`，`RestartCount=0`）记录到完整 body：6/6 `{"error":{"code":"FEATURE_DISABLED",...}}`，G-F2 另含 `details.gate=market.grant.enabled` / `details.operation=market.application.submit`（`probe-responses.txt`）。
- 因此，“A 的 403 就是 gate 的 403”由**部署代码门序 + 同镜像 B 响应**支撑；但“A 的页面报告亲自断言了 code”不可独立复核。

### 3.3 requestId ↔ `authorization_decisions`

归档 7 条（`authorization-decisions.txt` 与 DB 一致）：

| requestId | decision id | action | decision / reason |
|---|---|---|---|
| `2262116a-…`（`/auth/me`） | `dec_1ec3ff4d-c58a-42d5-b4af-a2fdcc1b6290` | `sec.membership.read` | `DENY` / `NO_MATCHING_POLICY` |
| `29ab68bd-…` | `dec_68607471-d748-48dc-bedc-8ebcc261a485` | `mkt.grant.request` | 同上 |
| `354df184-…` | `dec_befad791-ff1d-4cbb-865b-dbc8a69699ef` | `mkt.grant.request` | 同上 |
| `fb4acf53-…` | `dec_4dbcdb5d-d363-43b2-b6b2-dbd1b3152880` | `mkt.grant.revoke` | 同上 |
| `a6c1e8f0-…` | `dec_e5043e86-b633-4ac2-9e97-e6c0ac5d81d4` | `mkt.grant.manage` | 同上 |
| `524b2ecf-…` | `dec_4fce62b8-b1e1-47e6-8f53-618ad3f46fe4` | `mkt.grant.manage` | 同上 |
| `e3c10e21-…` | `dec_758ae594-ff6f-47cd-a6f3-f59e64da8fc2` | `mkt.grant.request` | 同上 |

- 7/7 一一对应；`subject=00001509`、`subject_kind=human`、`tenant_id=tenant-a` 全部一致；`policy_version=pol_b4f7a1faecddb674`。
- 文档 §5.1 的 6 个探针 decision id 与 DB **逐字一致**；`/auth/me` 行文档写“—”，DB 实有 `dec_1ec3ff4d…`（轻微遗漏，非错误）。
- 前一轮 6 个 requestId 也各有 1 条决策行（`935850bd…` 等），文档 §8.3 只提请求、不提其决策行；这是 §4 D-1 计数问题的一部分。

### 3.4 业务表零写入

本次只读查询（与文档 §4.1 对照）：

| 表 | 文档窗口末 | 本次实测 | Δ | 判定 |
|---|---:|---:|---:|---|
| `market_grant` | 19 | 19 | 0 | 不变 |
| `market_listing` | 17 | 17 | 0 | 不变 |
| `approvals` | 33 | 33 | 0 | 不变 |
| `approval_decisions` | 34 | 34 | 0 | 不变 |
| `authz_log` | 1518 | 1520 | +2 | 节点 attest（§3.6） |
| `tenant_config` | 0 | 0 | 0 | 不变 |

- `market_grant WHERE grant_id='agr.ap1-probe'` = **0**；`market_application WHERE application_id='appl.ap1-probe'` = **0**。
- 最大时间戳：`market_grant` `2026-12-02T03:05:22.205Z`、`market_listing` `02:45:34.879Z`、`approvals` `03:05:22.222Z`、`approval_decisions` `03:12:32.901Z`——均早于 `2026-12-03T01:43Z`。
- 额外核对：`market_application` 1 行（max `2026-12-02T03:04:29Z`）、`market_subscription` 0 行、`approval` 4 行（max `2026-11-25T07:16:55Z`）、`market_session` 72 行（max `2026-11-30T06:04:04Z`）；`created_at >= 2026-12-03T01:40Z` 的 `market_grant` / `approvals` / `approval_decisions` / `market_application` / `audit_event` 均为 **0**。
- `outbox_events` 中 `aggregate_id IN ('agr.ap1-probe','appl.ap1-probe')` = **0**；`audit_event` / `tool_invocations` 按 7 个 requestId = **0**。

结论：**业务表零写入 PASS**。唯一与探针相关的新增审计表是 `authorization_decisions`，属安全决策审计，不是业务行（§3.5）。

### 3.5 shadow DENY 的性质与计数

性质（窗口日志）：

```text
event=pep_shadow_diff
diff=PDP_STRICTER
legacy={allowed:true, code:null, status:null}
pdp={effect:DENY, reasonCode:NO_MATCHING_POLICY}
msg="route PEP shadow decision differs ... (not enforced)"
```

- 这是**路由 shadow PEP 的审计**，`not enforced`；真正的 403 来自 handler 首行 `assertWritesEnabled`（§3.2）。把 shadow DENY 说成“403 的原因”是错误的；文档 §4.3 的定性是对的。
- 7 条归档决策全部 `DENY/NO_MATCHING_POLICY`，是安全决策审计，不是 `market_grant`/`market_listing`/`approvals`/`approval_decisions` 业务行。

计数（文档需要修正）：

| 范围 | 实测 | 文档 |
|---|---:|---|
| 归档轮次（`01:43:09` + `01:43:10`） | **7** | 7 |
| `01:41:34` + `01:41:43` 前一轮 | **7** | 未计入“新增” |
| 同一 SSO 窗口合计 human 决策 | **14** | “+7 / 唯一新增” |
| 2026-12-02 B 夹具（`00002018`，06:00–06:01） | **32** | “也产生 6 条” |
| 节点 `mkt.session.read` 背景 DENY | 约每 15 s 1 条；`01:35–02:00` 窗口总 114 条中 100 条为节点行（另 14 条 human） | 未提及 |

> 结论：**“7 条 shadow DENY”对归档轮次成立；但“唯一新增 7 条”不成立**。完整表述应为：“归档轮次 +7；同一 SSO 窗口前一轮 +7，合计 14 条 human 决策审计；另有节点周期 `mkt.session.read` DENY 背景行；B 夹具 32 条。”这不是业务写入，也不改变 6/6 403 结论，但影响证据包对“新增行”的精确性（§4 D-1）。

### 3.6 `authz_log` +2 的来源

实测 `authz_log` 尾部：

| id | when (UTC) | user_id | action | 判定 |
|---|---|---|---|---|
| 1518 | `2026-12-02T03:21:05.372Z` | `00001509` | `mkt.grant.revoke` | 窗口末基线行 |
| 1519 | `2026-12-02T12:34:14.544Z` | `node.node.win.1` | `dsh.resource.attest` | 节点 attest，与探针无关 |
| 1520 | `2026-12-02T22:34:15.464Z` | `node.node.win.1` | `dsh.resource.attest` | 同上 |

`authz_log` 中 `when_ts >= 2026-12-03T01:43:00Z` = **0**；`user_id='00001509'` 自 `01:00Z` 起 = **0**。与文档 §4.2 一致。

### 3.7 一次性工具删除与 SPA 回退

服务器证据：

- `pre-delete.txt`：4 文件大小 `6841/43284/43485/7670`，sha256 与文档 §7.1 **逐字一致**。
- `post-delete.txt`：`HOST_DIR=GONE`；容器内 `ls /srv/console/tools/ap1/` → `No such file or directory`；`/opt/eaagp/console/dist/index.html` sha `4e36e6f2…`。
- 本次实时 HTTP 复核（2026-12-03 10:2x CST）：

| URL | HTTP | 字节 | Content-Type | sha256 |
|---|---:|---:|---|---|
| `/tools/ap1/ap1-real-sso-probe.html` | 200 | 491 | `text/html; charset=utf-8` | `4e36e6f2…`（index） |
| `/tools/ap1/ap1-real-sso-probe.ps1` | 200 | 491 | 同上 | 同上 |
| `/tools/ap1/nonexistent-probe-xyz` | 200 | 491 | 同上 | 同上 |
| `/tools/ap1/` | 200 | 491 | 同上 | 同上 |
| `/` | 200 | 491 | 同上 | 同上 |

结论：**删除 PASS**。不是 404，而是 Caddy SPA 回退；判据“491 B + sha 与 `dist/index.html` 一致”成立，页内探针标题不再出现。

---

## 4. 与文档的差异 / 缺陷

| ID | 严重度 | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|---|
| **D-1** | **P2（证据精确性）** | `authorization_decisions` “+7 / 唯一新增”低估 | 归档轮次 7 + 前一轮 7 = **14** 条 human DENY；B 夹具 **32** 条；节点后台每 ~15 s 还有 `mkt.session.read` DENY | 不改变“业务表零写入/6×403”；但“唯一新增 7 条”字面为假，审计对账会被质疑 | 改为“归档轮次 +7；同一 SSO 窗口合计 14 条 human 决策审计；另有节点后台 DENY；B 夹具 32 条”；或在 §4.3 明确只统计归档轮次并说明前一轮 |
| **D-2** | **P2（证据捕获）** | 文档 §8.1 称 `env-healthz.txt` 复核了 `MARKET_*` 无设置、`RUNTIME_IDENTITY_MODE` 未设置；文件实际只有 `AUTH_DISABLED=false`、image、healthz | `env-healthz.txt` 155 B 全文；本次实时 `printenv` 确认 5 个 gate/env 均 UNSET | 事实仍成立（本次独立复核），但归档文件不能自证；关窗态证据链有缺口 | 在服务器证据目录补一份 `docker exec deploy-governance-1 env` 过滤 `MARKET_*`/`RUNTIME_IDENTITY_MODE` 的输出（脱敏），或把 §8.1 改为“另经实时只读核对”，不要把未捕获内容写成文件内容 |
| **D-3** | **P1（关闭口径）** | A 未断言 G-F2 `details.gate/operation`；runbook §7.1 的 PASS 判据要求该断言 | 文档 §3 注自认；A 页面报告未归档；B `probe-responses.txt` 在同镜像记录 details | 403 安全属性已 real SSO 验证；但“A 单次运行满足 runbook 全部 PASS 判据”不成立；`VERIFIED (real SSO)` 标签对 G-F2 需限定 | 二选一：① 关闭记录明确“details 来自 B 夹具（同镜像 `48684e18…`、同部署 `92f05d7`），A 只验证 403+code”；② 补一次 details 断言（真人或受控 JWT，按 `sec-g-f2-review.md` §9.3） |
| **D-4** | **P2（证据链）** | 页面报告/截图未入库，服务器证据目录也无；一次性页面源文件已删除 | 仓库/服务器证据均无 `.html`/报告/截图；`docs/ops/evidence/ap1-real-sso/README.md` 明确“未产生 JSON/TXT”；文档 §2/§8.2 只说“另附” | 页面自述的 `userId=00001509` 与 `code=FEATURE_DISABLED` 不能独立复核；服务端 `authorization_decisions` 已覆盖主体，日志已覆盖 403，故不影响核心结论；但“本人在浏览器交互”的证据链不完整 | 归档页面报告/截图，或记录保管人、位置、hash、保留期；若已不可恢复，书面记录“unrecoverable”，并明确以服务端证据为准 |
| **D-5** | **P3（轻微）** | `/auth/me` 行的 decision id 文档写“—”，DB 实有 `dec_1ec3ff4d…`；B 决策行计数文档写“6 条”，实际 32 条 | §3.3、§3.5 | 不影响结论；但精确性不足 | 补 decision id；B 计数改为“32 条（多轮含读路径）”或明确“单轮 6 条” |
| **D-6** | **P3（轻微）** | 删除后 HTTP 491 B/sha 的核对未写入服务器证据文件，只在文档 §7.3 表格 | `post-delete.txt` 只有 `HOST_DIR=GONE`、容器 `ls`、index sha；本次实时复核已复现 491/200 | 结论成立，且本次已独立复现；归档自证性稍弱 | 可把本次实时复核输出补入证据目录，或在文档注明“该表为执行时终端输出，未落服务器文件” |

**没有发现**：业务表写入、2xx/3xx、5xx、身份漂移、gate 被开启、镜像/容器重建、`.env.prod` 变更。上述 D-1/D-2/D-4 是**证据记录问题**，不是安全控制失效。

---

## 5. 独立判定：G-F1 / G-F2 能否标记 CLOSED

### 5.1 G-F1：**YES — 足以 `CLOSED (real SSO verified)`**

依据：

1. **真实主体**：`00001509` 的 `/auth/me` 200，7 个 requestId 的服务端决策均为 `human/tenant-a`；`users` active、`user_tenants` default。
2. **五写全覆盖**：create/submit/revoke/expire/activate 5/5 精确 requestId、5/5 `403`，无 2xx/3xx；第 6 个 G-F2 submit 也 403。
3. **零业务写入**：4 张业务表计数不变、探针 ID 0、最大时间戳早于探针、outbox/audit 探针 ID 0。
4. **部署态正确**：镜像 `48684e18…`、容器 `StartedAt=2026-12-02T05:59:46Z`、`RestartCount=0`、`MARKET_*`/`RUNTIME_IDENTITY_MODE` UNSET、`AUTH_DISABLED=false`；`dist` 五写 handler 首行 gate 已核对。
5. **审计可对账**：requestId ↔ `authorization_decisions` 一一对应；`authz_log` +2 已解释为节点 attest。

残余：D-1/D-2/D-4 的证据记录问题不改变 G-F1 的安全结论；建议在关闭记录中引用本报告并修正 D-1/D-2，但**不构成 G-F1 关闭的阻断**。

### 5.2 G-F2：**YES（附限定）— 可关闭，但 details 必须归因于 B**

依据：

1. **403 已 real SSO 验证**：`POST /api/v1/market/applications/appl.ap1-probe/submit` 在 `00001509` 真实会话下返回 `403`（requestId `e3c10e21…`，服务端日志 403，决策行同主体/租户）。
2. **门序正确**：同镜像 `dist/market/application-api.js` 的 submit handler 首行即 Grant gate（行 92），先于 Application gate/授权/租户/幂等；服务层 `submitApplication` 也有第二层 gate。
3. **details 已由 B 覆盖**：同一镜像/同一容器的 B 夹具（`00002018`，`2026-12-02T06:01Z`）记录到 `FEATURE_DISABLED` + `details.gate=market.grant.enabled` + `details.operation=market.application.submit`；`sec-g-f2-review.md` §9.3 允许受控 JWT，§9.4 的 details 条件因此满足。
4. **零业务写入**：`market_application` 探针 ID 0、`market_grant` 探针 ID 0、`approvals`/`approval_decisions` 不变、outbox 探针 ID 0。

限定：**A 本身未断言 details**（D-3）。因此：

- 若关闭记录写成“G-F2 `CLOSED (real SSO verified)`”，必须同时写明“403 由 A 验证；details 由 B 同镜像验证”，**不得**表述为“A 已断言 gate/operation”。
- 若组织把“real SSO verified”严格定义为“A 单次运行满足 runbook §7.1 全部 PASS 判据”，则 **G-F2 尚未满足**，需补一次 details 断言（受控 JWT 亦可，按 SEC §9.3）后再关闭。
- 从 SEC 关闭条件（`sec-g-f2-review.md` §9）的字面看，B 已满足 §9.3/§9.4，**G-F2 可以关闭**；本报告建议采用“附限定关闭”，不把 A 未做的事写成 A 做了。

### 5.3 生产准入

**NOT ADMITTED（不变）**。G-F1/G-F2 的“真实主体 403”只是写口冻结的验证，不等于：

- AP-2（`tenant-a` 订阅门覆盖行）已执行；
- C1（`RUNTIME_IDENTITY_MODE=enforce`）已放行；
- 四眼真实双人投票已完成；
- 生产整体准入/Go-Live 已批准。

---

## 6. 关闭前建议动作（按优先级）

**P1（关闭记录前必须处理）**

1. **G-F2 details 归因**：在 G-F2 关闭记录中明确“A 验证 403+code；B 同镜像验证 details”；或补一次 details 断言。
2. **QA/SEC 双签**：本报告是一名 Agent 的合并复核；若治理要求 QA、SEC 两名独立签字人，请 Human/Manager 指定第二人签署（可签署本报告或出具附签）。
3. **页面报告/截图处置**：归档到仓库或服务器证据目录，或书面记录保管人/位置/hash/保留期；若不可恢复，明确写“unrecoverable”，并声明以服务端证据为准。

**P2（建议在关闭记录同批修正）**

4. **修正 D-1**：把 `authorization_decisions` 的“+7 / 唯一新增”改为“归档轮次 +7；同一 SSO 窗口合计 14 条 human 决策审计；另有节点后台 DENY；B 夹具 32 条”。同步修正 `post-p1-open-items.md` §4.3 的“6+1 条”表述（如仍保留）。
5. **修正 D-2**：补 `MARKET_*`/`RUNTIME_IDENTITY_MODE` 的服务器证据捕获，或把 §8.1 改为“实时只读核对，未落文件”。当前实时状态确实为 UNSET，事实无需改。
6. **同步索引/状态**：在 `docs/ops/README.md` 登记本报告；G-F1/G-F2 的最终 `CLOSED` 状态由 Manager/Human 在完成上述动作后更新，**本报告不自行改状态**。

**P3（可选）**

7. 补 `/auth/me` 的 decision id；把 `post-delete` 的 491 B/sha 实测输出补入证据目录；把 B 的“6 条”改为“32 条（多轮含读路径）”。

---

## 7. NOT RUN / 复核限制

1. **未重跑探针**：本次不发送写请求；403/零写入结论来自归档证据 + 只读 DB/日志复核。
2. **未验证 A 的响应 body**：服务端日志只有 403；A 的 `code` 依赖未归档页面报告；`FEATURE_DISABLED` 的确定性由部署代码门序 + 同镜像 B 响应支撑。
3. **未证明“浏览器交互”**：只有执行人陈述 + `oauth_login_state` 时间相关性；无截图/页面报告/浏览器取证。
4. **未做全量测试**：未跑 `npm test`；本次不评估代码回归，只复核 AP-1 证据。
5. **未做 AP-2/C1/四眼**：未执行、未放行、未评价。
6. **未做第二人签字**：单 Agent 合并复核；双签仍需 Human/Manager。
7. **未逐条审计 580 条请求**：按状态分布、7 个归档 requestId、6 个前一轮 requestId、6 个写路由做了定向核对；未对 568 条 200 读请求逐条做业务语义审计。
8. **未独立验证 B 的 JWT 签发过程**：B 的 `probe-auth.txt` 记录 `signing=container_JWT_SECRET`、`sub=00002018`、TTL 300s；本次只读复核该记录与响应，不重新签发。

---

## 8. 附录：复现命令与证据指纹

### 8.1 服务器证据哈希

```bash
docker exec deploy-governance-1 sh -c \
  'cd /data/node-task-evidence/ap1-real-sso-20261203 && sha256sum *'
```

结果见 §2（7/7 与文档一致）。

### 8.2 生产只读 DB（示例）

```sql
SELECT count(*) FROM market_grant;              -- 19
SELECT count(*) FROM market_listing;            -- 17
SELECT count(*) FROM approvals;                 -- 33
SELECT count(*) FROM approval_decisions;        -- 34
SELECT count(*) FROM authz_log;                 -- 1520
SELECT count(*) FROM tenant_config;             -- 0
SELECT count(*) FROM market_grant WHERE grant_id='agr.ap1-probe';            -- 0
SELECT count(*) FROM market_application WHERE application_id='appl.ap1-probe'; -- 0
```

`authorization_decisions`（归档 7 个 requestId）7 行、`subject=00001509`、`tenant-a`；同一 SSO 窗口 human 决策 14 行；B 夹具 32 行。

### 8.3 部署态 / 门序

```bash
docker inspect deploy-governance-1 --format '{{.Image}} {{.State.StartedAt}} {{.RestartCount}}'
# sha256:48684e18... 2026-12-02T05:59:46Z 0
docker exec deploy-governance-1 printenv MARKET_GRANT_ENABLED   # exit 1 / UNSET
docker exec deploy-governance-1 grep -n assertWritesEnabled \
  /app/dist/market/{grant-api,application-api}.js
```

### 8.4 删除后 URL

```bash
curl -sS --http1.1 -o body -w '%{http_code} %{size_download} %{content_type}\n' \
  https://eaagp.lcetron.com:4433/tools/ap1/ap1-real-sso-probe.html
# 200 491 text/html; charset=utf-8；sha256=4e36e6f2...
```

### 8.5 本报告对应的仓库状态

- 复核时 HEAD：`f5dc1b5583b33f64472a8a87a7f0c2ebff9e95b4`
- 复核对象文档：`docs/ops/ap-1-real-sso-evidence.md`（226 行）
- 服务器证据目录：`/opt/eaagp/evidence/ap1-real-sso-20261203/`（7 文件，`root:root 700/600`）

---

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：SEC+QA 独立只读复核 AP-1 真人 SSO 证据；服务器 7 文件哈希/内容核对、DB 只读对账、requestId↔decisions、业务零写入、shadow DENY 计数、`authz_log` +2、工具删除与 SPA 回退；结论 **CONDITIONAL PASS**；G-F1 可关闭，G-F2 附限定关闭；残余 D-1…D-6 |
