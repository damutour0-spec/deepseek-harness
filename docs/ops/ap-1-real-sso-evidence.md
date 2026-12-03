# AP-1 真人 SSO 403 探针证据（A = 真人 SSO，2026-12-03）

- 状态：**PASS（A = 真人 SSO）**；G-F1 → `CLOSED (real SSO verified)`，G-F2 → `CLOSED (A verified 403+code; B verified details)`（2026-12-03 关闭，严格措辞见 §10.3）
- 日期：2026-12-03（Asia/Shanghai）；报告时间 **2026-12-03T01:43:12Z**（本地 09:43:12）；本文件 2026-12-03 按 SEC/QA 复核修正 D-1/D-2/D-4（§10）
- 主体：**黄国庆 `00001509`**（`human`，`tenant-a`，企业微信 SSO 本人登录）
- 关联：[`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md)、[`ap1-real-sso-probe-runbook.md`](ap1-real-sso-probe-runbook.md)、[`post-p1-open-items.md`](post-p1-open-items.md)、[`g-f1-grant-gate-default-failclosed.md`](g-f1-grant-gate-default-failclosed.md)、[`g-f2-application-submit-grant-gate.md`](g-f2-application-submit-grant-gate.md)、[`four-eye-real-acceptance-evidence.md`](four-eye-real-acceptance-evidence.md)

> **一句话：黄国庆本人完成企业微信 SSO 后，在真实浏览器会话下对 6 个已审核写入口各发送一次 `POST {}`（无 `Idempotency-Key`），6/6 返回 `403 FEATURE_DISABLED`；`market_grant` 19 / `market_listing` 17 / `approvals` 33 / `approval_decisions` 34 与 AP-1 窗口末逐项一致、探针 ID 零行（`authz_log` 1518→1520，仅 +2 条节点 attest）——即业务表零写入；`authorization_decisions` 的 shadow 决策审计为**多行**：归档轮次 7 条，同一 SSO 窗口合计 **14 条 human DENY**（归档 7 + `01:41` 轮 7），另有节点 `mkt.session.read` 周期背景 DENY 行；2026-12-02 B 夹具为 **32 条**（均非业务数据，§4.3）。并再次从服务端确认主体为 `00001509`/`tenant-a`。页面截图已入库（§8.2）。一次性探针页面与工具已从生产删除，四个 URL 均只回退到 `index.html`。**

---

## 1. 结论

| 项 | 结论 |
|---|---|
| A（真人 SSO） | **PASS**：`/auth/me` 200，页面报告 `userId=00001509`、`roles=admin,mkt-listing-reviewer`、`tenants=tenant-a`；服务端 `authorization_decisions` 同 requestId 记录 `subject=00001509`、`subject_kind=human`、`tenant_id=tenant-a` |
| G-F1 五写（create/submit/revoke/expire/activate） | **PASS**：5/5 `HTTP 403` + `code=FEATURE_DISABLED` |
| G-F2 Application submit | **PASS**：`HTTP 403` + `code=FEATURE_DISABLED`（A 的页面判定口径为 403 + 错误码；`details.gate/operation` 由 B 夹具同镜像覆盖，A 未单独断言，见 §3 注与 §10.3） |
| 业务写入 | **零写入**：`market_grant` 19、`market_listing` 17、`approvals` 33、`approval_decisions` 34 与窗口末逐项一致；`agr.ap1-probe`/`appl.ap1-probe` 行数均为 0 |
| 审计写入 | `authz_log` 1518→**1520**（+2 为节点资源 attest，与探针无关；探针时点后 0 行）；`authorization_decisions` **归档轮次 +7**、同一 SSO 窗口 **14 条 human DENY**（归档 7 + `01:41` 轮 7）、另有节点 `mkt.session.read` 后台 DENY；B 夹具 **32 条**（非业务数据，见 §4.3） |
| 一次性工具 | **已删除**：生产 `ap1/` 目录整体移除；4 个 URL 删除后均返回 200 `index.html` SPA 回退（491 B，sha 与 `dist/index.html` 一致），不再提供页面/脚本 |

> 本证据是**技术探针证据**，不替代 QA/SEC 的独立复核；G-F1/G-F2 的状态更新不等于生产准入，AP-2/C1/四眼仍按原计划另行授权。

---

## 2. 身份与时间

| 项 | 值 |
|---|---|
| 主体 | `00001509`（黄国庆） |
| 服务端身份 | `human`；`tenant-a`；`/auth/me` HTTP 200 |
| 页面报告身份 | `sub=00001509`；`roles=admin,mkt-listing-reviewer`；`tenants=tenant-a`（一次性页面，截图 §8.2） |
| 登录方式 | 黄国庆**本人在浏览器**完成企业微信 SSO；Agent 未代登、未接触口令/验证码、未解码或复用 token |
| 报告时间 | `2026-12-03T01:43:12Z`（页面报告 `01:43:12.673Z`） |
| `/auth/me` 服务端时间 | `2026-12-03T01:43:09.515Z`，requestId `2262116a-9990-4dec-b7f2-61b2bbea01a6` |
| 六探针服务端时间 | `2026-12-03T01:43:10.464Z`–`01:43:10.539Z` |
| 截图 | **已入库**：[`evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png`](evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png)（原附件 sha256 `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2`，219,381 B，1920×970）；**仅作 Browser 交互/页面报告佐证**，服务端日志与 `authorization_decisions` 为权威证据（§8.2） |

身份的双重佐证：

1. 页面报告（由 H5 工具读取 `/auth/me` 后生成）记录 `userId=00001509`；
2. 服务端 `authorization_decisions` 中，本次 `/auth/me` 与 6 个写请求的同一 requestId 均记录 `subject=00001509`、`subject_kind=human`、`tenant_id=tenant-a`（§5）。

---

## 3. 六个入口结果（A 真人 SSO，`2026-12-03T01:43:10Z`）

| # | ID | Method / Path | HTTP | code | requestId |
|---|---|---|---|---|---|
| 1 | `G-F1-create` | `POST /api/v1/market/agent-grants` | 403 | `FEATURE_DISABLED` | `29ab68bd-caff-4d51-af04-50ad8e8f2e70` |
| 2 | `G-F1-submit` | `POST /api/v1/market/agent-grants/agr.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `354df184-0a57-4df6-819d-ccd0bb96ea62` |
| 3 | `G-F1-revoke` | `POST /api/v1/market/agent-grants/agr.ap1-probe/revoke` | 403 | `FEATURE_DISABLED` | `fb4acf53-8ab5-4998-8938-7845f1feff6a` |
| 4 | `G-F1-expire` | `POST /api/v1/market/agent-grants/agr.ap1-probe/expire` | 403 | `FEATURE_DISABLED` | `a6c1e8f0-423a-4099-9e41-d7843293fce1` |
| 5 | `G-F1-activate` | `POST /api/v1/market/agent-grants/agr.ap1-probe/activate` | 403 | `FEATURE_DISABLED` | `524b2ecf-e156-4e32-994f-8931f4061f3b` |
| 6 | `G-F2-submit` | `POST /api/v1/market/applications/appl.ap1-probe/submit` | 403 | `FEATURE_DISABLED` | `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4` |

说明：

- 请求均为 `POST`、`Content-Type: application/json`、body 固定 `{}`、**不带 `Idempotency-Key`**、不带 `Authorization`；6 个入口各一次，无重试、无 2xx/3xx。
- `agr.ap1-probe` / `appl.ap1-probe` 是故意不存在的探针 ID；即使 gate 意外缺失也不会形成正常业务写入。
- **G-F2 details 注**：本次一次性页面仅在 `403 + code=FEATURE_DISABLED` 上判定 PASS，未单独断言 `details.gate=market.grant.enabled` / `details.operation=market.application.submit`；该 details 已由 AP-1 的 B 夹具证据（[`ap-1-deployment-evidence.md`](ap-1-deployment-evidence.md) §6.3）与代码覆盖，真人运行不重复声明。
- 页面报告时间 `01:43:12Z` 晚于最后一笔探针 `01:43:10.539Z`，与服务端日志一致。
- 附注：同一 SSO 窗口内 `01:41:43Z` 还有一组相同 6 入口的请求（同样 6×403、`subject=00001509`，见 §8）；本次归档以 `01:43:12Z` 页面报告为准，前一组不影响结论。

---

## 4. 只读核对：无业务写入

### 4.1 计数对比（基线 = AP-1 窗口末 `2026-12-02T06:05Z`）

| 表 | 窗口末 | 2026-12-03 核对 | Δ | 判定 |
|---|---:|---:|---:|---|
| `market_grant` | 19 | 19 | 0 | 不变 |
| `market_listing` | 17 | 17 | 0 | 不变 |
| `approvals` | 33 | 33 | 0 | 不变 |
| `approval_decisions` | 34 | 34 | 0 | 不变 |
| `authz_log` | 1518 | 1520 | **+2** | 与探针无关（见 §4.2） |
| `tenant_config` | 0 | 0 | 0 | 不变 |

- `market_grant WHERE grant_id='agr.ap1-probe'` = **0**；
- `market_application WHERE application_id='appl.ap1-probe'` = **0**；
- 各业务表最大时间戳均早于探针：`market_grant` `2026-12-02T03:05:22Z`、`market_listing` `2026-12-02T02:45:34Z`、`approvals` `2026-12-02T03:05:22Z`、`approval_decisions` `2026-12-02T03:12:32Z`；
- 不存在 `token_tenant` 表。实际租户相关表为 `tenants`、`user_tenants`、`tenant_config`；`tenant_config` 仍为 0 行。

### 4.2 `authz_log` +2 的来源

| id | when (UTC) | user_id | action | 说明 |
|---|---|---|---|---|
| 1518 | 2026-12-02T03:21:05Z | `00001509` | `mkt.grant.revoke` | 窗口末基线行 |
| 1519 | 2026-12-02T12:34:14Z | `node.node.win.1` | `dsh.resource.attest` | 节点资源 attest，与探针无关 |
| 1520 | 2026-12-02T22:34:15Z | `node.node.win.1` | `dsh.resource.attest` | 同上 |

`authz_log WHERE when_ts >= '2026-12-03T01:43:00Z'` = **0**：探针没有写 `authz_log`（gate 位于 `requireAction` 之前）。

### 4.3 `authorization_decisions` 的 shadow 决策审计（非业务数据；计数已修正）

本次归档轮次的 6 个写探针 + 1 次 `/auth/me` 在路由 shadow PEP 上各产生 1 条 `authorization_decisions` 记录（共 7 条），均为 `DENY` / `NO_MATCHING_POLICY`，`policy_version=pol_b4f7a1faecddb674`：

| 范围 | 条数 | 说明 |
|---|---:|---|
| 归档轮次（`01:43:09` `/auth/me` + `01:43:10` 六探针） | 7 | 本文件 §5.1 逐条列出 |
| 同一 SSO 窗口 `01:41` 轮（`/auth/me` + 六探针，`01:41:34`/`01:41:43`） | 7 | 同一主体 `00001509`、同 6 路由；见 §8.3 |
| **同一 SSO 窗口合计 human DENY** | **14** | 归档 7 + `01:41` 轮 7；不是“唯一新增 7 条” |
| 节点 `mkt.session.read` 周期背景 DENY | 持续背景行（约每 15 s 1 条） | `node.node.win.1` 心跳/读路径，非本探针触发；复核窗口 `01:35–02:00` 内 114 条中 100 条为节点行 |
| 2026-12-02 B 夹具（`00002018`，`06:00–06:01`） | **32** | 多轮（含读路径）；其中单轮 6 条，见 `ap-1-deployment-evidence.md` §6.3 |

- 这 14 条（以及节点背景行、B 夹具行）全部是**安全决策审计**，不是 `market_grant`/`market_listing`/`approvals`/`approval_decisions` 等业务行；handler 的 `assertWritesEnabled` 仍在第一条语句返回 403，业务逻辑未执行。
- 因此本文件的“无写入”均指**业务表零写入**；如验收口径要求“任何表零新增行”，该口径不成立——准确表述是“业务表零写入，shadow 决策审计多行（同一 SSO 窗口 14 条 human DENY + 节点后台 DENY 行）”。该表述已按 SEC/QA 复核 D-1 修正（§10.2），不改变 6/6 403、零业务写入的结论。

其他含 `request_id`（或 `revocation_request_id`）的审计表按同一组 requestId 核对，均为 **0**：`audit_event`、`asset_audit_event`、`erp_audit_event`、`flt_resource_access_event`、`flt_dsh_resource`、`tool_invocations`、`task_cancel_request`、`impact_analyses`、`role_definition_revision`、`schema_validations`。

---

## 5. requestId 对应的服务端审计

### 5.1 `authorization_decisions`（requestId → 主体/动作/决策）

| decided_at (UTC) | requestId | decision id | subject | tenant | action | decision / reason |
|---|---|---|---|---|---|---|
| 01:43:09.522 | `2262116a-9990-4dec-b7f2-61b2bbea01a6` | `dec_1ec3ff4d-c58a-42d5-b4af-a2fdcc1b6290` | `00001509` | `tenant-a` | `sec.membership.read` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.470 | `29ab68bd-caff-4d51-af04-50ad8e8f2e70` | `dec_68607471-d748-48dc-bedc-8ebcc261a485` | `00001509` | `tenant-a` | `mkt.grant.request` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.484 | `354df184-0a57-4df6-819d-ccd0bb96ea62` | `dec_befad791-ff1d-4cbb-865b-dbc8a69699ef` | `00001509` | `tenant-a` | `mkt.grant.request` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.498 | `fb4acf53-8ab5-4998-8938-7845f1feff6a` | `dec_4dbcdb5d-d363-43b2-b6b2-dbd1b3152880` | `00001509` | `tenant-a` | `mkt.grant.revoke` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.512 | `a6c1e8f0-423a-4099-9e41-d7843293fce1` | `dec_e5043e86-b633-4ac2-9e97-e6c0ac5d81d4` | `00001509` | `tenant-a` | `mkt.grant.manage` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.525 | `524b2ecf-e156-4e32-994f-8931f4061f3b` | `dec_4fce62b8-b1e1-47e6-8f53-618ad3f46fe4` | `00001509` | `tenant-a` | `mkt.grant.manage` | `DENY` / `NO_MATCHING_POLICY` |
| 01:43:10.539 | `e3c10e21-9415-4b6f-b1ff-f064aecf2bb4` | `dec_758ae594-ff6f-47cd-a6f3-f59e64da8fc2` | `00001509` | `tenant-a` | `mkt.grant.request` | `DENY` / `NO_MATCHING_POLICY` |

### 5.2 governance stdout（无 token/cookie/body）

每个 requestId 在容器日志中均有 `incoming request` → `pep_shadow_diff`（shadow，未 enforce）→ `request completed` `statusCode=403`；没有 2xx/3xx、没有 5xx。完整 18 行摘录保留在服务器 `probe-requests.txt`。

### 5.3 没有 `authz_log`/`audit_event` 行

gate 先于 `requireAction`/租户解析/字段校验/幂等/事务，故 `authz_log` 与 `audit_event` 无对应行；就归档的 7 个 requestId 而言，服务端唯一审计痕迹是 `authorization_decisions`（§5.1）与容器 stdout（§5.2）；此外表内另有同一窗口 `01:41` 轮 human 行与节点后台行（§4.3）。

---

## 6. 与 B（TEST FIXTURE）的区别

| 项 | A（本文件） | B（AP-1 窗口，`ap-1-deployment-evidence.md`） |
|---|---|---|
| 主体 | `00001509` 真人本人 | `00002018` 受控测试 JWT |
| 认证 | 交互式企业微信 SSO（本人浏览器） | 容器内 `JWT_SECRET` 签发，TTL 300s |
| 时间 | 2026-12-03T01:43:10Z | 2026-12-02T06:01:00Z |
| 结果 | 6/6 `403 FEATURE_DISABLED` | 6/6 `403 FEATURE_DISABLED` |
| 性质 | **真人真实主体验收证据** | **TEST FIXTURE，不构成真人验收**（保留为回归证据） |

G-F1/G-F2 的“真实主体”缺口由 A 补齐；B 继续作为同一部署的回归证据，不被撤回或覆盖。

---

## 7. 一次性探针页面与工具的删除

### 7.1 删除前（`2026-12-03T01:50:27Z`）

| 文件（`/opt/eaagp/console/dist/tools/ap1/`） | 大小 | sha256 |
|---|---:|---|
| `ap1-real-sso-probe.html` | 6841 | `8ce2225ce532003638bf31d24913e23205ec082190c3347efc13d9ca80fc5dfd` |
| `ap1-real-sso-probe.ps1` | 43284 | `f3182c77d1f8800389070ce19982be75f24903dc2927f387991e9999ec0d8aff` |
| `ap1-real-sso-probe-wxwork.ps1` | 43485 | `cb7ca83a507fb22c54e3007fbd1c1109664e98ef1d3132737073b4ab3a5dfb24` |
| `ap1-real-sso-probe-README.md` | 7670 | `4ea20ccf4b3513c03759c7ebd3db1171d6b031f5792ef6d57d6825976120c91e` |

### 7.2 删除与核验（`2026-12-03T01:50:35Z`）

- 主机目录：`HOST_DIR=GONE`；容器内 `docker exec deploy-caddy-1 ls /srv/console/tools/ap1/` → `No such file or directory`；
- `/opt/eaagp/console/dist` 下 `find -iname '*ap1*'` 无结果；
- 服务器证据日志**保留**：`/opt/eaagp/evidence/ap1-real-sso-20261203/`。

### 7.3 删除后 HTTP 核验

| URL | HTTP | Content-Type | 字节 | 实际内容 |
|---|---|---:|---|---|
| `/tools/ap1/ap1-real-sso-probe.html` | 200 | `text/html; charset=utf-8` | 491 | `index.html` SPA 回退（sha `4e36e6f2…`） |
| `/tools/ap1/ap1-real-sso-probe.ps1` | 200 | `text/html; charset=utf-8` | 491 | 同上 |
| `/tools/ap1/ap1-real-sso-probe-wxwork.ps1` | 200 | `text/html; charset=utf-8` | 491 | 同上 |
| `/tools/ap1/ap1-real-sso-probe-README.md` | 200 | `text/html; charset=utf-8` | 491 | 同上 |
| `/tools/ap1/`（目录） | 200 | `text/html; charset=utf-8` | 491 | 同上 |

- **不是 404**：Caddy 对未知路径执行 SPA 回退；判据是回退体 **491 字节且 sha256 与 `/opt/eaagp/console/dist/index.html` 完全一致**（`4e36e6f2afa4b0474e42a7abebdfeaaa9df02c02a5e0f2d0a96d38f1bd94a513`）；
- 回退体内探针标题 `AP-1 真人 SSO 403 探针` 出现次数为 **0**，页面/脚本不再可获取；
- 删除前同一路径的 `.html` 为 6841 B、`.ps1` 为 43284 B、`-wxwork.ps1` 为 43485 B、README 为 7670 B，均可正常下载；删除后全部变为 491 B 的 `index.html`。

本地一次性页面/脚本（`deploy/ap1-real-sso-probe.html`、`deploy/ap1-real-sso-probe-wxwork.ps1`）同步删除；仓库中已跟踪的 `deploy/ap1-real-sso-probe.ps1` 作为历史工具保留（服务器副本已删除），runbook 标记为已执行/已退役。

---

## 8. 证据位置

### 8.1 服务器（root:root，目录 700 / 文件 600）

`/opt/eaagp/evidence/ap1-real-sso-20261203/`

| 文件 | 大小 | sha256 |
|---|---:|---|
| `governance-probe-window.log` | 301657 | `1ddc1ada55dd80740e4f529e10632f6501ceac490a20efd4c48864a23c7513c0` |
| `probe-requests.txt` | 5661 | `cca2c3ac65fdfaf83b05c98fe460071361c4da162d71fab3bdfb60881c320be8` |
| `authorization-decisions.txt` | 985 | `dace7d3d8dc8041e671dfc198cbb0d1a261b59aff0f338e0393eab3892c1acd8` |
| `db-counts.txt` | 853 | `78d053bf6774b7c481b6246ed3ce6ca4744e8b92fec6f453dd328bad157133ff` |
| `env-healthz.txt` | 155 | `1d87d633fb66e3c0ca2894d3851f269aaa6d3bce1bf93b6bd7def2b755431668` |
| `pre-delete.txt` | 1433 | `69132d4bb6a5ad99b8af921b588971aadb281ff741727520777e655a1405d256` |
| `post-delete.txt` | 768 | `8f2193cb10db9ab77f77be315f0c5ac3c53b52026f80d8567105d1b025abb4e3` |

`env-healthz.txt` 归档说明（D-2 更正）：

- 该文件（155 B，sha256 `1d87d633…`）**实际只含三节**：`AUTH_DISABLED=false`、运行镜像 digest `sha256:48684e185c05…`、`healthz=200`；
- 该文件**不含** `MARKET_*`，也**不含** `RUNTIME_IDENTITY_MODE`；
- “`MARKET_*` / `RUNTIME_IDENTITY_MODE` 共 5 项 gate/env 均为 UNSET”的结论，来自 SEC+QA 复核时对容器的**实时只读 `printenv`**（[`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md) §3.6 / D-2），**不是**该归档文件的自证内容；
- 本文件此前把实时结论写成归档文件内容，属于文档表述错误；现按事实拆分标注，**未伪造、未补写、未改动**服务器归档文件。事实结论不变：与 AP-1 部署状态一致，本次未改 env/gate/镜像。

### 8.2 仓库

- 本文件：`docs/ops/ap-1-real-sso-evidence.md`；
- 关联历史证据：`docs/ops/ap-1-deployment-evidence.md`（B 夹具 + 部署/迁移/B1+R2）、`docs/ops/evidence/ap1-real-sso-publish-20261202/`（页面/脚本发布证据）；
- 页面截图（D-4 归档）：`docs/ops/evidence/ap1-real-sso/ap1-real-sso-probe-20261203T014312Z.png`（219,381 B，1920×970，sha256 `fa6c217812e635129ec04f53e0f9b37d1a38aa74c1c086974c8b857a10a85ed2`，与 Human 提供的原附件逐字节一致）；归档说明/6 行 requestId 见同目录 [`README.md`](evidence/ap1-real-sso/README.md)；
- 截图**仅作 Browser 交互与页面报告佐证**，不替代服务端日志、`authorization_decisions` 与只读 DB 证据；仓库内不含 token/cookie/body。

### 8.3 附注：`01:41:43Z` 的前一组运行

服务端日志/审计在 `01:41:34Z` 另有 1 次 `/auth/me` 200（requestId `7632d567-4a0a-413e-a32c-cb5c653b4f04`）与 `01:41:43Z` 的 6 个同路由请求（6×403、`subject=00001509`）。本文件以 `01:43:12Z` 的页面报告与对应 requestId 为归档口径；前一组不影响“6/6 403、无业务写入”的结论，也不改变主体/租户判定。

---

## 9. 明确 NOT RUN / 边界

- AP-2（写 `tenant-a` 覆盖行）、B2/B3：**NOT RUN**；
- C1 `RUNTIME_IDENTITY_MODE=enforce`：**NOT RUN**；
- 修改 `.env.prod`/compose/容器 env/Secret、开/关 `MARKET_*`：**NOT RUN**（本次只读核对确认未变）；
- 部署/重建/重启：**NOT RUN**；业务写入：**未发生**（业务表 0 行；`authorization_decisions` 审计多行见 §4.3，非业务数据）；
- QA/SEC 对本次 A 证据的独立复核：**已完成只读复核**（[`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)，CONDITIONAL PASS）；D-1/D-2/D-4 的修正由 [`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md) 记录；**第二人独立签署仍 NOT RUN**（单 Agent）；
- 截图归档：**已完成**（§8.2）；证据访问控制仍由 Human/ops 按内部规范管理；
- 本文件**不构成**生产准入、G1-B/C1 放行或四眼验收。

---

## 10. 复核、签署与关闭

### 10.1 SEC+QA 复核

- 独立只读复核：[`sec-qa-ap-1-real-sso-review.md`](sec-qa-ap-1-real-sso-review.md)（commit `cea41e7`，2026-12-03）；总体 **CONDITIONAL PASS**（安全实质 PASS；证据包/关闭记录附条件）。
- 服务器 7 文件大小/sha256、A 身份、6/6 403、业务表零写入、requestId↔`authorization_decisions` 均 PASS。

### 10.2 复核缺陷处置（D-1 / D-2 / D-4）

| ID | 处置 | 本文件落点 |
|---|---|---|
| D-1 | `authorization_decisions` 计数改为：归档轮次 7；同一 SSO 窗口合计 **14 条 human DENY**（归档 7 + `01:41` 轮 7）；另有节点 `mkt.session.read` 背景 DENY；B 夹具 **32 条**。删除“唯一新增 7 条”表述 | §1 审计写入、§4.3、§8.3 |
| D-2 | 如实标注 `env-healthz.txt` 不含 `MARKET_*`/`RUNTIME_IDENTITY_MODE`；“5 项 UNSET”为 SEC/QA 实时只读 `printenv` 结论，未伪造归档文件 | §8.1 |
| D-4 | 用户提供的探针页面截图入库（sha256 `fa6c2178…`，219,381 B），同目录 README 记录时间/身份/6 行 requestId；明确仅作 Browser 交互佐证 | §2、§8.2、`evidence/ap1-real-sso/README.md` |

- D-3（G-F2 details）以本轮关闭措辞处理；D-5 已补 `/auth/me` decision id；D-6（491 B/sha 未落服务器文件）保留为 P3 证据自证性说明，不改变结论。

### 10.3 关闭记录（严格措辞）

- **G-F1 → `CLOSED (real SSO verified)`**：真人 `00001509` 下五写 create/submit/revoke/expire/activate **5/5 `403 FEATURE_DISABLED`**；G-F2 submit 亦 `403`；业务表零写入；部署镜像 `sha256:48684e18…` 与门序已复核。
- **G-F2 → `CLOSED (A verified 403+code; B verified details)`**：A（真人）只验证 **`403` + `code=FEATURE_DISABLED`**；`details.gate=market.grant.enabled` / `details.operation=market.application.submit` 由**同一镜像（`sha256:48684e18…`）、同一部署的 B 夹具（`00002018`，TEST FIXTURE）**验证。**不得**表述为“A 已断言 details”或“A 单次运行满足 runbook 全部 PASS 判据”。

### 10.4 签署状态

- 本文件与修正由执行 Agent 完成，并与 [`qa-ap-1-real-sso-countersign.md`](qa-ap-1-real-sso-countersign.md) 一并归档；
- 该 QA 复核签署为**单 Agent 自查签署**（非独立第二人）；若治理要求 QA/SEC 双签，仍 **PENDING**，不得以本文件替代第二人签字。
- 关闭不等于生产准入：AP-2/C1/四眼/Go-Live 仍按原计划另行授权，生产准入维持 **`NOT ADMITTED`**。

---

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：A 真人 SSO 补证 PASS（`00001509`、`01:43:12Z`、6/6 `403 FEATURE_DISABLED`）；只读计数对比（业务表 0 写入，`authz_log` +2 为节点 attest，`authorization_decisions` +7 为 shadow 审计）；requestId 与服务端审计对应；一次性 `ap1/` 工具删除及 SPA 回退核验；服务器证据目录登记 |
| 2026-12-03 | 按 SEC/QA 复核修正 D-1/D-2/D-4：`authorization_decisions` 改为归档 7 + 同窗口 7 = **14 条 human DENY**（另有节点后台 DENY、B 夹具 32 条）；`env-healthz.txt` 归档内容如实拆分（不含 `MARKET_*`/RIT）；页面截图入库并补 README；补 `/auth/me` decision id；G-F1/G-F2 改为 **CLOSED**（G-F2 details 严格归因 B 夹具）；新增 §10 复核/签署。 |
