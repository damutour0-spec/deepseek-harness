# ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 状态 | 实验室实现、隔离库测试与 tsc 完成；PR 待合并（不合并） |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-context-reference-closure` |
| 基线 | `feat/eaagp001-ontology-skill` @ `8f2deae02da3c9126e88ada2fc3e82650c04977e` |
| 环境 | Windows lab，Node v24.19.0；一次性 `embedded-postgres`（实际服务端 **PostgreSQL 18.4**，与建议 `postgres:16` 的差异沿用 `ACX-B-M2` / `ACX-A-TYPE-TOOL.RELEASE-CLOSURE` 披露），测试结束即删除数据目录 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

## 1. 改动

只做 Context 的 REFERENCE 闭包 / Release / Manifest 绑定与测试：

- 新增 `governance/src/context/context-reference-closure.ts`：
  - 五项闭包字段：Provider（`providerRef` + active 绑定 + 声明一致）、精确版本（`assetVersionId`/`version`，PUBLISHED）、
    身份（`assetId`/`ref` + 绑定资产/版本/定义租户一致）、内容完整性（`digest` = 声明 canonical JSON 复算值）、
    验证结果（精确版本 + Digest 上的 passed `context.provider-contract/1` 评估，checks 全 passed）。
  - `resolveContextReferenceClosure`：从 DB 事实解析，缺任一字段即 fail-closed（明确错误码），不产出半成品。
  - `assertContextReferenceEntry` / `assertContextReferenceClosureComplete`：纯函数校验，缺任一字段抛
    `409 CONTEXT_REFERENCE_CLOSURE_INCOMPLETE`（`details.missingFields` 指明字段）。
  - `contextReferenceVerificationDigest`：从评估行确定性复算 `metadata.verificationDigest`，供 QA 复核。
- `governance/src/delivery/knowledge-context-entry.ts`：
  - `collectContextEntry` 改用 `resolveContextReferenceClosure`，CONTEXT 条目固定写入五项字段的挂载点
    （`providerRef`、`assetVersionId`/`version`、`assetId`/`ref`、`digest`、`metadata.evaluationRunId`/`metadata.verificationDigest`），
    并过 `assertContextReferenceEntry`；缺任一字段拒绝进入 ReleaseManifest。
  - `withKnowledgeContextEntries` 追加 CONTEXT 条目前同样校验，避免绕过路径。
  - 采集查询补 `av.type_schema_version`（只读列，不改任何 INSERT 顺序）。
- `governance/src/delivery/session-manifest.ts`：CONTEXT metadata 白名单增量追加 `verificationDigest` / `evaluationRunId`，
  并对 `verificationDigest` 做 digest 格式校验；历史 Manifest 缺键仍可验签，生产端强制带齐。
- `governance/test/acx-a-type-context-reference-closure.test.mjs`：新增隔离库正/反向与 `materialized=false` 用例。
- `governance/test/p1-manifest-knowledge-context.test.mjs`：夹具的 CONTEXT 版本改用真实声明摘要并补 passed
  `context.provider-contract/1` 评估行；采集断言补 `evaluationRunId`/`verificationDigest`。
- 文档：`docs/contracts/phase2-p1-context-implementation-notes.md` §9/§10/§11 与
  `docs/contracts/phase2-p1-manifest-knowledge-context-implementation-notes.md` §1.2/§9/§10。

不做：不改 `context-provider-version.ts` 的 INSERT 顺序；不改 `node-agent/**`；不新增迁移 / schema；不改旧 Digest；
不复制外部正文；不碰生产。

## 2. 验收命令（实际执行）

Windows 中文用户名下 `embedded-postgres` 的 `initdb` 需要 ASCII 路径，且沙箱会拦截 esbuild/postgres 子进程；
按 `ACX-A-TYPE-TOOL.RELEASE-CLOSURE` / `ACX-B-M2` 的方式用 `subst Z:` 把仓库根映射为 ASCII 盘符：

```powershell
subst Z: "<repo>"
Set-Location Z:\governance
$env:ACX_CONTEXT_RELEASE_PGDATA = "Z:\governance\.pgdata-acx-context-release-<pid>"
node --import tsx test/acx-a-type-context-reference-closure.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
Set-Location $env:USERPROFILE
subst Z: /D
```

### 2.1 测试结果

| 命令 | 结果 |
|---|---|
| `node --import tsx test/acx-a-type-context-reference-closure.test.mjs` | **PASS**（6 tests / 6 pass / 0 fail） |
| `node --import tsx test/p1-manifest-knowledge-context.test.mjs` | **PASS**（18 / 18） |
| `node --import tsx test/p1-10-manifest-wiring.test.mjs` | **PASS**（13 / 13） |
| `node --import tsx test/p1-context-provider.test.mjs` | **PASS**（12 / 12） |
| `node --import tsx test/p1-context-acl-merge.test.mjs` | **PASS**（2 / 2） |
| `node --import tsx test/p1-context-forge-adapter.test.mjs` | **PASS**（5 / 5） |
| `node --import tsx test/p1-runtime-resolve.test.mjs` | **PASS**（35 / 35） |
| `node --import tsx test/acx-a-type-tool-release-closure.test.mjs` | **PASS**（3 / 3） |
| `node --import tsx test/p1-buildartifact-knowledge-digest.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/deliv-session-manifest.test.mjs` | **PASS**（10 / 10） |
| `node --import tsx test/deliv-node-agent-protocol.test.mjs` | **PASS**（5 / 5） |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（31 / 31） |
| `node --import tsx test/skill-manifest-pg.test.mjs` | **PASS**（6 / 6） |
| `node --import tsx test/p1-knowledge-asset.test.mjs` | **PASS**（10 / 10） |
| `node --import tsx test/p1-knowledge-index-build.test.mjs` | **PASS**（16 / 16） |
| `node --import tsx test/p1-c2-tool-only-manifest.test.mjs` | **PASS**（2 / 2） |
| `node --import tsx test/phase2-ontology-wiring.test.mjs` | **PASS**（4 / 4） |
| `node --import tsx test/phase2-ontology-delivery.test.mjs` | **PASS**（9 / 9） |
| `node --import tsx test/gapc-p0-01-release-authority.test.mjs` | **PASS**（5 / 5） |
| `node --test node-agent/test/knowledge-reference.test.mjs` | **PASS**（exit 0；node-agent 未改动） |
| `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS**（无输出） |
| `git diff --check` | **PASS**（无输出） |

## 3. 新测试验收点

`governance/test/acx-a-type-context-reference-closure.test.mjs`（真实迁移 + 隔离库 + Fastify 路由 + node-agent loader 只读调用）：

1. **纯函数（Entry / Closure 两层）**：五字段任一缺失/非法（`provider` / `exactVersion` / `identity` /
   `contentIntegrity` / `verification`）→ `409 CONTEXT_REFERENCE_CLOSURE_INCOMPLETE`，`missingFields` 指明缺项。
2. **正向（隔离库）**：Context Provider 发布 → 版本 `content_digest` = 声明 canonical JSON 复算值且存在 passed
   `context.provider-contract/1` 评估 → RolePackage → BuildArtifact（`dependency_manifest.contexts` 精确版本 + digest）
   → ReleaseManifest 的 CONTEXT 条目带齐五项字段（`providerRef` / `assetVersionId+version` / `assetId+ref` /
   `digest` / `metadata.evaluationRunId+verificationDigest`）→ 验签通过 → SessionManifest 携带同一五项字段并验签通过；
   签发前后 `asset_version.content_digest` 不改写。
3. **反向（隔离库）**：Provider 未绑定/被停用（`CONTEXT_PROVIDER_ASSET_UNBOUND`）、`provider_ref` 漂移
   （`CONTEXT_PROVIDER_REF_MISMATCH`）、版本未 PUBLISHED（`CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`）、身份不一致
   （`CONTEXT_REFERENCE_CLOSURE_INCOMPLETE`，missing `identity`）、内容摘要不符
   （`CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID`）、评估未通过（`CONTEXT_PROVIDER_EVALUATION_FAILED`）、
   无评估结果（`CONTEXT_REFERENCE_VERIFICATION_MISSING`）均拒绝 `issueReleaseManifest`，`release_manifest` 行数保持 0；
   恢复事实后可正常签发（证明单点缺字段触发）。
4. **`materialized=false` 等价产物与不复制外部正文**：`POST /api/v1/context-providers/:id/resolve` 返回外部实时片段
   （仅在响应内）与五项引用；`asset_version` / `asset_artifact` 行数不变，实时解析结果不是新的 AssetVersion；
   外部正文不进入 ReleaseManifest / SessionManifest / `release_manifest` / `market_session_manifest` /
   `asset_version.schema`。节点侧 `loadSessionEntries`（未改 node-agent）只登记引用：
   `materialized=false`、`registered=true`、无 `path`、不落 `artifacts`、不包含外部正文；登记字段为
   Provider / 精确版本 / 身份 / Digest 引用而非外部正文。

## 4. 未覆盖 / 残余

- 任务边界要求不改 `node-agent/**`：节点侧 `session-protocol.mjs` 的 CONTEXT metadata 白名单尚未包含新增的
  `verificationDigest` / `evaluationRunId`。治理面已签名 Manifest 的五项字段完整；节点 `materialized=false`
  登记仍保留核心引用字段（Provider / 精确版本 / 身份 / Digest）且不复制正文。若要让节点 `loaded[].reference.metadata`
  也回显验证结果，需另开节点任务（不在本卡边界内）。
- `requiresApproval=false` 的内置 Context 种子与进入 `release.CONSUMABLE` 的审批边界仍按 M2 计划 §8 保持未决；
  本卡不把 Context 写成已经“可消费准入”。
- 独立 QA `.VERIFY` 未在本卡执行；生产环境、真实 RAGFlow / ContextForge、生产数据库/迁移均 **NOT RUN**。
- 未重跑全量 `npm test`（Windows `embedded-postgres` 环境限制）；已运行上列与 Context / Manifest / Release /
  Knowledge / Ontology / node-agent 引用直接相关的 19 个测试文件；新增 1 个测试文件。

## 5. 回滚

- `git revert <本 PR 提交>` 即可回退代码、测试与文档；无数据库迁移、无 schema 变更、无生产数据变更。
- 业务回滚口径：停止把新的 Context 引用放进可消费 Release；不改旧 Digest。
