# EAAGP-PHASE1-CLOSURE 独立 QA 验收记录

- 验收日期：2026-11-24（Asia/Shanghai，约 10:29–10:55）
- 验收角色：QA（独立验收者）。**不采信 Manager 结论**，下列证据均为本次自行执行/读取取得
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 验收时 HEAD：`9206257`（QA 开始为 `1327847`；期间新增 `182045b`、`9206257` 两个 **docs-only** 提交，均未改 `governance/` 代码）。交付代码基线 `7f8cabe`
- 生产：`https://eaagp.lcetron.com:4433`（10.0.6.185），容器 `deploy-governance-1`
- 依据：[Task Order](.tasks/approved/EAAGP-PHASE1-CLOSURE/task-order.md)、[session-observability 契约 §4.3.x](contracts/session-observability.md)、交付卡 `929ecd0`(task-46)、`7f8cabe`(task-47)、`a78f77a`(task-33)、`62e3ea6`(task-44)

## 0. 独立结论

**PASS**

- AC-1 ~ AC-6 全部通过（见 §3）。
- 新发现 2 个 Low 级问题（均为「证据/文档口径」问题，无产品功能缺陷）与 1 条 Info 观察（§5）。
- 无阻断性 NOT RUN；仅「提交使用显式 pathspec 的**命令方式**」无法从仓库对象反查（§6），以提交文件集范围证据替代。
- 本次验收**未修改**代码、测试、数据库结构或部署；生产仅创建了本 QA 自己的会话/决策审计夹具（已列明于 §7），未改删任何历史记录。

## 1. 仓库（真实执行）

### 1.1 tsc

```text
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

- Node：`v24.19.0`（`C:\Program Files\nodejs\node.exe`；PATH 中另有 v16，已显式指定）
- 结果：**exit 0**（2.52s），无输出。

### 1.2 指定 7 个测试文件（逐文件执行，均 `--test-concurrency=1`）

| 文件 | tests | pass | fail | 结果 |
|---|---:|---:|---:|---|
| `test/session-e01-header-idempotency.test.mjs` | 6 | 6 | 0 | 通过 |
| `test/session-authz-decision.test.mjs` | 11 | 11 | 0 | 通过 |
| `test/lease-renew.test.mjs` | 15 | 15 | 0 | 通过 |
| `test/sec-pdp-idempotency.test.mjs` | 25 | 25 | 0 | 通过 |
| `test/deliv-session-e2.test.mjs` | 10 | 10 | 0 | 通过 |
| `test/session-observability.test.mjs` | 27 | 27 | 0 | 通过 |
| `test/authz-decision-index.test.mjs` | 4 | 4 | 0 | 通过 |
| **合计** | **98** | **98** | **0** | **通过** |

执行方式：按 Task Order 给定命令的同一 Node/参数，逐文件运行以记录每文件结果（`node --import tsx --test --test-concurrency=1 test/<file>`），等价于一次性运行 7 个文件且 `--test-concurrency=1`。

## 2. 生产部署一致性（B1）

| 检查 | 证据（自取） | 结果 |
|---|---|---|
| 容器启动晚于 `7f8cabe` | `7f8cabe` 提交时间 `2026-11-24T10:23:47+08:00`（=02:23:47Z）；镜像构建 `2026-11-24T10:28:48+08:00`；容器 `StartedAt=2026-11-24T02:29:01.410793943Z` | 通过 |
| `/opt/eaagp/governance` 关键文件 = HEAD（CR 归一 sha256） | 见下表 6/6 全部一致 | 通过 |
| v52 索引存在（3 个） | `pg_indexes`：`idx_authz_decisions_resource`、`idx_authz_decisions_env_session`、`idx_authz_decisions_subject`；`schema_migrations` 有 `migration-v52-authz-decision-indexes.sql`，应用时间 `2026-11-24 02:29:02.142148+00` | 通过 |
| 容器内构建产物含本次改动 | `docker exec deploy-governance-1 grep`：`earlyRequestDigestOf`×2、`isDeliverySessionCreateRoute`×3、`beginLeaseRenewalIdempotency`×2 | 通过 |

CR 归一 sha256（`tr -d '\r' | sha256sum`，本地取 `git show HEAD:<path>`，HEAD=`9206257`）：

```text
src/delivery/session-api.ts                      0f46eefeb6668b072785970e1e9359979992ef14192db6080430f4b889976251
src/delivery/session-authz-decision.ts           e7042705818db7bc5a088defa745e3138e2bfa922ae310a8548dafd6e8ea675e
src/delivery/lease-renewal.ts                    bc738e8536d1f3ed904aaf4299398862407b21a513ad93f35cd27bef5edb32dc
src/v1.ts                                        5d7de81a4ebb2d8a2b3be4e6634199db4d7d62cd0e6fe077fd1b9181dbad1dbb
db/migration-v52-authz-decision-indexes.sql      742b918387027542406a0414a47a9c33194a4c603a0865508811ec2289af4c46
db/migrations.mjs                                18ad11e013a1852cfe3233538c0c15bab81352323bb9ac304bb46c26b2369c23
```

> 说明：`9206257`/`182045b` 为 docs-only 提交，上述代码文件自 `7f8cabe` 起未再变化；部署代码与验收时 HEAD 代码一致。

## 3. Acceptance Criteria 逐项

| ID | 条件（Task Order §3） | 结论 | 证据位置 |
|---|---|---|---|
| AC-1 | task-46：同 header key 异载荷/跨路由 → 409 或明确隔离；既有路由行为不变；回归绿 | **通过** | §4.1、§4.2、§1.2 |
| AC-2 | task-45：早期 403 deny 行 `request_hash` 补齐（或契约明确豁免并给读取方式）；route-PEP 与 E-01 并存语义写入契约 | **通过** | §4.3、§5 观察 |
| AC-3 | task-33：并发同 key 续租恰好一个成功；既有幂等语义回归绿 | **通过** | §4.4、§1.2 |
| AC-4 | task-44：给出 `EXPLAIN` 前后对比；若加索引则 expand-only 且不阻断既有查询 | **通过** | §4.5、§2 |
| AC-5 | 全部改动 `tsc=0` + 相关测试绿；提交带显式 pathspec | **通过**（pathspec 命令方式无法复核，见 §6；提交文件集与卡范围一致） | §1、§6 |
| AC-6 | 一期闭环总结文档 `docs/一期闭环-2026-11-24.md`：交付清单/证据/未闭环项与归属 | **通过** | [一期闭环-2026-11-24.md](一期闭环-2026-11-24.md) |

## 4. 详细证据

### 4.1 task-46（header `Idempotency-Key`）生产复验

**自建 fixture key**：`qa-p1c-hdr-1795487744`（非 Manager 使用过的 key）。载荷（tenant-a / `pos.e37.quality` / `grant.e3.7.001` / 资源 `dshres.tenant-a.node.win.1.dsh.win.1` / `QMS-READ`），身份为短期 JWT（用户 `00002018`，生产库 active、tenant-a admin；token 现场签发，未落盘）。

| 请求 | 结果 | 关键响应 |
|---|---|---|
| 首次 POST（同 key 同载荷） | **202** | `Location: /api/v1/market/sessions/ses.1795487744564.33695153`；`sessionId=ses.1795487744564.33695153` |
| 重放（同 key 同载荷） | **200** | `Idempotent-Replay: true`；`Location` 相同；`sessionId` 相同 |
| 同 key **异载荷**（仅 purpose 不同） | **409** | `error.code=IDEMPOTENT_CONFLICT`，无 `Idempotent-Replay`、无 sessionId body（未 202 回放） |

SQL（只读）：

```text
-- 该 E-01 key 在旧全局键空间的记录数
SELECT count(*) FROM request_idempotency WHERE key='qa-p1c-hdr-1795487744';   -- 0
-- 该 key 的 canonical 会话记录
SELECT count(*), min(session_id), max(create_request_digest)
  FROM market_session WHERE tenant_id='tenant-a' AND idempotency_key='qa-p1c-hdr-1795487744';
-- 1 | ses.1795487744564.33695153 | sha256:69794b53…
-- E-01 决策行（重放后仍只有 1 行）
SELECT count(*) FROM authorization_decisions
 WHERE action='mkt.session.create' AND resource='market-session:ses.1795487744564.33695153';  -- 1
```

**跨路由隔离（生产、安全方式）**：

- 用「旧键空间已有记录、且同时是某 E-01 会话 key」的 `t2-pos-1795399736` 请求 E-01（异载荷）→ **409 `IDEMPOTENT_CONFLICT`**（走 E-01 canonical 判定，未回放旧会话 202 body）。
- 用「仅存在于旧键空间（renew 记录）」的 `qa-c2-renew3-1795419977` 请求 E-01 → **202** 新建 `ses.1795487868185.096434e6`（未回放 lease body）；旧键空间该 key 仍为 1 行。

**旧钩子对其他路由行为不变（生产）**：

- 用已存在的旧键空间 key `t2-pos-1795399736` POST `/api/v1/roles`（故意发送不合法 body `{}`）→ 返回 **202 + 旧会话 body**（`sessionId=ses.1795399737071.14b5ab9c`），即旧全局钩子仍在 `/roles` 上按 key 回放首响应（X-5/P0-2 语义保持）；`role_definition` 行数 4 → 4（未落库、未产生新数据）。
- 对照：新 key POST `/api/v1/roles`（同不合法 body）→ **400 `ROLE_FIELDS_REQUIRED`**（无旧记录可回放，业务路径正常）。

> 结论：E-01 端点精确豁免；其他路由旧钩子行为不变。

### 4.2 task-46 仓库测试断言（独立阅读确认）

`test/session-e01-header-idempotency.test.mjs` 覆盖：A 同载荷 202→200 重放 + `Location` + legacy 0 行；B 异载荷 409 `IDEMPOTENT_CONFLICT`；C 跨路由双向隔离；D 其他路由旧钩子 X-5/P0-2 行为不变；E header/body 冲突 400；F 重放后 E-01 决策行仍 1 行。本次执行 6/6 通过。

### 4.3 task-47（`request_hash` 统一口径）生产复验

**（1）allow 行 `request_hash` 非空且 = `create_request_digest`**

```text
ad_ses_a1790d9124caf7bb96a41e443e619a0e
| mkt.session.create | ALLOW | SESSION_CREATE_ALLOWED
| sha256:69794b53089562c2464b025a3518f990cbe2392b7d478b071925917c90bbddbe
| resource=market-session:ses.1795487744564.33695153
```

`market_session.create_request_digest`（同会话）为**同值** `sha256:69794b53…`；另核对 Manager 会话 `ses.1795487377440.65bda3da` 的 allow 行与其 `create_request_digest` 也相等（`sha256:a008bd1e…`）。

**（2）早期 403 deny 行与「同 payload」allow 行同值**

为在**不新建生产用户、不改 DB**的前提下构造「同 payload、上下文拒绝」，使用生产已 enrolled 的节点客户端证书 `node.win.1`（Caddy 终止 mTLS 后按指纹映射，节点 `node.win.1` 在 `node` 表 `enrolled`）发送**与 allow 请求完全相同的 body**（仅 Idempotency-Key 不同）：

```text
POST /api/v1/market/sessions  (node.win.1 mTLS, body 同 allow)
→ 403 {"error":{"code":"AUTHZ_DENIED","message":"missing action mkt.session.create","requestId":"c36b37a5-9e36-4e8b-b7a6-8c63b358d17d"}}

E-01 deny 行：
ad_ses_dd6762cacd5f74dd531be8d19bd49752 | mkt.session.create | DENY | AUTHZ_DENIED
| subject=node.win.1 / subject_kind=node / tenant_id=tenant-a
| request_hash=sha256:69794b53089562c2464b025a3518f990cbe2392b7d478b071925917c90bbddbe
| resource=market-session-request:4db91ab523c4fa966f26c397

SQL 等值判定（仅取 E-01 行）：same_hash = t
```

即 deny 行 `request_hash` 与 allow 行**逐字节相同**（`sha256:69794b53…`）。

**（3）其他早期 403（独立复算验证「同算法/同覆盖字段」）**

用仓库 `digestContent`（`governance/src/compiler.ts`）独立复算同一字段集合（tenant/orgPosition/listing/grant/purpose/requestedRelease/dataScope/resource）：

| 场景 | 生产响应 | deny 行 `request_hash` | 独立复算值 |
|---|---|---|---|
| 跨租户（body `tenantId=tenant-b`，调用者仅 tenant-a） | 403 `AUTHZ_DENIED` | `sha256:54062fc73f3d3c86383596f7eb6eb751ea6484d547cdcd7aba67de6cc3dee7ed` | 一致 |
| 未注册资源（`resourceId=…dsh.qa-unregistered`） | 403 `SHR_RESOURCE_NOT_REGISTERED` | `sha256:355baec0ef59c85d572c17ebc1bae6439e5dcebef5448bef5aaf30aee5881ec4` | 一致 |
| 同 payload allow（对照） | 202 | `sha256:69794b53…` | 一致 |

**（4）无 body 分支为 NULL**

真·无 body（无 content-type、无 body）向 E-01 发请求（node 身份）：

```text
→ 403 AUTHZ_DENIED
ad_ses_c8d4a8209cb3e8c2624e27602e6e0f7b | DENY | AUTHZ_DENIED | node.win.1 | node
| tenant_id=tenant-a | request_hash=<NULL> | resource=market-session-request:a4e5a6391b805ec5b187872a
| request_id=4d98d806-c0a8-4253-b883-e3a4f9e40a51
```

与契约 §4.3.1「仅 body 无任何 E-01 字段为 NULL，用 request_id + 请求级 resource 追溯」一致。

**（5）route-PEP 与 E-01 并存语义（N-3）**

同一请求确实同时存在 route-PEP shadow 行（`resource=market:*`、`dec_…`、`environment.pepMode=shadow`、`routeId=mkt.session.create`）与 E-01 行（`ad_ses_…`、`resource=market-session*`）。OBS 详情取 E-01 ALLOW 行，未受 shadow DENY 影响（§4.6）。契约 §4.3.6 已登记该并存语义与正确查询方式。

**（6）兜底摘要已删除**

仓库 grep：`fallbackRequestHashOf|partialRequestHash|requestHashOf` 在 `governance/src` **0 命中**；`session-authz-decision.ts` 不再自算请求摘要，仅接受调用方完整摘要或 NULL。

### 4.4 task-33（跨会话续租幂等原子性）

- 独立阅读 `test/lease-renew.test.mjs` L759–852，确认新增用例的断言：
  - 准入层：`assert.deepEqual(outcomes, ['NEW','REUSED'])`，且 canonical 记录只有 1 条；
  - HTTP 层：`successes.length === 1`、`conflicts.length === 1`、409 错误码 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`、409 不带 `Idempotent-Replay`/他会话 leaseId；胜者 lease `sequence=2`、失败方 `sequence=1` 且 `ACTIVE`；canonical 记录 1 条 `SUCCEEDED/200`；胜者同键同载荷重放仍 200 + `Idempotent-Replay`。
- 本次执行 `lease-renew` 15/15 通过，诊断行：
  - `C2-13 admission outcomes=NEW,REUSED`
  - `C2-13 HTTP A=409 …, B=200 …`（成功数 = 1）
- 按要求**未对生产施压**（生产并发压测不属于本次 QA 范围）。

### 4.5 task-44（索引 + EXPLAIN）

- 生产索引定义（`pg_indexes`）：`(resource)`、`((environment->>'sessionId'))`、`(subject)` 三个非唯一索引；迁移 `migration-v52-…` 在 `schema_migrations` 仅一条。
- 生产只读 `EXPLAIN`（OBS 详情实际 OR 查询，真实 sessionId/grantId）：

```text
Limit -> Sort -> Bitmap Heap Scan on authorization_decisions
  -> BitmapOr
       -> Bitmap Index Scan on idx_authz_decisions_resource
       -> Bitmap Index Scan on idx_authz_decisions_resource
       -> Bitmap Index Scan on idx_authz_decisions_env_session
       -> Bitmap Index Scan on idx_authz_decisions_subject
EXPLAIN (ANALYZE) 实际耗时 0.598 ms
```

- 测试 `authz-decision-index.test.mjs` 4/4 通过，含 50,000 行「无索引 vs v52」前后对比（OBS OR 查询 5.578ms `Seq Scan` → 0.242ms `BitmapOr` 三索引），并断言迁移可重入、索引不改变查询结果。用例数据量固定为 50,000 行（`ROWS = 50_000`）；闭环报告中的 200k 行数字来自其本机实测（迁移注释），本次未复跑 200k 规模。

### 4.6 OBS 第 4 项（会话详情 `authorization.decision`）

```text
GET /api/v1/tenants/tenant-a/sessions/ses.1795487744564.33695153 → 200
authorization.decision = {
  "decision":"ALLOW","reason":"SESSION_CREATE_ALLOWED","reasonCode":"SESSION_CREATE_ALLOWED",
  "policyVersion":"pol_9b7af5593095eb7f","decidedAt":"2026-11-24T02:35:44.579Z",
  "decisionId":"ad_ses_a1790d9124caf7bb96a41e443e619a0e"
}
decisionMissingReason=null；missing[] 中无 authorization.decision
```

`decisionId` 与 §4.3 allow 行 id 一致（真实对象，非占位）。

### 4.7 隔离 / 401 / 403 抽查

| 请求 | 结果 |
|---|---|
| 无 token `GET /api/v1/tenants/tenant-a/sessions` | **401** `{"error":"unauthorized"}` |
| 有 token `GET /api/v1/tenants/tenant-b/sessions` | **403** `AUTHZ_DENIED`（tenant 不在成员资格） |
| 有 token `GET /api/v1/tenants/tenant-b/sessions/<tenant-a 会话>` | **403** `AUTHZ_DENIED` |
| 节点 mTLS `GET /api/v1/market/sessions?resourceId=…` | 200，仅返回本租户/本资源会话 |

### 4.8 旧钩子其他路由（汇总）

- 代码事实：`v1.ts` 旧钩子 preHandler/onSend 仅对「精确路径 `/api/v1/market/sessions`」「续租端点」「`/api/v1/assets*`」豁免，其余 POST 路由仍走旧全局键空间。
- 生产：见 §4.1 的 `/roles` 回放（202 + 旧 body、roles 4→4）与新 key 对照（400）。
- 回归：`sec-pdp-idempotency` 25/25、`route` 相关既有用例包含在同一批运行中（`deliv-session-e2` 10/10）。

## 5. 新问题（均为 Low/Info，无阻断）

### N-1（Low，证据质量）`deploy/phase1-verify.sh` 的「旧钩子其他路由」探针实际未生效

- 现象：脚本第 4 步 POST `/api/v1/roles`，body 仅 `{"name":"p1c-probe"}`，缺少路由强制的 `id`（`v1.ts` L212 `ROLE_FIELDS_REQUIRED`），因此必然 **400**，旧钩子的 `onSend` 只记录 2xx，**不会**在 `request_idempotency` 留下 `p1c-role-*`。
- 证据：`SELECT count(*) FROM request_idempotency WHERE key LIKE 'p1c%'` = **0**；本次新 key 对照同样返回 400。
- 影响：Manager 报告 §2.1「旧钩子对其他路由行为不变」**不是由该生产脚本证明的**（该性质本身经本次独立验证成立，见 §4.1/§4.8，故不影响 AC-1）。
- 建议：探针改为「重放一个已存在的旧键空间 key」或使用可 2xx 且可回滚的只读型 POST；脚本应对期望状态码做断言，避免静默失败。

### N-2（Low，文档口径）`tenant_id` 的契约表述与代码事实不完全一致

- 契约 §4.3.1 表格写 `tenant_id` = 「会话请求租户」；代码事实 `auditTenantOf`（`session-api.ts` L386–396）在租户解析失败时取**调用者** `defaultTenantId/tenantIds/tenantId`，不取请求 body 的 `tenantId`。
- 证据：跨租户 403（body `tenantId=tenant-b`，调用者仅 tenant-a）的 deny 行 `tenant_id=tenant-a`；`request_hash` 仍按请求字段（tenant-b）计算。开发测试注释亦明确「审计租户取调用者自身租户（不伪造请求租户）」。
- 影响：仅审计口径歧义，不影响 `request_hash` 与放行/拒绝语义（AC-2 通过）。
- 建议：§4.3.1 明确为「调用者租户（解析失败时回退调用者默认租户；不伪造请求租户）」。

### Info（非问题，契约示例可补全）

契约 §4.3.6 的 route-PEP shadow 行示例写 `DENY/NO_MATCHING_POLICY`；生产 node 身份场景观测到 `DENY/NO_ROLE_ASSIGNMENT`（PDP 依主体策略返回的等价拒绝码）。属示例未穷举，不构成缺陷。

## 6. NOT RUN / 无法复核

| 项 | 状态 | 说明 |
|---|---|---|
| task-33 生产并发压测 | **NOT RUN（有意）** | 按 QA 任务显式要求「仓库并发测试为准（生产不压）」；仓库用例已断言成功数=1 |
| 提交使用「显式 pathspec」的**命令方式** | **无法复核** | git 提交对象不记录 pathspec；已核对 4 个交付提交的文件集与卡范围一致（`929ecd0`/`a78f77a`/`62e3ea6`/`7f8cabe` 仅含对应 src/db/test 文件，`a9ddded`/`182045b` 仅 docs） |
| task-46 负向对照（移除豁免后 5 例失败） | **无法复核** | 需在生产/仓库施加变异，QA 只读约束下不执行；不作为验收依据（正向与独立证据已足） |
| 真机 token 过期重启、未 enrolled、AC-7/AC-12 真机 | **NOT RUN（超出本卡范围）** | Task Order §2.2 已明确延迟并归属运维/专项 |
| 生产 enforce 模式 route-PEP DENY 决策行 | **NOT RUN（不在范围）** | Task Order §2.2 明确转二期 |

## 7. 测试夹具与副作用声明（只读合规）

- 未修改代码/测试/schema/迁移/部署；未 commit/push/重启容器或节点；未修改环境变量。
- 未改删任何历史记录；未在 `/roles` 等路由创建业务数据（roles 4→4）。
- 生产新增（仅本 QA 夹具，均为追加型写入）：
  - 会话 `ses.1795487744564.33695153`（key `qa-p1c-hdr-1795487744`，202 → 200 重放 → 409 异载荷）
  - 会话 `ses.1795487868185.096434e6`（跨路由隔离探针，E-01 使用旧键空间 key `qa-c2-renew3-1795419977`，202）
  - 决策行：allow `ad_ses_a1790d9124caf7bb96a41e443e619a0e`、同 payload node deny `ad_ses_dd6762…`、无 body deny `ad_ses_c8d4a820…`、跨租户/未注册资源 deny 各 1 行，以及对应 route-PEP shadow 行（均为新行，未覆盖历史）
  - 按契约 §7「零业务副作用≠零写入」，本次只读 OBS GET 本身也会由 route-PEP 追加 `mkt.session.read` 决策行；生产节点 agent 的轮询也可能追加读/ready 决策行。均为追加，不改写/删除历史行。
- 使用的身份夹具：短期 JWT（`00002018`，未落盘明文）；节点 mTLS 证书 `node.win.1`（生产已 enrolled，仅用于构造「同 payload 早期 403」，经 Caddy 指纹映射，未改证书/信任）。
- 本地测试产生的 `.pgdata-test-*` 为测试进程临时实例（用例自清理）；本记录文件是唯一仓库写入。

## 8. 复现命令（无凭据）

```bash
# 仓库
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 \
  test/session-e01-header-idempotency.test.mjs test/session-authz-decision.test.mjs \
  test/lease-renew.test.mjs test/sec-pdp-idempotency.test.mjs \
  test/deliv-session-e2.test.mjs test/session-observability.test.mjs \
  test/authz-decision-index.test.mjs

# 生产（服务器侧；JWT 由容器内 JWT_SECRET 现场签发，不回显）
KEY="qa-p1c-hdr-$(date +%s)"
curl -sk -X POST https://eaagp.lcetron.com:4433/api/v1/market/sessions \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H "Idempotency-Key: $KEY" -d '{"tenantId":"tenant-a","orgPositionId":"pos.e37.quality","grantId":"grant.e3.7.001","purpose":"…","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1","dataScopeRequests":["QMS-READ"]}'

# 只读核对
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c \
 "select count(*) from request_idempotency where key='$KEY'"
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c \
 "EXPLAIN (ANALYZE,BUFFERS) SELECT * FROM authorization_decisions WHERE resource='<sid>' OR resource='market-session:<sid>' OR (environment->>'sessionId')='<sid>' OR subject='grant.e3.7.001' ORDER BY (action='mkt.session.create') DESC, decided_at DESC LIMIT 1"
```

## 9. 结论摘要

- **独立结论：PASS**。AC-1~AC-6 均有本次自取的仓库执行证据与生产只读/受控请求证据。
- 部署与 HEAD 代码一致（6/6 文件哈希）、v52 索引已生效、E-01 header 幂等/`request_hash` 口径/索引/审计/OBS 均与契约一致。
- 遗留 2 个 Low（验证脚本探针、契约 `tenant_id` 口径）与 1 条 Info，均不阻断一期闭环。
