# ACX-A-TYPE-CONTEXT.VERIFY 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-CONTEXT.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 依赖 | `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE` 已合（PR #97） |
| 状态 | 实验室八行实跑完成。未写 `release.CONSUMABLE`。PR #106 已开、不合并 |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/106 |
| 日期 | 2026-12-14 |
| 分支 | `lab/acx-a-type-context-verify` |
| 基线 | `feat/eaagp001-ontology-skill` @ `34d4c5157b3930ce18907388558212405735146f`（PR #101 Skill 八行合并） |
| 测试 | `governance/test/acx-a-type-context-verify.test.mjs` |
| 环境 | Windows lab，Node v24.19.0（`C:\Program Files\nodejs`）。一次性 Docker `postgres:16`，实测 **PostgreSQL 16.15**（Debian 16.15-1.pgdg13+2）。容器名 `acx-ctx-verify-<pid>`，测完 `docker rm -f`。未使用生产库 5432 |
| 证据性质 | 隔离库验收。**不是生产验收；生产准入仍 NOT ADMITTED** |

第 1 到第 6 行是这次隔离库读到的产品事实。第 7、8 行是带已知产品缺口的隔离库证据，不是产品原生端到端通过。发布后 `eval_status` 仍是 `unevaluated`；RolePackage 要求该投影为 `passed`，测试库手工补了这一列才组包、才有 BuildArtifact 和 Release。产品代码未改。真实 RAGFlow 与 ContextForge 未跑。

## 1. 八行

| 行 | 结果 | 这次读到的事实 |
|---|---|---|
| 创建 | 通过 | `POST /api/v1/context-providers`（`publish:false`）200。`asset_definition.id=context.acx.verify`，`kind=context`，`canonical_kind=context`，`tenant_id=tenant-a`，`asset_type_code=context`。Provider `cp.acx-context-verify` |
| 类型化配置 | 通过 | `type_schema_version=eaagp.context/v1`，`asset_type_code=context`。`schemaVersion=eaagp.context/v1`，`providerRef=acx-context-verify@1.0.0`，`delivery=REFERENCE`，`sourceKind=request-facts`，`freshnessSeconds=30`，`accessScope=tenant:tenant-a`。schema 没有 `text` / `chunks`，也不含外部正文标记 |
| 版本冻结 | 通过 | 发布前 `lifecycle_state=FROZEN`。`asset_lifecycle_event.to_state=FROZEN` 1 行，digest 与版本 digest 相同。该版本的 `asset_artifact` 行数为 0 |
| Digest | 通过 | `content_digest=sha256:92c37e538597391f1188ee136b3788eba18a5d659b871f02bb78bd7c441b00dc`，等于声明 canonical JSON 复算值。签发后 digest 不变 |
| 依赖 | 通过（真实边，不是空集形式行） | 冻结后 `asset_version.deps=[]`（空集形式，单独不作为本行证明）。随后 `POST /api/v1/dependencies` 写入 hard 边：`context.acx.verify@1.0.0` → `tool.acx.context.verify.dep@1.0.0`。`asset_dependencies` 1 行、`relation_type=hard`。可消费投影在 BuildArtifact：`context.acx.verify@1.0.0` + 上述 digest |
| 验证 | 通过（契约评估，不是真机） | `bind-asset` 发布后评估 `aer.ctx.6f46e30b-5f15-480e-8f3f-c6f87f55571f`，`gate_version=context.provider-contract/1`，`status=passed`。`verificationDigest=sha256:aa156813c022795b3af652469bfbbfbf2afa4a784e2faef0d441ed2d415ec99b`。测试断言发布后 `evalStatusBeforeProjection=unevaluated`，补投影前 `versionArtifactCount=0`。真实 RAGFlow / ContextForge **NOT RUN** |
| BuildArtifact 或等价产物 | 带已知产品缺口的隔离库证据，不是产品原生端到端通过 | 补投影前 `versionArtifactCount=0`。测试库把 `eval_status` 写成 `passed` 之后，`POST /api/v1/build-artifacts` 得到 `ba.1797256763769`。`dependency_manifest.contexts` 只有 assetId、assetVersionId、version、digest。标记串 `EXTERNAL-BODY-DO-NOT-COPY-acx-context-verify` 不在其中。`materialized=false` 的节点登记见第 3 节 |
| Release | 带已知产品缺口的隔离库证据，不是产品原生端到端通过 | 同样发生在手工补投影之后。`rel.acx.context.verify` 经评估与 approve 后为 `APPROVED`，再签发 ReleaseManifest。CONTEXT 条目五项见下。`artifact_release_pointer` 中 `release.CONSUMABLE` 行数为 0。ADR-0019 仍是 proposed。签发时 `asset_version` 行数仍为 2（context + tool） |

Release 五项：

| 字段 | 值 |
|---|---|
| provider | `acx-context-verify@1.0.0` |
| exactVersion | `1.0.0` |
| identity | `context.acx.verify@1.0.0` |
| contentIntegrity | `sha256:92c37e538597391f1188ee136b3788eba18a5d659b871f02bb78bd7c441b00dc` |
| verificationResult | `sha256:aa156813c022795b3af652469bfbbfbf2afa4a784e2faef0d441ed2d415ec99b` |

条目 `delivery=REFERENCE`，`indexBuildId=null`。清单验签 `digestBound=true`、`signatureValid=true`。

第 7、8 行是带已知产品缺口的隔离库证据，不是产品原生端到端通过。组包、BuildArtifact、Release 发生在测试库把 `eval_status` 从 `unevaluated` 写成 `passed` 之后。评估行本身是产品发布时写入的。测试断言锁住发布后 `evalStatusBeforeProjection=unevaluated`，以及补投影前 `versionArtifactCount=0`。

## 2. 负向

缺任一字段时，`POST /api/v1/releases/rel.acx.context.verify.missing/release-manifests` 返回 **409**，该 release 的 `release_manifest` 行数为 0。路由 `fail()` 的 HTTP 正文只有 code 和 message，`details.missingFields` 为 null。

| 被抽掉的字段 | HTTP | 抛出的 missingFields | manifest 行 |
|---|---|---|---|
| provider | 409 `CONTEXT_PROVIDER_ASSET_UNBOUND` | null | 0 |
| exactVersion | 409 `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` | null | 0 |
| identity | 409 `CONTEXT_REFERENCE_CLOSURE_INCOMPLETE` | `["identity"]` | 0 |
| contentIntegrity | 409 `CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID` | null | 0 |
| verification | 409 `CONTEXT_REFERENCE_VERIFICATION_MISSING` | null | 0 |

五项都拒绝签发。identity 以外的四项用各自的 409 码，抛出对象上也不带 `missingFields`。恢复后同一 release 可以签发，CONTEXT 条目的 `evaluationRunId` 回到 `aer.ctx.6f46e30b-5f15-480e-8f3f-c6f87f55571f`。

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

工作目录 `governance/`。Node 为 v24.19.0。数据库是上面的一次性容器，不是生产库。

```text
node --import tsx --test --test-reporter=spec test/acx-a-type-context-verify.test.mjs
```

DSH 复核后重跑：3 / 3 通过。断言锁住 `evalStatusBeforeProjection=unevaluated` 与补投影前 `versionArtifactCount=0`。同轮 `npx tsc --noEmit -p tsconfig.json` exit 0。stdout 在 `runs/acx-a-type-context-verify.out.txt`。

不依赖数据库的相关测试：

| 命令 | 结果 |
|---|---|
| `test/p1-context-acl-merge.test.mjs` + `test/p1-context-forge-adapter.test.mjs` | 7 / 7 |
| `test/context-composition.test.mjs` + `test/context-delivery.test.mjs` | 8 / 8 |

## 5. 缺口与未覆盖

### 后续产品任务

发布 Context 版本时写入 `asset_evaluation_runs`，但不回写 `asset_version.eval_status`。这次发布后该列是 `unevaluated`。RolePackage 组包要求 `eval_status=passed`，否则 409 `ASSET_VERSION_NOT_PUBLISHED`。把 passed 评估投影回 `eval_status` 是后续产品任务。本卡只锁住这个缺口，不改产品代码。

- 测试库手工补了 `eval_status` 才走出第 7、8 行。这两行不是产品原生端到端通过。
- 签发路由的 HTTP 正文不转发 `details.missingFields`。拒绝本身是 409，manifest 行数为 0。
- Context 版本没有 `asset_artifact` 行。等价产物是 BuildArtifact 的 contexts 投影，加上 `materialized=false` 的五项引用。
- `acx-a-type-context-reference-closure.test.mjs` 在本机 **NOT RUN**：`before()` 的 embedded-postgres UTF8 initdb 失败，`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`。文件里的断言没有执行。`p1-manifest-knowledge-context.test.mjs` 与 `p1-context-provider.test.mjs` 走同一套 Windows embedded UTF8 初始化；前者的 `before()` 同样挡住用例，后者未完成。这三份文件的数据库用例不以这次 Windows 结果作为通过。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。进入可消费标记仍要 §8。
- 全量 `npm test`、node-agent、console、UI **NOT RUN**。生产仍 NOT ADMITTED。本证据不把父任务标成 DONE。
