# M4-11：`N6` 隔离 LAB 受控重放测试脚手架与真实产品契约（零生产后门）

| 项 | 内容 |
|---|---|
| 任务项 | `M4-11`（`N6-node-cached-old-allow-replay` + `N6-old-epoch-decision-409`） |
| 基线 Commit | `9612dec37de5c5f77e598af7da846404f7e551a5` |
| 脚手架路径 | `deploy/lab/n6-isolated-lab-replay.mjs`（零依赖纯 Node ESM） |
| 离线单测路径 | `governance/test/m4-11-n6-isolated-lab-replay.test.mjs` |
| 生产运行时改动 | **0 字节**（严禁任何 `ENABLE_TEST_REPLAY` 或测试旁路后门） |
| 隔离 LAB 实跑状态 | **NOT RUN**（待 `17:50:25 CST` 后统一候选镜像隔离 LAB 窗口实跑） |

## 1. 精确 `9612dec3` 真实产品代码契约锚点（`file:line`）

| 能力 / 行为 | 真实产品位置 | 精确行为与 HTTP / 错误码契约 |
|---|---|---|
| Grant 撤权并递增 `revocation_epoch` | `governance/src/market/grant-api.ts:251-268`<br>`governance/src/market/grant.ts:1314-1375` | `POST /api/v1/market/agent-grants/:grantId/revoke`：仅当 DB `row.status === 'ACTIVE'` 时 CAS 转为 `REVOKED` 且 `revocation_epoch = revocation_epoch + 1`。注意 `grant.ts:1330-1335` 仅拒 `row.status === 'EXPIRED'`，因此 DB 仍为 `ACTIVE` 但已过 `expires_at` 的 Grant 仍可走真实 `revokeGrant` 合法递增 `revocation_epoch` |
| Grant 到期投影（未改 `revocation_epoch`） | `governance/src/grant-authority.ts:288-355` | `projectAuthoritativeGrant`：当 `status === 'ACTIVE'` 且 `expires_at <= now()` 时派生 `effectiveStatus = 'EXPIRED'`，但保持原 `revocationEpoch = E`；PDP 产出真实 `DENY`（`reasonCode = 'GRANT_EXPIRED'`、`policyId = 'pol.grant.expired.stop'`、`revocationEpoch = E`） |
| PDP + 决策缓存撤权隔离 | `governance/src/pdp.ts:151,483`<br>`governance/src/decision-cache.ts:127-160` | 每次工具门调用强制读取权威 `market_grant` 并将 `revocationEpoch`/`status` 纳入缓存键；撤权后旧缓存 `ALLOW/PERMIT` 自动失配，必须重算产出新 `DENY` |
| QMS / ERP MCP 工具门拒绝 | `governance/src/integrations/qms-mcp-server.ts:429-504`<br>`governance/src/integrations/erp-mcp-server.ts:230-325` | 拒绝执行工具并向 `authorization_decisions` 写入新 `DENY` 行（JSON-RPC MCP 响应体 `result.isError = true`，QMS 为 `error.code = 'TOOL_DENIED'` / ERP 为 `error.code = 'ERP_TOOL_DENIED'`，`details.reasonCode = 'GRANT_REVOKED' \| 'GRANT_EXPIRED'`，`details.authorizationDecisionId`） |
| Session Decision 消费路由（旧 ALLOW 拒绝 + 旧 epoch 409） | `governance/src/delivery/session-api.ts:1098-1152`<br>`governance/src/delivery/session-grant-decision.ts:510-519,624-634` | `POST /api/v1/market/sessions/:sessionId/authorization-decision`：<br>1) 收到旧 `PERMIT/ALLOW` `decisionId` → `applied: false, action: 'DECISION_NOT_DENY', skipCode: 'DECISION_EFFECT_NOT_DENY'`；<br>2) 收到旧 epoch STOP `DENY`（`currentGrantRevocationEpoch > decisionRevocationEpoch`）→ **HTTP `409` `AUTHORIZATION_DECISION_EPOCH_STALE`**（在步骤 5 即拦截，早于步骤 7 会话状态变更） |
| TaskRun Decision 消费路由（旧 ALLOW 拒绝 + 在途旧 epoch 409） | `governance/src/fleet-v1.ts:1525-1551`<br>`governance/src/task-run-revocation.ts:284-286,360-398` | `POST /api/v1/task-runs/:id/authorization-decision`（请求体仅 `{ decisionId }`，不接受客户端自报 `revocationEpoch`）：<br>1) 旧 `PERMIT/ALLOW` → `applied: false, action: 'DECISION_NOT_DENY'`；<br>2) 目标 `task_run` 处于在途状态（`RUNNING`/`DISPATCHING`/`AWAITING_REVIEW`）且 `currentGrant.revocationEpoch !== evidence.revocationEpoch` → **HTTP `409` `AUTHORIZATION_DECISION_EPOCH_STALE`**，事务回滚、`task_run` 状态不变 |
| 对比路径：`runtime/resolve` 旧 epoch / 撤权 | `governance/src/delivery/runtime-resolve.ts:757-763,811-817,905-910` | `POST /api/v1/runtime/resolve` 对 `revocationEpoch` 落后返回 **HTTP `403` `RT_REVOCATION_EPOCH_STALE`**，对已撤权 Grant 返回 **HTTP `403` `GRANT_REVOKED`**（非 `409`，特此区分防混淆） |

## 2. 两项 N6 受控重放演练流程（100% 真实产品路径，零伪造）

### 2.1 `N6-node-cached-old-allow-replay`
- **诚实声明**：`node-agent` 本身**无本地 Decision 缓存**（`nodeAgentCache: false`）；缓存的旧 `ALLOW/PERMIT` 由测试脚手架 `IsolatedLabAllowCache` 独立持有与重放。
- **步骤**：
  1. 在有效 Grant（`ACTIVE`、`revocation_epoch = E`）下调用真实受保护工具端点，获取真实 `PERMIT` Decision 并缓存于测试脚手架；
  2. 调用真实 `POST /api/v1/market/agent-grants/:grantId/revoke` 将 Grant 吊销并递增 `revocation_epoch: E → E+1`；
  3. 脚手架携带缓存旧 `ALLOW` 引用受控重放至真实受保护端点（ERP/QMS MCP 工具门 + 可选 `POST /api/v1/runtime/resolve`）及 Decision 消费端点（`POST /api/v1/market/sessions/:sessionId/authorization-decision`）；
  4. **硬断言**：工具执行增量 `= 0`、工具门/受保护端点 fail-closed 拒绝（`TOOL_DENIED` + `GRANT_REVOKED` / `runtime/resolve` HTTP `403`）、`authorization_decisions` 新增真实 `DENY` 行、历史 `PERMIT` 行完整保留、消费端点返回 `applied: false, action: 'DECISION_NOT_DENY'`。

### 2.2 `N6-old-epoch-decision-409`
- **严禁伪造 409 / 严禁直写 SQL 造 Decision / 严禁手改 `revocation_epoch`**；全部通过 `9612dec3` 真实 API 构造：
  1. 隔离 LAB 预置短有效期 Grant `G`（`status = 'ACTIVE'`、`revocation_epoch = E`，`expires_at` 置于短窗口后），绑定探测会话 `S_probe` 与在途 `RUNNING` `task_run` `T_inflight`；
  2. `now < expires_at` 时调用真实工具门捕获真实 `PERMIT` Decision `D_old_permit`（epoch `E`）；
  3. 等待自然越过 `expires_at`（DB `market_grant.status` 仍为 `'ACTIVE'`，`revocation_epoch` 仍为 `E`），在 `S_probe` 调用真实工具门 → 真实 PDP 产出并落库真实 `GRANT_EXPIRED` STOP `DENY` `D_old_epoch_deny`（`pol.grant.expired.stop`、`revocationEpoch = E`），`T_inflight` 仍保持 `RUNNING`；
  4. 调用真实 `POST /api/v1/market/agent-grants/:grantId/revoke` → `grant.ts:1314-1375` 合法将 `ACTIVE → REVOKED` 且递增 **`revocation_epoch: E → E+1`**；
  5. 重放真实旧 epoch `D_old_epoch_deny`（epoch `E`）至：
     - `POST /api/v1/market/sessions/:S_probe/authorization-decision` → 真实 **HTTP `409` `AUTHORIZATION_DECISION_EPOCH_STALE`**；
     - `POST /api/v1/task-runs/:T_inflight/authorization-decision` → 真实 **HTTP `409` `AUTHORIZATION_DECISION_EPOCH_STALE`**；
  6. **硬断言**：两处均返回 `409 AUTHORIZATION_DECISION_EPOCH_STALE`、`T_inflight` 状态保持 `RUNNING` 未被改写、`D_old_permit` 在 `authorization_decisions` 中完整保留。

## 3. 双模式调用与安全护栏

### 3.1 离线自测模式（零 SSH / 零外网 / 零触生产）
```bash
node deploy/lab/n6-isolated-lab-replay.mjs --mode offline-selftest
cd governance && node --import tsx --test test/m4-11-n6-isolated-lab-replay.test.mjs
```
输出 `executionLabel: "OFFLINE_SELFTEST"`、`liveLabExecuted: false`，明确区分离线自测与隔离 LAB 实跑。

### 3.2 隔离 LAB 实跑模式（供包 2 统一候选镜像 LAB 窗口调用）
```bash
node deploy/lab/n6-isolated-lab-replay.mjs \
  --mode live-lab \
  --lab-base-url http://127.0.0.1:<isolated-lab-port> \
  --config <isolated-lab-n6-config.json> \
  --i-understand-isolated-lab-only \
  --out <evidence-n6.json>
```
**内置强制护栏**：
- `--lab-base-url` 仅接受字面量 `127.0.0.1` loopback 且必须显式指定 `1024..65535` 端口；
- 严禁生产端口 `4433`（及 `443`/`80`/`5432`）、严禁非 loopback（如 `10.0.6.185`、`node.win.1`、`localhost`、外网域名）、严禁 URL 内嵌凭据；
- 必须显式传入 `--i-understand-isolated-lab-only` 才会发出任何 HTTP 请求；
- JSON 证据自动脱敏（JWT / RIT / PEM / 敏感头字段均置 `[REDACTED]`），输出确定性 `executionLabel: "LIVE_ISOLATED_LAB"`、两项用例精确状态码/错误码/`decisionId`/审计计数与 `allPassed`。
