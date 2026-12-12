# 0024. BuildArtifact contentDigest 绑定 Ontology 依赖（v3 口径）

- 状态：proposed（安全边界变更 L2；合并需 Owner 批准）
- 日期：2026-12-12
- 决策者：Architect / EAAGP 执行 Agent（本 PR 提交评审）
- 依据：`GAPA-R4-01` 未决点 R4-01-Q5；`REQ-SEC-007`（篡改/侧载拒绝）；
  `REQ-FLT-005`（篡改产物拒绝激活）；`.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md` §6/§9
- 关联契约：[`phase2-ontology-artifact-delivery.md`](../contracts/phase2-ontology-artifact-delivery.md)、
  [`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)

## 背景

`dependency_manifest.ontologies[]` 固定了 BuildArtifact 的 Ontology 精确依赖
（`assetId`、`assetVersionId`、`version`、`compiledDigest`）。节点下载工件后按该数组决定
Agent 可读的 Ontology 注入索引；`compiledDigest` 同时定位内容寻址的 compiled JSON 字节。

在此决策前，`artifactPayload` 只覆盖 `patch / profileBundleRefs / compilerVersion / runtimeVersion`
（v1），knowledge 非空时追加 `knowledge`（v2，ADR-0020）。`ontologies` 仅在 `patch` 里有
一行不带内容的 `@mfg/ontology-provider`，属于**间接引用**：

1. 替换 `dependency_manifest.ontologies[]` 不会改变 `content_digest`；
2. 工件评估的 `reproducibleBuild` 无法发现 Ontology 投影被替换；
3. 节点激活只校验摘要，投影可脱离工件完整性保护。

Ontology 是 Agent 执行时的企业语义约束，不能只靠 patch 间接引用就默认受保护。

## 决策

1. **新增 v3 contentDigest 口径，仅在 ontology 依赖非空时启用**：

   ```json
   {
     "patch": "…",
     "profileBundleRefs": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-sdk-app"],
     "compilerVersion": "dsh-compiler-0.4.0",
     "runtimeVersion": "0.2.2-rc.1",
     "contentDigestSchema": "eaagp.build-content-digest/v3",
     "ontologies": [
       {
         "assetId": "ontology.erp-kitting",
         "assetVersionId": "assetv_ontology_erp_kitting_20261124",
         "version": "1.0.0",
         "compiledDigest": "sha256:…"
       }
     ],
     "knowledge": ["…（非空时保留 v2 字段）"]
   }
   ```

   只取四个固定字段，按 `assetVersionId` 的 code point 排序并去重；四个字段都决定
   节点实际装载/注入的路径或字节。`dependency_manifest.ontologies` 仍保留闭包附加字段
   （`toolRefs/counts/dependencyClosure` 等），但摘要只绑定这四个固定事实。

2. **生产者和消费者共用同一口径**：
   - 治理面 `compileDshPackage`（构建入口、ontology additive 构建、工件评估）与
     `buildArtifactContentDigestPayload`；
   - 节点 `artifactPayload` 与 `assertOntologyProjectionBound`；
   - `dsh-sdk-adapter` 复用同一 `buildArtifactContentDigestPayload`。

3. **与已签 patch 严格一致**：v3 工件必须且只能有一条
   `name === '@mfg/ontology-provider'` 的 patch 行；无投影时不得出现该行。
   投影与 Provider 行不一致的工件在治理面评估与节点激活都 fail-closed。

4. **历史工件不静默放行**：
   - 无 ontology 投影（`ontologies` 缺省或空数组）的 v1/v2 工件继续按原口径复算，
     `content_digest` 不重写、不迁移，`reproducibleBuild` 保持原结果；
   - 携带非空 `ontologies` 但 `contentDigestSchema` 不是 v3 的工件（历史 ontology 工件）
     **不得 Ready**：治理面评估新增 `ontologyProjectionBound` 检查并判失败；节点与
     `dsh-sdk-adapter` 在部署/激活时拒绝并要求按 v3 重新构建。旧 `content_digest` 不被改写。

5. **消费端升级顺序**：v3 工件只能由已包含本决策的节点、SDK adapter 与治理面消费。
   发布 v3 工件前必须先升级节点；旧节点会对 v3 工件报摘要不一致并拒绝激活（fail-closed，
   不会误装载）。

## 备选方案

- **A（否决）保持不在摘要内，改用“与 patch Provider 行严格一致”校验**：Provider 行本身
  不含 Ontology 版本/digest，无法证明投影内容；仍需另一个签名事实，不能单独成立。
- **B（否决）把 `ontologies` 无条件加入 v1 摘要**：会让所有历史工件（含 tools-only）
  摘要漂移，破坏既有发布/评估/回滚，违背 ADR-0020 的兼容承诺。
- **C（否决）只改节点、不改治理面**：构建端无法写出同一摘要，评估端无法复算，跨端分叉。
- **D（采纳）ontology 非空才进入 v3；历史工件按自身 marker 读取，非空未绑定投影 fail-closed。**

## 后果

- 正面：替换/篡改 Ontology 投影会改变工件摘要并被治理面与节点同时发现；
  Ontology 注入内容真正处于工件完整性保护内；无 ontology 的既有构建摘要不变。
- 正面：历史工件零迁移、零重写；不可证明的旧 ontology 工件显式失败并提供重建路径。
- 负面：历史 ontology 工件必须按 v3 重建后才能激活；节点与 adapter 需与治理面同步升级。
- 负面：`dependency_manifest.ontologies` 中不参与装载的附加字段不进入摘要，仍由
  `closureDigest` 与 ReleaseManifest 约束；本决策不扩张到这些字段。
- 本决策不声称 M4 通过，不改变任何已签发 Manifest，不涉及生产部署。
