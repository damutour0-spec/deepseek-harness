# PHASE2-P1 资产契约兼容性 QA —— BLOCKER / MEDIUM 回应（2026-11-26）

- 对应报告：[`PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md`](./PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md)（CONDITIONAL）
- 卡片：**P1-10**（Manifest 生产接线 + 409 回归 + validate 对齐）
- 分支：`feat/eaagp001-ontology-skill`
- 实施注记：[`phase2-p1-p1-10-production-wiring.md`](./contracts/phase2-p1-p1-10-production-wiring.md)
- 声明：本文件只做**映射与证据指引**，不修改 QA 报告原文；QA 结论以复验为准。

---

## 1. 映射总表

| QA 项 | 原判定 | 本卡处置 | 复验要点 |
|---|---|---|---|
| **BLOCKER-1**：Knowledge/Context 无法经标准构建进入 ReleaseManifest/SessionManifest | FAIL（3×9 第 5 项） | **已实现**：`collectManifestEntries` 接 `entryTypeForUsageType()` + `collectKnowledgeContextManifestEntries()`；BuildArtifact 增 knowledge/contexts 桶 | 新 ReleaseManifest 含 KNOWLEDGE/CONTEXT、**0 条** KB/MEMORY；全链测试通过 |
| **BLOCKER-2**：重复 freeze 409 依赖未提交代码 | FAIL（干净 HEAD 500） | **已提交**（O-03 `f2fd939` 生产映射）+ 本卡提交干净树回归测试 | 干净 tree 跑 `asset-version-freeze-conflict` + `p1-10` 真实路由用例 |
| **MEDIUM-4**：knowledge/context validate 走骨架且 schema 宽松 | NOT PASS | **已接线专用校验器 + v63 收紧 schema** | `skeleton:false`、`validatorId` 正确、422 `details.domainCode`、schema `additionalProperties:false` |
| MEDIUM-1（重复 freeze 幂等语义） | 偏差 | P1-11 D2 已冻结"一律 409"，实现/契约/错误码一致 | 同内容重复 freeze → 409 且旧行不变 |
| MEDIUM-2（providerRef 正则 vs 示例） | 偏差 | P1-11 D1 已冻结允许点（实现+测试已改） | dotted providerRef 正向通过 |
| MEDIUM-3（Studio 强制 PDP） | 行为变化 | P1-11 D3 已追认 | 不在 P1-10 范围 |
| LOW-1/2/3/4 | 记录 | LOW-3 已由 P1-11 补错误码表；其余见实施注记偏差 | 不影响本卡放行判定 |

---

## 2. BLOCKER-1 证据

**实现**

- [`governance/src/asset-production.ts:517`](../governance/src/asset-production.ts#L517)：`collectManifestEntries` 改用权威映射，`knowledge→KNOWLEDGE`、`contexts→CONTEXT`；`KB/MEMORY` 产出分支已删除（`entryTypeForUsageType` 对 legacy 别名 422 `MF_LEGACY_ENTRY_TYPE_FORBIDDEN`）。
- [`governance/src/asset-production.ts:559`](../governance/src/asset-production.ts#L559)：复用 DELIV 采集器（显式 `indexBuildId`、多 build 歧义、required 缺省、`digest=asset_version.content_digest`、accessScope 只收窄、CONTEXT provider 绑定）。
- [`governance/src/v1.ts:348`](../governance/src/v1.ts#L348)：`dependency_manifest` 追加 `knowledge`/`contexts` 桶（精确版本 + digest），空桶不加键。

**全链证据**（`governance/test/p1-10-manifest-wiring.test.mjs`，真实 Fastify + Embedded Postgres + 进程内 mock Provider）：

1. `全链：BuildArtifact 固定 knowledge/contexts 精确版本 + digest（无 KB/MEMORY）`
2. `全链：ReleaseManifest 由生产路径产出 KNOWLEDGE/CONTEXT Entry（不再 KB/MEMORY）且验签通过`
3. `全链：SessionManifest 携带 KNOWLEDGE/CONTEXT 且验签通过（签名覆盖 Entry）`
4. `全链：Runtime Resolve KNOWLEDGE → 200 来源/版本/digest + Decision/Audit（mock RAGFlow）`
5. `全链：Runtime Resolve CONTEXT → 200（Provider 绑定 + ACL/PDP）`
6. `required 失败：节点能力缺失 → SM_REQUIRED_ENTRY_UNAVAILABLE` / `Grant 未声明 knowledge → SM_KNOWLEDGE_NOT_GRANTED`
7. `历史兼容：P0 KB/MEMORY ReleaseManifest 仍可验签并签发 Session`

**复验命令**

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/p1-10-*.test.mjs
```

---

## 3. BLOCKER-2 证据（干净树）

- 生产映射：`asset-production.ts` 预检 + `23505` 捕获（提交 `f2fd939`，HEAD 已含）。
- 干净树回归：
  - `governance/test/asset-version-freeze-conflict.test.mjs`（随本卡提交，3/3；纯内存桩，无工作区依赖）。
  - `p1-10-manifest-wiring.test.mjs` → `409：重复 freeze 经 POST /api/v1/assets/:id/versions → 409 ASSET_VERSION_ALREADY_EXISTS，旧行不变`（真实 PG + Fastify；同内容/异内容均 409，`content_digest`、`schema` 不变）。
- 契约：[D2](../docs/contracts/phase2-p1-contract-errata-2026-11-25.md) 已冻结；错误码表已含 `ASSET_VERSION_ALREADY_EXISTS`（域内，不入 `TARGET_ERROR_CODES`）。

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/asset-version-freeze-conflict.test.mjs
```

---

## 4. MEDIUM-4 证据

- knowledge：`POST /api/v1/asset-types/knowledge/validate` + `schemaVersion:'eaagp.knowledge/v2'` → 200 `validatorId='eaagp.knowledge-validation/v2'`、`valid:true`、`skeleton:false`、`contentDigest` == 冻结写入的 `asset_version.content_digest`（AC-VAL-01）。
- context：`POST /api/v1/asset-types/context/validate`（content 为真实 `eaagp.context/v1` 版本内容）→ 200 `validatorId='eaagp.context-validation/v1'`、`skeleton:false`（AC-VAL-03）。
- 负向：422 `ASSET_TYPE_CONTENT_INVALID` + `details.domainCode`（`KNOWLEDGE_CONTENT_INVALID` / `CONTEXT_PROVIDER_DECLARATION_INVALID` / `CONTEXT_PROVIDER_REF_MISMATCH` / `SECRET_CONTENT_DETECTED`）、`details.skeleton:false`（AC-VAL-02/04）。
- `contentDigest` 口径：knowledge 为归一化内容的契约 §4.3 digest（若省略 count/sourceDigest，freeze 会用 manifest 行复算，最终以 freeze 为准；AC-VAL-01 用完整声明内容验证与冻结值逐字相等）；context 为 `digestContent(content)`（与 freeze 同函数）。
- schema：v63 后两行 `additionalProperties:false`、`x-p02-skeleton:false`、必填完整、`x-p1-validator` 与 `validator_id` 一致；P0 `eaagp.knowledge/v1` 仍 `skeleton:true` 只读（AC-VAL-05）。
- **注意**：`asset_type.schema_version` 指针仍为 `eaagp.knowledge/v1`。复验 knowledge 时必须显式传 `schemaVersion:'eaagp.knowledge/v2'`（或 content 自带该版本），否则按 P0 骨架返回 `skeleton:true`——这是历史只读兼容，不是 P1 路径。

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test --test-concurrency=1 test/asset-type-validate-ontology.test.mjs test/p1-tool-asset-v2.test.mjs
```

---

## 5. 复验建议（干净 tree，串行）

```powershell
$node = "C:\Program Files\nodejs\node.exe"
cd "E:\work\deepseek harness\governance"

# 1) 类型检查
& $node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit

# 2) 本卡新增（BLOCKER-1/2 + MEDIUM-4）
& $node --import tsx --test --test-concurrency=1 test/p1-10-*.test.mjs
& $node --import tsx --test --test-concurrency=1 test/asset-version-freeze-conflict.test.mjs

# 3) 回归
$files = @(
  "test/p1-manifest-knowledge-context.test.mjs","test/p1-runtime-resolve.test.mjs",
  "test/p1-tool-asset-v2.test.mjs","test/asset-type-validate-ontology.test.mjs",
  "test/asset-v2-type-registry.test.mjs",
  "test/p1-knowledge-asset.test.mjs","test/p1-knowledge-index-build.test.mjs","test/p1-context-provider.test.mjs",
  "test/phase2-ontology-wiring.test.mjs"
)
foreach ($f in $files) { & $node --import tsx --test --test-concurrency=1 $f; "EXIT=$LASTEXITCODE $f" }
& $node --import tsx --test --test-concurrency=1 test/p07-*.test.mjs
```

> 仍为 NOT RUN：真实 RAGFlow / QMS / ContextForge / ERP、生产部署与 v63 生产迁移、`npm test` 全量、浏览器联调、P1-9 真机端到端（O-01/O-02）。

## 6. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-26 | 初版：BLOCKER-1/2、MEDIUM-4 映射与证据；复验命令；NOT RUN 对齐。 |
