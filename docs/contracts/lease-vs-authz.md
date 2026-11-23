# Lease 与授权正交契约（Lease-vs-Authz）

- 文档状态：`proposed`（C2 契约先行；**未授权实施**，不构成 Task Order 或代码改动）
- 日期：2026-11-23
- 任务：task-18；权威规范：task-11 §C（非目标，必须由测试证明）；对应测试卡：task-17（C2-6 反例测试）
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：DELIV/RUN（门禁）+ SEC/PEP（授权，不改语义）
- 依据：`.tasks/approved/EAAGP-C2-LEASE/task-order.md`、[lease-generation.md](./lease-generation.md)、[lease-renewal-api.md](./lease-renewal-api.md)、EAAGP-003 §6.2（17 个目标错误码）、`bundles/permission-pep/`
- 代码事实基线：HEAD `a82d2d1`；`bundles/permission-pep` 提供 `tools.restrict`/`tools.guard`；`governance/db/migration-v32-deliv-session.sql` 的 `market_lease`；C2 的 binding/generation 尚未实现（契约先行）
- 边界：只写 `docs/contracts/`；**不改 `permission-pep` 现有安全语义**；不改代码/Migration/注册表；不 commit/push。

## 1. 一句话原则

**Lease 只回答"这个会话/任务还活着吗（生命周期）"；PDP/PEP 才回答"这个主体此刻能不能做这个动作（授权）"。两道门正交，必须同时通过；任何一道通过都不能替代另一道。**

- Lease 有效 ≠ 有权限：敏感 Tool Call 仍必须经过 `permission-pep`/PDP（含 `toolAllow`/`toolDeny`/风险/数据范围/复核）。
- 有权限 ≠ 可绕过 Lease：Lease 过期/宽限结束/代际陈旧 → 任务不得继续成功，即使 Tool 授权通过。
- ToolGrant 是第三道独立短 TTL 门；资源门禁是第四道；`revocationEpoch` 是跨门的安全失效信号，也不能替代授权判定。

## 2. 四道门（正交关系）

| 门 | 回答的问题 | 权威 | 典型拒绝码 | 不得承担 |
|---|---|---|---|---|
| **授权门**（PDP/PEP） | 主体（用户/岗位/资源）此刻能否执行该动作、哪些工具/数据范围/风险 | SEC PDP + `permission-pep`/ToolGateway | `ACTION_DENIED`（§6.2）/PEP 拒绝/403 | 不得判断会话是否过期、Lease 是否有效 |
| **Lease 门**（Session 生命周期） | 会话是否有有效 Lease、是否过期/撤销、generation 是否当前 | DELIV（写）；RUN/FLT 只读 | `LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`/`LEASE_GENERATION_STALE` | 不得包含/推断工具权限、数据范围 |
| **ToolGrant 门** | 本次工具调用是否有短 TTL 授权、是否绑定 session/tool/schema | ToolGateway/DELIV 工具授权 | `TOOL_GRANT_INVALID`/`TOOL_PARAM_DENIED` 等（工具域） | 不得替代 PDP；不得延长 Lease |
| **资源门禁** | 节点资源是否已注册/attested/tenant 绑定/可用 | FLT/SEC | `SHR_*` | 不得替代授权/Lease |

> 顺序不构成替代：任一门的"通过"只意味着该门不阻断，最终放行仍需其余门全部通过（见 §3 执行矩阵）。

## 3. 执行矩阵（每个阶段都需同时满足）

| 阶段 | Lease/Generation 要求 | 授权要求 | 失败处理 |
|---|---|---|---|
| 创建 TaskRun | **仅绑定校验**：必须绑定 `marketSessionId + leaseId`；lease 与 task 同 tenant/session、会话未终止、lease 记录存在；写 binding(generation 快照)。**不在创建阶段校验 lease `ACTIVE`/未过期**（Human 定稿 §B.1/§B.2） | 创建者/主体具备任务创建权限（Action） | 无 lease → 400 `TASK_LEASE_BINDING_REQUIRED`；跨租户/会话 → 403/409（task-12） |
| `DISPATCHING → RUNNING` | 同事务全量校验：lease 属同 tenant/session、`status=ACTIVE`、未过期（`now < expires_at` 或宽限策略允许）、`binding.generation == lease.generation` | 派发/执行权限 + 资源门禁 | `LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`/`LEASE_GENERATION_STALE`/`SHR_*`；不得 RUNNING |
| 每次 **敏感 Tool Call** | Lease 仍有效（ACTIVE 且未过期/宽限策略允许）；generation 未变 | **必须** PDP/PEP：`permission-pep` `tools.restrict`/`guard`、ToolGrant、风险/复核、数据范围 | 授权拒绝 → PEP/403（`ACTION_DENIED` 等）；**Lease 有效不能放行** |
| 结果/证据回传 | 携带 `leaseGeneration`；等于当前 lease.generation | 上报主体身份（节点/运行身份）校验 | 不等 → `LEASE_GENERATION_STALE`，不得置成功 |
| 任务完成 | Lease 未过期（或完成前有效）；generation 当前；binding 未释放 | 完成动作权限 | 过期期间完成 → 非 COMPLETED（`LEASE_EXPIRED`） |
| 续租 | generation/sequence 校验；ACTIVE/未过期 | 资源门禁 `RENEW` + grant 有效性 | 见 [lease-renewal-api.md](./lease-renewal-api.md) §3 |
| 终止/释放 | 撤销/过期 → binding REVOKED/RELEASED | 终止动作权限 | 不得因授权通过而保留 Lease；不得因 Lease 有效而拒绝终止 |

### 3.1 创建阶段校验范围（N-3 修正，2026-11-23）

- **Human 定稿语义**（task-11 §B.1/§B.2）：创建**允许**，但必须绑定；`ACTIVE/未过期` 的校验发生在**进入 RUNNING 前**，不在创建阶段。
- 创建阶段仅校验：
  1. 绑定存在性：`marketSessionId + leaseId` 必填；
  2. lease 与 TaskRun 同 `tenant_id`、同 `session_id`；
  3. 会话未终止（不得绑定已终止会话的 lease）；
  4. 写入 `task_run_lease_binding(ACTIVE, lease_generation=当前 lease 快照)`。
- 因此「过期 lease 上创建任务」是**允许**的：任务停在 `DISPATCHING`，不会进入 RUNNING；由清扫按 `DISPATCH_EXPIRED` 超时取消（C2-5 方案 b），终态非 COMPLETED。
- 若未来要求在创建阶段即校验 lease 有效期，属**语义变更**，必须走 Change Request；不得以本契约/实现现状推导为已批准。
- 与 [lease-generation.md](./lease-generation.md) §3.3、[lease-renewal-api.md](./lease-renewal-api.md) §4.1 对齐：binding 是创建产物；lease 状态/过期只在 RUNNING 门禁与续租/完成链路校验。

## 4. 反例清单（对应 task-17，全部必须可执行）

> 反例必须证明"仅持有一道门无法通关"；测试不得通过放宽 PEP/PDP 断言来变绿（task-17 硬约束）。

### N-1 Lease 有效 ≠ 授权通过（task-17 #1）

- **构造**：会话 `ses.001` 的 `market_lease` 状态 ACTIVE、未过期；任务 RUNNING；执行一个**该岗位未授权**的敏感工具（不在 `toolAllow` 或被 `toolDeny` 命中，或 PDP 判定 deny）。
- **期望**：拒绝（PEP `permission-pep` 拦截或 403 `ACTION_DENIED`/PDP deny）；**不得**因 Lease 有效而放行。
- **证据**：PEP 决策记录/403 响应 + 审计；Lease 状态不变。

### N-2 授权通过 ≠ 可绕过 Lease（task-17 #2）

- **构造**：工具授权通过（`toolAllow` 包含该工具、PDP 允许）；Lease 已过期/宽限结束。
- **期望**：任务不得继续执行成功；进入终止链（`LEASE_EXPIRED`），终态非 COMPLETED；**不得**以"工具已授权"为由继续。
- **证据**：TaskRun 状态 + `error.code=LEASE_EXPIRED` + 终止证据。

### N-3 generation 陈旧 ≠ 授权（task-17 #3）

- **构造**：旧 generation 的执行者（例如 lease 过期清扫 generation+1 后，或重签发/轮换后）持有工具授权，回传任务结果/完成。
- **期望**：结果被拒（`LEASE_GENERATION_STALE`），不得置 COMPLETED/成功；即使工具授权通过。
- **证据**：拒绝响应 + 审计（presented/current generation）+ 任务终态。

### N-4 Lease 有效 + ToolGrant 已撤销

- **构造**：Lease ACTIVE + 授权仍允许，但 ToolGrant 已撤销/过期。
- **期望**：拒绝（工具域码 `TOOL_GRANT_INVALID` 等）；Lease 不补救 ToolGrant。
- **证据**：工具证据拒绝 + 审计。

### N-5 授权有效 + 资源门禁失败

- **构造**：PDP/PEP 允许、Lease ACTIVE，但资源 suspended/attestation 过期/tenant 不匹配。
- **期望**：拒绝（`SHR_*`）；不得因授权/Lease 通过而执行。
- **证据**：资源门禁拒绝 + 审计。

### N-6 Lease 被当作 capability 使用（反模式回归）

- **构造**：代码/配置/测试中出现"Lease 有效即放行工具"或"在 PEP 中读取 Lease 作为 allow 依据"。
- **期望**：静态/代码评审 + 反例测试必须失败；PEP 不得依赖 Lease 判定授权。
- **证据**：代码审查记录 + 测试（负向）。

### N-7 授权被用来延长 Lease（反模式回归）

- **构造**：工具授权通过后，调用方试图以"已授权"为由续租/跳过过期。
- **期望**：续租仍按 [lease-renewal-api.md](./lease-renewal-api.md) §3 拒绝（`LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`）；不得续命。
- **证据**：续租拒绝 + 审计。

## 5. 禁止的实现模式（评审 checklist）

1. ❌ 在 `permission-pep`/PDP 中把 `market_lease.status='ACTIVE'` 当作 allow 条件或跳过授权。
2. ❌ 在 Lease 上附加/派生工具权限、数据范围或 capability 列表（Lease 只存生命周期字段）。
3. ❌ 因 Lease 有效而跳过 ToolGrant/PDP/资源门禁；因授权通过而跳过 Lease 过期/代际校验。
4. ❌ 用 `mkt.session.heartbeat`（或续租端点）返回"权限/可执行工具"信息。
5. ❌ 在结果上报中省略 `leaseGeneration`，或对旧 generation 采用"兼容放行"。
6. ❌ 修改 `permission-pep` 的既有安全语义来让 Lease 测试变绿（task-17 禁止）。
7. ❌ 复用 `LEASE_INVALID` 以外的 §6.2 目标码来吞掉 generation/过期差异（细码必须可区分；target 模式映射见后）。
8. ❌ 把 Event 运行纳入 SessionLease 判定（Event 一期无 Lease，见 [lease-generation.md](./lease-generation.md) §1.2）。

## 6. 错误码归属（关键决策）

| 门 | 归属（产生方） | 码 | 说明 |
|---|---|---|---|
| Lease 门 | DELIV（会话服务/清扫器） | `LEASE_NOT_FOUND`/`LEASE_NOT_ACTIVE`/`LEASE_EXPIRED`/`LEASE_SESSION_MISMATCH`/`LEASE_TENANT_MISMATCH`/`LEASE_GENERATION_STALE`/`LEASE_STALE_SEQUENCE`/`LEASE_RENEW_TOO_EARLY` | 租约域细码；**不新增 §6.2 目标码** |
| 授权门 | SEC/PEP | `ACTION_DENIED`（§6.2）、PEP 域码、`APPROVAL_*` | 不因 Lease 改变 |
| 工具门 | ToolGateway/DELIV | `TOOL_GRANT_INVALID`/`TOOL_PARAM_DENIED` 等（工具域） | 独立于 Lease |
| 资源门 | FLT/SEC | `SHR_*` | 独立于 Lease |

- **RUN 只消费/透传** Lease 域码（`error.code`/`reasonCode`），不得自行改写为"授权失败"或"成功"。
- `LEASE_GENERATION_STALE` 的**权威判定点**：DELIV（续租/绑定校验）与 RUN（结果/完成回传门禁）；两处必须一致使用该码，不得新增同义码。
- **§6.2 17 目标码不变**：`LEASE_INVALID`（403）/`LEASE_QUOTA_EXCEEDED`（409）/`LEASE_RECONCILIATION_REQUIRED`（409）语义不动；若切 target 模式，细码映射到 `LEASE_INVALID`/`RESOURCE_NOT_FOUND` 并保留 `legacyCode`（需 D-04 批次批准，见 [lease-generation.md](./lease-generation.md) §5.2）。本契约**不新增** `TARGET_ERROR_CODES` 条目。

## 7. 证据与审计

每次敏感工具调用/任务完成/续租的审计应能同时回答"两道门"：

```json
{
  "taskRunId": "run-01",
  "sessionId": "ses.001",
  "lease": { "leaseId": "…", "generation": 2, "status": "ACTIVE", "expiresAt": "…" },
  "authz": { "decision": "ALLOW", "policyVersion": "…", "decisionId": "…", "grantId": "…" },
  "toolGrant": { "toolGrantId": "…", "jti": "…" },
  "resource": { "resourceId": "…", "attestationDigest": "…" },
  "outcome": "ALLOWED | DENIED",
  "reasonCode": "…",
  "requestId": "…"
}
```

- 拒绝时必须能区分是**授权拒绝**、**Lease 拒绝**、**ToolGrant 拒绝**还是**资源拒绝**（码不混用）。
- 成功证据必须同时含 `authz.decisionId` 与 `lease.generation`；缺一视为证据不完整（audit 告警）。

## 8. 反例测试计划（交 task-17 执行；本契约只定义口径）

| 用例 | 分层 | 文件（建议） | 断言 |
|---|---|---|---|
| N-1 Lease 有效 + 未授权工具 | governance 或 node PEP | `governance/test/lease-authz-*.test.mjs` / `node-agent/test/lease-authz-*.test.mjs` | 拒绝码 ≠ 成功；PEP 决策为 deny；Lease 未被用作 allow |
| N-2 授权通过 + Lease 过期 | governance RUN 门禁 | 同上 | 任务终态非 COMPLETED；`LEASE_EXPIRED` |
| N-3 旧 generation + 授权通过 | governance 结果门禁 | 同上 | `LEASE_GENERATION_STALE`；不写 COMPLETED |
| N-4 ToolGrant 撤销 | node/ToolGateway | `node-agent/test/lease-authz-*.test.mjs` | 工具拒绝；Lease 不补救 |
| N-5 资源门禁失败 | governance | `governance/test/lease-authz-*.test.mjs` | `SHR_*`；不执行 |
| N-6 反模式静态检查 | 评审/测试 | 代码审查 checklist | PEP 无 Lease 依赖 |
| N-7 授权不能续命 | governance 续租 | `governance/test/lease-renew*.test.mjs` | 续租拒绝；Lease 仍过期 |

- 测试必须**先证明现状失败**（若当前实现把 Lease 当授权）再实现，不得放宽既有 PEP/PDP 断言。
- 证据级别：E2（隔离 DB + 服务）；node 侧 E2（本地 PEP + 测试夹具）；不得用 Mock 冒充企业真实授权。

## 9. 与 task-11 / task-17 的一致性自查

| 检查项 | task-11/task-17 要求 | 本契约 | 结论 |
|---|---|---|---|
| Lease 只负责生命周期 | task-11 §C | §1/§2/§3 | 一致 |
| 不替代 PDP/PEP | task-11 §C | §2/§3/§5 禁止模式 | 一致 |
| 敏感 Tool Call 仍走授权 | task-11 §C | §3 执行矩阵 + §4 N-1 | 一致 |
| 授权不能绕过 Lease | task-11 §C | §4 N-2/N-7 + §3 | 一致 |
| 旧 generation 结果被拒 | task-11 A.3/§D task-17 #3 | §4 N-3 + §6 归属 | 一致 |
| 反例清单对应 task-17 1/2/3 | task-17 要求 | §4 N-1/N-2/N-3（+N-4～N-7 扩展） | 一致 |
| 不改 PEP 安全语义 | task-17 硬约束 | §5/§8 | 一致 |
| §6.2 17 目标码不放宽 | task-18 约束 | §6 明确不新增；细码可区分 | 一致 |
| Event 无 Lease | task-11 §C / N7 | §5 第 8 条 | 一致 |

## 10. NOT RUN

- 未改代码/测试/PEP/注册表；未实现 Lease 门/续租/清扫；未执行任何反例测试。
- 本契约 `proposed`，待评审；task-17 代码卡必须以本契约为准，并遵守 task-11。

## 11. 实现与测试映射（task-17 / C2-6，2026-11-23）

> 执行基线：分支 `feat/eaagp001-ontology-skill`、HEAD `d047314`；本轮只新增两份测试并追加本表，
> 未改 `bundles/permission-pep`、`governance/src/fleet-v1.ts` 及 `TARGET_ERROR_CODES`。测试先于实现固定断言，
> 未放宽任何既有 PEP/PDP 断言。

### 11.1 映射表

| 反例 | 测试文件 | 用例名（node:test） | 实现/判定点（代码事实） | 结论 |
|---|---|---|---|---|
| **N-1** Lease 有效 ≠ 授权通过 | `governance/test/lease-authz.test.mjs` | `N-1：Lease 有效且任务 RUNNING，未授权敏感工具仍被 PEP/PDP 拒绝（403 ACTION_DENIED）` | `pep.ts` `evaluateRoutePep` → `pdp.ts` `evaluateDecision`（Action `run.tool.invoke`）；lease 保持 ACTIVE/未过期、任务保持 RUNNING | **COVERED** |
| **N-1**（toolDeny / 节点 PEP） | `node-agent/test/lease-authz.test.mjs` | `N-1：会话与 Lease 正常，但 toolDeny 命中 → 工具受限、执行 guard 拒绝并记 deny 决策`；`N-1：Lease 有效但工具授权门（MCP gateway check）拒绝 → pre-execute 拒绝，不执行` | `bundles/permission-pep` `tools.restrict`（toolDeny）、`tools.guard`、`tools/pre-execute`（MCP gateway） | **COVERED** |
| **N-2** 授权通过 ≠ 可绕过 Lease | `governance/test/lease-authz.test.mjs` | `N-2：工具授权链通过但 Lease 过期 → /complete、/result 均 409 LEASE_EXPIRED，不得成功` | C2-7 `assertCompletionLeaseGate`（`fleet-v1.ts` / `task-run-review.ts`） | **COVERED** |
| **N-3** generation 陈旧 ≠ 授权 | `governance/test/lease-authz.test.mjs` | `N-3：binding generation 陈旧（授权链通过）→ /complete、/result 均 409 LEASE_GENERATION_STALE` | C2-7 完成门禁 generation 比较（binding 快照 vs 当前 lease） | **COVERED** |
| **N-4** 绑定不符（任务卡口径：tenant/session） | `governance/test/lease-authz.test.mjs` | `N-4：Lease 有效但绑定跨 session → 409 LEASE_SESSION_MISMATCH（授权不替代绑定校验）`；`N-4：Lease 有效但绑定跨租户 → 403 LEASE_TENANT_MISMATCH（授权不替代绑定校验）` | C2-2 `assertRunningLeaseGate`（`fleet-v1.ts`） | **COVERED** |
| **N-4**（契约 §4 字面：ToolGrant 已撤销） | — | — | 仓库尚无 `tool_grant` 表/端点/ToolGrant 验签实现（仅 ADR-0010 目标态）；node 侧以 MCP gateway check 拒绝作为工具授权门的现网替身（见 N-1 第二条用例） | **NOT RUN**（原因见 §11.2） |
| **N-5** 资源门禁失败 | `governance/test/lease-authz.test.mjs` | `N-5：Lease 有效 + 授权放行，但资源门禁失败 → SHR_RESOURCE_SUSPENDED / SHR_ATTESTATION_EXPIRED` | `flt-dsh-resource.ts` `evaluateDshResourceGate`（`SHR_*`） | **COVERED** |
| **N-6** Lease 当 capability（反模式） | `governance/test/lease-authz.test.mjs`；`node-agent/test/lease-authz.test.mjs` | `N-6：Lease 不得被当作 capability —— PEP/PDP 源码不得读取 lease`；`N-6：PEP 不读取 Lease —— ACTIVE 与 EXPIRED Lease 会话下工具决策完全一致` | 静态回归：`permission-pep`/`pep.ts`/`pdp.ts` 无 lease 引用；行为回归：Lease 状态不改变 PEP 决策 | **COVERED** |
| **N-7** 授权不能延长 Lease | `governance/test/lease-authz.test.mjs` | `N-7：节点身份（授权）通过不能延长 Lease —— EXPIRED/REVOKED 续租被拒，generation/sequence 不变` | C2-3 `delivery/lease-renewal.ts`（状态/代际校验，`LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`） | **COVERED** |

### 11.2 证据边界与未覆盖说明

- **真实性边界**：`governance` 用例使用 embedded-postgres 真实实例 + `db/migrations.mjs` 全量迁移、真实 Fastify 路由与真实 PEP/PDP；
  节点身份以 HTTP 头注入等价替代生产 mTLS；`market_session` / `market_lease` / `market_grant` / `flt_dsh_resource`
  为直接写入的测试夹具（lease JSONB 为占位原文），**不代表生产签发、企业 CA 或真实授权**。
- **node 用例边界**：使用 `permission-pep` 真实 `apply()` 与最小 agent/ctx 替身（与既有 `dsh-trigger-guard` /
  `mcp-gateway-guard` 测试同口径），不启动 DSH 进程、不连接治理面。
- **N-4（契约 §4 字面）NOT RUN**：`tool_grant` 仅在 ADR-0010 设计态，仓库无表、无 Gateway 签发/撤销端点、
  无 ToolGrant 验签实现；无法构造“ToolGrant 已撤销 → `TOOL_GRANT_INVALID`”的真实反例。不得以 mock 冒充。
  现网可执行的工具授权门替代证据是 node 侧 MCP gateway check 拒绝（N-1 第二条用例），其错误码来自网关响应，
  **不声称等于 ToolGrant 语义**。
- **未验证项**：真机 node-agent 进程、企业 PDP/Gateway 策略、mTLS 证书链、多节点并发；均标记 **NOT RUN**。
- **执行命令（本轮实跑）**：
  - `cd governance && node --import tsx --test --test-concurrency=1 test/lease-authz.test.mjs`
  - `cd governance && node --import tsx --test --test-concurrency=1 test/task-run-completion-lease-gate.test.mjs test/task-run-lease-gate.test.mjs`
  - `cd node-agent && node --check node-agent.mjs && node --test --test-concurrency=1 test/lease-authz.test.mjs test/*.test.mjs`
- **生产代码需求**：本轮未发现必须修改 `permission-pep` / `fleet-v1.ts` 才能通过 N-1～N-7 的情形；N-4（ToolGrant）属能力缺口而非缺陷修复，已按 NOT RUN 上报。

## 变更记录

| 日期 | 原因 | 变更 | 影响面 |
|---|---|---|---|
| 2026-11-23 | QA 独立复核 **N-3**（契约与 Human 定稿语义不一致）；C2-12 | §3 创建 TaskRun 行改为「仅绑定校验」；新增 §3.1 明确创建阶段只校验绑定/租户/session/会话未终止，`ACTIVE`/未过期在 RUNNING 前校验；过期 lease 上创建的任务停在 `DISPATCHING`，由清扫按 `DISPATCH_EXPIRED`（C2-5 方案 b）取消；未来创建阶段校验有效期须走 Change Request | **无代码变更**；仅契约措辞对齐 Human 定稿与 C2-1 实现 |
| 2026-11-23 | QA 独立复核 **N-2**（`issuedAt` 不可变表述缺失，C2-12 同批） | 与 [lease-generation.md](./lease-generation.md) §2.1、[lease-renewal-api.md](./lease-renewal-api.md) §2.2 同步：`issuedAt` 续租不覆写；`lastRenewedAt` 推进；`expiresAt`/`renewAfter`/`sequence` 推进 | **无代码变更**；仅契约措辞 |
