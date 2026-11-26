# P1-19 节点 Runtime Identity Token（RIT）客户端接入

- 状态：**代码/测试/文档完成；真实节点 RIT 联调 NOT RUN**（需 Manager/节点窗口）
- 日期：2026-11-26
- 分支：`feat/eaagp001-ontology-skill`（P1-19 提交，见任务完成报告）
- 关联：P1-7 [`p1-7-runtime-identity-runbook.md`](./p1-7-runtime-identity-runbook.md)、
  [`docs/contracts/phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md)、
  ADR-0018、P1-16 [`p1-tool-qms-runbook.md`](./p1-tool-qms-runbook.md)

> 一句话：节点用**已 enrolled 的 mTLS 证书**换取短期、可撤销、绑定 `nodeId/resourceId/scope` 的 RIT，
> 在内存缓存并在到期前续期；`RUNTIME_IDENTITY_ENABLED=true` 时 ERP/QMS/gateway 三个 Bearer 槽位
> 统一使用 RIT，legacy JWT 回退默认关闭（fail-closed）。

---

## 1. 调查结论：P1-7 签发端点接受节点 mTLS（无需治理侧改动）

| 问题 | 结论 | 证据 |
|---|---|---|
| `POST /api/v1/runtime/identity/token` 是否接受节点 mTLS？ | **接受**。mTLS 客户端证书指纹（直连 socket `getPeerCertificate` 或 Caddy 转发的 `X-Client-Cert-Fingerprint`）映射到 `node.certificate_fingerprint` + `enrollment_status='enrolled'` 的行后，注入 `req.auth.nodeId`；`resolveIssuer` 据此按 `kind=node` 签发 | `governance/src/index.ts:121-140`；`governance/src/tls.ts:17-44`；`governance/src/runtime-identity/routes.ts:109-140` |
| 需要 scope/claims 什么？ | `requestedScope` 非空且 ⊆ `RUNTIME_IDENTITY_REGISTERED_SCOPES`（未配置时=P1 允许集）；`resourceId` 必填；`nodeId` 只作选择器（必须等于证书身份或省略）；TTL 1..3600s（默认 300）；签发写 `runtime_audit_event`，审计失败 503 不返回 token | `governance/src/runtime-identity/authority.ts:141-252`；`claims.ts:24-58` |
| 是否接受 human/admin JWT？ | **默认不接受**（403 `RUNTIME_IDENTITY_NOT_NODE`）；仅 `AUTH_DISABLED=true` 或显式 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=true` 的 break-glass | `routes.ts:133-139` |
| 需要 enrollment token 换 RIT 吗？ | **不需要**。mTLS 证书就是 enrollment 身份；enrollment token 只用于首次 `POST /nodes` 注册 | `index.ts:136-140`；`fleet-auth.ts` |
| 现有 mTLS 传输可复用吗？ | **可以**。`node-agent/transport.mjs` 的 `nodeMtlsOptions()`/`transportRequest()` 已支持 `MTLS_CLIENT_CERT_FILE/KEY/CA`，node-agent 与 resident 均已在用 | `node-agent/transport.mjs:5-53` |
| 需要改 `index.ts`/`v1.ts` 吗？ | **不需要**。本卡未修改治理侧任何文件 | `git show --stat` |

运行侧消费约束（决定了节点必须带 RIT 的位置）：

- `POST /api/v1/nodes/:id/heartbeat`、`POST /api/v1/runtime-instances/:id/heartbeat`：
  `authorizeRuntimeOperation(..., requireIdentity: true)`；`RUNTIME_IDENTITY_MODE=enforce` 下无 RIT → 401
  `RUNTIME_IDENTITY_REQUIRED`（`governance/src/fleet-v1.ts:565-615`、`657-680`）。
- ERP MCP `tools/call` 需要 `erp.tool.invoke`，QMS `tools/call` 需要 `qms.tool.invoke`
  （`integrations/erp-mcp-http.ts:312`、`integrations/qms-mcp-http.ts:500`）；
  `/gateway/mcp/check` 接受 `erp.tool.invoke|qms.tool.invoke|knowledge.retrieve|context.resolve` 任一
  （`gateway.ts:678`）。
- human/admin JWT 在 `RUNTIME_IDENTITY_LEGACY_JWT=deny`（默认）下 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`。

---

## 2. 客户端设计（`node-agent/rit.mjs`）

| 能力 | 实现 |
|---|---|
| 获取 | `createRitTokenFetcher({url, request})` → `POST <CONTROL_PLANE>/api/v1/runtime/identity/token`（复用 mTLS `transportRequest`）；非 2xx 只提取 `error.code`/HTTP 状态，不记录响应体 |
| 校验 | 响应 token 必须是三段 compact JWS；`expiresAt` 必须可解析且未过期；`scope` 非空、⊆ 申请集（服务端返回多余 scope → `RIT_SCOPE_UNEXPECTED`，不缓存） |
| 缓存 | `createRitProvider` 内存缓存；剩余寿命 > 续期窗口时直接返回，不发网络请求 |
| 续期 | 到期前 `RIT_REFRESH_BEFORE_SECONDS`（默认 60s）刷新；单飞（并发调用合并为一个 Promise） |
| 失败退避 | 指数退避 `RIT_FAILURE_BACKOFF_MS × 2^(n-1)`，上限 `RIT_FAILURE_BACKOFF_MAX_MS`；退避期内不重复请求 |
| fail-closed | token 过期 → `ok:false, failClosed:true`；**不续用过期 token、不降级 admin/legacy JWT**（除非显式 `RIT_LEGACY_FALLBACK=true`） |
| 降级（非 fail） | 刷新失败但 token 未过期 → 返回有效 token + `degraded:true, warning`，直到到期 |
| spawn 约束 | `getToken({minRemainingSeconds})`：DSH spawn 要求剩余 > `RIT_SPAWN_MIN_REMAINING_SECONDS`（默认 120s），否则不注入 token |
| scope 过滤 | `normalizeRitScopes` 接受数组/逗号字符串，去重并过滤到 P1 允许集；未知项 warning，不发起越界请求 |
| 无 token 日志 | `describeRitState()` 只输出 phase/scope/expiry/剩余/失败次数/错误码；`describeRitError()` 会抹除形似 JWS 的片段；token 只经 `token` 字段/`currentToken()` 交给调用方 |
| 常量一致性 | `RIT_TOKEN_ENV_TARGETS` 与 `ERP_MCP_TOKEN`/`QMS_MCP_TOKEN`/`DSH_MCP_GATEWAY_TOKEN` 交叉锁定（单测） |

`node-agent/rit.mjs` 不依赖治理面 TS 代码，也不落盘任何 token/密钥。

---

## 3. 接入点与配置

### 3.1 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `RUNTIME_IDENTITY_ENABLED` | `false` | 总开关；`true` 才签发/使用 RIT |
| `RIT_SCOPES` | 按集成派生 | 逗号/空白分隔；默认 ERP→`erp.tool.invoke`、QMS→`qms.tool.invoke`，都不启用时 `mkt.session.read` |
| `RIT_RESOURCE_ID` | `SESSION_RESOURCE_ID` | RIT 绑定的 DSH `resourceId`（必须与心跳/会话资源一致） |
| `RIT_TTL_SECONDS` | `300` | 1..3600；越界 → 配置错误、不签发（fail-closed） |
| `RIT_REFRESH_BEFORE_SECONDS` | `60` | 到期前续期窗口；≥ TTL 时 clamp 到 `TTL-1` 并 warning |
| `RIT_SPAWN_MIN_REMAINING_SECONDS` | `120` | DSH spawn 要求的最小剩余寿命 |
| `RIT_REFRESH_CHECK_MS` | `30000` | 周期巡检间隔 |
| `RIT_FAILURE_BACKOFF_MS` / `RIT_FAILURE_BACKOFF_MAX_MS` | `5000` / `60000` | 失败退避起点/上限 |
| `RIT_LEGACY_FALLBACK` | `false` | 仅迁移期显式 `true` 才回退 legacy token |
| `RIT_AUDIENCE` | `eaagp-gateway` | 受众（须与消费端点一致；P1 只允许 `eaagp-gateway` / `eaagp-runtime-resolve`） |

### 3.2 代码接入

| 位置 | 变化 |
|---|---|
| `node-agent/rit.mjs`（新增） | RIT 客户端、配置解析、scope 过滤、退避、安全摘要 |
| `node-agent/gateway-token.mjs` | `resolveGatewayToken(env, {rit})`：RIT 优先（`source=rit`）；无 RIT 且未开回退 → 可解释 error、不注入 |
| `node-agent/erp-mcp.mjs` | `resolveErpMcpRegistration(env, {rit})`：RIT 模式 `tokenSource=rit`；无 RIT → `skipped`（不生成 patch 行）；`probeErpMcpEndpoint(reg, {token})` |
| `node-agent/qms-mcp.mjs` | 同上（`tokenSource=rit`；QMS scope 由 `RIT_SCOPES` 决定） |
| `node-agent/node-agent.mjs` | 启动创建 provider；周期续期；心跳带 `Authorization: Bearer <RIT>`；deploy/DSH spawn 使用当前 RIT 填三个 token env；`RIT_LEGACY_FALLBACK` 默认关闭 |
| `node-agent/resident.mjs` | supervisor 的离线心跳 `/runtime-instances/:id/heartbeat` 也带 RIT（enforce 下必需） |
| `deploy/pkg/build-node-pkg.mjs` | 节点包新增 `rit.mjs`（allowlist + secret scan 0 findings） |
| `bundles/**` | 无需改动：`permission-pep` 仍读 `DSH_MCP_GATEWAY_TOKEN`，值由 RIT 提供 |

### 3.3 注入与请求路径

1. **签发**：node-agent / resident 用 `MTLS_OPTIONS` → `POST /api/v1/runtime/identity/token`
   （body `nodeId`/`resourceId`/`requestedScope`/`ttlSeconds`/`audience`）。
2. **心跳**：`/nodes/:id/heartbeat`、`/runtime-instances/:id/heartbeat` 带 RIT；治理面把 RIT 的
   `nodeId` 与目标交叉校验（不匹配 409 `RUNTIME_DELEGATION_MISMATCH`）。
3. **DSH 子进程**：每个任务一个进程，spawn 时把当前 RIT 注入 `ERP_MCP_TOKEN` / `QMS_MCP_TOKEN` /
   `DSH_MCP_GATEWAY_TOKEN`；patch 中仍是 `process.env.*` 表达式，token 不进 patch/日志/digest。
   QMS 的 `QMS_MCP_SESSION_ID`/`QMS_MCP_TASK_ID` 仍按任务注入。
4. **会话拉取**：仍走既有 mTLS 身份（DELIV 路由按 `req.auth.nodeId` 授权），未改 wire 契约。

---

## 4. 节点上线 / 重启 / 回滚

### 4.1 上线前置

1. 治理面已部署 P1-7：`GET /api/v1/runtime/identity/keys` 可访问、签发私钥已配置；
2. 节点 `enrollment_status='enrolled'`、`revocation_epoch` 已回填、mTLS 证书/私钥/CA 可用；
3. 节点时钟已同步（NTP）——RIT 的 `iat/nbf/exp` 校验依赖时钟，漂移过大会 fail-closed；
4. 节点包为包含 `rit.mjs` 的新包（`deploy/pkg/build-node-pkg.mjs` 构建并 `verify-node-pkg.mjs` PASS）；
5. 明确 `RIT_SCOPES`：ERP → `erp.tool.invoke`，QMS → `qms.tool.invoke`（无 MCP 时可用默认 `mkt.session.read`）。

### 4.2 切换步骤（建议 shadow → enforce）

1. 先在节点配置 `RUNTIME_IDENTITY_ENABLED=true`、`RIT_LEGACY_FALLBACK=false`，**保留** legacy 文件但不再使用；
2. 重启 supervisor（`npm run resident:stop` → `npm run resident`），观察日志：
   `RIT ready: scope=...`、`erp/qms MCP registration enabled ... tokenSource=rit`；
3. 治理面 SQL 验证（每条心跳应产生 `runtime_audit_event` 六字段）：
   ```sql
   SELECT runtime_identity, action, outcome, reason_code, occurred_at
   FROM runtime_audit_event
   WHERE action IN ('runtime.node.heartbeat','runtime.identity.issue')
   ORDER BY occurred_at DESC LIMIT 20;
   ```
4. 观察 24h `legacy_identity_used=0` 后，再执行 §5 的 `erp-mcp.jwt` 退役。

### 4.3 回滚

| 场景 | 操作 |
|---|---|
| RIT 签发临时故障 | 无需改配置：provider 指数退避重试；token 过期前继续可用，过期后工具 fail-closed（**不**降级） |
| 需要临时回到 legacy（迁移窗口） | `RIT_LEGACY_FALLBACK=true` + 保留 `ERP_MCP_TOKEN(_FILE)`/`QMS_MCP_TOKEN(_FILE)`/`DSH_MCP_GATEWAY_TOKEN(_FILE)`，重启；确认日志出现 `RIT_LEGACY_FALLBACK=true` warning |
| 完全关闭 RIT | `RUNTIME_IDENTITY_ENABLED=false` 并恢复 legacy token 文件；重启 supervisor |
| 节点被撤销 | 治理面 `POST /runtime/identity/revoke`（`nodeId`，epoch+1）→ 旧 RIT 401 `RUNTIME_IDENTITY_EPOCH_STALE`；节点自动重新签发带新 epoch 的 RIT |

重启会丢失内存 token，但重启后首次心跳/spawn 会自动重新签发；无需持久化任何 token。

---

## 5. 与 `erp-mcp.jwt` 退役的关系

- RIT 生效后，`ERP_MCP_TOKEN` / `QMS_MCP_TOKEN` / `DSH_MCP_GATEWAY_TOKEN` 的**值**来自 RIT；
  对应 `*_FILE` 仅作为 `RIT_LEGACY_FALLBACK=true` 时的迁移回退。
- 退役判据：`RIT_LEGACY_FALLBACK=false` 连续 24h、`legacy_identity_used=0`、
  `runtime_audit_event` 持续出现 `runtime:node:<id>`、ERP/QMS 工具调用 PASS。
- 退役动作（P1-8b 脚本可复用，均需窗口）：
  1. 确认 `config.env`/`resident.env` 无 `ERP_MCP_TOKEN*` / `QMS_MCP_TOKEN*` / `DSH_MCP_GATEWAY_TOKEN*`；
  2. 删除 `C:\eaagp\secrets` 下对应 `*.jwt`，清理计划任务/机器级 env；
  3. 重启节点，确认日志不再出现 legacy 相关 warning；
  4. 治理面侧 `RUNTIME_IDENTITY_LEGACY_JWT=deny` 保持（默认）。

---

## 6. 测试与证据

```powershell
cd node-agent
node --test test/rit.test.mjs test/rit-integration.test.mjs   # 新增 28 项（获取/缓存/续期/过期/退避/scope/日志）
node --test test/gateway-token.test.mjs test/erp-mcp-config.test.mjs test/qms-mcp-config.test.mjs
npm test                                                      # 全量回归
```

- 新增单测均为**测试夹具 token + 注入 fetch/假时钟**，不访问真实治理面/ERP/QMS。
- 节点包：`node deploy/pkg/build-node-pkg.mjs`（secret scan 0 findings）+
  `node deploy/pkg/verify-node-pkg.mjs <zip>`（PASS）。构建产物在 `deploy/dist/`（gitignore）。

---

## 7. 偏差 / 已知限制 / NOT RUN

| 项 | 状态 | 说明 |
|---|---|---|
| 真机节点 RIT 联调 | **NOT RUN** | 需节点窗口 + 治理面 RIT enforce；本卡不部署、不 push |
| DSH 子进程内 token 刷新 | 已知限制 | env 在 spawn 时快照；RIT 到期后进程内 MCP 调用 401（fail-closed）。`RIT_TTL_SECONDS` 应 ≥ 单任务最长时长（≤3600s） |
| 任务级 RIT | 不在 P1 | P1 只做 node 级；`sessionId/taskId` 仍为请求声明并由服务端 Manifest 校验 |
| 治理侧改动 | 无 | `index.ts`/`v1.ts` 未修改（调查确认无需改动） |
| `bundles/**` | 无改动 | 白名单/PEP 行为不变，Bearer 值改由 RIT 提供 |
