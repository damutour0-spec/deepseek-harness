# P8 会话入口收口：E-01 路径前缀、资源门禁范围、与 RUN Task 的绑定

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`decisions/consolidated-summary.md` §3.10（F2）、§4 N8、§6 P8；`decisions/adopted-decisions.md` F2/B1/B2/F1/N8；`pd-deliv/open-questions.md` OQ-PD-DLV-16
- 修订对象：`ready-evidence-schema.md`（E-01 请求体与门禁）、`usage-grant-contract.md`（G-09 退役）、`execution-pool-and-dsh-registration.md` §4.4（**合并 P-B8-07**，单一 hunk）
- 边界：**只写本文件**；不改生产代码/Migration/注册表/PD/`docs/adr`；不 commit/push；不伪造 Human 确认。
- Hunk 所有权（重要）：`execution-pool` §4.4 门禁清单**已被 B8 的 `P-B8-07` 占用**；本文件 P-SE-03 提供**合并后的唯一替换文本**（含 E-01/E-03/E-04 范围），应用时以 P-SE-03 **取代** P-B8-07，**不得两次替换同一块**。

---

## 0. 一句话结论

1. **唯一入口 = E-01 `POST /api/v1/market/sessions`**（Action `mkt.session.create`）。v3.2 §6.7 的 `POST /dsh/sessions` 与 G-09 `POST /market/dsh/tasks` **全部标 `SUPERSEDED`，不实现、不做别名**（避免双入口；`pd-mkt/09` P2-16 已记为缺陷）。
2. **门禁按"端点清单"而非"路径前缀"**：`/market/dsh/*` 的既有门禁**外加** E-01/E-02/E-03/E-04（`resourceId` 一律服务端解析，客户端请求头/报文字段只作参考）。
3. **E-01 增加 `orgPositionId`（必填、单一岗位）**（B2）；E-01 在同一 `Idempotency-Key` 下由 RUN 创建 `Task(mode=SESSION, status=pending)`；**`TaskRun` 仅在 Ready 校验通过且 Lease `ACTIVE` 时创建**，避免"会话未就绪却有运行中 TaskRun"。

---

## 1. 事实核对（只读证据）

| # | 事实 | 位置 |
|---|---|---|
| P1 | E-01 = `POST /api/v1/market/sessions`，Action `mkt.session.create`，认证 "SSO/资源门禁" | `ready-evidence-schema.md` L124 |
| P2 | E-02/E-03/E-04 认证为 "resource 身份"；E-05/E-06 为 "SSO/系统" | 同上 L125–L129 |
| P3 | 既有门禁范围写"所有 `/api/v1/market/dsh/*`"，**E-01 不在其中** | `execution-pool-and-dsh-registration.md` §4.4 L150 |
| P4 | G-09 `POST /dsh/tasks` = "以 Grant 创建会话 Task"，Action `mkt.task.start` | `usage-grant-contract.md` L224 |
| P5 | PD 侧 E-01 路径为 `/api/v1/market/sessions`（DLV-01/A-01），与 v3.2 §6.7 `/dsh/sessions` 并存 → OQ-PD-DLV-16 | `pd-deliv/design-handoff.md` L11/L126/L221；`pd-deliv/open-questions.md` L31 |
| P6 | PD-MKT 侧仍用 G-09 `POST /market/dsh/tasks`（DSH-03/启动会话） | `pd-mkt/06-design-handoff.md` L30/L127 |
| P7 | PD-MKT 评审已把"两个入口并存"列为缺陷 P2-16 | `pd-mkt/09-mkt-design-review.md` L54/L191/L266/L319 |
| P8 | B2 采纳：启动时选岗位、绑定单一岗位；只有一个候选时自动带入；E-01 增加 `orgPositionId` | `decisions/adopted-decisions.md` B2 |
| P9 | F1/N8：资源身份以服务端解析为准；客户端不得以 `X-DSH-Resource-Id` 作为权威 | `decisions/adopted-decisions.md` F1/N8 |

---

## 2. 路径前缀收口（OQ-PD-DLV-16 定稿）

### 2.1 决定

| 入口 | 结论 | 说明 |
|---|---|---|
| **E-01 `POST /api/v1/market/sessions`** | **canonical（唯一）** | 保留 `mkt.session.create`；与 E-02～E-06 同一 `/sessions` 资源族 |
| v3.2 §6.7 `POST /dsh/sessions` | `SUPERSEDED` | **不实现**；若历史文档已引用，标注"已被 E-01 取代"，不提供别名 |
| G-09 `POST /api/v1/market/dsh/tasks` | `SUPERSEDED` | 不实现；退役窗口内若被调用返回 `410 DEPRECATED_ENDPOINT`，窗口后 404 |
| v3.2 §6.7 `GET /sessions/{id}/evidence`、`/lease` | 提案保留为 **E-06 的子资源**（`GET /api/v1/market/sessions/{id}/evidence`、`/lease`） | 与 DELIV 证据页（DLV-C01）一致，避免第二套前缀 |

**理由**
1. **路径一致**：E-01～E-06 同族（`/sessions`），PD 已按此画图；改成 `/dsh/sessions` 会让"会话"在不同页面出现两个前缀。
2. **门禁不依赖前缀**：真正的门禁是"端点 × 资源身份"（§3），前缀不构成安全边界；用前缀做门禁会让 E-01 成为绕过点（P3→P8 的根因）。
3. **G-09 与 E-01 语义重叠**：G-09 用 Grant 创建 Task，E-01 用 Grant 创建 Session（内含 Task 绑定）——保留两套必然产生"哪个是权威"的持续争议（P7 已列缺陷）。

### 2.2 对 PD/文档的影响（回写，不由本文件执行）

| 文件 | 改动 | Owner |
|---|---|---|
| `pd-mkt/06-design-handoff.md` L30/L127 | `POST /market/dsh/tasks`（G-09）→ `POST /api/v1/market/sessions`（E-01，DELIV）；Action → `mkt.session.create`；响应 202 → `{sessionId, taskId}` | MKT PD |
| `pd-deliv/design-handoff.md` L221 GAP-16 | 标 **RESOLVED by 本文件**（canonical = `/api/v1/market/sessions`） | DELIV PD |
| `pd-deliv/open-questions.md` L31 OQ-PD-DLV-16 | 建议由 Architect 关闭（本文件已给结论），Manager 记录 | Manager |
| `usage-grant-contract.md` G-09 | 标 `SUPERSEDED`（P-SE-01） | Architect |

---

## 3. 资源门禁范围（端点清单，非前缀）

### 3.1 门禁集合

| 端点 | 需要资源门禁 | 认证主体 |
|---|---|---|
| `E-01 POST /api/v1/market/sessions` | **是**（新增） | SSO 用户 + 资源身份（DSH 作为已注册资源发起） |
| `E-02 GET /api/v1/market/sessions/{id}/manifest` | **是**（既有） | resource 身份 |
| `E-03 POST /api/v1/market/sessions/{id}/ready` | **是**（新增） | resource 身份 |
| `E-04 POST /api/v1/market/sessions/{id}/heartbeat` | **是**（新增） | resource 身份 |
| `E-05 POST /api/v1/market/sessions/{id}/terminate` | 否（管理面/系统） | SSO 角色 / 系统 actor |
| `E-06 GET /api/v1/market/sessions/{id}` | 否（管理面） | SSO 角色 |
| `R-07 GET /api/v1/market/dsh/listings`、`R-08 GET /dsh/agents` | 是（既有） | resource 身份 |
| 其它 `/api/v1/market/dsh/*` | 是（既有） | resource 身份 |

### 3.2 门禁判据（固定顺序，任一失败即拒绝）

```text
1. 传输层：mTLS 客户端证书有效（链可验到 SEC ENROLLMENT_CA 信任锚、未过期、未吊销；信任锚/CRL 新鲜度超阈值 → UNKNOWN → 503）
2. 解析 resourceId：证书 SAN/服务端绑定关系为准；请求头 X-DSH-Resource-Id / 报文 resourceId **只作一致性校验**，不一致 → 403 SHR_TENANT_MISMATCH/SHR_ATTESTATION_INVALID（不采信客户端值）
3. 资源 REGISTERED（未吊销/未暂停）+ attestation 有效（按 P3 分类：安全失败 → 403 + 立即终止；时效过期 → 403 retryable=true，不终止）
4. tenant 匹配（请求 tenant == 资源 tenant；selector 只能收窄）
5. 节点密钥未 RETIRED/REVOKED；未登记给其他资源
6. E-01 额外：principal 的 `orgPositionId` 必须 ∈ 该 principal 当前 ACTIVE 岗位 ∧ ∈ Grant 主体岗位集合（B2/GR-INV-01）
7. 审计 resource_access（允许/拒绝、原因码、requestId、证书指纹前 16 位）
```

- **列表类**仍 `200 items=[]`（不泄露）；**动作类** 403 `SHR_*`（F1）。
- 未注册/暂停/吊销时**不存在**"匿名只读目录"或"token-only 回退"路径。

---

## 4. E-01 契约（请求/响应）

### 4.1 请求

```http
POST /api/v1/market/sessions
Authorization: SSO（用户）
X-DSH-Resource-Id: dshres.tenant-a.node-01.dsh-01   // 仅参考，服务端解析为准
Idempotency-Key: <client-generated>
Content-Type: application/json

{
  "tenantId": "tenant-a",
  "orgPositionId": "pos.quality.analyst",        // **必填、单一岗位**（B2）
  "listingId": "lst_001",
  "grantId": "agr_001",                          // Session 线必填（或由服务端按 listing+岗位解析）
  "purpose": "质量异常分析",                        // 必填
  "requestedReleaseId": null,                    // 可选；服务端按 Grant 固定版本解析（DD-24）
  "dataScopeRequests": ["QMS-READ"],             // 可选，只能收窄
  "resourceId": "dshres.tenant-a.node-01.dsh-01",// 仅参考；与解析结果不一致 → 409 SES_RESOURCE_MISMATCH
  "attestationDigest": "sha256:..."              // 仅参考；以服务端记录为准
}
```

**字段规则**
1. `orgPositionId`：**恰好一个**；只在候选岗位 >1 时要求用户选择，唯一候选时服务端自动带入（B2）。
2. `resourceId`/`attestationDigest`：**参考字段**；服务端以证书/绑定关系解析，**不得**因客户端自报而放宽门禁（F1/N8）。
3. 幂等：`Idempotency-Key` + `(tenantId, resourceId, principal, roleId, grantId)` 唯一；同键同载荷返回首个结果，同键异载荷 `409 IDEMPOTENT_CONFLICT`（既有 `usage-grant` §4.1 规则复用）。

### 4.2 响应

```json
202 Accepted
{
  "sessionId": "ses.<ulid>",
  "taskId": "tsk_...",
  "status": "SESSION_CREATING",
  "resolvedVersion": { "releaseId": "rel_001", "revision": 3, "digest": "sha256:...", "reason": "GRANT_PINNED" },
  "manifestRef": "/api/v1/market/sessions/ses.<ulid>/manifest",
  "lease": null,
  "expiresAt": "2026-11-12T06:05:00Z"
}
```

- **202** 而非 201：会话创建是"受理 + 异步装载"，`LEASE` 尚未 ACTIVE。
- 响应**不返回**完整 Manifest（仅引用），不返回私钥/敏感字段（DD-28/INV-04）。

### 4.3 与 RUN Task/TaskRun 的绑定（F2 补充）

```text
E-01（DELIV）：
 1. 前置校验：SSO + 资源门禁（§3）+ Grant ACTIVE + 岗位 ∈ Grant + 版本解析 + 幂等
 2. 生成 sessionId；写 session（SESSION_CREATING）
 3. 调 RUN 内部命令（同 Idempotency-Key）：
    POST /internal/run/tasks:bind
    { tenantId, sessionId, mode:"SESSION", grantId, orgPositionId, listingId, releaseId, revisionDigest, requestedBy, idempotencyKey }
    → RUN 创建 Task(mode=SESSION, status=pending)；返回 taskId（同键重复返回同一 taskId）
 4. 签发 SessionManifest（DELIV），返回 202（含 taskId）
 5. DSH 拉 Manifest（E-02）→ 装载 → 上报 Ready（E-03）
 6. Ready 校验通过 + Lease ACTIVE 时：DELIV 通知 RUN → RUN 创建 TaskRun(status=RUNNING) 并绑定 sessionId/leaseId
 7. 失败（装载失败/Ready 校验失败/超时）：Task → failed（reason=LOAD_FAILED/READY_INVALID），**不创建 TaskRun**；重试沿用同一 Task/TaskRun（成功后创建）
```

**硬规则**
1. **一个幂等键一条 Task**：E-01 重试不得创建第二个 Task；`Task` 的 `idempotency_key = E-01 Idempotency-Key`。
2. **TaskRun 后置**：无 Ready 就无 `TaskRun`；避免 RUN 侧出现"运行中但会话未就绪"的幽灵运行。
3. **岗位绑定不可变**：`orgPositionId` 写入 Task/TaskRun；运行期不换岗位（换岗位 = 新会话/走终止链，B2）。
4. **失败可解释**：Task 失败原因必须与 `session.status`/Ready 证据一致（同一 `traceId`）。
5. **不双写**：MKT 不创建 Task；DELIV 不直接写 `task_run`；跨域只走 RUN 内部命令 + 事件。

---

## 5. 精确补丁

### P-SE-01 `usage-grant-contract.md` §6 G-09

**位置**：§6 表格 `G-09` 行（L224）。

**原文（锚点）**：

```text
| G-09 | `POST /dsh/tasks` | 以 Grant 创建会话 Task | `mkt.task.start` | `Idempotency-Key` |
```

**替换为**：

```text
| G-09 | ~~`POST /dsh/tasks`~~ | **SUPERSEDED**：会话启动唯一入口为 E-01 `POST /api/v1/market/sessions`（Action `mkt.session.create`，DELIV 主责）；本端点**不实现**（F2） | ~~`mkt.task.start`~~（退役） | — |
```

### P-SE-02 `ready-evidence-schema.md` E-01 行 + 请求体

**位置**：§API 表 `E-01` 行（L124）。

**原文（锚点）**：

```text
| E-01 | `POST /api/v1/market/sessions` | 创建会话（返回 sessionId、resolvedVersion、manifest 引用） | `mkt.session.create` | SSO/资源门禁 |
```

**替换为**：

```text
| E-01 | `POST /api/v1/market/sessions` | 创建会话（返回 sessionId、taskId、resolvedVersion、manifest 引用；**202**） | `mkt.session.create` | SSO + **资源门禁**（E-01/E-02/E-03/E-04 同 `/dsh/*` 门禁） |
```

并在表后追加：

```text
- **E-01 必填字段**：`tenantId`、`orgPositionId`（**恰好一个**，B2）、`purpose`、`Idempotency-Key`；`grantId`（或按 listing+岗位解析）。
- **参考字段（不作权威）**：`resourceId`、`attestationDigest`、`X-DSH-Resource-Id`；服务端以证书/绑定关系解析，不一致 → 409/403（F1/N8）。
- **Task 绑定**：E-01 在同一 `Idempotency-Key` 下由 RUN 创建 `Task(mode=SESSION, status=pending)`；`TaskRun` 仅在 Ready 通过 + Lease ACTIVE 后创建（失败不创建）。跨域不双写。
- **位置收口**：路径前缀按 `OQ-PD-DLV-16` 定稿为 `/api/v1/market/sessions`；v3.2 §6.7 `/dsh/sessions` 与 G-09 `POST /dsh/tasks` 标 `SUPERSEDED`，不实现。
```

### P-SE-03 `execution-pool-and-dsh-registration.md` §4.4 门禁清单（**合并 P-B8-07，取代它**）

**位置**：§4.4 的有序列表（L150–L155）。

**原文（整块，锚点）**：

```text
- 所有 `/api/v1/market/dsh/*` 必须：
  1. mTLS 客户端证书有效（传输层）；
  2. 解析出 `resourceId`（证书/请求头 + 服务端绑定关系，**不以客户端自报为权威**）；
  3. 资源 `status=REGISTERED` 且 `attestationExpiresAt > now` 且 tenant 匹配；
  4. 请求 tenant == 资源 tenant（selector 只能收窄，不能越权）；
  5. 每次访问记录 `resource_access` 审计（允许/拒绝、原因码、requestId）。
```

**替换为**：

```text
- **受门禁的端点（清单，不是路径前缀）**：所有 `/api/v1/market/dsh/*`，**外加** `E-01 POST /sessions`、`E-02 GET /sessions/{id}/manifest`、`E-03 POST /sessions/{id}/ready`、`E-04 POST /sessions/{id}/heartbeat`、`R-07`、`R-08`。`E-05`（终止）/`E-06`（管理面查询）走 SSO 角色，不做资源门禁。**E-01 不在 `/dsh/*` 下，但仍必须过资源门禁**（F2；路径不是安全边界）。
- 所有受门禁端点必须：
  1. mTLS 客户端证书有效（传输层）：证书链可验到 SEC `ENROLLMENT_CA` 信任锚，未过期，**未吊销**（CRL/OCSP 或 SEC 判定）；信任锚/CRL 新鲜度超阈值 → `503 SHR_TRUST_ANCHOR_STALE`（不可判定，fail-closed）；
  2. 解析出 `resourceId`（证书 SAN/绑定关系 + 请求头仅作校验，**不以客户端自报为权威**）；请求头/报文 `resourceId` 与解析结果不一致 → 拒绝，不采信；
  3. 资源 `status=REGISTERED`；`attestation` 有效（`attestationExpiresAt > now`，且未被判安全失败）；tenant 匹配；
     证明/证书的失败分类（安全失败 vs 时效性过期）见 `b4-b7-b8/attestation-expiry-semantics.md` §2——**门禁一律拒绝**，但只有安全失败才触发运行中立即终止；
  4. 请求 tenant == 资源 tenant（selector 只能收窄，不能越权）；
  5. 该资源的节点密钥未 `RETIRED/REVOKED`（`SHR_NODE_KEY_RETIRED`）、未登记给其他资源（`SHR_RESOURCE_CONFLICT`）；
  6. 每次访问记录 `resource_access` 审计（允许/拒绝、原因码、requestId、证书指纹前 16 位）；
  7. 列表类仍 `200 items=[]`、动作类 403（不泄露）；不得有"匿名只读"或"token-only 回退"路径；
  8. **E-01 额外**：`orgPositionId` 必须 ∈ principal 的 ACTIVE 岗位 ∧ ∈ Grant 主体岗位集合（B2/GR-INV-01），否则 403 `SES_ORG_POSITION_INVALID`/`SES_POSITION_NOT_IN_GRANT`。
```

> **应用规则**：P-SE-03 **取代** `P-B8-07`（两者改同一块）。若 P-B8-07 已被应用，则用 P-SE-03 再做一次整块替换（内容为上述文本），不要叠加。

### P-SE-04 新增 E-01 错误码

**位置**：`ready-evidence-schema.md` 错误码表（§5 或 §7，按该文件现有码表末行）之后；与 `execution-pool` §6 码表同步登记。

```text
| `SES_ORG_POSITION_INVALID` | 403 | `orgPositionId` 缺失/多个/非 ACTIVE/非本租户 |
| `SES_POSITION_NOT_IN_GRANT` | 403 | 岗位不在 Grant 主体岗位集合 |
| `SES_TASK_BIND_FAILED` | 502/503 | RUN 域 Task 绑定失败（可重试，同幂等键） |
| `SES_RESOURCE_MISMATCH` | 409 | 报文/请求头 `resourceId` 与服务端解析不一致 |
| `DEPRECATED_ENDPOINT` | 410 | 调用了已 `SUPERSEDED` 的 G-09 `/dsh/tasks` 或 `/dsh/sessions` |
```

---

## 6. 与其它决策的收敛检查

| 决策 | 落点 | 一致 |
|---|---|---|
| F2（唯一入口、G-09 SUPERSEDED、门禁、orgPositionId、Task 绑定） | 全文 | ✅ |
| B1（DSH 申请向导归 MKT；申请接口过资源门禁） | §3.1（E-01 门禁） | ✅ |
| B2（单一岗位、自动带入、岗位失效走终止链） | §4.1/§4.3 硬规则 3 | ✅（岗位失效的终止语义见 P3） |
| F1（列表 200 空、动作 403 `SHR_*`、资源身份服务端解析） | §3.2 | ✅ |
| N8（DSH 本机资源状态/门禁原因归 FLT；去掉 `X-DSH-Resource-Id` 权威用法） | §3.2 第 2 条 | ✅ |
| A5（Lease 归 DELIV） | §4.3 第 6 步（Lease ACTIVE 由 DELIV 判定） | ✅ |
| P1（复核闸门） | E-01 不涉及；Session 线复核另议 | — |

---

## 7. 验收（E2 级）

1. **唯一入口**：G-09 与 `/dsh/sessions` 无实现；调用返回 410/404；审计可查。
2. **门禁不可绕过**：E-01 无有效证书/证明过期/tenant 不匹配 → 403 `SHR_*`；列表类 200 空。
3. **不采信自报**：报文 `resourceId` 与服务端解析不一致 → 409/403，不放行。
4. **岗位**：缺 `orgPositionId` → 403；多值 → 400/403；不在 Grant → 403；唯一候选自动带入。
5. **Task 绑定**：E-01 成功 → 1 个 `Task(mode=SESSION, pending)`；重试同键 → 同 taskId；装载失败 → Task failed 且**无 TaskRun**；Ready 成功 → TaskRun(RUNNING) 恰一个。
6. **无幽灵运行**：Ready 前 RUN-01/RUN-02 不出现该会话的 running 运行。
7. **终止/查询**：E-05/E-06 走 SSO，不需要资源门禁，但不能越权跨租户。

> 全部 **NOT RUN**；需测试 CA/测试节点/测试 DSH 客户端。

---

## 8. 未决与 NOT RUN

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| P8-1 | `grantId` 是否必填 vs 服务端按 listing+岗位解析 | 保持"可选但推荐"；服务端解析为权威 | Architect |
| P8-2 | OQ-PD-DLV-16 正式关闭 | 建议关闭（本文件定稿） | Manager |
| P8-3 | E-01 是否要求"DSH 客户端已完成 attestation"（而非仅资源 REGISTERED） | 是（门禁第 3 条） | SEC + FLT |
| P8-4 | Session 线是否启用复核闸门（P1） | 另议（OQ-33 范围） | Human + RUN |

- **NOT RUN**：未改 `ready-evidence-schema.md`/`usage-grant-contract.md`/`execution-pool` 本体；未改 PD 文件（回写见 §2.2）；未实现 E-01/门禁/Task 绑定；未跑用例；未 commit/push；未伪造 Human 确认。
