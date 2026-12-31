# GAPA-R4-01 签名覆盖的 Manifest 字段清单（v2 正式冻结版）

| 项 | 内容 |
|---|---|
| 文档 ID | `GAPA-R4-01-MANIFEST-FIELD-LIST-V2-2026-12-31` |
| 规范版本 | `v2`（`eaagp.release-manifest/v2`、`eaagp.session-manifest/v2`、`eaagp.build-content-digest/v2` 与 Ontology 摘要绑定） |
| 状态 | **Frozen（正式冻结）** |
| 冻结日期 | `2026-12-31` |
| 批复人与依据 | **Owner / Human** 于 `2026-12-31 15:29 CST` 正式书面批复（任务总控 `msg_2b947d239388`），采纳 [`M4-16-gapa-r4-01-adr0025-finalization-proposal.md`](../ops/m4-joint-gate-7-offline-20261230/M4-16-gapa-r4-01-adr0025-finalization-proposal.md) 定稿提案并正式冻结本清单 v2 与 ADR-0025 |
| 绑定 ADR | [`docs/adr/0025-manifest-signedat-binding.md`](../adr/0025-manifest-signedat-binding.md)（状态：**`Accepted / Frozen`**，`2026-12-31`） |
| 取代草案 | `.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md`（`GAPA-R4-01-DRAFT-2026-12-12`，v1 历史草案） |
| 冻结代码基线 | `9612dec37de5c5f77e598af7da846404f7e551a5`（R4-01 四项整改合入不晚于 `34d4c515`，2026-12-14） |
| 诚实边界 | 本规范冻结确认 v2 字段清单、签名字节布局与本机追加边界已正式定稿，不单独声称 M4 Joint Gate PASS 或生产准入（生产仍为 `NOT ADMITTED`） |

## 0. 读法与三层范围

`Manifest` 在装载链上分三层出现，三层均纳入本冻结清单并保持独立签名边界：

| 层 | 对象 | 当前新签发 Schema（兼容历史只读） | 签名者 | 节点是否直接验 | 清单定位 |
|---|---|---|---|---|---|
| L1 | `ReleaseManifest` | `eaagp.release-manifest/v2`（兼容只读 `v1`） | A 的 `release-manifest` 签名密钥 | 否；治理面签发 `SessionManifest` 时验 | 资产集合权威 |
| L2 | `SessionManifest` | `eaagp.session-manifest/v2`（兼容只读 `v1`） | 治理面 `session-manifest` 签名密钥 | 是（会话 E-02） | 节点实际消费的授权对象 |
| L3 | `BuildArtifact` canonical payload + `PackageRelease` 签名 | `PackageRelease` `schemaVersion=1`；`BuildArtifact` `v1`/`v2`（knowledge）+ Ontology 一致性/摘要绑定 | release 签名密钥 | 是（Release 签名 + 摘要复算） | 实际激活工件边界 |

- `本机追加`（local append）指节点在 L2 验签、L3 摘要校验通过之后，写入本地 Cordis patch 或本地状态的内容；它不是 L1/L2/L3 的签名对象。
- “资产条目”指 `entries[]` 中每一个 `(type, ref, version, digest)` 组合；本机追加不得增加、删除、替换或重排这些组合。

## 1. v2 摘要与签名规则（冻结口径）

三端共享且字节完全一致的实现位置：
- `governance/src/delivery/schema.ts:93-100`（`signatureMaterial`）
- `governance/src/asset-production.ts:819-826`（`manifestSignatureInput`）
- `node-agent/session-protocol.mjs:185-192`（`signatureInput`）

规则如下：

1. **Canonical JSON**：对象键排序、`undefined` 省略、数组内 `undefined` 转 `null`，再取 SHA-256（`sha256:<64 位小写十六进制>`）。
2. **Body Digest**：计算对象摘要时排除 `contentDigest` 与 `signature` 两个字段；其余 body 字段全部参与。
3. **域分隔签名输入（ADR-0025 v2 冻结）**：
   - **v2（当前新签发默认）**：`EAAGP/<schemaVersion>/<purpose>\n<contentDigest>\n<signedAt>`，Ed25519，base64url。
     - L1：`purpose=release-manifest`，`schemaVersion=eaagp.release-manifest/v2`。
     - L2：`purpose=session-manifest`，`schemaVersion=eaagp.session-manifest/v2`。
     - `signedAt` 必须严格匹配 UTC 毫秒正则 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$`；缺失或格式非法在进入 `edVerify` 前即报 `422 SIG_SIGNED_AT_INVALID`（节点装载侧收敛为 `SM_SIGNATURE_INVALID`）；禁止任何规范化改写，禁止 v2 验签失败后回退 v1。
   - **v1（历史只读兼容）**：`EAAGP/<schemaVersion>/<purpose>\n<contentDigest>`。已存 v1 不迁移、不重写，继续按旧字节验签；已存 v1 的 `signedAt` 仍在签名外（显式残余，不宣称受签名保护）。
4. **密钥一致性门（R4-01 P0 已落地）**：`body.signingKeyId` 必须与 `signature.keyId` 完全一致；不一致 fail-closed：
   - L1：`422 MF_SIGNING_KEY_MISMATCH`（`governance/src/asset-production.ts:843-845`）；
   - L2：`SM_SIGNING_KEY_MISMATCH`（`governance/src/delivery/schema.ts`、`node-agent/session-protocol.mjs`）。
5. **本机不得重签**：本机没有治理面/发布私钥，追加项不得自称已签名，也不得写回 A 的 Release。

## 2. L1 `ReleaseManifest` 字段（v2 冻结）

以下字段来自 `governance/src/asset-production.ts` 的 `issueReleaseManifest`（`buildBody`）。除特别标注外，均经 `contentDigest` 纳入签名：

| 字段 | 形态 / 来源 | 是否在签名内 | 说明 |
|---|---|---|---|
| `schemaVersion` | 常量 `eaagp.release-manifest/v2`（历史只读 `v1`） | 是 | 域分隔与版本门字段 |
| `releaseManifestId` | `rmf...` | 是 | Manifest 自身 ID；重签会变化 |
| `tenantId` | role definition 的租户 | 是 | 租户绑定 |
| `roleId` | `role_package.role_id` | 是 | 岗位 |
| `roleRevision` | `role_package.version_label` | 是 | 精确版本标签，禁止 `latest` |
| `rolePackageId` | `role_package.id` | 是 | 岗位包 ID |
| `rolePackageDigest` | `role_package.content_digest` | 是 | 岗位包摘要 |
| `releaseId` | `package_release.id` | 是 | 被签发的 Release |
| `releaseContentDigest` | `package_release.content_digest` | 是 | Release 摘要 |
| `artifactId` | `build_artifact.id` | 是 | 工件 ID |
| `artifactDigest` | `build_artifact.content_digest` | 是 | 工件摘要 |
| `compilerVersion` | `build_artifact.compiler_version` | 是 | 编译器版本 |
| `runtimeRequirements` | `role_package.runtime_requirements` | 是 | 运行时要求对象 |
| `entries` | 签发时采集的条目数组 | 是 | 已签资产版本集合；见 §3 |
| `policyRef` | `{policyVersion, digest}` | 是 | 策略引用与摘要 |
| `evaluationRunId` | 绑定的评估 run ID | 是 | INV-06 评估绑定 |
| `evaluationDigest` | 评估子集的 canonical 摘要 | 是 | 评估绑定摘要 |
| `createdAt` | 签发时间（ISO） | 是 | 与存储外层同名字段独立 |
| `createdBy` | 签发主体 | 是 | 同上 |
| `signingKeyId` | 签发密钥 ID | 是 | 必须等于 `signature.keyId`，否则 `422 MF_SIGNING_KEY_MISMATCH` |
| `contentDigest` | 上述 body 的摘要 | **被签名值**（不计入自身摘要） | Ed25519 签名输入第 2 行 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **信封不参与 body digest；v2 下 `signedAt` 进入签名输入第 3 行** | `purpose=release-manifest`；`keyId === signingKeyId`；v2 下篡改 `signedAt` 必致验签失败（已存 v1 保持旧口径） |

`manifestEnvelope` 外层字段（存储/展示元数据，非签名 body）：

| 外层字段 | 是否在签名内 | 说明 |
|---|---|---|
| `manifest` | 是（原样内嵌） | 上述完整签名对象 |
| `contentDigest` | 是（被签名值） | 必须与内嵌 `manifest.contentDigest` 相等 |
| `status` | **否** | `ACTIVE/SUPERSEDED` 等存储状态 |
| `supersededBy` | **否** | 存储元数据 |
| `createdAt` / `createdBy` | **否** | 外层副本；授权与审计以签名 body 内字段为准 |

## 3. L1 `entries[]` 字段

`entries` 为有序数组，数组顺序参与 canonical JSON（重排即改变 `contentDigest`）。条目上限 512，序列化 Manifest 上限 256 KiB。

公共字段：

| 字段 | 是否在签名内 | 说明 |
|---|---|---|
| `type` | 是 | `ROLE/SKILL/TOOL/KNOWLEDGE/CONTEXT/ONTOLOGY/POLICY/RUNTIME`；`KB/MEMORY` 仅历史只读，新构建禁止 |
| `ref` | 是 | 资产 ID / 角色 ID / 策略或运行时引用 |
| `version` | 是 | 精确版本，禁止 `latest` |
| `digest` | 是 | 条目内容摘要（`sha256:<64 hex>`） |
| `delivery` | 是 | `CONFIG/ARTIFACT/GATEWAY/CONNECTOR/REFERENCE`，须匹配类型矩阵 |
| `mandatory` | 是 | 强制项；可选失败只能显式降级 |
| `metadata` | 是 | 类型化附加字段；整体参与摘要 |
| `assetVersionId` | 是（如存在） | `SKILL/TOOL/ONTOLOGY/KNOWLEDGE/CONTEXT` 携带 |

按类型补充字段：

| `type` | 关键字段 | 备注 |
|---|---|---|
| `ROLE` | `ref=role_id`、`version=roleRevision`、`digest=rolePackageDigest`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `roleSpecDigest/behaviorRulesDigest/ioConstraintsDigest` |
| `SKILL` | `assetVersionId`、`delivery=ARTIFACT`、`mandatory=true` | `digest=bundle.contentDigest`；`metadata` 含 `contentDigest/entry/filesDigest/mediaType/size` |
| `TOOL` | `assetVersionId`、`delivery=GATEWAY` 或 `CONNECTOR`、`mandatory=true` | `digest=asset_version.content_digest`；`metadata` 含 `runtimeToolName/schemaDigest/executionMode/riskClass/namespace/paramConstraintsDigest` |
| `ONTOLOGY` | `assetVersionId`、`delivery=ARTIFACT`、`mandatory=true` | `digest=compiledDigest`；`metadata` 含 `schemaVersion/compilerVersion/domain/sourceDigest/contentDigest/objectCount/propertyCount/toolRefs[]` 等 |
| `KNOWLEDGE` | `assetId`、`assetVersionId`、`indexBuildId`（非空）、`providerRef`、`accessScope`、`required`、`delivery=REFERENCE` | 只登记引用，无正文；`required === mandatory` |
| `CONTEXT` | 同 `KNOWLEDGE`，但 `indexBuildId` 必须为 `null` | 只登记引用，无正文；`metadata` 白名单自 PR #164 (`8e6f339d`) / PR #166 (`cd4ee0ea`) 包含 `verificationDigest` 与 `evaluationRunId`（空值统一报 `MF_INVALID_CONTEXT_ENTRY`） |
| `POLICY` | `ref=policy.<roleId>`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `policyRef/policyVersion/grantId/pdpPoints` |
| `RUNTIME` | `ref=runtime_type`、`version=runtime_version`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `runtimeConfigDigest/timeoutMs/maxConcurrency/resourceLimits/offlinePolicy` |

`KNOWLEDGE/CONTEXT` 的 `metadata` 执行白名单与 8 KiB 上限，拒绝正文、秘密、endpoint 与用户清单类键。治理面在签发时追加 `ONTOLOGY/KNOWLEDGE/CONTEXT` 闭包会重新计算 `contentDigest` 并重签（旧 `ACTIVE` 置 `SUPERSEDED`），属于治理面签发而非本机追加。

## 4. L2 `SessionManifest` 字段（v2 冻结）

以下字段来自 `governance/src/delivery/session-manifest.ts` 的 `buildSessionManifest`。除特别标注外，均经 `contentDigest` 纳入签名：

| 字段 | 形态 / 来源 | 是否在签名内 | 说明 |
|---|---|---|---|
| `schemaVersion` | `eaagp.session-manifest/v2`（历史只读 `v1`） | 是 | 非 v1/v2 一律报 `MF_UNSUPPORTED_VERSION`，不降级 |
| `sessionManifestId` | `sman...` | 是 | Manifest 自身 ID |
| `sessionId` | 会话 ID | 是 | 会话绑定 |
| `tenantId` | 来自 `ReleaseManifest` | 是 | 租户绑定 |
| `principal` | `{userId, orgPositionIds, subjectType, displayRef?}` | 是 | 主体快照 |
| `resource` | `{resourceId, attestationDigest, runtimeVersion}` | 是 | 资源绑定 |
| `roleId` / `roleRevision` | 来自 `ReleaseManifest` | 是 | 岗位与精确版本 |
| `releaseId` | 来自 `ReleaseManifest` | 是 | 被消费的 Release |
| `releaseManifestId` | 来自 `ReleaseManifest` | 是 | 权威 Manifest ID |
| `releaseManifestDigest` | 对 `ReleaseManifest` 复算的 body digest | 是 | 与 L1 的强绑定 |
| `resolvedVersion` | `{releaseId, revision, digest, reason}` | 是 | 解析结果 |
| `entries` | 经能力门/Grant 门裁剪后的条目子集 | 是 | 节点不得在本地补回被裁条目；见 §5 |
| `authorization` | `{grantId, grantDigest, allowedCapabilities, policyVersion, toolExecutionModes, dataFlowPolicy, offlinePolicy}` | 是 | 授权快照；唯一授权依据 |
| `runtimeConfig` | `{timeoutMs, maxConcurrency, resourceLimits, digest}` | 是 | 运行时配置快照 |
| `modelProfile` | 对象或 `null` | 是 | 模型 Profile 引用 |
| `memoryRefs` / `kbRefs` | 历史只读 | 是 | 新构建不产生 |
| `lease` | `{leaseId, issuedAt, expiresAt, renewAfter, nonce, audience, sequence}` | 是 | Manifest 内 Lease 摘要块（独立签名见 `session-lease`） |
| `revocationEpoch` | 整数 | 是 | 撤权纪元 |
| `createdAt` | ISO 时间 | 是 | 签发时间 |
| `signingKeyId` | 治理面签名密钥 ID | 是 | 必须等于 `signature.keyId`，否则 `SM_SIGNING_KEY_MISMATCH` |
| `contentDigest` | body 摘要 | **被签名值**（不计入自身摘要） | Ed25519 签名输入第 2 行 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **信封不参与 body digest；v2 下 `signedAt` 进入签名输入第 3 行** | `purpose=session-manifest`；`keyId === signingKeyId`；v2 下篡改 `signedAt` 必致 `SM_SIGNATURE_INVALID` |

E-02 外层副本隔离（R4-01 P1 已落地）：
- `node-agent/session-client.mjs`（`assertOuterCopyConsistent` 7 字段重叠门）与 `node-agent/node-agent.mjs`（`verifySignedLeaseBinding`）已强制校验外层 `session`/`lease` 副本与已验签对象一致；任何外层篡改 fail-closed，授权只以已验签 `manifest` 与已验签 `lease` 为准。
- `X-EAAGP-Manifest-Digest` 响应头保持可选；存在时必须与复算 `contentDigest` 逐字一致。

## 5. L2 `entries[]` 节点校验矩阵

节点在 `node-agent/session-protocol.mjs` 对全部条目执行与治理面一致的 fail-closed 复检：

| 字段 | 是否在签名内 | 节点校验 |
|---|---|---|
| `type` | 是 | 必须为已知 typed delivery 类型；未知类型 fail-closed |
| `ref` | 是 | 非空字符串 |
| `version` | 是 | 非空，禁止 `latest` |
| `digest` | 是 | `sha256:<64 位小写十六进制>` |
| `delivery` | 是 | 必须在 `DELIVERY_BY_TYPE[type]` 内 |
| `mandatory` | 是 | 布尔值 |
| `metadata` | 是 | `ONTOLOGY` 要求 `schemaVersion/sourceDigest/compilerVersion/toolRefs[]`；`KNOWLEDGE/CONTEXT` 执行白名单（含 `CONTEXT` 的 `verificationDigest`/`evaluationRunId`，空值报 `MF_INVALID_CONTEXT_ENTRY`）与 8 KiB 上限 |
| `assetVersionId` | 是（如存在） | `SKILL/TOOL/ONTOLOGY/KNOWLEDGE/CONTEXT` 必填；`KNOWLEDGE/CONTEXT` 必须等于 `<ref>@<version>` |
| `assetId` / `indexBuildId` / `providerRef` / `accessScope` / `required` | 是（`KNOWLEDGE/CONTEXT`） | `assetId === ref`；`KNOWLEDGE` `indexBuildId` 非空、`CONTEXT` 必须为 `null`；`providerRef` 匹配 `<name>@<semver>`；`required === mandatory` |

## 6. L3 `BuildArtifact` 与 `PackageRelease` 签名

节点下载 `BuildArtifact` 后执行两步强制校验：

1. **Release 签名**：`PackageRelease.signature`（`ed25519:<keyId>:<base64url>`），签名输入为 canonical JSON：`{schemaVersion: 1, releaseId, artifactId, contentDigest}`。
2. **工件摘要复算与 Ontology 一致性保护（R4-01 P0 已落地）**：`artifactPayload(full)` 复算摘要必须等于 `full.content_digest` 及期望 Release `content_digest`：
   - 基础字段：`patch`、`profileBundleRefs`、`compilerVersion`、`runtimeVersion`；
   - `v2`（knowledge 非空，ADR-0020）：追加 `contentDigestSchema: 'eaagp.build-content-digest/v2'` 与规范排序的 `knowledge[]`；
   - `ontologies[]` 一致性/摘要保护：由 `node-agent/session-loader.mjs`、`node-agent/ontology-provider.mjs`（单测 `node-agent/test/ontology-failclosed.test.mjs`、`node-agent/test/ontology-consume.test.mjs`、`governance/test/r4-01-ontology-digest.test.mjs`）保证 `dependency_manifest.ontologies[]` 与已签内容严格一致，缺证据或篡改即 fail-closed 拒绝 Ready。

## 7. 本机追加项（未签名白名单边界）

以下各项均在 L2 验签与 L3 摘要校验通过之后于本机生成或追加，**不在任何签名内**，不得冒充已签资产或写回治理面：

| 本机项 | 内容 | 是否在签名内 | 约束 |
|---|---|---|---|
| `dshSecurityPatch()` | 7 行安全关闭项（`session-log-deepseek`、`plugin-package-inventory-deepseek`、`session-persistence-jsonl`、`session-projection-cache`、`session-telemetry-otel`、`schedule`、`tool-schedule`） | **否（本机追加且未签名）** | 只关闭、不打开；严禁按 `id`/`name` 遮蔽或覆盖已签 `patch` 行 |
| ERP / QMS MCP 注册行 | `erp-mcp-client` / `qms-mcp-client` + 可选 scope 行（仅当本地注册状态为 `registered`） | **否（本机追加且未签名）** | 严格限定为本地运行时配置，不属于已签资产或 Release 证据；不含 token/会话明文 |
| `localize()` | `@mfg/*` 改写为本地 `file://` 路径 | **否（本机路径解析）** | 不改签名 body，不生成新资产版本 |
| `cordis.patch.yml` / `package.json` / `active.json` / `previous.json` | 本地生成物与激活指针 | **否（本地状态）** | 必须可区分已签与本机追加来源 |
| nonce 存储 / 资源身份密钥 / outbox / ontology store / Ready 证据 | 本地运行态与独立签名 | **否（非 Manifest 签名）** | 独立身份或本地事实，不替代 L1/L2/L3 签名 |
| E-02 外层 `session` / `lease` / `serverTime` / `X-EAAGP-Manifest-Digest` | 传输外层 | **否（传输层）** | 已由 7 字段重叠门校验一致；不作为独立授权依据 |

## 8. 反向要求（冻结不变式）

1. **不得增删/重排已签资产条目**：`(type, ref, version, digest)` 集合与签名 Manifest 严格一致。
2. **不得改写签名 body 或信封 `signedAt`（v2）**：任何篡改必须 fail-closed。
3. **不得重签或冒充签名**：本机追加项不得标记为已签资产或写回治理面 Release/Manifest。
4. **只允许白名单追加且严禁遮蔽已签行**（Owner 2026-12-12 既有决定延续冻结）：本机追加行的 `id`/`name` 不得与已签 `patch` 行冲突。
5. **只关闭，不打开**：安全关闭项不得放宽数据出口或降级保护；本地配置与签名冲突时 fail-closed。
6. **可选降级不等于删条目**：可选条目失败只能记入 `degraded[]`，强制条目失败必须 `FAILED`。
7. **禁止 v2 回退 v1**：v2 验签失败或 `signedAt` 非法绝不得回退至 v1 签名输入。

## 9. `GAPA-R4-01` §11 四项整改落地核对表（截至冻结基线 `9612dec3`）

| §11 整改项 | 优先级 | 仓内实现与验证位置 | 冻结状态 |
|---|---|---|---|
| **1. `signingKeyId === signature.keyId` 一致性** | P0 | `governance/src/asset-production.ts:843-845`（`MF_SIGNING_KEY_MISMATCH`）；`governance/src/delivery/schema.ts`、`node-agent/session-protocol.mjs`（`SM_SIGNING_KEY_MISMATCH`） | 已合入（不晚于 `34d4c515`）并纳入 v2 冻结 |
| **2. `dependency_manifest.ontologies[]` 摘要/一致性保护** | P0 | `node-agent/session-loader.mjs`、`node-agent/ontology-provider.mjs`、`node-agent/test/ontology-failclosed.test.mjs`、`node-agent/test/ontology-consume.test.mjs`、`governance/test/r4-01-ontology-digest.test.mjs` | 已合入（不晚于 `34d4c515`）并纳入 v2 冻结 |
| **3. `signedAt` 完整性绑定（ADR-0025 v2）** | P1 | `governance/src/delivery/schema.ts:93-100`、`governance/src/asset-production.ts:819-826`、`node-agent/session-protocol.mjs:185-192`；`governance/test/signedat-integrity.test.mjs`、`node-agent/test/session-manifest.test.mjs` | 已合入（不晚于 `34d4c515`），随 ADR-0025 正式冻结 |
| **4. E-02 外层 `session`/`lease` 副本隔离** | P1 | `node-agent/session-client.mjs`（`assertOuterCopyConsistent` 7 字段门）、`node-agent/node-agent.mjs`（`verifySignedLeaseBinding`）；`node-agent/test/e02-copy-isolation.test.mjs`、`node-agent/test/e02-overlap-fields.test.mjs` | 已合入（不晚于 `34d4c515` + PR #179 `bfe87d30`）并纳入 v2 冻结 |

## 10. 显式残余披露与后置加固项

本冻结规范不掩盖以下已知边界（与 [`docs/adr/0025-manifest-signedat-binding.md`](../adr/0025-manifest-signedat-binding.md) 保持 100% 一致）：

1. **已存 v1 残余**：历史上以 `eaagp.release-manifest/v1` / `eaagp.session-manifest/v1` 签发的存量对象不迁移、不重写，其 `signedAt` 仍在签名外。
2. **非 Manifest 对象的 `signedAt`**：`session-lease`、`ready-evidence`、`tool-grant` 仍使用 v1 域分隔输入，`signedAt` 仍在签名外。
3. **M4 后置非阻断加固项（同 ADR-0025 末节）**：
   - `verifyReleaseManifest` 尚未对未知 `schemaVersion` 预先拒绝（`SessionManifest` 已报 `MF_UNSUPPORTED_VERSION`）；
   - `withKnowledgeContextEntries` 仅对 `v2` base 用 v2 重签；
   - `signManifestBody(digest, env)` 缺省 `schemaVersion` 仍为 v1（兼容旧手写夹具）。
4. **M3 / M4 影响边界**：ADR-0025 与本清单 v2 的冻结不改变任何一字节签名逻辑，不触发 M3 旧证据失效；M4 Joint Gate 四列同链实测仍须在统一候选镜像与冻结 commit 上独立完成。
