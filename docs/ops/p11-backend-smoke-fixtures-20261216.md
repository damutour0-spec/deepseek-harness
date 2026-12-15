# P11 139 联调：B 线夹具字段说明（Owner A 方案，2026-12-16）

- Owner 决定：139 = **UI-B human admin 真实 E2E + UI-A 节点 mTLS API smoke**；UI-A human E2E **BLOCKED**（等 P11-B-HUMAN-READ）；**不用 AUTH_DISABLED 作 139 验收**
- 环境：lab/integration；禁止生产
- 配套：A/C `p11-backend-smoke-plan-20261216.md`、`p11-ui-dto-consumption-20261215.md`
- 以**真实 DTO**为准；本文字段来自当前主线代码（`session-api.ts` / `session-observability.ts`）

## 1. UI-A 交付会话
### 身份
- `GET /api/v1/market/sessions`：**仅 node/service**；human 返回 403 `NODE_IDENTITY_REQUIRED`
- 因此 UI-A 的 139 联调用 **node.win.1 mTLS**（API smoke）；**human 浏览器 E2E BLOCKED**
- `GET /api/v1/market/sessions/:id/manifest` 有 humanRead 分支（需 `mkt.session.read` action），但 list 仍阻断 human 页面
- **manifest 只读副作用**：非 humanRead 调用 `GET .../manifest` 时，若会话状态为 `MANIFEST_READY`，会把状态置为 `LOADING`（`markSessionLoading`）。因此：
  - node mTLS manifest smoke **只用非 `MANIFEST_READY` 的夹具**（如 READY/DEGRADED/LOAD_FAILED/无报告）
  - F3 `MANIFEST_READY` 的 manifest 渲染走 humanRead（若账号有 `mkt.session.read`）或组件/单测；否则 **NOT RUN**
- `GET /api/v1/market/dsh/resources` 身份按现有实现/夹具确认

### 真实 DTO（关键）
- 列表 items（`manifestSummary` + resourceId）：
```json
{ "items": [{ "sessionId": "ses.…", "status": "READY", "tenantId": "tenant-a", "manifestRef": "/api/v1/market/sessions/ses.…/manifest", "expiresAt": "…", "resourceId": "dshres.tenant-a.node.win.1.dsh.win.1" }], "nextCursor": null }
```
- Manifest 响应：
```json
{
  "manifest": { "…": "完整签名 Manifest" },
  "session": {
    "sessionId": "ses.…", "tenantId": "tenant-a", "status": "READY",
    "sessionManifestDigest": "sha256:…", "revocationEpoch": 2, "manifestStatus": "…",
    "lease": { "leaseId": "…", "nonce": "MUST_NOT_RENDER", "sequence": 1, "status": "ACTIVE", "issuedAt": "…", "expiresAt": "…", "renewAfter": "…", "leaseGeneration": 1 },
    "grant": { "grantId": "…", "status": "ACTIVE", "expiresAt": "…" },
    "resource": { "…": "资源快照（含 attestation 字段）" }
  },
  "lease": { "leaseId": "…", "nonce": "MUST_NOT_RENDER", "…": "…" },
  "serverTime": "…"
}
```
> 之前样例把 `digest/status/lease` 放顶层；**已更正为上述真实形状**（顶层 `manifest` + `session` + `lease`）。

### UI-A 断言
- 只读；无创建/装载/终止按钮
- **lease.nonce 不出现在 DOM/证据**（顶层与 session.lease 两处）
- 列表/摘要 DTO **无** `assignmentId`/`buildArtifactId`/failure reason → UI 显示「未记录」，不得推断；单测不得 mock 真实 DTO 不返回的字段
- `session.resource`/资源列表已有 attestation 字段 → UI 应消费（若产品展示）；不得说 DTO 缺
- 失败原因：列表/Manifest 无顶层 failure reason → 「未记录」；若产品必须展示，另开契约变更

## 2. UI-B 会话可观测性（human admin）
### DTO（真实）
- `GET /api/v1/tenants/:tenantId/sessions` 与 `/:sessionId`（**human-only**；node/service 被拒）
- 已消费：`node.assignment.assignmentId`、artifact/release 字段、`skillLoad.failures/degraded/errorCode`、`loadReport/loaded`
- attestation 仅有 `attestationDigest`；无 state/expiry/valid → 「未记录」，不推断
- 无顶层 failure reason 需求：`skillLoad.failures/degraded/errorCode` 足够（140 已定）

### 断言
- Ready 绿色仅由 `loaded` 支撑；`status=READY` 无 loaded → 「未记录」
- 不显示 lease nonce
- 403/404/空态正常
- E2E：human admin 登录控制台 → 运行中心 → 会话可观测性

## 3. 夹具需求（Owner/环境 owner）
| # | 夹具 | 用途 |
|---|---|---|
| F1 | ACTIVE Grant + Assignment + READY Session + loaded | UI-B 正向；UI-A API smoke |
| F2 | LOAD_FAILED（failures 有内容） | 失败原因 |
| F3 | DEGRADED_READY（degraded 有内容） | 降级 |
| F4 | Assignment 存在但无 loadReport | 「未记录」/不伪造 Ready |
| F5 | 空/403/404 | 空/权限/错误态 |
| F6 | 跨租户 resource/session | 403/404 |
| F7 | 过期 attestation | P1 字段上线后；否则 NOT RUN |

## 4. 139 执行范围
1. **UI-B**：human admin 真实后端 E2E（lab）
2. **UI-A**：node mTLS API smoke：
   - 列表/资源只读（F3/F4 等）
   - manifest：仅非 `MANIFEST_READY` 夹具（不产生 LOADING 副作用）；F3 manifest 走 humanRead 或标 NOT RUN
   - human 页面 E2E **BLOCKED**
3. **不**用 AUTH_DISABLED 作验收；如需渲染 smoke 必须单列且不算 E2E
4. 证据标 BLOCKED/NOT RUN；不伪造 PASS

## 5. 后续
- B 线另开 **P11-B-HUMAN-READ**：解决 `GET /market/sessions` human 403 / route-security 与 handler 口径；完成后 UI-A human E2E 再补
- 140：attestation health P1（B 线契约）；其余已收口
- P11 整体仍 **CONDITIONAL ACCEPT**；不因 139 部分通过而闭合
