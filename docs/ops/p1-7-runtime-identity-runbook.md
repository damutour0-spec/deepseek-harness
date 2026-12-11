# P1-7 Runtime Identity（RIT）运行手册

- 状态：**P1-7 实施随附 runbook**（签发/分发/轮换/撤销/节点迁移/回滚）
- 日期：2026-11-25
- 契约：[`docs/contracts/phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md)；ADR：[`docs/adr/0018-runtime-identity-and-delegation.md`](../adr/0018-runtime-identity-and-delegation.md)
- 迁移：`governance/db/migration-v59-phase2-runtime-identity.sql`（expand-only）
- 代码：`governance/src/runtime-identity/*`；接入点 `index.ts`（全局 `onRequest`）/ `pdp.ts` / `pep.ts` / `auth.ts` / `gateway.ts` / `fleet-v1.ts` / `delivery/session-authz-decision.ts` / `integrations/erp-*`
- 真机节点迁移：**NOT RUN**（需变更窗口，见 §9）

> 一句话：节点/服务用**短期、可撤销、绑定租户与受众**的 EdDSA RIT 证明自己是谁；「代办哪个用户」
> 由服务端从已验签的 SessionManifest 派生；每次操作仍由 PDP 实时求值（token 不是授权）。

---

## 1. 身份模型（冻结）

| 身份 | 凭据 | 校验方 | 备注 |
|---|---|---|---|
| Human | `mfg_token`（HMAC，两段） | 控制面 | 只用于人类控制台/审批；**不得**作为节点身份 |
| Node / Service | **RIT**（EdDSA，三段 compact JWS，`typ=EAAGP-RIT/v1`） | PEP / Gateway / 工具门 / 心跳 / 控制面 `onRequest` | 绑定 `tenantId/nodeId/resourceId/scope/revocationEpoch`；传输层 mTLS **可选**（见 §3.3） |
| Delegation | 不是 token，是 SessionManifest 派生字段 | PEP | `delegatedBy = manifest.principal.userId` |

**RIT 禁止携带**：`delegatedBy`、`sessionId`、`taskId`、`roles`、`isAdmin`、任意授权布尔
（出现即 `RUNTIME_IDENTITY_INVALID` 401）。身份不得自带授权结论。

---

## 2. 环境变量

### 2.1 签发密钥（只存在治理面）

| 变量 | 说明 |
|---|---|
| `RUNTIME_IDENTITY_PRIVATE_KEY` / `_FILE` | Ed25519 **PKCS8 PEM** 私钥；`_FILE` 优先 |
| `RUNTIME_IDENTITY_PUBLIC_KEY` / `_FILE` | SPKI PEM 或 base64url SPKI DER（可省略，从私钥派生） |
| `RUNTIME_IDENTITY_KEY_ID` | 可选显式 `kid`（缺省 `rit_<sha256(spki)[0:16]>`） |
| `RUNTIME_IDENTITY_KEY_PURPOSE` | 若设置必须为 `runtime-identity`（用途隔离） |
| `RUNTIME_IDENTITY_VERIFICATION_KEYS` | 轮换期旧公钥 JSON 数组：`[{kid, publicKey, notBefore?, retireAt?, purpose:'runtime-identity'}]` |

硬约束：
- 算法固定 Ed25519；**不得复用** `RELEASE_SIGNING_*` / `DELIV_SESSION_MANIFEST_*` / `DELIV_SESSION_LEASE_*`
  的密钥 —— 装载时会做公钥指纹比对，复用即 `RUNTIME_IDENTITY_KEY_REUSED`（503，启动失败）。
- 生产必须显式配置持久私钥；`AUTH_DISABLED=true` 的隔离开发环境才允许进程内临时密钥（重启即失效）。
- 私钥不得进入日志、task events、节点可读配置（P1-8b 迁入 `C:\eaagp\secrets`）。

### 2.2 行为开关

| 变量 | 取值 | 默认 | 说明 |
|---|---|---|---|
| `RUNTIME_IDENTITY_MODE` | `off` / `shadow` / `enforce` | `shadow` | 运行侧是否**要求** RIT。`shadow` 只验证不阻断（P0 兼容），`enforce` 无 RIT → 401 `RUNTIME_IDENTITY_REQUIRED` |
| `RUNTIME_IDENTITY_LEGACY_JWT` | `allow` / `deny` | **`deny`** | 是否允许 human JWT 作为运行身份。`deny` 时运行侧一律 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`（与 mode 无关） |
| `RUNTIME_IDENTITY_REGISTERED_SCOPES` | JSON 数组或 `{"node:<id>":[...],"*":[...]}` | P1 允许集 | 主体可申请 scope 的上限（越界 403 `RUNTIME_IDENTITY_SCOPE_DENIED`） |
| `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` | `true` / 未设 | 未设 | break-glass：允许平台 admin 代为签发（默认禁止；仅隔离开发或明确审批的运维场景） |
| `SERVICE_TENANT_ID` | tenant id | — | `kind=service` 签发的权威租户 |

**过渡语义（重要）**：`RUNTIME_IDENTITY_LEGACY_JWT` 默认 `deny` 是 P1-7 的核心收紧 ——
P0 节点用 admin JWT 调 `/gateway/mcp/check` / ERP 工具门会立即 401。迁移窗口内请按 §6
显式置 `allow`，并在 24h `legacy_identity_used=0` 后切回 `deny`。

---

## 3. 签发与分发

### 3.1 端点

```text
POST /api/v1/runtime/identity/token
  认证：节点 mTLS（已 enrolled）/ mTLS 服务身份 /（显式 break-glass 的 admin）
  Body: { "nodeId": "node-001", "resourceId": "dsh-a1b2", "requestedScope": ["erp.tool.invoke"], "ttlSeconds": 300 }
  → 200 { token, jti, expiresAt, issuedAt, kid, scope, audience, tenantId, resourceId }

GET  /api/v1/runtime/identity/keys
  → 200 { keys: [{ kid, alg:"EdDSA", publicKey:"<base64url spki>", notBefore, retireAt, purpose }], maxTtlSeconds }

POST /api/v1/runtime/identity/revoke
  Body: { "jti": "..." }                       // 单 token
    或  { "nodeId": "node-001", "reason": "..." } // 整节点：revocation_epoch+1
  → 200（jti：{jti, revoked, expiresAt, inserted}；node：{nodeId, revocationEpoch, revoked}）
```

- `ttlSeconds` 缺省 300、上限 3600；越界/非法 → **422** `RUNTIME_IDENTITY_TTL_INVALID`。
- `requestedScope` 必须是主体已登记 scope 的子集；越界 → **403** `RUNTIME_IDENTITY_SCOPE_DENIED`。
- 签发写 `runtime_audit_event`（`action=runtime.identity.issue`，含 `jti/nodeId/scope/exp`，**不含 token 明文**）；
  审计写入失败 → 503，不返回 token（fail-closed）。
- 人类 admin 默认**不能**签发（403 `RUNTIME_IDENTITY_NOT_NODE`）：admin JWT 不是节点身份。

### 3.2 节点侧流程（最小改动）

1. 节点继续用既有 enrollment（mTLS 证书 `enrollment_status='enrolled'`）调用 token 端点；
2. 本地缓存 RIT 与 `expiresAt`，在 `exp - 60s` 前刷新；
3. 调 `/gateway/mcp/check`、ERP MCP `tools/call`、`/api/v1/nodes/:id/heartbeat`
   时把 RIT 放进 `Authorization: Bearer <RIT>`（替换 P0 的 `erp-mcp.jwt` / `DSH_MCP_GATEWAY_TOKEN` 内容）；
4. 刷新失败 → **fail-closed**：不续用过期 token、不降级为 admin JWT、不调用工具（告警）。
5. 当前 `node-agent/gateway-token.mjs` 的 env/file 解析保留，内容替换为 RIT 即可。
   **P1-19 已交付节点侧客户端**：`node-agent/rit.mjs`（mTLS 签发/内存缓存/到期前续期/失败退避/scope 过滤），
   接线到 `gateway-token.mjs` / `erp-mcp.mjs` / `qms-mcp.mjs` / `node-agent.mjs` / `resident.mjs`；
   开启方式 `RUNTIME_IDENTITY_ENABLED=true`（legacy 回退默认关闭）。真机联调与 `erp-mcp.jwt` 退役：
   见 [`p1-19-node-rit-client.md`](./p1-19-node-rit-client.md)（**NOT RUN**，需窗口）。

### 3.3 纯 Bearer RIT（无 mTLS，P1-7b / task-89）

`governance/src/index.ts` 的全局 `onRequest` 现在原生识别三段 `EAAGP-RIT/v1`：

1. 形状判定只用 `looksLikeRuntimeIdentityToken()`（**不据形状放行**）；
2. 立即交给 `authenticateRuntimeIdentity()` 完整校验：验签（kid → 公钥）→ claims（含禁止字段/受众/时间窗）
   → 节点登记与 `revocation_epoch` → `jti` 黑名单 → 本步可用的 scope 合法性；
3. 通过后把已验签的运行身份注入 `req.auth`（含 `runtimeIdentity` / `runtimeBinding` / `tenantIds`）与
   `req.runtimeIdentity`，供 route-PEP / PDP / 租户解析使用；
4. node 身份的权威租户**以服务端 `node` 行为准**：claims 的 `tenantId` 与之不符 → **403
   `RUNTIME_IDENTITY_TENANT_MISMATCH`**（防御纵深，跨租户不得进入 handler）；
5. 失败 fail-closed：非法/过期/撤销/未知 kid → **401**；跨租户/未登记节点 → **403**；
   存储不可用 → **503**；**不**降级为 human token、不裸解码。

约束与边界：

- 受众逐字匹配 `eaagp-gateway`（与 `/gateway/mcp/check`、ERP 工具门、心跳一致）；跨受众复用 →
  401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`。
- 认证通过不等于授权：每次操作仍由 route-PEP / PDP 求值（`token 不是授权`）。human-only 路由上持有
  合法 RIT 仍会被 **403**；RIT 不会绕过 PEP/权限检查。
- 两段 HMAC human token 的解析、`users`/租户/角色装配与失败语义（401 `{error:'unauthorized'}`、
  403 `user_not_active`）**逐字不变**。
- mTLS 不再是 RIT **认证**的必需条件；生产仍建议保留 mTLS 作为传输层加固（证书身份与 RIT 身份同时存在时，
  既有 mTLS 分支优先，行为不变）。
- **签发端点** `POST /api/v1/runtime/identity/token` 仍要求 mTLS 节点/服务身份（或显式 break-glass admin）；
  「纯 Bearer」指**携带 RIT 调用受保护资源**，不改变取 token 的传输层要求。

```bash
# 纯 Bearer RIT（无 cert/key 参数）调用控制面受保护路由
curl -sS https://gov/api/v1/nodes -H "authorization: Bearer $RIT"
```

---

## 4. 密钥轮换（kid）

过渡窗建议 **2 × maxTTL**（= 2h）。步骤：

1. 生成新 Ed25519 密钥对，记 `kidB`；把**旧**公钥写入
   `RUNTIME_IDENTITY_VERIFICATION_KEYS`（带 `retireAt = now + 2h`），同时把 active 私钥换成新私钥：
   ```json
   [{"kid":"rit_oldKidValue","publicKey":"-----BEGIN PUBLIC KEY-----\n...","purpose":"runtime-identity","retireAt":"2026-11-25T12:00:00Z"}]
   ```
2. 滚动重启治理面；此时新 token 用 `kidB` 签发，旧 token 在窗内仍可验签。
3. `GET /api/v1/runtime/identity/keys` 会返回 active + 窗内旧 kid（节点可预取）。
4. `retireAt` 之后旧 kid 自动从信任集移除：旧 token → **401 `RUNTIME_KEY_UNKNOWN`**。
5. 核对指标：无 `RUNTIME_KEY_UNKNOWN` 突增、无节点刷新失败告警后，从 env 删除旧公钥。

注意：`retireAt <= now` 时装载器会过滤；若 active 自身被过滤会直接启动失败（配置矛盾的 fail-closed）。

---

## 5. 撤销

### 5.1 单 token（jti）

```sql
-- 端点写这一行（契约 §3.3）；也可人工 SQL（写审计由端点负责，人工 SQL 请补 runtime_audit_event）
INSERT INTO runtime_identity_revocation (jti, tenant_id, node_id, subject, reason, revoked_by, expires_at)
VALUES ('<jti>','tenant-a','node-001','runtime:node:node-001','compromised','sec-operator', now() + interval '1 hour')
ON CONFLICT (jti) DO NOTHING;
```

- PEP 每次校验 → 命中即 **401 `RUNTIME_IDENTITY_REVOKED`**；
- 重复撤销幂等（不覆盖首次 `reason/revoked_by`）；
- `expires_at` 缺省按「当前 + 3600s」兜底（覆盖 token 最大剩余寿命；过期后 token 本身也失效）；
- 清理：`DELETE FROM runtime_identity_revocation WHERE expires_at < now()`（清理不改变未过期 token 的结论）。

### 5.2 整节点（epoch）

```sql
UPDATE node SET revocation_epoch = COALESCE(revocation_epoch,1) + 1 WHERE id='node-001';
```

- 所有旧 epoch 的 RIT 立即失效 → **401 `RUNTIME_IDENTITY_EPOCH_STALE`**（契约 RI-05）；
- 新签发 token 自动带新 epoch；`node.revocation_epoch` 只增不减（无回滚撤销）；
- 撤销端点同时写 `runtime_audit_event`（`action=runtime.identity.revoke`）。

### 5.3 fail-closed

撤销表/节点表不可用 → PEP 返回 **503 `AUTHORIZATION_UNAVAILABLE`**，不降级放行；
审计表不可用 → **503 `RUNTIME_AUDIT_UNAVAILABLE`**，操作不执行（契约 RI-12）。

---

## 6. 从 P0（admin JWT）迁移到 RIT

| 阶段 | `RUNTIME_IDENTITY_MODE` | `RUNTIME_IDENTITY_LEGACY_JWT` | 行为 |
|---|---|---|---|
| 0（P0 现状） | `shadow` | `allow` | 继续用 admin JWT；RIT 已可用（双接受） |
| 1（P1-7 灰度） | `shadow` | `allow` → `deny` | 节点逐个切 RIT；`legacy_identity_used` 应趋 0 |
| 2（P1-9 验收） | `enforce` | `deny` | 仅 RIT；admin JWT 运行侧一律 401 |

切换判据（P1-9 证据）：连续 24h `legacy_identity_used=0`、工具/知识/上下文链路 RIT PASS、撤销演练成功。

**执行步骤（每个节点）**

1. 确认节点 `enrollment_status='enrolled'`、`revocation_epoch` 已回填（v59：历史行 = 1）。
2. 治理面配置 RIT 密钥（§2.1）并重启；`GET /keys` 可访问。
3. 节点申请 RIT：`POST /runtime/identity/token`（mTLS），把 token 放入既有 token env/file 槽位。
4. 观察 5 分钟：`authorization_decisions.subject_kind='node'`、`runtime_audit_event.runtime_identity` 出现。
5. 全局 `RUNTIME_IDENTITY_LEGACY_JWT=deny`，观察 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` 是否集中在未迁移节点。
6. 全部迁移后 `RUNTIME_IDENTITY_MODE=enforce`（P1-9 验收前）。
7. 退役 `erp-mcp.jwt`（P1-8b）。

**验证命令（示例）**

```bash
# 1) 取 RIT（mTLS）
curl --cert node.pem --key node-key.pem -sS -X POST https://gov/api/v1/runtime/identity/token \
  -H 'content-type: application/json' \
  -d '{"nodeId":"node-001","resourceId":"dsh-a1b2","requestedScope":["erp.tool.invoke"],"ttlSeconds":300}'
# 2) 工具门（应 200 allowed=true）
curl -sS -X POST https://gov/gateway/mcp/check -H "authorization: Bearer $RIT" \
  -H 'content-type: application/json' -d '{"server":"erp","tool":"query_work_order"}'
# 3) 撤销后（应 401 RUNTIME_IDENTITY_REVOKED）
curl -sS -X POST https://gov/api/v1/runtime/identity/revoke -H "authorization: Bearer $ADMIN" \
  -H 'content-type: application/json' -d "{\"jti\":\"$JTI\"}"
```

---

## 7. 审计证据查询

```sql
-- 1) 运行侧审计六字段（runtime_audit_event）
SELECT tenant_id, runtime_identity, session_id, task_id, grant_id, delegated_by,
       action, outcome, reason_code, decision_id, occurred_at
FROM runtime_audit_event
WHERE tenant_id = 'tenant-a' AND occurred_at >= now() - interval '1 day'
ORDER BY occurred_at DESC LIMIT 100;

-- 2) PDP 决策的 actor 六字段（authorization_decisions.environment.runtimeActor）
SELECT id, subject, subject_kind, action, resource, decision, reason,
       environment->'runtimeActor' AS runtime_actor,
       environment->>'requestId' AS request_id
FROM authorization_decisions
WHERE environment->'runtimeActor' IS NOT NULL
ORDER BY decided_at DESC LIMIT 100;

-- 3) ERP 工具审计（erp_audit_event 扩展列）
SELECT event_id, tenant_id, runtime_identity, session_id, task_id, grant_id, delegated_by,
       event_type, outcome, decision_id, occurred_at
FROM erp_audit_event
WHERE runtime_identity IS NOT NULL
ORDER BY sequence DESC LIMIT 100;
```

- `erp_audit_event` 的 5 个新列进入 **v2 chain_hash**（`hash_version=2`）：`verifyErpAuditChain()` 能发现篡改；
  历史行 `hash_version=1` 沿用旧公式，升级后**历史链仍可整链验证**（不回填、不改写旧 hash）；
- 拒绝证据：`runtime_audit_event.outcome='DENY'`（含 `RUNTIME_LEGACY_JWT_FORBIDDEN` 的 legacy 尝试）；
- 迁移后历史 `erp_audit_event` 行新列为 NULL（expand-only，不回填、不改写历史链 hash）。

---

## 8. 回滚

P1-7 的数据库变更是 **expand-only**，不需要 down migration；按「先回代码、后清列」处理：

1. **立即降级（保留 RIT 观测）**：`RUNTIME_IDENTITY_MODE=shadow`、`RUNTIME_IDENTITY_LEGACY_JWT=allow`，
   重启治理面 → 回到 P0 双接受行为（RIT 仍验证/记录）。
2. **完全关闭**：`RUNTIME_IDENTITY_MODE=off`（调用点直接跳过 RIT 判定）。
3. **回退代码**：`git revert <commit>`；数据库新表/新列可继续保留（旧代码不读取，无副作用）。
4. **清理（仅在确认不再回滚后）**：
   ```sql
   DROP TABLE IF EXISTS runtime_identity_revocation;
   DROP TABLE IF EXISTS runtime_audit_event;
   ALTER TABLE erp_audit_event DROP COLUMN IF EXISTS runtime_identity;
   -- ... session_id / task_id / grant_id / delegated_by 同理
   ALTER TABLE node DROP COLUMN IF EXISTS revocation_epoch;
   ```
   注意：删除 `runtime_identity_revocation` 会让已撤销 token 重新可用（若其尚未过期）——
   清理前先执行整节点 epoch+1。
5. **密钥回滚**：旧私钥仍在 `RUNTIME_IDENTITY_VERIFICATION_KEYS` 窗口内时可直接切回；
   窗后必须重新签发（旧 token 已 `RUNTIME_KEY_UNKNOWN`）。

---

## 9. 已知限制 / NOT RUN

| 项 | 状态 | 说明 |
|---|---|---|
| 真机节点迁移 | **NOT RUN** | 需变更窗口。P1-19 已交付客户端代码与自动化测试（`node-agent/rit.mjs`，见 [`p1-19-node-rit-client.md`](./p1-19-node-rit-client.md)）；真机签发/续期/撤销演练与 `erp-mcp.jwt` 退役仍待窗口 |
| 纯 Bearer RIT（无 mTLS） | **已支持（P1-7b / task-89）** | `index.ts` 全局 `onRequest` 识别三段 `EAAGP-RIT/v1` → `authenticateRuntimeIdentity()` 完整校验（验签/claims/节点纪元/jti 撤销/scope）→ 注入 `req.auth`/`req.runtimeIdentity`；失败 401/403/409/503。**mTLS 不再必需**；真实设备/浏览器纯 Bearer 端到端验证需窗口，**NOT RUN**（自动化证据见 §10 `p1-7b-bearer-rit`） |
| 密钥进 `C:\eaagp\secrets` | 委派 P1-8b | 本卡只要求 token 不进入 task events/可读目录 |
| ERP 写门 Decision 的 runtimeActor | 委派 P1-2 | 写门授权请求尚不带 runtimeActor；工具门 Decision 与 `erp_audit_event` 已带六字段 |
| 任务级（task-level）RIT | 委派 P2 | P1 只做 node/service 级；`taskId` 由请求声明并与 `task_run` 校验 |
| 知识/上下文 HTTP 端点的 RIT 强制 | 部分 | 模块/PEP 已就绪；对应 handler 的 scope 预检接线随各域（P1-2/P1-3）落地 |

---

## 10. 验证

```bash
cd governance
node --import tsx --test test/p17-rit-token.test.mjs        # 签发/claims/TTL/轮换/禁止字段（无 DB）
node --import tsx --test test/p17-rit-migration.test.mjs    # v59 expand-only + 可重复执行
node --import tsx --test test/p17-rit-authority.test.mjs    # 撤销/纪元/跨租户/会话绑定/审计六字段
node --import tsx --test test/p17-rit-pep.test.mjs          # PEP 时序/HTTP 端点/admin JWT/503 fail-closed
# P1-7b：纯 Bearer RIT（无 mTLS）经生产 onRequest → stub/真实 PEP；负向 401/403；human 行为不变
node --import tsx --test --test-concurrency=1 test/p1-7b-bearer-rit.test.mjs test/index-entrypoint.test.mjs
```

测试密钥与 ERP mock 均为**测试夹具**，不得作为生产验收结论。
