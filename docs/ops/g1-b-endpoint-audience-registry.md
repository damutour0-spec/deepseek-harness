# G1-B：端点受众注册表（Endpoint Audience Registry）

- 卡号：G1（`RUNTIME_RESOLVE_BEARER_GATE_AUDIENCE`）
- 决策：**方案 B — 路由专用受众门**（Human 已批准；本卡授权范围 = 设计 + 代码 + 测试，**不含生产部署**）
- 日期：2026-11-30（Asia/Shanghai）
- 代码基线：`992e64d`（本卡提交见 git log）
- 范围：`governance/`（代码 + 测试）+ `docs/`（契约/ADR/本文件）；**未**修改 `.env.prod`、compose、容器 env、任何生产 gate
- 状态：**实现完成、测试通过、生产 NOT ADMITTED（未部署）**；SEC 评审 CONDITIONAL（代码 SIGNED），C2/C3/C5 已整改并关闭（O-3/O-4，2026-12-01；见 §11）；G1-OL 观察项 L3/O-1/O-5/O-6/O-7 已整改（2026-12-01；见 §12，O-7 记录为 NOT POSSIBLE）

---

## 1. 问题与决策

### 1.1 问题（评审卡 G1 结论）

同一请求经过两道互斥的受众校验：

1. 全局 `onRequest` 纯 Bearer RIT 门固定接受 `aud=eaagp-gateway`；
2. `POST /api/v1/runtime/resolve` 路由要求 `aud=eaagp-runtime-resolve`。

结果：**纯 Bearer（无 mTLS）无路可走**；只有 mTLS 让全局门提前 return 后，路由才能完成 resolve 受众验签。

### 1.2 决策：方案 B

为每个「消费 RIT 的端点」**显式登记**它要求的受众；全局门按登记表为每个请求选择**唯一**受众。
不采用方案 A（全局白名单 = 自动接受所有已登记受众）——那会稀释受众边界，让 resolve token
可重放到任何只依赖全局门的端点（破坏 RI-03）；也不采用方案 C（仅 mTLS）——那与 P1-7b
「纯 Bearer RIT」设计意图冲突，并把令牌准入变成证书准入。

---

## 2. 受众矩阵（冻结口径）

| 端点 | 方法 | 注册表 id | RIT 受众 | 全局门选择 | 路由级二次校验 |
|---|---|---|---|---|---|
| `/api/v1/runtime/resolve` | POST | `runtime.resolve` | `eaagp-runtime-resolve` | 注册表命中 → resolve 受众 | **保留**：受众 / session binding（required）/ 租户 / scope / PDP |
| `/gateway/mcp/check` | POST | `gateway.mcp.check` | `eaagp-gateway` | 注册表命中 → gateway 受众 | 工具门 `authorizeRuntimeOperation` + PDP |
| `/api/v1/integrations/erp/mcp` | POST | `erp.mcp` | `eaagp-gateway` | 注册表命中 → gateway 受众 | ERP 工具门（scope `erp.tool.invoke` + PDP + 写门） |
| `/api/v1/integrations/qms/mcp` | POST | `qms.mcp` | `eaagp-gateway` | 注册表命中 → gateway 受众 | QMS 工具门（scope `qms.tool.invoke` + PDP） |
| `/api/v1/nodes/:id/heartbeat` | POST | `fleet.node.heartbeat` | `eaagp-gateway` | 注册表命中 → gateway 受众 | 心跳 `authorizeRuntimeOperation` + nodeId 一致 |
| `/api/v1/runtime-instances/:id/heartbeat` | POST | `fleet.runtime-instance.heartbeat` | `eaagp-gateway` | 注册表命中 → gateway 受众 | 心跳 `authorizeRuntimeOperation` + 实例归属 |
| 其余所有端点（未登记） | * | — | `eaagp-gateway`（默认策略） | 默认 gateway | 各端点原有守卫（不因此放宽） |

**不允许**：把 `RUNTIME_IDENTITY_AUDIENCES`（允许集）直接交给 `authenticateRuntimeIdentity`。
允许集只用于 claims 合法性；每次请求只选**一个**受众。

---

## 3. 设计

### 3.1 注册表结构

`governance/src/runtime-identity/audience-registry.ts:68`：

```ts
export interface EndpointAudienceEntry {
  id: string;             // 稳定端点 id（审计/文档/断言）
  method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE';
  path: string;           // Fastify 路由模板，逐字匹配
  audience: RuntimeIdentityAudience;
  module: string;         // 声明模块（漂移诊断）
  registrar: string;      // 注册函数（漂移诊断）
}
export const RUNTIME_AUDIENCE_REGISTRY: readonly EndpointAudienceEntry[]; // 唯一事实来源（冻结）
```

- 路由在**注册时**声明自己的受众：`declareEndpointAudience(app, {...})`（`audience-registry.ts:279`）。
  声明挂在 Fastify 实例的 symbol 属性上（app-scoped），多次 `buildGovernanceApp` / 多测试互不污染；
  同一端点双受众、同一 id 双路径、非法路径/受众/方法一律抛错。
- 每个声明点就在真实路由注册函数里，紧邻受众使用处，避免「代码改了、映射没改」：

| 声明位置 | 端点 |
|---|---|
| `delivery/runtime-resolve.ts:1039` | `runtime.resolve` |
| `gateway.ts:397` | `gateway.mcp.check` |
| `integrations/erp-mcp-http.ts:222` | `erp.mcp` |
| `integrations/qms-mcp-http.ts:453` | `qms.mcp` |
| `fleet-v1.ts:427` / `:435` | 两个心跳 |

### 3.2 默认策略：未登记 → `eaagp-gateway`（明确选择）

- **选择**：未登记端点一律默认 `eaagp-gateway`，不是「fail-closed 拒绝所有 RIT」，也不是「接受所有受众」。
- **理由**：
  1. 修复前全局门对**所有**端点都要求 gateway —— 默认 gateway 使全部非 resolve 端点行为逐字不变，无回归面；
  2. 新增端点不会自动继承任何**更宽**的受众（默认值是最保守的既有值）；
  3. 需要非 gateway 受众的端点必须显式登记，且启动断言会要求声明与注册表一致；漏登记的运行期后果是
     「仍按 gateway 校验」，错误方向只会是**拒绝**（resolve 受众 token 打未登记端点 → 401 AUDIENCE_MISMATCH）。
- 启动断言额外要求注册表至少有一个**非默认**受众端点 —— 防止 resolve 端点被删/改后静默退回 gateway。

### 3.3 路径规范化（R2：防匹配漂移）

受众选择的**权威键是 Fastify 路由模板**（`req.routeOptions.url`，onRequest 在路由之后执行），
而不是原始 `req.url`。实测（`node` + Fastify 5）：

| 请求 | Fastify 路由 | `req.routeOptions.url` | 本卡行为 |
|---|---|---|---|
| `POST /api/v1/runtime/resolve` | 200 | `/api/v1/runtime/resolve` | 注册表命中 → resolve 受众 |
| `POST /api/v1/runtime/%72esolve` | **200**（路由器解码静态段） | `/api/v1/runtime/resolve` | 注册表命中 → resolve 受众（若按原始 URL 比较会漏判 → 错误拒绝） |
| `POST /api/v1/runtime/resolve/` | 404（默认 `ignoreTrailingSlash=false`） | `null` | 未命中 → 默认 gateway；resolve token 被门拒绝（fail-closed） |
| `POST /api/v1/runtime/resolve/extra` | 404 | `null` | 默认 gateway（前缀不匹配） |
| `GET /api/v1/runtime/resolve` | 404 | `null` | 默认 gateway（方法不匹配） |
| `GET /api/v1/nodes/node-001/heartbeat` | 200 | `/api/v1/nodes/:id/heartbeat` | 注册表命中 → gateway 受众（模板参数不影响） |
| `POST //api/v1/runtime/resolve`、`\`、控制字符、`#`/`?` 之外的非规范形态 | 404/不匹配 | `null` | 默认 gateway |

`normalizeEndpointPath`（`audience-registry.ts:167`）只做**严格**规范化：剥 query/fragment；
拒绝尾斜杠、`//`、百分号编码、反斜杠、控制字符。它只用于诊断与注册表声明校验，**不**把变体
归一到已登记端点 —— 方向是 fail-closed（宁可错误拒绝，不可错误豁免）。
注册表路径本身也必须是已解码的 Fastify 模板（无 `%`、无尾斜杠），由启动断言校验。

### 3.4 启动期断言（缺失 / 多余即启动失败）

`buildGovernanceApp()` 在**全部模块注册完成之后**调用
`assertEndpointAudienceRegistry(app)`（`index.ts:199`，断言实现 `audience-registry.ts:332`）。
以下任一情况启动失败（抛错 → 进程不监听）：

1. 注册表条目没有对应路由声明（**多余/过期**）；
2. 路由声明不在注册表（**缺失**，例如只改路径或新增端点未登记）；
3. 同一端点声明受众 ≠ 注册表受众（或 id 不一致）；
4. 注册表内重复键 / 非法方法 / 非法路径 / 受众不在允许集；
5. app 上不存在对应 Fastify 路由（声明了但路由没注册）；
6. 注册表没有任何非默认受众（resolve 端点在表里消失）。

测试证据：`g1b-endpoint-audience-registry.test.mjs`（11 用例）覆盖上述 1–6 与声明冲突。

---

## 4. 实现映射

| 文件 | 改动 |
|---|---|
| `governance/src/runtime-identity/claims.ts` | 新增 `RUNTIME_IDENTITY_GATEWAY_AUDIENCE` / `RUNTIME_IDENTITY_RESOLVE_AUDIENCE`；允许集引用常量；注释明确「允许集 ≠ 端点选择依据」 |
| `governance/src/runtime-identity/audience-registry.ts` | **新增**：注册表、默认策略、严格路径规范化、声明与启动断言 |
| `governance/src/runtime-identity/pep.ts` | 新增 `runtimeAuditActorOfVerifiedToken` / `recordRuntimeAudienceDenialAudit`；shadow 下受众拒绝写可辨 DENY（`shadowFolded:true`） |
| `governance/src/global-runtime-auth.ts` | **新增**：从 `index.ts` 原样抽出的全局身份门；RIT 分支改为按注册表选**唯一**受众；受众不匹配写 DENY 审计后返回原错误形状 |
| `governance/src/index.ts` | 装配改为 `registerGlobalRuntimeIdentityGate(app, pool)`；模块注册后执行启动断言；human/mTLS 分支逐字保留 |
| `governance/src/delivery/runtime-resolve.ts` | 受众常量引用 `RUNTIME_IDENTITY_RESOLVE_AUDIENCE`；注册时声明 `runtime.resolve`；**路由级**受众/session binding/租户/scope/PDP 全部保留 |
| `governance/src/gateway.ts` / `integrations/erp-mcp-http.ts` / `integrations/qms-mcp-http.ts` / `fleet-v1.ts` | 受众字面量改为共享常量；注册时声明端点（路径常量同步，避免字符串漂移） |
| `governance/src/runtime-identity/index.ts` | 导出 audience-registry |

### 4.1 全局门行为（纯 Bearer RIT）

```
looksLikeRuntimeIdentityToken(token)
  → resolution = resolveEndpointAudience({ method, routeOptions.url, req.url })
  → authenticateRuntimeIdentity(pool, token, { audience: resolution.audience })   // 单值，逐字
  → 通过：挂 req.auth / req.runtimeIdentity（与 P1-7b 相同）
  → 失败：原错误码/状态返回；仅 AUDIENCE_MISMATCH 额外写 DENY 审计（见 §5）
```

其余分支（公开路径 / `AUTH_DISABLED` dev / mTLS 服务主体与节点 / human token）**逐字未变**。

### 4.2 mTLS 路径

mTLS 分支在 RIT 分支之前 return，因此 mTLS + RIT 的受众仍由**路由级**校验决定（与修复前一致）；
本次改动不改变 mTLS 语义，也不把「纯 Bearer 已打通」扩大为「mTLS 可以跳过受众」。

---

## 5. 审计（AC4 / G2：shadow 可折叠响应，不可折叠审计）

RIT 受众拒绝统一写 `runtime_audit_event`（`outcome=DENY`，`reason_code=RUNTIME_IDENTITY_AUDIENCE_MISMATCH`），
actor 六字段在 token 验签通过时取自 token（`sub`/`tenantId`；session/task/grant 为 null），
未验签才回退 `runtime-audience-denied:*` 占位（**不使用** `legacy-human-jwt`）。
用 `details.audienceGate` 区分来源，用 `details.shadowFolded` 区分响应是否被折叠：

| 场景 | 响应 | 审计 `details` |
|---|---|---|
| 纯 Bearer + 错误受众，全局门拒绝（enforce，401） | `401 AUDIENCE_MISMATCH`（不折叠） | `audienceGate='endpoint-registry'`, `resolvedAudience`, `endpointId`, `routeTemplate`, `tokenAudience` |
| 路由 PEP shadow（无全局门的进程内路径 / mTLS 到达路由后） | 折叠为路由自身拒绝（resolve 为 `401 RUNTIME_IDENTITY_REQUIRED`） | `audienceGate='route-pep'`, `shadowFolded=true`, `endpointAudience`, `tokenAudience` |
| 路由 PEP enforce | 401/403（按域） | 既有 deny 路径：`reason_code=AUDIENCE_MISMATCH`，actor 来自已验签 token |

排障查询示例：

```sql
SELECT occurred_at, action, reason_code, runtime_identity, tenant_id, details
FROM runtime_audit_event
WHERE reason_code = 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH'
ORDER BY occurred_at DESC;
```

审计写入为 best-effort（拒绝已经发生；shadow 不得因审计存储被拖成 503）。
G1-OL 起同一入口还写 `tokenJti` / `tokenKind` / `tokenResourceId` / `tokenAudienceRegistered` /
`correlationRequested` / `correlationVerified` / `correlationReason` / `requestIdTag`，并补齐
`requestUrl` 的 query 脱敏标记；未路由拒绝按窗口限速（§12.2–§12.4）。

---

## 6. 测试与证据

命令（Windows / PowerShell，node 全路径；工作目录 `governance/`）：

```powershell
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/<suite>.test.mjs
& "C:\Program Files\nodejs\node.exe" node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```

| 套件 | 结果 | 关键覆盖 |
|---|---|---|
| `g1b-endpoint-audience-registry.test.mjs`（新增） | **11/11 pass** | 注册表内容、默认策略、规范化（query/尾斜杠/编码/前缀/方法）、启动漂移断言（缺失/多余/不一致/无路由/无非默认受众）、声明冲突 |
| `p1-runtime-resolve.test.mjs` | **35/35 pass**（≥31） | 原 31 用例全绿 + AC1 生产门 200 + AC2 门处 401 + 编码变体 200 + 尾斜杠 fail-closed + shadow 审计可辨 |
| `p17-rit-pep.test.mjs` | **15/15 pass** | RI-03（resolve→gateway 401）不变；**新增 RI-03b**：resolve token 打 ERP 工具门 → 401 + DENY 审计 |
| `p17-rit-token.test.mjs` | **14/14 pass** | claims/TTL/固定受众/禁止字段 |
| `p17-rit-authority.test.mjs` | **14/14 pass** | 认证顺序、决策/审计 actor |
| `p1-7b-bearer-rit.test.mjs` | **16/16 pass**（G1-OL 后 17/17，见 §12.7） | 生产装配：resolve→gateway 401（RI-03）、gateway→resolve 401、未登记端点默认 gateway、human 路径不变 |
| `p1-16-qms-mcp-http.test.mjs` | **19/19 pass** | **新增**：resolve token 打 QMS 工具门 → 401 AUDIENCE_MISMATCH + DENY 审计 |
| `p07-erp-mcp-transport.test.mjs` | **14/14 pass** | ERP 传输/生产装配 smoke |
| `p07-erp-mcp-decisions-db.test.mjs` | **8/8 pass** | ERP 决策/审计落库 |
| `p07-erp-adapter-mode-guard.test.mjs` | **5/5 pass** | 生产装配认证先于路由 |
| `p1-12-node-tasks.test.mjs` | **10/10 pass** | 生产装配 + 节点任务报告放行 |
| `p1-10-manifest-wiring.test.mjs` | **13/13 pass** | Manifest 装配回归 |
| `gw03-request-id.test.mjs` | **8/8 pass** | requestId/生产装配 |
| `tsc -p tsconfig.json --noEmit` | **0 error** | 全量类型检查 |

真实性边界：RIT 均为进程内 Ed25519 **测试密钥**；ERP/QMS 为 mock 适配器/桩 DB；未做真机、
未部署、未切 `RUNTIME_IDENTITY_MODE=enforce`。

---

## 7. AC1–AC8 映射

| AC | 结论 | 证据 / 说明 |
|---|---|---|
| **AC1 正向** | **PASS（测试进程）** | `p1-runtime-resolve`「AC1（G1-B）…生产受众门放行…200」：无客户端证书、仅 `Authorization: Bearer <RIT aud=eaagp-runtime-resolve>`，经 `registerGlobalRuntimeIdentityGate`（与 `index.ts` 同一实现）→ `200`，响应含 schemaVersion/decisionId/auditId/items。**生产环境未部署（AC7）**。 |
| **AC2 隔离** | **PASS** | `p17-rit-pep` RI-03（resolve token → `/gateway/mcp/check` 401 AUDIENCE_MISMATCH，原测试未放宽）；新增 RI-03b（→ ERP 401 + 审计）；`p1-16`（→ QMS 401 + 审计）；`p1-7b` 生产装配（→ gateway 401；gateway token → resolve 401）。 |
| **AC3 失败路径** | **PASS（沿用+回归）** | `p1-runtime-resolve`：无凭据 401 RUNTIME_IDENTITY_REQUIRED；human JWT 401 RUNTIME_LEGACY_JWT_FORBIDDEN + DENY 审计；错误 scope 403 SCOPE_DENIED；跨租户 403 TENANT_MISMATCH。 |
| **AC4 审计** | **PASS** | 受众拒绝写 `runtime_audit_event` DENY：actor 六字段来自已验签 token（`runtime:node:node-001` / `tenant-a`）；`details.audienceGate` 区分 `endpoint-registry` / `route-pep`，`details.shadowFolded=true` 标记 shadow 折叠响应。`p1-runtime-resolve` 的 shadow 用例从「不写审计」改为「写可辨审计」。 |
| **AC5 回归** | **PASS** | 上表全部套件 + `tsc=0`；`p1-runtime-resolve` 35 用例（≥31）。 |
| **AC6 契约** | **PASS** | 契约 §11（受众矩阵/注册表/默认策略/RI-03/规范化/启动断言）+ ADR-0021；本文件为运维设计说明。 |
| **AC7 生产边界** | **NOT RUN（未授权部署）** | 未部署、未改 `.env.prod`/compose/容器 env、未切 `RUNTIME_IDENTITY_MODE`、未开 `ALLOW_ADMIN_ISSUE`/`AUTH_DISABLED`、未改任何生产 gate。部署后的 `.env.prod` sha / `healthz` / 容器 env 对比属 D2/部署窗口，本卡不做。 |
| **AC8 回滚** | **NOT RUN（未部署）** | 回滚方式：revert 本卡代码提交 → 重建镜像；无迁移、无 schema 变更；回滚后 RI-03 由原测试继续保护。回滚演练需部署窗口。 |

---

## 8. 剩余风险与未覆盖

| ID | 风险 | 现状 / 控制 |
|---|---|---|
| R1 | 受众边界被稀释 | 保留逐端点受众校验；全局门只选单值受众；RI-03/RI-03b/ERP/QMS 回归全绿 |
| R2 | 路径匹配漂移 | 以 Fastify 路由模板为权威键（编码变体已被路由器解码）；尾斜杠/前缀/方法不匹配 → 默认 gateway；启动断言 + 11 个规范化/漂移用例 |
| R3 | shadow 折叠掩盖拒绝原因 | 已修：`shadowFolded=true` DENY 审计（G2/AC4）；响应仍折叠 |
| R4 | 修复顺带放宽其他开关 | diff 仅受众门相关文件；未触碰 `.env.prod`/gate/开关 |
| R5 | 纯 Bearer 泄露面 | 沿用 TTL ≤3600s、jti 撤销、session/资源绑定；未新增机制（评审项） |
| R6 | 回滚不彻底 | 仅代码、无迁移；回滚 = revert + 重建镜像（AC8 未演练） |
| R7 | 审计事件 id 内容寻址（不含 reason） | 同一 `requestId`+actor+action+resource+outcome 只落首行；生产 requestId 为 UUID，实际不冲突。测试侧 `p17` 已改用 `genReqId: randomUUID()` 对齐生产。 |
| R8 | 未登记端点默认 gateway 是「不改行为」而非「最严」 | 记录为显式默认策略；需要非 gateway 受众的新端点必须登记，否则运行期只会被拒绝 |
| R9 | 生产验收未做 | AC7/AC8 NOT RUN；HTTP 入口生产准入仍 **NOT ADMITTED**，`RUNTIME_IDENTITY_MODE=enforce` 属 D2 另行授权 |

## 9. 回滚

1. `git revert <本卡提交>`（仅代码 + 文档，无迁移）；
2. 重建/重启治理面镜像（部署窗口内，另行授权）；
3. 回归 `p17-rit-pep`（RI-03）、`p1-runtime-resolve`、`g1b-endpoint-audience-registry`；
4. 无数据库回退步骤。

## 10. 参考

| 类别 | 位置 |
|---|---|
| 注册表 / 断言 | `governance/src/runtime-identity/audience-registry.ts` |
| 全局门 | `governance/src/global-runtime-auth.ts`；装配 `governance/src/index.ts:110`、`:199` |
| Resolve 路由 | `governance/src/delivery/runtime-resolve.ts:1039`（声明）、`:51`（受众常量）、路由级校验 `:676-689` |
| 受众常量 / 允许集 | `governance/src/runtime-identity/claims.ts` |
| 审计 helper | `governance/src/runtime-identity/pep.ts:210`、`:336`；输入边界 `audit-input.ts`；行数限速 `audit-throttle.ts`；会话关联 `authority.ts`（`deriveRuntimeSessionCorrelationForAudit`） |
| 契约 | `docs/contracts/phase2-p1-runtime-identity-audit.md` §11 |
| ADR | `docs/adr/0021-endpoint-audience-registry.md` |
| 评审卡 | `docs/ops/g1-runtime-resolve-bearer-gate-review.md` |
| 前置证据 | `docs/ops/p1-http-runtime-resolve-shadow.md`、`docs/ops/post-p1-http-enforce-deferred.md` |

## 11. SEC 评审前置整改（2026-12-01，C2 / C3 / C5）

- 触发：SEC 独立安全评审 [`sec-g1-b-endpoint-audience-registry.md`](./sec-g1-b-endpoint-audience-registry.md)：
  结论 **CONDITIONAL**（代码与测试 **SIGNED**、生产 **NOT ADMITTED**），前置条件 C1–C5。
- 授权边界：本次**只**做文档口径（C2）+ 低风险硬化（C3 / C5）+ 测试；**未部署、未改 `.env.prod` /
  compose / 容器 env、未切 `RUNTIME_IDENTITY_MODE`、未开 `RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE` /
  `AUTH_DISABLED`、未改任何生产 gate**。

### 11.1 C2：威胁模型边界（文档）

受众隔离是**端点—令牌绑定**，不是权限边界。口径已写入契约 §11.6 与 ADR-0021「威胁模型边界」：

| 边界 | 内容 |
|---|---|
| L1 | 签发端可在允许集内自选受众 → 受众不是权限授予；权限边界 = scope + session binding + PDP |
| L2 | gateway / ERP / QMS / 两个心跳共用 `eaagp-gateway`，彼此无受众隔离（ERP↔QMS 靠 scope + PDP）；shadow 下 scope 拒绝折叠响应但**不写** `runtime_audit_event`（RIT scope 预检审计不保证不折叠） |
| M1 | mTLS 分支先于 RIT 分支 return + 默认 shadow 折叠 → 受众隔离不强制；**强制前提 `RUNTIME_IDENTITY_MODE=enforce`（C1，部署窗口）** |
| L3 | 受众拒绝审计的 `sessionId/taskId/grantId/delegatedBy` 恒为 null，`aud` 越界时 `tokenAudience` 缺失 → **已整改（G1-OL，§12.1）**：只在「已验签 token + 请求声明 + Manifest 复核通过」时补齐；越界 `aud` 记 `tokenAudience` + `tokenAudienceRegistered=false` |

### 11.2 C3：受众拒绝审计输入边界（代码 + 测试）

问题（SEC L4）：未路由（404）时路由模板为空，`resource` / `details.requestUrl` 回落到调用方控制的
原始 URL 且无长度上限；持「有效但受众不符」RIT 的主体可让每条 404 请求写入最长可达 Node URL 上限的
审计行（审计表/存储膨胀）。

修复（新增 `governance/src/runtime-identity/audit-input.ts`；全局门与路由 PEP 共用，**拒绝语义不变**）：

| 字段 | 规则 |
|---|---|
| `resource` | 只由 `METHOD + 路由模板` 构成；未路由 / 非规范路径 → 常量 `METHOD unrouted`（`ENDPOINT_AUDIENCE_UNROUTED_RESOURCE`），**不写入**原始 URL |
| `details.routeTemplate` | 未路由 / 非规范路径 → `null`（用 `resolutionReason` 区分 `UNROUTED` / `NON_CANONICAL_PATH`） |
| `details.requestUrl` | 截断到 `RUNTIME_AUDIT_URL_MAX_LENGTH=512`（追加 `…`，标 `requestUrlTruncated=true`）；不拆分代理对 |
| `resource` 上限 | `RUNTIME_AUDIT_RESOURCE_MAX_LENGTH=256`（含路由 PEP 的请求体声明值） |

证据：

- 新增 `g1b-audit-input-bounds.test.mjs`（3/3）：未路由/非规范 resource 常量、`routeTemplate=null`、
  `requestUrl` 512 截断与代理对安全、`resource` 256 截断。
- `p1-7b-bearer-rit.test.mjs` 默认策略用例内新增生产装配断言：
  `GET /__sec-l4/<2048 个 a>?q=<1024 个 b>` → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（拒绝语义不变）、
  审计 `resource='GET unrouted'`、`routeTemplate=null`、`requestUrl` ≤512 且 `requestUrlTruncated=true`。

### 11.3 C5：启动断言 `hasRoute` fail-closed（代码 + 测试）

- 原实现 `if (typeof hasRoute === 'function' && !hasRoute(...))`：`hasRoute` 缺失时静默跳过
  「注册表条目是否有真实路由」，属断言层 fail-open。
- 现实现：`hasRoute` 不是函数 → 记问题并抛错（`buildGovernanceApp` 启动失败），错误信息含
  `the Fastify app does not expose hasRoute(); registered endpoints cannot be verified (fail-closed)`。
- 证据：`g1b-hasroute-failclosed.test.mjs` **4/4**：无 `hasRoute` → 抛错；`hasRoute` 非函数 → 抛错；
  真实 Fastify 全路由装配仍通过；**`hasRoute()` 抛异常 → 异常穿透、启动失败（不得降级运行，O-4，2026-12-01 补）**。
  生产装配（真实 Fastify）不受影响：`p1-7b` / `p1-runtime-resolve` 全绿。

### 11.4 复跑证据（2026-12-01，工作目录 `governance/`，node 全路径 v24.19.0）

| 套件 / 命令 | 结果 |
|---|---|
| `g1b-endpoint-audience-registry.test.mjs` | **11/11 pass** |
| `p1-runtime-resolve.test.mjs` | **35/35 pass**（进程正常退出，exit 0） |
| `p1-7b-bearer-rit.test.mjs` | **16/16 pass**（含新增 C3/L4 生产装配断言；G1-OL 后 17/17，见 §12.7） |
| `p17-rit-pep.test.mjs` | **15/15 pass**（RI-03 / RI-03b 未放宽） |
| `p1-16-qms-mcp-http.test.mjs` | **19/19 pass** |
| `g1b-audit-input-bounds.test.mjs`（新增 C3） | **3/3 pass**（G1-OL 后 8/8，见 §12.7） |
| `g1b-hasroute-failclosed.test.mjs`（C5 + O-4） | **4/4 pass**（含 2026-12-01 新增 `hasRoute` 抛异常用例） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0（0 error）** |

### 11.5 未整改 / 剩余项

| 项 | 状态 |
|---|---|
| C1 `RUNTIME_IDENTITY_MODE=enforce` | **NOT RUN**（部署窗口；本卡未切） |
| C4 AC7/AC8（`.env.prod` sha、healthz、容器 env 对比、回滚演练、Four-Eye） | **NOT RUN**（未授权部署） |
| L3 会话关联 / `tokenAudience` 取值 | **已关闭（G1-OL，§12.1）**：仅采信已验签 token + Manifest 复核；未验证声明不落库 |
| I2 声明与路由绑定强度、I3 公开前缀精确匹配、I4 shadow 审计 best-effort 可观测性、I5 `ALLOW_ADMIN_ISSUE` 生产断言 | 见 SEC 报告 §6 / §7；本次未改 |
| I6 `p1-runtime-resolve` runner 未退出 | 本次复跑**正常退出（exit 0）**，I6 未复现；仍保留观察，不据此关闭 |

### 11.6 关闭登记（O-3 / O-4，2026-12-01）

| 项 | 处置 | 证据 |
|---|---|---|
| O-3：契约 §11.6 L2「审计不折叠」对 RIT scope 预检不成立 | 契约 L2 + ADR-0021 L2 收窄为「**RIT scope 预检场景下审计记录不保证不折叠**」（scope 预检拒绝不写 `runtime_audit_event`；`shadowFolded` 只覆盖受众拒绝） | 契约 §11.6 L2、ADR-0021 L2 |
| O-4：C5 缺 `hasRoute` 抛异常用例 | 新增「C5：hasRoute() 抛异常 → 异常穿透，启动失败（不得降级运行）」；4/4 pass | `governance/test/g1b-hasroute-failclosed.test.mjs` |

- 证据与复跑见 SEC 报告 [`sec-g1-b-remediation-review.md`](./sec-g1-b-remediation-review.md) §12；本次只改文档 + 1 个测试，未改生产代码/配置、未部署、未切 enforce。

生产准入结论不变：**NOT ADMITTED**（C1 / C4 未完成，未部署）。

## 12. G1-OL 观察项整改（L3 / O-1 / O-5 / O-6 / O-7，2026-12-01）

- 授权边界：只改 `governance/` 代码 + 测试 + 文档；**未部署、未改 `.env.prod` / compose / 容器 env、
  未切 `RUNTIME_IDENTITY_MODE`、未开任何 gate/开关、未改生产数据**。
- 冻结口径与字段清单以契约 [`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) §11.7 为准；
  本节是运维视角、实现映射与证据。**拒绝语义、HTTP 状态码、错误码全部不变**。
- 来源：SEC 观察项 `sec-g1-b-remediation-review.md` §11（O-1 / O-5 / O-6 / O-7）与威胁模型 L3。

### 12.1 L3：受众拒绝审计的会话关联（只采信可验证来源）

问题：受众校验在 claims（第 2 步）失败，**早于**会话绑定（第 5 步），所以拒绝时
`sessionId/taskId/grantId/delegatedBy` 恒为 null；`aud` 越界时 `tokenAudience` 也缺失。

修复（`pep.ts` → `authority.ts`）：

| 事实来源 | 是否写入 actor 字段 | 实现 |
|---|---|---|
| 已验签 token `sub`/`tenantId` | 是 | `runtimeAuditTokenFacts()`（验签失败 → null，不用明文 payload） |
| token `aud`（含越界值） | 只写 `details.tokenAudience` + `tokenAudienceRegistered` | 读自已验签 payload；越界也记录 |
| 请求声明 `sessionId` + Manifest 复核 | 是（补 `sessionId/grantId/delegatedBy/taskId`） | `deriveRuntimeSessionCorrelationForAudit()` 复用 `bindRuntimeSession()` 全量检查：ACTIVE / 租户 / 资源 / 租约 / 纪元 / Grant / principal；`taskId` 需 `task_run.session_id` 一致 |
| 请求声明但复核不通过 | **否（不落库）** | actor 保持 null；写 `correlationVerified=false` + 服务端 `correlationReason`（`RUNTIME_SESSION_NOT_FOUND` / `RUNTIME_DELEGATION_MISMATCH` / `TOKEN_UNVERIFIED` / `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` …） |
| 全局门（`onRequest`） | 无声明可关联 | 不解析请求体；仍是 `sub`/`tenantId` |

- **enforce 与 shadow 共用同一审计入口**：路由 PEP 的 enforce 拒绝（`deny()`）在
  `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 时也走 `recordRuntimeAudienceDenialAudit`（`shadowFolded=false`），
  因此生产 enforce 路径同样有 `tokenAudience` / 会话关联 / `requestIdTag`；**审计写失败仍 503**
  （RI-12 不变）。
- 未验证的声明值**不写 details**（避免“看起来像已绑定会话”）；只写布尔与原因码。
- 会话关联不参与授权，也不构成放行路径。

### 12.2 O-1：`details` 展开顺序 + `requestId` 非明文关联

- `recordRuntimeAudienceDenialAudit` 先展开调用方 `details`，**最后**展开服务端事实，调用方不能
  覆盖 `requestUrl` / `requestIdTag` / `tokenAudience` / `routeTemplate` 等（未来新增调用点也安全）。
- 全局门只传 `resolution`：`resource` / `routeTemplate` / `endpointId` / `resolutionReason` /
  `resolvedAudience` 由审计入口按解析结果自建（`resource` 不再由调用点拼装）。
- `requestId` 明文不落库；新增 `details.requestIdTag = "rid_" + sha256("eaagp/audit/request-id/v1\n" + requestId)[0..32]`。
  同一 requestId 恒得同一 tag（跨行/跨 gate 可关联）；反查命令见契约 §11.7.2。
- 未路由拒绝的行数另行限速（§12.3），两者配合：行数有界 + 每行可关联。

### 12.3 O-5：未路由拒绝审计的行数边界（窗口限速，不改变拒绝）

- 只作用于 `resolutionReason ∈ {UNROUTED, NON_CANONICAL_PATH}`（路径空间无界）；已登记/未登记**路由**
  的拒绝仍逐条写（不影响 RI-03/AC4 既有证据）。
- 键 = `tenantId + runtimeIdentity + resource`，其中 **`resource` 维度不含 METHOD**（R-1，
  2026-12-02）：未路由/非规范路径为常量 `unrouted`；METHOD 只保留在审计 `resource` 中取证。
  上限 **20 行/键/60s**（常量 `RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW` /
  `RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS`），超出只累加；**下一窗口首行**写
  `details.denialAggregation = { windowSeconds, maxRowsPerWindow, windowStart, suppressedCount }`。
- R-2（2026-12-02）：L3 会话关联复核移到限速准入**之后**；被抑制的行不写审计、也不再读
  SessionManifest，避免未路由刷量放大 DB 读。允许写入的行关联逻辑不变。
- 每条请求仍然 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；被抑制的只是审计行。
- 不新增运行期开关；进程内状态、最多 1024 个键（超出淘汰最早窗口键）。
- 残余：①已路由端点的拒绝仍随请求数线性增长；②流量在窗口结束前停止时，最后的抑制计数不会
  生成聚合行（不引入定时器）；③多副本各自限速（总量 ≤ 副本数 × 上限/窗口）。

### 12.4 O-6：`details.requestUrl` 的 query 保留/截断策略（明确口径）

顺序固定：**先 query 脱敏 + 逐项截断，再整体截断**。

| 项 | 规则 / 标记 |
|---|---|
| 敏感 query 键（token/access_token/secret/password/key/apikey/sig/signature/authorization/credential/assertion/code/ticket/cookie/session(id)/nonce/otp/jwt 等，解码后按规范化键名匹配） | 值 → `[REDACTED]`，标 `requestUrlQueryRedacted=true` |
| 其余 query 值 | 逐项 ≤64 字符（含 `…`），标 `requestUrlQueryValueTruncated=true` |
| 整体 | ≤512 字符（含 `…`），标 `requestUrlTruncated=true` |
| **原始长度（O-2）** | `details.requestUrlOriginalLength`：去首尾空白后的输入 URL 长度（整数、code unit），在去 fragment/脱敏/截断之前计算；仅长度事实、不含原文 |
| fragment | 不进入审计文本，但计入 `requestUrlOriginalLength` |
| `resource` | **永不含 query**（只由 `METHOD + 路由模板` 或常量 `METHOD unrouted` 构成） |

实现：`audit-input.ts` 的 `boundAuditUrlDetails()`；纯函数用例见
`g1b-audit-input-bounds.test.mjs`，生产落库用例见 `p1-7b`。

### 12.5 O-7：`maxParamLength` 414 的应用层审计 —— **NOT POSSIBLE（已实测）**

- Fastify 默认 `maxParamLength=100`；超长参数在**路由器层**直接 414，`onRequest` / `onError` /
  `setErrorHandler` / `onSend` / `onResponse` **全部不执行** → 应用层无法写审计行。
- 唯一框架层入口是 server 工厂选项 `frameworkErrors`（路由前接管 `FST_ERR_MAX_PARAM_LENGTH` /
  `FST_ERR_BAD_URL` / `FST_ERR_ASYNC_CONSTRAINT` **全部**框架错误）。**本卡不采用**：
  ① 需自己构造 Fastify 实例，与「生产装配 = 测试装配」约定冲突（测试均传 `providedApp`）；
  ② 必须逐字复制三类默认响应；③ 会在鉴权之前写审计库（未认证主体可触发写库，与 O-5 相悖）。
- 结论：**应用层审计 NOT POSSIBLE**；414 仍照常拒绝（方向是拒绝，不构成绕过），只是不产生
  `runtime_audit_event`。观测面在反向代理/访问日志或网络层指标（不在本仓库范围）。
- 回归：`g1b-o7-max-param-length.test.mjs`（2 用例）钉住该边界；Fastify 升级若改变行为会失败。

### 12.6 实现映射

| 文件 | 改动 |
|---|---|
| `governance/src/runtime-identity/audit-input.ts` | O-6 query 脱敏/逐项截断 + `BoundedAuditUrl` 标记；O-1 `auditRequestIdTag()`；O-5 `isUnboundedAudienceDenialResolution()`；**O-2** `originalLength`；**R-1** `endpointAudienceAuditThrottleResource()`（键资源维度不含 METHOD） |
| `governance/src/runtime-identity/audit-throttle.ts` | **新增**：O-5 窗口限速（确定性、进程内、有界状态表）；**R-1** `runtimeAudienceDenialThrottleKey()`（`tenant + identity + 不含 METHOD 的 resource`） |
| `governance/src/runtime-identity/authority.ts` | **新增** `deriveRuntimeSessionCorrelationForAudit()`：拒绝后只读派生会话关联（复用 `bindRuntimeSession`，永不抛错/永不授权） |
| `governance/src/runtime-identity/pep.ts` | `runtimeAuditTokenFacts()`（含越界 aud）；`recordRuntimeAudienceDenialAudit()` 重写（关联 / 顺序 / 限速 / 标记）；**R-2** 准入在 L3 关联之前；**O-2** 写 `requestUrlOriginalLength`；路由 PEP enforce 的 `deny()` 对受众拒绝复用同一入口 |
| `governance/src/global-runtime-auth.ts` | 全局门只传 `resolution`（resource/诊断字段由入口自建） |
| `governance/src/runtime-identity/index.ts` | 导出 `audit-throttle` |

### 12.7 复跑证据（2026-12-01 初版 / 2026-12-02 补遗后复跑；工作目录 `governance/`，node 全路径 v24.19.0）

| 套件 / 命令 | 结果 |
|---|---|
| `g1b-endpoint-audience-registry.test.mjs` | **11/11 pass** |
| `g1b-audit-input-bounds.test.mjs` | **10/10 pass**（原 8 + O-2 长度事实 1 + R-1 限速资源维度 1） |
| `g1b-audit-denial-correlation.test.mjs` | **12/12 pass**（原 10 + R-1 方法轮换 1 + R-2 抑制后不读会话 DB 1；原 O-1 用例增补 O-2 覆盖断言） |
| `g1b-o7-max-param-length.test.mjs` | **2/2 pass**（414 无钩子；frameworkErrors 边界记录） |
| `g1b-hasroute-failclosed.test.mjs` | **4/4 pass** |
| `p1-runtime-resolve.test.mjs` | **35/35 pass**（G2 shadow 用例 L3 真实 PostgreSQL 会话关联断言：actor 补齐 session/task/grant/delegatedBy） |
| `p1-7b-bearer-rit.test.mjs` | **17/17 pass**（O-5 生产装配限速；O-2 断言长 URL 的 `requestUrlOriginalLength`） |
| `p17-rit-pep.test.mjs` | **15/15 pass**（RI-03b tokenAudience/requestIdTag/关联断言） |
| `p1-16-qms-mcp-http.test.mjs` | **19/19 pass** |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0（0 error）** |

真实性边界：L3 会话关联的**正例**由真实 PostgreSQL 证明（`p1-runtime-resolve` G2 shadow 用例：
actor 补齐 `sessionId/taskId/grantId/delegatedBy`，且值来自 SessionManifest 而不是请求声明）；
`g1b-audit-denial-correlation` 用桩 DB + 进程内 Ed25519 测试密钥覆盖**负例与边界**
（未验签、声明会话不存在、delegatedBy 不一致、`aud` 越界、调用方覆盖尝试、O-5 窗口聚合）。
其他受众拒绝/审计证据来自 `p17-rit-pep`（enforce 路由 PEP）与 `p1-7b`（全局门生产装配）。
未做真机、未部署、未切 enforce。

### 12.8 未整改 / 残余

| 项 | 状态 |
|---|---|
| C1 `RUNTIME_IDENTITY_MODE=enforce` | **NOT RUN**（部署窗口，本卡未切） |
| C4 AC7/AC8 | **NOT RUN**（未授权部署） |
| O-2 `requestUrlOriginalLength` | **FIXED（2026-12-02）**：仅长度事实；见 §12.9 |
| R-1 限速键含 METHOD | **FIXED（2026-12-02）**：键资源维度不含 METHOD；见 §12.9 |
| R-2 限速未抑制 L3 DB 读 | **FIXED（2026-12-02）**：关联复核移到准入之后；见 §12.9 |
| O-7 414 审计 | **NOT POSSIBLE（应用层，已实测）**；见 §12.5 |
| 已路由端点的拒绝行数 | 仍随请求数线性增长（O-5 只覆盖未路由/非规范路径） |
| 多副本限速 | 每副本各自限速，非全局配额 |

### 12.9 复查补遗：O-2 / R-1 / R-2（2026-12-02）

- 授权边界：只改 `governance/src/runtime-identity/*`、测试与文档；**未部署、未改 `.env.prod`/compose/
  容器 env、未切 `RUNTIME_IDENTITY_MODE`、未开任何 gate、未改生产数据**。
- 来源：SEC 复评 [`sec-g1-ol-review.md`](./sec-g1-ol-review.md) §6（O-2 为上轮建议；R-1/R-2 为残余）。
- 契约口径：`phase2-p1-runtime-identity-audit.md` §11.7.3 / §11.7.4 / §11.7.6。

| 项 | 实现 | 证据 |
|---|---|---|
| **O-2** | `BoundedAuditUrl.originalLength`；审计 `details.requestUrlOriginalLength` = 去首尾空白后的原始 URL 长度（code unit，去 fragment/脱敏/截断之前）；只在 `requestUrl` 存在时写入，整数、不含原文 | `g1b-audit-input-bounds`「O-2…」；`g1b-audit-denial-correlation` O-1 用例（伪造值被服务端事实覆盖）；`p1-7b` 生产装配长 URL 断言 |
| **R-1** | `endpointAudienceAuditThrottleResource()` 返回路由模板或常量 `unrouted`（**不含 METHOD**）；限速键 = `runtimeAudienceDenialThrottleKey({tenantId, runtimeIdentity, resource})`；审计 `resource` 仍为 `METHOD 模板/常量` | `g1b-audit-input-bounds`「R-1…」；`g1b-audit-denial-correlation`「R-1…」（方法轮换 25 次仍只写 20 行） |
| **R-2** | 限速准入在 L3 关联之前：先按 `actorBase(tenantId, runtimeIdentity)` 取准入；被抑制立即返回 `true`（拒绝已发生），**不执行** `deriveRuntimeSessionCorrelationForAudit`；允许写入的行再关联 | `g1b-audit-denial-correlation`「R-2…」（20 行后 5 次抑制，DB 查询数不增；允许行 `correlationVerified=true`） |

**影响分析**

| 维度 | 变化 | 结论 |
|---|---|---|
| 限速 | 未路由拒绝的键从 `(tenant, identity, METHOD+unrouted)` 收缩为 `(tenant, identity, unrouted)`；20 行/60s 成为真实每主体上限（不再 × 方法数） | 更严、仍是有界；401/错误码/拒绝时序不变 |
| 审计 | 每行新增一个整数字段 `requestUrlOriginalLength`；不写入任何 URL 原文/query 值 | 行大小仍受既有 512/256 上限约束；仅排障可见 |
| 性能 | 被抑制的未路由请求不再执行 SessionManifest 查询（约 3+ SQL/次）；允许的 20 行行为不变 | 刷量场景显著降低 DB 读；鉴权与审计写入路径无新增 IO |
| 兼容性 | 纯增量字段/内部键构造；无 DB migration、无配置/开关变更 | 旧消费者忽略新字段即可；回滚 = revert 本提交 |

未覆盖：多副本部署的总量仍为 `副本数 × 20/窗口`；已路由端点拒绝仍逐条写；O-7 仍为应用层
NOT POSSIBLE。**未部署、未切 enforce、未改生产配置**。

生产准入结论不变：**NOT ADMITTED**（C1 / C4 未完成，未部署）。
