# D5 契约：池候选 `member`/`eligible`、`checks[]`/`exclusionCodes[]`、`dispatchDecision` v1.1

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent（契约）+ FLT（数据/派生实现）；流程负责人：Manager Agent
- 返工来源：`joint-check-rework-task.md` P0-8；`joint-check-sec-flt.md` §5（D5-JC-01～07）、§9.2 FIX-09/FIX-10/FIX-25、§11.2 第 6 条
- 上游：`pd-flt/functional-points.md` §0 D5/FP-POOL-13/14/15、`pd-flt/design-handoff.md` §2.2/§2.3b、D5 决策（Lead 2026-11-12）
- 配套：`flt-read-apis-r09-r21.md`（R-09～R-21）、`execution-pool-and-dsh-registration.md`（现契约 §3/§6，待下一轮增补）、`scheduling-and-capacity.md` §4.1/§4.3/§5.1（待下一轮增补）
- 效力：只定义契约；本轮不删表、不改生产代码/Migration/PD 文件；`market_pool_member` 的删除是**目标态**，落地需 Migration。

---

## 0. D5 复述与结论

D5（Lead 2026-11-12）：

1. 池成员**动态派生、不物化**；资源吊销/证明过期自动从所有池排除，无窗口。
2. 仅**调度时点**物化 `dispatchDecision`（审计/幂等），不物化成员名单。
3. 容量按**资源全局并发**扣减；池页只写“本池成员可供并发”，标注“跨池不可相加”。
4. **不提供**手工加/移成员；移除 = 改标签/修复资源/复证。
5. 资源详情补“匹配的池”反查。

**结论**：PD 的 D5 方向正确；Architect 契约存在 4 个缺口必须收口：

| 缺口 | 本契约处理 |
|---|---|
| `market_pool_member`/`pool_member` 仍在架构包/技术方案增补中 | §1 明确**删除/降级**；禁止新建 |
| 无候选 API、无 `checks[]/exclusionCodes[]` | §4/§5 定义 |
| `member` 与 `eligible` 混为一个布尔 | §3 分层；两个字段 + 两套原因码 |
| `dispatchDecision` 结构不足 | §7 定义 v1.1（含 per-resource global active、候选 digest、poolRevision、asOf） |

---

## 1. 删除 / 降级决定

| 文档/对象 | 现状 | 目标 | 处理 |
|---|---|---|---|
| `architecture-design-package.md` §5.4 | `market_pool` / `market_pool_member` 表；ER `MARKET_POOL ||--o{ MARKET_POOL_MEMBER` | **删除成员表**；池表改 `flt_pool`（FLT） | 回写清单见 `execution-pool-owner-fix.md` |
| `tech-solution-v1.2-changes.md` §3.2 | 支撑表 `pool_member`（“标签匹配冗余”） | **删除**；默认不建 | 同上 |
| `tech-solution-v1.2-changes.md` §3.3 | ER `EXECUTION_POOL ||--o{ POOL_MEMBER` | **删除该关系**；成员由查询派生 | 同上 |
| `execution-pool-and-dsh-registration.md` §3.2 | 文字说“池成员 = 同时满足…”但未明确“不物化” | 增加 `EP-INV-08/09/10` + §3.2 不物化声明 | 下一轮契约修订 |
| `scheduling-and-capacity.md` §4.3 | `dispatchDecision.considered[].reason` 单字符串 | 扩展 `checks[]/exclusionCodes[]` | 下一轮契约修订 |
| 物理表 `market_pool_member` / `flt_pool_member` | 不存在（仅文档） | **不建** | Migration 禁止创建 |
| `flt_pool_member_cache`（可选） | 无 | 默认不建；如必须，按 §9 约束 | Migration 可选，需单独批准 |

**硬约束**：任何表（含缓存）都不得作为成员、候选、容量或授权的权威。

---

## 2. 不变量（新增，建议并入 `execution-pool-and-dsh-registration.md` §2）

| ID | 不变量 |
|---|---|
| `EP-INV-08` | 池成员是**查询结果**，不是持久化关系；`market_pool_member`/`pool_member`/`flt_pool_member` 不得作为授权、候选或容量权威。 |
| `EP-INV-09` | 候选判定由服务端统一实现；前端不得用标签/兼容矩阵自行计算成员或候选；前端只渲染 `checks[]`。 |
| `EP-INV-10` | `dispatchDecision` 是唯一允许的“时点物化”，只用于审计/幂等，不作为成员名单回放；不得反写成员表。 |
| `EP-INV-11` | `member` 与 `eligible` 必须分开返回；不得用单个布尔同时表示“池成员”和“可调度候选”。 |
| `EP-INV-12` | 候选/匹配池结果必须带 `asOf`；`asOf` 过期（>2×心跳窗口，默认 90s）时页面标 `STALE`，不得当作实时结论。 |

---

## 3. `member` 与 `eligible` 的定义

| 概念 | 定义 | 视角 | 用途 |
|---|---|---|---|
| `member` | `tenantScope` 匹配 ∧ `registration=REGISTERED` ∧ attestation 有效 ∧ `fleetTags` AND 匹配 ∧ runtime 兼容 ∧ 健康（心跳未超时、无 drift） | 资源视角（池成员关系） | 池成员页、匹配的池 |
| `eligible` | `member` ∧ Assignment ready/accept_new_tasks/observed_accept_new_tasks ∧ 资源全局并发未满 ∧ 池逻辑上限未满 ∧ 合规/数据范围允许 | 调度视角（AUTO） | 调度候选、无容量解释 |

**规则**：

1. `eligible=true ⇒ member=true`；`member=false ⇒ eligible=false`。
2. 若产品坚持单布尔，必须命名为 `eligible` 并在 UI 写“可调度候选”；**不得叫“成员”**。
3. `member` 失败原因与 `eligible` 失败原因分开返回（`memberExclusionCodes` / `eligibleExclusionCodes`）。
4. 成员关系不因“临时不可调度”而消失：容量满/Assignment 未 ready 时 `member=true, eligible=false`。

---

## 4. 判定链 `C1–C9` 与原因码

### 4.1 判定顺序（与 `scheduling-and-capacity.md` §4.1 对齐）

| # | code（检查项） | 层 | 判定 | 失败原因码 |
|---|---|---|---|---|
| C1 | `TENANT_SCOPE` | MEMBER | 资源 tenant 与池 `tenantScope` 一致 | `CAND_TENANT_MISMATCH` |
| C2 | `REGISTRATION` | MEMBER | `status=REGISTERED` | `CAND_NOT_REGISTERED` / `CAND_RESOURCE_SUSPENDED` / `CAND_RESOURCE_REVOKED` |
| C3 | `ATTESTATION` | MEMBER | attestation 存在且未过期 | `CAND_ATTESTATION_MISSING` / `CAND_ATTESTATION_EXPIRED` |
| C4 | `FLEET_TAGS` | MEMBER | 池 `fleetTags` AND 匹配（OR 组按 selector 扩展） | `CAND_TAGS_MISMATCH` |
| C5 | `RUNTIME_COMPAT` | MEMBER | runtimeType/version/capabilities/toolNamespaces/skillIds 满足 | `CAND_RUNTIME_INCOMPATIBLE` |
| C6 | `HEALTH` | MEMBER | `lastSeen` 未超 3× 心跳（默认 45s）且无 drift | `CAND_HEARTBEAT_STALE` / `CAND_DRIFT` |
| C7 | `ASSIGNMENT_READY` | ELIGIBLE | `Assignment.state=ready` ∧ `accept_new_tasks` ∧ `observed_accept_new_tasks` | `CAND_ASSIGNMENT_NOT_READY` / `CAND_ACCEPT_NEW_TASKS_FALSE` |
| C8 | `CAPACITY` | ELIGIBLE | 资源全局并发未满 ∧ 池逻辑上限未满（含 Session 预留） | `CAND_CAPACITY_FULL` |
| C9 | `COMPLIANCE_SCOPE` | ELIGIBLE | 合规/数据范围允许（若启用硬门禁，OQ-29） | `CAND_COMPLIANCE_DENIED` |
| — | `UNKNOWN` | 两者 | 无法判定（读模型缺失/上游不可用） | `CAND_UNKNOWN` |

**短路规则**：C1–C6 任一失败 → 不再评估 C7–C9，输出 `ok=null, evaluated=false, reason="NOT_EVALUATED"`；`eligible=false`。**不得**在成员已失败时给出“容量满”等误导原因。

### 4.2 原因码表（`CAND_*`）

| code | 含义 | 层 | HTTP/页面 |
|---|---|---|---|
| `CAND_TENANT_MISMATCH` | 租户不匹配 | MEMBER | 200 + 排除 |
| `CAND_NOT_REGISTERED` | 未注册 | MEMBER | 同上 |
| `CAND_RESOURCE_SUSPENDED` | 已暂停 | MEMBER | 同上 |
| `CAND_RESOURCE_REVOKED` | 已吊销 | MEMBER | 同上 |
| `CAND_ATTESTATION_MISSING` | 无证明 | MEMBER | 同上 |
| `CAND_ATTESTATION_EXPIRED` | 证明过期 | MEMBER | 同上 |
| `CAND_TAGS_MISMATCH` | 标签不匹配 | MEMBER | 同上 |
| `CAND_RUNTIME_INCOMPATIBLE` | 版本/能力不兼容 | MEMBER | 同上 |
| `CAND_HEARTBEAT_STALE` | 心跳超时 | MEMBER | 同上 |
| `CAND_DRIFT` | 配置漂移 | MEMBER | 同上 |
| `CAND_ASSIGNMENT_NOT_READY` | Assignment 未 ready | ELIGIBLE | 同上 |
| `CAND_ACCEPT_NEW_TASKS_FALSE` | 不接新任务 | ELIGIBLE | 同上 |
| `CAND_CAPACITY_FULL` | 资源/池容量满 | ELIGIBLE | 同上 |
| `CAND_COMPLIANCE_DENIED` | 合规/数据范围拒绝 | ELIGIBLE | 同上 |
| `CAND_UNKNOWN` | 无法判定 | 两者 | 同上 |

**纠偏**：PD-FLT `design-handoff.md` §2.2 写 `exclusionCodes[]` 用 `SHR_*`。`SHR_*` 是 **DSH 市场门禁**错误码（`SHR_RESOURCE_NOT_REGISTERED` 等），不得被池候选复用。池候选统一 `CAND_*`；门禁拒绝仍用 `SHR_*`。两套码可在 UI 并列，但语义不能混（联合校验 PD-03）。

---

## 5. 候选 API

```http
GET /api/v1/market/pools/{poolId}/candidates?filter=all|member|eligible|excluded&include=&limit=50&cursor=&asOf=
```

- 权限：`mkt.pool.read`；跨租户 `404 FLT_POOL_NOT_FOUND`。
- `filter`：
  - `all`（默认）：全部已评估资源（含非成员）；
  - `member`：`member=true`（含 `eligible=false`）；
  - `eligible`：`eligible=true`；
  - `excluded`：`member=true ∧ eligible=false`（“池成员但当前不可调度”）。
- `limit` 默认 50、上限 200；`cursor` 基于 `(resourceId)` 稳定排序。
- `include`：逗号分隔 `checks,capacity,attestation`；默认返回摘要 + `checks`。

响应：

```json
{
  "poolId": "pool.quality-desk",
  "poolRevision": 7,
  "tenantId": "tenant-a",
  "items": [
    {
      "resourceId": "dshres.tenant-a.node-01.dsh-01",
      "displayName": "质量部-上海-01",
      "tenantId": "tenant-a",
      "tags": ["plant-shanghai", "quality-desk"],
      "registrationStatus": "REGISTERED",
      "attestation": { "digest": "sha256:...", "attestedAt": "...", "expiresAt": "..." },
      "runtime": { "type": "dsh", "version": "0.2.1", "capabilities": ["executable"] },
      "health": "ONLINE",
      "member": true,
      "eligible": false,
      "checks": [
        { "code": "C1_TENANT_SCOPE", "layer": "MEMBER", "ok": true, "detail": null, "evaluated": true },
        { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": false, "detail": "activeRuns=4/4", "evaluated": true }
      ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "memberExclusionCodes": [],
      "eligibleExclusionCodes": ["CAND_CAPACITY_FULL"],
      "capacity": { "maxConcurrentRuns": 4, "globalActiveRuns": 4, "availableSlots": 0, "poolActiveRuns": 4 },
      "asOf": "2026-11-12T08:00:00Z"
    }
  ],
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

字段规则：

1. `checks[]` 每项：`{code, layer: "MEMBER"|"ELIGIBLE", ok: true|false|null, detail: string|null, evaluated: boolean}`；`code` 采用 `C{n}_{CHECK}` 形式（如 `C8_CAPACITY`），与 §4.1 编号一致。
2. `exclusionCodes = memberExclusionCodes ∪ eligibleExclusionCodes`（兼容 PD 单数组；新页面建议分列）。
3. `member = all MEMBER checks ok`；`eligible = member ∧ all ELIGIBLE checks ok`。
4. `capacity.globalActiveRuns` 为该资源**跨池**全局并发（权威）；`poolActiveRuns` 仅本池派发数（展示）。
5. `asOf` 必填；服务端派生，不缓存为权威。
6. 空候选：`200 {items:[], asOf}` + `exclusionCodes` 汇总（若有）；**不得 404**。

**排序**：`eligible=true` 优先，其次按 `resourceId`；`filter=eligible` 时按调度评分（若 `include=score`）或 `resourceId`。

---

## 6. 匹配的池（`matched-pools`）

```http
GET /api/v1/market/dsh/resources/{resourceId}/matched-pools?status=&cursor=&limit=
```

- 权限：`mkt.resource.read`；跨租户 `404`。
- 复用**同一派生函数**（`derivePoolCandidate(poolId, resourceId)`），不另写一套逻辑。
- MVP 可返回全部池（池数有界）；超过 200 个池再分页。

响应：

```json
{
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "items": [
    {
      "poolId": "pool.quality-desk",
      "displayName": "质量部 DSH 执行池",
      "status": "ACTIVE",
      "tenantId": "tenant-a",
      "tags": ["plant-shanghai", "quality-desk"],
      "matched": true,
      "member": true,
      "eligible": false,
      "checks": [ { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": false, "detail": "activeRuns=4/4", "evaluated": true } ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "noMatchReason": null,
      "asOf": "2026-11-12T08:00:00Z"
    }
  ],
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

字段规则：

1. `matched` = 该资源是否满足池选择器 = `member`（保留 `matched` 以兼容 PD 字段，语义与 `member` 相同）。
2. `eligible` = 当前是否可调度（含 Assignment/容量/合规）。
3. `noMatchReason`：仅当 `member=false` 时给**首要原因**（取 C1–C6 第一个失败码）；完整原因看 `checks[]`。
4. 不物化、不写缓存、不构成调度承诺；页面文案必须写“匹配的池 ≠ 调度承诺”。

---

## 7. `dispatchDecision` v1.1

### 7.1 Schema

```json
{
  "schemaVersion": "eaagp.dispatch-decision/v1.1",
  "dispatchKey": "dk.…",
  "subscriptionId": "sub.001",
  "poolId": "pool.quality-desk",
  "poolRevision": 7,
  "poolConfigDigest": "sha256:…",
  "considered": [
    {
      "resourceId": "dshres...01",
      "member": true,
      "eligible": false,
      "checks": [
        { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": false, "detail": "activeRuns=4/4", "evaluated": true }
      ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "score": null,
      "utilization": 1.0,
      "globalActiveRuns": 4,
      "resourceMaxConcurrent": 4,
      "queueDepth": 0
    },
    {
      "resourceId": "dshres...02",
      "member": true,
      "eligible": true,
      "checks": [ { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": true, "detail": "activeRuns=1/4", "evaluated": true } ],
      "exclusionCodes": [],
      "score": 0.82,
      "utilization": 0.25,
      "globalActiveRuns": 1,
      "resourceMaxConcurrent": 4,
      "queueDepth": 0
    }
  ],
  "selected": "dshres...02",
  "capacitySnapshot": {
    "pool": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3, "memberAvailableConcurrency": 14 },
    "resources": [
      { "resourceId": "dshres...02", "globalActiveRuns": 1, "maxConcurrentRuns": 4 }
    ]
  },
  "policy": "LOAD_AWARE@1",
  "candidateSetDigest": "sha256:…",
  "decidedAt": "2026-11-12T08:00:01Z",
  "asOf": "2026-11-12T08:00:00Z"
}
```

### 7.2 规则

1. `candidateSetDigest = sha256(canonicalJson({poolId, poolRevision, considered:[{resourceId, member, eligible, exclusionCodes}], selected, policy, capacitySnapshot.pool}))`；覆盖候选集合与排除原因，供审计复现。
2. `poolRevision` + `poolConfigDigest` 固定决策时的池配置；池配置变更后旧决策不可重放为新决策。
3. **只物化**在调度记录（`market_trigger_dispatch.dispatch_decision` 或 AUTO 等价表）；**不**反写成员表、不写 `flt_pool_member*`。
4. 重放：同一 `dispatchKey` 返回同一决策，不重复建 Task。
5. 保留期与审计一致；`dispatchDecision` 不存敏感 payload（只存资源 ID/原因/评分）。
6. `selected=null` 时必须有 `rejection` 对象（`{code:"EVT_NO_CAPACITY"|"EVT_NO_CANDIDATE", detail}`）。

### 7.3 与现有 v1 的差异

| 项 | v1 | v1.1 |
|---|---|---|
| 过滤原因 | `reason` 单字符串 | `checks[]` + `exclusionCodes[]` |
| 候选分层 | `eligible` 单布尔 | `member` + `eligible` |
| 资源并发 | 无 per-resource global | `globalActiveRuns/resourceMaxConcurrent` |
| 池配置 | 无 | `poolRevision/poolConfigDigest` |
| 审计复现 | 无 digest | `candidateSetDigest` |
| 时间 | `decidedAt` | `decidedAt` + `asOf` |

---

## 8. 容量口径

| 指标 | 定义 | 用途 | 注意 |
|---|---|---|---|
| `resource.globalActiveRuns` | 该资源上**所有**池/会话/事件运行的并发总数（中心计数权威） | 资源槽位扣减 | 不按池拆分；节点上报只做交叉校验 |
| `resource.maxConcurrentRuns` | 资源并发上限 | 单资源上限 | 注册/心跳声明 |
| `pool.capacity.maxConcurrentRuns` | 池逻辑上限 | 池级调度闸门 | **不是**资源容量总和 |
| `pool.load.activeRuns` | 本池当前派发的运行数 | 池页展示 | ≠ 资源全局 active |
| `pool.memberAvailableConcurrency` | `Σ eligible members max(0, maxConcurrentRuns - globalActiveRuns)` | 池页“本池成员可供并发” | **展示值**，跨池不可相加 |
| `fleet.globalActiveRuns` | `Σ` 去重后的资源 `globalActiveRuns` | 健康页全局视图 | 同一资源被多池引用只计一次 |
| `fleet.availableConcurrency` | `Σ` 去重后的 `max(0, maxConcurrent - globalActive)` | 全局视图 | 不与池口径相加 |

**必须写入契约的限定句**（替换 `scheduling-and-capacity.md` §5.1 “池容量 = Σ 成员槽位 × (1-headroomRatio)”的歧义）：

> 池容量只是该池的**逻辑上限/展示口径**；资源槽位是全局共享的，同一资源被多个池引用时不得重复计入全局可用容量；调度扣减以 `resource.globalActiveRuns` 为准；池页“成员可供并发”不得跨池相加。

**告警阈值**：按池/资源分别配置；不得用“池容量利用率”推断全局容量。

---

## 9. 缓存（可选，默认不建）

如 FLT 认为候选查询性能不足，可建 `flt_pool_member_cache`：

```text
flt_pool_member_cache
  pool_id       TEXT NOT NULL
  resource_id   TEXT NOT NULL
  tenant_id     TEXT NOT NULL
  member        BOOLEAN NOT NULL
  eligible      BOOLEAN NOT NULL
  checks_digest TEXT NOT NULL
  computed_at   TIMESTAMPTZ NOT NULL
  ttl_seconds   INT NOT NULL DEFAULT 60
  PRIMARY KEY (pool_id, resource_id)
```

约束：

1. `ttl_seconds <= 60`；读取时 `computed_at + ttl < now()` → 视为 miss，**回退实时派生**。
2. 只读、可重建；**不参与授权/调度决策**（调度用实时派生，缓存只用于页面首屏）。
3. 资源状态/证明/容量变化时必须失效（事件驱动 delete）。
4. 默认**不建**；需单独 Task Order + Manager 批准。

---

## 10. 权限、分页、错误与性能

| 项 | 约定 |
|---|---|
| 权限 | 候选 `mkt.pool.read`；匹配池 `mkt.resource.read` |
| 租户 | 跨租户统一 `404`；列表不泄露其他租户资源 |
| 分页 | `limit` 默认 50、上限 200；`nextCursor` |
| 空结果 | `200 items=[]`，不 404 |
| 读模型不可用 | `503 FLT_READ_MODEL_UNAVAILABLE` |
| 池不存在 | `404 FLT_POOL_NOT_FOUND` |
| filter 非法 | `400 FLT_CANDIDATE_FILTER_INVALID` |
| 性能 | 单池 ≤200 资源：p95 ≤300ms（建议，未实测）；超限分页 |
| 缓存头 | `Cache-Control: no-store`（候选实时）；匹配池可 `max-age=10` |

---

## 11. Migration 与索引（提案，未执行）

1. **不建** `market_pool_member` / `flt_pool_member`；`flt_pool_member_cache` 默认不建。
2. `flt_pool(pool_id PK, tenant_id, status, revision, fleet_tags TEXT[], compatibility JSONB, capacity JSONB, dispatch_policy JSONB)`；索引 `(tenant_id,status)`、GIN(`fleet_tags`)。
3. `flt_dsh_resource(resource_id PK, tenant_id, registration_status, last_seen, fleet_tags TEXT[], runtime JSONB, capacity JSONB, revision)`；索引 `(tenant_id,registration_status)`、GIN(`fleet_tags`)、`(tenant_id,last_seen)`。
4. `flt_resource_attestation(resource_id, digest, attested_at, expires_at)`；索引 `(expires_at)`。
5. 候选查询 SQL 以 `flt_dsh_resource` 为主表 + `LEFT JOIN` attestation；标签用 `@>`（AND）；不在 SQL 里做授权判定。

---

## 12. OQ 处置

| OQ | 本契约处置 | 状态 |
|---|---|---|
| OQ-FLT-08（读取 API 缺口） | R-09～R-21 见 `flt-read-apis-r09-r21.md`；候选 API 见 §5 | **建议关闭**（契约写入后） |
| OQ-FLT-17（matched-pools 口径） | 独立 API §6，复用同一派生函数；`matched/member/eligible/checks/noMatchReason/asOf`；MVP 全量，>200 分页 | **建议关闭** |
| OQ-FLT-18（容量展示口径） | §8：资源全局并发为扣减权威；池页展示“本池成员可供并发”；跨池不可相加；全局视图去重 | **建议关闭** |
| OQ-FLT-10/11/13 | 由 `flt-read-apis-r09-r21.md` 处置（心跳 v2/rotate-key/revision） | 见该文件 |
| OQ-FLT-02/03/05/07/12/14/15/16、OQ-31 | 不因本契约关闭 | 保持 OPEN / 待 Human/SEC/Manager |

---

## 13. 需 PD 回写（不要求重做设计）

| ID | PD 文档 | 回写 |
|---|---|---|
| PD-03 | `pd-flt/design-handoff.md` §2.2 | `exclusionCodes[]` 改 `CAND_*`；`checks[]` 增 `layer/evaluated/asOf` |
| PD-04 | `pd-flt/functional-points.md` FP-POOL-13/15 | 增加 `eligible` 与 `member` 分列（或单布尔改名 `eligible`） |
| PD-05 | `pd-flt/design-handoff.md` §1 | 标注 R-09～R-21 为已契约化；接受 `revision/If-Match` |

---

## 14. NOT RUN / 未执行

- 未删除/创建任何表；未实现派生函数、候选 API、匹配池 API、`dispatchDecision` v1.1。
- 未修改 `architecture-design-package.md`、`tech-solution-v1.2-changes.md`、`scheduling-and-capacity.md`、PD 文件。
- 未运行候选/容量/调度场景；未做 E1/E2/E3；未 commit / push；未伪造 Human 确认。
