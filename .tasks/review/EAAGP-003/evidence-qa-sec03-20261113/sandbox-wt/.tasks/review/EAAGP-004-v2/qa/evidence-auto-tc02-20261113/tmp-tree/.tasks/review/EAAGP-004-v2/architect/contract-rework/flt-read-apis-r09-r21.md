# FLT 读取/命令 API 契约：R-09 ～ R-21（资源 / 池 / 健康 / 门禁 / 挑战）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；数据 Owner = FLT
- 返工来源：`joint-check-rework-task.md` P0-10；`joint-check-sec-flt.md` §7、API-JC-01～11、§9.1 NEW-03、§9.2 FIX-09/FIX-18/FIX-19、§11.2 第 8 条
- 上游：`execution-pool-and-dsh-registration.md` §6（R-01～R-08）、`pd-flt/design-handoff.md` §1/§5、`pd-flt/functional-points.md` FP-RES/FP-POOL/FP-ATT/FP-GATE
- 配套：`d5-pool-candidate-contract.md`（R-11/R-14 的判定语义）、`execution-pool-owner-fix.md`（归属回写）
- 效力：只定义 API；本轮不写路由、不改生产代码/Migration/PD 文件。
- 补丁应用：2026-11-13 已应用 `final-round/s-sec-decisions.md` 的 P-S-14（R-05 200→202；文本级；仍为 `proposed`，见 `final-round/patch-application-2-report.md`）。

---

## 0. 编号与范围

联合校验把 PD 已画、Architect 未定义的端点编号为 R-09～R-21。其中 R-12/R-15/R-16/R-20/R-21 是**命令端点**（写），但 PD 页面依赖它们且没有其他契约落点，故一并定义。

| # | 方法/路径 | 类型 | 用途 | 页面 | 权限（提案） |
|---|---|---|---|---|---|
| R-09 | `GET /api/v1/market/dsh/resources` | 读 | 资源列表（管理面全量） | P05 | `mkt.resource.read` |
| R-10 | `GET /api/v1/market/dsh/resources/{resourceId}` | 读 | 资源详情 | P06 | `mkt.resource.read` |
| R-11 | `GET /api/v1/market/dsh/resources/{resourceId}/matched-pools` | 读 | 资源→池反查（派生） | P06 | `mkt.resource.read` |
| R-12 | `POST /api/v1/market/dsh/resources/{resourceId}/rotate-key` | 命令 | 轮换节点密钥 | P08 | `mkt.resource.manage` |
| R-13 | `GET /api/v1/market/pools/{poolId}` | 读 | 池详情 | P02 | `mkt.pool.read` |
| R-14 | `GET /api/v1/market/pools/{poolId}/candidates` | 读 | 候选/排除/原因码 | P03 | `mkt.pool.read` |
| R-15 | `PUT /api/v1/market/pools/{poolId}` | 命令 | 编辑池（CAS） | P04 | `mkt.pool.manage` |
| R-16 | `POST /api/v1/market/pools/{poolId}/{pause\|resume\|drain\|close}` | 命令 | 池状态动作 | P02 | `mkt.pool.manage` |
| R-17 | `GET /api/v1/market/pools/{poolId}/audit` | 读 | 池审计时间线 | P02 | `mkt.pool.read` |
| R-18 | `GET /api/v1/market/fleet/health` | 读 | 舰队健康聚合 | P09 | `mkt.resource.read` |
| R-19 | `GET /api/v1/market/dsh/resource-access-events` | 读 | 门禁事件 | P10 | `mkt.resource.read`（+ 审计读） |
| R-20 | `POST /api/v1/market/dsh/resources/register/challenge` | 命令（挑战） | 注册挑战 | P07 | `dsh.resource.register` |
| R-21 | `POST /api/v1/market/dsh/resources/{resourceId}/attest/challenge` | 命令（挑战） | 复证/轮换挑战 | P08 | `dsh.resource.attest` |

**本次同时补丁的既有端点**：

| # | 端点 | 补丁 |
|---|---|---|
| R-03 | `POST /api/v1/market/dsh/resources/{id}/heartbeat` | 心跳 v2 字段/兼容/新鲜度 |
| R-05 | `POST /api/v1/market/dsh/resources/{id}/suspend\|revoke` | `expectedRevision`/`reason`/`confirmResourceId`/级联 |
| S-04 | `GET /api/v1/market/pools/{poolId}/capacity` | 容量/负载/队列字段口径 |

**前缀说明**：路径沿用 `/api/v1/market/*`；这些对象由 **FLT** 拥有，路径名不代表 MKT 所有权（见 `execution-pool-owner-fix.md`）。

---

## 1. 通用约定

1. **响应**：成功直接返回对象；错误 `{error:{code,message,requestId,details?}}`。
2. **列表**：`{items,nextCursor}`；`limit` 默认 50、上限 200；游标稳定排序（资源 `resourceId`、池 `poolId`、事件 `occurredAt+eventId`）。
3. **新鲜度**：所有读模型带 `asOf`；`asOf` 超过 2×心跳窗口（默认 90s）→ 页面标 `STALE`。
4. **租户**：跨租户统一 `404`；`tenantId` 参数只能收窄。
5. **revision/CAS**：池/资源读模型返回 `revision` 与 `ETag`（`"pool-7"`/`"res-3"`）；写操作必须 `If-Match` 或 `expectedRevision`；冲突 `409` + 当前对象摘要 + `currentRevision`（不覆盖）。
6. **管理面 vs DSH 门禁**：R-09～R-19 是**管理面全量读**（含 PENDING/SUSPENDED/REVOKED），权限 `mkt.resource.read`；DSH `/market/dsh/listings`（R-07）仍是“未注册 200 空列表”。两者口径不同，不可互相替代（OQ-FLT-02 待 Human 最终确认）。
7. **写操作幂等**：`Idempotency-Key` 头；资源/池状态动作按状态机幂等。
8. **审计**：所有命令写 `sec_audit_event`（`link_type=DSH_RESOURCE|POOL`）；读敏感详情（证明/轮换）写 `AUDIT_SENSITIVE_READ`。
9. **时间**：ISO-8601 UTC。
10. **不泄露**：错误信息不解释对象是否存在；跨租户不回显名称。

---

## 2. R-09 资源列表（P05）

```http
GET /api/v1/market/dsh/resources?status=&attestation=&health=&tenantId=&tag=&runtimeVersion=&legacyInstance=&q=&include=summary&cursor=&limit=
```

| 参数 | 取值 | 说明 |
|---|---|---|
| `status` | `PENDING,REGISTERED,SUSPENDED,REVOKED`（多值逗号） | 注册状态 |
| `attestation` | `valid,expiring,expired,missing` | 证明状态（`expiring` ≤2h，建议值） |
| `health` | `ONLINE,UNREACHABLE,DRIFT,ATTEST_EXPIRING,ATTEST_EXPIRED,UNKNOWN` | 健康 |
| `tenantId` | string | 只能收窄 |
| `tag` | string（可多值 AND） | `fleetTags` |
| `runtimeVersion` | semver range | 兼容筛选 |
| `legacyInstance` | `true,false` | 无 DSHResource 的历史实例（OQ-31 additive） |
| `q` | string | 匹配 `resourceId/displayName/nodeId`，不搜标签外内容 |
| `include` | `summary` | 返回聚合统计 |

响应：

```json
{
  "items": [
    {
      "resourceId": "dshres.tenant-a.node-01.dsh-01",
      "tenantId": "tenant-a",
      "nodeId": "node-01",
      "runtimeInstanceId": "dsh-01",
      "displayName": "质量部-上海-01",
      "fleetTags": ["plant-shanghai", "quality-desk"],
      "runtime": { "type": "dsh", "version": "0.2.1", "capabilities": ["executable"] },
      "registrationStatus": "REGISTERED",
      "attestation": { "digest": "sha256:...", "attestedAt": "...", "expiresAt": "..." },
      "health": "ONLINE",
      "capacity": { "maxConcurrentRuns": 4, "globalActiveRuns": 1, "queueDepth": 0 },
      "acceptNewTasks": true,
      "lastSeen": "2026-11-12T08:00:00Z",
      "legacyInstance": false,
      "revision": 3
    }
  ],
  "summary": {
    "visible": 12,
    "gateAvailable": 10,
    "expiring": 1,
    "expired": 1,
    "unreachable": 1,
    "drift": 0,
    "pending": 2
  },
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

- `summary` 统计**当前筛选结果**（无筛选时即全量）；`visible` 为管理面可见数，**不是** DSH 市场可见数。
- 空结果 `200 items=[]`；不显示隐藏计数。
- 权限 `mkt.resource.read`；跨租户 `404`。
- 错误：`503 FLT_READ_MODEL_UNAVAILABLE`、`400 FLT_FILTER_INVALID`。

---

## 3. R-10 资源详情（P06）

```http
GET /api/v1/market/dsh/resources/{resourceId}
If-None-Match: "res-3"   （可选）
```

响应 `200`（`ETag: "res-3"`；未变化 `304`）：

```json
{
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "tenantId": "tenant-a",
  "nodeId": "node-01",
  "runtimeInstanceId": "dsh-01",
  "displayName": "质量部-上海-01",
  "fleetTags": ["plant-shanghai", "quality-desk"],
  "runtime": { "type": "dsh", "version": "0.2.1-rc.3", "capabilities": ["executable", "observable", "governable"] },
  "registration": {
    "status": "REGISTERED",
    "enrolledAt": "2026-11-11T05:00:00Z",
    "certificateFingerprint": "sha256:...",
    "nodeKeyId": "key.<...>",
    "tenantBinding": "tenant-a",
    "attestationDigest": "sha256:...",
    "attestedAt": "2026-11-11T05:00:10Z",
    "attestationExpiresAt": "2026-11-11T17:00:10Z",
    "attestationVersion": 4,
    "complianceClaims": [
      { "claim": "os.windows.11", "value": true, "source": "node-agent", "evidenceDigest": "sha256:..." }
    ],
    "suspendedReason": null,
    "revokedReason": null
  },
  "health": { "state": "ONLINE", "lastSeen": "2026-11-12T08:00:00Z", "lastSeenAgeSec": 3, "drift": false, "asOf": "2026-11-12T08:00:03Z" },
  "capacity": { "maxConcurrentRuns": 4, "globalActiveRuns": 1, "queueDepth": 0, "reservedForSession": 1 },
  "assignments": [
    { "assignmentId": "asg.quality-desk", "state": "ready", "acceptNewTasks": true, "observedAcceptNewTasks": true }
  ],
  "gateDecision": {
    "eligible": true,
    "checks": [
      { "code": "mTLS", "ok": true },
      { "code": "RESOURCE_REGISTERED", "ok": true },
      { "code": "ATTESTATION_VALID", "ok": true },
      { "code": "TENANT_MATCH", "ok": true }
    ]
  },
  "legacyInstance": false,
  "revision": 3,
  "createdAt": "2026-11-11T05:00:00Z",
  "updatedAt": "2026-11-12T07:00:00Z"
}
```

规则：

1. `registration.status` 是门禁事实；`assignments[].state` 是部署事实；两者独立（EP-INV-04）。
2. `capacity.globalActiveRuns` 为跨池全局并发（权威）；节点上报仅交叉校验。
3. `gateDecision.checks` 是**门禁 5 项**的只读投影：`mTLS/RESOURCE_ID/REGISTERED/ATTESTATION/TENANT_MATCH`；不含授权判定。
4. 缺字段（旧节点未上报）返回 `null` 或 `UNKNOWN`，**不得填 0**。
5. `404` 不存在/跨租户；`503` 读模型不可用。

---

## 4. R-11 匹配的池（P06）

完整语义见 `d5-pool-candidate-contract.md` §6。此处摘要：

```http
GET /api/v1/market/dsh/resources/{resourceId}/matched-pools?status=&cursor=&limit=
```

- 权限 `mkt.resource.read`。
- 返回每个池的 `matched/member/eligible/checks/exclusionCodes/noMatchReason/asOf`。
- 复用候选派生函数；不物化；不构成调度承诺。
- 空结果 `200 items=[]`（“未匹配任何池”）；跨租户 `404`。

---

## 5. R-12 轮换节点密钥（P08）

### 5.1 挑战

```http
POST /api/v1/market/dsh/resources/{resourceId}/attest/challenge
{ "purpose": "ROTATE_KEY", "newNodePublicKey": "base64url(...)", "tenantId": "tenant-a" }
→ 200 { "challengeId": "chl.…", "challenge": "base64url(32B)", "expiresAt": "…", "purpose": "ROTATE_KEY" }
```

### 5.2 轮换

```http
POST /api/v1/market/dsh/resources/{resourceId}/rotate-key
If-Match: "res-3"
Idempotency-Key: rotate:node-01:2026-11-12
```

请求：

```json
{
  "newNodePublicKey": "base64url(...)",
  "newNodeKeyId": "key.<fingerprint>",
  "challengeId": "chl.…",
  "signature": "base64url(Ed25519(oldKey, domainSep + challengeId))",
  "gracePeriodSeconds": 604800,
  "expectedRevision": 3
}
```

响应 `202`：

```json
{
  "resourceId": "dshres.…",
  "newNodeKeyId": "key.…",
  "oldNodeKeyId": "key.…",
  "status": "ROTATING",
  "graceUntil": "2026-11-19T08:00:00Z",
  "revision": 4,
  "cascade": { "leasesToReissue": 2, "toolGrantsToReissue": 3 }
}
```

规则：

1. 仅 `registration.status=REGISTERED`；否则 `409 FLT_ROTATE_NOT_ALLOWED`。
2. 挑战一次性，绑定 `resourceId + purpose + newNodeKeyId`，TTL ≤5min；重放 `401 SHR_CHALLENGE_EXPIRED`。
3. 新钥立即 ACTIVE；旧钥在 `graceUntil` 内仍可验签，之后 `RETIRED`。
4. 级联：Lease/ToolGrant 需要重新签发（由 DELIV/SEC 契约联动）；本端点只返回计数，不直接改下游。
5. 幂等：同 `Idempotency-Key` 返回同结果；同 `newNodeKeyId` 重复 → `200` 当前状态。
6. `expectedRevision` 不匹配 → `409 FLT_RESOURCE_REVISION_CONFLICT`。
7. **未实现/不允许**：`409 FLT_ROTATE_NOT_ALLOWED` / `409 KEY_PURPOSE_NOT_IMPLEMENTED`（轮换密钥 purpose 未实现时）。
8. 审计：`RESOURCE_KEY_ROTATED`（含 old/new keyId、graceUntil、actor）。

---

## 6. R-13 池详情（P02）

```http
GET /api/v1/market/pools/{poolId}
If-None-Match: "pool-7"
```

响应 `200`（`ETag: "pool-7"`）：

```json
{
  "poolId": "pool.quality-desk",
  "tenantId": "tenant-a",
  "displayName": "质量部 DSH 执行池",
  "description": "…",
  "fleetTags": ["plant-shanghai", "quality-desk"],
  "compatibility": {
    "runtimeType": "dsh",
    "runtimeVersionRange": ">=0.2.1 <0.4.0",
    "requiredCapabilities": ["executable", "observable"],
    "requiredToolNamespaces": ["mcp__mes__"],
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
  "status": "ACTIVE",
  "revision": 7,
  "load": { "activeRuns": 12, "queueDepth": 3, "asOf": "2026-11-12T08:00:00Z" },
  "members": {
    "total": 9,
    "eligible": 7,
    "memberAvailableConcurrency": 14,
    "crossPoolNote": "本池成员可供并发不可跨池相加；资源槽位全局扣减"
  },
  "createdBy": "admin",
  "createdAt": "2026-11-11T06:00:00Z",
  "updatedAt": "2026-11-12T06:00:00Z"
}
```

规则：

1. `members` 是**派生摘要**（`GET /candidates?include=summary` 的聚合），不物化。
2. `capacity.maxConcurrentRuns` 是池逻辑上限，**不是**资源容量总和。
3. `load.activeRuns` 是本池派发数；`resource.globalActiveRuns` 才是扣减权威。
4. 404 `FLT_POOL_NOT_FOUND`；503 `FLT_READ_MODEL_UNAVAILABLE`。
5. 页面必须显示 `crossPoolNote`（或等价文案）。

---

## 7. R-14 候选（P03）

完整语义见 `d5-pool-candidate-contract.md` §5。摘要：

```http
GET /api/v1/market/pools/{poolId}/candidates?filter=all|member|eligible|excluded&limit=&cursor=
```

- 返回 `member/eligible/checks[]/exclusionCodes[]/memberExclusionCodes[]/eligibleExclusionCodes[]/capacity/asOf`。
- `checks[]` 覆盖 C1–C9，`layer` 区分 MEMBER/ELIGIBLE；成员失败时 eligible 检查 `evaluated=false`。
- 权限 `mkt.pool.read`；空 `200 items=[]`。

---

## 8. R-15 编辑池（P04）

```http
PUT /api/v1/market/pools/{poolId}
If-Match: "pool-7"
Idempotency-Key: pool-update:pool.quality-desk:7
```

请求：完整池定义（与 R-13 响应同构，去掉 `revision/load/members/createdBy/createdAt/updatedAt`）。

响应 `200`：

```json
{
  "poolId": "pool.quality-desk",
  "revision": 8,
  "status": "ACTIVE",
  "updatedAt": "2026-11-12T08:10:00Z",
  "changes": ["fleetTags", "capacity.maxConcurrentRuns"]
}
```

规则：

1. `If-Match`/`expectedRevision` **必填**；缺失 `428 FLT_PRECONDITION_REQUIRED`；不匹配 `409 FLT_POOL_REVISION_CONFLICT` + `{currentRevision}`。
2. 服务端校验：标签在租户允许集合、兼容矩阵合法、容量 >0、`headroomRatio ∈ [0,1)`、`queueTtlMs` 合法；失败 `400 FLT_POOL_VALIDATION_FAILED`。
3. 语义变更（`fleetTags/compatibility/tenantScope/capacity.maxConcurrentRuns`）会使候选集变化，但不回溯取消已派发 Task。
4. `revision+1`；写审计 `POOL_UPDATED`（含 changes/diff）。
5. 幂等：同 `Idempotency-Key` 同 body → 返回同 revision；不同 body → `409 IDEMPOTENT_CONFLICT`。

---

## 9. R-16 池状态动作（P02）

```http
POST /api/v1/market/pools/{poolId}/pause|resume|drain|close
If-Match: "pool-7"
```

请求：

```json
{ "reason": "维护窗口", "expectedRevision": 7, "drainMode": "DRAIN" }
```

`drainMode`：`DRAIN`（默认，运行中继续、不接新任务）| `CANCEL_QUEUED`（取消排队任务，需更高权限）。

响应 `202`：

```json
{ "poolId": "pool.quality-desk", "status": "DRAINING", "revision": 8, "effectiveAt": "2026-11-12T08:10:00Z", "queuedTasks": 3 }
```

状态语义（提案；OQ-FLT-03 待 AUTO/Manager 最终确认）：

| 动作 | From → To | 运行中任务 | 新任务 | 可恢复 |
|---|---|---|---|---|
| `pause` | ACTIVE → PAUSED | 继续（DRAIN） | 拒绝 | `resume` |
| `resume` | PAUSED → ACTIVE | — | 恢复 | — |
| `drain` | ACTIVE/PAUSED → DRAINING | 继续至完成 | 拒绝 | `resume`（回到 ACTIVE） |
| `close` | 任意 → CLOSED | 不强制终止；按终止契约处理 | 拒绝 | **不可恢复** |

规则：

1. 状态机幂等：已在目标态 → `200` 当前状态（不报错）。
2. `close` 需二次确认（`confirmPoolId` 与 `poolId` 一致）；不一致 `400 FLT_POOL_CONFIRM_MISMATCH`。
3. `drain` 的 `drainTimeoutMs` 可配；超时后页面提示“仍有运行中任务”，**不伪造完成**。
4. 不影响资源状态（池暂停 ≠ 资源暂停）。
5. 审计：`POOL_PAUSED/RESUMED/DRAINING/CLOSED`（含 reason/actor/revision）。

---

## 10. R-17 池审计时间线（P02）

```http
GET /api/v1/market/pools/{poolId}/audit?type=&actorId=&from=&to=&cursor=&limit=
```

响应：

```json
{
  "items": [
    {
      "eventId": "evt.…",
      "type": "POOL_UPDATED",
      "actor": { "type": "USER", "id": "usr.…", "displayName": "…" },
      "occurredAt": "2026-11-12T08:10:00Z",
      "revision": 8,
      "summary": "fleetTags + capacity.maxConcurrentRuns",
      "diffRef": "evt.…",
      "evidenceRef": null
    }
  ],
  "nextCursor": null,
  "asOf": "…"
}
```

规则：

1. 数据来源 `sec_audit_event`（`link_type=POOL`, `link_id=poolId`）；**append-only**。
2. 默认近 30 天、上限 180 天；超范围 `400 FLT_AUDIT_RANGE_TOO_WIDE`。
3. 不返回敏感原文；`diffRef` 指向受限事件。
4. 权限 `mkt.pool.read`；导出另授权（OQ-SEC-10）。

---

## 11. R-18 舰队健康（P09）

```http
GET /api/v1/market/fleet/health?tenantId=&include=resources&limit=
```

响应：

```json
{
  "summary": {
    "registeredCount": 12,
    "gateAvailableCount": 10,
    "expiringCount": 1,
    "expiredCount": 1,
    "unreachableCount": 1,
    "driftCount": 0,
    "pendingCount": 2
  },
  "pools": [
    {
      "poolId": "pool.quality-desk",
      "displayName": "质量部 DSH 执行池",
      "status": "ACTIVE",
      "capacity": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3, "memberAvailableConcurrency": 14 },
      "members": { "total": 9, "eligible": 7 },
      "alerts": 1,
      "asOf": "…"
    }
  ],
  "alerts": [
    { "severity": "HIGH", "resourceId": "dshres.…", "poolId": null, "reason": "ATTESTATION_EXPIRED", "at": "…", "actionHint": "复证或吊销" }
  ],
  "resources": [
    { "resourceId": "dshres.…", "health": "UNREACHABLE", "lastSeen": "…" }
  ],
  "asOf": "2026-11-12T08:00:00Z",
  "stale": false
}
```

规则：

1. 四类统计口径：注册/门禁可用/临期过期/不可达 drift；字段名与 PD `FleetHealthSummary` 对齐。
2. `fleet.globalActiveRuns` 与 `fleet.availableConcurrency` 必须**去重**（同一资源被多池引用只计一次）；不提供“全池相加”字段。
3. `include=resources` 返回资源摘要（最多 `limit`，默认 50）；告警按严重度排序。
4. `asOf` 超过 90s → `stale=true`；页面必须标注。
5. 权限 `mkt.resource.read`；空舰队仍 200（计 0），不 404。

---

## 12. R-19 门禁事件（P10）

```http
GET /api/v1/market/dsh/resource-access-events?decision=&resourceId=&statusAtTime=&reasonCode=&from=&to=&requestId=&cursor=&limit=
```

| 参数 | 取值 |
|---|---|
| `decision` | `ALLOW,ALLOW_EMPTY,DENY` |
| `resourceId` | string |
| `statusAtTime` | `REGISTERED,PENDING,SUSPENDED,REVOKED,UNKNOWN` |
| `reasonCode` | `SHR_*` |
| `from/to` | 时间范围（默认近 7 天，上限 90 天） |
| `requestId` | 精确匹配 |

响应：

```json
{
  "items": [
    {
      "eventId": "evt.…",
      "occurredAt": "2026-11-12T08:00:00Z",
      "resourceId": "dshres.…",
      "statusAtTime": "REGISTERED",
      "action": "POST /api/v1/market/dsh/tasks",
      "decision": "DENY",
      "reasonCode": "SHR_ATTESTATION_EXPIRED",
      "httpStatus": 403,
      "requestId": "req_…",
      "auditRef": "evt.…"
    }
  ],
  "nextCursor": null,
  "asOf": "…"
}
```

规则：

1. 数据来源 `sec_audit_event`（`event_type=RESOURCE_ACCESS`）+ 可选 `resource_access` 表；**append-only**。
2. 不泄露目录内容；`DENY` 不解释“对象是否存在”。
3. `SHR_*` 是门禁码；池候选用 `CAND_*`，不得混用。
4. 权限 `mkt.resource.read` + 审计读；导出另授权。
5. 保留/分区待 OQ-FLT-12；默认 90 天查询窗口。

---

## 13. R-20 注册挑战（P07）

**问题（联合校验 §7.2）**：现契约 §4.3 步骤 3 要求 `POST /register` 请求携带 `nonce`，步骤 4c 又说“服务端下发 challenge nonce”——同一请求既提交又接收，单次调用无法完成签名。

**修复**：显式两阶段。

```http
POST /api/v1/market/dsh/resources/register/challenge
```

请求：

```json
{ "tenantId": "tenant-a", "nodeId": "node-01", "runtimeInstanceId": "dsh-01", "purpose": "REGISTER", "nodePublicKey": "base64url(...)" }
```

响应 `200`：

```json
{ "challengeId": "chl.01J...", "challenge": "base64url(32B)", "expiresAt": "2026-11-12T08:05:00Z", "domainSep": "EAAGP/RESOURCE-ATTEST/v1" }
```

规则：

1. 认证：mTLS + enrollment token（请求头 `X-Enrollment-Token`）；token 一次性。
2. 挑战一次性、绑定 `tenantId + nodeId + purpose + nodePublicKey`；TTL ≤5min。
3. 签名内容：`Ed25519(nodeKey, "EAAGP/RESOURCE-ATTEST/v1\n" + tenantId + "/" + nodeId + "/" + challengeId)`。
4. 重放/过期 → `401 SHR_CHALLENGE_EXPIRED`。
5. 提交注册：

```http
POST /api/v1/market/dsh/resources/register
{ "challengeId": "chl.…", "nodePublicKey": "...", "signature": "...", "nodeId": "...", "runtimeInstanceId": "...", "displayName": "...", "fleetTags": [], "runtime": {...}, "tenantId": "tenant-a", "complianceClaims": [] }
→ 200 { "resourceId": "dshres.…", "registrationStatus": "REGISTERED", "attestationDigest": "sha256:…", "attestationExpiresAt": "…", "revision": 1 }
```

6. 错误：`SHR_TOKEN_INVALID`(401)、`SHR_CHALLENGE_EXPIRED`(401)、`SHR_TENANT_MISMATCH`(403)、`SHR_RESOURCE_CONFLICT`(409)、`SHR_ATTESTATION_INVALID`(403)。
7. 审计：`RESOURCE_REGISTERED`/`RESOURCE_REGISTER_FAILED`。

---

## 14. R-21 复证/轮换挑战（P08）

```http
POST /api/v1/market/dsh/resources/{resourceId}/attest/challenge
```

请求：

```json
{ "purpose": "ATTEST | ROTATE_KEY", "tenantId": "tenant-a", "newNodePublicKey": null }
```

响应：`{challengeId, challenge, expiresAt, purpose, domainSep}`。

规则：

1. 认证：mTLS（REGISTERED 资源）或 `dsh.resource.attest`（管理员代操作）。
2. 绑定 `resourceId + purpose`；`ROTATE_KEY` 时同时绑定 `newNodePublicKey`。
3. 提交复证：

```http
POST /api/v1/market/dsh/resources/{resourceId}/attest
{ "challengeId": "chl.…", "signature": "…", "attestationDigest": "sha256:…", "runtime": {...}, "capacity": {...}, "complianceClaims": [] }
→ 200 { "attestationDigest": "…", "attestedAt": "…", "attestationExpiresAt": "…", "attestationVersion": 5, "revision": 5 }
```

4. 复证失败**不延长**有效期；`401/403`；审计 `RESOURCE_ATTEST_FAILED`。
5. 幂等：同 `challengeId` 二次提交 → `409 SHR_CHALLENGE_USED`。

---

## 15. 既有端点补丁

### 15.1 R-03 心跳 v2

```http
POST /api/v1/market/dsh/resources/{resourceId}/heartbeat
```

请求（additive）：

```json
{
  "resourceId": "dshres.…",
  "attestationDigest": "sha256:…",
  "runtimeVersion": "0.2.1-rc.3",
  "capacity": { "maxConcurrentRuns": 4, "activeRuns": 1, "queueDepth": 0 },
  "assignments": [ { "assignmentId": "asg.…", "state": "ready", "acceptNewTasks": true, "observedAcceptNewTasks": true } ],
  "sessionLeases": [ { "leaseId": "lease.…", "sequence": 3 } ],
  "observedAt": "2026-11-12T08:00:00Z",
  "sequence": 17
}
```

响应 `200`：

```json
{ "resourceId": "dshres.…", "health": "ONLINE", "lastSeen": "2026-11-12T08:00:00Z", "accepted": true, "asOf": "…" }
```

规则：

1. **additive 兼容**：旧节点不传 `resourceId/capacity/assignments` 时保留旧行为（走 `/runtime-instances/{id}/heartbeat`）；缺字段读模型为 `UNKNOWN`，**不填 0**。
2. 权威：资源门禁/健康以资源表为准；Assignment 接单以 `runtime_assignments` 为权威（ADR-0005），心跳只更新 observed 快照。
3. 新鲜度：`lastSeen` 超 3×心跳（默认 45s）→ `UNREACHABLE`。
4. 防重放：`sequence` 单调（可选）；同一 `observedAt` 重复上报幂等；不信任节点自报容量作为唯一计数，中心计数为准。
5. 审计：采样审计；容量异常/drift 必写。

### 15.2 R-05 暂停/吊销

```http
POST /api/v1/market/dsh/resources/{resourceId}/suspend
{ "reason": "维护", "reasonClass": "MAINTENANCE", "expectedRevision": 3 }
→ 200 { "resourceId": "…", "registrationStatus": "SUSPENDED", "revision": 4, "cascade": {...} }

POST /api/v1/market/dsh/resources/{resourceId}/revoke
{ "reason", "reasonClass", "securityIncidentId", "confirmResourceId", "expectedRevision", "breakGlass" }
→ **202** { "revocationRequestId": "rvk.…", "payloadHash": "sha256:…", "expiresAt": "…", "status": "REQUESTED" }
  （不立即改资源状态；审批通过后由 sec.resource.revoke.approve 返回 202 + cascade 摘要）

POST /api/v1/sec/resource-revocations/{revocationRequestId}/decide
{ "decision": "APPROVE"|"REJECT", "nonce", "expectedRevision" }
→ APPROVE: 202 { resourceId, registrationStatus: "REVOKED", revision, cascade: {...} }
→ REJECT:  200 { status: "REJECTED" }
```

规则：

1. `expectedRevision` 必填；冲突 `409 FLT_RESOURCE_REVISION_CONFLICT`。
2. `revoke` 必须 `confirmResourceId === resourceId`；否则 `400 FLT_RESOURCE_CONFIRM_MISMATCH`；**不可恢复**。
3. `suspend` 立即生效（`accept_new_tasks=false`、池排除、市场不可见；`reasonClass=SECURITY` 时运行中按 ADR-14 安全点终止）；`revoke` 返回 **202 REQUESTED**，**不立即改状态**，审批通过后才改状态并级联。
4. 级联由下游执行；本端点返回计数，不伪造“已终止”。
5. 审计：`RESOURCE_SUSPENDED/REVOKED` + 级联证据。
6. `revoke` 返回 **202 REQUESTED**；禁止返回 200 直接 `REVOKED`（S-C/R-05）。
7. `suspend` 保持 200；`reasonClass=SECURITY` 必须带 `securityIncidentId`。
8. 双人/SoD/事件号错误码：`FLT_DUAL_CONTROL_REQUIRED`/`FLT_SOD_VIOLATION`/`FLT_SECURITY_INCIDENT_REQUIRED`（与 SEC 侧 `DUAL_CONTROL_REQUIRED` 等同义，前缀按该文件既有 `FLT_*` 约定）。

### 15.3 S-04 池容量

```http
GET /api/v1/market/pools/{poolId}/capacity
```

响应：

```json
{
  "poolId": "pool.quality-desk",
  "poolRevision": 7,
  "maxConcurrentRuns": 32,
  "activeRuns": 12,
  "queueDepth": 3,
  "reservedForSession": 8,
  "memberAvailableConcurrency": 14,
  "resources": [
    { "resourceId": "dshres.…", "globalActiveRuns": 1, "maxConcurrentRuns": 4, "availableSlots": 3 }
  ],
  "note": "资源槽位全局共享；本池成员可供并发不可跨池相加",
  "asOf": "2026-11-12T08:00:00Z"
}
```

规则：`memberAvailableConcurrency` 是展示值；扣减权威是逐资源 `globalActiveRuns`；`resources[]` 可限制前 200 条。

---

## 16. 统一错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `FLT_READ_MODEL_UNAVAILABLE` | 503 | 读模型/上游不可用 |
| `FLT_OBJECT_NOT_FOUND` | 404 | 资源/池不存在/跨租户 |
| `FLT_POOL_NOT_FOUND` | 404 | 池不存在 |
| `FLT_RESOURCE_NOT_FOUND` | 404 | 资源不存在 |
| `FLT_FILTER_INVALID` | 400 | 查询参数非法 |
| `FLT_POOL_VALIDATION_FAILED` | 400 | 池定义非法 |
| `FLT_POOL_REVISION_CONFLICT` | 409 | 池 CAS 冲突 |
| `FLT_RESOURCE_REVISION_CONFLICT` | 409 | 资源 CAS 冲突 |
| `FLT_PRECONDITION_REQUIRED` | 428 | 缺 `If-Match`/`expectedRevision` |
| `FLT_POOL_CONFIRM_MISMATCH` | 400 | `confirmPoolId` 不符 |
| `FLT_RESOURCE_CONFIRM_MISMATCH` | 400 | `confirmResourceId` 不符 |
| `FLT_DUAL_CONTROL_REQUIRED` | 409/428 | 吊销缺第二审批人（与 SEC `DUAL_CONTROL_REQUIRED` 同义） |
| `FLT_SOD_VIOLATION` | 403 | 申请人与审批人相同（SoD） |
| `FLT_SECURITY_INCIDENT_REQUIRED` | 400 | 缺安全事件编号 |
| `FLT_ROTATE_NOT_ALLOWED` | 409 | 非 REGISTERED/轮换不允许 |
| `FLT_AUDIT_RANGE_TOO_WIDE` | 400 | 审计时间范围过大 |
| `SHR_CHALLENGE_EXPIRED` / `SHR_CHALLENGE_USED` | 401/409 | 挑战过期/已用 |
| `SHR_TOKEN_INVALID` | 401 | enrollment token 无效/已用/过期 |
| `SHR_RESOURCE_NOT_REGISTERED` / `SHR_RESOURCE_SUSPENDED` / `SHR_RESOURCE_REVOKED` | 403 | 门禁拒绝 |
| `SHR_ATTESTATION_EXPIRED` / `SHR_ATTESTATION_INVALID` | 403 | 证明过期/无效 |
| `SHR_TENANT_MISMATCH` | 403 | 跨租户 |
| `SHR_RESOURCE_CONFLICT` | 409 | resourceId 冲突 |
| `SHR_RUNTIME_INCOMPATIBLE` | 409 | 运行时/池不兼容 |
| `EVT_NO_CAPACITY` | 202/503 | 无容量（排队/拒绝） |
| `IDEMPOTENT_CONFLICT` | 409 | 同键异载荷 |

---

## 17. 权限矩阵（提案，`PROPOSED_NOT_REGISTERED`）

| Action | 端点 | 风险 |
|---|---|---|
| `mkt.resource.read` | R-09/R-10/R-11/R-18/R-19 | MEDIUM |
| `mkt.resource.manage` | R-12/R-05 | HIGH |
| `mkt.pool.read` | R-13/R-14/R-17/S-04 | MEDIUM |
| `mkt.pool.manage` | R-15/R-16 | HIGH |
| `dsh.resource.register` | R-20/register | HIGH |
| `dsh.resource.attest` | R-21/attest | HIGH |
| `dsh.resource.heartbeat` | R-03 | LOW（mTLS） |

> 注册表登记前不得用于生产决策；见 `sec-read-models.md` §4。

---

## 18. 页面映射

| PD 页面 | API |
|---|---|
| P01 池列表 | R-06（`GET /market/pools`）+ S-04 |
| P02 池详情 | R-13 + S-04 + R-16 + R-17 |
| P03 候选 | R-14 |
| P04 新建/编辑 | R-06（POST）+ R-15（PUT）+ R-16 |
| P05 资源列表 | R-09 |
| P06 资源详情 | R-10 + R-04 + R-11 |
| P07 注册向导 | R-14（enrollment-tokens）+ R-20 + R-01 |
| P08 生命周期 | R-21 + R-02 + R-12 + R-05 |
| P09 健康 | R-18 + S-04 |
| P10 门禁 | R-19 + R-07 |

---

## 19. OQ 处置

| OQ | 本契约处置 | 状态 |
|---|---|---|
| OQ-FLT-08（读 API 缺口） | R-09～R-21 全部定义 | **建议关闭**（契约写入后） |
| OQ-FLT-10（心跳 v2） | §15.1 additive；缺字段 UNKNOWN 不填 0；权威分离 | **建议关闭** |
| OQ-FLT-11（轮换密钥） | R-12 全定义；过渡期/级联/校验 | **建议关闭**（需 SEC 确认密钥 purpose） |
| OQ-FLT-13（revision/CAS） | 池/资源各自 revision；`If-Match`/`expectedRevision`；409 | **建议关闭** |
| OQ-FLT-17（matched-pools） | R-11 独立 API（见 D5 契约 §6） | **建议关闭** |
| OQ-FLT-18（容量口径） | §15.3 + D5 契约 §8 | **建议关闭** |
| OQ-FLT-02（管理面全量） | R-09 定义 `scope=management` 语义；最终由 Human 确认 | **保持 OPEN**（不因契约关闭） |
| OQ-FLT-03（DRAINING） | §9 给默认语义；AUTO/Manager 确认 | **保持 OPEN** |
| OQ-FLT-05（阈值） | 15s/3×/2h 为建议值，配置化 | **保持 OPEN** |
| OQ-FLT-07/14/15/16 | 权限/合规/Action/吊销审批由 SEC 定 | 保持 OPEN |
| OQ-FLT-12（resource_access 字段/保留） | R-19 定义字段；保留期待 SEC | 保持 OPEN |
| OQ-31（历史实例） | R-09/R-10 的 `legacyInstance` additive；不迁移 | 保持 OPEN |

---

## 20. 需修改的既有契约（提案，本轮不执行）

| 契约 | 修改 |
|---|---|
| `execution-pool-and-dsh-registration.md` §6 | 增加 R-09～R-21 表 |
| 同上 §4.3 | 注册改为两阶段（R-20）；复证/轮换挑战（R-21） |
| 同上 §3.2/§2 | 加 EP-INV-08～12；池/资源归属 FLT |
| 同上 §7 | 物理名 `flt_pool`/`flt_dsh_resource`/`flt_resource_attestation` |
| `scheduling-and-capacity.md` §4.3/§5.1 | `dispatchDecision` v1.1；容量限定句 |
| `architecture-design-package.md` §5.5 | 增加 SEC/FLT 读模型 API |
| `pd-flt/design-handoff.md` §1/§5 | `PROPOSED_GAP` → 正式 API；接受 `revision/If-Match` |

---

## 21. NOT RUN / 未执行

- 未实现任何路由/表/派生逻辑；未修改 `execution-pool-and-dsh-registration.md`、`scheduling-and-capacity.md`、生产代码、Migration、PD 文件。
- 未运行资源列表/详情/候选/健康/门禁/挑战/轮换/池编辑/状态动作；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。
