# 执行池与 DSH 资源注册/门禁契约

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `M-03`/`M-04`、`DD-24`、OQ-29（2026-11-11 Human 已批准方案 A；实现细节待 SEC/Architect）；[product-mode-integration.md](../product-mode-integration.md) §5.4/§7 PR-28/29；[design-handoff.md](../design-handoff.md) §9.4
- 上游事实：`governance/db/migration-v31-node.sql`（node/runtime_instance/task_run）、`migration-v31-mtls.sql`（enrollment_tokens/node.certificate_fingerprint/enrollment_status）、`governance/src/fleet-v1.ts`（注册/心跳/Assignment）、`node-agent/node-agent.mjs` L1–120/L440–470（enrollment→heartbeat→reconcile→轮询）、`node-agent/transport.mjs`（mTLS）
- 效力：`proposed` 契约；资源注册与门禁机制已按 OQ-29 方案 A 决策；本文给出落地契约，SEC 负责 CA/purpose/信任锚实现（见 b4-b7-b8/trust-root-contract.md）。
- 补丁应用：2026-11-13 已应用 `final-round/` 的 P-AX-02、P-B7-03/04、P-B8-07（文本级；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

## 1. 定位与边界

- **ExecutionPool**：Event 线调度的逻辑容量单元，由标签/兼容矩阵/租户/调度策略描述；不绑定单客户端（M-04）。
- **DSHResource**：一台已注册、可被企业 Agent 市场识别的 DSH 客户端资源。只有 REGISTERED 且 attested 的资源才能拉取市场清单（M-03/PR-28）。
- **区分**：`node`（主机/节点）、`runtime_instance`（DSH 进程/部署单元）、`DSHResource`（市场视角的资源身份，绑定 node+instance+租户+证书/密钥）三者不是同一个对象；`registered` 不等于 `ready`，`ready` 不等于 `可接单`（沿用 ADR-0005 语义）。

## 2. 不变量

| ID | 不变量 |
|---|---|
| EP-INV-01 | 池只按标签/兼容矩阵/租户/策略匹配资源，不写死客户端；调度按负载与优先级（M-04/PR-29） |
| EP-INV-02 | 资源必须注册并持续 attestation 有效，才可访问 `/api/v1/market/dsh/*`；未注册资源不返回任何目录条目（不泄露存在性，PR-28） |
| EP-INV-03 | 资源 tenant 绑定不可交叉：一个 resourceId 只属于一个 tenant；mTLS 证书/节点密钥与 tenant 强绑定 |
| EP-INV-04 | 资源状态（REGISTERED/SUSPENDED/REVOKED）是门禁事实；Assignment `ready` 是部署事实；两者独立，不可互相替代 |
| EP-INV-05 | 池容量/负载用于调度决策，不作为"已就绪"证据；容量不足不得伪造成功 |
| EP-INV-06 | 资源登记与证明事件、拒绝访问事件全部审计；证明失败 fail-closed |
| EP-INV-07 | 资源注册/身份密钥不进入 Manifest；DSH 不通过 Manifest 自证身份（信任带外） |

## 3. ExecutionPool

### 3.1 对象

```json
{
  "poolId": "pool.quality-desk",
  "tenantId": "tenant-a",
  "displayName": "质量部 DSH 执行池",
  "fleetTags": ["plant-shanghai", "quality-desk"],
  "compatibility": {
    "runtimeType": "dsh",
    "runtimeVersionRange": ">=0.2.1 <0.4.0",
    "requiredCapabilities": ["executable", "observable", "governable"],
    "requiredToolNamespaces": ["mcp__mes__", "tool.mes."],
    "requiredSkillIds": []
  },
  "tenantScope": { "mode": "SINGLE_TENANT", "tenantId": "tenant-a" },
  "capacity": { "maxConcurrentRuns": 32, "reservedForSession": 8, "maxQueueDepth": 200, "headroomRatio": 0.2 },
  "dispatchPolicy": {
    "strategy": "LOAD_AWARE",
    "priorityClasses": ["P0", "P1", "P2", "P3"],
    "defaultPriority": "P2",
    "queueTtlMs": 900000,
    "fairness": { "perTenant": true, "agingSeconds": 300 }
  },
  "status": "ACTIVE | PAUSED | DRAINING | CLOSED",
  "createdBy": "admin",
  "createdAt": "2026-11-11T06:00:00Z",
  "revision": 1
}
```

### 3.2 池的组成与成员

- 池成员 = 同时满足 `fleetTags`（AND 语义，可在 selectors 中扩展 OR 组）且 `REGISTERED`、租户匹配、兼容矩阵满足的 DSHResource。
- 资源可属于多个池（标签匹配）；调度器按池取候选集。
- `capacity.maxConcurrentRuns` 是池级上限；仍受每资源并发、订阅 `maxConcurrency`、配额约束，取最小值。
- `reservedForSession` 为 Session 线预留，避免 Event 洪峰挤占交互式会话（建议值，非实测）。
- 池生命周期：`ACTIVE`（正常调度）→ `PAUSED`（不新建，DRAIN 现有）→ `DRAINING`（拒绝新任务，等待运行中完成）→ `CLOSED`（不可恢复）；状态变更审计。

### 3.3 池与订阅/调度关系

```text
Subscription.poolSelector(池 或 标签)
  → 候选资源 = 池成员 ∪ 标签匹配资源，再按兼容/租户/容量/健康过滤
  → 评分（负载、队列、亲和、优先级老化）→ 选择
  → 无候选：排队 + 告警；超 TTL：拒绝（EVT_NO_CAPACITY）
  → 选中的 Assignment/RuntimeInstance 必须 ready 且 accept_new_tasks（ADR-0005）
```

## 4. DSHResource 与注册/attestation

### 4.1 对象

```json
{
  "resourceId": "dshres.<tenant>.<nodeId>.<instanceId>",
  "tenantId": "tenant-a",
  "nodeId": "node-01",
  "runtimeInstanceId": "dsh-01",
  "displayName": "质量部-上海-01",
  "fleetTags": ["plant-shanghai", "quality-desk"],
  "runtime": { "type": "dsh", "version": "0.2.1-rc.3", "capabilities": ["executable", "observable", "governable"] },
  "registration": {
    "status": "PENDING | REGISTERED | SUSPENDED | REVOKED",
    "enrolledAt": "2026-11-11T05:00:00Z",
    "certificateFingerprint": "sha256:...",
    "nodeKeyId": "key.<sha256(pubkey).slice(0,16)>",
    "tenantBinding": "tenant-a",
    "attestationDigest": "sha256:...",
    "attestedAt": "2026-11-11T05:00:10Z",
    "attestationExpiresAt": "2026-11-11T17:00:10Z",
    "complianceClaims": [
      { "claim": "os.windows.11", "value": true, "source": "node-agent", "evidenceDigest": "sha256:..." },
      { "claim": "disk.encrypted", "value": true, "source": "node-agent", "evidenceDigest": "sha256:..." }
    ]
  },
  "lastSeen": "2026-11-11T06:00:00Z",
  "activeAssignments": ["asg.quality-desk"],
  "capacity": { "maxConcurrentRuns": 4, "activeRuns": 1, "queueDepth": 0 },
  "suspendedReason": null,
  "createdAt": "2026-11-11T05:00:00Z",
  "revision": 1
}
```

### 4.2 资源身份与 attestation 方案比较（OQ-29 已决：方案 A；保留比较供审计）

| 方案 | 机制 | 优点 | 缺点/风险 | 适用 |
|---|---|---|---|---|
| **A（推荐）** | mTLS 客户端证书（现有 enrollment token + 证书指纹）**+** 资源节点 Ed25519 身份密钥（挑战响应签名）**+** tenant 绑定声明 | 复用现有 mTLS/enrollment 资产；双向身份；可绑定 tenant；离线可验签 | 证书/密钥生命周期运维；需要信任库轮换；节点密钥存于本机需保护 | 一期主方案 |
| B | 仅节点身份密钥（注册时用一次性 enrollment token 绑定公钥，后续挑战响应） | 部署轻、无需 CA | 无传输层双向认证；token 泄露风险更高；与现有 mTLS 投资脱节 | A 的降级/受限环境 |
| C | 设备合规声明（OS 版本、磁盘加密、EDR、域加入）作为独立证据 | 可表达终端合规 | 声明需可信执行环境/端点管理背书；不能单独证明"是这个资源" | 作为 A 的**附加证据**，不作为主身份 |
| D | 仅静态注册 token（无挑战响应） | 最简单 | 可重放/可冒用；不满足 PR-28/DD-28 证据要求 | 不采用 |

**已决（OQ-29，Human 2026-11-11，方案 A）**：A 为主，C 作为附加合规声明（默认 **informational**；是否升为门禁硬条件＝OQ-FLT-14，**仍 OPEN**）；B 仅作为受限环境的显式例外（必须 ADR + 审计）。

### 4.3 注册流程（建议）

```text
1. 管理员在治理面创建 enrollment token（tenantId、nodeId、过期时间、一次性；复用现有 enrollment_tokens）
2. 节点/DSH 客户端首次启动：用 token 注册 node（现有 /api/v1/nodes），获取 mTLS 证书
3. 资源注册：POST /api/v1/market/dsh/resources/register（mTLS）
   请求：{ resourceId?, nodeId, runtimeInstanceId, runtime{type,version,capabilities},
           displayName, fleetTags[], nodePublicKey, tenantId, complianceClaims[], nonce }
4. 治理面校验：
   a. mTLS 证书有效且未吊销；证书指纹与 node 记录一致（若已存在）
   b. node.tenant_id == 请求 tenantId；token 未使用且未过期
   c. 用 nodePublicKey 验证挑战签名（服务端下发 challenge nonce，客户端签名）
   d. fleetTags 在租户允许集合内；runtime 兼容矩阵满足
   e. 资源 ID 未绑定其他 tenant
5. 生成 resourceId（若未提供则按 tenant+node+instance 派生）；持久化；返回 attestationDigest + 有效期
6. 周期复证：心跳携带 attestationDigest + runtime 版本 + 证据；服务端按 TTL 要求复证
7. 吊销：管理员/安全事件 → REGISTERED→REVOKED；证书吊销；Lease/ToolGrant 级联失效
```

- 挑战响应：`challenge = base64url(random 32B)`；`signed = Ed25519(nodeKey, "EAAGP/RESOURCE-ATTEST/v1\n" + tenantId + "/" + resourceId + "/" + challenge)`；服务端用登记公钥验证。
- 证据签名：`attestationDigest = digest({resourceId, nodeId, runtimeInstanceId, tenantId, nodeKeyId, certFingerprint, challenge, attestedAt})`。

### 4.4 门禁（DSH 市场）

- 所有 `/api/v1/market/dsh/*` 必须：
  1. mTLS 客户端证书有效（传输层）：证书链可验到 SEC `ENROLLMENT_CA` 信任锚，未过期，**未吊销**（CRL/OCSP 或 SEC 判定）；信任锚/CRL 新鲜度超阈值 → `503 SHR_TRUST_ANCHOR_STALE`（不可判定，fail-closed）；
  2. 解析出 `resourceId`（证书 SAN/绑定关系 + 请求头仅作校验，**不以客户端自报为权威**）；
  3. 资源 `status=REGISTERED`；`attestation` 有效（`attestationExpiresAt > now`，且未被判安全失败）；tenant 匹配；
     证明/证书的失败分类（安全失败 vs 时效性过期）见 `b4-b7-b8/attestation-expiry-semantics.md` §2——**门禁一律拒绝**，但只有安全失败才触发运行中立即终止；
  4. 请求 tenant == 资源 tenant（selector 只能收窄，不能越权）；
  5. 该资源的节点密钥未 `RETIRED/REVOKED`（`SHR_NODE_KEY_RETIRED`）、未登记给其他资源（`SHR_RESOURCE_CONFLICT`）；
  6. 每次访问记录 `resource_access` 审计（允许/拒绝、原因码、requestId、证书指纹前 16 位）；
  7. 列表类仍 `200 items=[]`、动作类 403（不泄露）；不得有"匿名只读"或"token-only 回退"路径。
- 未注册/暂停/吊销：
  - 列表类（`GET /dsh/listings`、`GET /dsh/agents`）→ **返回空列表 + 200**（不泄露目录，PR-28），并发 `Cat` 审计；不使用 404 解释性信息。
  - 动作类（创建会话/领取 Manifest/工具调用）→ `403 SHR_RESOURCE_NOT_REGISTERED` / `SHR_RESOURCE_SUSPENDED` / `SHR_ATTESTATION_EXPIRED`。
  - 禁止任何"匿名只读目录"或"token-only 回退"路径。
- 资源状态与市场可见性：只有 REGISTERED 资源能看到企业 Agent 市场清单；`SUSPENDED` 立即不可见且不可启动新会话；运行中按终止策略处理。

## 5. 资源健康、容量与调度输入

| 数据 | 来源 | 用途 | 过期/缺失 |
|---|---|---|---|
| `lastSeen` | 心跳（≤15s 建议） | 活跃判定 | 超 3×心跳 → `UNREACHABLE`，不接新任务 |
| `runtime.version/capabilities` | 注册+复证 | 兼容过滤 | 不匹配 → 候选排除 |
| `capacity.maxConcurrentRuns/sessionReserved` | 注册/复证声明 | 资源槽位（`slots`/`sessionReserved`） | 缺失 → `UNKNOWN`，不参与派发（见 `b4-b7-b8/capacity-metric-definition.md` §2） |
| `capacity.globalActiveRuns`（中心计数） | RUN/Session 运行事实（**权威**）；节点上报仅交叉校验 | 负载评分/容量扣减 | 不使用节点陈旧值；中心计数漂移 → 告警（`CAPACITY_COUNTER_DRIFT`） |
| `assignment.state/accept_new_tasks/observed_accept_new_tasks` | FLT | 是否可接单 | 未 ready → 不可调度（ADR-0005） |
| `attestationExpiresAt` / `attestationState` | 注册/复证 | 门禁/候选 | **安全失败 → 立即终止；时效性过期 → 只阻断新任务，运行中按 Lease TTL fail-closed**（见 `b4-b7-b8/attestation-expiry-semantics.md` §2/§4） |
| `drift` | 节点收敛失败 | 调度排除 + 告警 | drift 资源不接新任务 |

- 心跳示例（DSH→EAAGP，建议扩展现有 `/runtime-instances/{id}/heartbeat` 或新增 `/dsh/resources/{id}/heartbeat`）：

```json
{
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "attestationDigest": "sha256:...",
  "runtimeVersion": "0.2.1-rc.3",
  "capacity": { "maxConcurrentRuns": 4, "activeRuns": 1, "queueDepth": 0 },
  "assignments": [{ "assignmentId": "asg.quality-desk", "state": "ready", "acceptNewTasks": true }],
  "sessionLeases": [{ "leaseId": "lease.001", "sequence": 3 }],
  "observedAt": "2026-11-11T06:00:00Z"
}
```

## 6. API（建议契约）

| # | 方法/路径 | 用途 | Action（提案） | 认证 |
|---|---|---|---|---|
| R-01 | `POST /api/v1/market/dsh/resources/register` | 资源注册 | `dsh.resource.register` | mTLS + enrollment token + 挑战签名 |
| R-02 | `POST /api/v1/market/dsh/resources/{id}/attest` | 复证 | `dsh.resource.attest` | mTLS + 挑战签名 |
| R-03 | `POST /api/v1/market/dsh/resources/{id}/heartbeat` | 心跳/容量 | `dsh.resource.heartbeat` | mTLS（Registered） |
| R-04 | `GET /api/v1/market/dsh/resources/{id}/attestation` | 查询证明（管理面） | `mkt.resource.read` | SSO/SEC |
| R-05 | `POST /api/v1/market/dsh/resources/{id}/suspend` / `revoke` | 暂停/吊销 | `mkt.resource.manage` | SSO/SEC |
| R-06 | `GET /api/v1/market/pools` / `POST /pools` / `GET /pools/{id}/capacity` | 池管理/容量 | `mkt.pool.read` / `mkt.pool.manage` | SSO/SEC |
| R-07 | `GET /api/v1/market/dsh/listings` | DSH 市场目录（门禁） | `mkt.catalog.read` + resource gate | mTLS（Registered） |
| R-08 | `GET /api/v1/market/dsh/agents` | 我的岗位（Grant+池可用） | `mkt.grant.read` + gate | mTLS（Registered） |

**错误码**

| 代码 | HTTP | 含义 |
|---|---|---|
| `SHR_RESOURCE_NOT_REGISTERED` | 403 | 未注册（动作类） |
| `SHR_RESOURCE_SUSPENDED` | 403 | 已暂停 |
| `SHR_RESOURCE_REVOKED` | 403 | 已吊销 |
| `SHR_ATTESTATION_EXPIRED` | 403 | 证明过期 |
| `SHR_ATTESTATION_INVALID` | 403 | 挑战签名/证书/租户不匹配 |
| `SHR_TENANT_MISMATCH` | 403 | 跨租户 |
| `SHR_RESOURCE_CONFLICT` | 409 | resourceId 已绑定其他租户/节点 |
| `SHR_RUNTIME_INCOMPATIBLE` | 409 | 运行时不满足池/订阅要求 |
| `SHR_TOKEN_INVALID` | 401 | enrollment token 无效/已用/过期 |
| `SHR_CHALLENGE_EXPIRED` | 401 | 挑战 nonce 过期/重放 |
| `EVT_POOL_NOT_FOUND` / `EVT_POOL_INCOMPATIBLE` | 409 | 池/候选不可用 |
| `EVT_NO_CAPACITY` | 503/202 | 无容量（排队/拒绝） |

## 7. 与现有实现的差距（已核实）

1. 现有只有 `node`/`runtime_instance`，**没有 DSHResource 资源实体**、没有 attestation 表；`node.certificate_fingerprint` + `enrollment_status` 是最小起点。
2. 现有 `node-agent.mjs` 注册的是 node（`POST /nodes`）与 instance 心跳（`POST /runtime-instances/{id}/heartbeat`），**没有资源注册/挑战响应/复证**。
3. 现有 mTLS 是传输层双向认证（`node-agent/transport.mjs`），但没有"资源身份 ↔ tenant ↔ 证书/密钥"的治理侧绑定与吊销联动。
4. 现有 `/api/v1/runtime-instances` 查询可用于池候选，但缺少 fleetTags、容量、attestation 字段。
5. 现有审批/审计/Outbox 可复用（`normalized_run_event`、`outbox_events`、`authz_log`）。

## 8. 失败与恢复

| 场景 | 表现 | 恢复 |
|---|---|---|
| **安全失败**：签名验不过 / 证书吊销（CRL 命中）/ 手动 revoke/suspend / 密钥退役 / tenant 越权 | 403 `SHR_ATTESTATION_INVALID`/`SHR_CERT_REVOKED`/`SHR_RESOURCE_REVOKED`（`retryable=false`）；池排除；**运行中立即终止**（安全点，`revocationEpoch+1`，`partial` 为标记） | `REVOKED` 不可逆：重新注册 + 新密钥/证书 + 人工解除；`SUSPENDED` 需安全事件结案 |
| **时效性过期**：attestation TTL 到期 / 离线 / 网络抖动 / 控制面不可达 | 403 `SHR_ATTESTATION_EXPIRED`（`retryable=true`）；列表 200 空；候选 `CAND_ATTESTATION_EXPIRED`；**不终止运行中**；不发新 Lease/ToolGrant；到 Lease TTL → `OFFLINE_HALTED` | 复证成功即自动恢复；控制面恢复后先复证再继续 |
| 客户端证书过期（非吊销） | `SUSPENDED` + 告警（运维）；不按安全事件 | 续证 + 复证 |
| 信任锚/CRL 同步过期（>24h） | 503 `SHR_TRUST_ANCHOR_STALE`（不可判定 → 阻断新任务） | 修复同步；见 `trust-root-contract.md` |
| 群体性安全失败（≥阈值） | `SUSPECTED_SYSTEMIC`：继续阻断新任务、**暂停自动终止**、告警 | SEC 人工确认 `CONFIRM_SECURITY`/`CONFIRM_CONTROL_PLANE` |
| 挑战重放 | 401/409 `SHR_CHALLENGE_EXPIRED`/`SHR_CHALLENGE_USED` | 重新取 challenge |
| 心跳长时间中断 | `UNREACHABLE`，候选排除；Assignment 不再接单 | 心跳恢复 + 复证 |
| 资源 drift | 调度排除 + 告警；不新建任务 | 节点重新收敛 |
| 池无候选 | 排队 + `EVT_NO_CAPACITY` 告警 | 扩容/改标签（运维） |
| tenant 绑定冲突 | 409，人工介入 | 安全审计 |
| 资源密钥泄露 | 吊销 keyId/证书 → 全部门禁拒绝；Lease/ToolGrant 级联失效 + epoch+1 | 重新注册、密钥轮换（双人复核） |

## 9. 开放决策与建议

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-29 | 资源注册/attestation 机制 | **已决（Human 2026-11-11，方案 A）**；CA/purpose/吊销实现待 SEC | SEC（实现）+ Architect（契约） |
| OQ-31 | `market-install` 历史节点兼容 | 旧 node/instance 注册保留；新资源模型 additive，不迁移历史 | Manager + SEC |
| OQ-34 | 容量不足策略 | 排队+告警+TTL 拒绝；一期不自动扩缩容 | Human + Architect |
| OQ-37 | 本地工具资源范围 | 受管设备/专用 worker 先行；高风险专用资源池 | Human + SEC（见 tool-execution-modes） |

## 10. 追溯

| 决策/需求 | 落点 |
|---|---|
| M-03 仅注册资源可见市场 | EP-INV-02、§4.4 |
| M-04 池/标签动态分配 | §3、§5 |
| DD-24 固定版本 | 资源注册的 runtime 兼容矩阵 |
| PR-28 未注册不泄露目录 | §4.4 空列表语义 |
| PR-29 无容量排队不静默丢弃 | §3.3、§7 |
| REQ-MKT-004/008/009 | 目录门禁、部署分离、权限分离 |
| OQ-29 | §4.2 方案比较 |

## 11. NOT RUN / 待验证

- `NOT RUN`：未实现资源注册/attestation/池 API；未创建表；未在真实 mTLS 环境验证挑战流程。
- 待验证：现有 `enrollment_tokens`/`node` 注册流程与生产节点证书的实际配置；SEC 是否已有设备合规数据源；`runtime_instance` 与 DSH 进程是否 1:1 稳定。
