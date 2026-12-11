# B-1：GET /api/v1/market/sessions 的 PDP DENY 与 HTTP 200 不一致

- 日期：2026-12-07
- 状态：**OPEN（LAB 已实现，未部署/未验收）**。2026-12-07 原始登记（不改代码、不改配置、不启用 `AUTHZ_PEP_MODE`）保留；方案 A 的代码实现与测试见 [b-1-fix-implementation.md](b-1-fix-implementation.md)（本次仍未部署、未改生产配置、未写业务库）。
- 影响面：节点会话发现（DELIV/C2）；`AUTHZ_PEP_MODE=enforce` 时节点轮询 403
- 边界：只读生产证据；不写业务库；不切 `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE`；不把本文当作 C1 B 的阻断结论
- 关联：[C1 授权 B — T0 基线采集](c1-b-t0-baseline-20261207.md) §5 B-1；[C 类 LAB 夹具方案](c1-b-c-traffic-fixture-plan.md)

## 0. 一句话

`GET /api/v1/market/sessions` 的节点轮询在 24h 内产生 **289 条 `DENY / NO_ROLE_ASSIGNMENT`**（自 2026-11-19 累计 **48,325 条 DENY / 269 条 PERMIT**），但同一批请求 **HTTP 200**、返回空列表。原因不是“PDP 允许”，而是：该路由按 **human** 主体登记、节点身份被 legacy 门禁拒绝、PDP 也无节点 policy；`AUTHZ_PEP_MODE` 仍是 **shadow**，拒绝只记录不执行，且 handler 没有 `requireAction('mkt.session.read')` 兜底。**这是授权执行缺口，不是合法放行。** 一旦 `AUTHZ_PEP_MODE=enforce`，节点每 15s 的轮询会变成 403，会话发现/交付链路会断。

## 1. 现象（T0 数据）

观测窗口：`2026-12-06T02:35:13Z → 2026-12-07T02:35:13Z`（C1 B T0 基线）。

| 项 | 观测 |
|---|---|
| 决策 | `DENY / NO_ROLE_ASSIGNMENT` **289**；`PERMIT` **0**（24h） |
| 历史累计 | `mkt.session.read` 自 2026-11-19 起 **DENY 48,325**；`PERMIT 269`，最后 PERMIT `2026-12-04T02:56:33Z` |
| 主体 | `subject=node.win.1`、`subject_kind=node`、`tenant_id=tenant-a` |
| 动作/资源 | `action=mkt.session.read`、`resource=market:*`、`routeId=mkt.session.list` |
| HTTP | `GET /api/v1/market/sessions` **289×200**；响应 `items=[]`（当前无匹配会话） |
| PEP 环境 | `diff=MATCH`、`pepMode=shadow`、`enforced=false`、`legacy={allowed:false, code:ACTION_DENIED, status:403}`、`runtimeActor=null` |
| 逐小时 | `2026-12-07 01:00Z` 148 条、`02:00Z` 141 条（≈240/h，对应节点 15s 轮询） |
| 审计写失败/503 | 0 |

结论：**长期既有状态（自 11-19），不是 T0 回归。** 289 条是线上 1.23h 内的 289 次轮询请求，不是 289 个业务操作；累计 48,325 主要是数周轮询积累。

## 2. 根因（代码事实）

### 2.1 路由按 human 主体登记，节点被 legacy 门禁拒绝

- `governance/src/route-security.ts:528-531`：`mkt.session.list` 声明为 `principal: 'human'`、`caller: 'authenticated'`、`action: 'mkt.session.read'`。
- `governance/src/route-security.ts:828-845`：`checkRouteCaller` 先从 `req.auth` 判定 `human/node/service`；`principal: 'human'` 时节点身份直接得到 `403 ACTION_DENIED`。
- 因此该请求在 legacy 侧是 **DENY**；证据中的 `legacy.allowed=false, code=ACTION_DENIED` 与此一致。

### 2.2 PDP 没有节点 policy，节点主体是 NO_ROLE_ASSIGNMENT

- `governance/src/pdp.ts:483-520`：PDP 的 policy 匹配面是 `principal.roles`；只有带 `runtimeBinding` 的 node/service 才把 `subjectId` / `runtimeIdentity` 加入匹配面。
- 该 GET 使用节点 **mTLS 身份**（`req.auth.nodeId`），没有把 RIT 绑定到该路由；从证据看 `runtimeActor=null` 且 reason 是 `NO_ROLE_ASSIGNMENT`（不是 `NO_MATCHING_POLICY`），说明 `runtimeBinding` 为空、`roles` 为空。
- 结果：`policySubjects.length === 0` → `DENY / NO_ROLE_ASSIGNMENT`；即使有 `runtimeBinding`，当前也没有节点 `mkt.session.read` 的 policy 行。

### 2.3 PEP 在 shadow 只记录，不执行 DENY

- `governance/src/pep.ts:362-390`：`perRoute === 'enforce'` 时才 `denyRoute`；shadow 分支只 `recordRouteDecision`、记录 `pep_shadow_diff`，不改变响应。
- `AUTHZ_PEP_MODE` 未设 → `pepMode()` 默认 `shadow`（`governance/src/pep.ts:73-76`）；因此 289 条 DENY 被写入 `authorization_decisions`，但请求继续进入 handler。

### 2.4 handler 没有 `requireAction`，只做资源门禁

- `governance/src/delivery/session-api.ts:566-612`：`app.get(SESSION_PATHS.base)` 只做身份/租户解析 + `assertResourceGate` + `listSessionsForResource`，**没有调用 `requireAction('mkt.session.read')`**，也没有 `requireHumanActor`。
- 所以 shadow 下 PEP 的 DENY 不会被子处理器二次拦截；`assertResourceGate` 通过后返回 200/items。当前 items 为空是因为没有匹配会话，不是因为“没有权限”。

### 2.5 分类

| 维度 | 结论 |
|---|---|
| 是否 shadow 允许差异 | **不是**。legacy 与 PDP 都是 DENY，`diff=MATCH`；问题是“两个 DENY 都没执行”，不是“PDP 比 legacy 宽松” |
| 是否合法放行 | **不是**。没有任何 `authorization_decisions` 的 PERMIT；200 是执行缺口 |
| 是否 C1 B 回归 | **不是**。自 2026-11-19 长期存在；C1 B 的 `RUNTIME_IDENTITY_MODE` 不改变该路由 |
| 风险级别 | 当前 P1（数据面仍有资源门禁，泄露面受限）；**`AUTHZ_PEP_MODE=enforce` 前升级为 P0**（节点轮询全 403） |

## 3. 影响

### 3.1 当前（shadow）

- 节点会话轮询可 200，但每次写一条 DENY；48,325 条累计 DENY 会**淹没真正的拒绝**，使 C1 B/B 类差异审计和 C 类请求质量分母失真。
- 当前 `items=[]`，没有实际会话泄露；但若存在绑定到该资源的 Session，handler 会在**没有 `mkt.session.read` 授权**的情况下返回列表。资源门禁（node/tenant/attestation/资源归属）仍是一道约束，**不等同于经过批准的 PDP 授权路径**。
- 节点日志/运维会持续看到“PDP 拒绝但 200”，容易被误判为“shadow 放行正常”。

### 3.2 `AUTHZ_PEP_MODE=enforce` 时

- `pepModeForRoute('mkt.session.list')` 返回 `enforce`；PDP DENY → `denyRoute` → **403**。
- 节点 `SESSION_POLL_MS=15000`（`node-agent/node-agent.mjs:209`、`session-client.mjs:416-430`）每 15s 轮询一次 → **≈240 次/h 403**；节点侧 `listPending()` 抛 `SESSION_FETCH_FAILED`，会话发现/装载/Ready 链路中断。
- 即使节点会话交付暂时没有业务 Session，也会形成持续 403 噪音/重试，掩盖真实故障；一旦有交付任务，直接阻断 C1/C2 会话链路。
- 该行为与 C1 B 的 `RUNTIME_IDENTITY_MODE` 无关；它属于 **`AUTHZ_PEP_MODE` 轴**。不要把 B-1 误记成 C1 B 的 P0-4 差异。

## 4. 只读复现

以下查询只读，不产生业务流量。表列名以 T0 证据为准（`decision`/`reason`，不是示例中的 `outcome`/`reason_code`）。

```sql
-- 24h 计数（替换窗口）
SELECT decision, reason, count(*)
FROM authorization_decisions
WHERE action = 'mkt.session.read'
  AND environment->>'routeId' = 'mkt.session.list'
  AND decided_at >= '2026-12-06T02:35:13Z'
  AND decided_at <  '2026-12-07T02:35:13Z'
GROUP BY 1,2
ORDER BY 3 DESC;

-- 累计与最后 PERMIT
SELECT decision, count(*), max(decided_at)
FROM authorization_decisions
WHERE action = 'mkt.session.read'
  AND environment->>'routeId' = 'mkt.session.list'
GROUP BY 1;

-- 样本：主体/资源/环境
SELECT decided_at, subject, subject_kind, resource, decision, reason, environment
FROM authorization_decisions
WHERE environment->>'routeId' = 'mkt.session.list'
ORDER BY decided_at DESC
LIMIT 5;
```

```bash
# 只读：同一窗口的 HTTP 访问日志（生产容器）
docker logs --since 25h deploy-governance-1 2>&1 \
  | grep -E 'GET /api/v1/market/sessions' \
  | awk '{print $9}' | sort | uniq -c
```

复现判据：同一 `requestId` 在 `authorization_decisions` 为 `DENY/NO_ROLE_ASSIGNMENT`，HTTP 日志为 200；`environment.enforced=false`。**不要在生产制造额外请求来“复现”。**

## 5. 修复选项

> 本任务**不实施**任何选项；以下是供 Architect/SEC/Manager 决策的候选。所有选项都需要独立 Task Order、代码评审、测试与变更审批。

| 选项 | 做法 | 优点 | 风险/代价 | 建议 |
|---|---|---|---|---|
| **A. 专用节点会话路由（推荐）** | 新增 `GET /api/v1/nodes/:nodeId/sessions`（或 `/api/v1/runtime/instances/:instanceId/sessions`），`principal: 'node'`、`action: 'mkt.session.read'`、resolver 绑定 node/resource；node-agent 切换到新路径；保留 human 的 `/market/sessions` 不变 | 身份/授权模型正确；最小权限；审计 actor 清晰；enforce 可放行；不动 human 路由 | 需改 route registry/handler/node 包/契约；节点版本切换窗口；无 DB 迁移 | **目标方案** |
| **B. 放宽现有路由主体 + 节点 policy** | 将 `mkt.session.list` 改为 `principal: 'human-or-node'`（或新增同 path 的节点 entry）；handler 加 `requireAction('mkt.session.read')`；为 `node.win.1`（或 `runtime:node:node.win.1`）加最小 policy：resource 限定 `market-session:*`/资源绑定、action `mkt.session.read` | 改动相对小；复用现有路径；policy 可见 | 破坏“human 路由不接受 node”的既有边界，需 SEC 评审；policy 容易写成过宽 `market:*`；仍要处理 legacy/actor | **仅作 A 无法及时交付时的短期方案** |
| **C. 停用节点 DELIV 轮询（止血）** | 节点侧 `SESSION_PROTOCOL_ENABLED=false`（默认即 false）或移除 `SESSION_RESOURCE_ID`；停止 15s 轮询 | 立即消除 48k DENY/未来 403；零代码 | 会话交付暂停；不是修复；需业务确认可停 | **enforce 临近且交付可暂停时的止血** |
| **D. 路由 enforce 排除/白名单** | `AUTHZ_PEP_SHADOW_ROUTES=mkt.session.list`（或 enforce 白名单排除） | 快速避免 403 | 该路由继续不执行授权，200 缺口仍在；只是延迟问题；必须带到期时间与书面例外 | **不推荐；最多限时例外** |
| **E. 立即加 `requireAction` 让请求 403** | handler 增加 `requireAction('mkt.session.read')`，不做节点 policy | 立刻暴露/阻断未授权路径 | 节点轮询立即 403，交付中断；等于用故障换可见性 | **仅在交付已停时考虑** |

**推荐路线**：A 作为目标（独立立项、独立 Task Order）；若 enforce 时间早于 A，则先 C 止血，再 A；B 只在 A 无法及时交付且 SEC 接受边界变更时使用；D 只能作为有到期时间的例外，不能算修复；E 不作为常规方案。

### 5.1 选项 A 的最小设计要点

1. 路由：`GET /api/v1/nodes/:nodeId/sessions`（或等价的 runtime 路径）；`principal: 'node'`；`caller: 'authenticated'`；`action: 'mkt.session.read'`（复用已注册 Action，不新增 SEC Action 批次）。
2. 身份：mTLS 节点证书 → `nodeId`；**必须**校验 `nodeId` 与路径/资源归属一致；RIT 可选但建议绑定（至少 mTLS + 资源门禁）。
3. 资源：resolver 解析到 `dshres.<tenant>.<node>.<instance>`；handler 只返回该 `resource_id`、该 tenant、未过期、`MANIFEST_READY/LOADING/LOAD_FAILED` 的 Session。
4. 授权：PDP 仍需显式 allow（节点主体 / `mkt.session.read` / 资源范围）；无 policy 默认 DENY。**不要**用 builtin 给所有节点隐式放行。
5. 审计：`authorization_decisions` 的 `subject_kind=node`、`runtimeActor` 六字段；`requestId` 可 join；`environment.routeId` 指向新路由。
6. 兼容：human `/api/v1/market/sessions` 完全不变；node-agent 按版本切换；旧节点包在切换期仍走旧路径时，需明确其 shadow/enforce 行为（建议 enforce 前完成节点升级）。
7. 测试：route registry/PDP/资源绑定/跨租户/错资源/无 policy/撤销/过期；node-agent `listPending()` 路径与错误语义；回归 human 列表/详情/ready/lease。

### 5.2 选项 B 的最小约束（若采用）

- `principal: 'human-or-node'` 仅在**该路由**生效；handler 必须补 `requireAction('mkt.session.read')`，不能只依赖 PEP。
- policy 只能指向节点主体 + 具体资源/动作；禁止 `resource='market:*'` 的宽放行；data_scope 明确。
- `runtimeActor` 必须非空（RIT 或至少节点审计 actor），否则审计仍不可归属。
- SEC 必须书面接受“human 路由接受 node”的边界变化；QA 必须做跨租户/错资源负向。

## 6. 验收标准（修复后）

### 6.1 Shadow（LAB/生产只读窗口）

| # | 标准 | 证据 |
|---|---|---|
| B1-1 | 合法节点会话轮询 → PDP **PERMIT**；`legacy.allowed=true`；`diff=MATCH` | `authorization_decisions` 样本 |
| B1-2 | 24h 内该路由 `DENY=0`（除明确负向用例）；无未解释 403 | 计数 SQL |
| B1-3 | HTTP 200 且只返回绑定到该节点/租户/资源的 Session；无跨租户/错资源 | 响应 + SQL |
| B1-4 | `environment.runtimeActor` 六字段非空；`requestId` 可 join | 决策行 |
| B1-5 | human `GET /market/sessions` 行为不变（200/空列表/权限） | 回归 |
| B1-6 | 节点无 403 轮询风暴；`listPending()` 正常；无重试放大 | 节点日志 |

### 6.2 Enforce（仅 LAB；生产需单独授权）

| # | 标准 | 证据 |
|---|---|---|
| B1-7 | 合法节点轮询 200；`enforced=true`；PDP PERMIT | 响应 + 决策 |
| B1-8 | 错 nodeId/错资源/错租户/无 policy → 403/404，且不泄露其他 Session | 负向用例 |
| B1-9 | 无 `AUTHZ_PEP_MODE` 全局切换副作用；human 路由/其他路由不受影响 | 回归矩阵 |
| B1-10 | 审计每请求一行；无 5xx；无审计写失败 | 计数/日志 |
| B1-11 | 回滚：撤销新路由/节点切换，恢复旧行为；无 DB 迁移残留 | 回滚记录 |

### 6.3 非目标

- 不在本卡内启用生产 `AUTHZ_PEP_MODE=enforce`；不在生产制造请求复现；不删除 48k 审计行（保留证据，可按保留策略归档）。
- 不用“加一条 `market:*` allow”作为验收；不以 200 空列表作为“已修复”。

## 7. 与 C1 B / C 类的边界

| 维度 | C1 B | B-1 |
|---|---|---|
| 开关 | `RUNTIME_IDENTITY_MODE`（shadow → enforce） | `AUTHZ_PEP_MODE`（shadow → enforce；当前未设=shadow） |
| 作用 | 运行侧端点（心跳、网关 MCP、ERP MCP、resolve、知识检索）的 RIT 身份/受众/scope | 路由级 PDP（含 human 路由与节点主体） |
| 关系 | **不互相修复**：切 C1 B 不改变 B-1；修 B-1 不要求 C1 B | **独立立项**；B-1 的 48k DENY 不是 C1 B 的 B 类差异，不应计入 C1 B 的 P0-4 |
| 对 C 类夹具 | C 类需要节点会话发现；shadow 下可 200，但带 DENY 噪音 | `AUTHZ_PEP_MODE=enforce` 时 B-1 会让夹具的节点轮询 403；**夹具默认 shadow；enforce 前先修 B-1 或明确阻断** |
| 签核 | C1 B 的 C 类当前 N/A，不得当 PASS | B-1 未修复前，不建议启用 `AUTHZ_PEP_MODE=enforce` |

**明确结论**：
1. B-1 不是 C1 B 的阻断项（C1 B 的 A/B/D 可独立观测），但 B-1 是 **`AUTHZ_PEP_MODE=enforce` 的前置阻断**，也是 C 类夹具在 enforce 模式下的阻断。
2. 不得把 B-1 的 289/48,325 条 DENY 写成“C1 B shadow 差异”或“C1 B 回归”；它是独立的长期执行缺口。
3. 不得以“当前 GET 200 空列表”证明 B-1 已修复；必须看到合法节点 PERMIT + 资源范围 + 审计 actor。

## 8. 当前状态与下一步

> **2026-12-08 更新（LAB 实现，未部署）**：采用方案 A —— 新增 `GET /api/v1/nodes/:nodeId/sessions`
> （`principal: node`、`action: mkt.session.read`），handler 内执行 PDP 显式 allow 后才进入资源门禁；
> `pdp.ts` 允许 DB policy 指向 node 主体（仍需显式 allow）；节点侧 `SESSION_PENDING_ROUTE=nodes` 可选切换。
> 实现、测试（LAB 9/9 新用例 + 90/90、81/81 目标回归 + tsc 0）与部署前置见
> [b-1-fix-implementation.md](b-1-fix-implementation.md)。**仍未部署、未启用 `AUTHZ_PEP_MODE`、未写库；
> B1-4（`runtimeActor` 六字段）未达成（纯 mTLS 无 RIT）。**

- **状态（2026-12-07 原始登记）：OPEN / NOT FIXED。** 当时未改任何代码、未改 `.env.prod`/compose、未启用 `AUTHZ_PEP_MODE`/`RUNTIME_IDENTITY_MODE`、未写业务库；2026-12-08 的 LAB 实现见本节顶部与 [b-1-fix-implementation.md](b-1-fix-implementation.md)。
- 责任建议：Architect 设计路由/身份模型；SEC 评审 `human-or-node` 或新路由边界；Ops 负责节点切换/回滚；QA 独立验收；Manager 排期与变更单；Human 批准生产变更。
- 下一步（按顺序）：
  1. Architect 选 A（推荐）或 B，出契约/Task Order；
  2. SEC 对主体/资源/审计边界出书面结论；
  3. LAB 实现 + 正/负向测试（含跨租户/错资源/撤销）；
  4. 节点包切换与回滚演练；
  5. 生产变更单（若获批）；**在此之前不启用 `AUTHZ_PEP_MODE=enforce`**；
  6. 观察 24h：该路由 DENY=0（除负向）、PERMIT 可解释、无 403 风暴；
  7. 关闭 B-1，更新 C1 B 的 B 类差异台账（移除“待定性”，注明独立修复）。
- 若 `AUTHZ_PEP_MODE=enforce` 被其他人提前启用：立即按 C（停节点 DELIV 轮询）止血，并通知 Manager/SEC；不要用 D 长期绕过。

## 9. 明确未做 / 限制

- 未复现生产请求（只用 T0 既有证据与只读 SQL/日志）。
- 未修改代码、未新增 policy、未删除审计、未改配置。
- 未验证其他节点/租户；本文只针对 `node.win.1`/`tenant-a` 的 T0 观测。
- 修复选项为方案，不是已批准设计；具体路径/字段由 Architect 冻结。
- 48,325 为 T0 采集时累计值；后续会随轮询继续增长，引用时以采集时刻为准。

## 10. 参考

- [C1 授权 B — T0 基线采集](c1-b-t0-baseline-20261207.md) §4.1、§5 B-1、§6
- [C1 授权 B：24h Shadow 观测指标与 Enforce 签核清单](c1-b-shadow-observation-signoff.md)
- [C 类请求质量 LAB 夹具与受控测试方案](c1-b-c-traffic-fixture-plan.md)
- `governance/src/route-security.ts:528-531`、`:828-845`
- `governance/src/pdp.ts:483-520`
- `governance/src/pep.ts:73-86`、`:362-390`
- `governance/src/delivery/session-api.ts:566-612`
- `node-agent/node-agent.mjs:208-209`、`:2196-2199`
- `node-agent/session-client.mjs:416-430`

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-07 | 初版：现象/根因/影响/修复选项/验收/C1 B 边界；只读，不改代码，不启用 `AUTHZ_PEP_MODE` |
| 2026-12-08 | 方案 A 在 LAB 实现（专用节点发现路由 + handler 级 `mkt.session.read` + node policy 主体 + 节点侧可选切换），见 [b-1-fix-implementation.md](b-1-fix-implementation.md)；未部署、未启用 enforce；B1-4 未达成 |
