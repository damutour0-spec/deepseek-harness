# F-37 / F-38 契约合并精确补丁（EP-INV-08～12、R-09～R-21、dispatchDecision v1.1、容量限定句）

- 文档状态：`proposed`（EAAGP-004-v2 契约返工；**未执行回写**；本文件是给 Manager/Architect 的**可逐条核对**补丁）
- 日期：2026-11-12（B4/B7/B8 契约轮）
- 主责：Architect Agent（补丁文本）；**执行人**：Manager 授权下一轮 Architect 回写（F-37/F-38 原登记于 `execution-pool-owner-fix.md` §2 第 37/38 行）
- 返工来源：`joint-check-rework-task.md` P0-8/P0-10（D5 候选契约 + FLT 读取 API）；`pd-flt/flt-rework-task.md` **B4**（容量口径）、B6（读取 API）；`execution-pool-owner-fix.md` §3.10
- 输入契约：`d5-pool-candidate-contract.md`（EP-INV-08～12、C1–C9、`CAND_*`、`dispatchDecision` v1.1）、`flt-read-apis-r09-r21.md`（R-09～R-21、R-03/R-05/S-04 补丁）、`b4-b7-b8/capacity-metric-definition.md`（三层容量）、`b4-b7-b8/attestation-expiry-semantics.md`（过期语义）、`b4-b7-b8/trust-root-contract.md`（信任根）
- 效力：**只出补丁**；不改任何目标文件、不改 ADR/PD/代码/Migration；应用后目标文档仍为 `proposed`。

---

## 0. 应用边界（先读）

1. 目标文件只有 **2 个**：`architect/execution-pool-and-dsh-registration.md`（F-37）、`architect/scheduling-and-capacity.md`（F-38）。
2. **同一 hunk 只有一个 Owner**（见 §1）；B7/B8 的新增内容**已并入**本文件相应替换文本，**不得二次打补丁**，否则会互相覆盖。
3. 应用方式：**按内容匹配**替换（行号仅为定位参考，会漂移）；每改一处，在 `execution-pool-owner-fix.md` §2 把 `待回写` 改为 `已回写（2026-xx-xx）`。
4. 应用前须 `git status` 干净；应用后跑 §6 校验；**不 commit / 不 push**（除非 Manager 另行授权）。

---

## 1. 补丁与 Hunk 所有权矩阵

| 目标文件 | 位置 | 补丁号 | 内容 | Owner | 依赖 |
|---|---|---|---|---|---|
| `execution-pool-and-dsh-registration.md` | §1 末尾 | **P37-06** | 归属与路径名声明（FLT 拥有） | F-37 | D1/FLT-D1 |
| 同上 | §2 不变量表末 | **P37-01** | `EP-INV-08～12` + `EP-INV-13～15`（容量分层） | F-37 + B4 | D5 §2、B4 §1 |
| 同上 | §3.2 | **P37-02** | 成员派生/`member` vs `eligible`/不物化 | F-37 | D5 §1/§3 |
| 同上 | §4.3 | **P37-03** | 注册改两阶段（R-20）+ 信任根校验（B8 内容已并入） | F-37 + B8 | R-20/R-21、B8 §5 |
| 同上 | §6 表 | **P37-04** | 追加 R-09～R-21 + 错误码（含 B8 三码） | F-37 + B8 | `flt-read-apis` §0/§16 |
| 同上 | §7 | **P37-05** | 物理名/归属/不建成员表 | F-37 | `execution-pool-owner-fix` §1 |
| 同上 | §5 表 | **P-B7-03** | `capacity.activeRuns` → `globalActiveRuns`；证明过期语义 | **B7/B4**（不在本文件） | `attestation-expiry-semantics.md` |
| 同上 | §8 表 | **P-B7-04** | 失败矩阵：证明过期拆安全/时效 | **B7**（不在本文件） | 同上 |
| 同上 | §4.4 门禁清单 | **P-B8-07** | 证书吊销/信任锚新鲜度 | **B8**（不在本文件） | `trust-root-contract.md` |
| `scheduling-and-capacity.md` | §4.1 | **P38-01** | C1–C9 与 `CAND_*` 对齐（修 `D4` 笔误、并 9 项→9 项映射） | F-38 | D5 §4.1 |
| 同上 | §4.2 | **P38-04** | `utilization` 改资源全局口径 | F-38 + B4 | B4 §2 |
| 同上 | §4.3 | **P38-02** | `dispatchDecision` v1.0 → v1.1 | F-38 | D5 §7 |
| 同上 | §5.1 | **P38-03** | 容量口径表 + 限定句（含 §5.2 告警分层注） | F-38 + B4 | B4 §3/§5 |

> **不覆盖、留给其它 Owner 的**：`docs/architecture/*` 回写（F-01～F-36，Manager/Architect）、`docs/adr/0007` 解释注（Manager+Human）、PD 字段回写（PD-03/04/05，FLT PD）。

---

## 2. 建议应用顺序

1. **P37-06 → P37-01 → P37-02**（先立"池归 FLT + 不物化 + 容量分层"前提）。
2. **P38-01 → P38-02 → P38-03 → P38-04**（先把调度侧口径与 D5/B4 对齐）。
3. **P37-03 → P37-04 → P37-05**（再补注册两阶段与 API/错误码；P37-04 需 P38-02 的 `dispatchDecision` 引用）。
4. **B7 的 P-B7-03/04**（`execution-pool` §5/§8）与 **B8 的 P-B8-07**（§4.4）——按 `attestation-expiry-semantics.md` / `trust-root-contract.md` 执行，与 1–3 不冲突（不同 hunk）。
5. 再回到 `execution-pool-owner-fix.md` §3 的 F-01～F-36（Architect 包）与 F-32～F-35（基线，需 Human）。

---

## 3. F-37 补丁（`execution-pool-and-dsh-registration.md`）

### P37-06 §1 定位与边界：追加归属声明

**位置**：§1 最后一个 bullet（`- **区分**：...`）之后。

**原文（锚点）**：

```text
- **区分**：`node`（主机/节点）、`runtime_instance`（DSH 进程/部署单元）、`DSHResource`（市场视角的资源身份，绑定 node+instance+租户+证书/密钥）三者不是同一个对象；`registered` 不等于 `ready`，`ready` 不等于 `可接单`（沿用 ADR-0005 语义）。
```

**替换为（原文 + 新增两行）**：

```text
- **区分**：`node`（主机/节点）、`runtime_instance`（DSH 进程/部署单元）、`DSHResource`（市场视角的资源身份，绑定 node+instance+租户+证书/密钥）三者不是同一个对象；`registered` 不等于 `ready`，`ready` 不等于 `可接单`（沿用 ADR-0005 语义）。
- **归属（FLT-D1，2026-11-12）**：本契约的 `ExecutionPool` / `DSHResource` / `ResourceAttestation` **由 FLT 拥有**（定义/配置/候选/门禁事实）；AUTO 只读候选并调度，MKT 只引用 `poolId` 与门禁事实；物理表为 `flt_pool` / `flt_dsh_resource` / `flt_resource_attestation`（见 §7）。
- **路径名不代表所有权**：API 路径沿用 `/api/v1/market/*`（避免 D2 深链与既有契约大改），但对象归 FLT；任何文档不得据此把池/资源判归 MKT。
```

> 依据：`pd-flt/FLT-D1-D5-decision.md` FLT-D1、`execution-pool-owner-fix.md` §1。

---

### P37-01 §2 不变量：追加 `EP-INV-08～15`

**位置**：§2 表格最后一行之后（原文最后一行是 `EP-INV-07`）。

**原文（锚点）**：

```text
| EP-INV-07 | 资源注册/身份密钥不进入 Manifest；DSH 不通过 Manifest 自证身份（信任带外） |
```

**替换为（保留原行 + 追加 8 行）**：

```text
| EP-INV-07 | 资源注册/身份密钥不进入 Manifest；DSH 不通过 Manifest 自证身份（信任带外） |
| EP-INV-08 | 池成员是**查询结果**，不是持久化关系；`market_pool_member`/`pool_member`/`flt_pool_member` 不得作为授权、候选或容量权威。 |
| EP-INV-09 | 候选判定由服务端统一实现；前端不得用标签/兼容矩阵自行计算成员或候选；前端只渲染 `checks[]`。 |
| EP-INV-10 | `dispatchDecision` 是唯一允许的"时点物化"，只用于审计/幂等，不作为成员名单回放；不得反写成员表。 |
| EP-INV-11 | `member` 与 `eligible` 必须分开返回；不得用单个布尔同时表示"池成员"和"可调度候选"。 |
| EP-INV-12 | 候选/匹配池结果必须带 `asOf`；`asOf` 过期（>2×心跳窗口，默认 90s）时页面标 `STALE`，不得当作实时结论。 |
| EP-INV-13 | **容量分层**：资源槽位是**全局共享**的；同一资源被多个池引用时只计一次。池容量是池**逻辑上限/展示口径**，不是资源容量总和。 |
| EP-INV-14 | **跨池不可相加**：任何页面/API/报表不得把多个池的容量或"可供并发"相加得出"全局可用"；全局数字只能按 `resourceId` 去重后计算。 |
| EP-INV-15 | **UNKNOWN≠0**：容量/心跳/证明缺失时返回 `null` + `UNKNOWN` + 原因码，不得填 0，也不得默认满容量可用。 |
```

> 依据：`d5-pool-candidate-contract.md` §2（EP-INV-08～12 逐字）、`capacity-metric-definition.md` §1（EP-INV-13～15）。

---

### P37-02 §3.2 池的组成与成员：改为"动态派生、不物化"

**位置**：§3.2 整节（标题 + 6 行内容）。

**原文（整节）**：

```text
### 3.2 池的组成与成员

- 池成员 = 同时满足 `fleetTags`（AND 语义，可在 selectors 中扩展 OR 组）且 `REGISTERED`、租户匹配、兼容矩阵满足的 DSHResource。
- 资源可属于多个池（标签匹配）；调度器按池取候选集。
- `capacity.maxConcurrentRuns` 是池级上限；仍受每资源并发、订阅 `maxConcurrency`、配额约束，取最小值。
- `reservedForSession` 为 Session 线预留，避免 Event 洪峰挤占交互式会话（建议值，非实测）。
- 池生命周期：`ACTIVE`（正常调度）→ `PAUSED`（不新建，DRAIN 现有）→ `DRAINING`（拒绝新任务，等待运行中完成）→ `CLOSED`（不可恢复）；状态变更审计。
```

**替换为**：

```text
### 3.2 池的组成与成员（动态派生，不物化）

- **成员 = 查询结果**：池成员 = 同时满足 `tenantScope` ∧ `registration.status=REGISTERED` ∧ attestation 有效 ∧ `fleetTags`（AND 语义，可在 selectors 中扩展 OR 组）∧ runtime 兼容 ∧ 健康（心跳未超时、无 drift）的 DSHResource；每次查询实时派生，**不落成员表**（EP-INV-08/09）。
- **不物化**：`market_pool_member` / `pool_member` / `flt_pool_member` **一律不建**；任何缓存（如 `flt_pool_member_cache`）默认不建，若建须满足 `d5-pool-candidate-contract.md` §9（TTL ≤60s、只读、可重建、不参与授权/调度、默认关闭），且需单独批准。
- **`member` 与 `eligible` 分开**（EP-INV-11）：`member=true, eligible=false` 必须可表达（如容量满、Assignment 未 ready）；字段与原因码为 `memberExclusionCodes`/`eligibleExclusionCodes`（`CAND_*`）；不得用单布尔"成员"表示"可调度"。
- **不提供手工加/移成员**：移除 = 改标签 / 修复资源 / 复证；资源吊销、证明失效自动从**所有池**排除（无窗口）。
- 资源可属于多个池（标签匹配）；调度器按池取候选集；**候选不构成调度承诺**，同一资源被多池共享时槽位全局扣减（§5、`scheduling-and-capacity.md` §5.1）。
- `capacity.maxConcurrentRuns` 是**池逻辑上限**（`poolLogicalMax`），**不是**成员槽位总和；实际可派发 `dispatchableNow` 仍受每资源 `freeGlobal`、`headroomRatio`、订阅 `maxConcurrency`、配额约束，取最小值（见 `b4-b7-b8/capacity-metric-definition.md` §3）。
- `reservedForSession` 为池级 Session 预留（配置值，展示/校验用）；资源级扣减用 L1 `sessionReserved`（remaining，见 `capacity-metric-definition.md` §2），两者**不得相加**。
- 池生命周期：`ACTIVE`（正常调度）→ `PAUSED`（不新建，DRAIN 现有）→ `DRAINING`（拒绝新任务，等待运行中完成）→ `CLOSED`（不可恢复）；状态变更审计。**池状态只影响派发，不终止运行中任务**（终止语义见 `immediate-termination.md` 与 `b4-b7-b8/attestation-expiry-semantics.md`）。
```

> 依据：D5（不物化/不手工加成员）、EP-INV-08～12、`capacity-metric-definition.md` §2/§3。B5 的池状态机细化（PAUSED/DRAINING/CLOSED 语义、`drainMode`）属**重要项**，本轮仅保留"只影响派发、不终止"的边界句，不展开。

---

### P37-03 §4.3 注册流程：两阶段挑战（R-20）+ 信任根校验（B8）

**位置**：§4.3 的 `text` 代码块整体（`1.` ～ `7.`）。

**原文（整块）**：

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

**替换为**：

```text
0. 前提：节点侧独占全部密码学动作（生成/持有私钥、签名）；管理面只签发一次性 token、展示进度、发起观察/请求/暂停/吊销，**不贴公钥私钥、不代签**（B2/B8 边界；见 b4-b7-b8/trust-root-contract.md §4）。
1. 管理员在治理面创建 enrollment token（tenantId、nodeId、过期时间、一次性；复用现有 enrollment_tokens）；token 明文**仅一次性交付**（下载/复制一次，之后不可再读）。
2. 节点/DSH 客户端首次启动：用 token 注册 node（现有 /api/v1/nodes），获取 mTLS 客户端证书（由 SEC `ENROLLMENT_CA` 签发；见 trust-root）
3. 两阶段注册（R-20，修复"同一请求既提交又接收 nonce"）：
   3a. POST /api/v1/market/dsh/resources/register/challenge（mTLS + X-Enrollment-Token）
       请求：{ tenantId, nodeId, runtimeInstanceId, purpose:"REGISTER", nodePublicKey }
       响应：{ challengeId, challenge, expiresAt, domainSep }（一次性，TTL ≤5min）
   3b. POST /api/v1/market/dsh/resources/register
       请求：{ challengeId, nodePublicKey, signature, nodeId, runtimeInstanceId, displayName,
              fleetTags[], runtime{type,version,capabilities}, tenantId, complianceClaims[] }
4. 治理面校验（顺序固定，任一步失败即拒绝并审计）：
   a. mTLS 证书链可验到 SEC `ENROLLMENT_CA` 信任锚，未过期，且**未被吊销**（CRL/OCSP 数据新鲜度 ≤24h，超期视为不可判定 → 拒绝并告警）；
      证书指纹（DER 的 sha256）与 node 记录一致（若已存在）；证书 tenant/节点绑定与请求一致
   b. node.tenant_id == 请求 tenantId；enrollment token 未使用且未过期（一次性）
   c. 用 nodePublicKey 验证 `signature`：`Ed25519(nodeKey, "EAAGP/RESOURCE-ATTEST/v1\n" + tenantId + "/" + nodeId + "/" + challengeId)`；
      challengeId 未使用/未过期（重放 → 401 SHR_CHALLENGE_EXPIRED）
   d. fleetTags 在租户允许集合内；runtime 兼容矩阵满足
   e. 资源 ID 未绑定其他 tenant；nodeKeyId 未登记给其他资源
5. 生成 resourceId（若未提供则按 tenant+node+instance 派生）；持久化；返回 attestationDigest + 有效期（TTL 配置化）
6. 周期复证：节点用 R-21 取挑战 → POST .../attest 提交签名；服务端按 TTL 判定；**复证失败不延长**有效期；
   失败分类（签名类=安全失败 / 网络类=时效性过期）见 b4-b7-b8/attestation-expiry-semantics.md §3
7. 吊销：管理员/安全事件 → REGISTERED→REVOKED；**双人复核 + 安全事件编号**（B8 §6）；证书吊销；Lease/ToolGrant 级联失效
```

> 依据：`flt-read-apis-r09-r21.md` §13（R-20）、`trust-root-contract.md` §3/§4/§6。**B8 的 §4.3 内容已并入本替换文本**，`trust-root-contract.md` **不再单独**对 §4.3 打补丁。

---

### P37-04 §6 API：追加 R-09～R-21 与错误码

#### P37-04a 端点表追加

**位置**：§6 表格 `R-08` 行之后、`**错误码**` 之前。

**原文（锚点，R-08 行）**：

```text
| R-08 | `GET /api/v1/market/dsh/agents` | 我的岗位（Grant+池可用） | `mkt.grant.read` + gate | mTLS（Registered） |
```

**替换为（原行 + 13 行 + 1 行说明）**：

```text
| R-08 | `GET /api/v1/market/dsh/agents` | 我的岗位（Grant+池可用） | `mkt.grant.read` + gate | mTLS（Registered） |
| R-09 | `GET /api/v1/market/dsh/resources` | 资源列表（管理面全量） | `mkt.resource.read` | SSO/SEC |
| R-10 | `GET /api/v1/market/dsh/resources/{resourceId}` | 资源详情 | `mkt.resource.read` | SSO/SEC |
| R-11 | `GET /api/v1/market/dsh/resources/{resourceId}/matched-pools` | 资源→池反查（派生） | `mkt.resource.read` | SSO/SEC |
| R-12 | `POST /api/v1/market/dsh/resources/{resourceId}/rotate-key` | 轮换节点密钥 | `mkt.resource.manage` | SSO/SEC |
| R-13 | `GET /api/v1/market/pools/{poolId}` | 池详情 | `mkt.pool.read` | SSO/SEC |
| R-14 | `GET /api/v1/market/pools/{poolId}/candidates` | 候选/排除/原因码（`member`/`eligible`） | `mkt.pool.read` | SSO/SEC |
| R-15 | `PUT /api/v1/market/pools/{poolId}` | 编辑池（CAS） | `mkt.pool.manage` | SSO/SEC |
| R-16 | `POST /api/v1/market/pools/{poolId}/{pause\|resume\|drain\|close}` | 池状态动作 | `mkt.pool.manage` | SSO/SEC |
| R-17 | `GET /api/v1/market/pools/{poolId}/audit` | 池审计时间线 | `mkt.pool.read` | SSO/SEC |
| R-18 | `GET /api/v1/market/fleet/health` | 舰队健康聚合（去重） | `mkt.resource.read` | SSO/SEC |
| R-19 | `GET /api/v1/market/dsh/resource-access-events` | 门禁事件 | `mkt.resource.read`（+ 审计读） | SSO/SEC |
| R-20 | `POST /api/v1/market/dsh/resources/register/challenge` | 注册挑战（两阶段之一） | `dsh.resource.register` | mTLS + enrollment token |
| R-21 | `POST /api/v1/market/dsh/resources/{resourceId}/attest/challenge` | 复证/轮换挑战 | `dsh.resource.attest` | mTLS + 挑战签名 |

> R-09～R-21 的完整参数/响应/错误/权限见 [`contract-rework/flt-read-apis-r09-r21.md`](../flt-read-apis-r09-r21.md)；本表只登记端点与权限。既有端点补丁：R-03 心跳 v2、R-05 `suspend\|revoke`（含 `expectedRevision`/`confirmResourceId`/双人复核字段）、S-04 池容量字段口径，同样见该文件 §15。
```

#### P37-04b 错误码表追加

**位置**：§6 错误码表最后一行（`EVT_NO_CAPACITY`）之后。

**原文（锚点）**：

```text
| `EVT_NO_CAPACITY` | 503/202 | 无容量（排队/拒绝） |
```

**替换为**：

```text
| `EVT_NO_CAPACITY` | 503/202 | 无容量（排队/拒绝） |
| `FLT_READ_MODEL_UNAVAILABLE` | 503 | 读模型/上游不可用 |
| `FLT_OBJECT_NOT_FOUND` / `FLT_POOL_NOT_FOUND` / `FLT_RESOURCE_NOT_FOUND` | 404 | 不存在/跨租户 |
| `FLT_FILTER_INVALID` | 400 | 查询参数非法 |
| `FLT_POOL_VALIDATION_FAILED` | 400 | 池定义非法 |
| `FLT_POOL_REVISION_CONFLICT` / `FLT_RESOURCE_REVISION_CONFLICT` | 409 | CAS 冲突 |
| `FLT_PRECONDITION_REQUIRED` | 428 | 缺 `If-Match`/`expectedRevision` |
| `FLT_POOL_CONFIRM_MISMATCH` / `FLT_RESOURCE_CONFIRM_MISMATCH` | 400 | 二次确认不符 |
| `FLT_ROTATE_NOT_ALLOWED` | 409 | 非 REGISTERED/轮换不允许 |
| `FLT_AUDIT_RANGE_TOO_WIDE` | 400 | 审计时间范围过大 |
| `SHR_CHALLENGE_EXPIRED` / `SHR_CHALLENGE_USED` | 401/409 | 挑战过期/已用 |
| `SHR_TOKEN_INVALID` | 401 | enrollment token 无效/已用/过期 |
| `SHR_CERT_REVOKED` | 403 | 客户端证书已吊销（信任根判定） |
| `SHR_TRUST_ANCHOR_STALE` | 503 | 信任锚/CRL 同步过期，无法判定（fail-closed） |
| `SHR_NODE_KEY_RETIRED` | 403 | 节点密钥已过 grace 期退役 |
| `FLT_DUAL_CONTROL_REQUIRED` | 409/428 | 吊销缺第二审批人 |
| `FLT_SECURITY_INCIDENT_REQUIRED` | 400 | 吊销缺安全事件编号 |
| `FLT_SOD_VIOLATION` | 403 | 申请人与审批人相同（职责分离） |
| `IDEMPOTENT_CONFLICT` | 409 | 同键异载荷 |
```

> 依据：`flt-read-apis-r09-r21.md` §16；`SHR_CERT_REVOKED`/`SHR_TRUST_ANCHOR_STALE`/`SHR_NODE_KEY_RETIRED`/`FLT_DUAL_CONTROL_*`/`FLT_SOD_VIOLATION` 由 `trust-root-contract.md` §6/§7 提出（B8），**在此一次插入**，B8 不重复打补丁。

---

### P37-05 §7 与现有实现的差距：追加物理名/归属

**位置**：§7 列表第 5 项之后。

**原文（锚点）**：

```text
5. 现有审批/审计/Outbox 可复用（`normalized_run_event`、`outbox_events`、`authz_log`）。
```

**替换为**：

```text
5. 现有审批/审计/Outbox 可复用（`normalized_run_event`、`outbox_events`、`authz_log`）。
6. **物理名与归属（FLT-D1/D5）**：池/资源/证明表为 `flt_pool`（`pool_id` PK、`tenant_id`、`status`、`revision`、`fleet_tags TEXT[]`、`compatibility JSONB`、`capacity JSONB`、`dispatch_policy JSONB`；索引 `(tenant_id,status)`、GIN(`fleet_tags`)）、`flt_dsh_resource`（`resource_id` PK、`tenant_id`、`registration_status`、`last_seen`、`fleet_tags TEXT[]`、`runtime JSONB`、`capacity JSONB`、`revision`；索引 `(tenant_id,registration_status)`、GIN(`fleet_tags`)、`(tenant_id,last_seen)`）、`flt_resource_attestation`（`resource_id`、`digest`、`attested_at`、`expires_at`；索引 `(expires_at)`）。**禁止** `market_pool`/`market_dsh_resource`/任何 `*_pool_member*`；成员由查询派生（EP-INV-08）。Migration 顺序：FLT 表先于 MKT 订阅与 AUTO 调度（`approval-migration-order.md` §5）。
```

---

## 4. F-38 补丁（`scheduling-and-capacity.md`）

### P38-01 §4.1 候选过滤：C1–C9 与 `CAND_*` 对齐

**问题**：原文编号错位（`C1..C3, D4, C5..C9`，缺 `C4`、`D4` 误写），且顺序与 `d5-pool-candidate-contract.md` §4.1 的 `C1–C9` **不一致**；候选 API 的 `checks[].code` 用 `C{n}_{CHECK}`，若顺序不一致会导致同一 `C8` 在两处指不同检查。**本补丁以 D5 契约顺序为准**（D5 为后出且被 API 引用）。

**位置**：§4.1 的 `text` 代码块整体。

**原文（整块）**：

```text
C1 资源 REGISTERED + attestation 有效
C2 tenant 匹配（池 tenantScope / 订阅 tenant）
C3 runtime 版本/能力满足 subscription.poolSelector.required*
D4 Assignment.state=ready 且 accept_new_tasks=true 且 observed_accept_new_tasks=true（ADR-0005）
C5 资源未 drift / lastSeen 未超时
C6 资源当前并发 < maxConcurrentRuns（含 Session 预留）
C7 资源具备订阅所需 tool namespace / skill digest（Manifest 解析结果）
C8 数据范围/合规：资源允许该 dataScope（若资源有地域/数据分级限制）
C9 风险：高风险任务只允许在受管/专用资源执行（配置）
```

**替换为**：

```text
# 判定顺序固定；任一 MEMBER 层失败即短路（eligible=false），不再评估 ELIGIBLE 层，
# 输出 ok=null/evaluated=false，不得给出"容量满"等误导原因。
C1 TENANT_SCOPE       租户匹配（池 tenantScope / 订阅 tenant）                  CAND_TENANT_MISMATCH        MEMBER
C2 REGISTRATION       registration.status=REGISTERED                            CAND_NOT_REGISTERED / CAND_RESOURCE_SUSPENDED / CAND_RESOURCE_REVOKED   MEMBER
C3 ATTESTATION        attestation 存在且未过期                                  CAND_ATTESTATION_MISSING / CAND_ATTESTATION_EXPIRED                     MEMBER
C4 FLEET_TAGS         fleetTags（AND）匹配，OR 组按 selector 扩展               CAND_TAGS_MISMATCH          MEMBER
C5 RUNTIME_COMPAT     runtimeType/version/capabilities/toolNamespaces/skillIds  CAND_RUNTIME_INCOMPATIBLE   MEMBER
C6 HEALTH             lastSeen 未超 3×心跳（默认 45s）且无 drift                CAND_HEARTBEAT_STALE / CAND_DRIFT                                       MEMBER
C7 ASSIGNMENT_READY   Assignment.state=ready ∧ accept_new_tasks ∧ observed_accept_new_tasks（ADR-0005）  CAND_ASSIGNMENT_NOT_READY / CAND_ACCEPT_NEW_TASKS_FALSE   ELIGIBLE
C8 CAPACITY           资源全局并发未满 ∧ 池逻辑上限未满（含 Session 预留；口径见 §5.1）  CAND_CAPACITY_FULL   ELIGIBLE
C9 COMPLIANCE_SCOPE   合规/数据范围允许（若启用硬门禁；一期 informational，见 §5.4 注①）  CAND_COMPLIANCE_DENIED   ELIGIBLE
UNKNOWN               无法判定（读模型缺失/上游不可用）                          CAND_UNKNOWN               两者
```

**旧 9 项 → 新 9 项的归属（防漏判，务必逐条核对）**：

| 旧项 | 新位置 | 说明 |
|---|---|---|
| 旧 `C1`（REGISTERED + attestation） | 拆为新 `C2` + `C3` | 注册状态与证明状态是两件事（EP-INV-04） |
| 旧 `C2`（tenant） | 新 `C1` | 提前到第一步（越权优先拒绝） |
| 旧 `C3`（runtime 版本/能力） | 新 `C5` | 并入 `toolNamespaces/skillIds` |
| 旧 `D4`（Assignment ready） | 新 `C7` | 修正笔误；语义不变 |
| 旧 `C5`（drift/lastSeen） | 新 `C6` | 语义不变 |
| 旧 `C6`（并发 < max） | 新 `C8` | 改用 §5.1 新口径（`freeGlobal`） |
| 旧 `C7`（tool namespace / skill digest） | 新 `C5` | 与 runtime 能力合并，避免两处判定 |
| 旧 `C8`（数据范围/合规） | 新 `C9` | 与风险合并为 `COMPLIANCE_SCOPE` |
| 旧 `C9`（高风险专用资源） | 新 `C9` | 由 `COMPLIANCE_SCOPE` 承载（池 selector 决定 `secure-worker` 等） |

**并追加一行说明**（放在代码块之后）：

```text
> 门禁拒绝仍用 `SHR_*`；池候选用 `CAND_*`（两套码语义不同，可在 UI 并列但不得互换）。
> 完整原因码表、短路规则与 `checks[]` 结构见 `contract-rework/d5-pool-candidate-contract.md` §4/§5。
```

---

### P38-02 §4.3 `dispatchDecision`：v1.0 → v1.1

**位置**：§4.3 的 `json` 代码块 + 其后的单条说明。

**原文（整块）**：

```json
{
  "schemaVersion": "eaagp.dispatch-decision/v1",
  "dispatchKey": "...",
  "subscriptionId": "sub.001",
  "considered": [
    { "resourceId": "dshres...01", "eligible": false, "reason": "CAPACITY_FULL", "score": null },
    { "resourceId": "dshres...02", "eligible": true, "score": 0.82, "utilization": 0.25, "queueDepth": 0 }
  ],
  "selected": "dshres...02",
  "pool": "pool.quality-desk",
  "capacitySnapshot": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3 },
  "policy": "LOAD_AWARE@1",
  "decidedAt": "2026-11-11T08:00:01Z"
}
```

**替换为**：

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
        { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": false, "detail": "freeGlobal=0 (slots=4, activeRunsGlobal=4, sessionReserved=0)", "evaluated": true }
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
      "checks": [
        { "code": "C8_CAPACITY", "layer": "ELIGIBLE", "ok": true, "detail": "freeGlobal=3 (slots=4, activeRunsGlobal=1, sessionReserved=0)", "evaluated": true }
      ],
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
    "pool": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3, "dispatchableNow": 2, "headroomRatio": 0.2, "asOf": "2026-11-12T08:00:00Z" },
    "resources": [
      { "resourceId": "dshres...02", "slots": 4, "globalActiveRuns": 1, "sessionReserved": 0, "freeGlobal": 3 }
    ]
  },
  "policy": "LOAD_AWARE@1",
  "capacityPolicyRevision": "cap-2026-11-12.1",
  "candidateSetDigest": "sha256:…",
  "decidedAt": "2026-11-12T08:00:01Z",
  "asOf": "2026-11-12T08:00:00Z"
}
```

**规则（追加/替换原说明行）**：

```text
- `candidateSetDigest = sha256(canonicalJson({poolId, poolRevision, considered:[{resourceId, member, eligible, exclusionCodes}], selected, policy, capacitySnapshot.pool}))`；覆盖候选集合与排除原因，供审计复现。
- `poolRevision` + `poolConfigDigest` 固定决策时的池配置；池配置变更后旧决策不可重放为新决策。
- `capacitySnapshot.pool.dispatchableNow` 是**决策时点快照**（口径见 b4-b7-b8/capacity-metric-definition.md §3），不是配额预留；内部小数、对外展示 `floor`。
- **只物化**在调度记录（`market_trigger_dispatch.dispatch_decision` 或 AUTO 等价表）；**不**反写成员表、不写 `flt_pool_member*`（EP-INV-10）。
- 重放：同一 `dispatchKey` 返回同一决策，不重复建 Task。
- 保留期与审计一致；`dispatchDecision` 不存敏感 payload（只存资源 ID/原因/评分）。
- `selected=null` 时必须有 `rejection` 对象（`{code:"EVT_NO_CAPACITY"|"EVT_NO_CANDIDATE", detail}`）。
```

> 依据：`d5-pool-candidate-contract.md` §7.1/§7.2/§7.3；`capacity-metric-definition.md` §3/§8。**v1.1 字段增删**：`+member`、`+checks[]`、`+poolRevision/poolConfigDigest`、`+candidateSetDigest`、`+asOf`、`+globalActiveRuns/resourceMaxConcurrent`、`+capacitySnapshot.pool.dispatchableNow`、`-reason`（单字符串）。

---

### P38-03 §5.1 容量口径：替换整表 + 限定句

**位置**：§5.1 表格整体 + 表后追加限定句。

**原文（整表）**：

```text
| 口径 | 定义 | 用途 |
|---|---|---|
| 资源槽位 | 每资源 `maxConcurrentRuns`（由 runtimeConfig/节点能力决定） | 单资源并发上限 |
| 池容量 | Σ 池成员资源槽位 × (1 - headroomRatio) | 池级并发上限 |
| Session 预留 | `capacity.reservedForSession` | 防止 Event 挤占交互会话（建议 ≥25%） |
| 训练/维护预留 | 资源维护窗口扣减 | 避免调度到维护中资源 |
| 配额 | 订阅 `quotas.maxConcurrent/maxRuns/period` | 业务上限 |
| 实际可用 | `min(池容量-运行中, 资源槽位-运行中, 配额剩余)` | 调度判定 |
```

**替换为**：

```text
| 口径 | 定义 | 用途 |
|---|---|---|
| 资源槽位 `slots` | 每资源 `maxConcurrentRuns`（注册/复证声明，心跳交叉校验；缺失 → `UNKNOWN`，不参与派发） | 单资源并发上限 |
| 资源全局运行 `activeRunsGlobal` | 该资源上**所有**池/会话的运行并发总数（**中心计数**，含 Event+Session；`AWAITING_REVIEW` 不计） | 资源槽位扣减（**权威**） |
| 资源会话预留 `sessionReserved` | 该资源上**尚未被会话占用**的预留槽位（remaining；多类预留求和后只扣一次） | 防 Event 挤占交互会话（建议 ≥25%） |
| 资源可用 `freeGlobal` | `max(0, slots - activeRunsGlobal - sessionReserved)` | 资源真实可用（`availableSlots` 取值） |
| 池逻辑上限 `poolLogicalMax` | `flt_pool.capacity.maxConcurrentRuns`（**不是**成员槽位总和） | 池级调度闸门（硬） |
| 池已用 `poolRunning` | 本池派发并占用槽位的运行数（不含 Session 线） | 池闸门已用量 |
| 池可派发 `dispatchableNow` | `floor(max(0, min(poolLogicalMax - poolRunning, Σ_{member⁺} freeGlobal⁺ × (1 - headroomRatio))))` | 池页主数字；调度输入（**快照，非预留**） |
| 成员理论槽位 `memberSlotsTheoretical` | `Σ_{member} slots`（**共享/理论**；不乘 headroom、不扣运行） | 规模展示；**不得**作为闸门 |
| 舰队（去重） | `fleetSlots` / `fleetRunning` / `fleetFree`，按 `resourceId` 去重；逐池 `queueDepth` | 全局视图；**跨池不可相加** |
| 配额 | 订阅 `quotas.maxConcurrent/maxRuns/period` | 业务上限（第三道闸门） |
| 实际可用 | `min(dispatchableNow, 配额剩余)`，且逐资源再取 `min(freeGlobal⁺)` | 调度判定 |
```

**并在表后（`- 中心侧维护 activeRuns 计数…` 之前）插入限定句**：

```text
> **容量口径限定（必须与上表同时生效）**：池容量只是该池的**逻辑上限/展示口径**；资源槽位是全局共享的，同一资源被多个池引用时不得重复计入全局可用容量；调度扣减以 `resource.globalActiveRuns`（经 `sessionReserved` 修正）为准；池页「成员可供并发」不得跨池相加，也不得当作全局容量。完整定义见 `b4-b7-b8/capacity-metric-definition.md`。
```

**并在 §5.2 目标表中把"容量利用率告警阈值"一行替换为**：

```text
| 池逻辑利用率告警阈值 | `poolRunning / poolLogicalMax > 80%` 持续 5min（**池级逻辑口径**，不得用于推断全局容量） | 池级 |
| 资源槽位告警阈值 | `freeGlobal = 0` 且 `member=true` 的资源数 ≥ 阈值 | 资源级 |
| 舰队可用性告警 | `fleetFree / fleetSlots < 10%` 持续 10min（**仅 L3 去重口径**） | 舰队级 |
```

> 依据：`capacity-metric-definition.md` §3/§5/§9；OQ-FLT-18。**注意**：旧"池容量 = Σ 成员槽位 × (1-headroom)"**作废**，不得保留为第二个容量字段。

---

### P38-04 §4.2 评分公式：`utilization` 改资源全局口径

**位置**：§4.2 代码块中 `utilization = ...` 一行。

**原文（锚点）**：

```text
utilization = activeRuns / maxConcurrentRuns
```

**替换为**：

```text
utilization = globalActiveRuns / slots        # 资源全局并发（含 Event+Session）；缺失/UNKNOWN 不参与评分
freeRatio   = max(0, slots - globalActiveRuns - sessionReserved) / slots   # 可选：更贴近可派发
```

> 依据：B4 §2（`activeRunsGlobal` 是扣减权威）；避免用"池内 activeRuns"评分而与容量闸门口径不一致。

---

## 5. 与 B4 / B7 / B8 的合并方式（不重复、不冲突）

| 外来契约 | 需要并入 2 个目标文件的内容 | 本文件处理 |
|---|---|---|
| `d5-pool-candidate-contract.md` | EP-INV-08～12、C1–C9、`CAND_*`、`dispatchDecision` v1.1 | **P37-01/P37-02/P38-01/P38-02**（全部并入） |
| `flt-read-apis-r09-r21.md` | R-09～R-21、R-03/R-05/S-04 补丁、`FLT_*` 错误码 | **P37-03/P37-04**（端点与错误码并入；端点细节仍以该文件为准） |
| `capacity-metric-definition.md`（B4） | 三层指标、EP-INV-13～15、`dispatchableNow`、§5.1 新表与限定句、告警分层 | **P37-01（+13～15）/P38-03/P38-04/P38-02（字段）**（并入） |
| `attestation-expiry-semantics.md`（B7） | `execution-pool` **§5 表**（`capacity.activeRuns`→`globalActiveRuns`）、**§8 失败矩阵**（证明过期拆安全/时效） | **不在本文件**；由 B7 的 P-B7-03/04 打补丁（不同 hunk，无冲突） |
| `trust-root-contract.md`（B8） | `execution-pool` **§4.4 门禁**（证书吊销/信任锚新鲜度）、§4.3 信任根校验、§6 三个 `SHR_*` 码、R-05 双人复核字段 | §4.3 已并入 **P37-03**；§6 码已并入 **P37-04b**；§4.4 由 **P-B8-07** 打补丁（不同 hunk）；R-05 字段由 B8 在 `flt-read-apis` 的补丁清单中给出（本文件不改 R-05 行） |

> **冲突检查结论**：2 个目标文件共 16 个 hunk，每个 hunk 只有一个补丁号；无两处改同一行的情况。若应用时发现行已被其它轮次改动 → **停手**，按内容重新定位，不要强行套用。

---

## 6. 应用后校验（回写完成即执行）

```bash
# 1) EP-INV 编号连续且 08～15 齐全
rg -n "EP-INV-0[1-9]|EP-INV-1[0-5]" .tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md

# 2) 不物化：目标契约不应再把成员当表
rg -n "pool_member|成员表" .tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md

# 3) R-09～R-21 齐全
rg -n "^\| R-(09|1[0-9]|2[01]) " .tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md

# 4) dispatchDecision 已升级且无 v1 残留
rg -n "dispatch-decision/v1" .tasks/review/EAAGP-004-v2/architect/scheduling-and-capacity.md

# 5) 容量旧口径已消失（期望 0 命中）
rg -n "Σ 池成员资源槽位|Σ 池成员.*headroom" .tasks/review/EAAGP-004-v2/architect/scheduling-and-capacity.md

# 6) 跨池不可相加限定句存在
rg -n "跨池不可相加|不得重复计入全局可用容量" .tasks/review/EAAGP-004-v2/architect/scheduling-and-capacity.md

# 7) C1–C9 与 CAND_* 对齐（应出现 CAND_ 且无 "D4 "）
rg -n "CAND_|^D4 " .tasks/review/EAAGP-004-v2/architect/scheduling-and-capacity.md

# 8) 既有端点补丁被引用
rg -n "R-03|R-05|S-04" .tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md
```

人工核对清单：

1. §2 表 15 条不变量无重复编号、无互相矛盾（尤其 EP-INV-05 与 EP-INV-13/14）。
2. §4.3 替换后**不再**出现"同一请求既提交又接收 nonce"的表述。
3. §6 表 R-01～R-21 连续、无重复；错误码表无重复键。
4. §4.1 旧 9 项在新 9 项中**都有落点**（对照 P38-01 映射表）。
5. §5.1 新表**只有一处**定义"池容量"（`poolLogicalMax`），无第二处 `Σ slots × (1-headroom)`。
6. 改动未涉及 `docs/architecture/*`、`docs/adr/*`、PD 文件、代码、Migration。

---

## 7. 回滚

- 补丁均为**纯文本替换**；回滚 = `git checkout --` 两个目标文件（若已提交则 `git revert`）。
- 应用前后各做一次 `git diff --stat` 与上述 8 条 `rg` 结果比对留证。
- 不做数据/Migration 变更，故无数据回滚需求。

---

## 8. NOT RUN / 未执行

- **未修改** `execution-pool-and-dsh-registration.md`、`scheduling-and-capacity.md`（本文件只是补丁文本）。
- 未执行 §6 校验命令（回写尚未发生）；未跑 E1/E2/E3；未做容量/调度实测。
- 未改 ADR、PD、Migration、生产代码；未 commit / push；未伪造 Human 确认。
- F-37/F-38 在 `execution-pool-owner-fix.md` §2 中的状态仍为 `待回写`，需 Manager 授权后由 Architect 执行。
