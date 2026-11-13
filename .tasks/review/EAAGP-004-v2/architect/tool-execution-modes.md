# Tool 三执行模式、ToolGrant 与本地 PEP 契约（含 TG-13）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `DD-25`/`DD-26`/`DD-27`、`M-02`；[session-resource-delivery.md](../session-resource-delivery.md) §5；[product-mode-integration.md](../product-mode-integration.md) §7 PR-26/31；ADR-0001（MCP 工具边界）、ADR-0002（工具命名空间）
- 上游事实：`governance/src/compiler.ts` L33–60（`schema.runtimeToolName` 作为 DSH 执行身份、toolAllow 生成）、`governance/src/tool-studio.ts` L17–51（`runtimeToolName/runtimeConfig.riskLevel/sideEffects/timeoutMs`，**无 executionMode/executorRef/paramConstraints/compensation**）、`governance/src/studio-validation.ts` L53、`governance/db/schema.sql`（`connector`、`gateway_rule`）、`governance/db/migration-v31-detailed.sql`（`tool_invocations`）、`mcp-connectors/*`、`bundles/permission-pep/index.js`（agent 级 tools.restrict/guard）
- 效力：`proposed` 契约；TG-13 的归属结论为 **Architect 建议**，需 ADR 审批后生效。

## 1. 三类执行模式（DD-26）

| 模式 | 适用工具 | 调用路径 | 强制点 | 证据 |
|---|---|---|---|---|
| `GATEWAY` | SaaS、内部 API、远程 MCP、敏感数据出口 | DSH → EAAGP Gateway → 外部系统 | Gateway PDP/PEP、DLP/脱敏、限流 | Gateway 调用审计 + 工具调用回执 |
| `LOCAL` | DSH 内建/本地执行器（shell/文件/桌面/设备/本地模型/受控 worker） | DSH 本地 PEP → 本地执行器/沙箱 | ToolGrant + 不可绕过的本地 PEP + 参数约束 | 签名执行证据（argsHash/resultHash/resource/policyVersion） |
| `CONNECTOR` | 企业 on-prem 连接器（MCP Server，含打包 Python Server） | DSH → dsh-mcp-client → Connector → 企业系统 | Gateway 授权 + connector 策略 + mTLS | connector 审计 + 调用证据 |

**共同要求**

1. 统一在治理面 ToolRegistry 注册；DSH 只拿注册信息 + 调用标识，**不复制实现**（DD-26）。
2. 每次调用必须能回查到 `sessionId/taskRunId + toolId + toolVersion + schemaDigest + policyVersion + grantId`。
3. 工具调用前必须通过 PDP（租户/风险/数据范围/复核结论）；PEP 阻断点按模式分布（Gateway / 本地 PEP）。
4. 高风险工具（shell/凭证访问/设备/外部写）默认仅受管设备/专用 worker，且逐次审批或短期 token（OQ-37/38）。

## 2. ToolRegistry 数据模型（建议新增，不改现有资产 schema）

```json
{
  "toolId": "tool.mes.read_workorder",
  "assetVersionId": "av_...",
  "toolVersion": "2.1.0",
  "runtimeToolName": "mcp__mes__read_workorder",
  "namespace": "mcp__mes__read_workorder",
  "schemaDigest": "sha256:...",
  "executionMode": "GATEWAY | LOCAL | CONNECTOR",
  "executorRef": {
    "kind": "DSH_BASE | LOCAL_EXECUTOR | MCP_CONNECTOR | GATEWAY",
    "ref": "dsh.base.shell | executor.quality-worker | connector.mes",
    "version": "2.1.0",
    "serverRef": "connector.mes",
    "imageDigest": null
  },
  "connectorRef": "connector.mes",
  "riskClass": "LOW | MEDIUM | HIGH",
  "paramConstraints": {
    "schemaRef": "tool.mes.read_workorder.params@2.1.0",
    "schemaDigest": "sha256:...",
    "pathAllowlist": [],
    "commandAllowlist": [],
    "denyPatterns": [],
    "maxBytes": 1048576,
    "timeoutMs": 30000,
    "workingDirPolicy": "SANDBOX_ONLY"
  },
  "dataClassification": "INTERNAL | CONFIDENTIAL | RESTRICTED",
  "compensation": {
    "mode": "NONE | IDEMPOTENT_RETRY | COMPENSATABLE | REQUIRES_MANUAL",
    "operationRef": null,
    "notes": "只读工具无需补偿"
  },
  "offlinePolicy": { "mode": "FORBIDDEN | TTL_ONLY", "maxOfflineSeconds": 0 },
  "approvalPolicy": { "mode": "NEVER | RISK_BASED | ALWAYS", "reviewerRole": null },
  "status": "DRAFT | ACTIVE | DEPRECATED | REVOKED",
  "owner": "mes-team",
  "createdAt": "2026-11-11T06:00:00Z",
  "revision": 1
}
```

**规则**

1. 一个 `toolId + toolVersion` 只允许一个 `executionMode`；模式变化 = 新版本（不允许运行期切换）。
2. `namespace` 必须与模式匹配（见 §3）；`runtimeToolName` 必须满足 `studio-validation.ts` 的小写规则。
3. `schemaDigest` 必须对 canonical JSON Schema 计算（现有 studio 用 `JSON.stringify` 非 canonical，需修正为 canonical digest；本契约要求 canonical）。
4. `paramConstraints` 在本地 PEP 与 Gateway 双向校验；缺失时按风险类默认最严（高风险工具无约束 → 不允许注册 ACTIVE）。
5. `compensation` 是终止/失败补偿的**元数据**，不自动执行外部业务写（见 termination 契约）。

## 3. TG-13：Tool 实现归属（Architect 建议）

### 3.1 结论

| 工具类型 | 归属 | 执行模式 | 命名空间 | 依据 |
|---|---|---|---|---|
| DSH 内建能力（文件/会话/审批/模型调用） | DSH base（Host Bundle / 内建工具） | `LOCAL` | 保留现有 DSH 精确名（`write`/`edit`/`pwsh`/`bash`/`run_code` 等，**不加** `tool.` 前缀） | permission-pep 的 `isWriteTool` 依赖精确名；ADR-0001 第 1 条 |
| 业务系统封装（SAP/MES/PLM/QMS/SRM/WMS/EAM/LIMS） | **MCP Server**（连接器宿主侧运行，不在 DSH 进程内） | `CONNECTOR` | `mcp__<server>__<tool>` | ADR-0001/0002；`mcp-connectors/*` |
| 企业原生插件/高性能强事务 | DSH Host Bundle（Cordis 插件，专家评审） | `LOCAL` 或 `CONNECTOR`（按副作用） | `tool.<system>.<verb>_<noun>` | ADR-0002 |
| 数据库直达 | 数据网关（ADS/DWS 指标服务） | `GATEWAY` | `db__<source>__<query>` | ADR-0001 第 2 条 |
| 远程 SaaS / 敏感数据出口 | EAAGP Gateway | `GATEWAY` | `tool.<system>.<verb>_<noun>` 或保留上游 MCP 名 | DD-26 |

**明确不做**：

- 不把"打包 MCP Server"作为 DSH 产物随 SessionManifest 下发到客户端执行（它应运行在 connector 宿主/企业侧，经 `CONNECTOR` 访问）。若未来需要嵌入式 MCP Server，必须新增 ADR（引入代码执行面、签名与沙箱要求）。
- 不允许同一 `runtimeToolName` 在不同模式下被不同工具复用（命名空间冲突 → ToolRegistry 注册失败 `TOOL_NAMESPACE_CONFLICT`）。
- 不允许通过修改 `runtimeToolName` 绕过 `toolAllow`（编译期 toolAllow 取 registry 的 `runtimeToolName`；运行期 PEP 再按 `toolId+schemaDigest` 校验）。

### 3.2 与现有编译器/节点的衔接

- 编译期：`compiler.ts` 从 `role_package_assets` 读 `asset_version.schema.runtimeToolName` 生成 `toolAllow`；过渡期 ToolRegistry 以 `assetVersionId` 关联，`runtimeToolName` 单一来源仍是不可变 AssetVersion（避免两套真相）。
- 运行期：SessionManifest TOOL entry 带 `executionMode/executorRef/schemaDigest`；DSH 装载时校验本地执行器/connector 与 entry 一致；不一致 → `LOAD_MANDATORY_FAILED`（TOOL 默认强制）。
- 本地 PEP：见 §5；DSH base 工具也纳入 ToolGrant 校验（风险高于只读的写操作必须逐次授权/审批）。

## 4. ToolGrant 契约（`eaagp.tool-grant/v1`）

### 4.1 结构

```json
{
  "schemaVersion": "eaagp.tool-grant/v1",
  "toolGrantId": "tg.<ulid>",
  "tenantId": "tenant-a",
  "sessionId": "ses.<ulid>",
  "taskRunId": "run-01",
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "toolId": "tool.mes.read_workorder",
  "toolVersion": "2.1.0",
  "runtimeToolName": "mcp__mes__read_workorder",
  "schemaDigest": "sha256:...",
  "executionMode": "CONNECTOR",
  "enforcementPoint": "LOCAL_PEP | GATEWAY_PEP",
  "paramConstraintsDigest": "sha256:...",
  "dataScopes": ["QMS-READ"],
  "policyVersion": "pol_20261101",
  "maxInvocations": 20,
  "usedInvocations": 0,
  "issuedAt": "2026-11-11T06:00:20Z",
  "expiresAt": "2026-11-11T06:05:20Z",
  "audience": "dshres.tenant-a.node-01.dsh-01",
  "jti": "b64url-16-bytes",
  "revocationEpoch": 42,
  "signingKeyId": "key.tool-grant-1",
  "signature": { "alg": "ed25519", "keyId": "key.tool-grant-1", "purpose": "tool-grant", "signedAt": "2026-11-11T06:00:21Z", "value": "..." }
}
```

- **TTL 短**：默认 300s（与 SessionLease 对齐，可独立配置 60–600s）；高风险工具单次 TTL（≤120s）或逐次签发。
- **绑定**：session/resource/tool/schema/参数约束/数据范围/策略版本；`audience` 必须是本资源。
- **次数**：`maxInvocations` 限制批量滥用；`usedInvocations` 由 PEP 本地计数 + 证据回传对账（离线可继续计数，超限 fail-closed）。
- **签发**：会话 READY + Lease ACTIVE 后，按 SessionManifest 中**实际允许的工具**签发；GATEWAY 工具也签发（Gateway 校验 grant 后再交给外部系统），实现统一语义。
- **续签/撤销**：随 Lease 续租或按需单工具续签；撤销时 `revocationEpoch+1` + 推送；DSH 本地缓存按 epoch 失效。

### 4.2 验签与使用（PEP）

```text
1. 签名有效（purpose=tool-grant，keyId 受信）
2. audience == 本 resourceId；tenantId 一致
3. now ∈ [issuedAt, expiresAt]；clockSkew ≤ 60s
4. sessionId 的 SessionLease ACTIVE 且未撤销；revocationEpoch ≥ 本地已知
5. toolId/runtimeToolName/schemaDigest 与当前 SessionManifest entry 一致
6. executionMode/enforcementPoint 与本执行器一致（LOCAL 工具不能在 Gateway 执行）
7. 参数校验：JSON Schema + 路径/命令白名单/拒绝模式/大小/超时
8. 数据范围：请求访问的数据域 ⊆ dataScopes
9. 次数：usedInvocations < maxInvocations
10. 风险：高风险工具的 approvalPolicy（逐次审批/复核）已满足
任一步失败 → DENY + 证据（不执行）
```

## 5. 本地 PEP（LOCAL 模式）

### 5.1 位置与不可绕过性

- 本地 PEP 运行在 DSH 进程内（bundle），安装早于首个模型轮次与工具调用（现有 `permission-pep` 已对目标 preset 安装 `tools.restrict`/`tools.guard`，见 `bundles/permission-pep/index.js`）。
- **不可绕过**：所有工具调用必须经过 DSH 工具管线；本地执行器只能由 PEP 调用；Shell/`run_code` 等可绕过文件门禁的工具在写保护模式整体拒绝（现有行为，保留）。
- PEP 与 SessionManifest/ToolGrant 的绑定：新增 `@mfg/session-overlay` bundle（TG-11）读取会话上下文并安装会话级允许列表；`permission-pep` 的静态 `toolAllow/toolDeny` 仍作为 preset 层基线，两者**取交集**（只减不增）。

### 5.2 参数约束（OQ-38 建议）

| 约束 | 示例 | 说明 |
|---|---|---|
| JSON Schema | `params.schemaRef` | 结构/类型/长度/枚举校验 |
| 路径白名单 | `C:\work\sandbox\**`、`/data/qms/**` | 规范化后校验，防 `..`/符号链接逃逸 |
| 命令白名单 | `["python","node","git","dws"]` | 仅用于受控执行器，禁止 shell 解释器拼接；高风险默认仅专用 worker |
| 拒绝模式 | `rm -rf`、`curl http://`、`.env`、私钥路径 | 正则/前缀；命中即拒绝 |
| 大小/超时 | `maxBytes`、`timeoutMs` | 超限终止并标记 |
| 工作目录 | `SANDBOX_ONLY` | 禁止访问工作区外 |
| 环境变量 | 白名单 | 防 secret 泄漏到子进程 |

### 5.3 数据外发约束

- 本地工具结果进入会话上下文/模型前，必须受 `dataFlowPolicy` 约束：`ALLOW | REDACT_BEFORE_MODEL | SUMMARY_ONLY | DENY`。
- 敏感工具（设备、shell、凭证访问）默认仅受管设备/专用 worker；高风险逐次审批（OQ-37/38）。
- 证据默认只回传哈希；全文参数/结果按策略与留存要求，避免把敏感数据复制到审计库。

## 6. 签名执行证据（`eaagp.tool-evidence/v1`）

```json
{
  "schemaVersion": "eaagp.tool-evidence/v1",
  "evidenceId": "tev.<ulid>",
  "sessionId": "ses.<ulid>",
  "taskRunId": "run-01",
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "toolId": "tool.mes.read_workorder",
  "toolVersion": "2.1.0",
  "runtimeToolName": "mcp__mes__read_workorder",
  "toolGrantId": "tg.<ulid>",
  "jti": "b64url-16-bytes",
  "policyVersion": "pol_20261101",
  "revocationEpoch": 42,
  "decision": "ALLOW | DENY",
  "denyReason": null,
  "argsHash": "sha256:...",
  "resultHash": "sha256:...",
  "resultStatus": "SUCCESS | FAILED | TIMEOUT | TERMINATED",
  "sideEffect": { "occurred": true, "unknown": false, "compensation": "NONE" },
  "startedAt": "2026-11-11T06:01:00.123Z",
  "finishedAt": "2026-11-11T06:01:02.456Z",
  "durationMs": 2333,
  "executor": { "kind": "MCP_CONNECTOR", "version": "2.1.0", "serverRef": "connector.mes" },
  "prevEvidenceHash": "sha256:...",
  "signature": { "alg": "ed25519", "keyId": "key.resource-evidence-1", "purpose": "ready-evidence", "signedAt": "...", "value": "..." }
}
```

- 证据**链式哈希**（`prevEvidenceHash`）防篡改/漏报；批量回传（每 N 条或每 5s），`POST /market/tool-executions`。
- 证据签名密钥使用资源身份密钥（`ready-evidence` purpose 可复用，或独立 `tool-evidence` purpose，OQ-42 决定）；服务端按 resource 受信公钥验证。
- 离线：`TTL_ONLY` 工具可缓存证据待补传；高风险 `FORBIDDEN` 工具离线直接拒绝（fail-closed），不得"先执行后补证"。
- 回传失败不得阻止业务（已发生的副作用不因回传失败而重试）；本地持久化 + 重试，审计对账发现缺口 → 告警。

## 7. 与 Gateway / Connector 的边界

| 能力 | GATEWAY | CONNECTOR | LOCAL |
|---|---|---|---|
| 实现位置 | EAAGP Gateway | Connector 宿主（企业侧） | DSH 本地执行器/沙箱 |
| 认证 | 用户/会话断言 + mTLS | mTLS + connector 凭证（secret broker 短期 token） | ToolGrant + 本地 PEP |
| DLP/脱敏 | Gateway `gateway_rule`（现有表） | connector 侧策略 + 网关出口 | 本地 dataFlowPolicy |
| 版本锚点 | toolId+version+schemaDigest | connector version + tool version + imageDigest | executor version + tool version |
| 证据 | Gateway 审计 + 证据 | connector 审计 + 证据 | 签名本地证据 |
| 离线 | 不支持（需网关） | 不支持（需连接） | 支持但受 `offlinePolicy` 限制 |

## 8. 失败矩阵

| 场景 | 代码 | 处理 |
|---|---|---|
| 工具未注册/已吊销 | `TOOL_NOT_REGISTERED` / `TOOL_REVOKED` | 拒绝调用；装载期则 `LOAD_MANDATORY_FAILED` |
| 执行器不可用/版本不符 | `TOOL_EXECUTOR_UNAVAILABLE` | 不 Ready；不静默回退 |
| ToolGrant 验签失败/过期/audience 不符 | `TOOL_GRANT_INVALID` | DENY + 证据 |
| 参数越界/拒绝模式命中 | `TOOL_PARAM_DENIED` | DENY + 证据；高风险告警 |
| 数据范围越权 | `TOOL_DATA_SCOPE_DENIED` | DENY |
| 次数/配额超限 | `TOOL_QUOTA_EXCEEDED` | DENY |
| 模式混淆（LOCAL 工具走 Gateway） | `TOOL_MODE_MISMATCH` | 拒绝；审计 |
| 命名空间冲突 | `TOOL_NAMESPACE_CONFLICT` | 注册失败 |
| 执行超时 | `TOOL_TIMEOUT` | 终止调用；sideEffect 标记 |
| 证据回传失败 | `TOOL_EVIDENCE_PENDING` | 本地持久化重试；告警；不重放副作用 |

## 9. 开放决策（TG-13 相关）

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| TG-13 | Tool 实现归属 | 上表（DSH base=LOCAL；业务系统=MCP Connector=CONNECTOR；远程/敏感=GATEWAY；打包 MCP Server 不进 DSH） | Architect 提案 → ADR 审批（Manager/Human） |
| OQ-37 | 本地工具允许范围与执行器形态 | 受管设备/专用 worker 先行；执行器内置 vs 独立 daemon 由实现评估（建议内置 PEP + 可插拔 executor） | Human + SEC |
| OQ-38 | 参数约束能力/证据粒度/离线策略 | 路径/命令白名单 + JSON Schema + 哈希证据；高风险禁离线 | Human + SEC |
| OQ-42 | ToolGrant/证据签名密钥 | 独立 purpose 密钥；资源证据用资源身份密钥 | Human + SEC |
| OQ-36 | TOOL 是否强制 | DD-25 已确认强制（Human） | 已确认 |

## 10. 追溯

| 决策/需求 | 落点 |
|---|---|
| DD-25 Tool 强制 fail-closed | §1、§8 |
| DD-26 三模式 + ToolGrant + 本地 PEP | 全文 |
| DD-27 secret broker | §7、Manifest secretRef |
| M-02 能力裁剪 | ToolGrant 绑定 allowed tools |
| PR-26 运行期逐调用校验 | §4.2 |
| PR-31 PEP 阻断 | §5、§6 |
| ADR-0001/0002 | §3 命名空间与归属 |
| REQ-MKT-005/009 | 证据、权限分离 |
| TG-13 | §3 |

## 11. NOT RUN / 待验证

- `NOT RUN`：未实现 ToolRegistry/ToolGrant/本地 PEP/证据 API；未在真实工具上执行；未做渗透测试。
- 待验证：DSH 是否允许插件在 agent 作用域安装参数级 guard（现有 `tools.guard` 可按执行对象判断，但参数约束能力需确认）；`tool-studio` 的 `runtimeConfig.riskLevel` 取值域；MCP connector 的 mTLS 能力；`gateway_rule` 与数据出口策略的现有接线。
