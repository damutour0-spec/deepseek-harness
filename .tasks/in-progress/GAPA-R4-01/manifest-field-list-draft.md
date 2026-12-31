# GAPA-R4-01 签名覆盖的 Manifest 字段清单（2026-12-12 历史草案 — 已被 v2 冻结版取代）

> **状态说明（2026-12-31）**：本文件为 2026-12-12 `GAPA-R4-01.DRAFT` 历史草案归档，已被 Owner 于 `2026-12-31 15:29 CST`（任务总控 `msg_2b947d239388`）正式批准冻结的 **[`docs/contracts/manifest-field-list-v2.md`](../../../docs/contracts/manifest-field-list-v2.md)**（状态：`Frozen`）及 **[`docs/adr/0025-manifest-signedat-binding.md`](../../../docs/adr/0025-manifest-signedat-binding.md)**（状态：`Accepted / Frozen`）取代。以下正文仅作历史追溯保留，现行权威规范以 `docs/contracts/manifest-field-list-v2.md` 为准。

| 项 | 内容 |
|---|---|
| 文档 ID | `GAPA-R4-01-DRAFT-2026-12-12` |
| 状态 | **已接受（有条件）**。Owner 于 2026-12-12 确认现状字段清单与签名边界。接受不表示签名设计通过安全验收，不是 M4 通过，也不改变任何已签发 Manifest。`GAPA-R4-01.DRAFT` 可标 DONE；父任务 `GAPA-R4-01` 仍不是完成。测试 **NOT RUN** |
| 日期 | 2026-12-12（Owner 决定同日） |
| 任务 | `GAPA-R4-01.DRAFT`（M2 计划 §4.1）。本修订后该草案单可标 DONE |
| 基线 | `feat/eaagp001-ontology-skill` @ `aab43e7`（PR #64 只合入 M2 计划；代码事实与计划基线 `c36d07b` 相同）。本修订从含 `e01d5e0` 的主线尖端写出，不改代码事实 |
| 性质 | 只改 `.tasks/in-progress/` 下的本清单与必要索引。不改 `node-agent/node-agent.mjs`、`node-agent/session-client.mjs`、`governance/src/asset-production.ts`、产品/测试代码、冻结正文或迁移；不连生产；不做装载实验；不代签 |
| 依据 | `.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1；`.tasks/in-progress/GAP-A/remediation-plan-v1.md` §`GAPA-R4-01`；REQ-SEC-007、REQ-FLT-005 |
| 反向要求 | 本机 patch 不得增删已签资产条目；见 §8。Owner 明确禁止覆盖已签行 |
| 接受记录 | Owner / Human，2026-12-12，**有条件接受**。Worker 不代签。接受范围见 §10 与 §11 |

## 0. 读法与范围

`Manifest` 在装载链上分三层出现。三层均纳入本清单。本清单分开列字段，不把三层混成一个签名。

| 层 | 对象 | 签名者 | 节点是否直接验 | 清单中的称法 |
|---|---|---|---|---|
| L1 | `ReleaseManifest`（`eaagp.release-manifest/v1`） | A 的 `release-manifest` 签名密钥 | 否；治理面签发 SessionManifest 时验 | 资产集合权威 |
| L2 | `SessionManifest`（`eaagp.session-manifest/v1`） | 治理面 `session-manifest` 签名密钥 | 是（会话 E-02） | 节点实际消费的授权对象 |
| L3 | `BuildArtifact` 的 canonical payload + `PackageRelease` 签名 | release 签名密钥 | 是（Release 签名 + 摘要复算） | 实际激活工件边界 |

`本机追加`（local append）指：节点在 L2 验签、L3 摘要校验通过之后，写入本地 Cordis patch 或本地状态的内容。它不是 L1/L2/L3 的签名对象。

本清单的“资产条目”指 `entries[]` 中每一个 `type + ref + version + digest` 组合。本机追加不得增加、删除、替换或重排这些组合。

## 1. 摘要与签名规则

三层共用的规则（代码位置：`governance/src/asset-production.ts`、`governance/src/delivery/session-manifest.ts`、`node-agent/session-protocol.mjs`）：

1. **canonical JSON**：对象键排序、`undefined` 省略、数组内 `undefined` 转 `null`，再取 SHA-256（`sha256:<64 位小写十六进制>`）。
2. **body digest**：计算对象摘要时排除 `contentDigest` 与 `signature` 两个字段；其余字段都参与。
3. **域分隔签名输入**：`EAAGP/<schemaVersion>/<purpose>\n<digest>`，Ed25519，base64url。
   - L1：`purpose=release-manifest`，`schemaVersion=eaagp.release-manifest/v1`。
   - L2：`purpose=session-manifest`，`schemaVersion=eaagp.session-manifest/v1`。
4. **两级绑定**：Ed25519 签名只覆盖 `contentDigest`；`contentDigest` 覆盖 body 的其余字段。签名信封的 `alg`、`keyId`、`purpose`、`signedAt` 不被签名输入覆盖，也不参与 body digest。这是现状。`signedAt` 完整性与 `signingKeyId` 同 `signature.keyId` 的一致性是 §11 的整改，不是已通过的安全设计。
5. **本机不得重签**：本机没有治理面/发布私钥，追加项不得自称已签名，也不得写回 A 的 Release。

## 2. L1 `ReleaseManifest` 字段

以下字段来自 `governance/src/asset-production.ts` 的 `buildBody`（`issueReleaseManifest`）。除特别标注外，都在签名内（经 `contentDigest`）。

| 字段 | 形态 / 来源 | 是否在签名内 | 说明 |
|---|---|---|---|
| `schemaVersion` | 常量 `eaagp.release-manifest/v1` | 是 | 域分隔版本 |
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
| `createdAt` | 签发时间（ISO） | 是 | 注意与存储外层同名字段不是同一份 |
| `createdBy` | 签发主体 | 是 | 同上 |
| `signingKeyId` | 签发密钥 ID | 是 | 现状验证以 `signature.keyId` 查信任库。二者必须一致且验证 fail-closed；该整改不在本卡，见 §11 |
| `contentDigest` | 上述 body 的摘要 | **被签名值**（不计入自身摘要） | Ed25519 直接签这个值 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **签名信封，不参与 body digest** | `purpose` 必须为 `release-manifest`。现状 `signedAt` 不被签名输入覆盖；完整性整改见 §11，本行只记现状 |

`manifestEnvelope` 返回的外层字段是存储/展示元数据，不是签名 body 的一部分：

| 外层字段 | 是否在签名内 | 说明 |
|---|---|---|
| `manifest` | 是（原样内嵌） | 上面那份签名对象 |
| `contentDigest` | 是（被签名值） | 与内嵌 `manifest.contentDigest` 相同 |
| `status` | **否** | `ACTIVE/SUPERSEDED` 等存储状态 |
| `supersededBy` | **否** | 存储元数据 |
| `createdAt` / `createdBy` | **否** | 外层副本；签名 body 内另有同名字段 |

## 3. L1 `entries[]` 字段

`entries` 是数组，数组顺序参与 canonical JSON，因此**重排也会改变 `contentDigest`**。条目上限 512，序列化 Manifest 上限 256 KiB。

公共字段：

| 字段 | 是否在签名内 | 说明 |
|---|---|---|
| `type` | 是 | `ROLE/SKILL/TOOL/KNOWLEDGE/CONTEXT/ONTOLOGY/POLICY/RUNTIME`；`KB/MEMORY` 只读历史，新构建禁止 |
| `ref` | 是 | 资产 ID / 角色 ID / 策略或运行时引用 |
| `version` | 是 | 精确版本，禁止 `latest` |
| `digest` | 是 | 该条目的内容摘要 |
| `delivery` | 是 | `CONFIG/ARTIFACT/GATEWAY/CONNECTOR/REFERENCE`，与类型矩阵一致 |
| `mandatory` | 是 | 强制项；可选失败只能显式降级 |
| `metadata` | 是 | 类型化附加字段；整体参与摘要 |
| `assetVersionId` | 是（如存在） | SKILL/TOOL/ONTOLOGY/KNOWLEDGE/CONTEXT 条目携带 |

按类型补充字段：

| `type` | 关键字段 | 备注 |
|---|---|---|
| `ROLE` | `ref=role_id`、`version=roleRevision`、`digest=rolePackageDigest`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `roleSpecDigest/behaviorRulesDigest/ioConstraintsDigest` |
| `SKILL` | `assetVersionId`、`delivery=ARTIFACT`、`mandatory=true` | `digest=bundle.contentDigest`；`metadata` 含 `contentDigest/entry/filesDigest/mediaType/size` |
| `TOOL` | `assetVersionId`、`delivery=GATEWAY` 或 `CONNECTOR`、`mandatory=true` | `digest=asset_version.content_digest`；`metadata` 含 `runtimeToolName/schemaDigest/executionMode/riskClass/namespace/paramConstraintsDigest` |
| `ONTOLOGY` | `assetVersionId`、`delivery=ARTIFACT`、`mandatory=true` | `digest=compiledDigest`；`metadata` 含 `schemaVersion/compilerVersion/domain/sourceDigest/contentDigest/objectCount/propertyCount/toolRefs[]` 等 |
| `KNOWLEDGE` | `assetId`、`assetVersionId`、`indexBuildId`（非空）、`providerRef`、`accessScope`、`required`、`delivery=REFERENCE` | 只登记引用，无正文；`required` 必须等于 `mandatory` |
| `CONTEXT` | 同 KNOWLEDGE，但 `indexBuildId` 必须为 `null` | 只登记引用，无正文 |
| `POLICY` | `ref=policy.<roleId>`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `policyRef/policyVersion/grantId/pdpPoints` |
| `RUNTIME` | `ref=runtime_type`、`version=runtime_version`、`delivery=CONFIG`、`mandatory=true` | `metadata` 含 `runtimeConfigDigest/timeoutMs/maxConcurrency/resourceLimits/offlinePolicy` |

KNOWLEDGE/CONTEXT 的 `metadata` 有白名单与 8 KiB 上限，正文/秘密/endpoint/用户清单类键会被拒绝。

`entries` 可以由治理面的包装器在签发时追加（例如 ONTOLOGY、KNOWLEDGE、CONTEXT 闭包），追加后重新计算 `contentDigest` 并重新签名，旧 `ACTIVE` 置 `SUPERSEDED`。这属于**治理面签发**，不是本机追加。

## 4. L2 `SessionManifest` 字段

以下字段来自 `governance/src/delivery/session-manifest.ts` 的 `buildSessionManifest`。除特别标注外，都在签名内（经 `contentDigest`）。

| 字段 | 形态 / 来源 | 是否在签名内 | 说明 |
|---|---|---|---|
| `schemaVersion` | `eaagp.session-manifest/v1` | 是 | 域分隔版本 |
| `sessionManifestId` | `sman...` | 是 | Manifest 自身 ID |
| `sessionId` | 会话 ID | 是 | 会话绑定 |
| `tenantId` | 来自 ReleaseManifest | 是 | 租户绑定 |
| `principal` | `{userId, orgPositionIds, subjectType, displayRef?}` | 是 | 主体快照 |
| `resource` | `{resourceId, attestationDigest, runtimeVersion}` | 是 | 资源绑定 |
| `roleId` / `roleRevision` | 来自 ReleaseManifest | 是 | 岗位与版本 |
| `releaseId` | 来自 ReleaseManifest | 是 | 被消费的 Release |
| `releaseManifestId` | 来自 ReleaseManifest | 是 | 权威 Manifest ID |
| `releaseManifestDigest` | 对 ReleaseManifest 复算的 body digest | 是 | 与 L1 的绑定 |
| `resolvedVersion` | `{releaseId, revision, digest, reason}` | 是 | 解析结果 |
| `entries` | 经过能力门/Grant 门裁剪后的条目 | 是 | 会话实际签署的条目；见 §5 |
| `authorization` | `{grantId, grantDigest, allowedCapabilities, policyVersion, toolExecutionModes, dataFlowPolicy, offlinePolicy}` | 是 | 授权快照；`allowedCapabilities` 可含 `knowledge` |
| `runtimeConfig` | `{timeoutMs, maxConcurrency, resourceLimits, digest}` | 是 | 运行时配置快照 |
| `modelProfile` | 或 `null` | 是 | 模型 Profile 引用 |
| `memoryRefs` | 历史只读 | 是 | 新构建不产生 |
| `kbRefs` | 历史只读 | 是 | 新构建不产生 |
| `lease` | `{leaseId, issuedAt, expiresAt, renewAfter, nonce, audience, sequence}` | 是 | Manifest 内的 Lease 摘要块；Lease 自身的签名不在这个块里 |
| `revocationEpoch` | 整数 | 是 | 撤权纪元 |
| `createdAt` | ISO 时间 | 是 | 签发时间 |
| `signingKeyId` | 治理面签名密钥 ID | 是 | 现状与 `signature.keyId` 分开记录。二者必须一致且验证 fail-closed；该整改不在本卡，见 §11 |
| `contentDigest` | body 摘要 | **被签名值**（不计入自身摘要） | Ed25519 直接签这个值 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **签名信封，不参与 body digest** | `purpose=session-manifest`。现状 `signedAt` 不被签名输入覆盖；完整性整改见 §11，本行只记现状 |

说明：

- `entries` 是 ReleaseManifest 条目的**子集**，裁剪发生在签发前的治理面：ONTOLOGY/KNOWLEDGE/CONTEXT 的节点能力门、Grant 的 knowledge 能力门、`accessScope` 校验。裁剪结果进入签名。节点不得把被裁掉的条目在本地“补回来”。
- 会话 E-02 响应的外层 `session`、`lease`、`serverTime` 与 HTTP 头 `X-EAAGP-Manifest-Digest` 不是 Manifest body 的签名字段。授权只以签名 `manifest` 为准。外层 `session`/`lease` 副本不得被当作授权依据，节点不得依赖未签名副本；该要求是 §11 的整改，不是对现状签名的安全验收。`X-EAAGP-Manifest-Digest` 可保持可选；存在时必须与复算值一致。是否强制另行决策，见 §10 Q6。
- `lease` 块在 Manifest 内被签名；节点 Ready 证据另由资源身份密钥签名，是独立签名，不属于本 Manifest。

## 5. L2 `entries[]` 字段

节点在 `node-agent/session-protocol.mjs` 重新校验条目形状，规则与治理面一致：

| 字段 | 是否在签名内 | 节点校验 |
|---|---|---|
| `type` | 是 | 必须是已知 typed delivery 类型，未知类型 fail-closed |
| `ref` | 是 | 非空字符串 |
| `version` | 是 | 非空，禁止 `latest` |
| `digest` | 是 | `sha256:<64 位小写十六进制>` |
| `delivery` | 是 | 必须在 `DELIVERY_BY_TYPE[type]` 内 |
| `mandatory` | 是 | 布尔；默认值按类型 |
| `metadata` | 是 | 类型化；ONTOLOGY 要求 `schemaVersion/sourceDigest/compilerVersion/toolRefs[]`；KNOWLEDGE/CONTEXT 有白名单与大小上限 |
| `assetVersionId` | 是（如存在） | SKILL/TOOL/ONTOLOGY/KNOWLEDGE/CONTEXT 需要；KNOWLEDGE/CONTEXT 还必须等于 `<ref>@<version>` |
| `assetId` | 是（KNOWLEDGE/CONTEXT） | 必须等于 `ref` |
| `indexBuildId` | 是（KNOWLEDGE/CONTEXT） | KNOWLEDGE 非空；CONTEXT 必须为 `null` |
| `providerRef` | 是（KNOWLEDGE/CONTEXT） | 必须匹配 `<name>@<major.minor.patch>` |
| `accessScope` | 是（KNOWLEDGE/CONTEXT） | 声明性，不是授权；语法必须匹配 |
| `required` | 是（KNOWLEDGE/CONTEXT） | 必须等于 `mandatory` |

节点对条目的归一化只影响本地解析，不改变原始签名 Manifest；任何“本地新增/删除/修改条目后再继续装载”的行为都不允许。

## 6. L3 `BuildArtifact` 与 `PackageRelease` 签名

节点下载 BuildArtifact 后做两步：

1. **Release 签名**：`PackageRelease.signature` 形如 `ed25519:<keyId>:<base64url>`，签名输入是 canonical JSON：

   | 字段 | 是否在签名内 | 说明 |
   |---|---|---|
   | `schemaVersion` | 是 | 固定 `1` |
   | `releaseId` | 是 | Release ID |
   | `artifactId` | 是 | 工件 ID |
   | `contentDigest` | 是 | 工件摘要 |

2. **工件摘要复算**：`artifactPayload(full)` 只取以下字段做 canonical 摘要，结果必须等于 `full.content_digest`，并等于期望的 Release `content_digest`：

   | 字段 | 是否在签名内 | 说明 |
   |---|---|---|
   | `patch` | 是（经 `contentDigest` + Release 签名） | `dependency_manifest.patch`，Cordis insert 行 |
   | `profileBundleRefs` | 是 | 运行时 bundle 引用 |
   | `compilerVersion` | 是 | 编译器版本 |
   | `runtimeVersion` | 是 | 运行时版本 |
   | `contentDigestSchema` | 是（v2 时） | `eaagp.build-content-digest/v2` |
   | `knowledge` | 是（v2 且有值时） | 精确知识依赖 `{assetId, assetVersionId, version, digest}`，按 `assetVersionId` 排序去重 |

   注意：`artifactPayload` **不包含** `dependency_manifest.ontologies[]`。该数组由节点在摘要校验后读取，用于本地 Ontology 注入索引；其变化目前主要经 `patch` 中的 ontology provider 行间接绑定。这不是已接受的安全设计。该数组必须进入摘要保护，或证明与已签 patch 的 Ontology Provider 行严格一致；缺证据不得 Ready。整改不在本卡，见 §11。

## 7. 本机追加项（未签名）

以下各项都是节点在验签/摘要通过后本地生成或追加的，**不在任何签名内**。

| 本机项 | 内容 | 是否在签名内 | 约束 |
|---|---|---|---|
| `dshSecurityPatch()` | 7 行安全关闭项，见下表 | **否（本机追加且未签名）** | 只关闭，不打开；不得改已签 `patch` 行 |
| ERP MCP 注册行 | `erp-mcp-client` + 可选 scope 行，仅当本地注册状态为 `registered` | **否（本机追加且未签名）** | 允许追加，严格限定为本地运行时配置，不属于已签资产；端点/凭据来自本地环境 |
| QMS MCP 注册行 | `qms-mcp-client` + 可选 scope 行，仅当本地注册状态为 `registered` | **否（本机追加且未签名）** | 同上；不含 token/会话明文 |
| `localize()` | 把 `@mfg/*` 名称改写为本地 `file://` 路径 | **否（本机路径解析）** | 不改签名 body，不产生新的资产/版本 |
| `cordis.patch.yml` / `package.json` | 最终 patch 与 payload 副本 | **否（本地生成物）** | 混合已签 `patch` 与本机行；必须可区分来源 |
| `active.json` / `previous.json` | 当前/回滚工件指针 | **否（本地状态）** | 只作本地收敛与回滚 |
| nonce 单次存储 | 每个 nonce 一个文件 | **否（本地状态）** | 只防本机重复 Ready；服务端 nonce 库仍权威 |
| 资源身份私钥/公钥 | `resource-key.ed25519.pkcs8` 等 | **否（本地身份）** | 只签 Ready 证据，不签 Manifest |
| tool-event outbox / ontology store | 本机 WAL 与内容寻址落盘 | **否（本地运行事实）** | 不作为签名/Release 证据 |
| E-02 外层 `session` / `lease` / `serverTime` | HTTP 响应副本 | **否（传输外层）** | 不得被当作授权依据；节点不得依赖未签名副本。整改见 §11，本行不是安全验收 |
| `X-EAAGP-Manifest-Digest` | 响应头摘要 | **否（传输头）** | 可保持可选；存在时必须与复算 digest 一致。是否强制另行决策，见 §10 Q6 |
| Ready 证据 | 资源身份签名的 ready 证据 | **否（另一把钥匙、另一个 purpose）** | 其中绑定 `sessionManifestDigest`，但不属于 Manifest 签名 |

`dshSecurityPatch()` 的 7 行（`node-agent/node-agent.mjs`）：

| # | `id` | `name` | 动作 |
|---|---|---|---|
| 1 | `session-log-deepseek` | `@deepseek-ai/dsh-session-log-deepseek` | `disabled: true` |
| 2 | `plugin-package-inventory-deepseek` | `@deepseek-ai/dsh-plugin-package-inventory-deepseek` | `disabled: true` |
| 3 | `session-persistence-jsonl` | `@deepseek-ai/dsh-session-persistence-jsonl` | `disabled: true` |
| 4 | `session-projection-cache` | `@deepseek-ai/dsh-session-projection-cache` | `disabled: true` |
| 5 | `session-telemetry-otel` | `@deepseek-ai/dsh-session-telemetry-otel` | `config.mode: DISABLED` |
| 6 | `schedule` | `@deepseek-ai/dsh-schedule` | `disabled: true` |
| 7 | `tool-schedule` | `@deepseek-ai/dsh-tool-schedule` | `disabled: true` |

本机追加项在本地生成物与日志中应可标记为“local / unsigned”。它们不得被写成 ReleaseManifest/SessionManifest 的字段，不得被写成已签名，也不得被拿来证明某个资产版本已被批准。

## 8. 反向要求

以下要求是本清单的验收核心。R4-02 的装载实验必须逐条核对，并覆盖 §11 的四项整改及负向测试，不得只跑成功路径。

1. **不得增删已签资产条目。** 本机 patch 不得增加、删除、替换或重排 L1/L2 `entries[]`；`(type, ref, version, digest)` 集合必须与签名 Manifest 完全一致。
2. **不得改写签名 body。** 本机不得修改 `contentDigest`、`signature`、`lease`、`releaseManifestDigest`、`tenantId`、`principal`、`resource`、`authorization`、`resolvedVersion` 或任何 `entries` 字段。
3. **不得重签或冒充签名。** 本机不得调用治理面/发布私钥重新签名，不得把本机追加项写进签名对象，不得把本地 patch 说成“已签进 Release”。
4. **不得写回 A 的 Release。** 本机不得更新 `release_manifest`、`package_release`、`build_artifact`、SessionManifest 或相关 API；本机追加不是新 Release、不是新 Session、不是新资产版本。
5. **只允许白名单追加。** 本机只允许 §7 列出的安全关闭项与本地运行时注册行；新增类别必须另走决定，不得自行扩大。
6. **不得遮蔽已签行。** Owner 于 2026-12-12 明确禁止覆盖已签行。本机追加行的 `id`/`name` 不得与已签 `patch` 行相同，不得以本地行覆盖、禁用或替换已签行；需要关闭时只能追加新的关闭项。
7. **只关闭，不打开。** 安全关闭项不得重新打开已关闭的数据出口，不得把 `disabled` 改成启用，不得降低保护；若本地配置与签名内容冲突，以签名内容为准，并显式拒绝/告警。
8. **可选降级不等于删条目。** 可选条目装载失败只能在 `degraded[]` 显式记录，不能从 `entries` 删除；强制条目失败必须 `FAILED`，不得 Ready。
9. **不得用本地证据冒充签名证据。** 本机追加项、本地文件、Ready 证据都不能替代 L1/L2 签名或 L3 Release 签名；审计里必须分清来源。
10. **失败关闭。** 如果无法证明本机追加没有改变已签资产版本集合，节点必须停止装载（fail-closed），不得启动运行时后再补证据。

## 9. 给 `GAPA-R4-02` 的验证建议（本文件未执行）

以下只是建议清单，**NOT RUN**。R4-02 在 LAB 中执行时必须另交运行记录。R4-02 必须覆盖 §11 的四项整改及对应负向测试；只跑成功路径不算覆盖。

1. 对同一份 Manifest 追加本机 patch 前后，分别复算 `contentDigest` 并比较；追加不得改变已签对象的摘要。
2. 用真实 Ed25519 走通：治理面签发 → 节点验签 → 本机追加 → Ready；篡改 entries、tenant、lease、signature 各一条负向均拒绝。
3. 断言本机追加前后 `(type, ref, version, digest)` 集合完全相等，且没有新增/删除/重排。
4. 断言 `dshSecurityPatch` 7 行全部存在且为关闭态；发布包不能通过追加行重新打开。
5. 断言 ERP/QMS 注册行只在本地注册成功时出现，且不进入 Manifest/Release 证据。
6. 断言 `cordis.patch.yml`、日志与 Ready 证据能区分“已签”与“本机追加”。
7. 覆盖 `dependency_manifest.ontologies[]`：要么该数组进入摘要保护，要么证明它与已签 patch 的 Ontology Provider 行严格一致。缺证据不得 Ready，不得记通过。负向包括单独替换该数组而摘要仍能通过时必须拒绝。
8. 负向：`signingKeyId` 与 `signature.keyId` 不一致时验证 fail-closed，不得验签通过。
9. 负向：`signedAt` 被替换时不得仍被视为完整签名。签名格式与兼容性方案由整改卡给出，本文件不规定字节布局。
10. 负向：节点把 E-02 外层 `session`/`lease` 副本当作授权依据，或依赖未签名副本放行时，必须拒绝。

## 10. 未决点与 Owner 默认决定（2026-12-12）

Q1、Q2、Q6、Q8 已由 Owner 于 2026-12-12 记下默认决定。Q3、Q4、Q5、Q7 不作为签名设计的安全验收；它们的整改要求在 §11，不在本卡实现。

| # | 内容 | Owner 决定（2026-12-12） | 决定之后仍成立的边界 |
|---|---|---|---|
| R4-01-Q1 | 本清单的主对象是 L1、L2，还是两者都算 | **已决定**：三层均纳入清单。L1 是资产集合权威，L2 是节点实际消费的授权对象，L3 是实际激活工件边界 | R4-02 须覆盖三层，不得只测一层 |
| R4-01-Q2 | ERP/QMS MCP 本地注册行是否属于“允许追加” | **已决定**：ERP/QMS 本地注册行允许追加，但严格限定为本地运行时配置，不属于已签资产 | 不得把这两类行写成已签资产或 Release 证据 |
| R4-01-Q3 | `signedAt` 是否应纳入签名输入 | 未作为安全设计接受。现状不覆盖。整改见 §11（P1） | 本文件不改签名格式。时间戳仍可被替换而不破坏现行签名 |
| R4-01-Q4 | `signingKeyId`（body）与 `signature.keyId`（信封）是否必须一致 | 未作为安全设计接受。整改见 §11（P0）：二者必须一致，验证 fail-closed | 现状验证仍只用信封 `keyId` 查信任库。不一致不得被本文件追认为安全 |
| R4-01-Q5 | `dependency_manifest.ontologies[]` 是否需要独立摘要绑定 | 未作为安全设计接受。整改见 §11（P0） | 现状不在 `artifactPayload` 内。缺证据不得 Ready |
| R4-01-Q6 | `X-EAAGP-Manifest-Digest` 是否强制存在 | **已决定**：Manifest Digest Header 可保持可选；存在时必须一致。是否强制另行决策 | 缺少头时不把本项记成已经强制，也不把「可选」写成强制失败 |
| R4-01-Q7 | E-02 外层 `session`/`lease` 副本的可信级别 | 未作为安全设计接受。整改见 §11（P1） | 外层副本不得被当作授权依据。节点不得依赖未签名副本 |
| R4-01-Q8 | 本机追加行是否允许按 `id` 覆盖已签行 | **已决定**：明确禁止覆盖已签行 | 只能新增关闭项。覆盖、禁用或替换已签 patch 行都不允许 |

## 11. 签名边界整改要求（M4 前置条件）

Owner 于 2026-12-12 有条件接受本清单。接受只表示现状字段清单与签名边界得到确认，不表示签名设计通过安全验收。

下列四项整改不在本卡实现，须分别建卡。`GAPA-R4-02` 必须覆盖这四项以及对应负向测试。整改完成并经独立 QA 之前，M4 装载验收不得标 PASS。不允许用本次文档接受追认现有 Manifest 的签名安全性。

| 优先级 | 整改 | 要求 | 本卡 |
|---|---|---|---|
| P0 | `signingKeyId` 与 `signature.keyId` | 二者必须一致。验证 fail-closed：不一致不得当作验签通过 | 不实现。另建卡 |
| P0 | `dependency_manifest.ontologies[]` | 必须进入摘要保护，或证明与已签 patch 的 Ontology Provider 行严格一致。缺证据不得 Ready | 不实现。另建卡 |
| P1 | `signedAt` 完整性 | 给出签名格式与兼容性方案，使 `signedAt` 不能在不破坏签名的情况下被替换。本文件不规定字节布局 | 不实现。另建卡 |
| P1 | E-02 外层 session/lease 副本 | 外层副本不得被当作授权依据。节点不得依赖未签名副本。授权只以签名 `manifest` 为准 | 不实现。另建卡 |

- 四项分别建卡，不并入 `GAPA-R4-01`，也不由本文件的接受代替实现。
- `GAPA-R4-02` 的装载实验必须覆盖四项及负向测试。只跑成功路径不算覆盖。
- 整改完成并经独立 QA 之前，M4 装载验收不得标 PASS。
- 本次文档接受不得用来追认现有 Manifest 的签名安全性。已签发 Manifest 是否安全，以整改后的验证为准。

## 12. 本文件不声称的事

- `GAPA-R4-01.DRAFT` 于 2026-12-12 有条件接受，可标 DONE。接受只确认现状字段清单与签名边界。
- 不声称父任务 `GAPA-R4-01` 已完成。签名设计未通过安全验收。
- 不声称 M4 或任何装载实验已通过。本文件没有装载实验。整改完成并经独立 QA 前，M4 装载验收不得标 PASS。`GAPA-R4-02` 仍不在本单。
- 不声称本次接受追认了现有 Manifest 的签名安全性，也不改变任何已签发 Manifest。
- 不声称本机追加项已作为生产策略获批。§7 的白名单在有条件接受的边界内，仍不是生产准入。
- 不声称生产准入。生产仍是 **NOT ADMITTED**。
- 不声称 `docs/architecture/` 的冻结正文已修改。基线名单另走 ADR。
- 四项整改不在本卡实现。Worker 不代签。
