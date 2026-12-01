# G1-B 端点受众注册表 QA 独立验收报告

- 卡号：G1（`RUNTIME_RESOLVE_BEARER_GATE_AUDIENCE`，方案 B — 路由专用受众门）
- 受审提交：`b3a3b5d`（`feat(sec): G1-B endpoint audience registry for pure-bearer runtime resolve`）
- 仓库基线：HEAD = `b3a3b5d`，分支 `feat/eaagp001-ontology-skill`（`git rev-parse HEAD` 复核一致）
- 被验文档：[`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md)、[ADR-0021](../adr/0021-endpoint-audience-registry.md)、[契约 §11/§12](../contracts/phase2-p1-runtime-identity-audit.md)
- 执行：EAAGP QA Agent（Human 授权：**只读 + 测试**；不部署、不改代码、不改 `.env.prod`/compose/容器 env/gate/enforce、不 push）
- 日期：2026-12-01（Asia/Shanghai）
- 环境：Windows / `C:\Program Files\nodejs\node.exe` v24.19.0 / fastify 5.12.7 / tsx 4.23.15 / 工作目录 `governance/`
- 方法：① 复跑指定测试矩阵 + `tsc`；② 独立静态审查（`git show b3a3b5d` 逐文件 diff + 调用点 grep 核对）；③ 独立 Fastify 探针（自写脚本，**不复用**项目测试夹具）

---

## 1. 结论

**PASS WITH GAPS**

| AC | 结论 | 依据（详见 §4） |
|---|---|---|
| AC1 正向（纯 Bearer resolve 打通） | **PASS（测试进程）** | `p1-runtime-resolve` AC1 用例：无客户端证书、仅 Bearer RIT → 生产门放行 → 200 |
| AC2 受众隔离（RI-03/ERP/QMS） | **PASS** | `p17-rit-pep` RI-03（**原用例未放宽**）+ 新增 RI-03b；`p1-16` QMS；`p1-7b` 生产装配 3 用例 |
| AC3 失败路径 | **PASS** | 401 RUNTIME_IDENTITY_REQUIRED / 401 RUNTIME_LEGACY_JWT_FORBIDDEN / 403 SCOPE_DENIED / 403 TENANT_MISMATCH 全绿 |
| AC4 审计 | **PASS** | 受众拒绝写 `runtime_audit_event` DENY；`audienceGate` / `shadowFolded` 可辨；actor 来自已验签 token |
| AC5 回归 | **PASS** | 13 套件全绿（详见 §3）+ `tsc` 0 error；`p1-runtime-resolve` 35 用例（≥31） |
| AC6 契约/ADR | **PASS** | 契约 §11.1–§11.5、§12 更正、ADR-0021 决策 1–7 与代码逐条一致（§5.6） |
| AC7 生产边界 | **NOT RUN（未授权部署）** | 见 §4.7 |
| AC8 回滚 | **NOT RUN（未部署，无回滚窗口）** | 见 §4.8 |

一句话结论：实现与 ADR-0021 / 契约 §11/§12 一致，**受众隔离未被放宽**（6 处路由级 RIT 消费点 + 1 处全局门，7/7 与注册表一致），纯 Bearer resolve 在测试进程打通；**生产准入仍 NOT ADMITTED**，8 项非阻断缺口见 §6。

---

## 2. 验证边界

| 项 | 状态 |
|---|---|
| 代码改动 | **无**（本次仅新增本报告；`git status` 中受审路径无 tracked 变更） |
| 生产部署 / 镜像重建 | 未执行 |
| `.env.prod` / compose / 容器 env | 未读取、未修改（`git show b3a3b5d --name-only` 无 `.env.prod`/`deploy/`/compose 文件） |
| `RUNTIME_IDENTITY_MODE` / `ALLOW_ADMIN_ISSUE` / `AUTH_DISABLED` | 未改；测试内仅进程级 `process.env` 注入 |
| push / 合并 | 未执行（提交说明见文末） |
| 真实性边界 | RIT 为进程内 Ed25519 **测试密钥**；ERP/QMS 为 **mock 适配器 / 桩 DB**；DB 为 embedded-postgres。**不构成生产验收** |

本次复跑**未观察到任何 flaky 重试**：每个套件单次执行即全绿（§3 表内为单次结果）。

---

## 3. 测试复跑（AC5 主证据）

命令（工作目录 `E:\work\deepseek harness\governance`，逐套件独立进程）：

```powershell
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/<suite>.test.mjs
& "C:\Program Files\nodejs\node.exe" node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```

| # | 套件 | tests | pass | fail | exit | 耗时 |
|---|---|---|---|---|---|---|
| 1 | `g1b-endpoint-audience-registry.test.mjs` | 11 | **11** | 0 | 0 | 0.7s |
| 2 | `p1-runtime-resolve.test.mjs` | 35 | **35** | 0 | 0 | 24.4s |
| 3 | `p1-7b-bearer-rit.test.mjs` | 16 | **16** | 0 | 0 | 22.8s |
| 4 | `p17-rit-pep.test.mjs` | 15 | **15** | 0 | 0 | 21.5s |
| 5 | `p17-rit-token.test.mjs` | 14 | **14** | 0 | 0 | 0.4s |
| 6 | `p1-16-qms-mcp-http.test.mjs` | 19 | **19** | 0 | 0 | 0.9s |
| 7 | `p07-erp-mcp-transport.test.mjs` | 14 | **14** | 0 | 0 | 1.4s |
| 8 | `p07-erp-mcp-decisions-db.test.mjs` | 8 | **8** | 0 | 0 | 23.2s |
| 9 | `p07-erp-adapter-mode-guard.test.mjs` | 5 | **5** | 0 | 0 | 0.9s |
| 10 | `p1-12-node-tasks.test.mjs` | 10 | **10** | 0 | 0 | 0.8s |
| 11 | `p1-10-manifest-wiring.test.mjs` | 13 | **13** | 0 | 0 | 23.0s |
| 12 | `gw03-request-id.test.mjs` | 8 | **8** | 0 | 0 | 2.5s |
| 13 | `p17-rit-authority.test.mjs` | 14 | **14** | 0 | 0 | 24.6s |
| — | ERP 回归小计（7+8+9） | 27 | **27** | 0 | 0 | — |
| — | `tsc -p tsconfig.json --noEmit` | — | — | — | **0** | 3.5s |

- **合计 182 用例，182 pass / 0 fail**；13 个进程 exit code 全为 0。
- `tsc` stdout/stderr **均为 0 字节**（无任何输出 = 0 error），exit code 0。
- 与实现文档 §6 声明逐项吻合：11 / 35 / 16 / 15 / 14 / 19 / 27 / 10 / 13 / 8 / 14，**无注水、无降级**。
- 日志（本地、`.tmp/` 已 gitignore，不提交）：`E:\work\deepseek harness\.tmp\qa-g1b\`；`tsc.log` sha256 前 16 位 `E3B0C44298FC1C14`（空文件哈希，证明 0 输出）。

---

## 4. AC1–AC8 逐条证据

### 4.1 AC1 正向：纯 Bearer（无 mTLS）resolve → 200

命令：`node --import tsx --test test/p1-runtime-resolve.test.mjs`（35/35 pass）

用例：`AC1（G1-B）：无 mTLS、仅 Bearer RIT（aud=eaagp-runtime-resolve）→ 生产受众门放行，POST /api/v1/runtime/resolve 200` ✔

- 装配使用**生产同一实现** `registerGlobalRuntimeIdentityGate`（`p1-runtime-resolve.test.mjs` 的 `withProductionGate`，与 `index.ts:111` 同一函数），而非测试自建门。
- 断言：`statusCode=200`；`schemaVersion='eaagp.runtime-resolve-result/v1'`；`decisionId` 以 `dec_` 开头；`auditId` 以 `ra_` 开头；`dataComplete=true`；`items.length>0`。
- 附带：`R2` 编码变体用例 `POST /api/v1/runtime/%72esolve` 同样 200，证明路由器解码后仍选 resolve 受众。

### 4.2 AC2 受众隔离（RI-03 / ERP / QMS / 双向）

| 用例 | 套件 | 断言要点 |
|---|---|---|
| `RI-03: a runtime-resolve token replayed at the gateway is rejected (audience mismatch)` ✔ | `p17-rit-pep` | **原用例保留**：resolve 受众 token 打 `/gateway/mcp/check` → 401 AUDIENCE_MISMATCH |
| `RI-03b (ERP, G1-B): …replayed at the ERP tool gate is rejected and audited` ✔ | `p17-rit-pep` | 401 + `error.data.code` = AUDIENCE_MISMATCH + DENY 审计（`runtime:node:node-001` / `tenant-a`） |
| `RIT（enforce）受众隔离（G1-B）：…打 QMS 工具门 → 401 + DENY 审计` ✔ | `p1-16-qms-mcp-http` | 401 + `adapter.calls=0`（未触达 QMS 适配器）+ DENY 审计 |
| `G1-B/RI-03（生产装配）：…打 /gateway/mcp/check → 401，不进入路由` ✔ | `p1-7b-bearer-rit` | 401 + `authorization_decisions` 计数不变（**PDP 之前即拒绝**）+ 审计 `endpointId=gateway.mcp.check` |
| `G1-B/AC2（生产装配）：gateway 受众 token 打 resolve → 401` ✔ | `p1-7b-bearer-rit` | 反向隔离：`resolvedAudience=eaagp-runtime-resolve`、`tokenAudience=eaagp-gateway` |
| `G1-B 默认策略（生产装配）：未登记端点按 gateway 校验` ✔ | `p1-7b-bearer-rit` | `/api/v1/nodes` + resolve token → 401，`resolutionReason=ROUTE_NOT_REGISTERED` |

**关键复核**：`p17-rit-pep` 的 RI-03 原用例**未被削弱**。该文件 diff 的删除行只有 2 条（旧 `import { generateKeyPairSync }`、旧 `Fastify({ logger: false })`），均非断言；新增内容为 `randomUUID` 的 `genReqId` 对齐 + RI-03b 用例。不存在「把断言改宽/改弱」的改动。

### 4.3 AC3 失败路径（沿用 + 回归）

`p1-runtime-resolve` 全绿用例摘录：

- `无 RIT → 401 RUNTIME_IDENTITY_REQUIRED（不返回任何内容）` ✔
- `HTTP P1：无凭据 → 401 RUNTIME_IDENTITY_REQUIRED（不返回 CHUNK）` ✔
- `HTTP P1：human admin JWT 不是运行身份 → 401 RUNTIME_LEGACY_JWT_FORBIDDEN + DENY 审计` ✔
- `HTTP P1：错误 scope 的合法 RIT → 403 RUNTIME_IDENTITY_SCOPE_DENIED` ✔
- `HTTP P1：跨租户 RIT（node-b / tenant-b）→ 403 RUNTIME_IDENTITY_TENANT_MISMATCH` ✔
- `P3：Lease 过期 → 403 RT_LEASE_EXPIRED；revocationEpoch 落后 → 403 RT_REVOCATION_EPOCH_STALE` ✔
- `跨租户：RIT 租户与会话不一致 → 403；索引构建租户漂移 → 409` ✔

### 4.4 AC4 审计（G2：shadow 可折叠响应，不可折叠审计）

**行为证据**：

| 用例 | 断言 |
|---|---|
| `G2/AC4（G1-B）：shadow 只折叠响应、不折叠审计` ✔ | 响应仍 `401 RUNTIME_IDENTITY_REQUIRED`；审计 `+1` 行 `reason_code=AUDIENCE_MISMATCH AND details->>'shadowFolded'='true'`；`outcome=DENY`、`runtime_identity=runtime:node:<NODE_ID>`、`tenant_id=<TENANT>`；`details` 断言 `audienceGate='route-pep'`、`shadowFolded=true`、`endpointAudience='eaagp-runtime-resolve'`、`tokenAudience='eaagp-gateway'` |
| `AC2（G1-B）…且 DENY 审计可辨` ✔ | `audienceGate='endpoint-registry'`、`resolvedAudience`、`endpointId='runtime.resolve'`、`tokenAudience`、`action='runtime.endpoint.audience'` |
| `p1-7b` 生产装配 RI-03 用例 ✔ | `details.endpointId`/`resolvedAudience`/`tokenAudience` 落库；`action='runtime.endpoint.audience'` |

**实现审查**（`pep.ts:210-244`、`:336-353`；`global-runtime-auth.ts:115-133`）：

- `recordRuntimeAudienceDenialAudit` 内层 `try/catch` 返回 `false`，**审计失败不改变拒绝语义**（不会把 401 变 503，也不会把 shadow 折叠变 503）→ 符合「best-effort」。
- actor：`runtimeAuditActorOfVerifiedToken`（`pep.ts:152-166`）**只在验签通过**时取 `sub`/`tenantId`，其余四字段为 null；未验签才回退 `legacyRuntimeActorOf(req?.auth, { label: 'runtime-audience-denied' })` —— **未使用** `legacy-human-jwt` 占位，与文档 §5/契约 §11.5 一致。
- 全局门只在 `failure.code === RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 时写审计，其他失败沿用原形状，未扩大写面。

### 4.5 AC5 回归

见 §3：13 套件 182/182、`tsc` 0 error。其中 `p1-runtime-resolve` 35 用例 > 卡内最低要求 31。

### 4.6 AC6 契约 / ADR 一致性

契约 `docs/contracts/phase2-p1-runtime-identity-audit.md` 新增 §11（11.1 矩阵 / 11.2 注册表与默认策略 / 11.3 路径规范化 / 11.4 RI-03 不变+扩展 / 11.5 审计）与 §12（§10 过时陈述更正），并在变更记录追加 2026-11-30 行，明确「**不改变** §2.1 claims 与 §7 错误码」。

逐条核对（代码 ↔ 文档）：

| ADR-0021 决策 | 代码事实 | 判定 |
|---|---|---|
| 1. 显式注册表 `{id,method,path,audience,module,registrar}` | `audience-registry.ts:54-117`（接口 `:54`、条目 `:68-117`，6 条，`Object.freeze` 双层冻结） | 一致 |
| 2. 路由注册时声明，不一致 = 启动期缺陷 | `declareEndpointAudience`（`:279`）+ 5 个文件 6 处声明 | 一致 |
| 3. 每次请求只选**一个**受众，以路由模板为权威键 | `resolveEndpointAudience`（`:204-243`）返回 `{audience: string}`，非数组；`global-runtime-auth.ts:75-88` 传单值 | 一致 |
| 4. 全部路由注册后启动断言，6 类不一致即失败 | `index.ts:200` → `audience-registry.ts:332-391` | 一致 |
| 5. resolve 路由级受众/session binding/租户/scope/PDP 全保留 | `runtime-resolve.ts:676-690`（`audience=RUNTIME_RESOLVE_AUDIENCE`、`sessionBinding:'required'`、`requireSession:true`、`requiredScope`），`:728-755` 租户/纪元 | 一致 |
| 6. RI-03 语义不变，扩展 ERP/QMS | §4.2 六条用例 + 原用例零放宽 | 一致 |
| 7. 受众拒绝必须可辨 DENY 审计（shadow 不折叠审计） | §4.4 | 一致 |

### 4.7 AC7 生产边界 — **NOT RUN**

原因（实质）：本卡授权范围 = 设计 + 代码 + 测试，**明确不含生产部署**；本次 QA 授权 = 只读 + 测试。未执行：镜像重建、`docker compose up`、`.env.prod` sha 对比、`healthz` 探测、容器 env 导出、`RUNTIME_IDENTITY_MODE=enforce` 切换。上述属 **D2 部署窗口**（另一授权）。文档 §7 AC7 行同样标注 NOT RUN，**未虚报**。本报告不构成生产准入结论：HTTP 入口仍 **NOT ADMITTED**。

### 4.8 AC8 回滚 — **NOT RUN**

原因：未部署 → 无回滚演练窗口。**静态核对**回滚路径成立：本卡无 SQL 迁移、无 schema 变更（`git show --name-only` 无 `migrations/`），回滚 = `git revert b3a3b5d` + 重建镜像 + 重跑 `p17-rit-pep`/`p1-runtime-resolve`/`g1b-endpoint-audience-registry`。**未演练 = 未验证**，不得据本行宣称回滚可用。

---

## 5. 独立代码审查

### 5.1 注册表 ↔ 真实 RIT 消费点（QA 自查，不依赖测试）

`grep` 全仓 `authorizeRuntimeOperation\(|authenticateRuntimeIdentity\(` → **6 处 `authorizeRuntimeOperation` 调用点 + 1 处全局门 `authenticateRuntimeIdentity`**，全部登记：

| 消费点 | 位置 | 实际 `audience` | 注册表条目 | 判定 |
|---|---|---|---|---|
| 全局门（纯 Bearer） | `global-runtime-auth.ts:85` | `resolution.audience`（单值） | 按请求解析 | 一致 |
| resolve 路由 | `delivery/runtime-resolve.ts:676-678` | `RUNTIME_IDENTITY_RESOLVE_AUDIENCE` | `runtime.resolve` / resolve | 一致 |
| gateway 工具门 | `gateway.ts:686-688` | `RUNTIME_IDENTITY_GATEWAY_AUDIENCE` | `gateway.mcp.check` / gateway | 一致 |
| ERP 工具门 | `integrations/erp-mcp-http.ts:318-320` | gateway（`requiredScope` 另判 `erp.tool.invoke`） | `erp.mcp` / gateway | 一致 |
| QMS 工具门 | `integrations/qms-mcp-http.ts:508-510` | gateway（`requiredScope` 另判 `qms.tool.invoke`） | `qms.mcp` / gateway | 一致 |
| 节点心跳 | `fleet-v1.ts:593-595` | gateway | `fleet.node.heartbeat` / gateway | 一致 |
| 实例心跳 | `fleet-v1.ts:684-686` | gateway | `fleet.runtime-instance.heartbeat` / gateway | 一致 |

补充：`attachRuntimeIdentityToRequest` 的挂载只跟随上述认证结果，无独立受众路径。

### 5.2 默认策略未被误实现为「放宽」

- `ENDPOINT_AUDIENCE_DEFAULT = RUNTIME_IDENTITY_GATEWAY_AUDIENCE`（`audience-registry.ts:52`）；`resolveEndpointAudience` 的 4 类分支（`REGISTERED` / `ROUTE_NOT_REGISTERED` / `UNROUTED` / `NON_CANONICAL_PATH`）中**只有 `REGISTERED` 能返回非默认受众**。
- 返回值类型是 `audience: RuntimeIdentityAudience`（标量），`EndpointAudienceResolution` 无数组字段 → 结构上不可能把允许集交给校验器。
- 与修复前行为对照：`git show b3a3b5d -- governance/src/index.ts` 显示旧门是 `audience: RUNTIME_IDENTITY_AUDIENCE = 'eaagp-gateway'` 硬编码；新门对未登记端点解析为 gateway → **非 resolve 端点行为逐字不变**。

### 5.3 路径模板（R2）— QA 独立探针

自写脚本（`governance/.tmp-qa-probe-g1b*.mjs`，**已删除**，可据本报告复现）：仅 `import Fastify` + `resolveEndpointAudience`，在 `onRequest` 读取 `req.routeOptions.url` 并解析受众，`app.inject` 逐形态请求。探针 #1 注册 `POST /api/v1/runtime/resolve`；探针 #2 另注册两个 `:id` 心跳路由（表中末两行来自探针 #2）。实测输出：

```text
POST /api/v1/runtime/resolve            status=200 routeOptions=/api/v1/runtime/resolve            aud=resolve   REGISTERED
POST /api/v1/runtime/%72esolve          status=200 routeOptions=/api/v1/runtime/resolve            aud=resolve   REGISTERED
POST /api/v1/runtime/resolve/           status=404 routeOptions=null                               aud=gateway   NON_CANONICAL_PATH
POST /api/v1/runtime/resolve/extra      status=404 routeOptions=null                               aud=gateway   UNROUTED
GET  /api/v1/runtime/resolve            status=404 routeOptions=null                               aud=gateway   UNROUTED
POST //api/v1/runtime/resolve           status=404 routeOptions=null                               aud=gateway   NON_CANONICAL_PATH
POST /api/v1/runtime/resolve?x=1        status=200 routeOptions=/api/v1/runtime/resolve            aud=resolve   REGISTERED
GET  /api/v1/nodes                      status=200 routeOptions=/api/v1/nodes                      aud=gateway   ROUTE_NOT_REGISTERED
POST /api/v1/nodes/node-001/heartbeat   status=200 routeOptions=/api/v1/nodes/:id/heartbeat         aud=gateway   fleet.node.heartbeat (REGISTERED)
POST /api/v1/runtime-instances/ri-42/heartbeat status=200 routeOptions=/api/v1/runtime-instances/:id/heartbeat aud=gateway fleet.runtime-instance.heartbeat (REGISTERED)
```

结论（独立于项目测试）：

1. `onRequest` **确实在路由之后执行**且 `routeOptions.url` 可用（否则 AC1 不可能 200）。
2. `%72esolve` 被路由器解码为 resolve 模板 → 若按 `req.url` 逐字比较会**漏判**，本实现的选键（路由模板）是必要的。
3. 尾斜杠/前缀/方法/`//` 变体一律 `routeOptions=null` → 默认 gateway（**fail-closed 方向**：resolve token 在这些形态上被拒，不会误发 resolve 受众）。
4. `:id` 动态模板按**模板**命中注册表（两个心跳），模板参数不影响判定。
5. 未匹配路由（404）时 `onRequest` **仍执行**：门会按默认 gateway 校验并（对 resolve token）返回 401，而非静默 404 放行到未定义 handler —— 无「绕过门」路径。

### 5.4 启动断言（6 类失败条件）

`audience-registry.ts:332-391`：逐条实现 + `g1b` 11 用例覆盖：

| # | 失败条件（文档 §3.4） | 代码行 | 用例 |
|---|---|---|---|
| 1 | 注册表条目无对应声明（多余/过期） | `:377-382` | `注册表多出未声明端点 → 启动失败（extra）` |
| 2 | 声明不在注册表（缺失） | `:364-368` | `缺少路由声明 → 启动失败（missing）` |
| 3 | 声明受众/id ≠ 注册表 | `:369-374` | `路由声明的受众与注册表不一致 → 启动失败` |
| 4 | 重复键/非法方法/非法路径/受众越界 | `:340-358` | `declaration：同端点双受众/同 id 双路径/非法路径/非法受众 → 抛错` |
| 5 | app 上无对应 Fastify 路由 | `:354-357`（`hasRoute`） | `注册表有条目但 app 上无对应 Fastify 路由 → 启动失败` |
| 6 | 无任何非默认受众 | `:384-386` | `注册表只有默认受众（resolve 缺失）→ 启动失败` |

装配位置正确：`index.ts:200` 在**全部模块注册之后**、`return app` 之前；`p1-7b`（16 用例）走真实 `buildGovernanceApp`，说明断言行与生产装配一致且不误报。

### 5.5 审计实现（补充审查）

`pep.ts` 新增 105 行、删除 5 行：`runtimeAuditActorOfVerifiedToken`（验签后取 actor）、`recordRuntimeAudienceDenialAudit`（best-effort）、shadow 分支新增 `AUDIENCE_MISMATCH` 可辨审计。删除的 5 行是 `auditIdentityOfToken` 的**内联实现**，改为复用 `runtimeAuditActorOfVerifiedToken`（返回同形状 `{runtimeIdentity, tenantId}` 或 `null`）——是等价重构，**未移除任何断言/拒绝逻辑**。`runtime_audit_event` 写入复用既有 `recordRuntimeAuditEvent`，无 schema 变更。

### 5.6 「隔离未被放宽」的正面证据

- **无允许集外泄**：全仓 grep `audience: RUNTIME_IDENTITY_AUDIENCES` / `audience: RUNTIME_AUDIENCE_REGISTRY` → **0 命中**；`authenticateRuntimeIdentity` 的 `audience` 始终来自单值。
- **resolve 路由二次校验完整**：`runtime-resolve.ts:676-690`（受众 + session binding=required + requireSession + scope）、`:728-732`（租户）、`:743-755`（Lease + 纪元）；全局门通过后**仍**执行这些检查。
- **mTLS 语义未变**：`global-runtime-auth.ts:52-68` 的 mTLS 分支仍在 RIT 分支**之前** `return`，受众由路由级决定（与修复前一致）。
- **其余分支逐字未变**：`PUBLIC_PREFIXES`、`AUTH_DISABLED`、节点注册/心跳租户交叉校验、human token 路径——`git show` 显示为纯移动（旧 `index.ts` 块 → 新 `global-runtime-auth.ts`），仅 RIT 分支加了受众解析与审计。

---

## 6. 缺口与风险

| ID | 等级 | 缺口 / 风险 | 现状与建议 |
|---|---|---|---|
| **QA-G1B-01** | 中（流程，非代码） | **AC7/AC8 未验证**：生产未部署、无回滚演练 | 需 D2 部署窗口另行授权；在完成前 HTTP 入口保持 **NOT ADMITTED**。建议窗口内登记 `.env.prod` sha、`healthz`、容器 env 对比、回滚演练记录 |
| **QA-G1B-02** | 低（可维护性） | 启动断言只比对「注册表 ↔ 声明 ↔ 实际路由」，**无法发现**「某端点以非默认受众消费 RIT 但完全未声明」 | 当前方向仍 fail-closed（该端点会被默认 gateway 校验 → 只拒绝不放宽）。本次 QA 以 grep 人工核对 7/7（6 处路由级调用 + 全局门）一致。建议补一条 CI 静态守卫（扫描 `authorizeRuntimeOperation` 调用点 ↔ 注册表） |
| **QA-G1B-03** | 低（死代码） | `global-runtime-auth.ts:77` 的 `?? (req as any).routerPath`：Fastify 5 已移除 `routerPath` | 无害（恒为 `undefined`）。升版/清理时删除，避免误导读者以为存在第二权威键 |
| **QA-G1B-04** | 低（性能） | 受众拒绝路径在全局门内 `await` 一次 DB 审计写入 | best-effort 且有内层 catch（不会 503），但 DB 慢会抬高 401 延迟。属 AC4 必要代价；建议在容量/延迟评估中登记一道 401 的额外写 |
| **QA-G1B-05** | 信息 | 声明挂在 app 的 `Symbol.for('eaagp.endpoint-audience.declarations.v1')` 属性上；复用同一 Fastify 实例多次 `buildGovernanceApp` 会累积声明 | 生产单次 build 无影响；测试有 `resetEndpointAudienceDeclarations`。仅提示不要在长生命周期实例上反复 build |
| **QA-G1B-06** | 信息 | `normalizeEndpointPath` 只做诊断，不参与选受众；若将来开启 `ignoreTrailingSlash: true`，`/resolve/` 会命中同模板并获得 resolve 受众 | 仍是对同一路由，语义可接受；但开启该选项时必须回归 `g1b` 套件并复核尾斜杠用例（现用例假设 404） |
| **QA-G1B-07** | 信息 | AC1 证据是**测试进程**（embedded-postgres + 测试密钥），非生产真机 | 文档 §6/§7 与 ADR 均如实标注；不得据此宣称生产可用 |
| **QA-G1B-08** | 信息 | `runtime_audit_event.event_id` 内容寻址：同 `requestId+actor+action+resource+outcome` 只落首行 | 生产 requestId 为 UUID，实际不冲突；测试侧已改用 `randomUUID` 对齐（R7） |

**未发现**：越权放行、受众边界被削弱、错误码/状态码回退、既有测试断言被改宽、生产 gate/env 被顺带修改。

---

## 7. 放行建议

1. **代码层：通过**。可进入集成/评审；无需返工。
2. **建议在 D2 部署窗口前**关闭 `QA-G1B-02`（加 CI 静态守卫）与顺手清理 `QA-G1B-03`；二者均非阻断项。
3. **生产准入：NOT ADMITTED**。AC7/AC8 NOT RUN，本次不构成部署批准；`RUNTIME_IDENTITY_MODE=enforce` 与 HTTP 入口开放属 D2 另行授权。
4. 结论口径：**PASS WITH GAPS**——「实现与文档在测试/静态层面可验收」+「生产与回滚未验证」两部分须分开引用，禁止只引用前半句。

---

## 8. 证据索引与提交说明

| 类别 | 位置 |
|---|---|
| 受审提交 | `b3a3b5d`（21 文件，+1684/−130；`git show --stat b3a3b5d`） |
| 生产/部署影响 | 提交内**无** `.env.prod` / compose / `deploy/` / migrations 文件（`git show --name-only`） |
| 测试日志（本地、不提交） | `E:\work\deepseek harness\.tmp\qa-g1b\suite-*.log`、`tsc.log`（`.tmp/` 已 gitignore） |
| 复现命令 | §3 两条命令；探针脚本已删除，可按 §5.3 描述重建（约 40 行） |
| 实现文档 | [`g1-b-endpoint-audience-registry.md`](./g1-b-endpoint-audience-registry.md) |
| 决策 | [ADR-0021](../adr/0021-endpoint-audience-registry.md) |
| 契约 | [phase2-p1-runtime-identity-audit.md §11/§12](../contracts/phase2-p1-runtime-identity-audit.md) |

**提交边界**：本次 QA 仅新增本报告 `docs/ops/qa-g1-b-endpoint-audience-registry.md`；**未修改任何代码/测试/配置**；**未 push**。如需 push 或同步进 `docs/ops/README.md` 索引，请 Human/Manager 明示后再执行。
