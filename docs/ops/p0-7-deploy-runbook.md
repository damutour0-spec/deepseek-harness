# P0-7 ERP MCP 部署 Runbook（task-69 + task-71 QA 放行修正）

> 适用版本：`feat/eaagp001-ontology-skill` 上 task-69（工具门策略基线 + ERP 审计持久化 + dist 校验）
> 与 **task-71**（P0-7 QA 放行：mock 守卫显式化 + adapterMode 可观测 + 本 runbook 实测修正）。
> 契约依据：`docs/contracts/phase2-erp-mcp-adapter.md` §6.2 / §6.5 / §14；
> 实测依据：`docs/PHASE2-P0-7-QA-验收记录-2026-11-25.md`（F-01/F-05/F-06）。
> 真实 ERP（鼎捷 GP5.1）联调、真实 DSH GUI 内 MCP 注册、外部 WORM 锚点：**NOT RUN**（见 §9）。
> task-82（2026-11-25）：新增 **§11 Caddy /approvals 路由与 bind-mount 生效规则**（生产已由 Manager
> restart 生效）；节点 token/config 卫生见 [node-token-hygiene.md](./node-token-hygiene.md)（建议与模板，NOT RUN）。
> task-83（2026-11-25）：新增 **§12 ERP 写路径 SSH 程序更新**（`ERP_WRITE_BACKEND=ssh-program` 默认；
> 真实只读探测 PASS，**真实程序写 NOT RUN**；需先放置 `erp-ssh.json` 并 pin 主机密钥）。

---

## 0. 变更清单（本次部署必须知道）

| 变更 | 文件/对象 | 生效方式 | 失败时的表现 |
|---|---|---|---|
| 工具门策略基线 | `governance/src/pdp.ts` `BUILTIN_ERP_TOOL_POLICY_ROWS` | 随应用发布（policy-as-code，无需 DB 种子） | 未升级 → 管理员工具仍 `NO_MATCHING_POLICY`（默认拒绝） |
| 工具门跨租户 scope | `erp-decisions.ts` `createPdpErpToolAuthorizer` | 随应用发布 | 旧版本不识别 `data_scope=租户` 的工具门限定 |
| ERP 审计表 | `governance/db/migration-v56-p07-erp-audit-persistence.sql` | `npm run migrate`（**先于应用**） | 应用先上 → 工具调用 `ERP_AUDIT_UNAVAILABLE`（fail-closed） |
| 审计 DB sink 默认注入 | `erp-mcp-http.ts` `createErpMcpRuntime`（`db` 为 Pool 时） | 随应用发布 | DB 不可用/缺表 → 工具调用 fail-closed |
| 文档/契约 | `docs/contracts/phase2-erp-mcp-adapter.md` §14 | — | — |
| **mock 守卫显式化**（task-71） | `governance/src/integrations/erp-config.ts` `assertMockAllowedInEnvironment` / `resolveErpAdapterMode` | 随应用发布 | 生产（`NODE_ENV=production` 或 `DEPLOYMENT_ENV=production`）下 mock 未显式 `ERP_ALLOW_MOCK_IN_PRODUCTION=true` → MCP 首次调用 503 `ERP_MOCK_FORBIDDEN_IN_PRODUCTION`（runtime 懒构造，治理面启动不受影响） |
| **adapterMode 可观测**（task-71） | `erp-mcp-http.ts` 启动日志 + `GET /api/v1/integrations/erp/adapter-status` | 随应用发布 | 缺失 → 只能翻容器 env；端点返回 401/404 即未部署本卡 |
| **部署 env 显式化**（task-71） | `deploy/docker-compose.prod.yml` 的 `NODE_ENV` / `ERP_ADAPTER_MODE` / `ERP_ALLOW_MOCK_IN_PRODUCTION` | 重建并重建容器（`docker compose ... up -d governance`） | 缺 `NODE_ENV=production` → 守卫不生效（F-01 根因，禁止再依赖“未设置=非生产”的隐性默认） |
| **Oracle 直连后端**（task-76） | `governance/src/integrations/erp-db-*.ts`、`governance/Dockerfile`（libaio1 + oracledb 门禁）、`deploy/docker-compose.prod.yml`（Instant Client 只读挂载 + `ERP_DB_*` env） | 重建镜像；`.env.prod` 设 `ERP_ADAPTER_MODE=real` + `ERP_BACKEND=oracle-db` + `ERP_DB_*`；**先按 §10.1 修复 `libclntsh.so` 软链** | 配置/驱动/客户端/连接失败 → 工具调用 `ERP_DB_CONFIG_INVALID` / `ERP_DB_DRIVER_UNAVAILABLE` / `ERP_DB_CLIENT_UNAVAILABLE` / `ERP_DB_CONNECT_FAILED`（fail-closed，**不返回空数据、不降级 mock**） |
| 构建阶段脚本 | `governance/Dockerfile` build 阶段 `COPY scripts ./scripts` | 重新构建镜像 | 缺 → 容器内 `npm run build` 报 `Cannot find module '/app/scripts/copy-erp-assets.mjs'`（部署阻塞；见 §6.1/§6.2） |
| **写门审批强校验**（task-81） | `erp-write.ts` 默认 join legacy `approval` 表（存在/approved/tool/SoD） | 随应用发布；无需新 env | 审批单非法/自审 → `ERP_WRITE_APPROVAL_INVALID` 403（不写）；无治理 DB → 审批无法验证，fail-closed |
| **幂等持久化**（task-81） | `governance/db/migration-v57-p07-erp-write-idempotency.sql` + `erp-write.ts` DB 幂等 store | `npm run migrate`（**先于应用**） | 缺表/DB 不可用 → 写操作 `ERP_UNAVAILABLE`（fail-closed）；无 DB 时降级内存（单实例、重启失效） |
| **Caddy `/approvals` 路由**（task-82） | `deploy/Caddyfile.{4433,lcetron,lcetron-8443}`：`@governance` 路径增加 `/approvals*` | 修改 bind-mount 文件后**必须 `docker restart deploy-caddy-1`**；`caddy reload` 对换了 inode 的 bind-mount **不生效**（见 §11.3） | 未 restart → `/approvals` 仍落到 SPA（POST/GET 均非治理路由），审批接口不可达；ERP 写门只能容器内直连 3000 |
| **节点 token/config 卫生**（task-82） | `docs/ops/node-token-hygiene.md`（目录迁移/ACL/轮换/停用开关/历史事件模板） | 纯文档与模板；**未改生产** | 不适用（治理建议） |
| **SSH 程序写**（task-83，默认） | `governance/src/integrations/erp-ssh-{config,program,write}.ts`、`package.json`（`ssh2`）、`.env.prod.example` | `.env.prod` 设 `ERP_WRITE_BACKEND=ssh-program`、`ERP_SSH_*`、`ERP_SSH_HOST_KEY_SHA256`；按 §12.2 放置 `/run/secrets/erp-ssh.json`（root 0600）；重建镜像/容器 | 未放置 SecretRef/未 pin/主机密钥不匹配/SSH 失败 → **首次写** `ERP_CONFIG_INVALID` / `ERP_PROGRAM_FAILED`（读工具不受影响；**不回落 DB UPDATE/mock**）；rc=0 但回读非 4 → `ERP_PROGRAM_VERIFY_FAILED` |

`policyDigest` 变化（空 DB `policy` 表下）：`pol_9b7af5593095eb7f` → `pol_3bf27f1124c14219`
（task-69）→ **`pol_9b4b303d0e2887cd`**（task-72 新增 `erp-operator` 工具门基线行后；
`sha256:9b4b303d0e2887cd…`，生产实测一致）。缓存按 digest 自然 miss；历史
`authorization_decisions` 行不回填（保留当时策略快照）。

---

## 1. 部署顺序（固定）

```text
⓪ 确认治理面 ERP 模式 env：NODE_ENV=production；ERP_ADAPTER_MODE=mock|real；
   mock E2E 窗口才显式 ERP_ALLOW_MOCK_IN_PRODUCTION=true（见 §4.3；移除时机见 §4.4）
① 备份/确认 DATABASE_URL 指向治理面库
② 应用迁移（含 v56）           node scripts/migrate-up.mjs
③ 校验 erp_audit_event 表/索引/约束存在
④ 发布应用（dist 已构建且含 erp-assets）
⑤ 重启/滚动治理面；确认 ERP MCP 路由可用，并核对启动日志里的 erpAdapterMode / mockAllowed
⑥ 策略基线 + 跨租户 allow/deny 验证（§3）
⑦ MCP HTTP smoke（§4）→ 审计落库/链验证（§5）→ dist 资产校验（§6）
```

> **顺序不可颠倒**：应用升级后默认用 DB 审计 sink；`erp_audit_event` 不存在时，读/写工具都会因
> 写前审计失败而返回 `ERP_AUDIT_UNAVAILABLE`（这是有意的 fail-closed，不静默降级到内存）。

启动后先核对模式 env 与启动日志（期望 `NODE_ENV=production`、`ERP_ADAPTER_MODE=mock`、
`ERP_ALLOW_MOCK_IN_PRODUCTION=true` 仅在 mock E2E 窗口）：

```bash
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' deploy-governance-1 \
  | grep -E '^(NODE_ENV|ERP_ADAPTER_MODE|ERP_ALLOW_MOCK_IN_PRODUCTION)='
docker logs deploy-governance-1 2>&1 | grep -m1 'ERP adapter mode resolved at startup'
# 期望日志字段：erpAdapterMode=mock|real、mockAllowed=true|false、guardState=real|mock_allowed|mock_exception|mock_forbidden
```

---

## 2. 数据库迁移

```bash
cd governance
export DATABASE_URL='postgres://<user>:<pass>@<host>:5432/<db>'
node scripts/migrate-up.mjs        # 幂等：已应用文件跳过
```

校验（psql 或任意 SQL 客户端）：

```sql
SELECT to_regclass('public.erp_audit_event') AS erp_audit_event;   -- 非 NULL
SELECT indexname FROM pg_indexes WHERE tablename = 'erp_audit_event' ORDER BY indexname;
-- 期望：erp_audit_event_chain_sequence_uq / _chain_hash_uq / _tenant_idx / _work_order_idx / _decision_idx / _pkey（共 6 个）
SELECT conname FROM pg_constraint WHERE conrelid = 'erp_audit_event'::regclass ORDER BY conname;
-- 期望：sequence/actor/outcome/type/mode/hash/policy_digest 等 CHECK
SELECT to_regclass('public.erp_write_idempotency') AS erp_write_idempotency;   -- task-81，非 NULL
SELECT indexname FROM pg_indexes WHERE tablename = 'erp_write_idempotency' ORDER BY indexname;
-- 期望：erp_write_idempotency_pkey / _expiry_idx / _tenant_wo_idx
```

迁移可重入：重复执行 `migration-v56` / `migration-v57` 不报错、不清空既有行（测试
`p07-erp-audit-db.test.mjs`「migration-v56 可重入」、`p07-erp-write-approval-idempotency.test.mjs` 覆盖）。

---

## 3. 策略基线生效验证（allow / deny）

### 3.1 管理员 allow（基线，无需 DB policy 行）

主体：`kind=human` + JWT 租户成员 + 角色 `admin` / `tenant-gateway-admin` / `tenant-admin`。

mock 窗口的工单号必须用内置 fixture（`ERP_MOCK_FIXTURE_IDS`）；**`WO-1`、`WO-MOCK-001` 均返回 `ERP_NOT_FOUND`**：

| fixture | 工单号 | 语义 |
|---|---|---|
| kitted | `WO-MOCK-KITTED-001` | 齐套（2→4 全链） |
| shortage | `WO-MOCK-SHORT-002` | 缺料（不写状态） |
| already-released | `WO-MOCK-RELEASED-003` | 已是状态 4（unchanged） |
| invalid-status | `WO-MOCK-STATUS5-004` | 状态 5+（写拒绝） |
| no-material-list | `WO-MOCK-NO-MATERIALS-005` | 未产生备料档 |

```bash
# 用管理员 JWT（token 内必须带租户成员；tenantId 不来自请求体）
curl -sS -i -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}'
```

期望（mock E2E 窗口）：HTTP 200，`result.isError=false`，`structuredContent.adapterMode="mock"`、
`fixture="kitted"`（task-71 起错误结果也带 `_meta.adapterMode`，见 QA F-02/task-72）。
真机窗口改为真实工单号，且 `adapterMode="real"`、`fixture=null`。
决策证据：

```sql
SELECT resource, action, decision, reason, policy_version, tenant_id
  FROM authorization_decisions
 WHERE action = 'erp.tool.invoke'
 ORDER BY decided_at DESC LIMIT 5;
-- 期望：resource='erp-tool:erp.query_work_order'，decision='PERMIT'，reason='EXPLICIT_ALLOW'
--       policy_version 为新摘要（task-72 起为 pol_9b4b303d0e2887cd…，随 DB policy 内容变化）
```

### 3.2 非管理员 / 无角色 deny（默认拒绝未放宽）

```bash
# 普通成员（例如 member）或没有角色
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $MEMBER_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}'
```

期望：`result.isError=true`，`error.code=ERP_TOOL_DENIED`，
`reasonCode=NO_MATCHING_POLICY`（无角色时为 `NO_ROLE_ASSIGNMENT`）；
`authorization_decisions` 有对应 `DENY` 行。**若需要普通角色可调用**，按契约 §14.3 登记 DB allow：

```sql
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp-tool:*', 'erp.tool.invoke', NULL, 'allow');
-- 写门仍需单独登记（保持 task-67 语义）：
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('kitting-operator', 'erp.work-order:*', 'erp.update_work_order_status', NULL, 'allow');
```

### 3.3 跨租户 deny（`data_scope`）

为租户 A 的普通角色登记 `data_scope='tenant-a'` 的 allow 后：

- 租户 A 的该角色 → `PERMIT / EXPLICIT_ALLOW`；
- 租户 B 的同角色 → `DENY / NO_MATCHING_POLICY`（不继承 A 的 `data_scope`）。

### 3.4 写门（task-67 保留）

- 工具门 PERMIT **不等于**写门 PERMIT：写工具还需 `erp.update_work_order_status` 的 DB allow + 审批单（默认要求）；
- 缺审批 → `ERP_WRITE_APPROVAL_REQUIRED`，ERP 不写；缺写门 allow → `ERP_WRITE_DENIED`。

### 3.5 写门审批强校验与幂等持久化（task-81 / E2E-2 D9·D11）

**审批单强校验**（默认实现；契约 §6.3）：写门 join legacy `approval` 表（`governance/src/approvals.ts` 的
`POST /approvals` + `POST /approvals/:id/decide` 流程），逐项校验：

```sql
SELECT id, requester, tool, status, decided_by, decided_at
  FROM approval WHERE id = $1;   -- 例：id='1'
-- 必须同时满足：status='approved' AND tool='erp.update_work_order_status'
--               AND decided_by IS NOT NULL AND lower(btrim(decided_by)) <> lower(btrim(requester))
```

失败 → `ERP_WRITE_APPROVAL_INVALID`（403），`error.details.reasonCode` ∈
`APPROVAL_NOT_FOUND / APPROVAL_NOT_APPROVED / APPROVAL_TOOL_MISMATCH / APPROVAL_REQUESTER_MISSING /
APPROVAL_DECIDER_MISSING / APPROVAL_SOD_VIOLATION / APPROVAL_STORE_UNAVAILABLE`；不写 ERP、幂等键释放、审计 `DENIED`。

- 无治理 DB（内存审计 sink / `DATABASE_URL` 缺失）→ 审批无法验证，**fail-closed**（不是“跳过审批”）；
- legacy `approval` 表无撤销/过期列：非 `approved` 一律拒绝；显式撤销/过期列扩展 NOT RUN；
- **E2E-2 的 `approval id=1` 是自审**（`requester=decided_by=00002018`），按 task-81 规则会被
  `APPROVAL_SOD_VIOLATION` 拒绝；生产写必须由**第二人**创建并批准审批单。

**幂等持久化**（migration-v57，契约 §6.4）：

```sql
SELECT to_regclass('public.erp_write_idempotency') AS erp_write_idempotency;   -- 非 NULL
SELECT idempotency_key, work_order_no, target_status, state, error_code, created_at
  FROM erp_write_idempotency ORDER BY created_at DESC LIMIT 10;
-- 成功写：state='SUCCEEDED' 且 result_json 非空；失败写：state='FAILED'（同键重放 409，人工对账后换新键）
```

- 写服务在 DB 审计 sink 可用时默认使用 `erp_write_idempotency`：**跨进程/重启/多实例**一致；
  同键同载荷重放返回首次结果（`replayed:true`）且不重复写；同键异载荷 → `ERP_IDEMPOTENCY_KEY_REUSED`（409）；
- 无治理 DB 时降级为内存幂等（单实例、重启失效）；**生产必须保持 DB 可用**，否则重启后同键可被重复执行；
- 迁移未执行时写操作会因缺表返回 `ERP_UNAVAILABLE`（fail-closed），修复方式是补跑迁移，不是绕过幂等。

**W4 / W5 语义**（契约 §4.6）：

- W4 已是目标状态：返回成功包络 `changed:false` + `reasonCode:"ALREADY_AT_TARGET_STATUS"`，审计 `UNCHANGED`，不写 ERP、
  不要求授权/审批；该结果同样进入幂等表（同键重放返回同一 `changed:false`）；
- W5 非法 target：`ERP_TARGET_STATUS_INVALID`（422），并**先落一条 `DENIED` 审计事件**
  （`detail.validation="targetStatus"`），不写 ERP、不占幂等键。

---

## 4. MCP HTTP smoke

端点：`POST /api/v1/integrations/erp/mcp`（JSON-RPC 2.0）。
**认证先于路由**（P0-7 QA F-06 实测）：无有效身份时全局 `onRequest` 先返回 401
`{"error":"unauthorized"}`；**带有效身份**访问 `GET`/`DELETE` 才得到 405 + `allow: POST`
（本端点不提供 SSE 长连接）。

### 4.1 未认证 / 已认证但无租户 → 401

```bash
curl -sS -i -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# 实测（HEAD）：HTTP 401，body {"error":"unauthorized"}
# 这不是 JSON-RPC -32001：全局认证钩子（src/index.ts onRequest）在路由之前就拒绝了。
```

两种情况都返回 401，但形态不同（不要按旧文档混淆）：

| 场景 | HTTP | body |
|---|---|---|
| 无 token / token 无效 | 401 | `{"error":"unauthorized"}`（全局认证钩子） |
| 已认证但无租户（如 `AUTH_DISABLED=true` 的 dev 身份） | 401 | JSON-RPC `error.code=-32001`，`error.data.code=ERP_AUTHORIZATION_UNAVAILABLE`（路由内 `erpActorFromAuth` 不猜租户） |

本地联调请用带租户成员的真实 JWT/mTLS 身份。

### 4.2 有租户 → initialize / tools/list

```bash
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'

curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
# 期望：HTTP 200；result.tools.length === 5；tools[*]._meta['eaagp/toolKind'] 为 read/write
```

### 4.3 适配器模式与 mock 守卫（QA F-01 实测口径）

固定语义（`erp-config.ts`，task-71 显式化）：

1. **模式来源**：显式 `ERP_ADAPTER_MODE=mock|real` 优先；未设置 → 默认 mock（`modeSource=default`）；
2. **生产**按 `NODE_ENV=production`（或既有生产标记 `DEPLOYMENT_ENV=production`）判定；
3. 生产下 mock **必须在同一进程显式** `ERP_ALLOW_MOCK_IN_PRODUCTION=true` 才允许；
   `false`/空串/未设置/其它拼写一律拒绝（`ERP_MOCK_FORBIDDEN_IN_PRODUCTION`）；
4. real 模式不受 mock 守卫影响，但仍要求 `ERP_BASE_URL` + `ERP_AUTH_TYPE` + SecretRef。

**API Key 认证配置（task-74 修正）**：`ERP_AUTH_TYPE=apikey` 时，`ERP_API_KEY_HEADER` 是请求头**名**
（默认 `x-api-key`），按普通 env 字符串配置，**不按** SecretRef 校验；真实 key 仍只走
`ERP_API_KEY_SECRET`（SecretRef）。承载 key 值的环境变量**不要**命名为 `ERP_API_KEY`
（该名字是“明文凭证”哨兵，出现即 `ERP_CONFIG_INVALID`）：

```text
ERP_ADAPTER_MODE=real
ERP_BASE_URL=https://erp.example.internal
ERP_AUTH_TYPE=apikey
ERP_API_KEY_HEADER=x-api-key              # 可选；自定义如 X-ERP-Api-Key
ERP_API_KEY_SECRET=env:ERP_API_KEY_VALUE  # SecretRef（file:/... 亦可）
ERP_API_KEY_VALUE=<由 secret 注入，勿提交>
```

- 不要把 header 名写成 SecretRef（`env:...` / `file:...`）：header 名必须是合法 HTTP token，否则
  `ERP_CONFIG_INVALID: ERP_API_KEY_HEADER must be a valid HTTP header name ...`；
- `ERP_API_KEY` / `ERP_PASSWORD` / `ERP_OAUTH_TOKEN` 明文变量仍直接拒绝；`basic` / `oauth2` 配置方式不变；
- 该修正不影响 mock 守卫，也不改变本 runbook 的 mock E2E 窗口。

**未豁免（标准硬化态）**：治理面仍能启动（runtime 懒构造），首次 MCP 调用返回：

```json
{"jsonrpc":"2.0","id":null,"error":{"code":-32002,"message":"ERP MCP server is not available",
 "data":{"domain":"erp","code":"ERP_MOCK_FORBIDDEN_IN_PRODUCTION","status":500,"retryable":false}}}
```

即 HTTP 503，而不是“静默跑 fixture”。复现守卫拒绝（容器内只读）：

```bash
docker exec -e NODE_ENV=production -e ERP_ADAPTER_MODE=mock -e ERP_ALLOW_MOCK_IN_PRODUCTION= \
  deploy-governance-1 node -e 'import("./dist/integrations/erp-index.js").then(m=>{try{m.createErpAdapter({env:process.env});console.log("ALLOWED")}catch(e){console.log("GUARD="+e.code)}})'
# 期望：GUARD=ERP_MOCK_FORBIDDEN_IN_PRODUCTION
```

**E2E-1 mock 窗口（当前显式例外）**：`deploy/docker-compose.prod.yml` 设置
`NODE_ENV=production` + `ERP_ADAPTER_MODE=mock` + `ERP_ALLOW_MOCK_IN_PRODUCTION=true`。
此时读工具返回 200 且 mock 标注齐全（不得当作真机验收）：

```bash
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}'
# 期望：HTTP 200；result.isError=false；structuredContent.adapterMode="mock"；fixture="kitted"
```

**可观测**（只读端点，需认证；不返回 URL/凭证/租户）：

```bash
curl -sS "$GOV/api/v1/integrations/erp/adapter-status" -H "authorization: Bearer $ADMIN_JWT"
# 期望：{"adapterMode":"mock","modeSource":"explicit","mockAllowed":true,
#        "guardState":"mock_exception","production":true,"productionSource":"NODE_ENV",
#        "allowMockInProduction":true,"runtime":"not_initialized|initialized","configError":null}
```

`guardState` 取值：`real`（真机）/ `mock_allowed`（非生产 mock）/ `mock_exception`（生产 + 显式豁免）/
`mock_forbidden`（生产 mock 未豁免，MCP 调用会 503）。启动日志同时输出
`erpAdapterMode` / `mockAllowed`（`grep 'ERP adapter mode resolved at startup'`）。

写工具示例（**mock 窗口不执行真实写**；真实写需 A4 工单 + 审批 + 写门 allow）：

```bash
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"erp.update_work_order_status","arguments":{"workOrderNo":"WO-MOCK-KITTED-001","targetStatus":"4","idempotencyKey":"smoke-1","approvalId":"APPR-SMOKE-1"}}}'
```

- 真实 ERP 写操作**不在本 runbook 的 smoke 范围**（需 A4 测试工单与审批单；真实写 NOT RUN）；
- 单次请求体受 Fastify 1MB bodyLimit 约束；生产建议在网关/反代做限流与访问控制。

### 4.4 mock 豁免的登记与移除（必须执行）

**登记（E2E-1 mock 窗口）**：仅在 `ERP_ADAPTER_MODE=mock` 且确需 mock E2E 时，于
`deploy/docker-compose.prod.yml` 保留 `ERP_ALLOW_MOCK_IN_PRODUCTION=true`，并在变更记录中登记
开启时间/原因/负责人与移除日期。该开关是**显式测试例外**，不是长期生产配置。

**移除（E2E-1 通过后 / 切真机前）**：

1. 删除 compose 中 `ERP_ALLOW_MOCK_IN_PRODUCTION` 行（或置 `false`），设置
   `ERP_ADAPTER_MODE=real`，配置 `ERP_BASE_URL`、`ERP_AUTH_TYPE`，并按 SecretRef 配置 `*_SECRET`
   （apikey 的 `ERP_API_KEY_HEADER` 是普通字符串，见 §4.3；不要提交真实凭证）；
2. 重新构建镜像并重建容器：`docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance`；
3. 验证：`adapter-status` 应返回 `adapterMode="real"`、`guardState="real"`、`mockAllowed=true`；
   若仍为 mock 且未豁免 → 首次调用 503 `ERP_MOCK_FORBIDDEN_IN_PRODUCTION`（fail-closed，属预期）；
4. 回退：恢复上一次镜像 + 通过变更记录重新登记临时豁免；不得通过删除守卫代码“解决”503。

### 4.5 E2E stdio 身份与工具门基线（task-72 F-04，MCP stdio 场景）

节点侧若通过 **MCP stdio** 调用 ERP 工具（而非 HTTP），actor 由受信 supervisor env 提供；E2E-1/E2E-2 使用
`erp-operator` 角色（task-72 新增 builtin 工具门基线，human/service 生效；node/runtime 仍默认拒绝）：

```text
DATABASE_URL=postgres://...            # 供决策落库/审计
ERP_MCP_ACTOR_KIND=service
ERP_MCP_ACTOR_SUBJECT=erp-service
ERP_MCP_ACTOR_TENANT=tenant-a
ERP_MCP_ACTOR_ROLES=erp-operator
ERP_ADAPTER_MODE=mock                  # E2E-1；E2E-2 切 real 并移除 mock 豁免
```

验证：stdio `tools/list` 可见 5 工具；`erp.query_work_order` 调用后
`authorization_decisions` 出现 `action='erp.tool.invoke'`、`resource='erp-tool:erp.query_work_order'`、
`decision='PERMIT'`；`erp_audit_event.decision_id` 与该决策 `environment->>'pdpDecisionId'` 可 join（见 §5.3）。

### 4.6 E2E-1 节点 DSH 侧 MCP 注册（task-75 + task-77，方案 A：HTTP remote）

节点在 DSH 会话 patch 中追加 `@deepseek-ai/dsh-mcp-client`（`streamable-http`）+ 节点白名单插件
`@mfg/erp-mcp-tool-scope`，让 Agent 看到 5 个 ERP 工具。默认关闭，需显式启用。

**前置（必须先满足，否则调用会被 fail-closed 拒绝）**：

1. 治理面 gateway MCP 策略默认 **deny**（`gateway-policy.ts` `mcp.default='deny'`）。节点 PEP 对所有
   `mcp__erp__*` 调用强制 `POST /gateway/mcp/check`（GW-02）；部署必须显式放行：
   ```bash
   # .env.prod 或 gateway policy 文件（二选一）
   GATEWAY_MCP_ALLOW=erp:*
   # 或 {"mcp":{"allow":["erp:*"]}}
   ```
   未放行时 Agent 调用会返回 `MCP tool erp:<tool> denied by gateway`，属预期 fail-closed，不是节点故障。
2. MCP HTTP 身份：JWT 必须由治理面 `onRequest` 接受并带租户；admin human 基线已允许 5 工具；
   使用 service 身份时按契约 §14.3 为**具体主体**登记 `erp.tool.invoke` DB allow（`erp-operator`
   基线只覆盖 stdio）。`AUTH_DISABLED=true` 的 dev 身份无租户 → MCP 401，不能用于本路径。
3. 端点只支持 JWT 请求头；DSH mcp-client 不能配置客户端证书。若治理面仅开 mTLS，需反代注入身份或
   改用 §4.5 的 stdio 路径（本切片未实现 stdio 自动注册）。
4. **节点 PEP 的网关身份（task-77）**：`permission-pep` 在会话内对每个 MCP 工具调用强制请求
   `POST /gateway/mcp/check`，Bearer token 取 `config.mcpGateway.token` 或
   `process.env.DSH_MCP_GATEWAY_TOKEN`。node-agent 只注入 `ERP_MCP_TOKEN` 时该请求返回 401，
   PEP fail-closed → 所有 ERP MCP 工具 DENY（E2E-1 实测）。必须为节点配置
   `DSH_MCP_GATEWAY_TOKEN` 或 `DSH_MCP_GATEWAY_TOKEN_FILE`（见下方节点环境）。
   **注意**：这是节点请求治理面的身份，与第 1 条的 `GATEWAY_MCP_ALLOW=erp:*` 放行规则是两个独立前置。

**节点环境（config.env / resident.env，token 不得提交仓库或写入日志）**：

```text
ERP_MCP_ENABLED=true
ERP_MCP_URL=https://<governance>/api/v1/integrations/erp/mcp   # 默认 <CONTROL_PLANE>/api/v1/integrations/erp/mcp
ERP_MCP_TOKEN_FILE=C:\mfg\secrets\erp-mcp.jwt                  # 或 ERP_MCP_TOKEN（优先）
# task-77：PEP /gateway/mcp/check 的 Bearer token
DSH_MCP_GATEWAY_TOKEN_FILE=C:\mfg\secrets\dsh-mcp-gateway.jwt   # 或 DSH_MCP_GATEWAY_TOKEN（优先）
```

`ERP_MCP_TOKEN_FILE` 由 SecretRef/受控文件挂载提供；节点只把它注入 DSH 子进程 env。patch 中
`headers.Authorization` 是 `!!js` 表达式（`process.env.ERP_MCP_TOKEN`），**没有 token 明文**。
production 下非 loopback 必须 HTTPS；相对地址、内嵌凭证、query/fragment、路径不以
`/api/v1/integrations/erp/mcp` 结尾都会被拒绝（节点日志 `erp MCP registration skipped`，不生成行）。
`DSH_MCP_GATEWAY_TOKEN(_FILE)` 同理：node-agent 启动时解析一次（env 优先，文件内容 trim），
只注入 DSH 子进程 env，不写 patch/日志/digest；缺失或不可读时输出一次性告警但不阻塞会话，
PEP 对网关检查 fail-closed。轮换 token 后需重启节点代理。

**启用后重启节点代理**（不要只重启 DSH 子进程；patch 在 activate 时生成）。期望日志：

```text
[node-agent] DSH gateway token ready for permission-pep /gateway/mcp/check (source=file)
[node-agent] erp MCP registration enabled: server=erp url=https://.../api/v1/integrations/erp/mcp tokenSource=file tools=5
[node-agent] ERP MCP endpoint probe ok: tools=5 (whitelist match)
```

未配置/不可读 gateway token 时（一次性告警，不阻塞会话；MCP 调用预期 fail-closed）：

```text
[node-agent] DSH gateway token not injected: DSH_MCP_GATEWAY_TOKEN_FILE cannot be read (ENOENT)；DSH 会话仍会启动，但 permission-pep /gateway/mcp/check fail-closed，所有 MCP 工具调用将被拒绝（请配置 DSH_MCP_GATEWAY_TOKEN 或 DSH_MCP_GATEWAY_TOKEN_FILE 后重启节点代理）
```

`probe` 会真实调用 `initialize` + `tools/list` 校验 5 工具；失败只 warning，不阻断会话启动：

```text
[node-agent] ERP MCP endpoint probe failed: ECONNREFUSED；会话仍会启动，DSH 将按重连策略恢复
```

**会话内验收（stderr 带外证据，权威命令见 `node-agent/README.md`）**：

- `plugin:mfg/permission-pep/activated.data.visibleTools` 恰好包含 5 个 `mcp__erp__*`；
- PEP 的 `/gateway/mcp/check` 不再返回 401：任务内 `mcp__erp__*` 调用出现 `tool/result` 而非
  `denied by gateway`（若仍 401，先核对 `DSH_MCP_GATEWAY_TOKEN(_FILE)` 与节点重启日志）；
- `plugin:mfg/erp-mcp-tool-scope/activated.data.visibleErpTools` = 5，`deniedErpTools=[]`；
- 真实任务出现 `tool/call`（`mcp__erp__erp_query_work_order_...`）与 `tool/result`；
  mock 窗口结果含 `"adapterMode":"mock"` + `fixture`，写工具仍走审批链；
- 治理面 `authorization_decisions` / `erp_audit_event` 按 §5.3 join 可追溯。

**回滚**：`ERP_MCP_ENABLED=false` 并重启节点代理；已签发的 MCP JWT 与 gateway token 在治理面
吊销/轮换。回滚后 Agent 看不到 ERP 工具，但会话与既有工具不受影响。

**本地验证（本次交付实跑，非真机验收）**：

```powershell
cd node-agent
node --test test/gateway-token.test.mjs   # task-77：env/file 注入、缺失/空/不可读、不泄露
node --test test/erp-mcp-config.test.mjs test/erp-mcp-tool-scope.test.mjs
node --test test/erp-mcp.e2e.test.mjs   # 真实 DSH + mock MCP server + mock LLM
```

本地 e2e 已证明：真实 `dsh --profile sdk` 会话恰好 5 工具、`erp.query_work_order` 调用返回
`adapterMode=mock`、token 只经 DSH 子进程 env、MCP 不可达时会话仍启动。
**NOT RUN**：真实节点窗口 + 真实 JWT + 真实 ERP；gateway 放行与租户策略需在部署窗口按上述前置登记。

### 4.6.1 DSH 工具名映射与最小权限（task-78 / P0-7 B2）

**背景**：治理面 `toolAllow` 是逻辑名（`erp.query_work_order`），DSH 注册名是
`mcp__erp__erp_query_work_order_0a27ca4f842a`。2026-11-25 E2E-1 实测旧节点包的 `restrict-skipped`
即两者不一致导致可见工具未收窄。本卡由 `permission-pep` 在 activation 映射（契约
[`dsh-tool-name-mapping.md`](../contracts/dsh-tool-name-mapping.md)）。

**部署包要求**（`node-pkg` 解压到 `C:\eaagp` 后必须同时存在）：

```text
node-agent\erp-mcp.mjs                     # 已在 task-75 包内
bundles\permission-pep\index.js             # 由 runtimePatch 以 file URL 装载
bundles\permission-pep\mcp-tool-name.js     # task-78 新增；缺失时 PEP 装载失败 → 会话不启动
bundles\erp-mcp-tool-scope\index.js
```

发版打包时 **必须包含 `bundles/permission-pep/mcp-tool-name.js`**（`package.json` 的 `files` 已声明）；
旧包（`node-pkg-20261125b` 及更早）没有该文件，不能直接复用。

**会话内期望证据**（stderr `MFG_POLICY_EVENT`，节点持久化到 TaskRun）：

```text
plugin:mfg/permission-pep/activated.data:
  toolAllow           = ["erp.query_work_order", ..., "erp.update_work_order_status"]
  toolAllowMode       = "mcp-narrowing"           # 纯 MCP 岗位（role.p07.kitting）
  toolAllowResolved   = 5 个 mcp__erp__* 公共名
  toolAllowUnresolved = []
  restrictApplied     = true / false   # 见下
  visibleTools        = 基础工具(read/write/...) + 恰好 5 个 mcp__erp__*

# restrictApplied 语义：
#  - 网关注册了白名单之外的 mcp__erp__*（异常/漂移）→ true，restrictFilter.deny 恰为该工具；
#  - MVP 端点只注册 5 个工具 → false + 事件 restrict-not-needed（没有可隐藏的工具，不是失败）。
```

- 若 `toolAllowUnresolved` 非空：先核对 Tool AssetVersion `schema.runtimeToolName` 是否与 DSH
  `tools/list` 的 raw name 一致；未解析名字按 fail-closed 处理（对应工具不可见/被 guard 拒绝），
  **不会**静默放宽。历史 `dsh-compiler-0.1.0`（assetId 形态）需重编译为 0.2.0+。
- 若出现 `restrict-failed`（不是 `restrict-not-needed`）：说明 DSH 拒绝了含已解析名字的 filter，
  需按 reason 排查；此时 `toolAllow` guard 仍会拒绝不在允许集的 `mcp__*`（fail-closed）。
- 调用期：不在允许集内的 `mcp__*` 返回 `policy=toolAllow` deny；写工具仍由 `guardWrites` + PDP 兜底
  （本卡未改授权语义）。
- `@mfg/erp-mcp-tool-scope` 的 `activated.data.visibleErpTools` 仍应为 5、`deniedErpTools=[]`
  （纵深防御，两处都应成立）。

**本地验证（本卡实跑，非真机）**：

```powershell
cd node-agent
node --check node-agent.mjs
node --test --test-concurrency=1 test/erp-mcp-tool-allow-map.test.mjs
node --test --test-concurrency=1 test/erp-mcp.e2e.test.mjs
node --test --test-concurrency=1 test/*.test.mjs
```

`erp-mcp.e2e.test.mjs` 的 task-78 用例让 mock MCP 额外暴露第 6 个 ERP 工具（`erp.drop_work_order`），
断言 `restrictFilter.deny` 恰好为该工具、`visibleTools` 只含 5 个白名单 `mcp__erp__*` 且保留 `read`。
**真机 E2E 复跑 NOT RUN**（需先发版含 `mcp-tool-name.js` 的节点包 + `DSH_MCP_GATEWAY_TOKEN` 配置）。

---

### 5.1 行样例

```sql
SELECT event_id, sequence, tenant_id, event_type, outcome, reason_code,
       work_order_no, decision_id, payload_hash, prev_chain_hash, chain_hash, occurred_at
  FROM erp_audit_event
 WHERE tenant_id = '<tenant>'
 ORDER BY sequence DESC
 LIMIT 5;
```

期望：`sequence` 连续；`prev_chain_hash` = 上一条 `chain_hash`（首条为
`sha256:000…0`）；`payload_hash` = `sha256(canonicalJson({type,adapterMode,workOrderNo,idempotencyKey,detail}))`；
写工具事件（`erp.work_order.status_change`）`outcome` 依次为 `ATTEMPTED` / `SUCCEEDED`（或 `DENIED` / `FAILED`）。

### 5.2 整链验证（应用侧，只读）

```bash
cd governance
DATABASE_URL='postgres://...' node --import tsx --input-type=module -e "
import pg from 'pg';
import { verifyErpAuditChain } from './src/integrations/erp-index.ts';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const result = await verifyErpAuditChain(pool);
console.log(JSON.stringify(result));
await pool.end();
"
# 期望：{"chainId":"audit-erp","valid":true,"brokenAt":null,"reason":null,"checked":N,"headHash":"sha256:…"}
```

`valid=false` 时 `brokenAt`/`reason` 指出第一个断点（篡改或缺口），应立即按安全事件处理，
不得通过改链"修复"；只追加表不做 UPDATE/DELETE。

### 5.3 与授权事实关联（范围有限，按实测）

```sql
-- 仅对**写工具**成立：erp_audit_event.decision_id = 写门 PDP 的 dec_* / pdpDecisionId
SELECT e.event_id, e.event_type, e.outcome, e.decision_id, d.action, d.decision
  FROM erp_audit_event e
  JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
 WHERE e.request_id = '<requestId>'
 ORDER BY e.sequence;
-- 期望：写工具的 ATTEMPTED/SUCCEEDED 事件与写门决策行（action='erp.update_work_order_status'）可 join
```

写工具：`erp_audit_event.decision_id` = **写门** PDP 的 `pdpDecisionId`（`action='erp.update_work_order_status'`），
ATTEMPTED/SUCCEEDED 两条均可 join。

读/计算工具（`erp.query_work_order`、`..._materials`、`..._inventory_availability`、`eaagp.check_kitting`）：
task-72/F-03 起审计事件写**工具门** decisionId（`action='erp.tool.invoke'`），5 个工具均可按
`d.environment->>'pdpDecisionId' = e.decision_id` join；直接调 Adapter（绕过 MCP 工具门）时为 NULL，属预期。

---

## 6. dist 资产校验

```bash
cd governance
npm run build     # tsc + node scripts/copy-erp-assets.mjs（缺/空资产 → exit 1）
test -s dist/integrations/erp-assets/ontology.erp-kitting.yaml
test -s dist/integrations/erp-assets/skill.erp-kitting.md
test -s dist/integrations/erp-mcp-stdio.js
node --input-type=module -e "
import { compileErpKittingOntology } from './dist/integrations/erp-asset.js';
const c = compileErpKittingOntology();
console.log(JSON.stringify({ valid: c.report.valid, readyForBuild: c.report.readyForBuild,
  layers: c.report.layers, compiledDigest: c.compiledDigest }));
"
# 期望：{"valid":true,"readyForBuild":true,
#        "layers":{"schema":"PASS","semantic":"PASS","dependency":"PASS","ready":"PASS"},
#        "compiledDigest":"sha256:6b90eccc…"}
# 注意（P0-7 QA F-05 实测）：返回对象**没有** `c.state` 字段；READY 体现在 c.report.readyForBuild / layers.ready。
```

容器：Dockerfile 在 `RUN npm run build` 后硬门禁上述资产存在。**开发机已执行只读
`docker build`（镜像 `eaagp-governance:p07-hotfix-c824969`，exit 0）**；生产部署已完成（见 §9，
最新为 `2026-11-25T03:12:40Z` task-74 批次，生产 = HEAD），部署由 Manager 执行并复核。

### 6.1 构建前置（Dockerfile 必须 COPY scripts）

`governance/package.json` 的 `build` 是 `tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs`，
因此 **build 阶段必须把 `scripts/` 放进镜像**，否则 `npm run build` 在容器内找不到脚本。

```dockerfile
# governance/Dockerfile（build 阶段）
COPY tsconfig.json ./
COPY src ./src
COPY config ./config
COPY scripts ./scripts          # 必须：build 会执行 node scripts/copy-erp-assets.mjs
RUN npm run build
```

- 用**整个目录** `COPY scripts ./scripts`，不要只列单个脚本：后续 build/test 再引用
  `scripts/*.mjs` 时不会重复踩坑；
- `governance/.dockerignore` 不得排除 `scripts/`（当前只排除 `node_modules`/`dist`/缓存/日志）；
- runtime 阶段**不需要** `scripts/copy-erp-assets.mjs`：资产已在 build 阶段复制进 `dist`，
  运行期只 `COPY dist` + 迁移脚本（`migrate-up.mjs`、`migrate-and-start.mjs`）即可；
- 构建顺序不要改成先 `npm run build` 后 `COPY scripts`（Docker 层缓存会让“补了 COPY 仍失败”的假象出现）。

### 6.2 构建失败排查（先看 `Cannot find module .../scripts/...`）

| 现象（`docker build` 输出） | 根因 | 处理 |
|---|---|---|
| `Error: Cannot find module '/app/scripts/copy-erp-assets.mjs'` | build 阶段没 `COPY scripts`（本 runbook 对应的部署阻塞） | 补 `COPY scripts ./scripts` 后重建，勿跳过缓存（`--no-cache` 或改动 COPY 层） |
| `[build] erp-assets copy failed: source directory is missing: /app/src/integrations/erp-assets` | build context 缺源码资产目录 | 确认在 `governance/` 下构建、`.dockerignore` 未排除 `src/integrations/erp-assets` |
| `[build] erp-assets copy failed: no .yaml/.yml/.md assets found under ...` | `src/integrations/erp-assets` 为空或被忽略 | 检查检出完整性（`git status`/`git ls-files src/integrations/erp-assets`） |
| `[build] erp-assets copy failed: asset was not copied: ...` | `cpSync` 未落盘/权限问题 | 查看该 `RUN` 前的层；本地复现 `node scripts/copy-erp-assets.mjs` |
| `RUN test -s dist/integrations/erp-assets/...` 返回非 0 | 构建产物缺资产（复制脚本没跑或失败被忽略） | 同一 `RUN npm run build` 内失败会先于该门禁；确认 build 命令仍是 `tsc && copy-erp-assets` |

本地先复现构建（不依赖 Docker）：

```bash
cd governance
npm run build
test -s dist/integrations/erp-assets/ontology.erp-kitting.yaml
test -s dist/integrations/erp-assets/skill.erp-kitting.md
```

只读排查 build 阶段（不进入生产）：

```bash
cd governance
docker build --target build -t eaagp-governance:buildcheck .
docker run --rm --entrypoint sh eaagp-governance:buildcheck \
  -c 'ls -l /app/scripts/copy-erp-assets.mjs /app/dist/integrations/erp-assets/'
```

---

## 7. 回滚

| 场景 | 操作 | 数据 |
|---|---|---|
| 应用回归问题 | 回退到 task-68 版本（基线/DB sink 随之停用） | `erp_audit_event` / `authorization_decisions` 保留，不删表不删行 |
| 审计表故障 | 先回退应用（内存 sink），再评估表 | 迁移记录保留；不提供 DROP 迁移 |
| 审批强校验误拒 | 核对 `approval` 行（`status='approved'`、`tool`、`decided_by<>requester`）；应用回退会让默认校验退回“仅非空”（不安全，需审批） | `approval` 行不删；生产回退需安全评审 |
| 幂等表故障 | 写操作会因缺表/查询失败返回 `ERP_UNAVAILABLE`（fail-closed）；补跑 v57 迁移，不要关闭幂等 | `erp_write_idempotency` 保留（含失败键，人工对账后换新键） |
| 策略基线回退 | 回退代码（基线行消失，管理员回到默认拒绝） | DB 登记的普通角色 allow 需审批后 `DELETE FROM policy` |
| mock 守卫/可观测回退 | **不建议单独回退**（会把生产退回“NODE_ENV 未设 → 守卫不生效”的不安全态）；如必须回退，至少保持 `NODE_ENV=production` 并切 `ERP_ADAPTER_MODE=real` + SecretRef | 无数据影响 |
| dist 资产异常 | 按旧提交重新 `npm run build` | 纯文件替换 |
| Caddy `/approvals` 路由异常 | 还原 Caddyfile 备份并 `docker restart deploy-caddy-1`（§11.4）；只影响 HTTP 路由 | 无数据变更；`approval` 行保留 |

注意：
- **不要**在故障处置中清理 `erp_audit_event`（只追加证据；清理会破坏链并触发 `brokenAt`）；
- 若应用已升级但迁移未执行，所有 ERP 工具调用都会 `ERP_AUDIT_UNAVAILABLE`；
  修复方式是**补跑迁移**，不是关闭审计；
- 回滚同样遵守“先应用/后数据”的原则，避免链写入中断。

---

## 8. 验收命令（本次交付实跑）

```bash
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/p07-erp-adapter-mode-guard.test.mjs   # task-71：守卫矩阵/端点/401→405
node --import tsx --test --test-concurrency=1 test/p07-erp-adapter-mock.test.mjs test/p07-erp-adapter-negative.test.mjs test/p07-erp-kitting-skill.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-mcp-transport.test.mjs test/p07-erp-mcp-decisions-db.test.mjs test/p07-erp-tool-policy.test.mjs test/p07-erp-audit-db.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-write-approval-idempotency.test.mjs   # task-81：审批矩阵/幂等/W4/W5（真实 embedded PG）
node --import tsx --test --test-concurrency=1 test/index-entrypoint.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-dist-assets.test.mjs   # 真实跑 npm run build + dist 资产/入口校验
node --import tsx --test --test-concurrency=1 test/phase2-ontology-delivery.test.mjs test/phase2-ontology-delivery-gate.test.mjs test/phase2-ontology-node-capability.test.mjs test/phase2-ontology-wiring.test.mjs test/p07-ontology-agent-read.test.mjs
```

---

## 9. 生产部署状态 / NOT RUN / 证据边界

**生产部署历史（Manager 记录；QA 独立复核）**：

- `2026-11-25T02:14:40Z`：P0-7 首批（task-67/68/69 + v56）上线；`RestartCount=0`、`/healthz` 200、
  v56 于 `02:14:41Z` 应用、`erp_audit_event` 存在、MCP `tools/list` 200（5 工具）、审计链 `valid:true`；
  当时 env：`NODE_ENV=null` / `ERP_ADAPTER_MODE=null` / `ERP_ALLOW_MOCK_IN_PRODUCTION=null`
  → 即 QA **F-01** 根因。
- `2026-11-25T02:42:57Z`：task-71/task-72 上线（mock 守卫显式化 + adapter-status + `erp-operator` 基线）；
  实测 `NODE_ENV=production`、`ERP_ADAPTER_MODE=mock`、`ERP_ALLOW_MOCK_IN_PRODUCTION=true`；
  `adapter-status` → `guardState=mock_exception / productionSource=NODE_ENV`；守卫反证
  `ERP_MOCK_FORBIDDEN_IN_PRODUCTION` 通过；读工具 200 + `_meta.adapterMode=mock`。
- `2026-11-25T03:12:40Z`：task-74（apikey header 修复）随统一部署上线（QA 复验 #2 的 C2）；
  容器 `StartedAt=03:12:40.995Z`、`RestartCount=0`、healthz 200；env `NODE_ENV=production` /
  `ERP_ADAPTER_MODE=mock` / `ERP_ALLOW_MOCK_IN_PRODUCTION=true`（`.env.prod` 显式登记 E2E-1 例外）；
  生产批次 = HEAD（`git archive HEAD:governance` 干净构建 vs 容器 `/app/dist` **194/194 文件 sha256 全一致**）；
  task-74 标记 `parseApiKeyHeader=2 / HEADER_NAME_PATTERN=2 / NON_CREDENTIAL_FIELD_NAMES=2`（旧字面量 0）；
  `adapter-status` → `guardState=mock_exception / productionSource=NODE_ENV`；读工具 200 + `_meta.adapterMode=mock`；
  审计 13 行、读事件 `decision_id` 与 `authorization_decisions` join=1、`verifyErpAuditChain valid:true`。

**当前生产（2026-11-25T03:12:40Z 起）**：治理面运行 HEAD 批次 + E2E-1 mock 显式例外；
`ERP_ADAPTER_MODE` 默认 real、mock 豁免默认 false（fail-closed），本窗口的 mock/true 仅来自 `.env.prod` 显式登记，
E2E-1 通过后按 §4.4 移除并切 real。

**NOT RUN（本轮交付边界）**：

- **真实 ERP（鼎捷 GP5.1 / Tiptop）读写联调**：
  - **Oracle 只读 SQL 已在服务器 sqlplus 实测通过**（2026-11-25，task-76；连接串 `192.168.1.246:1521/topprod`，
    账号 LCCS 只读；工单/备料/库存/齐套查询与 §10.5 输出一致）；
  - **真实 UPDATE / 生产写：NOT RUN**（开发不直接改生产 ERP 数据；由 Manager 在窗口内按 §10.6 协调 A4 测试工单）；
  - HTTP real 后端（legacy）联调仍 NOT RUN；
- **真实 DSH 节点窗口内对真实治理面的 MCP 注册：NOT RUN**（task-75 已实现节点侧 HTTP remote 注册 +
  白名单，并以真实 `dsh --profile sdk` + mock MCP/LLM 完成本地端到端，见 §4.6；task-77 已补节点侧
  `DSH_MCP_GATEWAY_TOKEN(_FILE)` 注入修复 PEP `/gateway/mcp/check` 401，单测/回归已跑；真实 JWT、
  gateway 放行、ERP 读写与节点窗口仍待 E2E-1 执行）；
- **外部审计系统 / WORM 锚点：NOT RUN**（链验证在治理面库内完成，未接 `audit_checkpoint` 外部锚点）；
- **task-81 写门审批强校验 / 幂等持久化的生产验证：NOT RUN**（`approval` 表 join + `erp_write_idempotency`
  已在 embedded PostgreSQL + 全量迁移下验证，见 `p07-erp-write-approval-idempotency.test.mjs`；
  生产库迁移、真实审批单（第二人）与真实写窗口仍需 Manager 按 §10.6 协调）；
- **E2E-2 `approval id=1` 已不可用于写**：该单 `requester=decided_by` 属自审，task-81 起返回
  `APPROVAL_SOD_VIOLATION`（`ERP_WRITE_APPROVAL_INVALID`）；生产写需重新创建审批单并由第二人批准。
- **真实 mock 例外移除后的真机窗口：NOT RUN**（E2E-1 通过后按 §4.4 执行）；
- **开发机只读容器构建已验证**：`docker build -f Dockerfile .` exit 0，`COPY scripts` → `npm run build` →
  dist 资产门禁全通过；该镜像**未推送**，不作为生产验收；
- 本 runbook 的 smoke 示例均需真实身份与服务地址；mock 输出（`adapterMode:"mock"` + `fixture`）**不得**
  作为真实 ERP 验收。

---

## 10. Oracle 直连后端与 E2E-2（task-76）

### 10.1 目标环境与部署前置（含实测阻塞）

| 项 | 值 |
|---|---|
| 数据库 | Oracle **11g 11.2.0.3**，`192.168.1.246:1521`，`SERVICE_NAME=topprod` |
| 账号 / schema | `LCCS`（只读验证用；密码只在 SecretRef 文件，不写 env/仓库/日志） |
| 客户端 | `/opt/oracle/instantclient_19_28`（sqlplus 实测可连） |
| 驱动模式 | **thick**（`initOracleClient({libDir})`）；**thin 不支持 11.2** |
| 运行镜像 | `node:22-slim` + `libaio1`（Dockerfile 已加）+ `node_modules/oracledb@6.9.0`（包依赖门禁） |

**实测阻塞（2026-11-25，必须在部署窗口先修）**：服务器 Instant Client 目录里的 `libclntsh.so` 不是 ELF/软链，
而是一个 17 字节文本文件（内容 `libclntsh.so.19.1`）。sqlplus 因直接链接 `libclntsh.so.19.1` 仍可工作，但
node-oracledb thick init 会 `dlopen("libclntsh.so")` 并失败：

```text
DPI-1047: Cannot locate a 64-bit Oracle Client library: ".../libclntsh.so: file too short"
```

修复（root，一次性；修复后 `file` 应显示 symbolic link）：

```bash
sudo ln -sfn libclntsh.so.19.1 /opt/oracle/instantclient_19_28/libclntsh.so
file /opt/oracle/instantclient_19_28/libclntsh.so
# expected: symbolic link to 'libclntsh.so.19.1'
```

> 本次开发**未修改生产 `/opt/oracle`**：用 `cp -a` 到 `/tmp/ic-fixed` 复现并验证修复有效。
> 在 `node:22-slim` + `libaio1` 的一次性容器中（只读，不属于部署）实测：
> `init=ok`、`clientVersion=19.28.0.0.0`、`conn=ok sfb_file=49`、`kitting_rows=6`（AEMF-21120022）。
> 生产目录仍需 Manager 在窗口内执行上述软链修复后再重建治理面。

### 10.2 SecretRef 放置 / 权限 / 轮换

```text
/opt/eaagp/.runtime/security/erp-oracle.json   root:root 0600
  {"user":"LCCS","password":"<不写在此处/不提交>"}
compose: ../.runtime/security:/run/secrets:ro   → 容器内 /run/secrets/erp-oracle.json
.env.prod: ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json
```

- 文件不得进入仓库、镜像层、`.env.prod` 或日志；`ERP_DB_PASSWORD`（明文 env）出现即 `ERP_DB_CONFIG_INVALID`；
- 容器内挂载为只读；`ERP_DB_USER` 必须与 SecretRef JSON 的 `user` 一致（不一致 fail-closed）；
- **轮换**：`install -m 600 -o root -g root <新文件> /opt/eaagp/.runtime/security/erp-oracle.json`
  → `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --force-recreate governance`
  （连接池在进程内，旧连接不会自动换口令）；轮换后按 §10.4 只读 smoke 复核；
- 回滚：切回旧 SecretRef 文件 + `ERP_BACKEND=mock`（mock 窗口需 `ERP_ADAPTER_MODE=mock` + 显式豁免）或
  `ERP_BACKEND=http`（legacy，需 `ERP_BASE_URL`/认证）；**不得**通过关闭审计/授权“绕过”连接失败。

### 10.3 compose 配置（真机窗口）

`.env.prod`（不提交）：

```text
ERP_ADAPTER_MODE=real
ERP_BACKEND=oracle-db
ERP_DB_CONNECT_STRING=192.168.1.246:1521/topprod
ERP_DB_USER=LCCS
ERP_DB_PASSWORD_SECRET=file:/run/secrets/erp-oracle.json
ERP_DB_CLIENT_LIB_DIR=/opt/oracle/instantclient_19_28
# 可选：ERP_DB_POOL_MIN/MAX、ERP_DB_POOL_TIMEOUT_S、ERP_DB_QUEUE_TIMEOUT_MS、ERP_DB_QUERY_TIMEOUT_MS
```

`deploy/docker-compose.prod.yml` 已包含（默认值见文件）：

```yaml
environment:
  ERP_BACKEND: ${ERP_BACKEND:-mock}
  ERP_DB_CLIENT_LIB_DIR: ${ERP_DB_CLIENT_LIB_DIR:-/opt/oracle/instantclient_19_28}
  ERP_DB_CONNECT_STRING: ${ERP_DB_CONNECT_STRING:-}
  ERP_DB_USER: ${ERP_DB_USER:-}
  ERP_DB_PASSWORD_SECRET: ${ERP_DB_PASSWORD_SECRET:-file:/run/secrets/erp-oracle.json}
  LD_LIBRARY_PATH: /opt/oracle/instantclient_19_28
volumes:
  - ../.runtime/security:/run/secrets:ro
  - /opt/oracle/instantclient_19_28:/opt/oracle/instantclient_19_28:ro
```

> 兼容性：未显式 `ERP_BACKEND` 时 mock 模式→mock、real 模式→http（legacy）。**legacy HTTP 部署必须显式
> `ERP_BACKEND=http`**，否则 real + 默认 mock 会 fail-closed（`ERP_CONFIG_INVALID`）。

### 10.4 E2E-2 步骤（只读先行；写单独窗口）

```bash
# 0) 修复 §10.1 软链 + 放置/校验 SecretRef 权限
sudo ls -l /opt/eaagp/.runtime/security/erp-oracle.json   # -rw------- root root
# 1) 构建并重建（含新依赖 oracledb + libaio1）
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance
# 2) env 证据（不打印口令）
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' deploy-governance-1 \
  | grep -E '^(NODE_ENV|ERP_ADAPTER_MODE|ERP_BACKEND|ERP_DB_CONNECT_STRING|ERP_DB_USER|ERP_DB_CLIENT_LIB_DIR|ERP_DB_PASSWORD_SECRET|LD_LIBRARY_PATH)='
# 3) 启动日志/状态端点：backend=oracle-db、adapterMode=real、guardState=real、无 DB 配置错误
docker logs deploy-governance-1 2>&1 | grep -m1 'ERP adapter runtime initialized'
curl -sk -H "authorization: Bearer <JWT>" https://<host>:4433/api/v1/integrations/erp/adapter-status
# 4) MCP 只读 smoke：AEMF-21120001（齐套）/ AEMF-21120022（缺 4）
#    tools/call erp.query_work_order、erp.query_work_order_materials、erp.query_inventory_availability、eaagp.check_kitting
#    期望 structuredContent.adapterMode="real"、fixture=null；check_kitting.kitted 与 §10.5 一致
# 5) 证据：authorization_decisions / erp_audit_event 按 §5.3 join；确认日志不含 SecretRef 解析出的口令
#    （用受控脚本从 /run/secrets 取值比对，不要把真实口令写进命令/报告）
docker logs deploy-governance-1 2>&1 | grep -F "<SECRET_PW>"; echo "leak_grep_exit=$?"   # 期望 1（无命中）
```

### 10.5 服务器只读验证（本次实跑，sqlplus）

凭据从 SecretRef 文件读取（root 600，经 docker 挂载读取，不落命令行/报告）；执行脚本仅 SELECT：

```bash
IC=/opt/oracle/instantclient_19_28; export LD_LIBRARY_PATH=$IC
$IC/sqlplus -L -S /nolog @/tmp/<generated>.sql   # CONNECT 行由脚本从 /run/secrets 读取后生成，随用随删
```

实测结果（2026-11-25；原始输出见 [task-76-oracle-readonly-evidence-2026-11-25.md](./task-76-oracle-readonly-evidence-2026-11-25.md)）：

- 数据量：`sfb_file=49`、`sfa_file=45095`、`img_file=91`、`ima_file=37022`；
  `sfb04` 分布 `1=26 / 2=9 / 4=6 / 7=4 / 8=4`（与 Manager 提供一致）；
- **AEMF-21120001**（`sfb04=1`，qty=1000，10 行备料）：**全齐** `lines=10, short=0`；
- **AEMF-21120022**（`sfb04=1`，qty=10000，6 行备料）：**4 条缺料** `short=4, short_qty=18821`：

| 料件 | 需求 sfa05 | 可用 | 缺口 |
|---|---:|---:|---:|
| `01-3-001-1157001` | 10000 | 200 | 9800 |
| `01-5-006-0802031` | 120 | 0 | 120 |
| `01-5-006-1157011` | 9000 | 100 | 8900 |
| `01-5-013-0000001` | 1 | 0 | 1 |

- **AEMF-21110001**：6 行，**2 条缺料** `short=2, short_qty=3`：`01-5-006-0802031`（需 2/可用 0）、
  `01-5-013-0000001`（需 1/可用 0）——与 Manager 样例一致；
- 读工具 SQL 各跑一次：工单头（AEMF-21120001/21120022）、备料（AEMF-21120022）、
  库存（`01-3-001-1157001` → `QPTP=200, img23=Y`）；`ERP_DB_KITTING_SQL` 原文执行成功（6 行/10 行）；
- **偏差（实测纠正）**：Manager 备注中的 `1108-124410050`、`1201-101000011` **不属于 AEMF-21120022**：
  它们在 `sfa_file` 中属于 `ALMF-26070004`，且 `img_file` 无库存行（可用 0）。AEMF-21120022 的真实缺料是上表 4 项；
  验收断言请以本表为准（若业务样例必须使用 `1108-...`/`1201-...`，应改用 ALMF-26070004 或确认料号来源）。
- **真实 UPDATE 未执行（NOT RUN）**：验证 SQL 全部为 SELECT；开发不直接改生产 ERP 数据。

### 10.6 真实 UPDATE（NOT RUN；Manager 窗口）

前置：A4 测试工单（`sfb04 ∈ 1/2/3`）+ 审批单 + 写门 DB policy allow + 唯一幂等键；
建议先用 `sfb04='1'` 且非生产关键工单。

```text
tools/call erp.update_work_order_status
  {workOrderNo, targetStatus:"4", reason, idempotencyKey, approvalId}
期望：changed=true、fromStatus∈1/2/3、toStatus=4；
     erp_audit_event 出现 ATTEMPTED/SUCCEEDED 两条，decisionId=写门决策；
     authorization_decisions 两行（工具门+写门）request_id 相同；
     rowcount=0 的并发/状态不满足 → ALREADY_AT_TARGET/STATUS_TRANSITION_DENIED/NOT_FOUND（不报成功）。
```

写后核对（只读）：`SELECT sfb01, sfb04 FROM sfb_file WHERE sfb01='<A4>'` → `4`；重放同一幂等键 → `replayed=true` 且不再次 UPDATE。

### 10.7 回滚

1. `.env.prod` 改回 `ERP_BACKEND=mock` + `ERP_ADAPTER_MODE=mock` + `ERP_ALLOW_MOCK_IN_PRODUCTION=true`（临时登记），
   或 `ERP_BACKEND=http` + 既有 `ERP_BASE_URL`/认证；
2. `docker compose ... up -d --force-recreate governance`；
3. 保留 `erp_audit_event` / `authorization_decisions`（追加证据，不删行）；
4. Instant Client 挂载与 SecretRef 文件可保留；**不要**为回滚删除/改写 ERP 数据。

---

## 11. Caddy 反向代理与 `/approvals` 路由（task-82）

> 背景：E2E-2 偏差 **D1**（`/approvals` 未纳入 Caddy 代理，公网 POST 落到 SPA 返回 405）已由 Manager
> 在 2026-11-25 修复并 **restart 生效**；本节把路由语义、bind-mount 生效规则、验证与回滚固化。
> 生产实测：`POST /approvals`（未认证）→ **401** `{"error":"unauthorized"}`（Manager 记录）。
> 本卡**未再次访问服务器**；下列命令为模板，`caddy validate` / inode 对照在生产属 **NOT RUN**。

### 11.1 变更与生效范围

| 文件 | 变更 | 实际部署方式 |
|---|---|---|
| `deploy/Caddyfile.4433` | `@governance` 路径增加 `/approvals*` | **生产 compose 唯一挂载**：`./Caddyfile.4433:/etc/caddy/Caddyfile:ro`，容器 `deploy-caddy-1`，端口 `4433`/`8080` |
| `deploy/Caddyfile.lcetron` | 同上 | 域名 + Let's Encrypt 的独立部署变体；不由 `docker-compose.prod.yml` 自动加载 |
| `deploy/Caddyfile.lcetron-8443` | 同上 | 非标端口 8443 + 手动证书的独立部署变体；不由 prod compose 自动加载 |

生效前后：

```text
修复前：/approvals 不匹配 @governance → 落到 handle { root /srv/console; try_files ... }
        POST /approvals → 405（file_server 不接受 POST）；GET → SPA index.html
修复后：POST /approvals（无 Authorization）→ 401（全局认证钩子在路由之前拒绝）
```

> 认证先于路由：未认证的 401 只证明"请求到达治理面并被认证钩子拒绝"，**不证明业务授权正确**。
> 授权语义见 §11.2；生产是否对外网开放、是否需要额外角色门，由 Manager/Human 决定。

### 11.2 接口语义与安全边界（不要让"路由通了"等于"可安全暴露"）

| 方法/路径 | 语义 | 认证/授权 |
|---|---|---|
| `POST /approvals` | 创建 legacy `approval` 单（`requester`/`tool`/`reason`） | 任何通过全局认证的主体（含已 enrolled 节点证书身份）即可调用；legacy 路由**无角色/租户校验** |
| `GET /approvals?status=` | 读取 legacy `approval` 表（最近 200 条） | 同上；`approval` 表**无 tenant_id**，任何已认证主体可读全部记录 |
| `POST /approvals/:id/decide` | 决策 legacy 单（`decision=approved\|rejected`） | 同上；无 SoD 校验，SoD 在 ERP 写门侧再次校验 |
| `POST/GET /api/v1/approvals` 等 | SEC v2 审批（`approvals`/`approval_decisions`） | 创建仅 `serviceId==='sec'`；决策仅人类用户（节点/服务主体 403 `APPROVAL_DECIDE_HUMAN_ONLY`） |

关键事实（源码位置）：

- `governance/src/legacy-write-guard.ts` 已登记 `POST /approvals`、`POST /approvals/:id/decide` 为
  legacy write port，替代路由 `/api/v1/approvals`。`LEGACY_WRITE_GUARD_MODE` 默认 `warn`（**放行**并告警），
  仅 `enforce` 时返回 **410 `LEGACY_WRITE_DISABLED`**。当前生产若未设 `enforce`，**已认证主体仍能写 legacy 表**。
- ERP 写门（task-81）join 的是 **legacy `approval` 表**：要求 `status='approved'`、`tool` 匹配、
  `decided_by <> requester`（SoD）等；E2E-2 的 `approval id=1` 因 requester=decided_by 自审，
  已不可用于写（会 `APPROVAL_SOD_VIOLATION` / `ERP_WRITE_APPROVAL_INVALID`）。
- 因此 `/approvals*` 的定位是**兼容/业务过渡口**：新集成应使用 `/api/v1/approvals`；legacy 写口的目标态是
  410（S7 既定方向），不应长期作为"能过认证就能写"的公开写口。

审批调用示例（token 从控制台登录获取；不要写进仓库/日志/命令历史）：

```bash
# 读取（人工确认身份/租户后再执行）
BASE=https://eaagp.lcetron.com:4433
read -r -s -p 'JWT: ' TOKEN; echo
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/approvals?status=pending" | head -c 2000

# 创建 legacy 审批单（写门用；E2E 窗口才执行）
curl -sk -X POST "$BASE/approvals" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"requester":"<工号>","tool":"erp.update_work_order_status","reason":"<工单/变更号>"}'

# 第二人决策（requester 不能自审）
APPROVAL_ID='<审批单 id>'
curl -sk -X POST "$BASE/approvals/$APPROVAL_ID/decide" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"decision":"approved","decidedBy":"<第二人工号>"}'
```

> 不要把真实 JWT 直接写在命令行（会进 shell history / 进程列表）；用 `read -s` 或从受控文件读取后
> 立即 `unset`。示例中的 `<id>` 以实际返回为准，本文不固化生产审批单号。

### 11.3 bind-mount 生效规则（**关键教训**）

`docker-compose.prod.yml` 把**单个文件**挂进容器：

```yaml
caddy:
  volumes:
    - ./Caddyfile.4433:/etc/caddy/Caddyfile:ro
```

Docker 的 bind mount 绑定的是**启动时的 inode**。以下编辑方式会创建新文件（inode 变化），
容器内 `/etc/caddy/Caddyfile` 仍指向旧 inode：

- `sed -i`（GNU sed 用临时文件 + rename）；
- 编辑器"原子保存"（VS Code/vim 默认写临时文件再替换）；
- `cp`/`mv` 覆盖、`git checkout` 等替换操作。

**此时 `caddy reload` 会重新读取容器内路径，读到的仍是旧 inode → 可能返回 success 但不生效。**
必须让 Docker 重新解析 bind mount：

```bash
# 在部署服务器（docker 权限；路径以现场为准：本文按 /opt/eaagp/deploy）
cd /opt/eaagp/deploy

# 0) 先确认 compose 实际挂载源与容器名（不要猜）
sudo docker inspect deploy-caddy-1 \
  --format '{{range .Mounts}}{{println .Source " -> " .Destination}}{{end}}'
stat -c 'host inode=%i %n' Caddyfile.4433
sudo docker exec deploy-caddy-1 stat -c 'container inode=%i %n' /etc/caddy/Caddyfile
#   编辑后未 restart：两者会不一致（restart 后应一致）

# 1) 备份后修改（示例：确认 /approvals* 已存在，不要重复添加）
sudo cp -a Caddyfile.4433 "Caddyfile.4433.bak-$(date +%Y%m%d-%H%M%S)"
grep -n 'approvals' Caddyfile.4433

# 2) 改完先做宿主机侧语法校验（用一次性容器，不碰运行中的 Caddy）
sudo docker run --rm \
  -v /opt/eaagp/deploy/Caddyfile.4433:/etc/caddy/Caddyfile:ro \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
#   期望：Valid configuration

# 3) 必须 restart（reload 不够）
sudo docker restart deploy-caddy-1
sleep 2

# 4) 重启后容器内校验（这才是生效配置）
sudo docker exec deploy-caddy-1 sh -c "grep -n 'approvals' /etc/caddy/Caddyfile"
sudo docker exec deploy-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker ps --filter name=deploy-caddy-1 --format '{{.Names}} {{.Status}}'
sudo docker logs --since 3m deploy-caddy-1 2>&1 | tail -20

# 5) 路由验证（未认证必须 401；修复前是 405/SPA）
curl -sk -o /dev/null -w 'POST /approvals unauth = %{http_code}\n' \
  -X POST https://eaagp.lcetron.com:4433/approvals \
  -H 'content-type: application/json' -d '{}'
#   期望 401；同时确认健康检查仍 200
curl -sk -o /dev/null -w 'GET /healthz = %{http_code}\n' https://eaagp.lcetron.com:4433/healthz
```

补充：

- 若使用 `docker compose ... up -d caddy` 重建容器，效果等价于 restart（会重新解析 bind mount）；
  单纯 `docker compose ... restart caddy` 也会重启容器进程，但**是否重新解析 bind mount 取决于 Docker 实现，
  不要依赖**；统一用 `docker restart` 并做 inode 对照最稳。
- `docker restart` 只影响 Caddy（4433/8080）约 1–2 秒；`caddy-data`/`caddy-config` 卷保留，TLS 证书不丢。
- 只改 `Caddyfile.lcetron*` 不会影响生产 `deploy-caddy-1`（未被 prod compose 挂载）；若某环境用这些变体，
  按同一"备份 → 校验 → restart → inode/401 验证"流程执行。

### 11.4 回滚（备份文件 + 原配置）

备份在 §11.3 第 1 步产生（`Caddyfile.4433.bak-<timestamp>`）；也可从 git 取本次变更前版本：

```bash
# 修复提交为 faaa52b（2026-11-25）；变更前内容 = 其父提交
git show faaa52b^:deploy/Caddyfile.4433 > /tmp/Caddyfile.4433.pre-approvals
```

回滚步骤（只影响 Caddy 路由，不涉及 DB/审批数据/节点）：

```bash
cd /opt/eaagp/deploy
STAMP=$(date +%Y%m%d-%H%M%S)

# 1) 先保存"当前"文件，避免回滚后无法再前进
sudo cp -a Caddyfile.4433 "Caddyfile.4433.before-rollback-$STAMP"

# 2) 用备份（或 git 导出文件）恢复；install 会替换目标 inode，随后必须 restart
#    先把 BACKUP 设为真实备份文件名（例如 ls -l Caddyfile.4433.bak-*）
BACKUP=''
: "${BACKUP:?set BACKUP to the backup file path}"   # 未设置会中止，避免误操作
sudo install -m 644 "$BACKUP" Caddyfile.4433

# 3) 语法校验 + 重启 + 生效校验
sudo docker run --rm -v /opt/eaagp/deploy/Caddyfile.4433:/etc/caddy/Caddyfile:ro \
  caddy:2 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo docker restart deploy-caddy-1
sleep 2
sudo docker exec deploy-caddy-1 sh -c "grep -n 'approvals' /etc/caddy/Caddyfile || echo 'approvals-absent'"
curl -sk -o /dev/null -w 'POST /approvals after rollback = %{http_code}\n' \
  -X POST https://eaagp.lcetron.com:4433/approvals \
  -H 'content-type: application/json' -d '{}'
curl -sk -o /dev/null -w 'GET /healthz = %{http_code}\n' https://eaagp.lcetron.com:4433/healthz
```

期望与边界：

| 项 | 回滚后 |
|---|---|
| `POST /approvals` | 回到修复前行为（落到 SPA → **405**；以现场实测为准） |
| `/healthz` | 仍 200 |
| 审批数据 | `approval` / `approvals` 行全部保留；回滚不改 DB |
| 节点 / ERP | 无影响；ERP 写门读 DB，不依赖 Caddy 路由 |
| 影响面 | 控制台/移动端若通过公网 `/approvals` 调审批，回滚后会失败（需一起评估）；E2E-2 写作只能容器内直连 `governance:3000` |

回滚后记录：时间、操作人、备份文件名、401→405 实测、恢复原因；**不要删除备份**，待下一次变更覆盖后再清理。

### 11.5 验收、加固与 NOT RUN

**本卡实际执行（静态/仓库）**：

- `grep -n 'approvals' deploy/Caddyfile.4433 deploy/Caddyfile.lcetron deploy/Caddyfile.lcetron-8443`
  → 三份均命中 `@governance path ... /approvals* ...`；
- 核对 `deploy/docker-compose.prod.yml` 仅挂载 `Caddyfile.4433`（`lcetron*` 为独立变体）；
- `bash -n deploy/caddy-approvals-verify.sh`、`bash -n deploy/caddy-approvals-rollback.template.sh`；
- 未改生产 Caddy / 未 restart / 未访问服务器。

**生产证据（Manager，2026-11-25）**：`/approvals` 路由已加、restart 后未认证 401；三个 `deploy/Caddyfile.*`
已随 `faaa52b` 提交。

**后续加固（P1，建议，未执行）**：

1. 设置 `LEGACY_WRITE_GUARD_MODE=enforce`，让 legacy 写口按 S7 返回 410，业务迁移到 `/api/v1/approvals`；
2. 给 `/approvals*` 增加角色/租户门（当前仅全局认证；legacy `approval` 表无 tenant 字段）；
3. 评价是否需要在 Caddy 层直接屏蔽 `/approvals*` 公网访问、仅内网/控制台可用；
4. 审批调用改用服务身份/短 TTL token，不把 admin JWT 放节点或命令行。

> **P1-8a 补充（2026-11-25）**：第 1、2 项已有代码实现与本地测试证据（**未部署、未改生产开关**）：
> 新 API `/api/v1/approvals/legacy*`（tenant/role/SoD + 审计）、legacy 写口在
> `LEGACY_WRITE_GUARD_MODE=enforce` 下返回 **410 `LEGACY_APPROVAL_WRITE_DISABLED`**、
> legacy 响应加 `Deprecation`/`Warning`/`Link` 头；生产仍为默认 `warn`。
> 迁移步骤/验证/回滚见 [p1-8a-legacy-approval-migration-runbook.md](./p1-8a-legacy-approval-migration-runbook.md)，
> 接口契约见 [`../contracts/phase2-p1-legacy-approval-api.md`](../contracts/phase2-p1-legacy-approval-api.md)。
> 第 3、4 项仍为建议（NOT RUN）。

**NOT RUN**：

- 生产 `caddy validate`、inode 对照、`docker restart`、401 复测：本卡无服务器访问，未执行；
- `deploy/Caddyfile.lcetron*` 的独立部署环境验证；
- 回滚演练（§11.4 为模板，未实跑）。

> 节点侧 token/config 暴露与 MCP 停用开关见 [node-token-hygiene.md](./node-token-hygiene.md)。

---

## 12. ERP 写路径：SSH 程序更新 `fglrun czzp003`（task-83）

> Human 2026-11-25 决策：齐套检查后的工单状态更新改为 **ERP 程序更新**，不再用 Oracle `UPDATE sfb_file`。
> 读工具仍走 Oracle DB（§10 不变）；写链 PDP + 审批（§3.4/§3.5）+ 幂等 + 审计不变。
> 契约：[`phase2-erp-mcp-adapter.md` §5.4](../contracts/phase2-erp-mcp-adapter.md)。
> **真实程序写 NOT RUN**（等 Human 授权测试工单 + 第二人审批）；本节给部署/验证/回滚模板。

### 12.1 目标环境与固定命令（Manager 实测）

| 项 | 值 |
|---|---|
| ERP 主机 | `192.168.1.246:22` |
| SSH 用户 / shell | `tiptop` / `/bin/ksh` |
| 生产环境 | **topprod**（`. /u1/usr/profile/profile.topprod`） |
| `fglrun` | `/u1/genero/fgl/bin/fglrun`（Genero DVM 2.40.03，profile 的 PATH 中） |
| 程序 | `/u1/topprod/topcust/czz/42r/czzp003.42r`（等价 `fglrun c czz czzp003`） |
| 必须允许的旧算法 | **`ssh-rsa`** 主机密钥（ssh2 `algorithms.serverHostKey` 显式包含） |

固定命令模板（工单号经 `^[A-Za-z0-9_-]{1,32}$` 校验后作为单引号独立 argv；不可由外部拼接 shell）：

```text
. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./czzp003.42r '<工单号>'
```

### 12.2 SecretRef 放置 / 权限 / 轮换

```bash
# 1) 放置（Manager 执行；口令不写入仓库/镜像/.env.prod/命令行历史）
sudo install -d -m 0750 -o root -g root /opt/eaagp/.runtime/security
sudo install -m 0600 -o root -g root /dev/stdin /opt/eaagp/.runtime/security/erp-ssh.json <<'JSON'
{"user":"tiptop","password":"<ERP_SSH_PASSWORD>"}
JSON
sudo ls -l /opt/eaagp/.runtime/security/erp-ssh.json   # 期望 -rw------- root root

# 2) 容器挂载（compose 已有 ../.runtime/security:/run/secrets:ro，无需新增）
docker exec deploy-governance-1 sh -lc 'ls -l /run/secrets/erp-ssh.json; test -r /run/secrets/erp-ssh.json && echo readable'

# 3) env（.env.prod；只写引用名，不写口令）
ERP_WRITE_BACKEND=ssh-program
ERP_SSH_PASSWORD_SECRET=file:/run/secrets/erp-ssh.json
ERP_SSH_HOST_KEY_SHA256=SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE
```

- **轮换**：替换 `erp-ssh.json`（保持 root 0600）→ `docker compose ... up -d --force-recreate governance`
  （每次程序写新建 SSH 连接，无需重建 Oracle 连接池）；
- 错误/审计/配置视图只出现 `file:/run/secrets/erp-ssh.json` 与 pin 指纹，永不出现口令；
- `ERP_SSH_PASSWORD`（明文）出现即 `ERP_CONFIG_INVALID`，不要用普通 env 传递口令。

> 2026-11-25 只读探测时该 SecretRef 文件**尚未放置**（`/opt/eaagp/.runtime/security/` 仅有
> `erp-oracle.json`；容器内 `/run/secrets/erp-ssh.json` 不存在）。Manager 必须按本节放置后才能执行真实写。

### 12.3 主机密钥 pin（不盲目 accept）

```bash
# 一次性核对（只读；从管理机执行）
ssh-keyscan -T 15 -t rsa 192.168.1.246 | ssh-keygen -lf - -E sha256
# 期望输出：2048 SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE 192.168.1.246 (RSA)
```

把 `SHA256:...` 写入 `.env.prod` 的 `ERP_SSH_HOST_KEY_SHA256`。实现用 `hostVerifier` 计算主机密钥 SHA256 并**精确比对**：

- 未配置 pin → 首次写 `ERP_CONFIG_INVALID`（读工具不受影响）；
- 指纹不匹配 → 连接拒绝，`ERP_PROGRAM_FAILED`（`details.reasonCode=HOST_KEY_MISMATCH`，附观测指纹供比对）；
- **不允许** `StrictHostKeyChecking=no` 式的无条件接受；主机重装/换机器后必须重新核对并更新 pin。

### 12.4 配置与部署（默认 ssh-program）

| 变量 | 值 | 说明 |
|---|---|---|
| `ERP_ADAPTER_MODE` | `real` | 生产 |
| `ERP_BACKEND` | `oracle-db` | 读工具仍 Oracle 直连 |
| `ERP_WRITE_BACKEND` | `ssh-program`（默认） / `db-update`（回滚） | 写实现选择；拼写错误 fail-closed |
| `ERP_SSH_HOST` / `ERP_SSH_PORT` | `192.168.1.246` / `22` | |
| `ERP_SSH_USER` | `tiptop` | |
| `ERP_SSH_PASSWORD_SECRET` | `file:/run/secrets/erp-ssh.json` | SecretRef |
| `ERP_SSH_HOST_KEY_SHA256` | `SHA256:q8zx…` | 必须 pin |
| `ERP_SSH_READY_TIMEOUT_MS` / `ERP_SSH_EXEC_TIMEOUT_MS` | `60000` / `60000` | 连接/执行超时 |

`deploy/docker-compose.prod.yml` 通过既有 `env_file: .env.prod` 注入这些变量；`/run/secrets` 挂载沿用 §10.2，
**无需新增挂载**。`.env.prod.example` 已给出完整块（不含口令）。

### 12.5 程序语义、输出码与映射（两阶段 + 强制 Human 确认门；失败不得报成功）

**关键事实（Manager 2026-11-25 实测 + 读源码 `c_asf_release.4gl`）**：`fglrun ./czzp003.42r AEMF-21120002` →
`E000|发放成功 sfb04 1->2, sfb24=N`，exitCode=0，durationMs≈2660；Oracle `AEMF-21120002.sfb04` **1→2**。
程序支持**两阶段**（第二个 argv = target；生产模块 `/u1/topprod/topcust/czz/42m/czzp003.42m` 同逻辑）：

| target | 程序 argv | 语义 | 允许写前 `sfb04` | 成功后 `sfb04` | 幂等输出 |
|---|---|---|---|---|---|
| `release`（默认） | `release` | 发放（同时 sfb251=TODAY、sfb23='Y'、sfb24 按 ecm_file、sfb87='Y'、sfb43='1'） | 1/2/3/4 | **2** | `E000\|already_released sfb04=2/3/4` |
| `issue4` | `issue4` | 发料/标记已发料 | 2/3/4 | **4** | `E000\|already_released sfb04=4` |

> **强制 Human 确认门（HIGH-RISK WRITE）**：发放/发料必须在 Human **明确回复“发放/确认发放”**之后才可执行；
> 齐套结论、缺料清单、系统建议、PDP/审批通过均**不构成**授权。确认之后仍必须 PDP/PEP + **非自审审批** + 幂等键 + 审计，
> 不存在免确认参数或旁路。

| 程序结果 | EAAGP 返回 |
|---|---|
| `E000\|发放成功 sfb04 <from>->2`（release）/ `E000\|标记成功 sfb04 <from>->4`（issue4），回读 Oracle `sfb04 == 报告状态` | 成功：`changed=true` / `STATUS_CHANGED` / `writeMode=ssh-program`；`target`/`fromStatus`/`toStatus` 为实际值；`program.statusFrom/statusTo` 记录程序输出 |
| `E000\|already_released sfb04=<x>`（release 2/3/4；issue4 4），回读 `sfb04 == x` | 幂等成功：`changed=false` + `ALREADY_AT_TARGET_STATUS`（审计 `UNCHANGED`，`statusTransition='x->x'`），不是错误 |
| `E000\|...` 但输出无法解析目标状态 | `ERP_PROGRAM_VERIFY_FAILED`（`TRANSITION_UNPARSEABLE`，不猜目标） |
| `E000\|...` 报告状态与 target 契约不符 | `ERP_PROGRAM_VERIFY_FAILED`（`TARGET_MISMATCH`：release 非 2 / issue4 非 4 / already_released 超出集合） |
| `E000\|...`，回读缺失/读失败/`sfb04 != 报告状态` | `ERP_PROGRAM_VERIFY_FAILED`（`READBACK_MISSING/READBACK_FAILED/STATUS_MISMATCH`；`details.expected/actual`） |
| `E001\|...`（无论 rc） | `ERP_NOT_FOUND` |
| `E002\|...`（无论 rc，已作废） | `ERP_STATUS_TRANSITION_DENIED` |
| `E003\|...`（状态不允许或 target 非法；无论 rc） | `ERP_STATUS_TRANSITION_DENIED`（`message` 保留程序中文） |
| `E004\|...`（无备料，仅 release） | `ERP_MATERIAL_LIST_NOT_GENERATED`（`message` 保留程序中文） |
| `E009\|...`（SQL 错误） | `ERP_PROGRAM_FAILED`（`reasonCode=SQL_ERROR`） |
| 其它 `Exxx\|...` | `ERP_PROGRAM_FAILED`（`UNKNOWN_PROGRAM_CODE`，fail-closed） |
| `rc=0` 但没有 `E000` | `ERP_PROGRAM_FAILED`（`MISSING_SUCCESS_CODE`，不猜是否已写） |
| 非零退出、无成功输出码 | `ERP_PROGRAM_FAILED`（`NONZERO_EXIT`） |
| 连接/认证/主机密钥/超时/执行失败 | `ERP_PROGRAM_FAILED`（稳定 `details.reasonCode`） |

- **`E000` 与 rc≠0 同时出现属异常**：以程序输出 + Oracle 回读为准，`program.exitCode` 记录在摘要中供对账
  （避免“实际已写却报 FAILED”）；真实程序实测 rc=0。
- **`targetStatus` 可选/忽略（task-84 决策 A，task-85 不变）**：本次操作由 `target` 决定；旧调用方传 `'4'` 不报 422，
  结果带 `requestedTargetStatus` 与 `notice='TARGET_STATUS_IGNORED_PROGRAM_DECIDES'`；旧后端（`db-update`）仍只允许 `'4'`。
- **`target` 非法**（非 release/issue4）：`ERP_TARGET_STATUS_INVALID`（422）+ DENIED 审计，不触达 SSH。
- 审计 `erp.work_order.status_change` 的 `detail.writeMode=ssh-program`、`detail.target`（release/issue4）、
  `detail.programCode`（E000 等），程序相关事件带 `detail.program`（exitCode/错误码/`statusFrom`·`statusTo`/单行脱敏 stdout·stderr/truncated/durationMs）；
  - **ATTEMPTED**：`detail.fromStatus`=写前实际、`detail.toStatus=null`（不伪造）、`detail.targetStatus='program-decided'`；
  - **SUCCEEDED**：`detail.fromStatus/toStatus`=实际（release 1→2；issue4 2/3→4），`detail.statusTransition`；
  - **UNCHANGED（already_released）**：`detail.toStatus`=当前状态、`detail.alreadyReleased=true`；
  - **回读不一致/契约不符 FAILED**：`detail.expected/actual/verifyReason` 记录差异；
  - **不含口令**。

### 12.6 部署后验证步骤（含 Human 确认模板）

```bash
# 0) 单元/回归（开发机，不需要真实 ERP）
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/p07-erp-ssh-program.test.mjs
node --import tsx --test --test-concurrency=1 "test/p07-*.test.mjs"   # 全量 P0-7（16 文件）

# 1) 真实 SSH 只读探测（在能访问 192.168.1.246 的管理机/容器执行；不执行 czzp003）
#    - 从 /run/secrets/erp-ssh.json 读取口令到进程环境（不落盘、不进命令行）
#    - ssh2 密码登录 + pin 校验 + 执行：
#        hostname; command -v fglrun; . /u1/usr/profile/profile.topprod >/dev/null 2>&1; command -v fglrun
#    期望：hostname=erp；profile 前 command -v 为空；profile 后 /u1/genero/fgl/bin/fglrun

# 2) 适配器状态（只读；不触发写）
docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' deploy-governance-1 \
  | grep -E '^(ERP_WRITE_BACKEND|ERP_SSH_HOST|ERP_SSH_PORT|ERP_SSH_USER|ERP_SSH_PASSWORD_SECRET|ERP_SSH_HOST_KEY_SHA256|ERP_SSH_READY_TIMEOUT_MS|ERP_SSH_EXEC_TIMEOUT_MS)='
curl -sk -H "authorization: Bearer <JWT>" https://<host>:4433/api/v1/integrations/erp/adapter-status
#    期望 writeBackend=ssh-program、writeMode=ssh-program、sshHostKeyPinned=true、无口令字段
#    （端点只暴露模式与 pin 是否配置，不返回 host/user/SecretRef）

# 3) 只读工具 smoke（不触发写）
#    erp.query_work_order / erp.query_work_order_materials / eaagp.check_kitting(BOM) 仍走 Oracle DB

# 4) Human 确认门（强制，先做这一步；没有确认不得执行 5/6）
#    由业务负责人（Human）在对话/工单中明确回复，模板：
#      “确认发放 <工单号>，target=release，sfb04 <from>→2。
#        该操作已核对齐套结论与备料，授权 Manager 在本窗口执行。”
#      “确认发放 <工单号>，target=issue4，sfb04 <from>→4。
#        该操作已核对上一阶段 release 已完成，授权 Manager 在本窗口执行。”
#    注意：齐套结论/缺料清单/系统建议不是授权；审批单必须由第二人（非 requester）决定。

# 5) 真实程序写 release（1→2；NOT RUN；Manager 在 Human 确认 + 第二人审批后执行）
#    用新幂等键（旧键 p07-e2e3-ssh-2 已 FAILED，见 §12.9）
#    tools/call erp.update_work_order_status
#      {workOrderNo:<A4, sfb04=1>, target:"release", idempotencyKey:<唯一>, approvalId:<第二人审批>}
#    （targetStatus 可省略；旧脚本传 "4" 也可，会被忽略并返回 notice）
#    期望：
#      - HTTP 200 / isError=false；changed=true、target=release、fromStatus=1、toStatus=2、writeMode=ssh-program
#      - program.code=E000、program.exitCode=0、program.statusFrom=1、program.statusTo=2、program.expectedTo=2
#      - 审计 ATTEMPTED（toStatus=null,target=release）→ SUCCEEDED（1->2, programCode=E000）
#      - erp_write_idempotency: state=SUCCEEDED、target_status=program-decided、result_json.target=release、
#        result_json.fromStatus=1/toStatus=2
#      - SELECT sfb01,sfb04 FROM sfb_file WHERE sfb01='<A4>' → 2

# 6) 真实程序写 issue4（2/3→4；NOT RUN；同一工单进入下一阶段时执行）
#    只有在上一阶段 release 已完成（sfb04=2）且 Human 再次确认“发放”后才执行：
#    tools/call erp.update_work_order_status
#      {workOrderNo:<A4, sfb04=2>, target:"issue4", idempotencyKey:<新唯一键>, approvalId:<第二人审批>}
#    期望：
#      - changed=true、target=issue4、fromStatus=2、toStatus=4、reasonCode=STATUS_CHANGED
#      - program.code=E000、stdout 含 “标记成功 sfb04 2->4”、program.statusTo=4、expectedTo=4
#      - 审计 SUCCEEDED statusTransition='2->4'
#      - SELECT sfb01,sfb04 → 4
#    若该工单已 sfb04=4：程序返回 already_released → changed=false + ALREADY_AT_TARGET_STATUS（幂等成功，不报错）。

# 7) 负向（不得出现 SUCCEEDED）
#    - E003 状态不允许 → ERP_STATUS_TRANSITION_DENIED；E004 无备料 → ERP_MATERIAL_LIST_NOT_GENERATED；
#      E009 SQL → ERP_PROGRAM_FAILED(SQL_ERROR)；E001/E002 同前
#    - 回读不一致/契约不符 → ERP_PROGRAM_VERIFY_FAILED：
#      幂等 state=VERIFY_FAILED（DB 行 state=FAILED + error_code=ERP_PROGRAM_VERIFY_FAILED），需人工对账
```

### 12.7 回滚

1. `.env.prod` 设 `ERP_WRITE_BACKEND=db-update`（保留同一套 PDP/审批/幂等/审计，仅写实现回到 Oracle UPDATE）；
2. `docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --force-recreate governance`；
3. 读工具无需改动；`erp_audit_event` / `authorization_decisions` 保留（追加证据，不删行）；
4. 如需完全停写：保持 `db-update` 同时移除写门 DB policy allow / 关闭审批（写门默认 fail-closed）；
5. **不要**为回滚删除/改写 ERP 数据；已由程序完成的 `sfb04` 变更由业务按 ERP 流程处理。

### 12.8 证据边界（2026-11-25）

实际探测使用生产模块 `createSsh2ProgramClient`（临时脚本在 `governance/.tmp/`，未提交；口令只经进程环境）：

```text
WRONG_PIN=HOST_KEY_MISMATCH
READONLY_EXIT=0
READONLY_STDOUT="erp\n/u1/genero/fgl/bin/fglrun\n"
READONLY_STDERR=""
```

- **真实只读探测 PASS**（Windows → `192.168.1.246:22`，ssh2 密码 + pin）：`hostname=erp`；
  profile 前 `command -v fglrun` 空、profile 后 `/u1/genero/fgl/bin/fglrun`（`. /u1/usr/profile/profile.topprod` 生效）；
  错误 pin 被 `HOST_KEY_MISMATCH` 拒绝（fail-closed 反证）；完整输出见
  [task-83-ssh-readonly-evidence-2026-11-25.md](./task-83-ssh-readonly-evidence-2026-11-25.md)；
- **fake ssh2 单测 PASS（task-85）**：`p07-erp-ssh-program.test.mjs` **23/23**
  （两阶段 release 1→2 / issue4 2→4、already_released 2/3/4 与 4、E003/E004/E009、TARGET_MISMATCH、target 非法、
  幂等 hash 区分 target、审计 target/programCode/statusTransition、回读不一致 VERIFY_FAILED、E000 解析、注入/超时/回滚）；
  `p07-*.test.mjs` **136/136**（16 文件，含 embedded PostgreSQL 真实迁移件）；`tsc --noEmit` exit 0；
- **真实程序写（czzp003）已执行一次（Manager 2026-11-25 授权窗口）**：
  `AEMF-21120002` → `E000|发放成功 sfb04 1->2`，exit=0，Oracle 1→2；task-83 适配器因此暴露误判（E000→FAILED），
  task-84 已修正；**task-85 两阶段真实写（release/issue4）NOT RUN**（由 Manager 在 Human 确认 + 第二人审批后执行）；
- 容器构建/重建/生产 `.env.prod` 更新均 **NOT RUN**（由 Manager 在部署窗口执行）。

### 12.9 E2E-3 对账（task-84；`p07-e2e3-ssh-2` 已 FAILED 但实际写入）

事实（勿删改）：

| 事实 | 值 |
|---|---|
| 幂等键 | `p07-e2e3-ssh-2` |
| 工单 | `AEMF-21120002`（Oracle `sfb04` 1→2；程序为发放动作） |
| 幂等行 | `state=FAILED`、`error_code=ERP_PROGRAM_FAILED`（task-83 误判 E000） |
| 审计 | seq87 ATTEMPTED（fromStatus 1 → toStatus 4）、seq88 FAILED（program.code=E000、toStatus null） |
| 审批 | `approval.id=2`（requester=00002018 / decided_by=p07-test-approver / approved）保留作证据 |
| 测试策略 | 已清理（生产 `policy` 0 行） |

**人工处置（Manager/运维；不要在代码里“修正历史”）**：

1. **不要复用** `p07-e2e3-ssh-2` 重试（同键会返回 `ERP_IDEMPOTENCY_FAILED`；task-84 起 VERIFY_FAILED 键返回
   `ERP_PROGRAM_VERIFY_FAILED`）。复验使用**新幂等键**（如 `p07-e2e3-ssh-2-rerun`）。
2. 以 Oracle 为准核对：`SELECT sfb01,sfb04 FROM sfb_file WHERE sfb01='AEMF-21120002'` → **2**；与审计 seq88 的
   `program.code=E000` 及程序输出 `sfb04 1->2` 一致 → 结论：**该次写实际成功**，task-83 的 FAILED 是适配器误判。
3. 保留历史行（append-only）：`erp_write_idempotency` / `erp_audit_event` / `authorization_decisions` 均不删改；
   如需在运营台账标记“已对账”，另写台账/工单，不改链上事实。
4. 复验通过前不要对同一工单再次发放；该工单 sfb04=2（已发放）后：
   - `target=release` 再调用 → 程序应返回 `already_released sfb04=2`，适配器返回 `changed=false + ALREADY_AT_TARGET_STATUS`
     （不得报 STATUS_CHANGED）；
   - 下一阶段是 `target=issue4`（`2/3→4`），必须由 Human 再次明确“发放/确认发放”并重新走审批/幂等，不能沿用 release 授权。
5. 新代码部署后，同一工单的历史失败键不会阻塞新键；若业务要求“同键重放首次成功结果”，只能换键（幂等键是事实键，不复用）。
6. **task-85 两阶段计划（NOT RUN）**：当前 `AEMF-21120002.sfb04=2`（第一次验证已 release）。
   Human 已确认下一步执行 `target="issue4"` → `sfb04='4'`（保留 4）；执行时使用**新幂等键**（不得复用 `p07-e2e3-ssh-2`/release 键），
   由 Manager 在授权窗口按 §12.6 步骤 4/6 执行，并回填审计/幂等/Oracle 对照证据。
   注意：两阶段是不同操作（幂等 hash 含 `target`），同键跨 target 返回 `ERP_IDEMPOTENCY_KEY_REUSED`（409）。
