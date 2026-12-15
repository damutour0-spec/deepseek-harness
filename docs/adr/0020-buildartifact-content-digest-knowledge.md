# 0020. BuildArtifact contentDigest 绑定 knowledge 依赖（v2 口径）

- 状态：accepted（Human 授权技术项 1，2026-11-30）
- 日期：2026-11-30
- 决策者：Architect / EAAGP 执行 Agent
- 依据：`docs/ops/p1-c1-knowledge-tool-e2e.md` §8.1（GAP）；`docs/contracts/phase2-p1-manifest-knowledge-context.md` §3；
  `docs/contracts/phase2-p1-p1-10-production-wiring.md` §6.1；REQ-KCX-002 / REQ-KCX-007
- 关联契约：[`phase2-ontology-artifact-delivery.md`](../contracts/phase2-ontology-artifact-delivery.md)、
  [`phase2-p1-p1-10-production-wiring.md`](../contracts/phase2-p1-p1-10-production-wiring.md)

## 背景

P1-C1 真机验收发现：`role.qms-e2e@2.0.0`（knowledge + tool）的 BuildArtifact
`ba.1796015493177` 的 `content_digest` 为 `sha256:2bbf8084…53a3c`，与 tools-only 的
`ba.1795746714004` **完全相同**。`dependency_manifest.knowledge` 已经冻结了精确版本与 digest，
ReleaseManifest 的 `KNOWLEDGE` Entry 也覆盖知识绑定，但：

1. 工件 digest 不能唯一代表“knowledge + tool 闭包”，两个不同闭包可以共享同一工件/Release digest；
2. 工件评估的 `reproducibleBuild` 只复算 patch/runtime，无法发现 knowledge 依赖被替换；
3. 下游以 `content_digest` 做固定/激活判断时，knowledge 绑定只能靠 Manifest 兜底。

## 决策

1. **新增 v2 contentDigest 口径，仅在 knowledge 非空时启用**。新构建的 `contentDigest` payload 为：

   ```json
   {
     "patch": "...",
     "profileBundleRefs": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-sdk-app"],
     "compilerVersion": "dsh-compiler-0.2.0",
     "runtimeVersion": "0.2.1-rc.2",
     "contentDigestSchema": "eaagp.build-content-digest/v2",
     "knowledge": [
       {
         "assetId": "knowledge.mfg-quality",
         "assetVersionId": "knowledge.mfg-quality@1.0.0",
         "version": "1.0.0",
         "digest": "sha256:c9f343cb…"
       }
     ]
   }
   ```

   `knowledge` 按 `assetVersionId` 排序并去重；只取 `assetId / assetVersionId / version / digest` 四字段。

2. **`dependency_manifest` 同步记录** `knowledge` 与 `contentDigestSchema`。原生
   `POST /api/v1/build-artifacts` 与 additive ontology 构建入口都使用同一计算函数
   （`governance/src/compiler.ts`）。

3. **无 knowledge 的新构建保持 v1 逐字节不变**：不写 `contentDigestSchema`，digest 公式与历史完全一致。
   因此 tools-only / skill-only 的既有部署脚本、夹具和节点摘要不会漂移。

4. **历史工件不可变、读取不重算**：不执行数据迁移、不重写任何 `build_artifact.content_digest`。
   读取端按工件自身的 `dependency_manifest.contentDigestSchema` 选择 payload：
   - 无 marker（历史）：只用 v1 四字段，`dependency_manifest.knowledge` 不参与复算；
   - v2 marker：把 `knowledge` 纳入复算。
   `runArtifactEvaluation` 对历史工件因此仍为 `reproducibleBuild=true`。

5. **Release 链路自动继承**：`package_release.content_digest = build_artifact.content_digest`，
   ReleaseManifest 的 `releaseContentDigest/artifactDigest` 固定该值；Manifest 自身 `contentDigest`
   已覆盖 `KNOWLEDGE` Entry。本决策不改变 ReleaseManifest 格式。

6. **消费端版本门控**：`governance/src/dsh-sdk-adapter.ts` 与 `node-agent/node-agent.mjs` 的
   `artifactPayload()` 只在 v2 marker 存在时追加 `contentDigestSchema + knowledge`；历史工件 payload
   逐字节不变。

## 备选方案

- **A（否决）所有新构建一律 v2（即使 knowledge 为空）**：会给全部 tools-only/skill-only 工件带来无意义摘要漂移，
  破坏既有部署脚本与“无知识不改变摘要”的兼容承诺。
- **B（否决）把 knowledge 写进 `patch`**：patch 是运行期 Cordis 插件配置，没有对应的 knowledge 插件；
  且 Provider/indexBuild 的解析路径不应由构建产物固化。用 patch 行“携带” digest 会混淆交付语义。
- **C（否决）只增加独立 `dependencyDigest`**：不能解决 `content_digest` 相同的问题，不满足本次授权目标。
- **D（采纳）knowledge 非空才进入 v2，历史读取按工件自身 marker 选择口径**。

## 后果

- 正面：新 knowledge / knowledge+tool 工件的 `content_digest` 唯一代表 knowledge 精确闭包；
  Release、评估、激活与审计可只依赖工件 digest 发现知识依赖替换。
- 正面：历史工件零迁移、零重写；tools-only 新构建摘要不变。
- 负面：knowledge 工件在**未升级的旧 node-agent** 上会因 v2 payload 不被识别而 digest mismatch；
  推广前必须发布包含本变更的节点包（本卡只做治理面受控验证，节点包部署/灰度 NOT RUN）。
- 负面：`POST /api/v1/tool-build-artifacts`（P1-2 additive tools-only 入口）使用独立
  `eaagp.tool-build-artifact/v1` digest，不在本决策范围；若该入口承载 knowledge+tool 组包，仍需后续统一。
  `contexts` 维度同样暂未进入 contentDigest（本次只授权 knowledge）。
- 边界/决定（2026-12-15，item 124）：`POST /api/v1/tool-build-artifacts` 的独立 digest
  （`eaagp.tool-build-artifact/v1`）**不进入**通用 `POST /api/v1/evaluation-runs` 评估链；
  对其调用通用评估会 `reproducibleBuild` 失败，该当前行为即边界，不是缺陷。
  规范 `POST /api/v1/build-artifacts` 是评估与 Release 采用的产物
  （TOOL 矩阵验证即用此等价 BuildArtifact）。若未来要让该 tools-only digest 进入通用评估门，
  需另开设计/ADR 变更（不在 M2）。本行只记录边界，不改上文既有结论，也不构成生产准入。
- 负面：新 knowledge 工件的 digest 与历史值不同，任何硬编码 `2bbf8084…` 的旧证据/脚本只适用于历史工件，
  不得用于新构建断言。
