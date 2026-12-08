# C1 AC7-08 / AC7-09 负向矩阵（LAB 执行）

- 状态：**LAB EXECUTED / F1–F3 已修复并回归（14/14 PASS，0 `KNOWN_GAP`）**（原 13 PASS + 1 `KNOWN_GAP`，另有 2 项审计字段/关联缺口）
- 日期：2026-12-08（Asia/Shanghai）；F1–F3 修复与回归复跑同日
- 执行环境：LAB；独立 Node 测试进程 + 本地 `embedded-postgres`；**未连接生产 10.0.6.185、未修改生产配置、未切换 enforce**
- 被测代码：`governance` 工作树（原矩阵执行记录 `C1_AC7_HEAD=64b307f`；本文件 §8 记录 F1–F3 修复后的复跑 HEAD）
- 修复提交：**`c96a532`**（只改 `governance/src/runtime-identity/pep.ts` + `governance/test/c1-ac7-negative-matrix.test.mjs`；不含生产配置/部署）
- 原始矩阵提交：`eb43e5c`（当时分支 `docs/d-h-erp-ssh-rotation-runbook`，共享 worktree）
- 变更范围：F1–F3 生产代码 + 回归测试 + 本文档/证据；不改生产代码路径之外的路由语义、不改生产配置
- 关联：C1 复核 [`sec-qa-c1-enforce-review.md`](sec-qa-c1-enforce-review.md) C-3；验收包 [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) §4.1/§5；回滚演练 [`c1-rollback-drill.md`](c1-rollback-drill.md)
- 证据：[`evidence/c1-ac7-negative-20261208/`](evidence/c1-ac7-negative-20261208/README.md)（原始）与 [`evidence/c1-ac7-negative-fix-20261208/`](evidence/c1-ac7-negative-fix-20261208/README.md)（修复后回归）

> **一句话结论：F1–F3 修复后，LAB 的 14 个 AC7-08/09 负向用例全部与 enforce 预期一致（14/14 PASS，0 `KNOWN_GAP`）：mTLS + RIT 的跨租户 `tenantId` 现由证书节点的权威 tenant 拦截为 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`；全部 enforce DENY 审计显式写 `shadowFolded=false`；session 绑定失败的审计携带 `RUNTIME_SESSION_NOT_FOUND` 等具体原因。C-3 核心拒绝路径可判 LAB PASS，AC7-10 的审计字段要求在 LAB 达标；生产 AC7-08/09 仍 `NOT RUN`，生产准入不变（`NOT ADMITTED`）。**

---

## 1. 范围与真实性边界

### 1.1 覆盖

按 Task C-3 与验收包 §5 的负向矩阵，执行：

| 类别 | 本次用例 |
|---|---|
| 无凭据 | 心跳（全局门） |
| human JWT 作运行身份 | gateway 工具门（route PEP） |
| 错 audience | 纯 Bearer resolve→gateway、gateway→resolve；mTLS + resolve 受众→gateway |
| 错 scope | mTLS + `mkt.session.read`→gateway；纯 Bearer 有效工具受众但无工具 scope→gateway |
| 错 tenant | 纯 Bearer（全局门 node tenant 复核）；mTLS + 已签名 RIT（证书节点权威 tenant 拦截，N14） |
| mTLS-only | 已登记节点证书、无 RIT → 心跳 / gateway |
| RIT 过期 / 撤销 | mTLS + 已签名过期 RIT / 已撤销 jti → 心跳 |
| session 绑定失败 | resolve 受众 RIT + 不存在的 `sessionId` → resolve |
| nonce 重放 | 独立跑既有审批 nonce 套件（RIT 本身无 nonce，只有 jti 撤销） |

### 1.2 真实性边界（必须与生产验收区分）

- **mTLS 身份**：测试进程通过**受信代理头** `x-client-cert-fingerprint` 注入已登记节点指纹；这是生产 Caddy 终止 mTLS 后转发证书指纹的**同一代码路径**（`clientCertificateFingerprint`），但**测试进程内没有做真实 TLS 握手**。
- **真实证书握手**：另跑 `governance/scripts/mtls-live-check.mjs`（临时测试 CA、真实 HTTPS/mTLS、已登记节点证书、shadow 模式）证明「真实客户端证书 → 已登记节点身份」链路可用；该脚本**不切 enforce**，不能单独作为 AC7-09 enforce 证据。AC7-09 的 enforce 拒绝由本矩阵 N5/N6 在同一生产身份解析路径上取得。
- **RIT**：进程内 Ed25519 **测试密钥**签发，不是生产密钥；生产密钥未读取、未导出。
- **数据库**：`embedded-postgres`（本地临时目录、随机端口），不使用生产库、不使用其他任务的 compose 容器。
- **未执行**：真实生产请求、生产证书、ERP/QMS/知识 Provider 正向调用、长任务跨 TTL 误拒、生产 5xx/401 观测。
- **进程/容器**：独立 `node --test` 进程；未复用 `deploy-*` / `c1rb-drill-*` 容器。

### 1.3 执行命令

```powershell
cd "E:\work\deepseek harness\governance"
$env:C1_AC7_EVIDENCE_DIR = "E:\work\deepseek harness\docs\ops\evidence\c1-ac7-negative-20261208"
$env:C1_AC7_HEAD = "64b307f"
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/c1-ac7-negative-matrix.test.mjs

# nonce 重放（既有审批套件，独立 embedded PG）
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-decide.test.mjs

# 真实 mTLS 握手/证书登记（shadow；仅证明证书身份链路）
$env:PATH = "C:\Program Files\Git\usr\bin;$env:PATH"
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/mtls-live-check.mjs
```

执行时工作树包含其他并行任务未提交的 `governance/src/pdp.ts`、`route-security.ts`、`delivery/session-api.ts` 修改；本矩阵**未修改**这些文件，但测试运行于该工作树。若需严格按 `64b307f` 复跑，应在干净 worktree 中重跑并记录差异。

**F1–F3 修复后的复跑（2026-12-08）**：命令与上相同，仅把 `C1_AC7_EVIDENCE_DIR` 指向 [`evidence/c1-ac7-negative-fix-20261208/`](evidence/c1-ac7-negative-fix-20261208/README.md)，并追加 `p17-rit-pep` / `p1-7b` / `p1-16` 与 `tsc --noEmit`（§8）。修复只改 `runtime-identity/pep.ts` 与 `test/c1-ac7-negative-matrix.test.mjs`，未触碰上述并行任务文件。

---

## 2. 结果总表（请求 / HTTP / 错误码 / 审计）

> `audit` 均指 `runtime_audit_event`；修复后所有 enforce DENY 行都显式写 `details.shadowFolded=false`（字段缺失即回归失败）。完整 JSON 见 [`fix matrix.json`](evidence/c1-ac7-negative-fix-20261208/matrix.json)；原始 13+1 结果保留在 [`evidence/c1-ac7-negative-20261208/`](evidence/c1-ac7-negative-20261208/README.md)。

| ID | 条件 / 请求 | 预期 | 实际 HTTP | 实际错误码 | 审计 action / reason_code / actor | 判定 |
|---|---|---|---|---|---|---|
| N1 | 无 Authorization、无 mTLS → `POST /api/v1/nodes/node-001/heartbeat` | 401 `unauthorized` | **401** | `unauthorized` | 无（全局门先于 runtime 审计；AC7-10 不适用） | **PASS** |
| N2 | 有效 human JWT → `POST /gateway/mcp/check` | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | **401** | `RUNTIME_LEGACY_JWT_FORBIDDEN` | `gateway.mcp` / `RUNTIME_LEGACY_JWT_FORBIDDEN` / `legacy-human-jwt:human:u.c1-ac7-human`，tenant-a；`shadowFolded=false` | **PASS** |
| N3 | 纯 Bearer `aud=eaagp-runtime-resolve` → gateway | 401 `AUDIENCE_MISMATCH`（全局门） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `runtime.endpoint.audience` / 同码 / `runtime:node:node-001`；`audienceGate=endpoint-registry`，tokenAud=`eaagp-runtime-resolve`，resolved=`eaagp-gateway`；`shadowFolded=false` | **PASS** |
| N4 | 纯 Bearer `aud=eaagp-gateway` → resolve | 401 `AUDIENCE_MISMATCH`（全局门） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `runtime.endpoint.audience` / 同码；`audienceGate=endpoint-registry`，tokenAud=`eaagp-gateway`，resolved=`eaagp-runtime-resolve`；`shadowFolded=false` | **PASS** |
| N5 | 已登记节点证书、无 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REQUIRED` | **401** | `RUNTIME_IDENTITY_REQUIRED` | `runtime.node.heartbeat` / 同码 / `runtime-denied:node:node-001`，tenant-a；`shadowFolded=false` | **PASS** |
| N6 | 已登记节点证书、无 RIT → gateway | 401 `RUNTIME_IDENTITY_REQUIRED` | **401** | `RUNTIME_IDENTITY_REQUIRED` | `gateway.mcp` / 同码 / `runtime-denied:node:node-001`，tenant-a；`shadowFolded=false` | **PASS** |
| N7 | mTLS + `aud=eaagp-runtime-resolve` RIT → gateway | 401 `AUDIENCE_MISMATCH`（route PEP） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`audienceGate=route-pep`，`shadowFolded=false` | **PASS** |
| N8 | mTLS + gateway RIT `scope=[mkt.session.read]` → gateway | 403 `SCOPE_DENIED` | **403** | `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`shadowFolded=false` | **PASS** |
| N9 | 纯 Bearer 有效 gateway RIT、无工具 scope → gateway | 403 `SCOPE_DENIED`（关闭 shadow 绕过点） | **403** | `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`shadowFolded=false` | **PASS** |
| N10 | mTLS + 已签名过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | **401** | `RUNTIME_IDENTITY_EXPIRED` | `runtime.node.heartbeat` / 同码 / `runtime:node:node-001`；`shadowFolded=false` | **PASS** |
| N11 | mTLS + 已撤销 jti → 心跳 | 401 `RUNTIME_IDENTITY_REVOKED` | **401** | `RUNTIME_IDENTITY_REVOKED` | `runtime.node.heartbeat` / 同码 / `runtime:node:node-001`；`shadowFolded=false` | **PASS** |
| N12 | mTLS + resolve RIT + 不存在 `sessionId` → resolve | 409 `RT_SESSION_NOT_ACTIVE` | **409** | `RT_SESSION_NOT_ACTIVE` | `context.resolve` / `RUNTIME_IDENTITY_INVALID` / `runtime:node:node-001`；`details.reasonCode=RUNTIME_SESSION_NOT_FOUND`、`details.sessionId=ses.c1-ac7-does-not-exist`；`shadowFolded=false` | **PASS**（F3 已修复） |
| N13 | 纯 Bearer RIT `tenantId=tenant-b` → node-001（tenant-a）心跳 | 403 `TENANT_MISMATCH` | **403** | `RUNTIME_IDENTITY_TENANT_MISMATCH` | 无（全局门 node tenant 复核先拒绝；不写 runtime 审计） | **PASS** |
| N14 | mTLS（node-001 证书，tenant-a）+ 已签名 RIT `tenantId=tenant-b` → node-001 心跳 | 403 `TENANT_MISMATCH` | **403** | `RUNTIME_IDENTITY_TENANT_MISMATCH` | `runtime.node.heartbeat` / 同码 / token actor `runtime:node:node-001`（tenant-b）；`details.expectedTenantId=tenant-a`（证书节点权威）、`details.tokenTenantId=tenant-b`；`shadowFolded=false`；节点 `last_seen` 未更新 | **PASS**（F1 已修复） |

**合计：14 PASS / 0 KNOWN_GAP；无「无凭据、错 audience、错 scope、过期、撤销、mTLS-only、session 绑定、错 tenant」被放行。** N14 同一测试内还验证实例心跳与 MCP 工具门在同组合下同样 403（三路径共用 `authorizeRuntimeOperation`），见 [`fix matrix.json`](evidence/c1-ac7-negative-fix-20261208/matrix.json)。

---

## 3. 审计与可观测性核对（AC7-10 / C-3 证据要求）

C-3 的验收措辞要求「每用例请求/响应 + 审计行（`shadowFolded=false`）」。修复后实际：

| 指标 | 实际 |
|---|---|
| 有审计行的拒绝用例 | **12 / 14**（N1/N13 属全局门设计，先于 runtime 审计入口；N14 已改为写 DENY 审计） |
| `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 审计行 | 3 行：N3/N4（全局门，`audienceGate=endpoint-registry`，`shadowFolded=false`）、N7（route PEP，`shadowFolded=false`）→ **3/3 显式 false** |
| 非受众拒绝审计行（REQUIRED×2 / SCOPE_DENIED×2 / EXPIRED / REVOKED / INVALID / LEGACY / TENANT_MISMATCH） | **9 行，9/9 `shadowFolded=false`**；字段缺失 0 行 |
| `reason_code` 与响应错误码一致 | 11/12 直接一致；N12 响应 `RT_SESSION_NOT_ACTIVE`、审计 `reason_code=RUNTIME_IDENTITY_INVALID`（RIT 校验类别），但 `details.reasonCode=RUNTIME_SESSION_NOT_FOUND` → 可按审计区分具体会话失败原因（F3 已修复） |
| token/密钥明文 | 无；`details` 未出现 RIT 明文；tokenAudience/jti/sessionId 均为限长有限字段 |
| actor 六字段 | RIT 路径 `runtimeIdentity/tenantId` 正确，session/task/grant/delegatedBy 均 null（非会话操作）；mTLS-only 拒绝 actor 为 `runtime-denied:node:<id>` + 证书节点 tenant；N14 审计 actor 为 token 自报身份（tenant-b），证书权威 tenant 记入 `details.expectedTenantId=tenant-a` |

> 结论：**拒绝行为与审计字段均 PASS（LAB）。** 全局受众门、route PEP 受众拒绝、route PEP 非受众拒绝（LEGACY / REQUIRED / SCOPE_DENIED / EXPIRED / REVOKED / INVALID / TENANT_MISMATCH）统一写 `shadowFolded=false`；shadow 折叠仍写 `true`（见 `p1-runtime-resolve` 的 shadow 回归）。

---

## 4. 发现与缺口（按严重度）

### F1（High，防御纵深）mTLS + RIT 的 tenant claim 未与已登记节点交叉校验 → 被放行 — **已修复（`c96a532`）**

- 原复现：mTLS 指纹 = node-001（tenant-a 已登记证书），Bearer = 用测试签名密钥签发的合法 RIT（`tenantId=tenant-b`、`nodeId=node-001`、epoch=1、gateway 受众、未过期）；`POST /api/v1/nodes/node-001/heartbeat` → **200**，节点 `last_seen` 被更新。
- 根因：`global-runtime-auth.ts` 的 mTLS 分支提前 return；`fleet-v1.ts` 心跳调用 `authorizeRuntimeOperation` 时未传 `expectedTenantId`；`authority.ts` 对 node 只校验 enrolled/epoch/jti/scope，不比较 `claims.tenantId` 与证书节点租户。
- **修复**：`runtime-identity/pep.ts` 新增 `certificateNodeTenantOf(req)`（只认全局门 mTLS 分支注入的 `{nodeId,tenantId,fingerprint}`），并在 `authorizeRuntimeOperation` 入口把**证书节点权威 tenant** 提升为 `expectedTenantId`，优先于请求体/claims 自报值；由 `authenticateRuntimeIdentity` 在 claims 步返回 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`。节点心跳、实例心跳、gateway MCP、ERP/QMS 工具门共用该入口，因此四类路径同时收敛。
- 不破坏纯 Bearer：无证书指纹时 `certificateNodeTenantOf` 返回 `null`，`expectedTenantId` 回落到原值（gateway 的 body `tenantId`；心跳/实例为 null），全局门原有的纯 Bearer node-tenant 复核（N13）逐字保留。
- **回归**：N14 现为 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` + DENY 审计（`details.expectedTenantId=tenant-a`、`details.tokenTenantId=tenant-b`、`shadowFolded=false`），且节点 `last_seen` 未被更新；同一测试内实例心跳与 MCP 工具门在同组合下同样 403。mTLS 证书 tenant 与 RIT tenant 一致的正向路径（N7/N8/N10/N11/N12 及既有 p17/p1-7b）不受影响。

### F2（Medium，审计契约）`shadowFolded=false` 未覆盖所有 enforce DENY — **已修复（`c96a532`）**

- 原缺口：全局受众门（N3/N4）与非受众 route PEP 拒绝（N2/N5/N6/N8/N9/N10/N11/N12）的 `details` 没有 `shadowFolded` 字段；只有 N7 显式 false。
- **修复**：`recordRuntimeAudienceDenialAudit` 缺省写 `details.shadowFolded=false`（shadow 折叠调用方显式 `true`，见 `p1-runtime-resolve` 回归）；`authorizeRuntimeOperation` 的 `deny()` 非受众分支显式写 `shadowFolded=false`。
- **回归**：矩阵 SUMMARY 断言 12 条 DENY 审计 `shadowFolded` 全为 `false`（受众 3/3 + 非受众 9/9，字段缺失 0），并校验 7 类非受众 reason_code 均出现。

### F3（Medium，审计关联）session 绑定失败：响应码与 `reason_code` 不一致、具体原因未落审计 — **已修复（`c96a532`）**

- 原缺口：N12 响应 409 `RT_SESSION_NOT_ACTIVE`（details `reasonCode=RUNTIME_SESSION_NOT_FOUND`），但审计 `reason_code=RUNTIME_IDENTITY_INVALID` 且 `details` 没有具体原因。
- **修复**：`deny()` 审计用白名单 `boundedRuntimeDenialDetails()` 展开 `denial.details`（`reasonCode` / `sessionId` / `taskId` / `grantId` / `tokenTenantId` / `expectedTenantId` / epoch / scope 等，全部限长），不改变响应投影。
- **回归**：N12 响应码仍为 409 `RT_SESSION_NOT_ACTIVE`；审计行 `reason_code=RUNTIME_IDENTITY_INVALID`（RIT 校验类别）但 `details.reasonCode=RUNTIME_SESSION_NOT_FOUND`、`details.sessionId=ses.c1-ac7-does-not-exist`；`RUNTIME_SESSION_TERMINATED` / `RUNTIME_LEASE_EXPIRED` / `RUNTIME_RESOURCE_MISMATCH` 等具体原因走同一白名单。

### F4（Low，矩阵口径）心跳路由的 human JWT 先被 fleet preHandler 拒绝为 `NODE_IDENTITY_REQUIRED`

- 无 mTLS 的 human JWT 打心跳时，fleet 路由 preHandler 先要求节点证书，返回 401 `NODE_IDENTITY_REQUIRED`，**早于** runtime PEP 的 `RUNTIME_LEGACY_JWT_FORBIDDEN`。
- 因此 AC7-08 的 human JWT 用例应在 gateway/ERP/QMS 工具门取证（本次 N2 已改到 gateway）；心跳的 401 仍成立，但错误码不是 legacy。不是安全问题，是矩阵口径需注明「按端点」。

### F5（说明）全局门拒绝不写 `runtime_audit_event`

- N1（无凭据）与 N13（纯 Bearer tenant 不符）在全局 `onRequest` 门被拒，尚未进入 runtime identity 审计；这是现有设计（拒绝发生在审计入口之前），AC7-10 的「DENY 行」不适用于这两类。若要求「所有拒绝均留 runtime 审计」，需另立卡，不在 C1 范围。

### F6（说明）nonce 重放不是 RIT 机制；审批 nonce 重放为幂等 200，不是负向拒绝

- RIT 没有 nonce，只有 `jti` 撤销；RIT 重放本身不是拒绝条件（Bearer token 在有效期内可重复使用）。
- 「nonce 重放」在现有路由/测试能力内对应 **审批决策 nonce**：独立执行 `sec-approvals-decide.test.mjs`，13/13 PASS。关键语义：
  - 同一 nonce 在首次批准后重放 → **200 `idempotentReplay=true`**，返回首次结果，不产生第二条 decision；
  - 审批已完成后换新 nonce → **409 `APPROVAL_NOT_PENDING`**；
  - 别人的/不存在的 nonce → **409 `APPROVAL_NONCE_INVALID`**；
  - 过期 nonce → **409 `APPROVAL_NONCE_EXPIRED`**；
  - 同一审批人最多 3 个未消费 nonce。
- 结论：nonce 重放防线 PASS；它不是 C1 enforce 的差异点，也不能用 RIT 重放替代。若 Task 要求「RIT nonce」，当前实现没有该机制，应记为 `NOT SUPPORTED`，不得虚构。

---

## 5. 与 enforce 语义的一致性判定

| AC | 本次结论 | 依据 |
|---|---|---|
| C1-AC7-08 负向路径 | **PASS（LAB，F1–F3 修复后）** | 无凭据、错 audience（双向+route PEP）、错 scope（mTLS/纯 Bearer）、RIT 过期/撤销、session 绑定失败、mTLS-only 均按预期拒绝；**错 tenant 的 mTLS+RIT 路径已 403 TENANT_MISMATCH（N14）**；审计 `shadowFolded=false` 12/12 |
| C1-AC7-09 mTLS-only 拒绝 | **PASS（LAB，身份路径）** | 已登记节点指纹、无 RIT → 心跳/gateway 均 401 `RUNTIME_IDENTITY_REQUIRED`，不再折叠；审计 DENY。真实证书握手另由 `mtls-live-check` 证明（shadow），**未在 enforce 进程内用真实证书握手复跑** |
| C1-AC7-10 审计证据 | **PASS（LAB，F1–F3 修复后）** | DENY 行有 actor/reason/requestIdTag（部分）、无明文；`shadowFolded=false` 覆盖受众 3/3 + 非受众 9/9；N12 `details.reasonCode=RUNTIME_SESSION_NOT_FOUND` |
| C1-AC8 回滚 | 不在本卡 | 见 [`c1-rollback-drill.md`](c1-rollback-drill.md) |
| 生产 AC7-08/09 | **NOT RUN** | 本次为 LAB；未向生产发受控负向请求，不改变生产准入 `NOT ADMITTED` |

**判定：C-3 的 LAB 负向矩阵（14/14 PASS，0 KNOWN_GAP）与 AC7-10 审计字段要求在 LAB 达标；F1/F2/F3 已修复并有回归（N14 + 审计断言 + session reason 断言）。** 仍不得据此写成生产验收 PASS：生产 AC7-08/09 仍 `NOT RUN`，真实证书握手未在 enforce 进程内复跑，生产准入保持 `NOT ADMITTED`。

---

## 6. 可复用自动化

新增 [`governance/test/c1-ac7-negative-matrix.test.mjs`](../governance/test/c1-ac7-negative-matrix.test.mjs)：

- 使用 `buildGovernanceApp`（生产装配）+ 真实 embedded PG；`RUNTIME_IDENTITY_MODE=enforce`；
- 14 个用例覆盖上表；设置 `C1_AC7_EVIDENCE_DIR` 时增量写 `matrix.json`；
- N14 从「KNOWN_GAP 记录」改为**硬断言 403 + DENY 审计 + 证书权威 tenant/token tenant 字段 + 节点未被更新**；同一测试内追加实例心跳与 MCP 工具门的同组合 403 断言；
- `assertCase` 对每条 DENY 审计硬断言 `details.shadowFolded=false`；SUMMARY 断言「无未归类失败 / 无 KNOWN_GAP / 无 shadowFolded 缺失 / 非受众 reason 类别齐全 / N12 具体 session reason」；
- 常规 `npm test` 可直接纳入（本机复跑约 1 分钟；首次 embedded PG 初始化/迁移更久）。

既有 `sec-approvals-decide.test.mjs` 继续覆盖审批 nonce 重放；本次未改它。

---

## 7. 证据清单

原始矩阵（修复前，13 PASS + 1 KNOWN_GAP）：

| 文件 | 内容 |
|---|---|
| [`evidence/c1-ac7-negative-20261208/matrix.json`](evidence/c1-ac7-negative-20261208/matrix.json) | 14 用例的预期/实际 HTTP、错误码、审计行、known gap、审计统计（机器可读） |
| [`evidence/c1-ac7-negative-20261208/test-run.txt`](evidence/c1-ac7-negative-20261208/test-run.txt) | 负向矩阵测试进程完整输出（15 tests / 15 pass，含 SUMMARY） |
| [`evidence/c1-ac7-negative-20261208/nonce-replay-sec-approvals-decide.txt`](evidence/c1-ac7-negative-20261208/nonce-replay-sec-approvals-decide.txt) | 审批 nonce 重放套件 13/13 PASS |
| [`evidence/c1-ac7-negative-20261208/mtls-live-check.txt`](evidence/c1-ac7-negative-20261208/mtls-live-check.txt) | 真实测试 CA / 客户端证书握手与节点登记（shadow）；由脚本报告 + 证书 SHA-256 指纹重建 |
| [`evidence/c1-ac7-negative-20261208/mtls-live-verification.json`](evidence/c1-ac7-negative-20261208/mtls-live-verification.json) | `mtls-live-check` 原始报告（`ok:true`，10 项检查） |
| [`evidence/c1-ac7-negative-20261208/env.txt`](evidence/c1-ac7-negative-20261208/env.txt) | 执行环境、HEAD、命令与边界 |
| `SHA256SUMS` | 上述文件与 README 的哈希 |

F1–F3 修复后回归：

| 文件 | 内容 |
|---|---|
| [`evidence/c1-ac7-negative-fix-20261208/matrix.json`](evidence/c1-ac7-negative-fix-20261208/matrix.json) | 14 用例全部 PASS、0 KNOWN_GAP；12 条 DENY 审计 `shadowFolded` 统计、N12 session reason、N14 证书权威 tenant 字段 |
| [`evidence/c1-ac7-negative-fix-20261208/test-run.txt`](evidence/c1-ac7-negative-fix-20261208/test-run.txt) | 负向矩阵完整输出（15 tests / 15 pass，含 SUMMARY JSON） |
| [`evidence/c1-ac7-negative-fix-20261208/env.txt`](evidence/c1-ac7-negative-fix-20261208/env.txt) | 修复回归的 HEAD/命令/边界 |
| [`evidence/c1-ac7-negative-fix-20261208/README.md`](evidence/c1-ac7-negative-fix-20261208/README.md) | 回归范围、结果与限制 |
| `SHA256SUMS` | 上述文件与 README 的哈希 |

> 复跑提示：`matrix.json` 的 `generatedAt`/`eventId`/`requestIdTag` 每次不同；断言只看状态/错误码/审计语义，不比对固定 ID。

---

## 8. F1–F3 修复与回归记录（2026-12-08）

- 修复提交：`c96a532`（只改 `governance/src/runtime-identity/pep.ts`、`governance/test/c1-ac7-negative-matrix.test.mjs`；不含生产配置/部署）
- 复跑基线：`9cdcdf0` + 上述两文件修改；LAB 独立进程 + embedded-postgres；**未连接生产、未改生产配置、未切 enforce**
- 复跑命令：

```powershell
cd "E:\work\deepseek harness\governance"
$env:C1_AC7_EVIDENCE_DIR = "E:\work\deepseek harness\docs\ops\evidence\c1-ac7-negative-fix-20261208"
$env:C1_AC7_HEAD = "9cdcdf0+fix"
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/c1-ac7-negative-matrix.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p17-rit-pep.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-7b-bearer-rit.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-16-qms-mcp-http.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/g1b-audit-denial-correlation.test.mjs test/g1b-audit-input-bounds.test.mjs test/g1b-o7-max-param-length.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/g1b-endpoint-audience-registry.test.mjs test/route-pep.test.mjs
& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

| 套件 | 结果 |
|---|---|
| `c1-ac7-negative-matrix` | **15 / 15 PASS**；14 用例 14 PASS / 0 KNOWN_GAP；SUMMARY：`shadowFoldedMissing=0`（受众 3/3 + 非受众 9/9）、`sessionReason=RUNTIME_SESSION_NOT_FOUND` |
| `p17-rit-pep` | **15 / 15 PASS** |
| `p1-7b-bearer-rit` | **17 / 17 PASS**（纯 Bearer 不受 F1 影响） |
| `p1-16-qms-mcp-http` | **19 / 19 PASS** |
| `g1b-audit-denial-correlation` + `g1b-audit-input-bounds` + `g1b-o7-max-param-length` | **20 / 20 PASS** |
| `p1-runtime-resolve` | **35 / 35 PASS**（shadow 折叠仍 `shadowFolded=true`） |
| `g1b-endpoint-audience-registry` + `route-pep` | **29 / 29 PASS** |
| `tsc -p tsconfig.json --noEmit` | **0 errors** |

- 限制：仍未做生产请求/生产证书验证；mTLS 仍由受信代理头 `x-client-cert-fingerprint` 模拟；真实证书握手证据沿用原始 `mtls-live-check`（shadow），**未在 enforce 进程内用真实证书握手复跑**；生产 AC7-08/09 保持 `NOT RUN`，准入 `NOT ADMITTED`。

