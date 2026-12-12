# GAPA-R4-01 签名覆盖的 Manifest 字段清单（草案）

| 项 | 内容 |
|---|---|
| 文档 ID | `GAPA-R4-01-DRAFT-2026-12-12` |
| 状态 | **草案 / proposed**。未接受、未签署、测试 **NOT RUN**。不是 `GAPA-R4-01` 完成，不是 M4 通过，也不改变任何已签发 Manifest |
| 日期 | 2026-12-12 |
| 任务 | `GAPA-R4-01.DRAFT`（M2 计划 §4.1） |
| 基线 | `feat/eaagp001-ontology-skill` @ `aab43e7`（PR #64 只合入 M2 计划；代码事实与计划基线 `c36d07b` 相同） |
| 性质 | 只写 `.tasks/in-progress/` 下的草案。不改 `node-agent/node-agent.mjs`、`node-agent/session-client.mjs`、`governance/src/asset-production.ts`、产品/测试代码；不连生产；不做装载实验 |
| 依据 | `.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1；`.tasks/in-progress/GAP-A/remediation-plan-v1.md` §`GAPA-R4-01`；REQ-SEC-007、REQ-FLT-005 |
| 反向要求 | 本机 patch 不得增删已签资产条目；见 §8 |
| 接受人 | Owner / Human。Worker 不代签，本草案不是接受记录 |

## 0. 读法与范围

`Manifest` 在装载链上分三层出现。本草案分开列字段，不把三层混成一个签名。

| 层 | 对象 | 签名者 | 节点是否直接验 | 本草案的称法 |
|---|---|---|---|---|
| L1 | `ReleaseManifest`（`eaagp.release-manifest/v1`） | A 的 `release-manifest` 签名密钥 | 否；治理面签发 SessionManifest 时验 | 已签资产版本集合的权威 |
| L2 | `SessionManifest`（`eaagp.session-manifest/v1`） | 治理面 `session-manifest` 签名密钥 | 是（会话 E-02） | 节点实际消费的签名 Manifest |
| L3 | `BuildArtifact` 的 canonical payload + `PackageRelease` 签名 | release 签名密钥 | 是（Release 签名 + 摘要复算） | 节点实际激活的工件边界 |

`本机追加`（local append）指：节点在 L2 验签、L3 摘要校验通过之后，写入本地 Cordis patch 或本地状态的内容。它不是 L1/L2/L3 的签名对象。

本草案的“资产条目”指 `entries[]` 中每一个 `type + ref + version + digest` 组合。本机追加不得增加、删除、替换或重排这些组合。

## 1. 摘要与签名规则

三层共用的规则（代码位置：`governance/src/asset-production.ts`、`governance/src/delivery/session-manifest.ts`、`node-agent/session-protocol.mjs`）：

1. **canonical JSON**：对象键排序、`undefined` 省略、数组内 `undefined` 转 `null`，再取 SHA-256（`sha256:<64 位小写十六进制>`）。
2. **body digest**：计算对象摘要时排除 `contentDigest` 与 `signature` 两个字段；其余字段都参与。
3. **域分隔签名输入**：`EAAGP/<schemaVersion>/<purpose>\n<digest>`，Ed25519，base64url。
   - L1：`purpose=release-manifest`，`schemaVersion=eaagp.release-manifest/v1`。
   - L2：`purpose=session-manifest`，`schemaVersion=eaagp.session-manifest/v1`。
4. **两级绑定**：Ed25519 签名只覆盖 `contentDigest`；`contentDigest` 覆盖 body 的其余字段。签名信封的 `alg`、`keyId`、`purpose`、`signedAt` 不被签名输入覆盖，也不参与 body digest。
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
| `signingKeyId` | 签发密钥 ID | 是 | 注意验证时以 `signature.keyId` 查信任库 |
| `contentDigest` | 上述 body 的摘要 | **被签名值**（不计入自身摘要） | Ed25519 直接签这个值 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **签名信封，不参与 body digest** | `signedAt` 不被签名输入覆盖；`purpose` 必须为 `release-manifest` |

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
| `signingKeyId` | 治理面签名密钥 ID | 是 | 与 `signature.keyId` 分开 |
| `contentDigest` | body 摘要 | **被签名值**（不计入自身摘要） | Ed25519 直接签这个值 |
| `signature` | `{alg,keyId,purpose,signedAt,value}` | **签名信封，不参与 body digest** | `purpose=session-manifest`；`signedAt` 不被签名输入覆盖 |

说明：

- `entries` 是 ReleaseManifest 条目的**子集**，裁剪发生在签发前的治理面：ONTOLOGY/KNOWLEDGE/CONTEXT 的节点能力门、Grant 的 knowledge 能力门、`accessScope` 校验。裁剪结果进入签名。节点不得把被裁掉的条目在本地“补回来”。
- 会话 E-02 响应的外层 `session`、`lease`、`serverTime` 与 HTTP 头 `X-EAAGP-Manifest-Digest` 不是 Manifest body 的签名字段。节点只应把 `manifest`（签名对象）当授权依据；外层字段只作定位/展示，且 digest 头必须与复算值一致。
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

   注意：`artifactPayload` **不包含** `dependency_manifest.ontologies[]`。该数组由节点在摘要校验后读取，用于本地 Ontology 注入索引；其变化目前主要经 `patch` 中的 ontology provider 行间接绑定。若它需要独立成为签名边界，见 §10 未决点。

## 7. 本机追加项（未签名）

以下各项都是节点在验签/摘要通过后本地生成或追加的，**不在任何签名内**。

| 本机项 | 内容 | 是否在签名内 | 约束 |
|---|---|---|---|
| `dshSecurityPatch()` | 7 行安全关闭项，见下表 | **否（本机追加且未签名）** | 只关闭，不打开；不得改已签 `patch` 行 |
| ERP MCP 注册行 | `erp-mcp-client` + 可选 scope 行，仅当本地注册状态为 `registered` | **否（本机追加且未签名）** | 端点/凭据来自本地环境；不是资产条目 |
| QMS MCP 注册行 | `qms-mcp-client` + 可选 scope 行，仅当本地注册状态为 `registered` | **否（本机追加且未签名）** | 同上；不含 token/会话明文 |
| `localize()` | 把 `@mfg/*` 名称改写为本地 `file://` 路径 | **否（本机路径解析）** | 不改签名 body，不产生新的资产/版本 |
| `cordis.patch.yml` / `package.json` | 最终 patch 与 payload 副本 | **否（本地生成物）** | 混合已签 `patch` 与本机行；必须可区分来源 |
| `active.json` / `previous.json` | 当前/回滚工件指针 | **否（本地状态）** | 只作本地收敛与回滚 |
| nonce 单次存储 | 每个 nonce 一个文件 | **否（本地状态）** | 只防本机重复 Ready；服务端 nonce 库仍权威 |
| 资源身份私钥/公钥 | `resource-key.ed25519.pkcs8` 等 | **否（本地身份）** | 只签 Ready 证据，不签 Manifest |
| tool-event outbox / ontology store | 本机 WAL 与内容寻址落盘 | **否（本地运行事实）** | 不作为签名/Release 证据 |
| E-02 外层 `session` / `lease` / `serverTime` | HTTP 响应副本 | **否（传输外层）** | 不能替代签名 `manifest` 作授权依据 |
| `X-EAAGP-Manifest-Digest` | 响应头摘要 | **否（传输头）** | 只用于与复算 digest 比对 |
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

以下要求是本草案的验收核心。R4-02 的装载实验必须逐条核对，不得只跑成功路径。

1. **不得增删已签资产条目。** 本机 patch 不得增加、删除、替换或重排 L1/L2 `entries[]`；`(type, ref, version, digest)` 集合必须与签名 Manifest 完全一致。
2. **不得改写签名 body。** 本机不得修改 `contentDigest`、`signature`、`lease`、`releaseManifestDigest`、`tenantId`、`principal`、`resource`、`authorization`、`resolvedVersion` 或任何 `entries` 字段。
3. **不得重签或冒充签名。** 本机不得调用治理面/发布私钥重新签名，不得把本机追加项写进签名对象，不得把本地 patch 说成“已签进 Release”。
4. **不得写回 A 的 Release。** 本机不得更新 `release_manifest`、`package_release`、`build_artifact`、SessionManifest 或相关 API；本机追加不是新 Release、不是新 Session、不是新资产版本。
5. **只允许白名单追加。** 本机只允许 §7 列出的安全关闭项与本地运行时注册行；新增类别必须另走决定，不得自行扩大。
6. **不得遮蔽已签行。** 本机追加行的 `id`/`name` 不得与已签 `patch` 行相同，不得以本地行覆盖、禁用或替换已签行；需要关闭时只能追加新的关闭项。
7. **只关闭，不打开。** 安全关闭项不得重新打开已关闭的数据出口，不得把 `disabled` 改成启用，不得降低保护；若本地配置与签名内容冲突，以签名内容为准，并显式拒绝/告警。
8. **可选降级不等于删条目。** 可选条目装载失败只能在 `degraded[]` 显式记录，不能从 `entries` 删除；强制条目失败必须 `FAILED`，不得 Ready。
9. **不得用本地证据冒充签名证据。** 本机追加项、本地文件、Ready 证据都不能替代 L1/L2 签名或 L3 Release 签名；审计里必须分清来源。
10. **失败关闭。** 如果无法证明本机追加没有改变已签资产版本集合，节点必须停止装载（fail-closed），不得启动运行时后再补证据。

## 9. 给 `GAPA-R4-02` 的验证建议（本文件未执行）

以下只是建议清单，**NOT RUN**。R4-02 在 LAB 中执行时必须另交运行记录：

1. 对同一份 Manifest 追加本机 patch 前后，分别复算 `contentDigest` 并比较；追加不得改变已签对象的摘要。
2. 用真实 Ed25519 走通：治理面签发 → 节点验签 → 本机追加 → Ready；篡改 entries、tenant、lease、signature 各一条负向均拒绝。
3. 断言本机追加前后 `(type, ref, version, digest)` 集合完全相等，且没有新增/删除/重排。
4. 断言 `dshSecurityPatch` 7 行全部存在且为关闭态；发布包不能通过追加行重新打开。
5. 断言 ERP/QMS 注册行只在本地注册成功时出现，且不进入 Manifest/Release 证据。
6. 断言 `cordis.patch.yml`、日志与 Ready 证据能区分“已签”与“本机追加”。
7. 覆盖 `dependency_manifest.ontologies[]` 与 `patch` 的一致性；若缺失独立签名绑定，记未决而不是记通过。

## 10. 未决点（需 Owner / Human 决定）

| # | 未决内容 | 当前草案的默认写法 | 不决定时的后果 |
|---|---|---|---|
| R4-01-Q1 | 本清单的主对象是 L1、L2，还是两者都算 | 三层都列，重点 L2；L1 作为已签资产版本集合的权威 | Owner 接受范围不清，R4-02 可能只测一层 |
| R4-01-Q2 | ERP/QMS MCP 本地注册行是否属于“允许追加” | 列为允许的本地运行时注册，但不算资产条目、不算签名内容 | 若不允许，需把这两类行移出白名单并改本地行为 |
| R4-01-Q3 | `signedAt` 是否应纳入签名输入 | 现状不覆盖；本草案只记录事实，不擅自改签名格式 | 时间戳可被替换而不破坏签名；是否构成风险需 Owner 判断 |
| R4-01-Q4 | `signingKeyId`（body）与 `signature.keyId`（信封）是否必须一致 | 现状验证只用信封 `keyId` 查信任库 | body 内的 `signingKeyId` 可与实际签名密钥不一致 |
| R4-01-Q5 | `dependency_manifest.ontologies[]` 是否需要独立摘要绑定 | 现状不在 `artifactPayload` 内；靠 `patch` 行间接影响 | 该投影可被单独替换而不触发摘要失败 |
| R4-01-Q6 | `X-EAAGP-Manifest-Digest` 是否强制存在 | 现状为可选头；存在则比对 | 缺少头时少一层传输一致性检查 |
| R4-01-Q7 | E-02 外层 `session`/`lease` 副本的可信级别 | 只作定位/展示，授权以签名 `manifest` 为准 | 若节点实际依赖外层副本，会形成未签名输入 |
| R4-01-Q8 | 本机追加行是否允许按 `id` 覆盖已签行 | 不允许；只能新增关闭项 | 允许覆盖会让本地行改变已签 patch 语义 |

## 11. 本文件不声称的事

- 不声称 `GAPA-R4-01` 已接受或已完成；未接受前父任务不是 DONE。
- 不声称任何 Manifest 已签名、已冻结或被 Owner 接受。
- 不声称 M4 或任何装载实验已通过；本文件没有装载实验，`GAPA-R4-02` 仍不在本单。
- 不声称本机追加项已获批；§7 是草案白名单，不是生产策略。
- 不声称生产准入；生产仍是 **NOT ADMITTED**。
- 不声称 `docs/architecture/` 的冻结正文已修改；基线名单另走 ADR。
