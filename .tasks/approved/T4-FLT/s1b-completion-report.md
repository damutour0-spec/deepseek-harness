# FLT S1b 完成报告 — DSHResource / attestation 存储与资源门禁

- 任务：FLT S1b（T4-FLT 切片，`implementation-slices.md` §S1b 的资源/证明/门禁部分）
- 日期：2026-11-16（Asia/Shanghai）
- 执行：Full-stack Developer Agent
- 授权依据：`.tasks/approved/T4-FLT/task-order.md`（Human 2026-11-11 批准，Status READY）
- 契约输入：
  - `architect/execution-pool-and-dsh-registration.md` §4/§6（R-01～R-05）、§2 不变量
  - `architect/contract-rework/flt-read-apis-r09-r21.md` R-09/R-10/R-19/R-20/R-21、§15.1/§15.2
  - `architect/contract-rework/b4-b7-b8/capacity-metric-definition.md` L1 容量口径
  - `architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md` 安全失败/时效过期分类
- 本次边界：只新增 `governance/` 下 Migration/模块/测试，并对 `governance/src/sec-resource-revocation.ts` 做最小集成；未改契约/PD、未改 `node-agent/`、**未 commit / 未 push**。

## 1. 交付范围

| 范围项 | 状态 | 落点 |
|---|---|---|
| `flt_dsh_resource` / `flt_resource_attestation` 存储（Migration，纯 additive） | **已完成** | `governance/db/migration-v31-flt-dsh-resource.sql`、`migrations.mjs` |
| 注册/复证/暂停/吊销 API（R-09～R-21 资源侧） | **已完成（R-11/R-12 除外，见 §5）** | `governance/src/flt-dsh-resource.ts` |
| 资源门禁 `SHR_*`（未注册/暂停/吊销/证明过期） | **已完成（门禁组件 + E2 证据）** | `evaluateDshResourceGate` / `evaluateRequestResourceGate` |
| 容量字段（slots/maxConcurrentRuns）供 AUTO/DELIV 消费 | **已完成** | `projectResourceCapacity`、`getDshResourceSnapshot` |

### 1.1 表（additive）

- `flt_dsh_resource`：资源身份、`registration_status`（PENDING/REGISTERED/SUSPENDED/REVOKED）、tenant 绑定、
  node key/keyId/证书指纹、attestation digest/时间/version/state、compliance claims、声明 `capacity`（JSONB）、
  `observed_*`（心跳仅交叉校验）、`revision`、暂停/吊销原因。唯一约束 `(tenant_id,node_id,runtime_instance_id)`。
- `flt_resource_challenge`：一次性挑战，绑定 tenant/node/instance/purpose/nodePublicKey，TTL ≤5min，`used_at` 防重放。
- `flt_resource_attestation`：append-only PASS/FAIL 历史；同资源同 version 只允许一条 PASS。
- `flt_resource_access_event`：门禁 allow/deny 审计（R-19 查询来源），未注册请求无资源行也能记录。

### 1.2 API

| # | 端点 | 说明 |
|---|---|---|
| R-20 | `POST /api/v1/market/dsh/resources/register/challenge` | 两阶段注册挑战（Ed25519；解决 §4.3 同请求既提交又接收 nonce 的矛盾） |
| R-01 | `POST /api/v1/market/dsh/resources/register` | 注册：mTLS 节点身份 + 挑战签名 + tenant/节点绑定 + resourceId 派生/冲突检测 |
| R-21 | `POST /api/v1/market/dsh/resources/{id}/attest/challenge` | 复证挑战；`ROTATE_KEY` 返回 `409 KEY_PURPOSE_NOT_IMPLEMENTED`（P1 未实现） |
| R-02 | `POST /api/v1/market/dsh/resources/{id}/attest` | 复证：验签通过才延长；失败不延长并记 FAIL 证据 |
| R-03 | `POST /api/v1/market/dsh/resources/{id}/heartbeat` | 心跳 v2：只写 `observed_*`，不覆盖声明容量；sequence 单调/stale 标记 |
| R-04 | `GET /api/v1/market/dsh/resources/{id}/attestation` | 当前证明 + 历史 + 策略 + compliance（informational），写敏感读审计 |
| R-05 | `POST /api/v1/market/dsh/resources/{id}/suspend` | 暂停：`expectedRevision` CAS、`reasonClass`、SECURITY 必须带事件号 |
| R-09 | `GET /api/v1/market/dsh/resources` | 管理面全量列表（含 PENDING/SUSPENDED/REVOKED）+ `include=summary` + `legacyInstance` |
| R-10 | `GET /api/v1/market/dsh/resources/{id}` | 详情 + `gateDecision` 投影 + `ETag`/`If-None-Match` 304 |
| R-19 | `GET /api/v1/market/dsh/resource-access-events` | 门禁事件查询（decision/resource/status/reason/requestId/时间窗） |

**吊销**：`POST /market/dsh/resources/{id}/revoke` 仍由 SEC 的 202 REQUESTED 路由拥有；本切片在 SEC 审批通过/break-glass 后
调用 `applyApprovedResourceRevocation` 把资源共享置 `REVOKED`，并在请求时校验 `confirmResourceId` 与 `expectedRevision`
（R-05 §15.2）。

## 2. 门禁语义（SHR_*）

`evaluateDshResourceGate(db, identity, {mode:'LIST'|'ACTION'})` 是唯一判定入口：

| 条件 | reasonCode | 动作类 | 列表类 |
|---|---|---|---|
| 资源身份无法解析/无资源行 | `SHR_RESOURCE_NOT_REGISTERED` | 403 | 200 `items=[]` |
| `PENDING` | `SHR_RESOURCE_NOT_REGISTERED` | 403 | 200 `[]` |
| `SUSPENDED` | `SHR_RESOURCE_SUSPENDED` | 403 | 200 `[]` |
| `REVOKED` | `SHR_RESOURCE_REVOKED` | 403 | 200 `[]` |
| tenant 不匹配 | `SHR_TENANT_MISMATCH` | 403 | 200 `[]` |
| 证书指纹与绑定不符 / 节点不符 / 签名类安全失败 | `SHR_ATTESTATION_INVALID`（`retryable=false`） | 403 | 200 `[]` |
| `attestationState=EXPIRED_TIMELINESS` | `SHR_ATTESTATION_EXPIRED`（`retryable=true`） | 403 | 200 `[]` |
| 全部通过 | — | 200 | 200（目录内容由 MKT 填充） |

- 每次 `evaluateRequestResourceGate` 调用写 `flt_resource_access_event`（含 `requestId`、`statusAtTime`、`checks`）。
- 列表类**不返回** 404/解释性信息，也不泄露目录内容（PR-28/M-03）。
- 安全失败与时效过期的分类遵循 B7；时效过期不 bump epoch、不终止运行中（本切片不拥有 RUN 终止链路）。

## 3. 与 DELIV / AUTO 的接口

### 3.1 DELIV（`DshResourceSnapshot`）

```ts
import { getDshResourceSnapshot } from './flt-dsh-resource.js';

const snapshot = await getDshResourceSnapshot(pool, { tenantId, resourceId });
// null = 不存在/跨租户 → fail-closed
// {
//   resourceId, tenantId, status, registrationStatus,
//   attestationDigest, attestationExpiresAt, attestationState,
//   runtimeVersion, nodeKeyId
// }
```

返回值与 `governance/src/delivery/session-manifest.ts` 的 `DshResourceSnapshot` 结构兼容；DELIV E-01/E-03 可直接替换调用方传入的快照，
不再由请求体冒充资源资格。若 `attestationDigest/attestationExpiresAt` 为空字符串，DELIV 现有校验会 fail-closed。

### 3.2 AUTO（L1 容量）

```ts
import { projectResourceCapacity } from './flt-dsh-resource.js';

const cap = await projectResourceCapacity(pool, { tenantId, resourceId });
// {
//   slots, maxConcurrentRuns, sessionReserved, sessionReservedSource,
//   activeRunsGlobal, queueDepth, freeGlobal, availableSlots,
//   reasonCode: 'FLT_CAPACITY_UNKNOWN' | null,
//   observed: { activeRuns, queueDepth, observedAt } | null,
//   asOf
// }
```

- `activeRunsGlobal` 取中心 `task_run` 的 `SLOT_OCCUPYING_STATUSES` 计数（权威），心跳 `observed_capacity.activeRuns` 仅交叉校验。
- 未声明容量 → `slots/maxConcurrentRuns/freeGlobal=null` + `reasonCode=FLT_CAPACITY_UNKNOWN`，**不填 0**、不默认满容量。
- 未声明 `sessionReserved` 时用可配置保守默认（`FLT_DEFAULT_SESSION_RESERVE_RATIO`，默认 0.25）并标注
  `sessionReservedSource=DEFAULT_CONSERVATIVE`（`[需拍板]` 参数，见契约 §6.3 C-1）。
- AUTO 候选派生应把 `freeGlobal`（或经 `freeGlobal⁺` 收敛后的值）作为 C 系列容量输入；资源级槽位跨池全局共享，**不得跨池相加**。

### 3.3 MKT（R-07/R-08 门禁消费）

```ts
import { evaluateRequestResourceGate } from './flt-dsh-resource.js';

const decision = await evaluateRequestResourceGate(pool, req, { mode: 'ACTION' });
if (!decision.allowed) {
  return reply.code(decision.httpStatus).send({
    error: { code: decision.reasonCode, message: 'resource gate denied', retryable: decision.retryable },
  });
}
```

`LIST` 模式返回 `decision='ALLOW_EMPTY'` + `httpStatus=200`，调用方应返回 `{items:[], nextCursor:null}` 而不是 403/404。
MKT 自有 `/dsh/listings`、`/dsh/agents` 路由尚未由本切片注册（S2 范围），避免抢占 MKT 路由所有权。

## 4. 测试与证据

执行环境：`C:\Program Files\nodejs\node.exe` v24.19.0；工作目录 `governance/`；真实嵌入式 PostgreSQL 18.4。

```powershell
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/flt-dsh-resource.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-resource-revocation.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/flt-tool-cancel.test.mjs test/flt-auto-toolstate.test.mjs
& "C:\Program Files\nodejs\node.exe" "node_modules\typescript\bin\tsc" -p "tsconfig.json" --noEmit
```

结果（2026-11-16）：

| 套件 | 结果 |
|---|---|
| `flt-dsh-resource.test.mjs`（新增 11 例） | **11 / 11 PASS** |
| `sec-resource-revocation.test.mjs`（回归） | **17 / 17 PASS** |
| `flt-tool-cancel.test.mjs` + `flt-auto-toolstate.test.mjs`（回归） | **13 / 13 PASS** |
| `tsc --noEmit` | **0 error** |

新增用例覆盖：

1. R-20 挑战 + R-01 注册；Ed25519 验签、tenant/节点绑定、重复注册 409、challenge 重放 409、跨租户 403。
2. R-09 列表/筛选/统计；R-10 详情 ETag/304；R-04 证明历史与 compliance informational。
3. R-03 心跳：`observed_*` 不覆盖声明容量、旧 sequence stale、digest 不一致只标记不吊销。
4. 门禁放行 + `requestId` 审计。
5. 证明过期：动作 403 `SHR_ATTESTATION_EXPIRED retryable=true`、列表 200 空、管理面仍可见；复证后自动恢复。
6. 验签失败：403 `SHR_ATTESTATION_INVALID`、`attestationExpiresAt/version` 不变、FAIL 历史落库、资源 `INVALID_SECURITY` 门禁 fail-closed；复证恢复。
7. 暂停：428/409 CAS、SECURITY 事件号必填、暂停后动作/心跳 403、管理面仍可见、R-19 DENY 审计。
8. 吊销：202 REQUESTED 不改状态、SEC 双人审批后资源共享 `REVOKED`、门禁 403、confirm/revision 前置校验。
9. 未注册/跨节点/跨租户门禁语义。
10. 容量缺失 `slots/freeGlobal=null`（UNKNOWN≠0）、DELIV 快照跨租户返回 null、`legacyInstance` 历史实例列表。
11. R-19 过滤与 90 天范围限制；只读角色可读、无权限 403。

- 测试使用真实 Node `crypto` Ed25519 与真实 PG；密钥为**测试生成**、证书身份由测试 header 注入，**不代表企业 CA/mTLS 生产验收**。
- 工作区同时存在 T4-MKT 未跟踪改动（`governance/src/market/`、`migration-v31-market-*.sql`）；本报告未修改这些文件。全量 `tsc` 已包含它们并通过 0 error。

## 5. NOT RUN / 未覆盖（明确保留）

1. **真实 mTLS / 企业 CA / CRL/OCSP / 信任锚新鲜度**：传输层证书链、吊销与 `503 SHR_TRUST_ANCHOR_STALE` 由 SEC/trust-root 负责；本切片只做证书指纹与节点绑定交叉校验。
2. **`node-agent` 资源注册/复证/心跳 v2 上报**：未改 `node-agent/`；DSH 启动时的资源注册协议仍需接入（属后续切片）。
3. **R-11 `matched-pools`、R-12 `rotate-key`、R-18 `fleet/health`、R-17 池审计**：分别依赖池/轮换/聚合切片；`ROTATE_KEY` 显式返回 409，不签发无法消费的挑战。
4. **R-07 `/market/dsh/listings`、R-08 `/market/dsh/agents`**：MKT S2 路由所有权；本切片只交付门禁组件与测试消费者 E2 证据。AC-1 的**生产路由证据**待 MKT S2 接线后补齐（门禁逻辑本身已 E2 验证）。
5. **群体性安全失败熔断（B7 §5）、节点密钥 RETIRED（`SHR_NODE_KEY_RETIRED`）、合规声明升硬门禁（OQ-FLT-14 已 CLOSED 为 informational）**：未实现。
6. **`fleetTags` 租户允许集合、runtime semver range 筛选**：无租户标签注册表/范围解析器；当前只做格式校验，`runtimeVersion` 为精确匹配。
7. **`sessionLeases[]` 与 DELIV Lease 权威记录交叉校验（A5）**：DELIV 尚无 Lease 表；心跳只做 payload 内重复检查，返回 `leaseCheck=NOT_AVAILABLE`，不伪造 `LEASE_SEQUENCE_MISMATCH` 结论。
8. **暂停/吊销的下游级联**：Lease/ToolGrant/运行中终止计数无下游权威，返回 `null` + `cascadeSource='FLT_ONLY'`，不伪造"已终止"。
9. **break-glass 资源状态更新非原子**：SEC break-glass 先落审批记录，再调用资源吊销；失败只告警并返回 `resource` 详情，不改写 202 语义。
10. **全量 `npm test`**：未执行（仅相关 3 个套件 + tsc）；全量回归建议在集成前补跑。
11. **UI/截图**：按 T4-FLT 边界不在本切片。

## 6. 与契约的差异 / 待 Architect-SEC 确认

| # | 差异 | 理由/处置 |
|---|---|---|
| D-1 | 验签失败时资源状态保持 `REGISTERED`，只把 `attestation_state` 置 `INVALID_SECURITY`（B7 §2.1 写"REVOKED 或 SUSPENDED 由处置策略定"） | 避免节点瞬时错误导致不可逆自动吊销；门禁已 fail-closed（`SHR_ATTESTATION_INVALID`）。是否自动 suspend 需 SEC/Architect 定策略。 |
| D-2 | 注册挑战签名输入使用 R-20 的 `domainSep\n tenantId/bindingId/challengeId`（binding=nodeId；复证=resourceId），契约 §4.3 示例用 `challenge` 字符串 | R-20 是修复"同请求既提交又接收 nonce"的两阶段契约，作为实现口径；挑战响应同时返回 `signatureInput` 供客户端。 |
| D-3 | `X-Enrollment-Token` 作为**可选第二因子**（提供则校验并消费），mTLS 节点身份为权威 | R-20 写"mTLS + enrollment token"，但现有 `/nodes` 注册已消费 token；强制二次使用会阻断正常流程。需契约统一。 |
| D-4 | 服务端重新计算 `attestationDigest`，忽略客户端传入值（仅接受字段不参与信任） | 防止客户端自签证明；digest 含服务端 `attestedAt`，客户端无法预先准确计算。 |
| D-5 | `legacyInstance=true` 解释为"只返回无 DSHResource 的历史实例" | 与 R-09 参数语义一致；legacy 条目 `resourceId=null`、`registrationStatus=null`。 |

## 7. 回滚

- 代码：删除 `governance/src/flt-dsh-resource.ts`、`governance/test/flt-dsh-resource.test.mjs`；移除 `index.ts` 的 `registerFltDshResources` 导入/挂载；回退 `sec-resource-revocation.ts` 中 FLT 集成调用；回退 `migrations.mjs` 新增行。
- 数据：Migration 纯 additive；回滚可 `DROP TABLE flt_resource_access_event, flt_resource_attestation, flt_resource_challenge, flt_dsh_resource`（仅在确认无消费方时）。
- 不涉及既有表结构变更；不影响 `node`/`runtime_instance`/`task_run` 现有行为。

## 8. 追溯

| 决策/需求 | 落点 |
|---|---|
| EP-INV-02/03/04/06 | 门禁/tenant 绑定/状态机与部署事实分离/审计 |
| OQ-29 方案 A | mTLS 节点身份 + Ed25519 挑战签名 + tenant 绑定 |
| M-03 / PR-28 | 列表 200 空、动作 403、无 404 解释、审计留痕 |
| PR-29 / OQ-34 | 容量缺失 UNKNOWN≠0，不伪造成功（池排队不在本切片） |
| B4 | `slots/maxConcurrentRuns/activeRunsGlobal/sessionReserved/freeGlobal` L1 口径 |
| B7 | 安全失败 vs 时效过期；`retryable` 区分；失败不延长 |
| B8 | 吊销 202 REQUESTED、审批后置 REVOKED、confirm/revision 前置 |
| DD-24 | 注册/复证 runtime 版本禁 `latest` |
| ADR-0005 | `registered ≠ ready ≠ 可接单`；`acceptNewTasks` 不从注册状态推断 |
