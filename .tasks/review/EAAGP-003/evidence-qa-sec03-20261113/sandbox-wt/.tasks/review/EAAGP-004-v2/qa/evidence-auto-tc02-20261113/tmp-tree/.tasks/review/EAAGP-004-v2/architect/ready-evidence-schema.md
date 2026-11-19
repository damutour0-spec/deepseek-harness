# Ready 证据 Schema 与校验契约

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `DD-28`/`DD-29`/`DD-31`、`M-03`；[session-resource-delivery.md](../session-resource-delivery.md) §8/§9；[design-handoff.md](../design-handoff.md) §10.3/§10.4
- 上游事实：`governance/src/release-signing.ts`（Ed25519 签名格式）、`node-agent/node-agent.mjs` L180–210（`plugin:mfg/permission-pep/activated` 激活证据等待）、`governance/src/dsh-sdk-adapter.ts` L184–200（同样的激活证据校验）、`governance/src/fleet-v1.ts`（TaskRun 状态机）
- 效力：`proposed` 契约；Ready 是**证据**不是信任，EAAGP 校验通过后才激活 Lease。

## 1. 原则

1. **Ready 是证据，不是信任**（DD-28）：DSH 必须回传可验证的装载证据，EAAGP 校验后才激活 SessionLease。
2. **签名 + 摘要 + 绑定**：证据必须绑定 `sessionId + sessionManifestDigest + resourceId + lease.nonce`，由资源身份密钥签名。
3. **逐项如实**：强制项必须 `LOADED` 且 digest 匹配；可选失败必须显式 `DEGRADED`，禁止静默。
4. **不部分启动**：强制项失败 → 不 Ready、不激活 Lease；不允许"先启动后补装"。
5. **可审计**：证据保留（哈希为主、敏感原文不落库），失败原因可回查。

## 2. Schema（`eaagp.ready-evidence/v1`）

```json
{
  "schemaVersion": "eaagp.ready-evidence/v1",
  "readyEvidenceId": "rev.<ulid>",
  "sessionId": "ses.<ulid>",
  "sessionManifestId": "sman.<ulid>",
  "sessionManifestDigest": "sha256:...",
  "lease": { "leaseId": "lease.<ulid>", "nonce": "b64url-16-bytes", "sequence": 1 },
  "tenantId": "tenant-a",
  "resource": {
    "resourceId": "dshres.tenant-a.node-01.dsh-01",
    "attestationDigest": "sha256:...",
    "certificateFingerprint": "sha256:...",
    "nodeKeyId": "key.<sha256(pubkey).slice(0,16)>"
  },
  "loaded": [
    { "type": "ROLE",   "ref": "role.quality-analysis", "version": "1.2", "digest": "sha256:...", "status": "LOADED", "loadedAt": "2026-11-11T06:00:30Z" },
    { "type": "SKILL",  "ref": "skill.quality.anomaly-analysis", "version": "1.4.0", "digest": "sha256:...", "contentDigest": "sha256:...", "status": "LOADED", "loadedAt": "2026-11-11T06:00:31Z" },
    { "type": "TOOL",   "ref": "tool.mes.read_workorder", "version": "2.1.0", "digest": "sha256:...", "runtimeToolName": "mcp__mes__read_workorder", "executionMode": "CONNECTOR", "status": "LOADED", "loadedAt": "2026-11-11T06:00:32Z" },
    { "type": "RUNTIME","ref": "runtime.config.quality", "version": "1", "digest": "sha256:...", "status": "LOADED", "loadedAt": "2026-11-11T06:00:33Z" },
    { "type": "KB",     "ref": "kb.qms.sop", "version": "connector.qms@2.0.0", "digest": "sha256:...", "status": "FAILED", "errorCode": "KB_CONNECTOR_UNAVAILABLE", "mandatory": false }
  ],
  "connectors": [
    { "ref": "connector.qms", "type": "KB", "status": "CONNECTED", "version": "2.0.0", "endpointScope": "qms.internal" },
    { "ref": "connector.mes", "type": "TOOL", "status": "CONNECTED", "version": "2.1.0", "mcpServerVersion": "2.1.0" }
  ],
  "pep": {
    "policyVersion": "pol_20261101",
    "toolGrantVerifierVersion": "1.0.0",
    "enforcementPoints": ["LOCAL_PEP", "GATEWAY_PEP"],
    "sessionOverlayVersion": "1.0.0",
    "evidenceRef": "sha256:...",
    "guardInstalled": true
  },
  "runtimeConfigApplied": { "applied": true, "digest": "sha256:...", "appliedAt": "2026-11-11T06:00:33Z" },
  "executorVersions": {
    "dsh": "0.2.1-rc.3",
    "nodeAgent": "1.8.0",
    "toolExecutors": { "LOCAL": "1.2.0", "MCP_CONNECTOR": "2.1.0" },
    "mcpServers": { "mes": "2.1.0", "qms": "2.0.0" }
  },
  "clockSkewMs": 12,
  "degraded": [
    { "type": "KB", "ref": "kb.qms.sop", "reason": "optional", "impact": "检索不可用，降级为无 KB" }
  ],
  "result": "READY | DEGRADED | FAILED",
  "startedAt": "2026-11-11T06:00:25Z",
  "completedAt": "2026-11-11T06:00:35Z",
  "error": null,
  "signature": {
    "alg": "ed25519",
    "keyId": "key.<sha256(resourcePublicKey).slice(0,16)>",
    "purpose": "ready-evidence",
    "signedAt": "2026-11-11T06:00:35Z",
    "value": "<base64url>"
  }
}
```

**字段规则**

| 字段 | 规则 |
|---|---|
| `sessionManifestDigest` | 必须等于 EAAGP 签发记录中的 digest；不一致直接拒绝 |
| `lease.nonce` | 必须等于本次 Ready 对应的 SessionManifest/Lease nonce；单次使用 |
| `lease.sequence` | 必须等于当前有效 Lease sequence（防止拿旧 Lease 通过新会话） |
| `loaded[]` | 必须覆盖 Manifest 中**全部 mandatory=true** 的 entry；`digest`/`version`/`ref` 完全匹配 |
| `loaded[].status` | `LOADED | FAILED | SKIPPED`；`SKIPPED` 仅允许 mandatory=false 且必须进 `degraded` |
| `connectors[]` | 所有 delivery=CONNECTOR/REFERENCE 的必需 connector 必须 `CONNECTED` |
| `pep.guardInstalled` | 必须是 `true`；否则不 Ready（本地 PEP 是强制安全边界） |
| `runtimeConfigApplied.applied` | 必须 `true`（DD-25 强制） |
| `result` | 全部强制项 LOADED 且无 mandatory 失败 → `READY` 或 `DEGRADED`；否则 `FAILED` |
| `degraded[]` | 每个可选失败必须显式列出（DD-31：可选降级需显式记录） |
| `signature` | 资源身份密钥，purpose=`ready-evidence`；EAAGP 用该 resource 的受信公钥验签 |
| `clockSkewMs` | 绝对值 > 60000 时可拒绝激活（`READY_CLOCK_SKEW`） |

## 3. 装载状态机（Session）

```mermaid
stateDiagram-v2
  [*] --> SESSION_CREATING: POST /sessions
  SESSION_CREATING --> MANIFEST_READY: 解析版本/依赖/权限 + 签发 Manifest+Lease(ISSUED)
  MANIFEST_READY --> LOADING: DSH 获取 Manifest 并验签
  LOADING --> READY: Ready 证据校验通过 + Lease ACTIVE
  LOADING --> DEGRADED_READY: 强制项通过 + 可选失败已显式记录 + Lease ACTIVE
  LOADING --> LOAD_FAILED: 强制项失败/验签失败/超时
  READY --> ACTIVE: 首个消息/工具调用
  DEGRADED_READY --> ACTIVE
  ACTIVE --> TERMINATION_REQUESTED: 撤销/停用/到期/人工
  ACTIVE --> OFFLINE_HALTED: Lease 过期且无法续租
  TERMINATION_REQUESTED --> TERMINATING: 到达安全点
  TERMINATING --> TERMINATED
  LOAD_FAILED --> [*]
  TERMINATED --> [*]
  OFFLINE_HALTED --> TERMINATED: 恢复后补记终止
```

- `DEGRADED_READY` 是否允许进入 ACTIVE：**建议允许**（只要强制项通过、可选降级显式），但 `DD-31` 为 PENDING，最终由 Human 决定；若不允许，则 `DEGRADED_READY → LOAD_FAILED`。
- `LOAD_FAILED` 可重试：重试必须重新获取 Manifest（新 nonce）或复用未过期 Manifest 但换 nonce；重试上限与超时见 OQ-43。

## 4. API

| # | 方法/路径 | 用途 | Action（提案） | 认证 |
|---|---|---|---|---|
| E-01 | `POST /api/v1/market/sessions` | 创建会话（返回 sessionId、resolvedVersion、manifest 引用） | `mkt.session.create` | SSO/资源门禁 |
| E-02 | `GET /api/v1/market/sessions/{sessionId}/manifest` | 获取签名 SessionManifest | `mkt.session.read` | resource 身份 |
| E-03 | `POST /api/v1/market/sessions/{sessionId}/ready` | 上报 Ready 证据 | `mkt.session.ready` | resource 身份 |
| E-04 | `POST /api/v1/market/sessions/{sessionId}/heartbeat` | 续租/健康/证据补传 | `mkt.session.heartbeat` | resource 身份 |
| E-05 | `POST /api/v1/market/sessions/{sessionId}/terminate` | 终止（撤销/停用/人工） | `mkt.session.terminate` | SSO/系统 |
| E-06 | `GET /api/v1/market/sessions/{sessionId}` | 会话状态/证据摘要（管理面） | `mkt.session.read` | SSO |

**E-03 请求**：body 即 Ready 证据；`Idempotency-Key` 建议用 `(sessionId, manifestDigest, nonce)`；重复提交幂等返回首次结果。
**E-03 响应**：200 `{status:"READY"|"DEGRADED_READY", lease:{...ACTIVE...}, leaseToken}`；失败 409/422 带 `error.code` 与逐项失败清单。

**错误码**

| 代码 | HTTP | 含义 |
|---|---|---|
| `READY_SIGNATURE_INVALID` | 422 | 签名/公钥/用途不符 |
| `READY_MANIFEST_MISMATCH` | 409 | manifestDigest 不符 |
| `READY_NONCE_INVALID` | 409 | nonce 不符/已用/过期 |
| `READY_LEASE_SEQUENCE_MISMATCH` | 409 | 拿旧 Lease 上报 |
| `READY_MANDATORY_MISSING` | 422 | 强制项未 LOADED |
| `READY_DIGEST_MISMATCH` | 422 | entry digest 不符 |
| `READY_PEP_NOT_INSTALLED` | 422 | guardInstalled=false |
| `READY_RUNTIME_CONFIG_FAILED` | 422 | 配置未应用 |
| `READY_RESOURCE_NOT_ELIGIBLE` | 403 | 资源状态/证明不符 |
| `READY_CLOCK_SKEW` | 409 | 时钟偏差过大 |
| `READY_TIMEOUT` | 409 | 装载超时 |
| `READY_REPLAY` | 409 | 重放（nonce 已用） |
| `SESSION_NOT_FOUND` / `SESSION_TERMINATED` | 404/409 | 会话不存在/已终止 |

## 5. EAAGP 校验算法（激活 Lease 前）

```text
1. 查 session：状态 ∈ {MANIFEST_READY, LOADING}，未过期，未撤销
2. 查签发记录：manifestDigest、leaseId、nonce、sequence 完全匹配
3. 验签：purpose=ready-evidence，keyId 属于该 resource 受信密钥；签名输入含 bodyDigest
4. 校验 resource：REGISTERED、attestation 未过期、tenant 一致、未被 suspend
5. 逐项：manifest.mandatory entries ⊆ loaded(LOADED) 且 digest/version 一致
6. 可选失败：每条必须出现在 degraded[]；否则视为隐瞒 → 拒绝
7. PEP：guardInstalled=true + enforcementPoints 覆盖 manifest 中所有工具模式
8. runtimeConfigApplied=true；executorVersions 满足 runtimeRequirements
9. 时间：completedAt 在装载超时内；clockSkew ≤ 60s
10. Manifest 未被 SUPERSEDED；Grant/订阅仍 ACTIVE；revocationEpoch 未变
11. 全部通过 → Lease 置 ACTIVE（sequence 保持，返回签名 Lease）；写 Ready 证据（含摘要）+ 审计
12. 任一失败 → Lease 保持 ISSUED/REVOKED；会话 LOAD_FAILED；返回逐项失败；审计
```

**并发**：Ready 校验与撤销并发时，以 `revocationEpoch`/session 状态 CAS 收敛；撤销优先，Ready 返回 `READY_SESSION_REVOKED`。

## 6. Lease 激活、续租与失效

| 阶段 | 行为 |
|---|---|
| 激活 | Ready 校验通过后服务端把 Lease `ISSUED→ACTIVE`，返回签名 Lease；DSH 只能在 ACTIVE 后接受消息/工具调用 |
| 续租 | `renewAfter` 后、`expiresAt` 前 heartbeat；`sequence+1`；旧 Lease 标记 superseded；续租时复查 Grant/订阅/资源状态 |
| 到期 | `expiresAt` 后 DSH 停止新工具调用（`OFFLINE_HALTED`），控制面置 session `TERMINATION_REQUESTED` |
| 撤销 | 控制面 `revocationEpoch+1` + 推送；Lease `REVOKED`；DSH 立即停新调用、按安全点终止 |
| 资源 suspended/revoked | 同上；证据与审计保留 |
| 重新 Ready | 仅允许在 `LOAD_FAILED` 后、会话未终止且 Manifest 未过期；新 nonce；最大重试次数 OQ-43 |

## 7. 证据保留与隐私

- 证据表存摘要与状态；`argsHash/resultHash` 而非原文；敏感工具原文按策略与留存要求（默认不落库）。
- 保留期建议：会话证据 ≥ 审计要求（与 SEC 审计保留一致，建议 ≥180 天，可配置）；到期归档不删除审计索引。
- 证据查询：管理面 `GET /sessions/{id}` 返回摘要与失败清单；原文需额外授权（`mkt.audit.read` + 敏感查看审计）。

## 8. 与现有实现的衔接（已核实）

- 现有 DSH 适配器通过 `plugin:mfg/permission-pep/activated` 事件等待激活证据（`dsh-sdk-adapter.ts` L184–200、`node-agent.mjs` L213–214），**只是 PEP 激活**，不等于 Ready；本契约的 Ready 证据需要新的会话/资源协议，不能复用该事件冒充。
- 现有 TaskRun 状态机（`fleet-v1.ts` L455–466）没有 `TERMINATION_*`/`AWAITING_REVIEW`/`LOAD_FAILED`；Session 线需要 RUN/MKT 协同扩展（跨域变更，需 ADR + Task Order）。
- 现有 `context_snapshots`/`task_context_deliveries` 的加密交付（x25519-HKDF-AES-GCM）可作为**证据/Manifest 传输**的参考实现，但 Ready 证据的签名与绑定按本契约执行。

## 9. 失败矩阵

| 失败 | 强制/可选 | 会话表现 | 处理 |
|---|---|---|---|
| 签名无效 | 强制 | LOAD_FAILED | fail-closed；安全告警 |
| manifestDigest 不符 | 强制 | LOAD_FAILED | 重新获取 Manifest |
| 强制项缺失/digest 不符 | 强制 | LOAD_FAILED | 不 Ready；不回退旧版本 |
| 可选项失败未声明 | 强制（视为隐瞒） | LOAD_FAILED | 拒绝 |
| PEP 未安装 | 强制 | LOAD_FAILED | 不 Ready |
| runtimeConfig 未应用 | 强制 | LOAD_FAILED | 不 Ready |
| 超时 | 强制项→失败 | LOAD_FAILED | 重试（OQ-43） |
| 资源不eligible | 强制 | LOAD_FAILED/终止 | 403；审计 |
| 时钟偏差 | 强制 | 拒绝激活 | 校时后重试 |
| 重放 | 强制 | 409 | 新 nonce |

## 10. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| DD-31 | DEGRADED 是否允许进入 ACTIVE | 允许但必须显式、可审计；禁止静默降级 | Human（PENDING） |
| OQ-43 | 装载超时/重试/PARTIAL | 默认 120s；强制失败不重试同 Manifest；重试换 nonce；上限 3 次 | Human |
| OQ-42 | Ready 证据签名密钥/信任分发 | 资源身份密钥（注册时登记公钥）+ 信任库；purpose 隔离 | Human + SEC |
| OQ-29 | 资源 attestation 数据 | 见 execution-pool-and-dsh-registration §4 | SEC + Human |

## 11. 追溯

| 决策/需求 | 落点 |
|---|---|
| DD-28 签名/可验证证据 | 全文 |
| DD-29 两级 Manifest | §2 绑定 manifestDigest |
| DD-30 8 步流程第 8 步 | §3、§5 |
| DD-31 部分装载 | §2 degraded、§10 |
| M-03 资源门禁 | §5 第 4 步 |
| M-07 立即终止 | §6 撤销 |
| REQ-MKT-005/008/009 | 证据、部署分离、授权分离 |

## 12. NOT RUN / 待验证

- `NOT RUN`：未实现 Ready 证据 schema/校验/Lease API；未在真实 DSH 上验证装载与证据回传；未做签名/重放测试。
- 待验证：DSH 侧能否读取资源身份密钥并对证据签名；node-agent 的事件通道（stderr 带外 `MFG_POLICY_EVENT`）是否可承载证据签名；`session/working-directory/get` 等 RPC 在 SDK profile 下的行为。
