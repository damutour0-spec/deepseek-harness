# P0-7 ERP MCP 部署 Runbook（task-69）

> 适用版本：`feat/eaagp001-ontology-skill` 上 task-69（工具门策略基线 + ERP 审计持久化 + dist 校验）。
> 契约依据：`docs/contracts/phase2-erp-mcp-adapter.md` §6.2 / §6.5 / §14。
> 真实 ERP（鼎捷 GP5.1）联调、真实 DSH GUI 内 MCP 注册、外部 WORM 锚点：**NOT RUN**（见 §9）。

---

## 0. 变更清单（本次部署必须知道）

| 变更 | 文件/对象 | 生效方式 | 失败时的表现 |
|---|---|---|---|
| 工具门策略基线 | `governance/src/pdp.ts` `BUILTIN_ERP_TOOL_POLICY_ROWS` | 随应用发布（policy-as-code，无需 DB 种子） | 未升级 → 管理员工具仍 `NO_MATCHING_POLICY`（默认拒绝） |
| 工具门跨租户 scope | `erp-decisions.ts` `createPdpErpToolAuthorizer` | 随应用发布 | 旧版本不识别 `data_scope=租户` 的工具门限定 |
| ERP 审计表 | `governance/db/migration-v56-p07-erp-audit-persistence.sql` | `npm run migrate`（**先于应用**） | 应用先上 → 工具调用 `ERP_AUDIT_UNAVAILABLE`（fail-closed） |
| 审计 DB sink 默认注入 | `erp-mcp-http.ts` `createErpMcpRuntime`（`db` 为 Pool 时） | 随应用发布 | DB 不可用/缺表 → 工具调用 fail-closed |
| 文档/契约 | `docs/contracts/phase2-erp-mcp-adapter.md` §14 | — | — |
| 构建阶段脚本 | `governance/Dockerfile` build 阶段 `COPY scripts ./scripts` | 重新构建镜像 | 缺 → 容器内 `npm run build` 报 `Cannot find module '/app/scripts/copy-erp-assets.mjs'`（部署阻塞；见 §6.1/§6.2） |

`policyDigest` 变化：同一份 DB `policy` 内容下，空表摘要
`pol_9b7af5593095eb7f` → `pol_3bf27f1124c14219`（`sha256:3bf27f1124c14219…`）。
缓存按 digest 自然 miss；历史 `authorization_decisions` 行不回填（保留当时策略快照）。

---

## 1. 部署顺序（固定）

```text
① 备份/确认 DATABASE_URL 指向治理面库
② 应用迁移（含 v56）           node scripts/migrate-up.mjs
③ 校验 erp_audit_event 表/索引/约束存在
④ 发布应用（dist 已构建且含 erp-assets）
⑤ 重启/滚动治理面；确认 ERP MCP 路由可用
⑥ 策略基线 + 跨租户 allow/deny 验证（§3）
⑦ MCP HTTP smoke（§4）→ 审计落库/链验证（§5）→ dist 资产校验（§6）
```

> **顺序不可颠倒**：应用升级后默认用 DB 审计 sink；`erp_audit_event` 不存在时，读/写工具都会因
> 写前审计失败而返回 `ERP_AUDIT_UNAVAILABLE`（这是有意的 fail-closed，不静默降级到内存）。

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
-- 期望：erp_audit_event_chain_sequence_uq / _chain_hash_uq / _tenant_idx / _work_order_idx / _decision_idx
SELECT conname FROM pg_constraint WHERE conrelid = 'erp_audit_event'::regclass ORDER BY conname;
-- 期望：sequence/actor/outcome/type/mode/hash/policy_digest 等 CHECK
```

迁移可重入：重复执行 `migration-v56` 不报错、不清空既有行（测试
`p07-erp-audit-db.test.mjs`「migration-v56 可重入」用例覆盖）。

---

## 3. 策略基线生效验证（allow / deny）

### 3.1 管理员 allow（基线，无需 DB policy 行）

主体：`kind=human` + JWT 租户成员 + 角色 `admin` / `tenant-gateway-admin` / `tenant-admin`。

```bash
# 用管理员 JWT（token 内必须带租户成员；tenantId 不来自请求体）
curl -sS -i -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-1"}}}'
```

期望：HTTP 200，`result.isError=false`（mock 模式带 `adapterMode:"mock"`）。
决策证据：

```sql
SELECT resource, action, decision, reason, policy_version, tenant_id
  FROM authorization_decisions
 WHERE action = 'erp.tool.invoke'
 ORDER BY decided_at DESC LIMIT 5;
-- 期望：resource='erp-tool:erp.query_work_order'，decision='PERMIT'，reason='EXPLICIT_ALLOW'
--       policy_version 为新摘要（pol_3bf27f1124c14219…，随 DB policy 内容变化）
```

### 3.2 非管理员 / 无角色 deny（默认拒绝未放宽）

```bash
# 普通成员（例如 member）或没有角色
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $MEMBER_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-1"}}}'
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

### 3.4 写门（保持 task-67）

- 工具门 PERMIT **不等于**写门 PERMIT：写工具还需 `erp.update_work_order_status` 的 DB allow + 审批单（默认要求）；
- 缺审批 → `ERP_WRITE_APPROVAL_REQUIRED`，ERP 不写；缺写门 allow → `ERP_WRITE_DENIED`。

---

## 4. MCP HTTP smoke

端点：`POST /api/v1/integrations/erp/mcp`（JSON-RPC 2.0；`GET`/`DELETE` → 405 `allow: POST`）。

### 4.1 无租户/未认证 → 401

```bash
curl -sS -i -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
# 期望：HTTP 401；error.code=-32001（服务端身份无租户，不猜租户）
```

`AUTH_DISABLED=true` 的 dev 身份同样 401；本地联调请用真实 JWT/mTLS 身份。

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

### 4.3 tools/call（读；写需审批）

```bash
curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-1"}}}'

curl -sS -X POST "$GOV/api/v1/integrations/erp/mcp" \
  -H "authorization: Bearer $ADMIN_JWT" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"erp.update_work_order_status","arguments":{"workOrderNo":"WO-1","targetStatus":"4","idempotencyKey":"smoke-1","approvalId":"APPR-SMOKE-1"}}}'
```

- 生产默认禁止 mock：`NODE_ENV=production` 且未 `ERP_ALLOW_MOCK_IN_PRODUCTION=true` → 503/`ERP_MOCK_FORBIDDEN_IN_PRODUCTION`；
  P0-7 真机 E2E 前必须配置真实 ERP（`ERP_ADAPTER_MODE=real` + baseUrl + SecretRef）并显式放行；
- 真实 ERP 写操作**不在本 runbook 的 smoke 范围**（需 A4 测试工单与审批单；真实写 NOT RUN）；
- 单次请求体受 Fastify 1MB bodyLimit 约束；生产建议在网关/反代做限流与访问控制。

---

## 5. 审计落库与链验证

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

### 5.3 与授权事实关联

```sql
SELECT e.event_id, e.event_type, e.outcome, e.decision_id, d.action, d.decision
  FROM erp_audit_event e
  JOIN authorization_decisions d ON d.environment->>'pdpDecisionId' = e.decision_id
 WHERE e.request_id = '<requestId>'
 ORDER BY e.sequence;
-- 期望：写工具的 ATTEMPTED/SUCCEEDED 事件与写门决策行（action='erp.update_work_order_status'）可 join
```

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
console.log(c.state, c.compiledDigest);
"
# 期望：READY；compiledDigest 与源码树 p07-erp-kitting-skill 证据同值
```

容器：Dockerfile 在 `RUN npm run build` 后硬门禁上述资产存在。**开发机已执行只读
`docker build`（镜像 `eaagp-governance:p07-hotfix-c824969`，exit 0）**；生产部署/生产容器重建仍
**NOT RUN**（由部署窗口执行），本地构建不等同生产验收。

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
| 策略基线回退 | 回退代码（基线行消失，管理员回到默认拒绝） | DB 登记的普通角色 allow 需审批后 `DELETE FROM policy` |
| dist 资产异常 | 按旧提交重新 `npm run build` | 纯文件替换 |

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
node --import tsx --test --test-concurrency=1 test/p07-erp-tool-policy.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-audit-db.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-adapter-mock.test.mjs test/p07-erp-adapter-negative.test.mjs test/p07-erp-kitting-skill.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-mcp-transport.test.mjs test/p07-erp-mcp-decisions-db.test.mjs
node --import tsx --test --test-concurrency=1 test/index-entrypoint.test.mjs
node --import tsx --test --test-concurrency=1 test/p07-erp-dist-assets.test.mjs   # 真实跑 npm run build + dist 资产/入口校验
node --import tsx --test --test-concurrency=1 test/phase2-ontology-delivery.test.mjs test/phase2-ontology-delivery-gate.test.mjs test/phase2-ontology-node-capability.test.mjs test/phase2-ontology-wiring.test.mjs test/p07-ontology-agent-read.test.mjs
```

---

## 9. NOT RUN / 证据边界

- **真实 ERP（鼎捷 GP5.1）读写联调：NOT RUN**（缺测试环境/接口文档/A4 测试工单/凭证）；
- **真实 DSH GUI 内 MCP server 注册：NOT RUN**（协议级 stdio + 真 DB 已测）；
- **外部审计系统 / WORM 锚点：NOT RUN**（链验证在治理面库内完成，未接 `audit_checkpoint` 外部锚点）；
- **生产部署 / 生产容器重建 / 生产迁移执行：NOT RUN**（迁移与 smoke 由部署窗口执行；本卡只提供 runbook 与本地证据）；
- **开发机只读容器构建已验证**：`docker build -f Dockerfile .` exit 0（`eaagp-governance:p07-hotfix-c824969`），
  build 阶段 `COPY scripts` → `npm run build` → dist 资产门禁全通过；该镜像**未推送、未部署**，不作为生产验收；
- 本 runbook 的 smoke 示例均需真实身份与服务地址；mock 输出（`adapterMode:"mock"` + `fixture`）**不得**作为真实 ERP 验收。
