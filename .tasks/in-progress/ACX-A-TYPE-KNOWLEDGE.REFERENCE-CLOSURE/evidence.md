# ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md`） |
| 状态 | 实验室实现、文档与契约对齐、隔离库复跑完成；PR #98 待合并（不合并） |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-knowledge-reference-closure` |
| 基线 | `feat/eaagp001-ontology-skill` @ `2517783`（含已合并的 #97 CONTEXT 闭包与 #95） |
| 实现提交 | `f51e7ab`（变基前为 `bc112bb`，已重写） |
| 环境 | Windows lab，Node v24.19.0。本机中文用户名下 `embedded-postgres` 的 `initdb` 仍因用户名非 UTF-8 失败。复跑使用一次性 Docker `postgres:16`（`127.0.0.1:55472`，库 `acx_knowledge_ref` 与 `p1_manifest_kc`），测试结束即 `docker rm -f`。未使用生产库 5432 |
| 证据性质 | 隔离库验收与文档对齐。**不是生产验收；生产准入仍 NOT ADMITTED** |

## 1. 改动

可消费 Release 的 KNOWLEDGE 引用只收五项：Provider、精确版本、身份、内容完整性、验证结果。验证结果只取 `knowledge_index_build.verification_digest`。缺任一字段则 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，不写 `release_manifest` 行。`build_spec_digest` 不能顶替验证结果。

- `governance/src/knowledge/knowledge-release-reference.ts`：`bindKnowledgeReleaseReference` / `parseKnowledgeReleaseReference`。
- `governance/src/knowledge/knowledge-contract.ts`：四个错误码 `KNOWLEDGE_REFERENCE_INCOMPLETE`、`KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY`、`KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET`、`KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN`。
- `governance/src/delivery/knowledge-context-entry.ts`：KNOWLEDGE 分支走 `bindKnowledgeReleaseReference`。变基到 #97 之后，CONTEXT 分支仍走 `resolveContextReferenceClosure` / `assertContextReferenceEntry`，两边都保留。
- `governance/test/acx-a-type-knowledge-reference-closure.test.mjs`：隔离库正向与反向。
- `docs/contracts/phase2-p1-manifest-knowledge-context.md`：§1.3 / §3 与 §7 改为只取 `verification_digest`，并写入模块与四个错误码。
- `docs/contracts/phase2-p1-knowledge-implementation-notes.md`、`docs/contracts/phase2-p1-manifest-knowledge-context-implementation-notes.md`：删去 `verification_digest ?? build_spec_digest` 作为 Release 引用的写法。

`knowledgeIndexBuildView.indexBuildDigest` 仍是构建读模型：尚未写出 `verification_digest` 时回显 `build_spec_digest`。该回显不进入 Release。

不做：不改 `knowledge-version.ts` 的 INSERT 顺序；不改 `node-agent/**`；不改 ADR-0019（仍为 proposed）；不改旧 Digest；不新增迁移；不碰生产；不合并 PR。

## 2. 验收命令（2026-12-14 复跑）

Node 取 `C:\Program Files\nodejs`（v24.19.0）。数据库是一次性容器，不是生产库：

```powershell
docker run -d --name acx-knowledge-docs-pg -e POSTGRES_USER=mfg -e POSTGRES_PASSWORD=mfg -e POSTGRES_DB=postgres -p 127.0.0.1:55472:5432 postgres:16
docker exec acx-knowledge-docs-pg psql -U mfg -d postgres -c "CREATE DATABASE acx_knowledge_ref;" -c "CREATE DATABASE p1_manifest_kc;"
$env:ACX_KNOWLEDGE_REF_PG_URL = "postgres://mfg:mfg@127.0.0.1:55472/acx_knowledge_ref"
node --import tsx test/acx-a-type-knowledge-reference-closure.test.mjs
$env:P1_MANIFEST_PG_URL = "postgres://mfg:mfg@127.0.0.1:55472/p1_manifest_kc"
node --import tsx test/p1-manifest-knowledge-context.test.mjs
node --import tsx test/skill-manifest.test.mjs
npx tsc --noEmit -p tsconfig.json
docker rm -f acx-knowledge-docs-pg
```

工作目录为 `governance/`。`skill-manifest` 与 `tsc` 不连数据库。

### 2.1 本次结果

| 命令 | 结果 |
|---|---|
| `node --import tsx test/acx-a-type-knowledge-reference-closure.test.mjs` | **PASS**（4 / 4） |
| `node --import tsx test/p1-manifest-knowledge-context.test.mjs` | **PASS**（18 / 18） |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（31 / 31） |
| `npx tsc --noEmit -p tsconfig.json` | **PASS**（exit 0，无诊断） |

### 2.2 变基到 #97 之后的复跑（2026-12-14）

主线已含 `2517783`（#97）。本分支 rebase 后，共享采集器同时保留 CONTEXT 五字段闭包与 KNOWLEDGE 五字段闭包。一次性容器 `acx-knowledge-rebase-pg`（`postgres:16`，`127.0.0.1:55473`），测完 `docker rm -f`。未使用生产库 5432。

| 命令 | 结果 |
|---|---|
| `node --import tsx test/acx-a-type-knowledge-reference-closure.test.mjs` | **PASS**（4 / 4） |
| `node --import tsx test/p1-manifest-knowledge-context.test.mjs` | **PASS**（18 / 18）。同一用例同时断言 KNOWLEDGE 的 `indexBuildDigest` 与 CONTEXT 的 `evaluationRunId` / `verificationDigest` |
| `node --import tsx test/skill-manifest.test.mjs` | **PASS**（32 / 32）。比变基前多 1 条，来自主线 #95 已合并的技能 Digest 用例 |
| `npx tsc --noEmit -p tsconfig.json` | **PASS**（exit 0，无诊断） |

## 3. 新测试验收点

`governance/test/acx-a-type-knowledge-reference-closure.test.mjs`：

1. **正向**：五项齐全时 KNOWLEDGE Entry 进入可消费 Release。`parseKnowledgeReleaseReference` 读回 provider、exactVersion、identity、contentIntegrity、verificationResult。BuildArtifact 的 `dependency_manifest.knowledge` 仍只有 assetId、assetVersionId、version、digest。外部正文不出现在 BuildArtifact 或 Session 条目。签发前后 `content_digest` 不变。
2. **反向（验证结果）**：`verification_digest` 置空后 `issueReleaseManifest` 返回 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，`missingField=verificationResult`，该 release 的 `release_manifest` 行数为 0。
3. **反向（其余四项）**：空 provider、`latest`、身份与版本不一致、空 content digest 均在采集时拒绝，并在 finally 中恢复原值。
4. **反向（外部事实）**：`skipPdp` 返回 `KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY`；`engineTable` 返回 `KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET`。

## 4. 未覆盖

- `skill-manifest-pg.test.mjs`（6）与 `p1-10-manifest-wiring.test.mjs`（13）没有外部数据库 URL，会自己跑 `embedded-postgres`。本机 `initdb` 仍因用户名编码失败，**本次未重跑**。DSH 对实现提交 `bc112bb` 的复核已记录这两项为 6/6 与 13/13。本次只改文档与证据，不改那两条测试所覆盖的代码路径。
- 未跑全量 `npm test`。真实 RAGFlow、ContextForge、生产库与生产部署 **NOT RUN**。
- 独立 `.VERIFY` 与 `release.CONSUMABLE` 仍是后续任务。本卡不把 Release 写成已经可消费准入。
- `knowledgeIndexBuildView` 的构建读模型回显未改。

## 5. 回滚

- `git revert` 本分支相对 `2517783` 的提交即可回退 Knowledge 闭包、测试与文档，不会撤掉已在主线上的 CONTEXT 闭包。无数据库迁移，无 schema 变更，无生产数据变更。
- 业务回滚口径：停止把新的 KNOWLEDGE REFERENCE 放进可消费 Release；不改旧 Digest。
