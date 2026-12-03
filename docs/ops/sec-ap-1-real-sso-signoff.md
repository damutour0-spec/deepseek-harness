# SEC+QA 第二签署人独立复核：AP-1 真人 SSO 证据与 G-F1/G-F2 关闭记录

- 签署角色：**SEC+QA 第二签署人（独立复核 Agent；只读）**
- 签署性质：**独立第二人签署**；本 Agent 未参与 2026-12-03 的探针执行、证据采集、D-1/D-2/D-4 修正，也未参与单 Agent 自查签署（[`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)）
- 独立性：**第二签署人，独立于 `11fe8960` / `3c14d904`**。本工作树（HEAD `42974ed`）的对象库中不存在这两个提交（`git cat-file -t` 均失败；`git log --all` 无匹配），本报告未读取、未引用、未依赖其内容；亦独立于 [`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)（`cea41e7`）的复核结论——本报告的逐项结论均从生产只读事实重新取得，不照抄前一份报告
- 复核对象：
  - [`ap-1-real-sso-evidence.md`](ap-1-real-sso-evidence.md)（HEAD `42974ed`）
  - [`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)（`cea41e7`）
  - [`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md)（`42974ed`）
- 复核时间：2026-12-03 11:01–11:20 CST（`2026-12-03T03:01Z`–`03:20Z`）
- 复核环境：治理面 `10.0.6.185`（hostname `EAAGP`）/ `https://eaagp.lcetron.com:4433`；容器 `deploy-governance-1`、`deploy-postgres-1`（库 `mfg_governance`，用户 `mfg`）
- 访问方式：`ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185`；证据目录以**容器内只读方式**查看；DB 全部为 `SELECT`；HTTP 仅 `GET`。**未部署、未重启、未改 env/gate/代码/数据、未重跑探针、未执行 AP-2/C1**
- 边界：本报告不构成生产准入；生产准入维持 **`NOT ADMITTED`**

> 说明：本机 Docker Desktop 另有同名 `deploy-*` 容器（历史 `Q-4` 歧义）。本报告全部“生产”结论取自 `10.0.6.185`，未使用本机容器作为证据。

---

## 0. 结论

**SIGNED（第二签署人独立签署；附非阻断残余 R-1…R-7，其中 P3 记录项 5 项、Info 2 项）。**

| 项 | 独立结论 |
|---|---|
| 服务器证据 7 文件 | **PASS** — 7/7 存在；大小与 sha256 与证据文档 §8.1 **逐项一致**；目录 `700 root:root`、文件 `600 root:root` |
| A 真人身份（服务端） | **PASS** — `/auth/me` HTTP 200；归档 7 个 requestId 的 `authorization_decisions` 均 `subject=00001509` / `human` / `tenant-a` |
| 6 入口 403 | **PASS** — 6/6 精确 requestId、6/6 `statusCode=403`；两轮合计 12×403，无 2xx/3xx/5xx |
| 业务表零写入 | **PASS** — `market_grant 19` / `market_listing 17` / `approvals 33` / `approval_decisions 34`；探针 ID 0；`authz_log` 1520（+2 节点 attest，探针后 0）；业务表最大时间戳均早于探针 |
| shadow DENY 计数的性质 | **PASS** — 同一 SSO 窗口 **14 条 human DENY**（归档 7 + `01:41` 轮 7）；另有节点 `mkt.session.read` 背景 DENY 与 B 夹具 32 条；全部是 `authorization_decisions` 审计行，**非业务写入**，且 `not enforced`、不是 403 的来源 |
| 一次性工具删除 | **PASS** — 主机目录 `GONE`、容器内目录不存在；4 个文件 URL + `ap1/` 目录均为 200/491 B/`index.html` sha `4e36e6f2…`，探针标题 0 次 |
| **G-F1 关闭措辞** | **SIGNED** — `CLOSED (real SSO verified)` 在“关窗态五写由真人验证 + 零业务写入”范围内准确；见 §8.1 的范围限定 |
| **G-F2 关闭措辞** | **SIGNED** — `CLOSED (A verified 403+code; B verified details)` 逐字准确：A 未断言 details，B 为同镜像 TEST FIXTURE；见 §8.2 |
| **T3 / 受控开窗回归** | **NOT RUN 记录准确** — 仓库中 `T3` 的既有定义是 AP-2 §4.3 API Session 探针；AP-1 语境对应 SEC G-F1 §10 #5 受控开窗回归。两者均 **NOT RUN**，未被写成 PASS；见 §8.3 |
| **shadow DENY 多行非业务写入** | **措辞准确** — “业务表零写入，shadow 决策审计多行”成立；见 §8.4 |
| 第二签署人 | **本文件即第二签署（独立于执行人、单 Agent 自查签署、`11fe8960`/`3c14d904`）**；QA/SEC 双签在签署层面成立 |
| 生产准入 | **NOT ADMITTED（不变）** |

> 一句话：**服务器 7 文件、身份、6×403、业务表零写入、shadow 审计计数与删除核验均可独立复现；G-F1/G-F2 的关闭措辞在其各自限定范围内准确，T3/受控开窗与 shadow 多行非业务写入的记录也准确。第二签署人 SIGNED；残余均为非阻断记录/信息项，不改变安全结论，也不构成重开理由。**

---

## 1. 复核方法与“未做”声明

### 1.1 本次实际执行

1. **服务器证据**：经 `docker exec deploy-governance-1`（容器内 root，证据目录挂载于 `/data/node-task-evidence`）**只读**执行 `ls`、`sha256sum`、`grep`、`cat`；未写、未改、未补录证据目录。
2. **生产 DB**：`docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -A`，全部为 `SELECT`；未执行 `INSERT/UPDATE/DELETE/DDL`。
3. **容器/镜像/env**：`docker inspect`、`printenv`、`sha256sum /app/dist/...`；读取 `dist` 门序与 Listing gate 源码。为比对 Listing 字节，另对 `deploy-governance:pre-ap1`（`1e01f243`）用一次性 `docker run --rm --entrypoint sha256sum` 只读读取 `dist` 文件（不启动生产容器、不改镜像/容器）；**未重启、未重建生产容器**。
4. **HTTP**：对已删除的 4 个文件 URL + `ap1/` 目录做 `GET`（只读），核对状态码/字节/Content-Type/sha；未发送任何写请求。
5. **文档**：逐条对照证据文档、复核报告、单 Agent 签署、修复卡、SEC 关闭条件；**不照抄**，关键结论均回到生产事实。

### 1.2 本次未执行（NOT RUN）

1. **未重跑探针**：未向任何写路由发送请求；403/零写入结论来自归档证据 + 只读日志/DB 复核。
2. **未改生产**：未改 `.env.prod`/compose/容器 env/Secret，未开/关 gate，未部署/重启，未写业务表，未执行 AP-2/C1。
3. **未做全量回归**：未跑 `npm test`；未重跑 Listing 写口探针；未执行受控开窗回归。
4. **未证明“浏览器交互”的密码学事实**：服务端能证明“会话解析为 `00001509`/`human`/`tenant-a`”；“由黄国庆本人在浏览器完成企微 SSO”仍依赖 Human 陈述 + 归档截图 + `oauth_login_state` 时间相关性（§3.3）。
5. **未读取 `11fe8960`/`3c14d904`**：本仓库对象库不存在这两个对象，无法读取；本报告不依赖它们。

---

## 2. 服务器证据完整性（独立复算）

`/opt/eaagp/evidence/ap1-real-sso-20261203/`（目录 `drwx------ root root`；文件 `-rw------- root root`；mtime `2026-12-03T01:48Z`–`01:51Z`）：

| 文件 | 文档 §8.1 字节 | 实测字节 | 文档 §8.1 sha256 | 本次复算 sha256 | 判定 |
|---|---:|---:|---|---|---|
| `governance-probe-window.log` | 301657 | 301657 | `1ddc1ada55dd80740e4f529e10632f6501ceac490a20efd4c48864a23c7513c0` | 同左 | **一致** |
| `probe-requests.txt` | 5661 | 5661 | `cca2c3ac65fdfaf83b05c98fe460071361c4da162d71fab3bdfb60881c320be8` | 同左 | **一致** |
| `authorization-decisions.txt` | 985 | 985 | `dace7d3d8dc8041e671dfc198cbb0d1a261b59aff0f338e0393eab3892c1acd8` | 同左 | **一致** |
| `db-counts.txt` | 853 | 853 | `78d053bf6774b7c481b6246ed3ce6ca4744e8b92fec6f453dd328bad157133ff` | 同左 | **一致** |
| `env-healthz.txt` | 155 | 155 | `1d87d633fb66e3c0ca2894d3851f269aaa6d3bce1bf93b6bd7def2b755431668` | 同左 | **一致** |
| `pre-delete.txt` | 1433 | 1433 | `69132d4bb6a5ad99b8af921b588971aadb281ff741727520777e655a1405d256` | 同左 | **一致** |
| `post-delete.txt` | 768 | 768 | `8f2193cb10db9ab77f77be315f0c5ac3c53b52026f80d8567105d1b025abb4e3` | 同左 | **一致** |

**独立结论：7/7 完整且与文档逐字节一致；“未被事后改动”在本机可复核范围内成立。**

`env-healthz.txt` 内容实测只含 3 节：`AUTH_DISABLED=false`、`image: sha256:48684e185c05…`、`healthz: 200`；**不含** `MARKET_*`、**不含** `RUNTIME_IDENTITY_MODE`。这与证据文档 §8.1（D-2 更正）及单 Agent 签署 §2.2 **一致**；“5 项 UNSET”确为实时 `printenv` 结论，不是归档文件自证内容（§7 部署态表本次实时复核仍为 UNSET）。

---

## 3. A 身份：服务端事实与边界

### 3.1 `/auth/me`

| 项 | 实测 |
|---|---|
| 请求 | `GET /auth/me`，requestId `2262116a-9990-4dec-b7f2-61b2bbea01a6` |
| 日志 | `incoming request` → `pep_shadow_diff`（`sec.membership.read`，`not enforced`）→ `request completed` **`statusCode=200`** |
| 决策行 | `2026-12-03T01:43:09.522495Z`，`subject=00001509`、`subject_kind=human`、`tenant_id=tenant-a`、`DENY/NO_MATCHING_POLICY`、`dec_1ec3ff4d-c58a-42d5-b4af-a2fdcc1b6290`、`policy_version=pol_b4f7a1faecddb674` |

### 3.2 账号与租户

| 项 | 实测 |
|---|---|
| `users` | `00001509` / 黄国庆 / `status=active` / `synced_at=2026-12-03T01:33:12.029Z` |
| `user_tenants` | `00001509` → `tenant-a`，`is_default=true` |
| 对照夹具 | `00002018` / 刘国良 / `active` / `tenant-a` default；B 仅作 TEST FIXTURE |
| `oauth_login_state` | `01:33:11.199Z` 创建、`01:33:11.422Z` 消费；`users.synced_at=01:33:12.029Z` 紧随其后（**时间相关，间接佐证**） |

### 3.3 身份边界（必须保留）

- 服务端能证明的是：**该会话被解析为 `00001509`（human，tenant-a）**；7 个 requestId 的决策行与日志互相印证。
- “由黄国庆本人在浏览器完成企微 SSO”不是密码学证明：`oauth_login_state` 只有 `state_hash`/`browser_nonce_hash`，不含 `user_id`；归档截图 `fa6c2178…` 记录页面身份与 6 行 requestId，属**客户端页面报告**，仅作 Browser 交互佐证。
- 该限制不改变“服务端会话主体=`00001509`”的结论，也不改变 403/零写入结论；但任何“本人生物/密码学在场证明”的表述都超出本证据能力，不应写入关闭记录。

---

## 4. 六入口 403、requestId ↔ `authorization_decisions`

### 4.1 逐入口（归档轮次，`2026-12-03T01:43:10Z`）

| # | ID | Method / Path | HTTP（日志） | requestId | decision id | action | 主体 |
|---|---|---|---|---|---|---|---|
| 1 | `G-F1-create` | `POST /api/v1/market/agent-grants` | **403** | `29ab68bd-caff-4d51-af04-50ad8e8f2e70` | `dec_68607471-d748-48dc-bedc-8ebcc261a485` | `mkt.grant.request` | `00001509`/human/tenant-a |
| 2 | `G-F1-submit` | `POST .../agent-grants/agr.ap1-probe/submit` | **403** | `354df184-0a57-4df6-819d-ccd0bb96ea62` | `dec_befad791-ff1d-4cbb-865b-dbc8a69699ef` | `mkt.grant.request` | 同上 |
| 3 | `G-F1-revoke` | `POST .../agr.ap1-probe/revoke` | **403** | `fb4acf53-8ab5-4998-8938-7845f1feff6a` | `dec_4dbcdb5d-d363-43b2-b6b2-dbd1b3152880` | `mkt.grant.revoke` | 同上 |
| 4 | `G-F1-expire` | `POST .../agr.ap1-probe/expire` | **403** | `a6c1e8f0-423a-4099-9e41-d7843293fce1` | `dec_e5043e86-b633-4ac2-9e97-e6c0ac5d81d4` | `mkt.grant.manage` | 同上 |
| 5 | `G-F1-activate` | `POST .../agr.ap1-probe/activate` | **403** | `524b2ecf-e156-4e32-994f-8931f4061f3b` | `dec_4fce62b8-b1e1-47e6-8f53-618ad3f46fe4` | `mkt.grant.manage` | 同上 |
| 6 | `G-F2-submit` | `POST /api/v1/market/applications/appl.ap1-probe/submit` | **403** | `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4` | `dec_758ae594-ff6f-47cd-a6f3-f59e64da8fc2` | `mkt.grant.request` | 同上 |

- 归档 7 个 requestId（含 `/auth/me`）在 DB 中 **7/7 一一对应**，decision id 与证据文档 §5.1 **逐字一致**。
- 日志中 `statusCode=403` 共 **12 条** = 归档轮次 6 + `01:41:43Z` 前一轮 6；两轮均无 2xx/3xx/5xx。
- 6 个写请求的 `responseTime` 为 **6.7–8.5 ms**，与“handler 第一条语句即 `assertWritesEnabled`”的形态一致。
- `probe-requests.txt` 的 18 行（6 请求 × incoming/pep_shadow_diff/completed）与归档 requestId 完全对应；`pep_shadow_diff` 明确 `msg="... (not enforced)"`。

### 4.2 `code=FEATURE_DISABLED` 的证据归属（关键限定）

- **服务端日志只记录 `statusCode=403`，不记录响应 body/code**；本 Agent 无法从服务端日志独立证明 A 的 `code` 值。
- A 的 `code=FEATURE_DISABLED` 来自归档页面截图 [`evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png`](evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png)（sha256 `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2`，219,381 B，1920×970；本次复算一致）。截图显示：身份 `00001509`、`roles=admin,mkt-listing-reviewer`、`tenants=tenant-a`；6 行均 `403`/`FEATURE_DISABLED`/与归档一致的 requestId。
- 同一镜像（`sha256:48684e18…`）的 B 夹具（`00002018`，TEST FIXTURE）在 `probe-responses.txt` 中记录到完整 body：G-F1 `FEATURE_DISABLED`；G-F2 另含 `details.gate=market.grant.enabled` / `details.operation=market.application.submit`（该文件 sha256 `b2eeb769…` 与文档一致，本次复核）。
- **结论**：A 的“403”有服务端独立证据；“403+code”中的 `code` 是**页面报告 + 同镜像 B 响应**的合成证据，不是 A 的服务端日志。关闭记录必须按此表述（G-F2 已如此写；G-F1 建议补同句，R-2）。
- **A 未断言 `details.gate/operation`**；页面/截图不含 details。该 details 由 B 验证，B 明确标注 TEST FIXTURE，不构成真人验收。

---

## 5. 业务表零写入与审计计数

### 5.1 计数与探针 ID（只读 SQL）

| 表 / 查询 | 窗口末基线 | 本次实测 | Δ | 判定 |
|---|---:|---:|---:|---|
| `market_grant` | 19 | **19** | 0 | 不变 |
| `market_listing` | 17 | **17** | 0 | 不变 |
| `approvals` | 33 | **33** | 0 | 不变 |
| `approval_decisions` | 34 | **34** | 0 | 不变 |
| `authz_log` | 1518 | **1520** | +2 | 节点 attest（§5.3） |
| `tenant_config` | 0 | **0** | 0 | 不变 |
| `market_grant WHERE grant_id='agr.ap1-probe'` | — | **0** | — | 无探针行 |
| `market_application WHERE application_id='appl.ap1-probe'` | — | **0** | — | 无探针行 |

- 各业务表最大时间戳均早于探针：`market_grant.created_at` `2026-12-02T03:05:22.205Z`、`market_listing.created_at` `2026-12-02T02:45:34.879Z`、`approvals.created_at` `2026-12-02T03:05:22.222Z`、`approval_decisions.decided_at` `2026-12-02T03:12:32.901Z`。
- `market_application` 全表 1 行（max `2026-12-02T03:04:29.552Z`），无 `appl.ap1-probe`。
- 其它含 requestId 的审计表未逐表重查；证据文档 §4 的“均为 0”未在本次逐表复算范围内（沿用归档结论，不影响业务表零写入）。

### 5.2 `authorization_decisions`：多行、非业务

| 范围 | 实测 | 判定 |
|---|---:|---|
| 归档轮次（`01:43:09` `/auth/me` + `01:43:10` 六探针） | **7** | 与文档一致 |
| 同一 SSO 窗口 `01:41:34` + `01:41:43` 前一轮（1 `/auth/me` + 6 探针） | **7** | 与文档一致 |
| **同一 SSO 窗口 `00001509` human DENY 合计**（`01:30–02:10`） | **14** | 与文档一致；不是“唯一新增 7 条” |
| 节点 `node.win.1` `mkt.session.read` 背景 DENY（`01:35–02:00`） | **100**（该窗口总 114，另 14 为 human） | 与文档一致；约 15 s/条 |
| 2026-12-02 B 夹具（`00002018`，`06:00–06:01`） | **32** | 与文档一致（单轮 6 条，多轮含读路径） |

- 以上行全部在 `authorization_decisions`，`DENY/NO_MATCHING_POLICY`（节点行为 `NO_ROLE_ASSIGNMENT`），**不是** `market_grant`/`market_listing`/`approvals`/`approval_decisions` 业务行。
- shadow PEP 在日志中明确 `not enforced`；真正的 403 来自 handler 首行 `assertWritesEnabled`。把 shadow DENY 说成“403 原因”是错误的；证据文档 §4.3 的定性正确。

### 5.3 `authz_log` +2

| id | when (UTC) | user_id | action | 判定 |
|---|---|---|---|---|
| 1518 | `2026-12-02T03:21:05.372Z` | `00001509` | `mkt.grant.revoke` | 窗口末基线行 |
| 1519 | `2026-12-02T12:34:14.544Z` | `node.node.win.1` | `dsh.resource.attest` | 节点 attest，与探针无关 |
| 1520 | `2026-12-02T22:34:15.464Z` | `node.node.win.1` | `dsh.resource.attest` | 同上 |

`authz_log WHERE when_ts >= '2026-12-03T01:43:00Z'` = **0**；探针时点后无 `authz_log` 行。与文档一致。

---

## 6. 一次性工具删除（独立复核）

### 6.1 删除前/后（服务器归档）

- `pre-delete.txt`：4 文件 `6841 / 43284 / 43485 / 7670` B，sha256 `8ce2225c…` / `f3182c77…` / `cb7ca83a…` / `4ea20ccf…`，与文档 §7.1 逐字一致。
- `post-delete.txt`：`deleted_at_utc=2026-12-03T01:50:35Z`；`HOST_DIR=GONE`；容器内 `ls /srv/console/tools/ap1/` → `No such file or directory`；`/opt/eaagp/console/dist/index.html` sha `4e36e6f2afa4b0474e42a7abebdfeaaa9df02c02a5e0f2d0a96d38f1bd94a513`。

### 6.2 本次实时 HTTP（只读 `GET`）

| URL | HTTP | 字节 | Content-Type | sha256 | 探针标题 |
|---|---|---:|---|---|---:|
| `/tools/ap1/ap1-real-sso-probe.html` | **200** | **491** | `text/html; charset=utf-8` | `4e36e6f2…`（= `dist/index.html`） | 0 |
| `/tools/ap1/ap1-real-sso-probe.ps1` | **200** | **491** | 同上 | 同上 | 0 |
| `/tools/ap1/ap1-real-sso-probe-wxwork.ps1` | **200** | **491** | 同上 | 同上 | 0 |
| `/tools/ap1/ap1-real-sso-probe-README.md` | **200** | **491** | 同上 | 同上 | 0 |
| `/tools/ap1/`（目录） | **200** | **491** | 同上 | 同上 | 0 |

- 200 不是“页面仍可访问”，而是 Caddy SPA 回退；判据“491 B + sha 与 `dist/index.html` 一致 + 页内探针标题 0 次”成立，5/5 路径实测一致。
- 证据文档 §7.3 的 4 个 URL/目录表为执行时终端输出，未落服务器证据文件（D-6）；**本次已独立复现全部 5 个路径**，并记录于本报告。建议 ops 追加一份 `post-delete-live.txt`（R-4，非阻断）。

---

## 7. 部署态与门序（只读）

| 项 | 实测 |
|---|---|
| 运行镜像 | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| 容器 | `deploy-governance-1`，`StartedAt=2026-12-02T05:59:46.118Z`，`RestartCount=0`，`running` |
| healthz | **200** |
| `.env.prod` | sha256 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，**46 行**，`MARKET_*` **0** 行 |
| 容器 env（实时 `printenv`） | `MARKET_GRANT_ENABLED` / `MARKET_LISTING_ENABLED` / `MARKET_APPLICATION_ENABLED` / `MARKET_SUBSCRIPTION_ENABLED` / `MARKET_SESSION_ENABLED` / `RUNTIME_IDENTITY_MODE` 均 **UNSET**；`AUTH_DISABLED=false` |
| Grant 门序 | `/app/dist/market/grant-api.js`：`assertWritesEnabled` 定义行 96；五个写 handler 首行调用行 **122/193/220/240/258** |
| G-F2 门序 | `/app/dist/market/application-api.js`：submit handler 行 **92** `assertWritesEnabled(grantEnabled, 'market.grant.enabled', {...})`，先于 Application gate/授权/租户/幂等 |
| Listing gate（补充） | `/app/dist/market/listing.js` `isMarketListingEnabled()` 为 fail-closed（`raw === 'true'||'1'||'on'||'yes'`）；`listing-api.js` 七个写 handler 首行均调用 `assertWritesEnabled` |

**Listing 代码等价性（本报告新增的独立证据）**：

```text
listing.js      : 48684e18 = 71f02de8866ba969547fbbc7cc0fe183e44957a23d0b104917617b967aa368ce
                  1e01f243 = 71f02de8866ba969547fbbc7cc0fe183e44957a23d0b104917617b967aa368ce（pre-ap1，同一字节）
listing-api.js  : 48684e18 = 4f9b13aabdf6bf957f5322e8d094bc7470ab87c9aac33b715ea7386447ebed19
                  1e01f243 = 4f9b13aabdf6bf957f5322e8d094bc7470ab87c9aac33b715ea7386447ebed19（同左）
```

即：AP-1 部署**没有改变 Listing gate 的任何字节**。结合 `MARKET_LISTING_ENABLED=UNSET`、`listing-api.js` 七处 handler 门序、以及 `1e01f243` 上已实测的 `POST /api/v1/market/listings → 403 FEATURE_DISABLED`（four-eye 关窗，requestId `658362d3-b6d7-4fe0-a0c6-4484cb574f67`），Listing 写口“行为不变”在**等价证据**上成立（R-1）。

---

## 8. 对关闭措辞的独立判断

### 8.1 G-F1：`CLOSED (real SSO verified)`

**判断：准确（在其限定范围内），SIGNED。**

- 支持：真人 `00001509`（human/tenant-a）下 create/submit/revoke/expire/activate **5/5 403**；6/6 含 G-F2 submit；业务表零写入；镜像/门序/环境未变；requestId 与决策行可对账。
- 限定一：**A 未跑读路径**（GET 200 / GET 不存在 404）。读路径由 B 夹具在**同镜像**（`48684e18`）覆盖（`ap-1-deployment-evidence.md` §6.4）；关闭措辞不应表述为“A 验证了读路径”。
- 限定二：**A 未在 `48684e18` 上重跑 Listing 写口 403**；SEC G-F1 §10 #4 含该子项。本报告以“Listing `dist` 字节与 `1e01f243` 完全一致 + 前镜像已实测 403 + env 仍 UNSET + 七处 handler 门序”补足等价证据，故**不构成安全缺口**；但单 Agent 签署 §3.1 #4 将该组合条件直接记为 PASS 而未说明该子项，属**记录不完整**（R-1，建议补注，不需要重跑；除非 SEC 明确要求字面探针）。
- 限定三：`code=FEATURE_DISABLED` 的归属见 §4.2（服务端只证 403）。关闭记录不应让读者以为服务端日志记录了 code。
- 限定四：`CLOSED (real SSO verified)` 不应被读成“A 单次运行满足 runbook §7.1 全部 PASS 判据”（该判据还要求 G-F2 details 与 JSON/TXT 证据；A 未断言 details，证据形态为截图）。G-F2 关闭记录已有此限定；G-F1 建议补同句（R-5）。

### 8.2 G-F2：`CLOSED (A verified 403+code; B verified details)`

**判断：逐字准确，SIGNED。**

- A：`POST /api/v1/market/applications/appl.ap1-probe/submit` → 服务端 **403**（requestId `e3c10e21…`，决策行同主体/租户）；`code` 见 §4.2 的页面报告限定。
- B：`probe-responses.txt`（sha `b2eeb769…`）记录同路由 **403 + `FEATURE_DISABLED` + `details.gate=market.grant.enabled` + `details.operation=market.application.submit`**；B 为 `00002018` 受控 JWT（TTL 300s），文件与 `probe-auth.txt` 均明确 `TEST FIXTURE — 不构成真人验收`；B 的 32 条决策行落在 `2026-12-02T06:00–06:01Z`，与本报告 §5.2 一致。
- B 与 A 同镜像/同容器：镜像 `48684e18`、`StartedAt=2026-12-02T05:59:46Z`、`RestartCount=0`；B 运行于 `06:01Z`，在容器启动之后。
- **没有**“A 已断言 details”或“A 单次运行满足 runbook 全部判据”的表述；该措辞是准确的，不需要修改。

### 8.3 T3 / 受控开窗回归：NOT RUN

**判断：记录准确，SIGNED（但需区分两个“T3”口径）。**

| 口径 | 状态 | 证据 |
|---|---|---|
| 仓库既有 `T3`（AP-2 §4.3 API Session 探针，条件执行） | **NOT RUN**（夹具不足） | AP-2 申请 §4.3/§5；本次 DB：`authorization_decisions` 无 `mkt.session.create` 行；`tenant_config=0` |
| AP-1 语境对应项：SEC G-F1 §10 #5 受控开窗回归（显式 `MARKET_GRANT_ENABLED=true` 正向回归） | **NOT RUN**（需另授权） | 证据文档 §9、单 Agent 签署 §3.1 #5；本次环境仍 UNSET，无开窗记录 |

- 两处均**未**被写成 PASS；未发现“HTTP 拒绝路径已验证”或“开窗回归已通过”的表述。
- 单 Agent 签署 §3.1 #5 写“NOT RUN（不阻塞关闭，按 SEC 原文属另授权）”；`sec-g-f1-review.md` §10 的引言字面是“任何一条未满足……G-F1 不得关闭”，而 §11.3 又把关闭条件列为三项。该“不阻塞”是**解释性口径**，建议在关闭记录中明确引用 §11.3 的三项关闭清单（或取得 SEC 书面口径），而不是声称 §10 原文允许（R-3，非阻断）。
- AP-2 `T3` 的 NOT RUN 不构成本次 AP-1 签署的缺口；它属于 AP-2 的验收口径，不能拿来推断 AP-1 的 HTTP 拒绝已验证。

### 8.4 shadow DENY 多行非业务写入

**判断：措辞准确，SIGNED。**

- 同一 SSO 窗口 **14 条 human DENY**（归档 7 + 前一轮 7），另有节点 `mkt.session.read` 背景 DENY（`01:35–02:00` 100 条），B 夹具 **32 条**；全部在 `authorization_decisions`，不是业务表行。
- 这些 shadow 决策在日志中 `not enforced`；403 来自 handler 的 `assertWritesEnabled`，不是 shadow DENY 的强制执行。
- “业务表零写入，shadow 决策审计多行”的表述成立；原“唯一新增 7 条”已被 D-1 修正，本次实测 14/32/100 与修正后文档一致。

### 8.5 第二签署人

- 本文件即 **SEC+QA 第二签署人**签署；签署人独立于：
  - 原始证据执行人（`f5dc1b5`）；
  - SEC+QA 合并复核（`cea41e7`）；
  - 单 Agent 自查签署（`42974ed` 的 countersign）；
  - 任务书标注的 `11fe8960` / `3c14d904`（本仓库不存在，未读取/未依赖）。
- 因此 QA/SEC 双签在**签署层面**成立（第一签署人=单 Agent 自查 countersign；第二签署人=本文件，独立复核）。本文件按任务书以“QA/SEC 双签第二人”身份签署；若治理进一步要求 QA 与 SEC 分属两个不同角色，应由 Manager 在归档时标注角色，这不改变第二人的独立性。
- `ap-1-real-sso-evidence.md` §10.4、countersign §1/§4、`post-p1-open-items.md` 中“第二人签字 PENDING”的状态字段应由 Manager/归档人同步更新（本签署不修改被审文件本身）。
- 双签成立**不等于**生产准入：AP-2/C1/四眼/Go-Live 仍按原计划另行授权，生产准入 **`NOT ADMITTED`**。

---

## 9. 残余与建议（均非阻断）

| ID | 级别 | 内容 | 建议 |
|---|---|---|---|
| **R-1** | P3（记录） | SEC G-F1 §10 #4 的 Listing 写口 403 子项未在 `48684e18` 重跑；单 Agent 签署 §3.1 #4 未说明。本报告以字节一致（`71f02de8…`/`4f9b13aa…`）、前镜像 403、env UNSET、七处 handler 门序补足等价证据 | 在关闭记录补一句“Listing 写口未重测，按字节一致 + 前镜像 403 等价”；若 SEC 要求字面探针，另授权一次 `POST /api/v1/market/listings` 403 探针 |
| **R-2** | P3（证据归属） | A 的 `code=FEATURE_DISABLED` 仅页面截图 + 同镜像 B 佐证；服务端日志只证 403。G-F2 已写明，G-F1 未写 | G-F1 关闭记录补同句（“A 的 code 来自页面报告；服务端独立证据为 403”） |
| **R-3** | P3（口径） | 受控开窗回归 NOT RUN 被记为“不阻塞关闭，按 SEC 原文属另授权”；SEC §10 字面与 §11.3 三项清单存在张力 | 关闭记录引用 §11.3 三项清单，或取得 SEC 书面口径；不要写成 §10 字面允许 |
| **R-4** | P3（证据自证） | D-6：491 B/sha 的删除后实测未落服务器文件；本次已独立复现全部 5 个路径 | 可选：追加 `post-delete-live.txt`（时间/URL/状态/字节/sha/标题计数） |
| **R-5** | P3（标签） | `CLOSED (real SSO verified)` 可能被误读为“runbook §7.1 全部 PASS”（A 未断言 details，证据形态为截图） | G-F1 关闭记录补一句范围限定，与 G-F2 的严格措辞对齐 |
| **R-6** | Info | 任务书引用的 `11fe8960` / `3c14d904` 不在本仓库对象库 | 若为外部/他仓签署物，归档时补路径/引用；不影响本报告独立性 |
| **R-7** | Info | “本人浏览器交互”非密码学证明；依赖 Human 陈述 + 截图 + `oauth_login_state` 时间相关性 | 保留现有边界表述，不升级为“已证明本人操作” |

---

## 10. NOT RUN / 复核限制

1. **未重跑探针**：未发送写请求；403/零写入来自归档证据 + 只读日志/DB。
2. **未验证 A 的响应 body 的服务端记录**：服务端日志只有 403；`code` 依赖归档截图与同镜像 B。
3. **未证明“浏览器交互”**：只有 Human 陈述 + `oauth_login_state` 时间相关性 + 页面截图。
4. **未跑 `npm test` / 未重跑 Listing 探针 / 未做受控开窗回归**。
5. **未做 AP-2/C1/四眼**：未执行、未放行、未评价。
6. **未逐条审计 580 条日志的 568 条 200 读请求**：按状态分布、12×403、7 个归档 requestId、6 个前一轮 requestId、6 个写路由做定向核对。
7. **未读取 `11fe8960`/`3c14d904`**：本仓库对象库不存在；本报告不依赖。
8. **未修改任何被审文件**：本报告为新增文件；证据文档/countersign 的状态字段由 Manager 同步。

---

## 11. 复现命令（本次实际使用）

```powershell
# 0) 生产只读访问
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" cocomao@10.0.6.185 "hostname; docker inspect deploy-governance-1 --format '{{.Image}} {{.State.StartedAt}} {{.RestartCount}}'"

# 1) 服务器证据 7 文件（经容器挂载只读）
#    docker exec deploy-governance-1 sh -c 'cd /data/node-task-evidence/ap1-real-sso-20261203 && sha256sum *'

# 2) DB 计数与探针 ID（全部 SELECT）
#    docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -A
#    select 'market_grant',count(*) from market_grant union all ...;

# 3) 7 个 requestId 的 authorization_decisions
#    select decided_at,request_id,subject,subject_kind,tenant_id,action,decision,reason,policy_version
#    from authorization_decisions where request_id in (...7 ids...) order by decided_at;

# 4) 同一 SSO 窗口 14 条 human / 节点 100 条 / B 32 条
#    select subject,count(*) from authorization_decisions
#    where decided_at >= '2026-12-03T01:35:00Z' and decided_at < '2026-12-03T02:00:00Z' group by 1;

# 5) 删除后 URL（只读 GET）
curl.exe -k -sS -o %TEMP%\ap1.html -w "%{http_code} %{size_download} %{content_type}\n" `
  https://eaagp.lcetron.com:4433/tools/ap1/ap1-real-sso-probe.html
# 200 491 text/html; charset=utf-8；sha256=4e36e6f2…；探针标题 0 次
```

| 指纹 | 值 |
|---|---|
| 生产镜像 | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| `.env.prod` | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` / 46 行 / `MARKET_*` 0 |
| 截图 | `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2` / 219,381 B |
| B `probe-responses.txt` | `b2eeb769f6af1c3858e492024b67bb4ccf45e8df526d9f5c706d6b8c30a16942` |
| 删除后 index | `4e36e6f2afa4b0474e42a7abebdfeaaa9df02c02a5e0f2d0a96d38f1bd94a513` / 491 B |

---

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：SEC+QA 第二签署人独立复核 AP-1 真人 SSO 证据；服务器 7 文件 sha/字节、`/auth/me` 与 7 个 requestId 决策、6/6 403、业务表计数/探针 ID、shadow 14/100/32、`authz_log` +2、删除后 URL、镜像/env/门序逐项复算；判定 G-F1/G-F2 关闭措辞在限定范围内准确，T3/受控开窗 NOT RUN 与 shadow 多行非业务写入记录准确；**SIGNED**；残余 R-1…R-7（P3/Info，非阻断） |
