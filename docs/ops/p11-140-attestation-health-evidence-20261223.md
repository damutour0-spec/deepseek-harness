# P11-140/153 Attestation Health 契约与实现证据（B 线，2026-12-23）

- 任务：**P11-140/153 attestation health 字段契约 + 实现**（140 原评估 Done；A/C 2026-12-23 确认 item 153 = attestation health 字段实施并同意 **153 并入 140**；本 PR 即 153 实施）
- 分支：`feat/p11-140-attestation-health-20261223`；基线主线 `feat/eaagp001-ontology-skill` @ `0212af2`
- PR：**#145** — https://github.com/damutour0-spec/deepseek-harness/pull/145（标题注明「140/153 attestation health」；不 force、不推主线）
- 工作树：`E:\work\deepseek harness\.wt-p11-140-attestation`（仓库根下独立 worktree，避开 `.tmp` ACL 问题）
- 契约：`docs/contracts/p11-140-153-attestation-health.md`（含字段表/枚举/可空/边界/兼容/回滚）；同时 additive 更新 `docs/contracts/session-observability.md`、`docs/ops/p11-dto-field-map-20261215.md`
- 状态：**实现 + 定向测试/构建完成，待 PR 复核与 A/C 消费**；不部署、不碰生产、不改开关、不修改 UI 代码、不改 P11-139 证据；无数据库迁移
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；embedded-postgres `PostgreSQL 18.4`（动态端口、独立数据目录、全量迁移）；真实 Fastify HTTP（`app.inject` / 真实监听 E2）

## 1. 交付内容

### 1.1 新增

| 文件 | 作用 |
|---|---|
| `governance/src/delivery/attestation-health.ts` | attestation health 投影实现：`buildAttestationHealth`（原始 `flt_dsh_resource` 行）、`projectAttestationHealth`（canonical→item-153 映射/边界）、`projectSnapshotAttestation`（E-02 `session.resource`）；复用 `computeAttestationState` + `fltPolicy()` |
| `governance/test/p11-140-153-attestation-projection.test.mjs` | 纯函数单测（9 例）：枚举映射、VALID/EXPIRING/EXPIRED/UNKNOWN/REVOKED、缺失、等号/±1ms/renewAhead 边界、快照投影、`SUSPENDED` 独立语义 |
| `governance/test/p11-140-153-attestation-health.test.mjs` | 真实 embedded-postgres + 真实 HTTP（8 例）：Observability 详情/列表各状态、缺失回退、`missing[]`、401/403/404、node=null |
| `docs/contracts/p11-140-153-attestation-health.md` | 140/153 字段契约（字段/枚举/来源/空值/边界/兼容/回滚/未覆盖） |
| 本文件 | 实现与测试证据、未覆盖项 |

### 1.2 修改（B 线）

| 文件 | 变化 |
|---|---|
| `governance/src/delivery/session-observability.ts` | 详情 `node` 新增 `attestation={state,expiresAt,valid}`（保留 `attestationDigest`）；列表 `items[].node.attestation` 同口径（保留既有 node 三字段）；`loadNode` 增选 `attestation_state/attestation_expires_at`；列表 SQL 增选 `fdr.registration_status/attestation_digest/attestation_state/attestation_expires_at`；`OBSERVABILITY_REASONS.ATTESTATION_NOT_RECORDED`；无记录时 `missing` 追加 `node.attestation` |
| `governance/src/delivery/session-api.ts` | E-02 Manifest 响应 `session.resource` 增 `attestation={state,expiresAt,valid}`（仅响应快照）；既有扁平 `attestationState/attestationExpiresAt/attestationDigest` 保留；签名正文 `manifest.resource` 不变 |
| `governance/test/session-observability.test.mjs` | F1 夹具 `flt_dsh_resource` 补 `attestation_state=VALID/attested_at/attestation_expires_at`；断言列表/详情新字段、`attestationDigest` 保留、既有 `missing=[]` 不回归 |
| `governance/test/deliv-session-e2.test.mjs` | E-02 真实 HTTP 断言 `session.resource.attestation`（VALID/EXPIRING、valid=true、expiresAt、digest 保留、扁平字段保留）及签名正文 `manifest.resource` 不含 `attestation` |
| `docs/contracts/session-observability.md` | additive 登记：§3.1/§4.1 `attestation`、新增 §4.1.3、§6.3 `ATTESTATION_NOT_RECORDED`、§11 一致性、变更记录 |
| `docs/ops/p11-dto-field-map-20261215.md` | 2026-12-23 更新说明 + §5 140/153 合并与字段映射/落点/边界 |
| `docs/ops/README.md` | 登记本证据 |

**未改**（边界核对）：`console/**`（UI 代码/UI 测试 0 改动）；`governance/src/flt-dsh-resource.ts`（`computeAttestationState`/`fltPolicy()`/既有 FLT DTO 未改）；`governance/src/delivery/session-manifest.ts`（签名 Manifest 正文字段未改）；`governance/db/**`（无迁移）；P11-139 证据；运行时开关/配置/生产环境。

### 1.3 字段口径摘要（详见契约）

- 嵌套对象：`attestation = { state, expiresAt, valid }`；`state` ∈ `VALID`/`EXPIRING`/`EXPIRED`/`UNKNOWN`/`REVOKED`/`null`；`expiresAt` ISO-8601 UTC/`null`；`valid` bool（`VALID|EXPIRING` 为 true，其余含 `null` 为 false；不替代 `state`，也不替代 `registrationStatus`/会话门禁）。
- 来源：查询时 `flt_dsh_resource` 当前行（与既有 `attestationDigest` 同源），非会话创建时 pin 的 `market_session.attestation_digest`；`state` 复用 `computeAttestationState` + `fltPolicy()`。
- 映射：canonical `VALID→VALID`、`EXPIRING→EXPIRING`、`EXPIRED_TIMELINESS→EXPIRED`、`INVALID_SECURITY→REVOKED`、`UNKNOWN→UNKNOWN`、`MISSING→null`；`registration_status=REVOKED` 优先 → `REVOKED`；`SUSPENDED` 不映射为 `REVOKED`（由 `registrationStatus` 单独表达）。
- 缺失：无 digest/无 expiry/不可解析 → `state=null`、`expiresAt=null`、`valid=false`；OBS `missing` 追加 `node.attestation` / `ATTESTATION_NOT_RECORDED`；HTTP 仍 200。
- 过期边界：`expiresAt <= now` → `EXPIRED`/`valid=false`（与 session-manifest/ready-evidence 的 `expires <= now` 拒绝一致）；除等号点外与 `computeAttestationState` 逐值一致；不改 FLT 函数。
- DTO 落点：OBS 详情/列表 `node.attestation`；E-02 响应 `session.resource.attestation`；`/market/sessions` 摘要、FLT `/market/dsh/resources`、签名 Manifest 正文不变。
- 错误码：401/403/404 与 `AUTHENTICATION_REQUIRED`/`AUTHZ_DENIED`/`RESOURCE_NOT_FOUND`/`HUMAN_ONLY` 等不变；attestation 状态不参与只读接口拒绝。
- 敏感信息：`attestation` 仅 `state/expiresAt/valid` 三键；不返回公钥/证书指纹/挑战/签名/合规声明/节点本地路径。

## 2. 实际执行的测试与结果

### 2.1 构建

| 命令 | 结果 |
|---|---|
| `cd governance && npm run build`（`tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs`） | **PASS**（tsc 0 错；复制 2 个 ERP asset） |
| `cd console && npm run build`（`node scripts/build.mjs`，未改 UI，验证既有构建） | **PASS**（vite 构建完成；仅既有 chunk size 提示） |

### 2.2 新增定向测试

| 命令（`cd governance`，`node --import tsx --test ...`） | 结果 |
|---|---|
| `test/p11-140-153-attestation-projection.test.mjs` | **9/9 PASS**（纯函数，~0.5s） |
| `test/p11-140-153-attestation-health.test.mjs` | **8/8 PASS**（embedded-postgres 18.4 + 全量迁移 + 真实 Fastify HTTP，约 22–28s） |

新增测试覆盖点：

- 投影单测：五值枚举 + `null`；VALID/EXPIRING/EXPIRED/UNKNOWN/REVOKED（`INVALID_SECURITY` + registration `REVOKED`）；`SUSPENDED` 不冒充 `REVOKED`；无记录/缺 expiry → `{state:null, expiresAt:null, valid:false}`；等号边界 `now == expiresAt → EXPIRED`、`+1ms → EXPIRING`、`-1ms → EXPIRED`、`renewAhead` 7200s/7200s+1ms 边界；`expiresAt` UTC ISO；`projectSnapshotAttestation` 同口径与缺失；非法 canonical/缺 expiry fail-closed（不产生 VALID）。
- 真实 HTTP：`node.attestation` 仅三键；VALID `valid=true`；EXPIRING `valid=true`；EXPIRED `valid=false` 且 digest 仍非空（证明 digest 非空不代表有效）；UNKNOWN `valid=false`；REVOKED（`INVALID_SECURITY` 与 `registration_status=REVOKED`）`valid=false`；SUSPENDED 保持 attestation 独立；缺失（无 digest / 有 digest 但无 expiry）→ `state=null/expiresAt=null/valid=false` + `missing[{field:'node.attestation', reason:'ATTESTATION_NOT_RECORDED'}]`；列表 `items[].node.attestation` 与详情同口径且既有 node 三字段保留；`node=null` 时无 `node.attestation` 缺失条目；401/403/404 与错误码不变。
- 既有 DTO：`session-observability.test.mjs` 断言 `node.attestationDigest`、`registrationStatus`、`runtime`、`assignment`、`missing=[]`（F1 夹具）不回归。

### 2.3 必要回归（定向文件）

| 命令（`cd governance`，`node --import tsx --test ...`） | 结果 |
|---|---|
| `test/session-observability.test.mjs` | **27/27 PASS**（embedded-postgres；约 35s；含新增字段断言与 OBS-9 全矩阵） |
| `test/deliv-session-e2.test.mjs` | **10/10 PASS**（embedded-postgres + 真实监听 HTTP + node-agent 协议；约 26s；含 E-02 `session.resource.attestation` 断言） |
| `test/flt-dsh-resource.test.mjs test/deliv-session-manifest.test.mjs test/deliv-lease-ready.test.mjs test/b-1-node-session-discovery.test.mjs test/deliv-node-agent-protocol.test.mjs test/deliv-session-owner-authz.test.mjs`（`--test-concurrency=1`） | **51/51 PASS**（约 25s，第二次运行；见下方备注） |
| `test/flt-dsh-resource.test.mjs`（单独） | **11/11 PASS**（约 39s） |

> 备注（如实记录）：上述 6 文件批次**第一次**并发运行时 50/51，唯一失败为既有 `flt-dsh-resource.test.mjs` 的 `E2-SUSPEND`（`resource-access-events` 查询暂未返回事件；非本次改动文件/字段）；随后该文件单独重跑 **11/11 PASS**，6 文件批次再次运行 **51/51 PASS**。判断为既有测试在该并发环境下的偶发时序问题，与本 PR 改动无关；不据此声称全量 `npm test` 通过。

### 2.4 UI 兼容（未改 UI 代码）

| 命令（`cd console`） | 结果 |
|---|---|
| `node node_modules/vitest/vitest.mjs run src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/__tests__/delivery-sessions.test.tsx` | **41/41 PASS**（UI-B 20 + UI-A 21；未改 UI 代码，验证既有 UI-B/140 映射与「未记录」回退不回归） |
| `npm run build` | **PASS**（见 §2.1） |

> 说明：console 单测使用 mock DTO；本 PR 未改 UI；旧 UI 忽略新 `attestation` 字段时仍按既有 `attestationDigest`/`session.resource` 展示（缺字段仍「未记录」，不推断）。A/C 后续消费新字段的 UI 测试/浏览器 E2E 由 A/C 执行。

### 2.5 未执行（NOT RUN / 未覆盖）

| 项 | 状态 |
|---|---|
| `cd governance && npm test`（全部测试文件） | **NOT RUN**（本次只跑与改动直接相关的定向文件 + 构建；见 §2.3 偶发备注；完整全量留给 CI/集成窗口） |
| 根 `npm run test:core` / `npm run test:ui` | **NOT RUN**（core 含全量 governance + node-agent + runtime/mtls；`test:ui` 为浏览器专项） |
| `governance` `test:runtime` / `test:mtls` | **NOT RUN**（本次无运行时/节点/mTLS 代码变更） |
| A/C UI-B/UI-A 消费新字段后的 UI 测试与浏览器 E2E | **NOT RUN**（A/C 后续；B 线不改 UI） |
| P11-139 lab/integration 真实环境 smoke（含 F7 过期夹具） | **NOT RUN**（本次无环境凭据；F7 期望见 `docs/ops/p11-backend-smoke-fixtures-20261216.md`，本契约/测试用本地夹具覆盖过期场景） |
| 生产部署/生产验证/开关变更 | **未做**（不部署、不碰生产、不改开关） |
| Session E-02 `session.resource.attestation` 的非 VALID 状态真实 HTTP | **NOT RUN**（E-02 节点路径在资源过期/吊销时由门禁先拒绝；非 VALID 映射由投影单测覆盖；Observability HTTP 覆盖全部状态） |

## 3. 140/153 验收对照

| 要求（A/C 2026-12-23 / 计划） | 交付 | 验证 |
|---|---|---|
| Session/Observability DTO 新增嵌套 `attestation`：`state` 五值可空、`expiresAt`、`valid` | OBS 详情/列表 `node.attestation`；E-02 `session.resource.attestation` | §2.2/§2.3/§2.4 |
| 保留既有 `attestationDigest`；写清与 digest 关系 | 保留 `node.attestationDigest`、`session.resource.attestationDigest`；契约 §3 明确 digest 非空≠有效、当前资源 vs 会话 pin digest | `session-observability.test.mjs`、`deliv-session-e2.test.mjs` |
| 缺失/过期/未知/吊销取值 | 缺失 `null` + `ATTESTATION_NOT_RECORDED`；过期 `EXPIRED`/valid=false；未知 `UNKNOWN`；吊销 `REVOKED`（INVALID_SECURITY/registration REVOKED）；契约 §2.2–§2.4/§4.2 | 投影 9/9 + HTTP 8/8 |
| 过期边界 | 投影单测：等号/±1ms/renewAhead 边界；契约 §2.4 | `p11-140-153-attestation-projection.test.mjs` |
| 缺字段回退（UI 仍「未记录」不推断；后端不破坏既有 DTO/测试） | 旧 UI 字段保留、新增字段 additive；`state=null` 时 UI 可显示未记录；未改 UI 代码 | `session-observability.test.mjs` 27/27、console 41/41 |
| 真实 HTTP/测试含字段 | embedded-postgres + 真实 Fastify HTTP（Observability 详情/列表）；E-02 真实 HTTP（`deliv-session-e2`） | §2.2/§2.3 |
| 403/404 错误码不变 | 401/403/404 与错误码有 HTTP 断言；未改授权/错误路径 | `p11-140-153-attestation-health.test.mjs`、`session-observability.test.mjs` |
| 不修改 UI 代码；不部署/不碰生产 | `console/**` 无改动；无部署/生产/开关操作 | `git diff --stat` / 边界核对 |
| 契约/证据路径 | `docs/contracts/p11-140-153-attestation-health.md`；`docs/ops/p11-140-attestation-health-evidence-20261223.md`；更新 `p11-dto-field-map` | 文件在 PR |
| PR 注明 140/153 | PR 标题/描述注明「140/153 attestation health」 | PR |

## 4. 残差/风险与后续

1. **两套枚举并存**：FLT 资源目录保持 canonical（`EXPIRED_TIMELINESS`/`INVALID_SECURITY`/`MISSING`），Session/Observability 新 `attestation` 使用 item-153 枚举（`EXPIRED`/`REVOKED`/`null`）。契约 §4.1 已给映射；A/C 消费时需按字段来源区分，避免把 canonical 值直接当 item-153 值。
2. **会话 pin digest 未暴露**：`attestation` 表达当前资源证明，不表达会话创建时 pin 的 `market_session.attestation_digest`；两者可能不同。若产品需要对照，另开契约变更。
3. **`SUSPENDED` 语义**：不在 `attestation.state` 中映射为 `REVOKED`；整体可用性仍须结合 `registrationStatus`、会话状态、`skillLoad`/`loadReport`。A/C 若要求 `SUSPENDED` 也显示为不可用健康态，需契约变更（会改变本契约已写明的映射）。
4. **等号边界归一**：DTO 层 `expiresAt <= now → EXPIRED`，与 FLT `computeAttestationState` 的严格 `>` 在等号点不同；未改 FLT 函数/既有 DTO。若后续统一 FLT 边界，另立跨模块变更。
5. **列表只加 `node.attestation`**：未加 `items[].node.attestationDigest`/`registrationStatus`（保持列表摘要最小）；若 UI-B 列表需展示 digest/注册状态，另开 additive 变更或读详情。
6. **未执行项**：见 §2.5；尤其全量 `npm test`/`test:core`/lab E2E/浏览器 E2E 未跑，不称生产验收/全量通过。
7. **PR 未合并前**：A/C 消费需等待本 PR 合入（或使用分支构建）；不改变 P11 准入/139 结论。

## 5. 回滚

- 纯代码/契约/测试/文档改动；**无迁移、无数据回填、无开关、无生产写操作**。
- 回滚：revert 本 PR（或回退分支提交）；移除 `attestation` 字段与 `node.attestation` missing 条目后，既有 DTO/行为恢复原状；已持久化数据不受影响。
- 若 A/C 已消费后需调整字段语义，按一次契约变更统一修改，不碎片化增删字段。

## 6. 复现命令（`cd governance`，PowerShell）

```powershell
npm run build
node --import tsx --test test/p11-140-153-attestation-projection.test.mjs
node --import tsx --test test/p11-140-153-attestation-health.test.mjs
node --import tsx --test test/session-observability.test.mjs
node --import tsx --test test/deliv-session-e2.test.mjs
node --import tsx --test --test-concurrency=1 test/flt-dsh-resource.test.mjs test/deliv-session-manifest.test.mjs test/deliv-lease-ready.test.mjs test/b-1-node-session-discovery.test.mjs test/deliv-node-agent-protocol.test.mjs test/deliv-session-owner-authz.test.mjs
```

```powershell
cd ..\console
node node_modules/vitest/vitest.mjs run src/components/platform/__tests__/session-observability-page.test.tsx src/components/platform/__tests__/delivery-sessions.test.tsx
npm run build
```
