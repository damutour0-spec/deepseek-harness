# SEC+QA 独立复核：AP-2 `tenant-a` 订阅门单行写入（`D3-20261203-03`）

- 复核类型：**SEC + QA 合并独立只读复核**（不部署、不改配置/数据、不执行 AP-2/AP-4/C1）
- 授权：Human 于 2026-12-03 指定本 Agent 对 AP-2 作独立复核，**替代原工单指定的黄国庆（`00001509`）技术复核**；最终由 Human 确认
- 复核对象：[`ap-2-execution-evidence.md`](ap-2-execution-evidence.md)（HEAD `9fb4630`；本地/服务器 sha256 `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd`，39,930 B）
- 复核窗口：AP-2 重写窗口 **`D3-20261203-03`**（2026-12-03 11:40:00–11:40:11 +08 / 03:40:00–03:40:11Z）；AP-4 回滚窗口 `D3-20261203-02`
- 执行人：**刘国良（企业微信 userid `00002018`）**；本报告复核人**独立于执行人 00002018 与执行 Agent**（详见 §1）
- 仓库基线：HEAD `9fb4630c34860d39fac7b9a0e80fccf8db62287c`（分支 `docs/d-h-erp-ssh-rotation-runbook`）
- 服务器：`10.0.6.185`（`EAAGP`）；`deploy-governance-1`、`deploy-postgres-1`；库 `mfg_governance`
- 复核时间：2026-12-03 12:28–12:50 +08（`2026-12-03T04:28Z`–`04:50Z`）
- 复核方法：SSH 只读 → 生产 DB 仅 `SELECT` → 容器内 `node --input-type=module -e` 解析器实跑（不落文件）→ 证据目录逐文件 `sha256sum` 与 `00-MANIFEST.txt`/文档 §14.9 对账 → 容器/镜像/env/healthz 只读核对
- 边界：本报告**不构成**生产准入、C1/Enforce、四眼验收或 Go-Live 批准；生产准入仍 **`NOT ADMITTED`**

> **一句话：`tenant_config` 行、元数据、运行时解析、业务计数、env/镜像/healthz 与 34 个服务器证据文件均可独立复现，T3/T4 的 `NOT RUN` 记录准确，未发现伪造、漂移或范围外写入。结论 `SIGNED`（独立复核），建议 Human 确认；残余为 T3/T4 `NOT RUN`、R-1、R-4，以及本次新发现的证据目录权限 O-1。**

---

## 0. 结论摘要

**总体：`SIGNED`（独立 SEC+QA 复核；附非阻断残余 T3/T4 `NOT RUN`、R-1、R-4、O-1）。**

| 项 | 独立复核结论 |
|---|---|
| T1 DB 行 / 隔离 / 类型 / 元数据 | **PASS** — 1 行 `tenant-a/market.subscription.required`；`true`、`jsonb_typeof=boolean`、`revision=1`、`updated_by=00002018`、`note` 含 `D3-20261203-03` + `00002018`；其他租户/键 **0**，坏元数据 **0** |
| T2 运行时解析 | **PASS（本次实跑）** — `tenant-a required=true source=tenant`；`default required=false source=global`；`ignored=null` |
| T5 计数 / 无副作用 | **PASS** — grant 19 / listing 17 / approvals 33 / decisions 34 / authz_log 1520 / tenant_config 1 / migrations 70；subscription 0、session 72；tenant-a ACTIVE Grant 0 |
| 环境 / 容器 | **PASS** — `.env.prod` sha `044eb636…`、46 行、`MARKET_*` 0 键；容器 5 个 `MARKET_*` + `RUNTIME_IDENTITY_MODE` 均 `UNSET`；`AUTH_DISABLED=false`；镜像 `sha256:48684e18…`；`StartedAt=2026-12-02T05:59:46.118Z`、`RestartCount=0`；healthz **200** |
| 证据完整性 | **PASS** — 服务器 34 文件；manifest 33 条逐项匹配（manifest 自身不自列，正常）；§14.9 的 **19/19** sha256 与服务器一致；服务器证据文档 sha `cf831bad…` = 本地 HEAD 文档 |
| T3 HTTP 403 | **`NOT RUN`（记录准确）** — 无 T3 产物；tenant-a ACTIVE Grant=0，未造夹具；未声称 HTTP 拒绝已验证 |
| T4 审计 | **变更审计按实际成立；拒绝审计 `NOT RUN`（记录准确）** — 行元数据 + `evidence.json` + manifest；窗口内仅既有后台 `mkt.session.read/DENY/node`，`mkt.session.create` = 0 |
| 独立性 | **PASS（声明 + 方法可复核）** — 独立 Agent 会话、未参与执行/AP-4、未使用执行人身份；只读访问；详见 §1 |
| **结论** | **`SIGNED`** — AP-2 配置与证据链正确；T3/T4 `NOT RUN` 与 R-1/R-4 如实保留；**建议 Human 确认** |
| 生产准入 | **`NOT ADMITTED`（不变）** |

---

## 1. 复核范围、独立性与边界

### 1.1 本次实际执行

1. **SSH 只读**：`ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185`；仅执行查看/`sha256sum`/`curl GET`/`stat`。
2. **生产 DB**：`docker exec deploy-postgres-1 psql -U mfg -d mfg_governance`；全部为 `SELECT`，未执行 `INSERT/UPDATE/DELETE/DDL`。
3. **运行时解析**：`docker exec -w /app deploy-governance-1 node --input-type=module -e '…'`，直接 `import` 已部署的 `/app/dist/market/subscription.js` 与 `pg`，用 `DATABASE_URL` 建只读查询 Pool；**未在容器/主机落任何探针文件**（不同于归档探针的临时文件方式）。
4. **证据目录**：`docker exec -u 0 deploy-governance-1 sh -c 'cd /data/node-task-evidence/ap-2-apply && sha256sum ./*'`；只读 `cat`/`grep`；未写、未改、未补录。
5. **环境/容器**：`sha256sum .env.prod`、`docker inspect`、`printenv`（只打印键名/值，未打印 Secret）、`curl` healthz。
6. **文档对账**：把服务器 manifest、§14.9 与本地 HEAD 文档三方哈希做程序化比对；读取 AP-4 的 T1/T2/T4/verify/rollback 日志核对。

### 1.2 独立性声明（对执行人 `00002018` 与执行 Agent）

- 本报告由**另一次独立 Agent 会话**完成；该会话**未参与** 2026-12-03 的 AP-2/AP-4 执行、脚本编写、证据采集或签署单起草，也**未使用执行人 `00002018` 的企业微信/浏览器/会话身份**。
- 复核只使用部署主机只读 SSH 与 DB `SELECT`；未调用任何写接口、未向 `tenant_config` 写入、未执行 apply/rollback/verify 脚本、未改 `.env.prod`/compose/容器 env/Secret、未重启/重建容器。
- 与执行侧共享的仅是**基础设施访问路径**（部署密钥、`cocomao` 账号、`docker` 组、`mfg` 只读查询）；这不是执行角色的共享，也不影响对事实的独立复算。
- **限制**：无法用密码学方法证明 03:40 输入命令的人就是 `00002018` 本人；该点依赖 `users` 表（`00002018`=刘国良、`active`、tenant-a default）、行内 `updated_by`、`note`、脚本 `evidence.json` 与 manifest 的相互印证。本报告不把“执行人身份”写成超出证据能力的结论。

### 1.3 本次未执行（NOT RUN）

1. **未重跑** AP-2/AP-4 的 apply/rollback/verify 脚本，也未重放 T1/T5 的写后断言脚本；T1/T5 由本次独立 `SELECT` 重新取得。
2. **未执行 T3** HTTP `POST /api/v1/market/sessions` 探针；**未执行 T4 拒绝审计**（无 T3）。
3. **未发送任何写请求**、未造 Grant/Subscription/审批/JWT/Listing 夹具。
4. **未做代码回归**：未跑 `npm test`/`tsc`；本次是生产证据复核，不是代码测试。
5. **未改任何文档以外的生产对象**；本报告只新增/更新仓库文档。
6. **未验证** 归档日志中每条 PostgreSQL 语句的客户端来源；以服务器归档 + 当前状态为准。

---

## 2. T1：DB 行、隔离、类型与元数据

### 2.1 行内容（只读 `SELECT`，2026-12-03T04:28Z 左右）

> 下行含两个派生列：`value::text` 与 `jsonb_typeof(value)`；其余为表列。

```text
tenant-a|market.subscription.required|true|boolean|1|00002018|D3 acceptance window=D3-20261203-03 operator=00002018|2026-12-03 03:40:11.983712+00
```

| 子项 | 期望 | 实测 | 判定 |
|---|---|---|---|
| 行数 | 1 | **1** | PASS |
| 租户 / 键 | `tenant-a` / `market.subscription.required` | 一致 | PASS |
| 值 / 类型 | JSONB `true` / boolean | `value::text=true`，`jsonb_typeof=boolean` | PASS |
| `revision` | 1 | **1** | PASS |
| `updated_by` | `00002018`，非空/非 NULL | `00002018`（长度 8） | PASS |
| `note` | 含窗口 + 操作人 | `D3 acceptance window=D3-20261203-03 operator=00002018`（53 字符） | PASS |
| `updated_at` | 重写窗口内 | `2026-12-03 03:40:11.983712+00` | PASS |
| 其他租户 | 0 | `other_tenant=0` | PASS |
| 其他键 | 0 | `other_key=0` | PASS |
| 坏元数据 | 0 | `bad_meta=0`（非空且含窗口/操作人） | PASS |

### 2.2 身份映射（只读）

| 查询 | 结果 |
|---|---|
| `users` `00002018` | 刘国良 / `active` / `synced_at=2026-12-03 01:31:00.787626+00` |
| `user_tenants` `00002018` | `tenant-a`，`is_default=t` |
| `users` `00001509` | 黄国庆 / `active`（原工单复核人；本次由 Human 授权替代） |
| `tenants` | `default`、`tenant-a`，均 `active` |

> 结论：`updated_by=00002018` 与执行人身份一致；本报告不复核“本人键盘输入”，只复核服务端记录与配置事实。

### 2.3 T5 计数（与 AP-2 前值/§14.6 对照）

| 表 | 期望 | 本次实测 | Δ | 判定 |
|---|---:|---:|---:|---|
| `market_grant` | 19 | **19** | 0 | PASS |
| `market_listing` | 17 | **17** | 0 | PASS |
| `approvals` | 33 | **33** | 0 | PASS |
| `approval_decisions` | 34 | **34** | 0 | PASS |
| `authz_log` | 1520 | **1520** | 0 | PASS |
| `tenant_config` | 1 | **1** | 0（AP-2 唯一预期变化） | PASS |
| `market_subscription` | 0 | **0** | 0 | PASS |
| `market_session` | 72 | **72** | 0 | PASS |
| `schema_migrations` | 70 | **70** | 0 | PASS |
| tenant-a ACTIVE Grant | 0 | **0** | 0 | PASS |

补充只读核对：

- `authz_log` 自 `2026-12-03T03:38:00Z` 起 **0 行**；最大值 `2026-12-02T22:34:15.464759+00`（早于 AP-2 窗口）。
- `market_session` 最大值 `2026-11-30T06:04:04.62+00`（早于 AP-2 窗口）——窗口内未创建 Session。
- `tenant_config` 仅 1 行；无其他租户/键。

---

## 3. T2：运行时解析（本次容器内实跑）

### 3.1 实跑输出

```text
D3_RUNTIME tenant=tenant-a required=true source=tenant global=false ignored=null
D3_RUNTIME tenant=default required=false source=global global=false ignored=null
```

- 方法：在 `deploy-governance-1` 内、工作目录 `/app`，`node --input-type=module -e` 导入已部署的 `/app/dist/market/subscription.js`，用容器 `DATABASE_URL` 建立 `pg.Pool`，调用 `resolveSubscriptionRequired(pool, tenantId)`；每个租户只做解析查询，**未写入任何文件/表**。
- 结果与归档 `ap4-t2-runtime-probe.log` **逐字一致**（该归档另有 `probe_rc=0`、`probe_file_after=absent`）。
- `MARKET_SUBSCRIPTION_REQUIRED` 在容器内为 `UNSET`，所以 `global=false`；`tenant-a` 的覆盖行优先，返回 `source=tenant`；`default` 无覆盖行，回落 `source=global`。
- `ignoredReason=null` 表明覆盖值类型/解析合法，不是 `TENANT_CONFIG_INVALID`/`TENANT_CONFIG_UNAVAILABLE`。

### 3.2 判定

**PASS。** 这是“仅 tenant-a 生效、default 不变”的代码级证据；与 T1 的 DB 行、AP-2 §4.2 的期望完全一致。

---

## 4. T5 环境、容器、镜像与健康检查

| 项 | 期望（§14） | 本次实测 | 判定 |
|---|---|---|---|
| `.env.prod` sha256 | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | **同左** | PASS |
| `.env.prod` 行数 | 46 | **46** | PASS |
| `.env.prod` 中 `MARKET_*` 键 | 0 | **0**（`grep -c '^MARKET'`=0） | PASS |
| 容器 `MARKET_GRANT_ENABLED` | UNSET | **UNSET** | PASS |
| 容器 `MARKET_LISTING_ENABLED` | UNSET | **UNSET** | PASS |
| 容器 `MARKET_APPLICATION_ENABLED` | UNSET | **UNSET** | PASS |
| 容器 `MARKET_SUBSCRIPTION_REQUIRED` | UNSET | **UNSET** | PASS |
| 容器 `MARKET_SESSION_ENABLED` | UNSET | **UNSET** | PASS |
| 容器 `RUNTIME_IDENTITY_MODE` | UNSET | **UNSET** | PASS |
| 容器 `AUTH_DISABLED` | false | **false** | PASS |
| 镜像 digest | `sha256:48684e18…bf51` | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` | PASS |
| `StartedAt` | `2026-12-02T05:59:46.118Z` | **`2026-12-02T05:59:46.118353382Z`** | PASS |
| `RestartCount` | 0 | **0** | PASS |
| compose sha256 | `e9bb19f5…` | **`e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38`** | PASS |
| healthz | 200 | **200**，body `{"status":"ok","ts":…}` | PASS |

> `.env.prod` 只读取 sha/行数/key 名，未打印值；容器 env 只逐项 `printenv`，未打印 Secret。`deploy-postgres-1` 未重启（`RestartCount=0`，`StartedAt=2026-11-24T07:55:08Z`）。

---

## 5. 证据完整性：`/opt/eaagp/evidence/ap-2-apply/`

### 5.1 文件与哈希对账

- 服务器目录共 **34 个文件**：AP-4 新增 **19** + AP-2 原始 **13** + `ap-2-execution-evidence.md` + `00-MANIFEST.txt`。
- `00-MANIFEST.txt` 共 **33** 条哈希（AP-2 原始 13 + AP-4 19 + 当前文档 1；manifest 自身按惯例不自列）。
- 逐文件重算 sha256：**33/33 与 manifest 逐项一致，0 不匹配**；唯一未列为“不匹配”的 `00-MANIFEST.txt` 是 manifest 不自我登记，属预期。
- 文档 §14.9 的 **19 个 AP-4 文件哈希**：**19/19 与服务器、manifest 三方一致**。
- 服务器 `ap-2-execution-evidence.md` sha256 `cf831bad…` = 本地 HEAD 文档（39,930 B），**逐字节一致**。
- AP-2 原始段的 13 个哈希也全部匹配当前服务器文件。

### 5.2 manifest 的历史文档哈希说明（非篡改）

`00-MANIFEST.txt` 的 `## sha256`（AP-2 原始段）仍有：

```text
388c5678ef3300824539b8c3c8298e4e438d4da235056590e77c61fc6f423fc3  ap-2-execution-evidence.md
```

而当前文档是 `cf831bad…`。manifest 的 AP-4 段已明确说明：

> `the original "## sha256" entry for ap-2-execution-evidence.md (388c5678...) is the AP-2-era copy and is intentionally left as historical; the CURRENT file hash is cf831bad... under "## AP-4 sha256" ... Do not treat the single doc mismatch as tampering.`

本次核对确认：**除该条被 manifest 明确标注为历史值外，其余 13 条原始哈希全部匹配；当前文档哈希与 AP-4 段一致。** 这不是篡改，是“避免自引用 + 保留历史”的记录方式；建议后续 manifest 对历史段加更醒目的 `HISTORICAL` 标记（O-3，P3）。

### 5.3 关键日志复核

| 日志 | 本次读取到的事实 | 判定 |
|---|---|---|
| `ap4-readonly-precheck.log` | 回滚前行为 `updated_by=[](len=0)`、`note=[D3 acceptance window= operator=](len=31)`；`total=1 other=0`；env/compose/image/healthz/迁移/ACTIVE Grant 与 §14.2 一致 | PASS |
| `ap4-rollback-returning.log` | `tenant-a\|market.subscription.required\|true\|1\|\|D3 acceptance window= operator=`（删除行 `revision=1`，元数据保持 v1.0.1 原值） | PASS |
| `ap4-metadata-confirm.log` | `updated_by=[00002018] len=8`、`note=[D3 acceptance window=D3-20261203-03 operator=00002018] len=53` | PASS |
| `ap4-t1-t5-after.log` | T1 21/21、T5 逐项 PASS，`failures=0` | PASS |
| `ap4-t2-runtime-probe.log` | 两条 `D3_RUNTIME` 与本次实跑一致；`probe_file_after=absent` | PASS |
| `ap4-t4-audit-window.log` | 03:38–03:45 子窗口 15 行，全部 `mkt.session.read\|DENY\|node`；`mkt.session.create`=0 | PASS（记录准确） |

> 说明：`ap4-readonly-precheck.log` 末尾有一行 `$'\r': command not found`，是执行端 CRLF 包装造成的**日志尾部噪声**，其前面的事实输出完整；不影响数据/哈希/结论（O-2，P3）。

---

## 6. T3 / T4：`NOT RUN` 与“按实际”

### 6.1 T3 = `NOT RUN`（准确）

- 证据目录无 T3 请求/响应文件；文档 §7.1/§14.7 明确 `NOT RUN`。
- 原因成立：tenant-a 当前 **ACTIVE Grant=0**（19 条 Grant 均非 ACTIVE；本次 `SELECT` 复核为 0）；没有既有合法夹具时，生产 HTTP 层无法到达订阅门。
- 未造 Grant/Subscription/审批/JWT/Listing 夹具；`market_session` 最大值仍为 `2026-11-30T06:04:04Z`，窗口内未创建 Session；`authorization_decisions` 中 `mkt.session.create` = **0**。
- **结论：不宣称 HTTP 403 已验证；T3 的 `NOT RUN` 与原因记录准确。**

### 6.2 T4 = 变更审计“按实际”，拒绝审计 `NOT RUN`

- 变更审计证据成立：`tenant_config` 行 `updated_by=00002018`、`note` 含窗口/操作人；脚本 `evidence.json`；备份 `manifest.txt`。
- 拒绝审计：无 T3，故 `NOT RUN`；文档未声称 `authorization_decisions` 记录了 `configSource`，也未写任何审批/授权决策。
- 窗口内 `authorization_decisions` 只读复核：
  - 03:38–03:45 子窗口当前共 **28 行**，全部 `mkt.session.read|DENY|node|tenant-a`（既有 15 秒周期后台探针）；`mkt.session.create` = **0**。
  - 归档日志在 `03:41:42` 的截面为 **15 行**，与文档 §14.7 的“15 行（03:38–03:41）”一致；到 `03:45` 因后台探针继续增长到 28 行，**均非 AP-2 写入**。
- **结论：T4 变更审计按实际成立；拒绝审计 `NOT RUN` 的记录准确。文档中“15 行”应按截面理解，建议后续措辞写明“截至 03:41:42 的 03:38–03:41 子窗口”，避免被误读为整个窗口终值（O-4，P3）。**

---

## 7. 残余、观察与新发现

| ID | 内容 | 级别 | 影响 / 建议 |
|---|---|---|---|
| **R-1** | AP-4 回滚备份 manifest 的 `compose_sha256=` 为空（`run_rollback` 未计算 compose 指纹，v1.0.1 起既有） | 非阻断（证据字段） | 表快照/行值/全库 dump 校验不受影响；为保持已执行 sha `c01b85df…` 不变，未热修；后续版本补齐 |
| **R-4** | 包装器 `.mjs` 版本仍为 1.0.0（逻辑未改） | 非阻断（版本标注） | 与脚本 v1.0.2 配对；证据以脚本 sha 为准；后续发版统一版本号 |
| **R-2** | T3 HTTP 403 与 T4 拒绝审计 `NOT RUN` | 已知残余（已披露） | 按 AP-2 §4.6/§7.4 属允许口径；不得写成 PASS；由 D3-AC2 集成测试 + T2 兜底；待有合法夹具时另窗口补测 |
| **R-3** | 原指定复核人黄国庆 `00001509` 未签署 | 已被本复核替代 | Human 已授权本 Agent 独立复核替代技术复核；原 [`ap-2-review-signoff-sheet.md`](ap-2-review-signoff-sheet.md) 转为历史存档；**最终仍由 Human 确认** |
| **O-1（新）** | `/opt/eaagp/evidence/ap-2-apply/` 目录权限为 **`drwxrwxrwx`（777，root:root）**；文件为 `640 root:root` | **P2（证据完整性/加固）** | 任一本地账号可在目录内删除/替换证据条目（虽不能直接读取 640 文件内容），削弱非抵赖性。本次所有哈希与 manifest/§14.9 一致，**未发现篡改**；建议将该目录改为 `700`（或至少 `750`）root:root，并重新 `sha256sum` 归档；本次只读，未改权限 |
| **O-2（新）** | `ap4-readonly-precheck.log` 末尾含执行端 CRLF 造成的 `$'\r': command not found` 噪声 | P3（日志卫生） | 事实输出完整；不影响哈希/结论；后续执行包装器统一 LF |
| **O-3（新）** | manifest 原始段文档哈希 `388c5678…` 为 AP-2 历史值，当前为 `cf831bad…` | P3（记录可读性） | manifest 已解释，非篡改；建议历史段加 `HISTORICAL` 前缀，减少误读 |
| **O-4（新）** | T4 “15 行”是 03:41:42 截面/03:38–03:41 子窗口，不是整个 03:38–03:45 窗口终值（当前 28 行，均后台探针） | P3（措辞精确性） | 不改变“无业务写入/无 `mkt.session.create`”结论；建议后续写明截面时间 |

> 没有发现：业务表写入、2xx/3xx/5xx、Grant/Subscription/Session/审批/Listing 写入、`.env.prod`/compose/镜像/容器变更、重启、迁移变化、T3 被写成 PASS、证据哈希不一致。O-1 是本次唯一的 P2 级新发现，属**证据存储加固**，不改变 AP-2 配置正确性。

---

## 8. 结论与对 Human 的建议

### 8.1 结论

**`SIGNED`（独立 SEC+QA 复核）。**

依据：

1. **T1 PASS**：行、隔离、boolean、`revision=1`、`updated_by=00002018`、`note` 含窗口/操作人；其他租户/键/坏元数据均为 0。
2. **T2 PASS**：本次容器内实跑 `tenant-a true/tenant`、`default false/global`，`ignored=null`。
3. **T5 PASS**：19/17/33/34/1520/1、subscription 0、session 72、migrations 70、tenant-a ACTIVE Grant 0 逐项一致；env/compose/镜像/容器/healthz 未变。
4. **证据 PASS**：34 文件、manifest 33 条、§14.9 19/19 全部一致；服务器文档与 git HEAD 文档逐字节一致。
5. **T3/T4 记录准确**：T3 `NOT RUN`、T4 拒绝审计 `NOT RUN`，未伪造 PASS；变更审计按实际存在。
6. **独立性**：本报告由独立 Agent 只读完成，未参与执行/AP-4，未使用执行人身份。

### 8.2 是否建议 Human 确认

**建议 Human 确认 AP-2（`D3-20261203-03`）**，确认范围应严格限定为：

- `tenant-a / market.subscription.required=true` 单行、`revision=1`、元数据完整；
- T2 仅 tenant-a 生效、default 不变；T5 无业务副作用；
- T3/T4 按 `NOT RUN` 记录，**不宣称** HTTP 拒绝已验证；
- R-1/R-4 作为非阻断后续项保留；
- O-1（证据目录 777）建议在确认后作为独立 Ops 加固项处理（改为 700/750 并复核哈希），不阻塞 AP-2 配置结论。

**确认不等于**：C1 Enforce、`MARKET_*` 开启、四眼窗口、AP-5 或生产准入。生产准入仍 `NOT ADMITTED`。

---

## 9. NOT RUN / 复核限制

1. 未重跑 apply/rollback/verify 脚本；未重放写后断言脚本。
2. 未执行 T3 HTTP 403 探针；未执行 T4 拒绝审计。
3. 未发送写请求、未造夹具、未写业务表。
4. 未做 `npm test`/`tsc` 代码回归。
5. 未用密码学方法证明执行人本人在键盘前；只证明服务端记录与配置事实。
6. 未独立验证脚本 `evidence.json` 中每条客户端时间戳的来源；以归档 + 当前状态为准。
7. 未修改证据目录权限（O-1 仅建议，未执行）。
8. 未对 34 个文件逐行业务语义审计；已逐文件哈希、逐关键日志核对。

---

## 10. 复现命令（只读；不含 Secret 明文）

```powershell
# 1) DB 行与计数
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" cocomao@10.0.6.185 `
  "docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -At -F'|' -c ""SELECT tenant_id, config_key, value::text, jsonb_typeof(value), revision, updated_by, note, updated_at FROM tenant_config;"""

# 2) 运行时解析（容器内，不落文件）
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" cocomao@10.0.6.185 `
  "docker exec -w /app deploy-governance-1 node --input-type=module -e 'import pg from \"pg\"; import { resolveSubscriptionRequired } from \"/app/dist/market/subscription.js\"; const p=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1}); for (const t of [\"tenant-a\",\"default\"]) { const r=await resolveSubscriptionRequired(p,t); console.log(t,r.required,r.source,r.globalRequired,r.ignoredReason); } await p.end();'"

# 3) 证据哈希（容器内 root 只读）
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" cocomao@10.0.6.185 `
  "docker exec -u 0 deploy-governance-1 sh -c 'cd /data/node-task-evidence/ap-2-apply && sha256sum ./*'"

# 4) env / 容器 / healthz
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" cocomao@10.0.6.185 `
  "sha256sum /opt/eaagp/deploy/.env.prod; wc -l /opt/eaagp/deploy/.env.prod; docker inspect deploy-governance-1 --format '{{.Image}}|{{.State.StartedAt}}|{{.RestartCount}}'; curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/healthz"
```

证据哈希对照（全部 19 项，与 §14.9/服务器/manifest 一致）：

| 文件 | sha256 |
|---|---|
| `ap4-readonly-precheck.log` | `e4086cec74ff19609635a6cd001c895f54c66c2393b8af0f50aec7b432a35685` |
| `ap4-script-selftest.log` | `ece2816311164d36c5e814f8dfe56556993992b404f62cac452ef9190ee57069` |
| `ap4-script-selftest.sh` | `b1e2d78640ef7f4b3e9aef2a13a3bb740463f0e4ba24eb088c18b12e94ed6d3a` |
| `ap4-script-v1.0.2.sh` | `c01b85df51ce9672ab9dc01368473c3bf81e3e527bfac1f38092dc31aa66eca0` |
| `ap4-script-diff-v1.0.1-v1.0.2.patch` | `31c3132250e71055126e48d8c6bb0a8628fc5f02be1a094594f5fbb67a929ee7` |
| `ap4-rollback-dryrun.log` | `53bd1249cf4041f397209262b5f1526f5725d6bc2e913dcf4b5485cddf15fa1b` |
| `ap4-rollback-apply.log` | `56672304b6c731f2be8392d023f545d474a3a4a63e53dc89c29551fb222a203a` |
| `ap4-rollback-returning.log` | `68f08af3487e7f7a7abbcc206afe3fe95e5437ab7d886ce1f98c0da4a7973601` |
| `ap4-postrollback-state.log` | `a0c19a6de2615f47a26091db3d20c2e5f5853db2a080e0a15797eb67b3f32bfe` |
| `ap4-apply-dryrun.log` | `ea1572e6197846a8940f44093edef8c098061a8430d83ae81b8a8fe67c334a63` |
| `ap4-apply.log` | `f23f34be64bd279898f2c160edabc61778a098865498b683865861bf9893a987` |
| `ap4-verify.log` | `1b59d1c60c88b0bfc91f61cf363b2ceee800ce143fdc9637dcce95e7629ce9f3` |
| `ap4-t1-t5-after.log` | `3647bcfe129b524c412198f7e5fb9be7c915dacfcf3b42e95e3622565c6e6fff` |
| `ap4-state-after.log` | `33f428c818933bcd4e2bdfa057d4c1659048656558fd8e0b74515b73f9b3d368` |
| `ap4-t2-runtime-probe.log` | `06a16ed13341b9f2c0f96a590ace5d7ed6bb30713bd0fef08add147a25510e49` |
| `ap4-t4-audit-window.log` | `5e6e67036e9fbc4b90e9e5148fe20577af0f0fd64a5ea18dc7b693d7b79662fb` |
| `ap4-metadata-confirm.log` | `6ab1dec0ba2455161787e52761bdab769c56100d699a1aa03a1f1bcaebd98026` |
| `ap4-backup-inspect.log` | `33afe0351a50153888ad805abb0db1356bd867f3c2aa3181daeeee12400812b7` |
| `ap4-post-recheck.log` | `cf6b618c00bd07a377aaca7bb8bb6d491f8cd70669d5fa326dd1b1040b77898d` |

附：服务器当前文档 `ap-2-execution-evidence.md` = `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd`（39,930 B），与本地 HEAD 一致。

---

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：Human 授权的 AP-2 独立 SEC+QA 复核（替代黄国庆技术复核）；T1/T2/T5/env/证据 34 文件/§14.9 19 项逐项独立复算；T3/T4 `NOT RUN` 记录核对；结论 **SIGNED**；残余 T3/T4 `NOT RUN`、R-1、R-4 及新发现 O-1（证据目录 777）/O-2/O-3/O-4；建议 Human 确认，生产准入不变 |
