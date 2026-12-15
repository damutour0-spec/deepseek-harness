# ACX-A-TYPE-CONTEXT.VERIFY 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-CONTEXT.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5）+ item 132（CONTEXT 发布后 `eval_status` 投影回写） |
| 依赖 | `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE` 已合（PR #97） |
| 状态 | 实验室八行实跑完成；item 132 修复发布路径把 passed 评估投影回 `asset_version.eval_status`，第 7、8 行现为产品原生通过。未写 `release.CONSUMABLE`。PR #106 历史已合并；item 132 新分支 PR #109 先开不合并 |
| PR | item 132：https://github.com/damutour0-spec/deepseek-harness/pull/109（先开不合并）；PR #106（历史，已合并）：https://github.com/damutour0-spec/deepseek-harness/pull/106 |
| 日期 | 2026-12-15（item 132 修复后复跑） |
| 分支 | `fix/context-eval-status-projection`（基于 `0d6ed75`） |
| 基线 | `0d6ed75` |
| 测试 | `governance/test/acx-a-type-context-verify.test.mjs` |
| 环境 | Windows lab，Node v24.19.0（`C:\Program Files\nodejs`）。原 PR #106 的 PG16.15（Docker 一次性 `postgres:16`）结果保留为历史；item 132 复跑时本机 Docker daemon 未运行且当前用户无法启动 Docker 服务，改用 embedded-postgres（`ACX_CONTEXT_VERIFY_PG=embedded`，实测 **PostgreSQL 18.4**，UTF8 initdb 因中文用户名失败后回退 **SQL_ASCII**）。PG16 Docker 复跑 **NOT RUN**；未使用生产库 5432 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

第 1 到第 6 行是这次隔离库读到的产品事实。第 7、8 行自 item 132 起为产品原生路径通过：发布/验证通过时写入同 digest 的 passed `asset_evaluation_runs`（`gate_version=context.provider-contract/1`），并在同一事务把 `asset_version.eval_status` 投影为 `passed`，测试不再手工补该列。真实 RAGFlow 与 ContextForge 未跑。

## 1. 八行

| 行 | 结果 | 这次读到的事实 |
|---|---|---|
| 创建 | 通过 | `POST /api/v1/context-providers`（`publish:false`）200。`asset_definition.id=context.acx.verify`，`kind=context`，`canonical_kind=context`，`tenant_id=tenant-a`，`asset_type_code=context`。Provider `cp.acx-context-verify` |
| 类型化配置 | 通过 | `type_schema_version=eaagp.context/v1`，`asset_type_code=context`。`schemaVersion=eaagp.context/v1`，`providerRef=acx-context-verify@1.0.0`，`delivery=REFERENCE`，`sourceKind=request-facts`，`freshnessSeconds=30`，`accessScope=tenant:tenant-a`。schema 没有 `text` / `chunks`，也不含外部正文标记 |
| 版本冻结 | 通过 | 发布前 `lifecycle_state=FROZEN`、`eval_status=unevaluated`。`asset_lifecycle_event.to_state=FROZEN` 1 行，digest 与版本 digest 相同。该版本的 `asset_artifact` 行数为 0 |
| Digest | 通过 | `content_digest=sha256:92c37e538597391f1188ee136b3788eba18a5d659b871f02bb78bd7c441b00dc`，等于声明 canonical JSON 复算值。签发后 digest 不变 |
| 依赖 | 通过（真实边，不是空集形式行） | 冻结后 `asset_version.deps=[]`（空集形式，单独不作为本行证明）。随后 `POST /api/v1/dependencies` 写入 hard 边：`context.acx.verify@1.0.0` → `tool.acx.context.verify.dep@1.0.0`。`asset_dependencies` 1 行、`relation_type=hard`。可消费投影在 BuildArtifact：`context.acx.verify@1.0.0` + 上述 digest |
| 验证 | 通过（契约评估，不是真机） | `bind-asset` 发布后评估 `aer.ctx.3b625b73-a5a2-4cdd-8b8c-1621ad09e4e5`，`gate_version=context.provider-contract/1`，`status=passed`。`verificationDigest=sha256:a31f4c61e55367c0f445a185e01c17d3c84d7126194d5fdb14330d3a9682c418`。测试断言冻结后 `eval_status=unevaluated`，发布后 `evalStatusAtPublish=passed`（产品投影，经 `asset-production.ts` 共享投影函数），发布时 `versionArtifactCount=0`；另有失败评估用例断言 `eval_status=failed` 且不迁移生命周期，以及事务异常回滚用例断言 `eval_status` 不变、评估行回滚。真实 RAGFlow / ContextForge **NOT RUN** |
| BuildArtifact 或等价产物 | 通过（原生产品路径） | 发布后 `eval_status=passed` 由产品写入，测试不再手工补投影。`POST /api/v1/build-artifacts` 得到 `ba.1797303966929`。`dependency_manifest.contexts` 只有 assetId、assetVersionId、version、digest。标记串 `EXTERNAL-BODY-DO-NOT-COPY-acx-context-verify` 不在其中。`materialized=false` 的节点登记见第 3 节 |
| Release | 通过（原生产品路径） | 不再需要手工补投影。`rel.acx.context.verify` 经评估与 approve 后为 `APPROVED`，再签发 ReleaseManifest。CONTEXT 条目五项见下。`artifact_release_pointer` 中 `release.CONSUMABLE` 行数为 0。ADR-0019 仍是 proposed。签发时 `asset_version` 行数仍为 2（context + tool） |

Release 五项：

| 字段 | 值 |
|---|---|
| provider | `acx-context-verify@1.0.0` |
| exactVersion | `1.0.0` |
| identity | `context.acx.verify@1.0.0` |
| contentIntegrity | `sha256:92c37e538597391f1188ee136b3788eba18a5d659b871f02bb78bd7c441b00dc` |
| verificationResult | `sha256:a31f4c61e55367c0f445a185e01c17d3c84d7126194d5fdb14330d3a9682c418` |

条目 `delivery=REFERENCE`，`indexBuildId=null`。清单验签 `digestBound=true`、`signatureValid=true`。

item 132 起，Context 发布路径在写 passed `asset_evaluation_runs` 的同一事务把 `asset_version.eval_status` 投影为 `passed`（失败评估投影为 `failed`）。投影复用 `governance/src/asset-production.ts` 的共享函数 `projectAssetEvaluationStatus`（`runAssetEvaluation` 与 Context 评估门共用），`context-provider-version.ts` 不再内联 `UPDATE asset_version`，满足 GAPA-R2-00.APP-WRITE 的源码扫描守卫。第 7、8 行现为产品原生路径通过。此前 PR #106 在 PG16.15 上用测试库手工补列取得的第 7、8 行结果仅作历史记录；本文件按 item 132 修复后的隔离库复跑结果更新。

## 2. 负向

缺任一字段时，`POST /api/v1/releases/rel.acx.context.verify.missing/release-manifests` 返回 **409**，该 release 的 `release_manifest` 行数为 0。路由 `fail()` 的 HTTP 正文只有 code 和 message，`details.missingFields` 为 null。

| 被抽掉的字段 | HTTP | 抛出的 missingFields | manifest 行 |
|---|---|---|---|
| provider | 409 `CONTEXT_PROVIDER_ASSET_UNBOUND` | null | 0 |
| exactVersion | 409 `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` | null | 0 |
| identity | 409 `CONTEXT_REFERENCE_CLOSURE_INCOMPLETE` | `["identity"]` | 0 |
| contentIntegrity | 409 `CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID` | null | 0 |
| verification | 409 `CONTEXT_REFERENCE_VERIFICATION_MISSING` | null | 0 |

五项都拒绝签发。identity 以外的四项用各自的 409 码，抛出对象上也不带 `missingFields`。恢复后同一 release 可以签发，CONTEXT 条目的 `evaluationRunId` 回到 `aer.ctx.3b625b73-a5a2-4cdd-8b8c-1621ad09e4e5`。

## 3. materialized=false

`POST /api/v1/context-providers/cp.acx-context-verify/resolve` 200。响应 `delivery=REFERENCE`，引用仍是原来的 `context.acx.verify@1.0.0` 与同一 digest。响应里的 `contextItems[0].text` 是外部标记串。

| 检查 | 结果 |
|---|---|
| 新 AssetVersion | 0。resolve 前后 `asset_version` id 集合相同 |
| 新 `asset_artifact` | 0 |
| 外部正文进入 `release_manifest` / `asset_version.schema` / `context_provider_definitions.config` / `build_artifact.dependency_manifest` | 否 |
| 节点登记 | `materialized=false`，`registered=true`，`delivery=REFERENCE`，`path` 无，`artifacts` 里没有 CONTEXT |
| 五项 | provider `acx-context-verify@1.0.0`；exactVersion `context.acx.verify@1.0.0`；identity `context.acx.verify`；contentIntegrity 上述 digest；verificationResult 上述 verificationDigest（在 SessionManifest CONTEXT metadata，不在节点落盘正文里） |

节点侧调用的是现有 `node-agent/session-loader.mjs`，本卡没有改 node-agent。

## 4. 命令与结果

工作目录 `governance/`。Node 为 v24.19.0。数据库是上面的隔离库（见环境；PostgreSQL 18.4 embedded SQL_ASCII），不是生产库。

```text
ACX_CONTEXT_VERIFY_PG=embedded node --import tsx --test --test-reporter=spec test/acx-a-type-context-verify.test.mjs
```

本轮结果：5 / 5 通过。断言锁住冻结后 `eval_status=unevaluated`、发布后 `evalStatusAtPublish=passed`（产品投影，无手工补列），以及发布时 `versionArtifactCount=0`；失败评估用例断言 `eval_status=failed` 且生命周期停在 `FROZEN`；投影事务异常用例（触发器使投影更新抛错）断言返回 500、`eval_status` 保持 `unevaluated`、passed 评估行被同事务 ROLLBACK 不落库、无 EVALUATED/PUBLISHED 生命周期事件，恢复后重绑成功投影为 `passed`。同轮 `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` exit 0。stdout 在 `runs/acx-a-type-context-verify.out.txt`。

相关回归（同一本地环境，PG18.4 embedded SQL_ASCII；stdout 均在 `.tasks/in-progress/ACX-A-TYPE-CONTEXT.VERIFY/runs/`）：

| 命令 | 结果 | stdout |
|---|---|---|
| `GAPA_R2_APP_WRITE_PG=embedded test/gapa-r2-00-app-write.test.mjs` | 7 / 7（含源码扫描守卫：`context` / `knowledge` / `tool` / `freezeAssetVersion` 不再出现 `UPDATE asset_version`；以及三条冻结路径受保护列与回滚） | `runs/gapa-r2-00-app-write.out.txt` |
| `test/acx-a-type-context-reference-closure.test.mjs` | 6 / 6（移除手工补 `eval_status`，断言发布后 `eval_status=passed`） | `runs/acx-a-type-context-reference-closure.out.txt` |
| `test/p1-10-manifest-wiring.test.mjs` | 13 / 13（移除 Context 手工补投影，含 RolePackage → BuildArtifact → ReleaseManifest → SessionManifest） | `runs/p1-10-manifest-wiring.out.txt` |
| `test/p1-context-provider.test.mjs` | 12 / 12 | `runs/p1-context-provider.out.txt` |
| `test/context-composition.test.mjs` + `test/context-delivery.test.mjs` + `test/p1-context-acl-merge.test.mjs` + `test/p1-context-forge-adapter.test.mjs` + `test/release-signing.test.mjs` | 21 / 21（不依赖 DB） | `runs/context-nondb-regression.out.txt` |
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | exit 0（无诊断） | `runs/governance-tsc.out.txt` |

## 5. 缺口与未覆盖

### 已收敛

- item 132：Context 发布写入 passed 评估时，同一事务把 `asset_version.eval_status` 投影为 `passed`（失败评估为 `failed`）。投影抽到 `governance/src/asset-production.ts` 的共享函数 `projectAssetEvaluationStatus`，`runAssetEvaluation` 与 Context 评估门共用，`context-provider-version.ts` 不内联 `UPDATE asset_version`（GAPA-R2-00.APP-WRITE 扫描守卫已通过）。RolePackage 组包门禁不再需要测试夹具手工补列；Context 八行、Reference Closure、P1-10 全链均走产品原生路径。
- 其它类型的既有评估路径（`runAssetEvaluation`、`evaluateKnowledgeVersion`、`evaluateOntologyVersion`）原本就会回写 `eval_status`；本次检查后只补 Context 发布路径，未改其它类型。

### 仍未覆盖 / 边界

- **生命周期提交边界**：评估行写入与 `asset_version.eval_status` 投影在同一事务；随后 `publishContextProviderVersion` 通过 `transitionAssetVersionLifecycle` 分别提交 EVALUATED 与 PUBLISHED 的事件/投影（既有状态机路径），因此 `PUBLISHED` 是评估事务之后的另一次提交。当前 P0-1 / ACX 契约未要求评估与 PUBLISHED 在同一事务；若后续契约要求同一事务，需单独立项收敛。
- 签发路由的 HTTP 正文不转发 `details.missingFields`。拒绝本身是 409，manifest 行数为 0。
- Context 版本没有 `asset_artifact` 行。等价产物是 BuildArtifact 的 contexts 投影，加上 `materialized=false` 的五项引用。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。进入可消费标记仍要 §8。
- 本机 PG16 Docker 复跑 **NOT RUN**：Docker daemon 未运行且当前用户无权限启动 `com.docker.service`；本轮隔离库为 embedded PostgreSQL 18.4（SQL_ASCII）。QA 可在有 Docker 的环境用默认 Windows 路径复跑 PG16。
- `p1-manifest-knowledge-context.test.mjs` 与 `asset-role-closure.test.mjs` 本轮 **NOT RUN**：本地 Chinese Windows embedded initdb 需 SQL_ASCII fallback，未在本卡改动这两个测试的 bootstrap。
- 真实 RAGFlow / ContextForge **NOT RUN**。全量 `npm test`、node-agent、console、UI **NOT RUN**。生产仍 NOT ADMITTED。本证据不把父任务标成 DONE。
