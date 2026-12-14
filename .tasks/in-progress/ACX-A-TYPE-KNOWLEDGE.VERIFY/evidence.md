# ACX-A-TYPE-KNOWLEDGE.VERIFY 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-KNOWLEDGE.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md`） |
| 状态 | 实验室八行实跑完成。未写 `release.CONSUMABLE`。PR #102 已开、不合并 |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/102 |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-knowledge-verify` |
| 基线 | `feat/eaagp001-ontology-skill` @ `6db99f2776fca0087a01ae030f0449dfa73e0da9`（含已合并的 #98 Knowledge 闭包、#99 Ontology、#100 Schema） |
| 测试 | `governance/test/acx-a-type-knowledge-verify.test.mjs` |
| 环境 | Windows lab，Node v24.19.0（`C:\Program Files\nodejs`）。一次性 Docker `postgres:16`，实测 **PostgreSQL 16.15**（Debian 16.15-1.pgdg13+2）。容器名 `acx-kn-verify-<pid>`，测完 `docker rm -f`。相关回归用过的 `acx-kn-related-pg`（`127.0.0.1:56068`）也已删除。未使用生产库 5432 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

八行都有这次实跑记录。依赖行是一条指向 Tool 版本的真实 hard 边，评估闭包解析通过。冻结时产品仍把 `deps` 写成 `[]`，那一笔单独只是空集形式，不作为本行证明。验证行走的是进程内 mock 探针，真实 RAGFlow 未跑。

## 1. 八行

| 行 | 结果 | 这次读到的事实 |
|---|---|---|
| 创建 | 通过 | `POST /api/v1/assets` 200。`asset_definition.id=knowledge.acx.verify`，`kind=knowledge`，`tenant_id=tenant-a` |
| 类型化配置 | 通过 | `type_schema_version=eaagp.knowledge/v2`。parser `parser.pdf-text`，chunking `paragraph`，acl 只留 `acl.knowledge.mfg-craft@v5`，retrieval `hybrid`。版本 schema 不含 `documents` / `chunks` |
| 版本冻结 | 通过 | 创建后 `lifecycle_state=FROZEN`。`asset_lifecycle_event.to_state=FROZEN` 的 digest 与版本 digest 相同。`asset_artifact.kind=COMPILED` |
| Digest | 通过 | `content_digest=sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957`。`GET` 版本 `digestMatches=true`。签发后 digest 不变 |
| 依赖 | 通过（真实依赖，不是空集形式行） | 冻结后 `asset_version.deps=[]`（空集形式，单独不作为本行证明）。随后 `POST /api/v1/dependencies` 写入 hard 边：`knowledge.acx.verify@1.0.0` → `tool.acx.verify.dep@1.0.0`。评估 `dependencyClosure.passed=true`，`missing=[]`，`asset_dependencies` 1 行、`relation_type=hard`。可消费投影在 BuildArtifact：`knowledge.acx.verify@1.0.0` + 上述 digest |
| 验证 | 通过（mock） | Index build `kib.6fb64963-034c-4f3e-a8cd-f859dff1e5a4`：BUILT → VERIFIED → PUBLISHED。`verification_digest=sha256:a6bc1837667b1df575e7b5d0197fabf6190101b2eddea80bca5bec1c55cc062f`。`adapterMode=mock`。真实 RAGFlow **NOT RUN** |
| BuildArtifact | 通过 | `ba.1797254695012`。`dependency_manifest.knowledge` 只有 assetId、assetVersionId、version、digest。标记串 `EXTERNAL-BODY-DO-NOT-COPY-acx-knowledge-verify` 不在 `dependency_manifest` 或 `profile_bundle_refs` |
| Release | 通过（不是 CONSUMABLE） | `rel.acx.knowledge.verify` 经评估与 approve 后为 `APPROVED`，再签发 ReleaseManifest。KNOWLEDGE 条目五项见下。`artifact_release_pointer` 中 `release.CONSUMABLE` 行数为 0。ADR-0019 仍是 proposed |

Release 五项：

| 字段 | 值 |
|---|---|
| provider | `ragflow-provider@1.2.0` |
| exactVersion | `1.0.0` |
| identity | `knowledge.acx.verify@1.0.0` |
| contentIntegrity | `sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957` |
| verificationResult | `sha256:a6bc1837667b1df575e7b5d0197fabf6190101b2eddea80bca5bec1c55cc062f` |

条目 `delivery=REFERENCE`。清单验签 `digestBound=true`、`signatureValid=true`。

## 2. 负向

缺任一字段时，`POST /api/v1/releases/rel.acx.knowledge.verify.missing/release-manifests` 返回 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，该 release 的 `release_manifest` 行数为 0。路由 `fail()` 的 HTTP 正文只有 code 和 message，`details.missingField` 为 null。同一错误在 `issueReleaseManifest` 抛出的对象上带 `missingField`，与被抽掉的字段一致。

| 被抽掉的字段 | HTTP | 抛出的 missingField | manifest 行 |
|---|---|---|---|
| provider | 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` | provider | 0 |
| exactVersion | 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` | exactVersion | 0 |
| identity | 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` | identity | 0 |
| contentIntegrity | 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` | contentIntegrity | 0 |
| verificationResult | 422 `KNOWLEDGE_REFERENCE_INCOMPLETE` | verificationResult | 0 |

`resolved_config.skipPdp=true`：422 `KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY`，manifest 行数 0。

`resolved_config.copyBody` 带上外部标记串：422 `KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN`，manifest 行数 0。已生成的 BuildArtifact 仍不含该标记串。

## 3. 命令与结果

工作目录 `governance/`。Node 为 v24.19.0。数据库是上面的一次性容器，不是生产库。

```text
node --import tsx --test --test-reporter=spec test/acx-a-type-knowledge-verify.test.mjs
```

本轮复核重跑：3 / 3 通过（八行、缺字段、ACL 与正文）。同轮 `npx tsc --noEmit -p tsconfig.json` exit 0。stdout 摘录：

```text
[acx-knowledge-verify] postgres 16.15 (Debian 16.15-1.pgdg13+2) | PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
[acx-knowledge-verify] matrix {"postgres":"16.15 (Debian 16.15-1.pgdg13+2) | PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit","create":{"assetId":"knowledge.acx.verify","kind":"knowledge","tenantId":"tenant-a"},"typedConfig":{"typeSchemaVersion":"eaagp.knowledge/v2","schemaVersion":"eaagp.knowledge/v2","parserId":"parser.pdf-text","chunking":"paragraph","aclRef":"acl.knowledge.mfg-craft@v5","retrieval":"hybrid"},"freeze":{"lifecycleState":"FROZEN","eventDigest":"sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957","artifactKind":"COMPILED"},"digest":{"contentDigest":"sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957","digestMatches":true,"unchangedAfterRelease":true},"dependency":{"form":"resolved-edge","emptySetOnly":false,"freezeDeps":[],"sourceVersionId":"knowledge.acx.verify@1.0.0","targetVersionId":"tool.acx.verify.dep@1.0.0","targetKind":"tool","relationType":"hard","dependencyClosure":true,"assetDependencyCount":1},"verification":{"indexBuildId":"kib.6fb64963-034c-4f3e-a8cd-f859dff1e5a4","status":"PUBLISHED","verificationDigest":"sha256:a6bc1837667b1df575e7b5d0197fabf6190101b2eddea80bca5bec1c55cc062f","adapterMode":"mock","realRagflow":"NOT RUN"},"buildArtifact":{"artifactId":"ba.1797254695012","knowledge":[{"digest":"sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957","assetId":"knowledge.acx.verify","version":"1.0.0","assetVersionId":"knowledge.acx.verify@1.0.0"}],"externalBodyCopied":false},"release":{"releaseId":"rel.acx.knowledge.verify","packageStatus":"APPROVED","fields":{"provider":"ragflow-provider@1.2.0","exactVersion":"1.0.0","identity":"knowledge.acx.verify@1.0.0","contentIntegrity":"sha256:ec4f822d67334669b5862416c6ee1cc56af00f5ed7ea18e48b8182753ebe2957","verificationResult":"sha256:a6bc1837667b1df575e7b5d0197fabf6190101b2eddea80bca5bec1c55cc062f"},"consumablePointers":0,"adr0019":"proposed"}}
[acx-knowledge-verify] missing {"field":"provider","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":null,"missingField":"provider","manifestRows":0}
[acx-knowledge-verify] missing {"field":"exactVersion","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":null,"missingField":"exactVersion","manifestRows":0}
[acx-knowledge-verify] missing {"field":"identity","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":null,"missingField":"identity","manifestRows":0}
[acx-knowledge-verify] missing {"field":"contentIntegrity","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":null,"missingField":"contentIntegrity","manifestRows":0}
[acx-knowledge-verify] missing {"field":"verificationResult","httpStatus":422,"code":"KNOWLEDGE_REFERENCE_INCOMPLETE","httpMissingField":null,"missingField":"verificationResult","manifestRows":0}
[acx-knowledge-verify] acl {"status":422,"code":"KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY","manifestRows":0}
[acx-knowledge-verify] body {"status":422,"code":"KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN","manifestRows":0,"buildArtifactContainsExternalBody":false}
```

相关回归是同日早先的实跑，本轮没有再跑（同一台一次性 `postgres:16`，库 `acx_knowledge_ref` 与 `p1_manifest_kc`，测完删容器）：

| 命令 | 结果 |
|---|---|
| `node --import tsx --test --test-reporter=spec test/acx-a-type-knowledge-reference-closure.test.mjs`（`ACX_KNOWLEDGE_REF_PG_URL`） | 4 / 4 |
| `node --import tsx --test --test-reporter=spec test/p1-manifest-knowledge-context.test.mjs`（`P1_MANIFEST_PG_URL`） | 18 / 18 |
| `node --import tsx --test --test-reporter=spec test/p1-buildartifact-knowledge-digest.test.mjs` | 6 / 6 |
| `node --test --test-reporter=spec test/knowledge-reference.test.mjs`（`node-agent/`，不连库） | 8 / 8 |
| `npx tsc --noEmit -p tsconfig.json` | exit 0 |

## 4. 后续与缺口

- **后续（产品卡，本卡不改）**：HTTP 错误体缺 `missingField`。`POST /api/v1/releases/:releaseId/release-manifests` 的 `fail()` 只回 code 和 message，`error.details.missingField` 为 null。`issueReleaseManifest` 抛出的对象带齐 `details.missingField`，拒绝码和零行都已测到。这是已披露的产品信封缺口，本卡不改产品代码，由另开的产品卡跟踪。
- 未写 `release.CONSUMABLE`。这次签发停在 `package_release.status=APPROVED` 加上 ReleaseManifest。可消费标记仍属 §8，本单不代写。
- 真实 RAGFlow **NOT RUN**。验证行的探针是 `RAGFLOW_MODE=mock`。
- `p1-knowledge-asset.test.mjs`、`p1-knowledge-evaluation.test.mjs`、`p1-knowledge-index-build.test.mjs` 只走 embedded-postgres。本机中文用户名下 initdb 仍会因非 UTF-8 用户名失败，这三份文件本次 **NOT RUN**。八行本身走了创建、冻结、评估、索引构建、验证和发布这些 API。
- 全量 `npm test`、生产库、生产部署 **NOT RUN**。ADR-0019 未改，仍为 proposed。
