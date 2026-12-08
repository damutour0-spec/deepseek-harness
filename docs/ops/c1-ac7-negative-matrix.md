# C1 AC7-08 / AC7-09 负向矩阵（LAB 执行）

- 状态：**LAB EXECUTED / CONDITIONAL PASS**（14 个用例：13 PASS + 1 `KNOWN_GAP`；另发现 2 项审计字段/关联缺口）
- 日期：2026-12-08（Asia/Shanghai）
- 执行环境：LAB；独立 Node 测试进程 + 本地 `embedded-postgres`；**未连接生产 10.0.6.185、未修改生产配置、未切换 enforce**
- 被测代码：`governance` 工作树（矩阵执行记录 `C1_AC7_HEAD=64b307f`；后续 `7f43337` 仅为 docs-only 变更，代码未变）
- 提交：`eb43e5c`（提交时所在分支 `docs/d-h-erp-ssh-rotation-runbook`，共享 worktree；如主线分支不同，需 cherry-pick/合并）
- 变更范围：只新增测试/文档；不改生产代码、不改生产配置
- 关联：C1 复核 [`sec-qa-c1-enforce-review.md`](sec-qa-c1-enforce-review.md) C-3；验收包 [`c1-enforce-readiness-package.md`](c1-enforce-readiness-package.md) §4.1/§5；回滚演练 [`c1-rollback-drill.md`](c1-rollback-drill.md)
- 证据：[`evidence/c1-ac7-negative-20261208/`](evidence/c1-ac7-negative-20261208/README.md)

> **一句话结论：LAB 的 13/14 个 AC7-08/09 负向用例与 enforce 预期一致，未发现「无凭据 / 错受众 / 错 scope / RIT 过期/撤销 / mTLS-only / session 绑定失败」被放行；但 1 个 tenant 用例（mTLS + 已签名 RIT 的 `tenantId` 与已登记节点不一致）实际返回 200，且审计 `shadowFolded=false` / `reason_code` 一致性未达到 AC7-10 与 C-3 的字面要求。因此：**C-3 的核心拒绝路径可判 LAB PASS；AC7-08 全项与 AC7-10 仍为 CONDITIONAL，生产 AC7-08/09 仍 `NOT RUN`，生产准入不变（`NOT ADMITTED`）。**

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
| 错 tenant | 纯 Bearer（全局门 node tenant 复核）；mTLS + 已签名 RIT（记录实际） |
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

---

## 2. 结果总表（请求 / HTTP / 错误码 / 审计）

> `audit` 均指 `runtime_audit_event`；`shadowFolded=—` 表示该行 `details.shadowFolded` **字段不存在**（不是 `false`）。完整 JSON 见 [`matrix.json`](evidence/c1-ac7-negative-20261208/matrix.json)。

| ID | 条件 / 请求 | 预期 | 实际 HTTP | 实际错误码 | 审计 action / reason_code / actor | 判定 |
|---|---|---|---|---|---|---|
| N1 | 无 Authorization、无 mTLS → `POST /api/v1/nodes/node-001/heartbeat` | 401 `unauthorized` | **401** | `unauthorized` | 无（全局门先于 runtime 审计；AC7-10 不适用） | **PASS** |
| N2 | 有效 human JWT → `POST /gateway/mcp/check` | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | **401** | `RUNTIME_LEGACY_JWT_FORBIDDEN` | `gateway.mcp` / `RUNTIME_LEGACY_JWT_FORBIDDEN` / `legacy-human-jwt:human:u.c1-ac7-human`，tenant-a | **PASS** |
| N3 | 纯 Bearer `aud=eaagp-runtime-resolve` → gateway | 401 `AUDIENCE_MISMATCH`（全局门） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `runtime.endpoint.audience` / 同码 / `runtime:node:node-001`；`audienceGate=endpoint-registry`，tokenAud=`eaagp-runtime-resolve`，resolved=`eaagp-gateway`；`shadowFolded=—` | **PASS**（审计字段缺口 F2） |
| N4 | 纯 Bearer `aud=eaagp-gateway` → resolve | 401 `AUDIENCE_MISMATCH`（全局门） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `runtime.endpoint.audience` / 同码；`audienceGate=endpoint-registry`，tokenAud=`eaagp-gateway`，resolved=`eaagp-runtime-resolve`；`shadowFolded=—` | **PASS**（F2） |
| N5 | 已登记节点证书、无 RIT → 心跳 | 401 `RUNTIME_IDENTITY_REQUIRED` | **401** | `RUNTIME_IDENTITY_REQUIRED` | `runtime.node.heartbeat` / 同码 / `runtime-denied:node:node-001`，tenant-a；`shadowFolded=—` | **PASS**（F2） |
| N6 | 已登记节点证书、无 RIT → gateway | 401 `RUNTIME_IDENTITY_REQUIRED` | **401** | `RUNTIME_IDENTITY_REQUIRED` | `gateway.mcp` / 同码 / `runtime-denied:node:node-001`，tenant-a；`shadowFolded=—` | **PASS**（F2） |
| N7 | mTLS + `aud=eaagp-runtime-resolve` RIT → gateway | 401 `AUDIENCE_MISMATCH`（route PEP） | **401** | `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`audienceGate=route-pep`，**`shadowFolded=false`** | **PASS** |
| N8 | mTLS + gateway RIT `scope=[mkt.session.read]` → gateway | 403 `SCOPE_DENIED` | **403** | `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`shadowFolded=—` | **PASS**（F2） |
| N9 | 纯 Bearer 有效 gateway RIT、无工具 scope → gateway | 403 `SCOPE_DENIED`（关闭 shadow 绕过点） | **403** | `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` / 同码 / `runtime:node:node-001`；`shadowFolded=—` | **PASS**（F2） |
| N10 | mTLS + 已签名过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | **401** | `RUNTIME_IDENTITY_EXPIRED` | `runtime.node.heartbeat` / 同码 / `runtime:node:node-001`；`shadowFolded=—` | **PASS**（F2） |
| N11 | mTLS + 已撤销 jti → 心跳 | 401 `RUNTIME_IDENTITY_REVOKED` | **401** | `RUNTIME_IDENTITY_REVOKED` | `runtime.node.heartbeat` / 同码 / `runtime:node:node-001`；`shadowFolded=—` | **PASS**（F2） |
| N12 | mTLS + resolve RIT + 不存在 `sessionId` → resolve | 409 `RT_SESSION_NOT_ACTIVE` | **409** | `RT_SESSION_NOT_ACTIVE` | `context.resolve` / **`RUNTIME_IDENTITY_INVALID`** / `runtime:node:node-001`；审计 details 未带 `RUNTIME_SESSION_NOT_FOUND`；`shadowFolded=—` | **PASS**（审计关联缺口 F3） |
| N13 | 纯 Bearer RIT `tenantId=tenant-b` → node-001（tenant-a）心跳 | 403 `TENANT_MISMATCH` | **403** | `RUNTIME_IDENTITY_TENANT_MISMATCH` | 无（全局门 node tenant 复核先拒绝；不写 runtime 审计） | **PASS** |
| N14 | mTLS + 已签名 RIT `tenantId=tenant-b` → node-001 心跳 | 403 `TENANT_MISMATCH`（B12 记录实际 409/403） | **200**（节点被更新） | —（返回节点 JSON） | 无（请求被放行，未写拒绝审计） | **FAIL / KNOWN_GAP（F1）** |

**合计：13 PASS / 1 KNOWN_GAP（N14）/ 0 个「无凭据、错 audience、错 scope、过期、撤销、mTLS-only、session 绑定」被放行。**

---

## 3. 审计与可观测性核对（AC7-10 / C-3 证据要求）

C-3 的验收措辞要求「每用例请求/响应 + 审计行（`shadowFolded=false`）」。实际：

| 指标 | 实际 |
|---|---|
| 有审计行的拒绝用例 | 11 / 14（N1/N13/N14 无 runtime 拒绝审计；N1/N13 属全局门设计，N14 因被放行） |
| `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` 审计行 | 3 行：N3/N4（全局门，`shadowFolded` **缺失**）、N7（route PEP，`shadowFolded=false`）→ **1/3 显式 false** |
| 非受众拒绝审计行（REQUIRED / SCOPE_DENIED / EXPIRED / REVOKED / INVALID / LEGACY） | 8 行，**8/8 `shadowFolded` 缺失** → **0/8 显式 false** |
| `reason_code` 与响应错误码一致 | 10/11 直接一致；N12 响应 `RT_SESSION_NOT_ACTIVE`，审计 `RUNTIME_IDENTITY_INVALID`（见 F3） |
| token/密钥明文 | 无；`details` 未出现 RIT 明文；tokenAudience/jti 均为有限字段 |
| actor 六字段 | RIT 路径 `runtimeIdentity/tenantId` 正确，session/task/grant/delegatedBy 均 null（非会话操作）；mTLS-only 拒绝 actor 为 `runtime-denied:node:<id>` + 证书节点 tenant |

> 结论：**拒绝行为本身 PASS；审计证据的字段完整性为 CONDITIONAL。** `shadowFolded=false` 目前只写在「route PEP 受众拒绝」一条分支；全局受众门和非受众 route-PEP 拒绝均不写该字段。这不改变拒绝语义，但使 AC7-10 与 C-3 的「每用例 `shadowFolded=false`」无法字面成立。

---

## 4. 发现与缺口（按严重度）

### F1（High，防御纵深）mTLS + RIT 的 tenant claim 未与已登记节点交叉校验 → 被放行

- 复现：mTLS 指纹 = node-001（tenant-a 已登记证书），Bearer = 用测试签名密钥签发的合法 RIT（`tenantId=tenant-b`、`nodeId=node-001`、epoch=1、gateway 受众、未过期）；`POST /api/v1/nodes/node-001/heartbeat` → **200**，节点 `last_seen` 被更新。
- 预期（AC7-08「错 tenant」/ §5 B12）：**403 `RUNTIME_IDENTITY_TENANT_MISMATCH` 或 409**，不得放行。
- 代码事实：
  - `global-runtime-auth.ts` 的 mTLS 分支在拿到证书指纹后**提前 return**，不再进入纯 Bearer 分支；因此纯 Bearer 路径上的 node tenant 复核（`identity.tenantId` vs `node.tenant_id`）在 mTLS+RIT 路径不执行。
  - `fleet-v1.ts` 心跳调用 `authorizeRuntimeOperation` 时未传 `expectedTenantId`；`authority.ts` 对 node 只校验 enrolled/epoch/jti/scope，不比较 `claims.tenantId` 与 `node.tenant_id`。
  - `fleet-auth.ts` 的 `assertRowAccess` 对节点只比较 `auth.nodeId === nodeId`，不比较 tenant。
- 真实可利用性：RIT 只能由 governance 签名密钥签发，外部攻击者不能伪造；正常签发 `issueRuntimeIdentity` 又以 `node.tenant_id` 为权威，不会产出该组合。因此这是**防御纵深/不变量缺口**，不是可直接利用的外部越权。但「mTLS+RIT 路径已阻断跨租户」不能据此声称；AC7-08「错 tenant」在该路径未满足。
- 建议：在 mTLS+RIT 路径上，以证书节点的权威 tenant 作为 `expectedTenantId`（心跳/实例心跳/MCP 工具门），或在全局门 mTLS 分支对携带 RIT 的请求补做 node tenant 复核；新增回归用例 N14，预期 403。修复前保持 `CONDITIONAL`，不建议据此回滚 enforce（拒绝矩阵其余 13 项均正确）。

### F2（Medium，审计契约）`shadowFolded=false` 未覆盖所有 enforce DENY

- 全局受众门（N3/N4）审计 `details` 只有 `audienceGate='endpoint-registry'`，**没有** `shadowFolded`。
- route PEP 的非受众拒绝（N5/N6/N8/N9/N10/N11/N12/N2）审计 `details` 只有 `{runtimeIdentityMode, audience, legacyIdentity, error}`，**没有** `shadowFolded`。
- 只有 route PEP 的受众拒绝（N7）显式写 `shadowFolded=false`。
- 影响：AC7-10 的「DENY/PERMIT 行含 `shadowFolded=false`」与 C-3 的「每用例审计行 `shadowFolded=false`」不能字面满足；排障时也无法用同一字段区分「enforce 真拒绝」与「shadow 折叠」。
- 建议：在所有 enforce 拒绝审计入口统一写 `shadowFolded: false`（全局门 + route PEP 非受众分支），shadow 折叠仍写 `true`；补断言。

### F3（Medium，审计关联）session 绑定失败：响应码与 `reason_code` 不一致、具体原因未落审计

- N12 响应：409 `RT_SESSION_NOT_ACTIVE`（resolve 投影，details `reasonCode=RUNTIME_SESSION_NOT_FOUND`）。
- 审计：`runtime_audit_event.reason_code=RUNTIME_IDENTITY_INVALID`，`details` 只有通用字段，**没有** `RUNTIME_SESSION_NOT_FOUND`。
- 影响：AC7-10「`reason_code` 与 HTTP 错误码一致」不成立；按审计无法直接区分「session 不存在 / 已终止 / 资源不符 / 任务不符」。
- 建议：`authorizeRuntimeOperation` 的非受众拒绝审计写入 `reasonCode/details`（至少 `reasonCode` 与 `sessionId`，脱敏/限长），或由 resolve 在投影前补一条领域审计；保持响应语义不变。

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
| C1-AC7-08 负向路径 | **CONDITIONAL** | 无凭据、错 audience（双向+route PEP）、错 scope（mTLS/纯 Bearer）、RIT 过期/撤销、session 绑定失败均按预期拒绝；**错 tenant 的 mTLS+RIT 路径为 200（F1）**；审计 `shadowFolded` 不完整（F2/F3） |
| C1-AC7-09 mTLS-only 拒绝 | **PASS（LAB，身份路径）** | 已登记节点指纹、无 RIT → 心跳/gateway 均 401 `RUNTIME_IDENTITY_REQUIRED`，不再折叠；审计 DENY。真实证书握手另由 `mtls-live-check` 证明（shadow），**未在 enforce 进程内用真实证书握手复跑** |
| C1-AC7-10 审计证据 | **CONDITIONAL** | DENY 行有 actor/reason/requestIdTag（部分）、无明文；但 `shadowFolded=false` 覆盖 1/3 受众行、0/8 非受众行；session 失败 reason_code 不精确 |
| C1-AC8 回滚 | 不在本卡 | 见 [`c1-rollback-drill.md`](c1-rollback-drill.md) |
| 生产 AC7-08/09 | **NOT RUN** | 本次为 LAB；未向生产发受控负向请求，不改变生产准入 `NOT ADMITTED` |

**判定：C-3 的 LAB 负向矩阵核心目标（证明 enforce 不再折叠、拒绝路径精确）PASS；但若按 AC7-08 全项 + AC7-10 字面验收，则 CONDITIONAL，不得写成 C1 验收 PASS。** 建议 Manager/Architect 决定：先修 F1/F2/F3 并补回归，或在 Human/SEC 明确接受三项残余后，把 LAB 矩阵作为 C-3 关闭证据；生产侧仍需独立窗口。

---

## 6. 可复用自动化

新增 [`governance/test/c1-ac7-negative-matrix.test.mjs`](../governance/test/c1-ac7-negative-matrix.test.mjs)：

- 使用 `buildGovernanceApp`（生产装配）+ 真实 embedded PG；`RUNTIME_IDENTITY_MODE=enforce`；
- 14 个用例覆盖上表；设置 `C1_AC7_EVIDENCE_DIR` 时增量写 `matrix.json`；
- N14 作为 `KNOWN_GAP` 记录，不把偏差静默当通过；SUMMARY 断言「无未归类失败」并输出审计字段统计；
- 常规 `npm test` 可直接纳入（单文件约 8 分钟，主要是 70 条迁移在 Windows 本地 PG 的初始化耗时）。

既有 `sec-approvals-decide.test.mjs` 继续覆盖审批 nonce 重放；本次未改它。

---

## 7. 证据清单

| 文件 | 内容 |
|---|---|
| [`evidence/c1-ac7-negative-20261208/matrix.json`](evidence/c1-ac7-negative-20261208/matrix.json) | 14 用例的预期/实际 HTTP、错误码、审计行、known gap、审计统计（机器可读） |
| [`evidence/c1-ac7-negative-20261208/test-run.txt`](evidence/c1-ac7-negative-20261208/test-run.txt) | 负向矩阵测试进程完整输出（15 tests / 15 pass，含 SUMMARY） |
| [`evidence/c1-ac7-negative-20261208/nonce-replay-sec-approvals-decide.txt`](evidence/c1-ac7-negative-20261208/nonce-replay-sec-approvals-decide.txt) | 审批 nonce 重放套件 13/13 PASS |
| [`evidence/c1-ac7-negative-20261208/mtls-live-check.txt`](evidence/c1-ac7-negative-20261208/mtls-live-check.txt) | 真实测试 CA / 客户端证书握手与节点登记（shadow）；由脚本报告 + 证书 SHA-256 指纹重建 |
| [`evidence/c1-ac7-negative-20261208/mtls-live-verification.json`](evidence/c1-ac7-negative-20261208/mtls-live-verification.json) | `mtls-live-check` 原始报告（`ok:true`，10 项检查） |
| [`evidence/c1-ac7-negative-20261208/env.txt`](evidence/c1-ac7-negative-20261208/env.txt) | 执行环境、HEAD、命令与边界 |
| `SHA256SUMS` | 上述文件与 README 的哈希 |

> 复跑提示：`matrix.json` 的 `generatedAt`/`eventId`/`requestIdTag` 每次不同；断言只看状态/错误码/审计语义，不比对固定 ID。

