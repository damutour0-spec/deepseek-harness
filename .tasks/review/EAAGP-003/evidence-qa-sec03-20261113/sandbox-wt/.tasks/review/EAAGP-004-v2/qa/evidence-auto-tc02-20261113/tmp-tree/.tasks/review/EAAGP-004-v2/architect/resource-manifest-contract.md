# Resource Manifest 契约（ReleaseManifest + SessionManifest + Lease）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三技术契约草案；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：Decision Log `DD-24`～`DD-31`、`M-02`/`M-03`/`M-07`；[session-resource-delivery.md](../session-resource-delivery.md) §3/§4/§8；[design-handoff.md](../design-handoff.md) §10
- 上游事实：`governance/src/compiler.ts`（canonicalJson/digestContent）、`governance/src/release-signing.ts`（Ed25519 签名格式）、`governance/src/dsh-sdk-adapter.ts`（artifact 激活与 digest 校验）、`governance/db/migration-v31.sql`（asset_version/build_artifact/package_release/request_idempotency）
- 效力：本文件是**建议契约**。字段名、状态、密钥用途在阶段四联合校验与 Human 确认前不得视为已冻结；不得据此修改生产代码、Migration 或 SEC 注册表。

## 1. 范围与不变量

本契约定义 EAAGP 控制面向 DSH 资源下发岗位运行资源的两个不可变索引对象，以及会话租约。

**强制不变量（INV）**

| ID | 不变量 |
|---|---|
| INV-01 | 类型化交付：RoleDefinition / Skill / Tool / KB / Policy / Model / Memory / Runtime 是不同类型资源，**禁止整包 ZIP**；Manifest 是索引，不是压缩包 |
| INV-02 | 版本固定：会话使用 Grant/订阅固定的 Release；客户端不能指定未发布版本；禁止 `latest` 与"解析到最新" |
| INV-03 | 不可变：ReleaseManifest 与 SessionManifest 一经签发即不可原地修改；任何变化产生新对象/新 digest |
| INV-04 | 无 secret 落地：Manifest 只含 `secretRef`/短期 token 获取方式，不含明文凭证 |
| INV-05 | 只减不增：SessionManifest 的能力集 = ReleaseManifest 声明 ∩ UsageGrant 裁剪 ∩ 租户策略；任何一层都不能扩大 Range |
| INV-06 | fail-closed：强制项缺失/验签失败/digest 不符/装载失败 → 不 Ready、不启动；不允许"先启动后补装" |
| INV-07 | 证据先于信任：Ready 是 DSH 回传的**签名证据**，EAAGP 校验通过后才激活 Lease |
| INV-08 | 双签：ReleaseManifest 由发布签名体系签发；SessionManifest/Lease/Ready 由 Manifest/Lease 专用密钥签发（用途隔离，OQ-42） |
| INV-09 | 一切 digest/签名使用 canonical JSON（键排序、数组保序、UTF-8、无空白差异），与 `compiler.ts` 的 `canonicalJson` 语义一致 |

## 2. 通用编码规则

### 2.1 canonical digest

```text
canonicalJson(v): 对象键按字典序升序；数组保序；undefined 丢弃；null 保留；数字用 JSON 标准表示；UTF-8。
digest(x) = "sha256:" + hex(sha256(UTF8(canonicalJson(x))))
```

- 计算对象自身的 `digest` 时，**排除** `digest` 与 `signature` 字段（避免自引用）。
- 引用的每个资源条目也必须有独立 digest；Manifest digest 必须覆盖条目 digest 列表。

### 2.2 签名信封

```json
{
  "alg": "ed25519",
  "keyId": "key.<sha256(spki).slice(0,16)>",
  "purpose": "release-manifest | session-manifest | session-lease | tool-grant | ready-evidence",
  "signedAt": "2026-11-11T06:00:00Z",
  "value": "<base64url>"
}
```

- 签名输入（域分隔，防跨用途重放）：

```text
signatureInput = UTF8("EAAGP/" + schemaVersion + "/" + purpose + "\n" + bodyDigest)
```

- `keyId` 计算方式复用现状：`'key.' + sha256(publicKey spki pem).slice(0,16)`（见 `release-signing.ts::keyIdForPublicKey`）。
- 验签方持有受信公钥集合（信任库），按 `keyId` 查找；未知 keyId 直接拒绝，不回退"任意公钥"。
- 密钥用途隔离：`release-manifest` / `session-manifest` / `session-lease` / `tool-grant` / `ready-evidence` 不得共用同一私钥；信任库可分用途加载。**具体密钥归属与轮换周期为 OQ-42，待 Human/SEC 决策**。

### 2.3 兼容与未知字段

- v1 严格模式：**拒绝未知顶层字段**（防止降级攻击/字段歧义），`metadata` 内部允许扩展字段并忽略未知键。
- 新增可选字段 → 次版本号（`.../v1.1`）；破坏性变更 → `.../v2`，旧版本至少保留一个发布周期读取兼容。
- 所有时间戳为 RFC 3339 UTC，毫秒精度可接受；比较容差见 §7.4。

### 2.4 大小与数量上限（建议目标，非实测）

| 项 | 上限 | 失败表现 |
|---|---|---|
| Manifest 序列化大小 | 256 KiB | 签发失败 `MF_TOO_LARGE` |
| entries 数量 | 512 | 签发失败 `MF_TOO_MANY_ENTRIES` |
| 单 SessionManifest 有效条目 | 256 | 409 `SES_MANIFEST_ENTRY_LIMIT` |
| 签名 base64url 长度 | 512 字节 | 验签失败 `SIG_FORMAT_INVALID` |

## 3. ReleaseManifest

### 3.1 生成时机与权威

- 在 RBR `PackageRelease` 进入可发布状态（`APPROVED`/`CANARY`/`ROLLOUT`/`ACTIVE` 之一，具体以 RBR 状态机为准）时，由 EAAGP 发布链路生成。
- 一个 `(tenantId, releaseId)` 只允许一个有效 ReleaseManifest；重新发布同 Release 必须产生新 `releaseManifestId` 并使旧件 `SUPERSEDED`（保留历史，不覆盖）。
- ReleaseManifest 是**发布时快照**：引用 RolePackage/AssetVersion/Artifact 的精确版本与 digest，不复制内容。
- 若源 Release 的 `contentDigest`/`signature` 变化（重新签名/重新构建），旧 ReleaseManifest 必须失效并重新签发。

### 3.2 Schema（`eaagp.release-manifest/v1`）

```json
{
  "schemaVersion": "eaagp.release-manifest/v1",
  "releaseManifestId": "rmf.<ulid>",
  "tenantId": "tenant-a",
  "roleId": "role.quality-analysis",
  "roleRevision": "1.2",
  "rolePackageId": "rpkg_001",
  "rolePackageDigest": "sha256:...",
  "releaseId": "rel_001",
  "releaseContentDigest": "sha256:...",
  "artifactId": "art_001",
  "compilerVersion": "dsh-compiler-0.3.0",
  "runtimeRequirements": {
    "runtimeType": "dsh",
    "minRuntimeVersion": "0.2.1",
    "maxRuntimeVersion": null,
    "requiredCapabilities": ["executable", "observable", "governable"],
    "os": ["windows", "linux"],
    "arch": ["x64", "arm64"]
  },
  "entries": [ /* Entry[] */ ],
  "policyRef": { "policyVersion": "pol_20261101", "digest": "sha256:..." },
  "grantPolicyRef": { "policyRef": "grantPolicy.quality.v1", "digest": "sha256:..." },
  "contentDigest": "sha256:...",
  "createdAt": "2026-11-11T06:00:00Z",
  "createdBy": "svc.market-publisher",
  "signingKeyId": "key.5f3a9c2d7b1e4a60",
  "signature": { "alg": "ed25519", "keyId": "key.5f3a9c2d7b1e4a60", "purpose": "release-manifest", "signedAt": "2026-11-11T06:00:01Z", "value": "..." }
}
```

> `contentDigest` = digest(整个对象去掉 `signature` 与 `contentDigest` 自身)。`signature` 覆盖 `contentDigest`。

### 3.3 Entry Schema（类型化条目）

```json
{
  "type": "ROLE | SKILL | TOOL | KB | POLICY | MODEL | MEMORY | RUNTIME",
  "ref": "skill.quality.anomaly-analysis",
  "assetVersionId": "av_...",
  "version": "1.4.0",
  "digest": "sha256:...",
  "delivery": "CONFIG | ARTIFACT | GATEWAY | CONNECTOR | REFERENCE",
  "mandatory": true,
  "metadata": { }
}
```

| type | 必填 | 默认 delivery | 必填 metadata | 备注 |
|---|---|---|---|---|
| ROLE | 是（且唯一） | CONFIG | `roleSpecDigest`、`behaviorRulesDigest`、`ioConstraintsDigest` | 角色描述/行为规范/输入输出约束快照 |
| SKILL | 视角色声明 | ARTIFACT | `contentDigest`、`entry`（SKILL.md 路径）、`filesDigest`、`mediaType`、`size` | 内容寻址 blob；见 TG-12 |
| TOOL | 是（DD-25） | GATEWAY / CONNECTOR（由 executionMode 决定） | `runtimeToolName`、`schemaDigest`、`executionMode`、`executorRef`、`riskClass`、`namespace`、`paramConstraintsDigest` | 只下发注册信息，不复制实现；见 TG-13 |
| KB | 否（角色可声明必需） | CONNECTOR | `connectorRef`、`kbId`、`retrievalFilter`、`secretRef`、`connectorVersion` | 只带引用与短期 token 获取方式 |
| POLICY | 是（DD-25） | CONFIG | `policyRef`、`policyVersion`、`grantId`（运行期解析）、`pdpPoints[]` | 策略快照签名 |
| MODEL | 视角色声明 | REFERENCE | `modelProfileId`、`endpointRef`、`paramsDigest`、`secretRef`、`dataEgressPolicy` | 端点/密钥只引用 |
| MEMORY | 否 | REFERENCE | `memoryScope`、`consentRef`、`retentionPolicy` | 用户同意后才加载 |
| RUNTIME | 是（DD-25） | CONFIG | `runtimeConfigDigest`、`timeoutMs`、`maxConcurrency`、`resourceLimits`、`offlinePolicy` | DSH 应用并回执 |

**Entry 规则**

1. `mandatory` 缺省值由 type 决定（ROLE/TOOL/POLICY/RUNTIME=true；SKILL 由角色声明；KB/MODEL/MEMORY 由角色声明；Model 多数为 true）。最终强制清单见 OQ-36（待 Human 决策）。
2. `delivery` 与 `type` 的组合固定（例如 TOOL 不允许 `ARTIFACT`），非法组合签发失败 `MF_INVALID_DELIVERY`。
3. 同一 `(type, ref)` 在 Manifest 内只能出现一次；重复 → `MF_DUPLICATE_ENTRY`。
4. 所有 `digest` 必须是 `sha256:` 前缀的 64 位十六进制小写；否则 `MF_BAD_DIGEST`。
5. `ref` 命名沿用 AST/RBR 现有命名空间（`skill.*`、`tool.*`、`kb.*`、`model.*`）。

### 3.4 交付通道（delivery semantics）

| delivery | 通道 | DSH 拿到什么 | 传输约束 |
|---|---|---|---|
| CONFIG | 控制面 API 下发（签名 JSON） | 配置快照 | TLS；响应携带 Manifest digest；不接受客户端缓存替代 |
| ARTIFACT | 内容寻址 blob（对象存储/签名 URL） | 文件/内容包 | 必须 content-addressed；下载后本地复算 digest；只读挂载 |
| GATEWAY | 仅注册信息 | Tool Schema/调用标识 | 实现不落地；调用走 Gateway |
| CONNECTOR | 连接配置 + 凭证引用 | connectorRef/endpoint/secretRef | 短期 token 由 secret broker 换取 |
| REFERENCE | 引用 ID | modelProfile/memory scope | 不传输内容，运行时按引用解析 |

## 4. SessionManifest

### 4.1 生成算法（对应 8 步流程第 3～6 步）

```text
输入：principal(userId, orgPositionIds[])、tenantId、roleId、resourceId+attestation、
      grantId（可选，Session 线必填）、requestedReleaseId?、purpose、dataScope 请求?、idempotencyKey
1. 校验资源：registered + attestation 有效 + tenant 绑定 + 合规（否则 SHR_RESOURCE_*）
2. 校验身份：principal 属于 tenant；orgPositionIds 有效且 ACTIVE（OQ-28）
3. 解析 Grant（Session 线）：grant ACTIVE + orgPosition 命中 + revision 固定；否则 403 DENY
4. 解析 Release：Grant 固定 release 优先；否则租户/池策略选择"已批准、已发布、兼容"版本；禁止 latest
5. 解析依赖：读 ReleaseManifest，展开 entries，计算 mandatory 闭包；强制缺失 → 失败
6. 权限计算：capabilities = release.capabilityManifest ∩ grant.allowedCapabilities ∩ tenantPolicy；
   数据范围同样取交集；工具执行模式取交集后按 ToolRegistry 固化
7. 运行时约束：runtimeConfig、modelProfile、memory consent、kb 过滤范围、offlinePolicy
8. 生成 Lease（见 §5）+ Manifest，签名；持久化；返回 sessionId + manifestDigest（不直接返回完整 Manifest 给未认证方）
```

**幂等**：`Idempotency-Key` + `(tenantId, resourceId, principal, roleId, grantId)` 唯一；同键同载荷返回首个 `sessionId`；同键异载荷 409 `IDEMPOTENT_CONFLICT`。

**版本解析规则（DD-24）**

```text
1) Grant 固定 release/revision → 使用该版本（含未发布? 否：必须已发布/可部署）
2) 否则按租户/执行池发布策略选择"已批准、已发布、兼容"的版本
3) 任何情况下不使用 latest / 客户端指定 digest
4) 返回 resolvedVersion {releaseId, revision, digest, reason}
```

### 4.2 Schema（`eaagp.session-manifest/v1`）

```json
{
  "schemaVersion": "eaagp.session-manifest/v1",
  "sessionManifestId": "sman.<ulid>",
  "sessionId": "ses.<ulid>",
  "tenantId": "tenant-a",
  "principal": {
    "userId": "zhangsan",
    "orgPositionIds": ["pos.quality.analyst", "pos.dept.quality"],
    "subjectType": "ORG_POSITION",
    "displayRef": "质量部分析岗"
  },
  "resource": {
    "resourceId": "dshres.tenant-a.node-01.dsh-01",
    "attestationDigest": "sha256:...",
    "runtimeVersion": "0.2.1-rc.3"
  },
  "roleId": "role.quality-analysis",
  "roleRevision": "1.2",
  "releaseId": "rel_001",
  "releaseManifestId": "rmf_001",
  "releaseManifestDigest": "sha256:...",
  "resolvedVersion": { "releaseId": "rel_001", "revision": 3, "digest": "sha256:...", "reason": "GRANT_PINNED" },
  "entries": [
    { "type": "ROLE", "ref": "role.quality-analysis", "version": "1.2", "digest": "sha256:...", "delivery": "CONFIG", "mandatory": true },
    { "type": "SKILL", "ref": "skill.quality.anomaly-analysis", "version": "1.4.0", "digest": "sha256:...", "delivery": "ARTIFACT", "mandatory": true,
      "metadata": { "contentDigest": "sha256:...", "entry": "SKILL.md", "filesDigest": "sha256:...", "size": 18342 } },
    { "type": "TOOL", "ref": "tool.mes.read_workorder", "version": "2.1.0", "digest": "sha256:...", "delivery": "CONNECTOR", "mandatory": true,
      "metadata": { "runtimeToolName": "mcp__mes__read_workorder", "schemaDigest": "sha256:...", "executionMode": "CONNECTOR", "namespace": "mcp__mes__read_workorder", "riskClass": "LOW" } }
  ],
  "authorization": {
    "grantId": "agr_001",
    "grantDigest": "sha256:...",
    "allowedCapabilities": {
      "skills": ["skill.quality.anomaly-analysis@1.4.0"],
      "tools": ["tool.mes.read_workorder@2.1.0"],
      "contexts": ["ctx.quality.workorder"],
      "dataScopes": ["QMS-READ"]
    },
    "policyVersion": "pol_20261101",
    "toolExecutionModes": ["GATEWAY", "CONNECTOR"],
    "dataFlowPolicy": { "mode": "REDACT_BEFORE_MODEL", "rulesRef": "dfp.quality.v1" },
    "offlinePolicy": { "mode": "TTL_ONLY", "maxOfflineSeconds": 900, "highRiskToolsAllowed": false }
  },
  "runtimeConfig": { "timeoutMs": 900000, "maxConcurrency": 4, "resourceLimits": {}, "digest": "sha256:..." },
  "modelProfile": { "modelProfileId": "mp.quality.default", "endpointRef": "ep.ai.internal", "paramsDigest": "sha256:...", "secretRef": "secret://model/ep.ai.internal" },
  "memoryRefs": [],
  "kbRefs": [{ "kbId": "kb.qms.sop", "connectorRef": "connector.qms", "filter": { "domain": "QMS" }, "secretRef": "secret://kb/qms" }],
  "lease": {
    "leaseId": "lease.<ulid>",
    "issuedAt": "2026-11-11T06:00:10Z",
    "expiresAt": "2026-11-11T06:05:10Z",
    "renewAfter": "2026-11-11T06:03:40Z",
    "nonce": "b64url-16-bytes",
    "audience": "dshres.tenant-a.node-01.dsh-01",
    "sequence": 1
  },
  "revocationEpoch": 42,
  "createdAt": "2026-11-11T06:00:10Z",
  "signingKeyId": "key.session-manifest-1",
  "signature": { "alg": "ed25519", "keyId": "key.session-manifest-1", "purpose": "session-manifest", "signedAt": "2026-11-11T06:00:11Z", "value": "..." }
}
```

**字段规则**

1. `entries` 必须是 ReleaseManifest entries 的**子集**：`(type, ref, version, digest)` 完全一致；不允许覆写 digest。允许 `overrides` 只做收窄（如 `dataScope` 缩小），不允许扩大。
2. `authorization.allowedCapabilities` 必须 ⊆ ReleaseManifest 的 `capabilityManifest` ⊆ RolePackage 声明；`grant` 只能进一步收窄。
3. `toolExecutionModes` 是授权模式集，实际单工具模式由入口 `metadata.executionMode` 固化，二者不一致 → 签发失败 `SM_MODE_MISMATCH`。
4. `lease.expiresAt` ≤ `min(grant expiry?, session max TTL)`；Grant 长期有效，但 Lease 必须短期（默认 300s，可配置）。
5. `revocationEpoch` 单调递增；DSH 本地 PEP 缓存不得低于该值（见 termination 契约）。
6. Manifest 不含 secret；`secretRef` 只作为 broker 取用坐标。

### 4.3 客户端可见性

- `GET /sessions/{id}/manifest` 返回完整签名 Manifest；调用者必须是该 session 绑定的 `resourceId`（资源身份）或治理面管理员。
- 返回头带 `X-EAAGP-Manifest-Digest`；DSH 必须复算并比对，不一致 → 停止装载。
- 客户端不得请求"某 role 的任意版本 Manifest"；版本由服务端解析。

## 5. SessionLease

### 5.1 结构与语义

```json
{
  "schemaVersion": "eaagp.session-lease/v1",
  "leaseId": "lease.<ulid>",
  "sessionId": "ses.<ulid>",
  "tenantId": "tenant-a",
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "sessionManifestDigest": "sha256:...",
  "issuedAt": "2026-11-11T06:00:20Z",
  "expiresAt": "2026-11-11T06:05:20Z",
  "renewAfter": "2026-11-11T06:03:50Z",
  "ttlSeconds": 300,
  "sequence": 1,
  "nonce": "b64url-16-bytes",
  "revocationEpoch": 42,
  "status": "ACTIVE",
  "signingKeyId": "key.session-lease-1",
  "signature": { "alg": "ed25519", "keyId": "key.session-lease-1", "purpose": "session-lease", "signedAt": "2026-11-11T06:00:21Z", "value": "..." }
}
```

- **激活条件**：只有 Ready 证据校验通过后才置 `ACTIVE`；签发 `ISSUED` 状态的 Lease 在 Ready 前不得用于工具调用。
- **续租**：DSH 在 `renewAfter` 后、`expiresAt` 前调用 heartbeat；服务端校验 `sequence` 单调递增 + session 仍 ACTIVE + Grant/订阅未撤销，签发 `sequence+1` 的新 Lease；旧 Lease 立即失效（服务端记录 superseded）。
- **重放防护**：`(leaseId, sequence)` 唯一；同一 sequence 重复提交幂等返回；旧 sequence 提交 → 409 `LEASE_STALE_SEQUENCE`。
- **撤销**：Grant 撤销/订阅停用/资源 suspended/人工终止 → `revocationEpoch+1`，服务端将 Lease 置 `REVOKED` 并推送终止事件；DSH 收到后立即停止新工具调用（见 [immediate-termination.md](./immediate-termination.md)）。
- **离线**：控制面不可达时，DSH 可继续执行到 `expiresAt`；超过 `expiresAt + clockSkew(≤60s)` 未续租 → 停止新工具调用并标记 `OFFLINE_HALTED`；高风险工具在 `offlinePolicy.highRiskToolsAllowed=false` 时连"TTL 内"也不允许。
- **时钟**：服务端为准；DSH 若本地时钟与服务端偏差 > 60s，Ready 上报携带 `clockSkewMs`，服务端可拒绝续租（`LEASE_CLOCK_SKEW`）。

### 5.2 与现有 `policy_lease` 的区别

现有 `governance/src/lease-v1.ts` 的 `policy_lease` 是 HMAC、动作级、可吊销的离线授权租约（字段：tenant/node/instance/role/action/dataScope/expiresAt）。本契约的 SessionLease 是**会话级、Ed25519 签名、与 SessionManifest digest 绑定、可续租、带 revocation epoch** 的租约。二者不复用同一表/密钥；实现时新增表，避免改变现有 `policy_lease` 语义（OQ-42 一并确认）。

## 6. 验签与校验算法

### 6.1 DSH 侧（装载前）

```text
1. 收 Manifest → 检查 schemaVersion 受支持（不支持的次版本拒绝，不降级解析）
2. 复算 contentDigest（排除 digest/signature）→ 与响应头/字段一致
3. 查信任库 keyId + purpose=session-manifest → Ed25519 验签（域分隔输入）
4. 校验 audience == 本资源 resourceId；tenantId 一致
5. 校验 lease.expiresAt > now，nonce 未使用过
6. 校验每 entry 的 digest 格式；按 delivery 拉取后复算内容 digest
7. 全部通过才进入 LOADING；任一失败 → LOAD_FAILED（fail-closed）
```

### 6.2 EAAGP 侧（Ready 校验）

见 [ready-evidence-schema.md](./ready-evidence-schema.md) §5；激活 Lease 前必须同时满足：

- Ready 签名有效（purpose=`ready-evidence`，keyId 属于该 resource 的受信密钥）
- `sessionManifestDigest`、`sessionId`、`resourceId`、`lease.nonce` 与签发记录一致
- 强制项全部 `LOADED` 且 digest 逐一匹配
- PEP 证据有效、runtimeConfig 已应用、资源仍 REGISTERED/attested
- 未超出装载超时；Manifest 未被 `SUPERSEDED`

## 7. 失败矩阵

| 失败 | 代码 | 强制/可选 | 会话表现 | 处理 |
|---|---|---|---|---|
| ReleaseManifest 验签失败 | `MF_SIGNATURE_INVALID` | 强制 | 不创建 Session | fail-closed；审计 |
| ReleaseManifest digest 不符 | `MF_DIGEST_MISMATCH` | 强制 | 不创建 Session | 重新签发或人工介入 |
| Release 不可部署/未批准 | `MKT_NO_DEPLOYABLE_RELEASE` | 强制 | 409 | 不解析、不回退旧版 |
| Grant 非 ACTIVE/岗位失效 | `GRANT_NOT_ACTIVE` | 强制 | 403 | 拒绝创建 |
| 能力裁剪越界 | `SM_CAPABILITY_ESCALATION` | 强制 | 签发失败 409 | 审计告警 |
| SessionManifest 验签失败 | `SM_SIGNATURE_INVALID` | 强制 | LOAD_FAILED | 终止，可重试 |
| 强制 entry 缺失/digest 不符 | `LOAD_MANDATORY_FAILED` | 强制 | 不 Ready | 不回退旧版本 |
| 可选 entry 失败 | `LOAD_OPTIONAL_FAILED` | 可选 | `DEGRADED`（需显式记录；DD-31 待确认） | 记录降级清单 |
| 装载超时 | `LOAD_TIMEOUT` | 强制项→失败 | LOAD_FAILED | 重试上限后终止（OQ-43） |
| Lease 过期未续租 | `LEASE_EXPIRED` | 强制 | OFFLINE_HALTED/TERMINATED | fail-closed |
| Manifest 被新件取代 | `SM_SUPERSEDED` | 强制 | 拒绝继续装载/续租 | 新建会话 |
| 未知字段/版本 | `MF_UNSUPPORTED_VERSION` | 强制 | 拒绝 | 不降级解析 |

## 8. 版本、兼容与弃用

- Schema 版本独立于 Release 版本；`schemaVersion` 出现在签名输入，防降级。
- 旧 Manifest 读取兼容窗口：至少一个发布周期；窗口结束后 `410 MF_RETIRED`。
- `market-install` 历史快照不生成 ReleaseManifest（Session 线不产生 per-user 快照，M-03）；Event 池级部署历史可回读 RBR Release 原文，不伪造 Manifest。
- 弃用策略：新字段先"可选新增 + 双写读"；破坏性变更走 ADR + 一个版本迁移期。

## 9. 安全要求

1. **信任库分发**：DSH 通过带外配置（类似现有 `release-trusted-public-keys.json`）获得公钥；不得通过 Manifest 自证公钥。轮换需重叠窗口。
2. **密钥用途隔离**：见 §2.2；跨用途 keyId 复用视为配置错误。
3. **防重放**：Lease `(leaseId, sequence)`、Ready `nonce` 单次、Manifest `(sessionId, digest)` 唯一；服务端保存已用 nonce 至少一个 Lease TTL。
4. **防降级**：拒绝未知 schemaVersion/未知顶层字段；拒绝空强制清单。
5. **最小暴露**：Manifest 不返回给非绑定资源；审计记录不落敏感原文。
6. **签名算法**：Ed25519（复用现状）；未来算法升级需新 `alg` 值 + ADR。
7. **密钥泄露处置**：撤销 keyId → 信任库移除 → 现有 Lease 在下一个 TTL 内 fail-closed；不提供"静默忽略验签"开关。

## 10. 开放决策

| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-42 | SessionManifest/Lease/Ready/ToolGrant 密钥归属、轮换、信任分发 | 复用 Ed25519 体系，按 purpose 分密钥；发布签名密钥与服务端会话密钥分离 | Human + SEC |
| OQ-43 | 装载超时/重试/PARTIAL | 默认 120s；强制项失败不重试同一 Manifest；重试换新 nonce；可选降级显式 | Human |
| DD-31 | 部分装载/降级是否允许 | 建议：强制项失败=不 Ready；可选失败=显式 DEGRADED 且可审计，不静默 | Human（PENDING） |
| OQ-36 | 强制/可选最终清单 | 建议 Role/Skill/Tool/Policy/Runtime 强制，KB/Memory 可选，Model 视角色声明 | Human |
| OQ-29 | 资源 attestation 字段与强度 | 见 [execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md) | SEC + Human |
| OQ-28 | 组织岗位数据源 | 建议 SEC 提供岗位与人员归属同步，MKT 建只读投影；见 usage-grant 契约 | SEC + Human |

## 11. 追溯

| 决策/需求 | 落点 |
|---|---|
| DD-24 固定版本/禁 latest | §4.1 版本解析、§4.2 resolvedVersion |
| DD-25 Tool/Policy/Runtime 强制 | §3.3 默认强制表 |
| DD-26 三执行模式 | §3.3 TOOL entry、§4.2 toolExecutionModes |
| DD-27 secretRef | §3.3 KB/Model、§9.5 |
| DD-28 Ready 证据 | §6.2、[ready-evidence-schema.md](./ready-evidence-schema.md) |
| DD-29 两级 Manifest | 全文 |
| DD-30 8 步流程 | §4.1 |
| DD-31 失败/部分装载 | §7、OQ-43 |
| M-02 能力裁剪只减不增 | INV-05、§4.2 字段规则 2 |
| M-03 无 per-user 安装 | §8 弃用与历史兼容 |
| M-07 立即终止 | §5.3 撤销、termination 契约 |
| REQ-MKT-005/006/008/009 | 版本固定、证据、授权分离、审计 |
| TG-10 版本化 preset | §4.2 resolvedVersion + [adr-drafts.md](./adr-drafts.md) ADR-MKT-08 |
| TG-12 Skill 内容解析 | §3.3 SKILL entry + ADR-MKT-10 |

## 12. NOT RUN / 待验证

- `NOT RUN`：未执行任何签名/验签代码；未连接数据库；未在真实 DSH 上装载 Manifest。
- 待验证：DSH 当前版本是否支持按会话读取资源侧签名文件与插件注入（依赖 TG-11 探测）；`package_release` 各状态下 ReleaseManifest 的生成时机需与 RBR 确认；生产 `RELEASE_SIGNING_*` 密钥的实际归属。
