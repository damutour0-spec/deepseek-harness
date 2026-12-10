# B-1 修复实现：节点会话发现的 PDP 执行缺口

- 日期：2026-12-08
- 状态：**已实现（LAB/代码层）；未部署、未启用 `AUTHZ_PEP_MODE=enforce`、未改生产配置**
- 关联：[B-1 问题登记](b-1-get-sessions-pdp-issue.md)
- 分支基线：开工时 `076e710`（`ec31392` 之后）；提交时主线 HEAD 为 `6238fd8`（期间其他 Agent 的 docs 提交）
- 方案：**[选项 A — 节点会话发现专用路由](b-1-get-sessions-pdp-issue.md#5-修复选项)**，`human` 列表路由语义保持不变

## 1. 一句话

`GET /api/v1/nodes/:nodeId/sessions` 成为节点会话发现的专用入口：只接受 mTLS 节点身份、路径 `nodeId` 必须与认证节点一致、handler 内执行 `mkt.session.read` 的 **PDP 显式 allow**（不再只靠 shadow 记录），随后仍走既有 DSHResource 资源门禁。没有 policy 绑定即 403；有绑定则 200 且 PDP `PERMIT / EXPLICIT_ALLOW`。human/legacy 的 `GET /api/v1/market/sessions` 登记与行为**未改**，shadow 行为（只记录、不阻断）保持不变。

## 2. 根因与本次处置

| # | 根因（原登记） | 本次处置 |
|---|---|---|
| 1 | `mkt.session.list` 按 `principal: 'human'` 登记，节点 mTLS 被 legacy 门禁拒绝 | 新增 `mkt.session.node.list`（`principal: 'node'`）；legacy 路由不动 |
| 2 | PDP 匹配面只含 `roles`，node 无 RIT `runtimeBinding` → `NO_ROLE_ASSIGNMENT`，DB policy 无法指向节点 | `pdp.ts`：node 主体即使无 `runtimeBinding` 也把 `subjectId` 加入 policy 匹配面（仍需显式 allow 行） |
| 3 | PEP 在 shadow 只记录，不执行 DENY | 保持 shadow 语义不变；**动作授权改由 handler 执行**（见 §3） |
| 4 | handler 没有 `requireAction('mkt.session.read')` | 新路由 handler 增加 `requireNodeSessionRead()`：复用同一请求的 PEP Decision，或就地 PDP 求值；DENY → 403 / PDP 不可用 → 503 |

## 3. 变更点（精确到文件）

### 3.1 `governance/src/route-security.ts`

- 新增 registry entry `mkt.session.node.list`：

  | 字段 | 值 |
  |---|---|
  | method / path | `GET /api/v1/nodes/:nodeId/sessions` |
  | principal / caller | `node` / `authenticated` |
  | action | `mkt.session.read`（复用已注册 Action，不新增 SEC Action 批次） |
  | resourceResolver | `market.node-session-list` → `market-session:*`（**不是** `market:*`） |
  | tenantScope / audit / enforcement | `resource` / `metadata` / `route-guard` |

- 新增 resolver `market.node-session-list`：资源投影为会话集合 `market-session:*`；节点/租户/具体 DSHResource
  的绑定不写进 resolver，而由 handler 的 mTLS 路径校验 + `evaluateSessionResourceAccess` 保证。
- `marketSessionList`（legacy human 路由）**原样保留**：`principal: 'human'`、路径、action、PEP 描述均未改。

### 3.2 `governance/src/pdp.ts`

- `evaluateDecision()` 的 `policySubjects` 增加一个受限条件：`principal.runtimeBinding || principal.kind === 'node'`
  时才把 `subjectId` / `runtimeIdentity` 加入匹配面（原来只有 `runtimeBinding`）。
- 语义边界：
  - **不引入隐式放行**：没有匹配的 DB `policy` 行仍然 DENY；内置基线 `builtinPolicyRowsFor()` 只对
    human/service 且按角色匹配，node 返回空；
  - 只放宽 **node**；human/service 的匹配面不变；
  - 显式 deny 优先、`data_scope`/资源/动作匹配逻辑不变。
- 可见影响：node 主体（无 RIT）在没有 policy 行时，reason 由 `NO_ROLE_ASSIGNMENT` 变为
  `NO_MATCHING_POLICY`（主体现在“可被 policy 指向”，只是没有行）。这是**标签口径修正**，不是放宽。

### 3.3 `governance/src/delivery/session-api.ts`

- 新增 `NODE_SESSION_PATHS.list = '/api/v1/nodes/:nodeId/sessions'` 与
  `NODE_SESSION_DISCOVERY_RESOURCE = 'market-session:*'`。
- 新增 handler（注册顺序在 legacy GET 之后）：
  1. **身份**：service 身份 / 非节点身份 → `403 NODE_IDENTITY_REQUIRED`；路径 `nodeId` ≠ 认证 `auth.nodeId`
     → `403 NODE_IDENTITY_MISMATCH`（节点不能读别的节点的发现视图）；
  2. `resourceId`（query 或 `X-DSH-Resource-Id`）必填 → 缺失 `400 SES_RESOURCE_REQUIRED`；
  3. 租户取**认证上下文** `auth.tenantId`（缺失 `403 AUTHZ_DENIED`），不接受 query 指定租户；
  4. **`requireNodeSessionRead()`**：
     - route-PEP 已在本次请求求值时，复用其 Decision：`PERMIT` 放行；`DENY` → `403 ACTION_DENIED`
       （`details.reasonCode` 带原因）；PDP 存储不可用 → `503 AUTHORIZATION_UNAVAILABLE`；
     - route-PEP 不在场（`AUTHZ_PEP_MODE=off`、只装配 handler 的部署/单测）时就地 `evaluateDecision()`，
       仍然 fail-closed；此时不写第二条 Decision 审计（PEP 在场时仍是每请求一行）；
  5. 既有 `assertResourceGate()`（node/tenant/attestation/资源归属）→ 失败按原错误码 403；
  6. `listSessionsForResource()` 只按 `tenantId + resourceId + status + 未过期` 查询（与 legacy 列表同一实现）。
- legacy `GET /api/v1/market/sessions` handler **未改**（未加 `requireAction`），因此旧节点包在 shadow 下
  仍可 200；这是兼容窗口，enforce 前必须完成节点切换（见 §7.3）。

### 3.4 `node-agent/session-client.mjs` / `node-agent/node-agent.mjs`

- `DEFAULT_SESSION_PATHS.nodeSessions(nodeId)` → `/nodes/<nodeId>/sessions`。
- `createSessionProtocol()` 新增 `pendingRoute: 'legacy' | 'nodes'`（默认 `legacy`）与 `nodeId`；
  `nodes` 模式缺 `nodeId` 或取值非法时**构造失败**（fail-closed，不静默回退 legacy）。
- `createNodeSessionProtocol()` 从 `SESSION_PENDING_ROUTE`（默认 `legacy`）与 `NODE_ID` 透传。
- **默认行为不变**：未显式设置 `SESSION_PENDING_ROUTE=nodes` 的节点继续走 `/market/sessions`。

## 4. 授权链（新路由，shadow 与 enforce 一致的可归属路径）

```
mTLS 节点证书 ──> req.auth.nodeId / tenantId
   │
   ├─ 路径 :nodeId == auth.nodeId                （否则 403 NODE_IDENTITY_MISMATCH）
   │
   ├─ route-PEP（registry: mkt.session.node.list）
   │     principal=node, action=mkt.session.read, resource=market-session:*
   │     shadow → 只记录 Decision；enforce → DENY 直接 403
   │
   ├─ handler requireNodeSessionRead()            （复用 Decision / 就地求值，fail-closed）
   │
   ├─ evaluateSessionResourceAccess()            （NODE_BINDING / TENANT_MATCH / CERT / ATTESTATION）
   │
   └─ listSessionsForResource(tenant, resource, status, not-expired)
```

- 审计：新路由每请求由 route-PEP 写一行 `authorization_decisions`，`subject_kind=node`、
  `environment.routeId=mkt.session.node.list`、`environment.enforced` 与 `pepMode` 如实标注；
  资源门禁另写 `flt_resource_access_event`（既有行为）。
- `environment.runtimeActor`：纯 mTLS 节点没有 RIT `runtimeBinding`，该字段为 `null`——**B1-4 的“六字段非空”
  本卡未达成**（见 §8）。

## 5. 行为矩阵

| 场景 | shadow（默认） | enforce（仅 LAB/路由白名单） |
|---|---|---|
| 节点 mTLS + 路径匹配 + policy allow `market-session:*` | **200**；Decision `PERMIT/EXPLICIT_ALLOW`、`enforced=false`、`diff=MATCH` | **200**；`enforced=true` |
| 节点 mTLS + 无 policy | **403 ACTION_DENIED**（handler 门；DENY 仍写审计） | **403 ACTION_DENIED**（PEP 在 preHandler 拒绝） |
| human/service 访问新路由 | **403 NODE_IDENTITY_REQUIRED** | 同左（PEP legacy 先拒，handler 兜底） |
| 节点 A 访问 `:nodeId=B` | **403 NODE_IDENTITY_MISMATCH** | 同左 |
| 节点认领他人资源 | **403 SHR_ATTESTATION_INVALID**（资源门禁） | 同左 |
| legacy `GET /market/sessions`（节点身份） | **200，保持旧行为**；Decision 仍 `DENY/NO_MATCHING_POLICY`、`enforced=false` | **403**（旧路径未修，enforce 前必须切新路由） |
| human 访问 legacy `GET /market/sessions` | **403 NODE_IDENTITY_REQUIRED**（既有语义，未改） | 同左 |

## 6. 部署前置（本次**未执行**）

### 6.1 节点 policy（必须先于节点切换；不在本卡执行）

路由级 PEP 调用 `evaluateDecision` 时不传 `scope`，因此 policy 行必须 `data_scope IS NULL / '*'`；
租户隔离由“节点 mTLS 身份 → `node.tenant_id`”与资源门禁保证，policy 主体本身是租户内唯一的节点 id。

```sql
-- 仅示例；需 SEC/Manager 审核并由 Ops 在变更窗口执行（本卡未执行、未写库）
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('node.win.1', 'market-session:*', 'mkt.session.read', NULL, 'allow');
```

禁止写成 `resource='market:*'`（会同时放宽 legacy 集合读的语义面）。

### 6.2 节点包配置

```ini
# 1) 先登记 policy（§6.1）；2) 再给节点加：
SESSION_PENDING_ROUTE=nodes
# 3) 重启节点；确认发现请求命中 /api/v1/nodes/<NODE_ID>/sessions 并返回 200 / PERMIT
```

未设置 `SESSION_PENDING_ROUTE`（默认 `legacy`）时节点行为完全不变。

### 6.3 顺序（强约束）

1. 部署治理面代码（新增路由；shadow 不变）；
2. 为每个生产节点登记 `mkt.session.read` policy（资源限 `market-session:*`）；
3. 设置 `SESSION_PENDING_ROUTE=nodes` 并重启节点，观察该节点发现请求 200 + `PERMIT`；
4. 24h 观测：新路由 `DENY=0`（除负向）、无 403 风暴；
5. **最后**才考虑 `AUTHZ_PEP_MODE=enforce`（仍需单独授权；本卡不启用）；
6. 旧节点包在 enforce 前必须完成切换，否则 legacy 列表会 403。

### 6.4 回滚

- 节点：删除 `SESSION_PENDING_ROUTE`（回 `legacy`）并重启，恢复旧发现路径（shadow 下仍 200）；
- 治理面：回滚本卡提交即移除新路由/handler/PDP 条件；无 DB 迁移，无需数据回滚；
- policy 行：`DELETE FROM policy WHERE subject='node.win.1' AND action='mkt.session.read'`（需变更单）。

## 7. 测试与证据

命令（`governance/` 与 `node-agent/`，Node 全路径；Windows PowerShell）：

```powershell
# 新增 B-1 用例
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/b-1-node-session-discovery.test.mjs

# 目标回归：market / session / P1-7b / P1-16 / lease / route security
& "C:\Program Files\nodejs\node.exe" --import tsx --test `
  test/route-security-registry.test.mjs test/route-pep.test.mjs test/b-1-node-session-discovery.test.mjs `
  test/session-authz-decision.test.mjs test/deliv-session-manifest.test.mjs `
  test/deliv-session-owner-authz.test.mjs test/deliv-lease-ready.test.mjs `
  test/deliv-node-agent-protocol.test.mjs test/lease-renew.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test `
  test/session-observability.test.mjs test/p1-7b-bearer-rit.test.mjs `
  test/p1-16-qms-mcp-http.test.mjs test/deliv-session-e2.test.mjs test/lease-authz.test.mjs

# 节点包
cd ..\node-agent
& "C:\Program Files\nodejs\node.exe" --test test/*.test.mjs

# 类型检查
cd ..\governance
& "C:\Program Files\nodejs\node.exe" .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```

| 套件 | 结果 | 说明 |
|---|---|---|
| `b-1-node-session-discovery.test.mjs` | **9/9 PASS** | 新增；内存 DB 替身 + 生产 PEP/PDP/handler/资源门禁 |
| `route-security-registry` / `route-pep` / `session-authz-decision` / `deliv-session-manifest` / `deliv-session-owner-authz` / `deliv-lease-ready` / `deliv-node-agent-protocol` / `lease-renew` | **90/90 PASS** | 批量执行（含 B-1 9 条） |
| `session-observability` / `p1-7b-bearer-rit` / `p1-16-qms-mcp-http` / `deliv-session-e2` / `lease-authz` | **81/81 PASS** | 含真实 embedded PostgreSQL + 真实 HTTP |
| `node-agent` 全量 `test/*.test.mjs` | **298/298 PASS** | 含新增发现路由用例 |
| `governance` 全量 `test/*.test.mjs` | 1796 tests / **1785 PASS / 11 FAIL** | 11 条失败均为**既有工作区漂移，与本卡无关**（见下） |
| `tsc -p tsconfig.json --noEmit` | **exit 0** | |

全量 11 条失败已用**基线 worktree（`076e710`，不含本卡改动）复现为同样失败**，确认非本卡引入：

- `flt-tool-cancel.test.mjs` 2 条：`column "runtime_session_ref" does not exist`（测试库缺少 v51 列，工作区迁移/测试装配漂移）；
- `skill-manifest.test.mjs` 8 条：`unhandled sql: SELECT asset_version_id, usage_type, resolved_config FROM role_package_assets ...`（测试内 DB 替身未覆盖该查询）；
- `skill-manifest-pg.test.mjs` 1 条：`KNOWLEDGE_VERSION_NOT_PUBLISHED`（测试夹具知识版本未 PUBLISHED）。

真实性边界：B-1 新用例使用内存 DB 替身（policy / decisions / authz_log / flt_dsh_resource / market_session），
PEP/PDP/handler/资源门禁为生产代码；**不是生产验收**，未在真实 DSH/真实节点包上验证，未做 24h 观测。

## 8. 验收对照（原 §6.1 / §6.2）

| # | 结果 | 说明 |
|---|---|---|
| B1-1 合法节点轮询 → PDP PERMIT、legacy.allowed=true、diff=MATCH | **LAB PASS** | 新用例断言 `PERMIT/EXPLICIT_ALLOW`、`legacy.allowed=true`、`diff=MATCH` |
| B1-2 24h 内 DENY=0 | **NOT RUN** | 未部署，无生产窗口 |
| B1-3 200 且只返回绑定节点/租户/资源会话 | **LAB PASS（数据层）** | tenant+resourceId+status+未过期查询；跨租户/错资源由资源门禁 403；未做生产数据核对 |
| B1-4 `runtimeActor` 六字段非空 | **NOT MET** | 纯 mTLS 节点无 RIT `runtimeBinding` → `runtimeActor=null`；需后续在节点发现路径绑定 RIT |
| B1-5 human 路由行为不变 | **LAB PASS** | registry 与 HTTP 行为断言均未变 |
| B1-6 节点无 403 风暴、`listPending()` 正常 | **NOT RUN（生产）** | 节点侧单测覆盖路径；生产未部署 |
| B1-7 enforce 合法节点 200、enforced=true | **LAB PASS** | 路由白名单 enforce 用例 |
| B1-8 错 nodeId/资源/租户/无 policy → 403/404 且不泄露 | **LAB PASS（错 nodeId/资源/无 policy）**；跨租户/撤销 **NOT RUN** | 跨租户负向未单独覆盖 |
| B1-9 无全局切换副作用、human 路由不受影响 | **LAB PASS** | 仅测试内临时按路由 enforce；未改全局 `AUTHZ_PEP_MODE` |
| B1-10 每请求一行决策、无 5xx/审计失败 | **LAB PASS** | 新路由每请求一行；PEP 不在场时 handler 不重复写 |
| B1-11 回滚 | **就绪未演练** | 见 §6.4；无 DB 迁移 |

## 9. 未做 / 限制

- 提交：本文件所在的 `fix(b-1)` 提交（11 个路径，见 `git show --stat`）；未打 tag。
- **未部署**：未改 `.env.prod`/compose、未启用 `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE`、未写业务库；
  未在生产制造请求；未删除历史 48k 审计行。
- 未在真实节点包/真实 DSH 上验证发现路径切换与 24h 观测；未做真实 mTLS 握手（测试用注入身份等价替身）。
- 纯 mTLS 节点没有 RIT `runtimeBinding`，`runtimeActor` 为空（B1-4 未达成）；需要在节点发现路径引入 RIT 才能满足。
- legacy `GET /api/v1/market/sessions` 未加 handler 级 `requireAction`（避免破坏旧节点 shadow 兼容）；
  enforce 前必须完成节点包切换，否则旧路径 403。
- 节点 policy 未落库/未入种子；部署动作与变更单不在本卡。
- `deploy/node-pkg`、`deploy/node-agent-update` 等部署副本未改（非源码路径）；节点包重建由 Ops 执行。

## 10. 参考

- [B-1 问题登记](b-1-get-sessions-pdp-issue.md) §2/§5/§6
- [C1 授权 B — T0 基线采集](c1-b-t0-baseline-20261207.md) §5 B-1
- `governance/src/route-security.ts`（`mkt.session.node.list` / `market.node-session-list`）
- `governance/src/pdp.ts`（node 主体进入 policy 匹配面）
- `governance/src/delivery/session-api.ts`（`NODE_SESSION_PATHS` / `requireNodeSessionRead`）
- `node-agent/session-client.mjs`（`pendingRoute` / `DEFAULT_SESSION_PATHS.nodeSessions`）
- `governance/test/b-1-node-session-discovery.test.mjs`、`node-agent/test/session-client.test.mjs`

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | 初版：方案 A 实现（专用路由 + handler 级 PDP 动作门 + node policy 主体 + 节点侧可选切换）；LAB 测试通过，未部署、未启用 enforce |
