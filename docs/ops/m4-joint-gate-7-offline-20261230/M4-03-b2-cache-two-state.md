# M4-03：B1/B2 矩阵 — B2 缓存两态与路由 PEP 缓存失效专项（E0 纯离线闭环）

## 1. 原盘点条款
- **来源**：`01-M4-JOINT-GATE-RECONCILIATION-READONLY.md` §1 `M4-03`、§2.1 `B2-1..B2-4`；`docs/ops/m4-b1b2-matrix-20261225.md` §3、§5。
- **原缺口**：M4-B2 要求在 `AUTHZ_DECISION_CACHE_MODE=off` 与默认 `on` 两态下，证明 ERP/QMS 工具门每次不同 `requestId` 新调用均重新 PDP 求值（无 `cacheHit`/`cacheKey`）、同 `requestId` 幂等重放走 `ON CONFLICT DO NOTHING`（`inserted=false`，不新增行、不改旧行）；并单独专项验证路由 PEP R0/R1 只读短 TTL 缓存及 `policyVersion`/`policyDigest`、Grant 撤权/epoch、TTL、`invalidate*` 失效。

## 2. 本次工程与测试产出
- 新增离线测试套件：`governance/test/m4-03-b2-cache-two-state.test.mjs`（4 组端到端用例，覆盖真实 `pdp.ts` / `pep.ts` / `decision-cache.ts` / `qms-mcp-http.ts` / `erp-mcp-http.ts` / `erp-decisions.ts` / `tool-invocation.ts`）：
  1. **动作注册表防误缓**：断言 `erp.tool.invoke`、`qms.tool.invoke` 不在 canonical Action 注册表，`isCacheableDecision(...) === false`。
  2. **B2-1 工具门两态（`off` 与默认 `on`）双抽样**：
     - QMS 工具（`qms.search_quality_records`）：在 `off` 与默认 `on` 各执行 **2 次不同 `requestId` 新调用**（每次断言 `policyMatchReads +1`、`grantReads +1`、`decisions +1`、互异 `ad_tool_*` 与 `dec_*`、`cacheHit/cacheKey` 均为 `undefined`）+ **1 次同 `requestId` 幂等重放**（断言 `inserted=false`、行数不变、历史 `pdpDecisionId` 未被改写）。
     - ERP 工具（`erp.query_work_order`）：在 `off` 与默认 `on` 各执行 **2 次不同 `requestId` 新调用**（同上断言 + `erp_audit_event` 哈希链 `verifyChain().valid === true` 且 `decision_id` 与每次新 `dec_*` 一一对齐）+ **1 次同 `requestId` 幂等重放**（`inserted=false`、历史行不变）。
  3. **B2-2 / B2-3 / B2-4 路由 PEP 缓存两态与失效专项**：
     - `off` 态：R1 读路由 `GET /roles/alice` 连续 2 次均 `cacheHit=false`、`cacheKey=null`、`policyMatchQueries=2`；
     - 默认 `on` 态（带 Grant 绑定）：第 1 次 miss，第 2 次命中（`cacheHit=true`、同 `cacheKey`、重签互异 `decisionId`、跳过 DB `policy` 匹配但仍读策略快照与权威 `market_grant`）；
     - 失效覆盖：`policyVersion`/`policyDigest` 变更自然 miss → `invalidateGrant(grantId, tenantId)` 立即清除 → Grant 撤销 + `revocationEpoch` `1→2` 经权威重读直接发新 DENY（`GRANT_REVOKED` / `pol.grant.revoked.stop` / `cacheKey=null`，旧 ALLOW 绝不重放）→ TTL 到期 miss → `invalidateSubject` / `invalidateTenant` / `invalidateAll` 立即失效；
     - B2-3 永不缓存边界：R3（`kcx.knowledgeraw.read`）、DENY、列表/通配（`user:*`）均 `cacheKey=null`。

## 3. 执行命令与验证结果
- `cd governance && node --import tsx --test test/m4-03-b2-cache-two-state.test.mjs test/decision-cache.test.mjs`
- 结果：**14/14 PASS**（`m4-03-b2-cache-two-state.test.mjs` 4/4 + `decision-cache.test.mjs` 10/10，0 fail；详细日志见仓外证据目录 `logs/m4-03-tests.log`）。

## 4. 证据等级、未覆盖边界与残余事项
- **证据等级**：**E0**（进程内 fake DB + Fastify `inject` + 进程内 Ed25519 测试密钥 + mock adapter）。
- **未覆盖边界**：
  - 未连接真实 PostgreSQL 16 / Docker / 真实 QMS MySQL / 真实 ERP Oracle（不称 LAB 实测或 E2 验收）；
  - 多副本部署下进程内 `DecisionCache` 在 TTL 内（默认 ≤5s、硬上限 30s）存在跨副本短暂滞后（除非广播主体/租户/Grant 失效事件），该架构语义如实披露、未改变；
  - `N6-node-cached-old-allow-replay` 仍属 `[3]` Owner-accepted NOT RUN（M4-11）。
- **验收标准**：上述两态单测与既有 `decision-cache.test.mjs` 在本地与 GitHub CI 全绿，断言未削弱，明确标注 E0 范围。
