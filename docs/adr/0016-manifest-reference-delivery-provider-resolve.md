# 0016. Manifest KNOWLEDGE/CONTEXT 采用 REFERENCE + Provider Resolve（内容不进 BuildArtifact）

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §3.3/§6 D2（FROZEN）；`phase2-ontology-artifact-delivery.md` §2（ONTOLOGY 先例）；REQ-KCX-002/REQ-KCX-007
- 关联契约：[`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)

## 背景

Knowledge 内容体量大、变动频繁、带 ACL，并且检索依赖外部引擎与当前主体；把正文或 chunk 打包进 BuildArtifact / SessionManifest 会有四个问题：

1. 构建产物随知识更新而膨胀、且把「某一时刻的检索快照」固化给所有会话；
2. 内容绕过 ACL 下发的风险（ARTIFACT 是内容字节通道，P0 的 ACL 在检索侧）；
3. Manifest 256 KiB 上限与签名成本；
4. 无法按 Session/Task 做实时授权与来源溯源。

P0 的 ONTOLOGY 走 `ARTIFACT`（字节必须等于 compiledDigest），因为本体是**语义资产**且需要离线可读；知识检索不同，它天然是「按主体检索 → 返回带来源的片段」。

## 决策

1. **P1 只实现 `delivery=REFERENCE`**：Manifest 只固定「去哪里、按哪个版本/构建取」，不携带正文。
   - `KNOWLEDGE`：`assetId + assetVersionId + indexBuildId + providerRef + digest + accessScope + required`；
   - `CONTEXT`：`assetId + assetVersionId + indexBuildId=null + providerRef + digest + accessScope + required`。
2. **内容由 Provider 在 Runtime 按当前 Session/Task 授权解析**：每次检索都过 PEP → PDP；`Reference ≠ 权限绕过`。
3. **每次返回必须带来源三元组**：`sourceRef`（文件/URI/记录）、`sourceVersion`（来源代次）、`contentDigest`（片段摘要），以及 `assetVersionId` / `indexBuildId` / `providerRef` 回显，供 Agent 与审计引用。
4. **对外 `digest` 的语义固定为 AssetVersion `contentDigest`**；Index Build 的身份由 `indexBuildId` 固定，构建摘要 `indexBuildDigest` 作为 Entry `metadata` 的校验字段回显比对。
5. **内容不进 BuildArtifact**：ReleaseManifest/BuildArtifact 中 KNOWLEDGE Entry 只含 REFERENCE 元数据；禁止把正文、chunk、embedding、索引文件作为 Entry 附件。
6. **`Context` 的实时事实不版本化**（ADR-0003 第 8 条）：版本化的是 Context **Provider 声明**；解析结果按 `contextHash + observedAt + expiresAt` 记录，不生成新的 AssetVersion。
7. **与 ONTOLOGY 的兼容**：两类 Entry 都采用 `ref(=assetId)` + `assetVersionId` 兄弟字段；ONTOLOGY 保持 `ARTIFACT`，KNOWLEDGE/CONTEXT 为 `REFERENCE`，两者可同时存在于同一 SessionManifest。

## 备选方案

- **A（否决）** KNOWLEDGE 走 `ARTIFACT` 内联 chunk：体积、ACL、时效、签名成本均不可接受；且与 D2 冻结决议冲突。
- **B（否决）** KNOWLEDGE 走 `CONNECTOR`（P0 的 KB 语义）：Connector 表达的是「连接配置」，不能固定版本 + Index Build + 检索证据，也无法满足场景 A 的版本区分验收。
- **C（否决）** 运行时按自然语言挑版本：违反「版本在构建期收敛」硬规则，且不可审计。
- **D（采纳）** REFERENCE + Provider Resolve + 每次 PDP + 来源三元组（本 ADR）。

## 后果

- 正面：Manifest 小而稳定；知识可独立更新（新版本/新构建）；ACL 与撤权实时生效；证据链可复核。
- 正面：Node 侧只需登记 provider 引用，不需要下载知识内容；离线场景显式降级（见下）。
- 负面：Session 可用性依赖 Provider 在线；因此规定：`required=true` 且 Provider 不可用 → fail-closed（503 `KNOWLEDGE_PROVIDER_UNAVAILABLE`）；`required=false` → 允许返回空结果并记录 `limitations`，审计标记 `dataComplete=false`。
- 负面：新增 Provider Resolve 端点、provider 能力上报（`knowledge.reference.v1`、`context.provider.v1`）与节点侧注册逻辑。
- 负面：P1-5 必须给 `delivery/session-manifest.ts` 增加 `KNOWLEDGE`/`CONTEXT` 类型与校验；`KB`/`MEMORY` 降为只读历史别名。
