# P11-140/153 Attestation Health 字段契约（Session / Observability DTO）

- 状态：**实现与契约同 PR 提交（PR #145；待 A/C 消费与 QA/集成复核）**；140 原评估已 Done，本契约即 item 153 实施（A/C 2026-12-23 确认 153 并入 140）
- 日期：2026-12-23
- 基线：主线 `feat/eaagp001-ontology-skill` @ `0212af2`（P11 下一步计划：153 并入 140）；分支 `feat/p11-140-attestation-health-20261223`
- 主责：B 线（Session/Observability DTO + FLT attestation 口径对齐）
- 依据：
  - `docs/ops/p11-dto-field-map-20261215.md`（140 结论：attestation 只有 digest，无 state/expiry/valid → 真缺 P1）
  - `docs/ops/p11-ui-dto-consumption-20261215.md`（A/C 回传：OBS 详情只有 `attestationDigest`；建议 `node.attestation` 投影，复用 FLT 口径）
  - `docs/ops/p11-ui-b-acceptance-20261215.md`（attestation 健康字段列 B 线后续 P1；UI 未补前「未记录」不推断）
  - `docs/ops/p11-backend-smoke-fixtures-20261216.md` F7（过期 attestation 夹具）
  - `docs/ops/p11-next-160-140-plan-20261223.md` §2/§3（item 153 字段口径）
  - `governance/src/flt-dsh-resource.ts`（`computeAttestationState` / `fltPolicy` / `getDshResourceSnapshot` 权威事实）
  - `docs/contracts/session-observability.md`（OBS DTO 既有契约；本契约 additive 补充）
  - `.tasks/review/EAAGP-004-v2/architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md`（时效性过期 `now > expiresAt` → `EXPIRED_TIMELINESS`；安全失败 → `INVALID_SECURITY`）
- 实现证据：`docs/ops/p11-140-attestation-health-evidence-20261223.md`
- 边界（本卡不碰）：
  - **不改 UI 代码**（`console/**` 不改；A/C 后续消费本契约字段）；
  - **不部署、不碰生产**、不改开关/配置；不新增迁移；不改数据库表结构；
  - 不改 FLT 既有 DTO 既有字段语义（`GET /api/v1/market/dsh/resources` 的 `attestation.{state,digest,expiresAt,version,attestedAt}`、`health` 保持 canonical 枚举）；
  - 不改 E-02 签名 Manifest 正文（`manifest.resource` 仍只有 `resourceId/attestationDigest/runtimeVersion`，避免 `contentDigest`/签名变化）；
  - 不改 P11-139 证据；不改 `403`/`404`/`401` 错误码与判定路径；不改 `assignmentId`/`buildArtifactId`/failure reason/深链等其它 140 议题；
  - 不改变 `computeAttestationState` / `fltPolicy()` 既有实现（本契约仅在其结果上做 DTO 投影与等号边界 fail-closed 归一）。

## 1. 目标与结论

140 评估结论：Observability 详情只有 `node.attestationDigest`，无法区分「已登记但过期 / 安全失效 / 未知 / 缺失」，UI-B 目前只在 digest 为空时提示 `ATTESTATION_NOT_RECORDED`，非空但已过期的 digest 会漏判。A/C 确认 item 153 即 attestation health 字段实施，并与 140 合并。

本契约交付：

1. 新增嵌套对象 **`attestation`**：`{ state, expiresAt, valid }`，语义/空值/枚举/边界一次定清；
2. 在 **Session / Observability DTO** 暴露（见 §4），保留既有 `attestationDigest` 与既有字段；
3. 明确与 digest 的关系、当前资源证明 vs 会话 pin digest、缺失/过期/未知/吊销取值、向后兼容、错误码边界与回滚；
4. 测试覆盖 VALID/EXPIRING/EXPIRED/UNKNOWN/REVOKED、过期边界、缺字段回退、既有 DTO 不回归。

不在本契约范围：UI 消费/文案、lab/浏览器 E2E、生产验证、FLT canonical DTO 枚举改名、`attestation.attestedAt/version` 新字段、会话 pin digest 暴露、写接口/状态机。

## 2. 字段定义（嵌套 `attestation`）

### 2.1 对象形状

```json
"attestation": {
  "state": "VALID | EXPIRING | EXPIRED | UNKNOWN | REVOKED | null",
  "expiresAt": "2026-12-23T12:00:00.000Z | null",
  "valid": true
}
```

| 字段 | 类型 | 可空 | 语义（服务端权威） | 来源 |
|---|---|---|---|---|
| `state` | string enum | 是（无记录/记录不完整为 `null`） | attestation 当前健康状态；取值见 §2.2；**不由 UI 推断** | `flt_dsh_resource.attestation_state` + `attestation_expires_at` + `attestation_digest` + `registration_status`，经 `computeAttestationState(row, now, fltPolicy())` 与 §2.3 映射 |
| `expiresAt` | ISO-8601 UTC string | 是 | 当前资源证明登记到期时间（`Z` 结尾）；`state=null`（无记录）时为 `null`；仅原样回显，不代表有效 | `flt_dsh_resource.attestation_expires_at`（`toIso`），或 E-02 `getDshResourceSnapshot().attestationExpiresAt` |
| `valid` | boolean | 否（始终 bool） | attestation **当前**是否有效：`state` 为 `VALID` 或 `EXPIRING` 时为 `true`，其余（含 `state=null`）为 `false`；**不替代 `state`**，也不代表资源可接单/会话可创建 | 由 `state`/`expiresAt` 在服务端求值；不单独持久化 |

补充：

- 对象自身在父对象存在时**始终存在**（`node` 非空时 `node.attestation` 存在；`session.resource` 非空时 `session.resource.attestation` 存在）。`state=null` 表示无记录/记录不完整，不是省略字段。
- 父对象不存在：`node=null` 时无 `node.attestation`；`session.resource=null` 时无 `session.resource.attestation`（与既有 `NODE_BINDING_NOT_RECORDED` 等语义一致）。
- `expiresAt` 为 UTC ISO（`Date.prototype.toISOString()` 形态，毫秒 + `Z`）。不返回本地时区/相对时间/`remainingSeconds`。
- `valid=true` 必须同时满足签发状态有效且在有效期内；`expiresAt <= now` 一律 `valid=false`（见 §2.4 边界）。
- 查询时刻 `now` = 本次 HTTP 请求服务端时间；不缓存、不读取历史快照、不持久化 `attestation`。
- 不包含敏感字段：不返回节点公钥、证书指纹、挑战、签名、合规声明、错误详情、owner 等；仅 `state/expiresAt/valid` 三键。

### 2.2 `state` 枚举

| 值 | 含义 | `valid` | 典型来源 | UI 展示建议（仅展示映射，不推断） |
|---|---|---|---|---|
| `VALID` | 证明在有效期内且未进入续期窗口 | `true` | canonical `VALID` | 「有效」/`VALID` |
| `EXPIRING` | 仍在有效期内，但已进入 `renewAhead` 续期窗口（默认 7200s，可由 `FLT_ATTESTATION_RENEW_AHEAD_SECONDS` 配置） | `true` | canonical `EXPIRING` | 「即将过期」/`EXPIRING`（仍是有效证明） |
| `EXPIRED` | 已到时（时效性过期，无安全反证） | `false` | canonical `EXPIRED_TIMELINESS`，或等号边界归一 | 「已过期」/`EXPIRED` |
| `UNKNOWN` | 无法判定（库中 `attestation_state=UNKNOWN`，或状态不可识别/缺到期证据的防御分支） | `false` | canonical `UNKNOWN` / 非法值 | 「未知」/`UNKNOWN`，不得显示有效 |
| `REVOKED` | 证明因安全/吊销失效：`attestation_state=INVALID_SECURITY` 或资源 `registration_status=REVOKED` | `false` | canonical `INVALID_SECURITY`；或 `registration_status=REVOKED` 优先 | 「已吊销/安全失效」/`REVOKED` |
| `null` | 无记录或记录不完整（无 digest、无 expiry、expiry 不可解析） | `false` | canonical `MISSING` | 「未记录」；不得推断为 VALID/EXPIRING |

> `state` 的五个枚举值即 item-153 口径；FLT canonical 枚举（`MISSING`/`VALID`/`EXPIRING`/`EXPIRED_TIMELINESS`/`INVALID_SECURITY`/`UNKNOWN`）**不被改名或删除**，仅在 DTO 投影层映射。

### 2.3 canonical → item-153 映射与优先级（服务端唯一实现）

实现：`governance/src/delivery/attestation-health.ts`（`buildAttestationHealth` / `projectAttestationHealth` / `projectSnapshotAttestation`）。

优先级（命中即停）：

1. `registration_status == 'REVOKED'` → `state='REVOKED'`、`valid=false`（资源已吊销，证明不再视为有效；`expiresAt` 仍原样回显）。
2. canonical `INVALID_SECURITY` → `REVOKED`、`valid=false`。
3. canonical `UNKNOWN` → `UNKNOWN`、`valid=false`。
4. canonical `MISSING` → `state=null`、`expiresAt=null`、`valid=false`。
5. canonical `EXPIRED_TIMELINESS` → `EXPIRED`、`valid=false`。
6. canonical `EXPIRING`：`expiresAt <= now` → `EXPIRED`（fail-closed 边界）；否则 `EXPIRING`、`valid=true`。
7. canonical `VALID`：`expiresAt` 不可解析 → `UNKNOWN`；`expiresAt <= now` → `EXPIRED`；否则 `VALID`、`valid=true`。
8. 非法/未知 canonical → `UNKNOWN`、`valid=false`。

说明：

- `computeAttestationState` 是基础判定唯一入口；`fltPolicy()` 为其阈值来源。Observability 与 Session DTO 使用同一实现与同一 `now`/策略，不复制 TTL 规则。
- `registration_status='SUSPENDED'` **不映射为 `REVOKED`**：`attestation` 只表达证明健康，资源暂停/未注册由 `registrationStatus` 单独表达（可恢复，且不属于吊销）。`valid` 也不代表可接单/可建会话；会话门禁/资源门禁/Ready 语义不变。
- `PENDING` 等未注册状态不会自动变成 `REVOKED`；若证明记录本身缺失，则按 `null`；已有有效证明则按证明状态（由 UI 结合 `registrationStatus` 展示）。

### 2.4 过期边界（与既有口径对齐）

- canonical `computeAttestationState` 按 `now > expiresAt` 返回 `EXPIRED_TIMELINESS`；在 `now == expiresAt` 时仍返回 `EXPIRING`。
- 本 DTO 在 **`expiresAt <= now`** 时一律投影 `EXPIRED` / `valid=false`：与 `delivery/session-manifest.ts`（`expires <= now` → `SHR_ATTESTATION_EXPIRED`）及 `delivery/ready-evidence.ts`（`attestationExpiry <= now` 拒绝）的实际拒绝口径一致，避免 UI 在到期瞬间仍显示有效。
- 因此除「`now == expiresAt` 且 canonical=EXPIRING」这一点外，DTO `state` 与 `computeAttestationState` 逐值对应；该边界归一**不改** FLT 函数本身，也不改 FLT 既有 DTO。
- `renewAhead` 边界沿用 `computeAttestationState`：`expiresAt - now <= renewAhead` → `EXPIRING`；`renewAhead < expiresAt - now` → `VALID`。
- 消费方必须使用服务端 `state`/`valid`，不得自行用 `expiresAt` 或 digest 复算/推断。

## 3. 与 digest、会话 pin digest 的关系

| 字段 | 位置 | 语义 | 关系 |
|---|---|---|---|
| `attestationDigest`（既有） | Observability 详情 `node.attestationDigest`；Session Manifest 响应 `session.resource.attestationDigest`；Observability 列表 node 不新增该字段 | 当前 `flt_dsh_resource.attestation_digest` 原值（可为 `null`；Session snapshot 为空字符串时既有语义保持） | **仅证据摘要/标识**；非空**不代表**证明有效。判定以 `attestation.state`/`valid` 为准 |
| `attestation.state` / `valid` / `expiresAt`（新增） | 见 §4 | 当前 `flt_dsh_resource` 行的证明健康（按请求时刻求值） | 与 `attestationDigest` 同源（同一资源当前行）；`state=null` 通常对应 digest/expiry 缺失，但 `INVALID_SECURITY`/`REVOKED` 可能有 digest |
| 会话创建时 pin 的 `market_session.attestation_digest` | 不在本 DTO 暴露 | 会话创建/Manifest 签发时的摘要快照 | 与当前资源行可能不同；**本契约不表达会话 pin 证明**，不得将 `attestation` 解释为「会话签发时证明仍有效」；如需对照另开契约变更 |

- 对 UI-B/UI-A：`attestationDigest` 继续按既有方式展示（缺失显示「未记录」）；健康判定读取 `attestation.state`/`valid`。`digest` 为空且 `state=null` 时才显示「未记录」；`digest` 非空但 `state=EXPIRED/REVOKED/UNKNOWN` 时不得显示有效。
- 不新增 `attestation.digest` 字段（避免与既有 `attestationDigest` 重复）；不删除既有 `attestationDigest`。

## 4. DTO 落点（additive）

| DTO | 路径 | 新增 | 保留/不变 |
|---|---|---|---|
| Observability 详情 | `GET /api/v1/tenants/:tenantId/sessions/:sessionId` | `node.attestation = { state, expiresAt, valid }`；无记录时 `node.missing` 增加 `{ "field": "node.attestation", "reason": "ATTESTATION_NOT_RECORDED" }` | `node.attestationDigest`、`node.registrationStatus`、`node.runtime`、`node.assignment`、其余段与既有字段名/语义不变 |
| Observability 列表 | `GET /api/v1/tenants/:tenantId/sessions` | `items[].node.attestation = { state, expiresAt, valid }`（与详情同口径）；`node=null` 时仍为 `null` | 既有 `node.resourceId/nodeId/runtimeInstanceId`、`items[]` 其余字段与分页不变 |
| Session Manifest 响应 | `GET /api/v1/market/sessions/:sessionId/manifest` | `session.resource.attestation = { state, expiresAt, valid }`（仅响应快照） | `session.resource` 既有扁平 `attestationDigest`/`attestationState`/`attestationExpiresAt`/`registrationStatus`/`runtimeVersion`/`ownerUserId` 保留不变；**签名 Manifest 正文 `manifest.resource` 不新增字段** |
| Session 摘要 | `GET /api/v1/market/sessions`、`/api/v1/nodes/:nodeId/sessions` | 无 | 仍为会话摘要；不含资源/attestation；资源信息由 `/market/dsh/resources` 或 Manifest `session.resource` 提供 |
| FLT 资源目录 | `GET /api/v1/market/dsh/resources`、`/:resourceId`、`/:resourceId/attestation` | 无 | canonical `attestation.{digest,state,version,attestedAt,expiresAt}` / `health` / `registration` / 详情/筛选保持不变；**不套用 item-153 枚举**（既有 UI/测试依赖 canonical 值，如 `EXPIRED_TIMELINESS`/`INVALID_SECURITY`） |

### 4.1 与 FLT canonical 枚举的消费映射（A/C 参考）

UI-A/UI-B 若同时读 FLT 资源目录（canonical）与本契约 `attestation`（item-153），映射如下（仅展示/兼容映射，服务端不改 FLT 输出）：

| canonical（FLT DTO，既有） | item-153 `attestation.state` |
|---|---|
| `VALID` | `VALID` |
| `EXPIRING` | `EXPIRING` |
| `EXPIRED_TIMELINESS` | `EXPIRED` |
| `INVALID_SECURITY` | `REVOKED` |
| `UNKNOWN` | `UNKNOWN` |
| `MISSING` | `null` |

Session Manifest 响应 `session.resource` 同时含扁平 canonical 字段（`attestationState`）与嵌套 item-153 对象（`attestation`）；旧消费方读扁平字段仍可用，新消费方应优先读 `attestation`。

### 4.2 缺失/空值行为

- 无 `flt_dsh_resource` 绑定 → `node=null`（既有 `NODE_BINDING_NOT_RECORDED`）；不新增 `node.attestation` 缺失条目（`node` 已整体缺失）。
- 有绑定但无 digest / 无 expiry / expiry 不可解析 → `node.attestation = { state: null, expiresAt: null, valid: false }` + `missing: { field: "node.attestation", reason: "ATTESTATION_NOT_RECORDED" }`；HTTP 仍 200，不 500。
- Session Manifest 的 `session.resource` 存在但记录缺失 → `session.resource.attestation = { state: null, expiresAt: null, valid: false }`（无 `missing[]` 数组，沿用既有 Manifest 响应结构）；不伪造 VALID。
- 库中 `attestation_state='UNKNOWN'` → `state='UNKNOWN'`、`valid=false`；`expiresAt` 若已登记则原样回显（不得据此推断有效）。
- `state=null` 时 `expiresAt` 强制 `null`（即使库中残留到期值，也视为记录不完整）。
- 既有 `missing[]` 排序/去重规则不变；`node.attestation` 条目仅在有绑定且记录缺失时出现。

## 5. 权限、错误码与只读

- 认证/授权/租户隔离不变：无 token 401；跨租户/无权限 403；未知或他租户会话 404 `RESOURCE_NOT_FOUND`；node/service 调 Observability 的 human-only 403 等全部沿用 `session-observability.md` §7。
- 新增字段不改变任何错误码/HTTP 状态：attestation 过期/缺失/未知**不会**让只读 Observability 请求变成 403/404/500；它只影响 `attestation` 字段值与 `missing[]`。
- 只读性质不变：不写业务表、不触发 LOADING/状态机、不触发复证；`now` 仅用于计算返回值。
- 不泄露敏感信息：`attestation` 仅三键；不返回 `node_public_key`、`certificate_fingerprint`、挑战、签名、`compliance_claims`、错误详情或节点本地路径。

## 6. 向后兼容与回滚

### 6.1 兼容性

- **additive**：不删除、不改名、不改既有字段语义；旧 UI 忽略新增 `attestation` 时行为不变（UI-B 仍按 `attestationDigest` 显示 digest/未记录；UI-A 仍按 `session.resource` 既有字段展示）。
- 缺字段回退：旧 UI/未更新 UI 不读取 `attestation` 时仍显示「未记录」或不显示健康；不会因新增字段报错。UI 单测 mock 的既有 DTO 形状仍可通过。
- 新增 `missing[]` 条目仅在「有绑定且 attestation 记录缺失」时出现；对已有 `missing[]` 断言的测试/消费方需按契约读取（既有 F1 夹具应保证有效证明，避免误报）。
- 未更新消费方不得把 `attestationDigest` 非空当作有效；这是既有 UI 的已知缺口，由 A/C 后续消费本契约修复（B 线不改 UI）。
- 旧 UI/既有 FLT DTO 的 canonical 枚举保持；不要求 FLT 资源页改写。

### 6.2 回滚

- 纯代码/契约改动，**无数据库迁移、无数据回填、无开关**。
- 回滚方式：回退本 PR 提交（或 revert merge）；移除 `attestation` 字段与 `node.attestation` missing 条目后，既有 DTO 恢复原状；已持久化数据不受影响。
- 风险低；若 A/C 消费后发现字段语义需调整，按一次契约变更统一改（不碎片化加字段）。

## 7. 测试与验收

实现/测试文件：

- `governance/src/delivery/attestation-health.ts`：映射/投影实现。
- `governance/src/delivery/session-observability.ts`：列表/详情 `node.attestation`；`missing` reason。
- `governance/src/delivery/session-api.ts`：E-02 响应 `session.resource.attestation`。
- `governance/test/p11-140-153-attestation-projection.test.mjs`：纯函数单测（枚举/映射/边界/缺失/快照）。
- `governance/test/p11-140-153-attestation-health.test.mjs`：真实 embedded-postgres + 真实 Fastify HTTP（VALID/EXPIRING/EXPIRED/UNKNOWN/REVOKED/缺失/列表/401-403-404）。
- `governance/test/session-observability.test.mjs`：既有回归 + 新字段断言（OBS F1 夹具补有效证明）。
- `governance/test/deliv-session-e2.test.mjs`：E-02 真实 HTTP 断言 `session.resource.attestation`，并断言签名正文不变。

验收点：

| # | 场景 | 期望 |
|---|---|---|
| 1 | VALID | `state=VALID`、`valid=true`、`expiresAt` ISO 未来；digest 保留 |
| 2 | EXPIRING（续期窗口内） | `state=EXPIRING`、`valid=true` |
| 3 | EXPIRED（含 F7 过期夹具） | `state=EXPIRED`、`valid=false`；不得显示 VALID |
| 4 | UNKNOWN | `state=UNKNOWN`、`valid=false`；不推断 VALID |
| 5 | REVOKED（INVALID_SECURITY / registration REVOKED） | `state=REVOKED`、`valid=false` |
| 6 | 缺失（无 digest / 无 expiry） | `state=null`、`expiresAt=null`、`valid=false` + `ATTESTATION_NOT_RECORDED`；HTTP 200 |
| 7 | 过期边界 | `now == expiresAt` → `EXPIRED`；`expiresAt-1ms` → `EXPIRING`；`expiresAt+1ms` → `EXPIRED`；renewAhead 边界 |
| 8 | 既有 DTO 不回归 | `session-observability.test.mjs` 27/27；`deliv-session-e2.test.mjs` 10/10；`npm run build` 通过 |
| 9 | 兼容/错误码 | 401/403/404 与错误码不变；旧 UI 字段仍在；签名 Manifest 正文不变 |
| 10 | UI 缺字段回退 | 旧 UI 忽略 `attestation` 仍「未记录」；不修改 UI 代码 |

实际执行结果/证据见 `docs/ops/p11-140-attestation-health-evidence-20261223.md`。

## 8. 未覆盖 / 限制

- **NOT RUN**：A/C UI-B/UI-A 对新字段的实际消费与浏览器 E2E；lab/integration 真实环境 smoke；生产验证；139 证据更新；`npm run test:ui` / 浏览器专项。
- 本契约不暴露 `attestation.attestedAt` / `attestation.version` / 证明历史；A/C 140 建议中的 `attestedAt/version` 未纳入（最小必要；如产品需展示另开契约变更）。
- 不暴露 `market_session.attestation_digest`（会话 pin digest）；如需对照当前资源证明与 pin 证明，另开契约变更。
- 不改变 FLT 资源目录 canonical 枚举；两套枚举并存由本契约 §4.1 映射说明，A/C 消费时注意来源。
- `SUSPENDED` 不在 `attestation.state` 中表达为 `REVOKED`；整体可用性仍需结合 `registrationStatus`、会话状态与 `skillLoad`/`loadReport`。
- 等号边界归一是本 DTO 层的 fail-closed 规则，不是 FLT `computeAttestationState` 的改动；若后续统一 FLT 边界语义，需另立跨模块变更。
- 列表 DTO 只新增 `node.attestation`；不新增 `items[].node.attestationDigest`/`registrationStatus`（保持列表摘要最小化）。

## 9. 变更记录

| 日期 | 变更 | 影响 |
|---|---|---|
| 2026-12-23 | 初版：P11-140/153 合并；新增 `attestation` 嵌套对象（Session/Observability DTO）与契约/测试/证据 | additive；不改 UI/不部署/无迁移；FLT canonical DTO 与签名 Manifest 正文不变 |
