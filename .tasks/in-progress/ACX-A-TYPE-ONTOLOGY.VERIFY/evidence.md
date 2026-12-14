# ACX-A-TYPE-ONTOLOGY.VERIFY 证据

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-ONTOLOGY.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5；路线图 §3 Ontology 列） |
| 状态 | 实验室验证完成（八行实跑 + 编译 JSON 不是 Release 反向）；独立 QA 尚未执行；PR 未合并（不合并） |
| 依赖 | `ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE` 已合（PR #99，merge `08a9231`） |
| 基线 | `feat/eaagp001-ontology-skill` @ `6db99f2776fca0087a01ae030f0449dfa73e0da9`（PR #100 合并后） |
| 分支 | `lab/acx-a-type-ontology-verify` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/104 （未合并） |
| 日期 | 2026-12-14 |
| 环境 | Windows lab。Node v24.19.0。本单矩阵测试与 PR #99 原测试均使用一次性 Docker `postgres:16` 隔离库；不连接生产，不读调用方已有 `DATABASE_URL` |
| PostgreSQL（本单矩阵 + PR #99） | Docker `postgres:16` 一次性容器：`PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit`，`server_version=16.15 (Debian 16.15-1.pgdg13+2)`，`server_encoding=UTF8`。两次实跑的日志都打印 `[evidence][env] ... server_version=...`（`runs/acx-a-type-ontology-verify.out.txt`、`runs/acx-a-type-ontology-release-closure.out.txt`）；矩阵测试的 `MATRIX_EVIDENCE`/`REVERSE_EVIDENCE` 也带 `postgresMode=docker`、`postgresImage=postgres:16`、`postgresServerVersion`、`postgresServerEncoding`。测试代码保留非 Docker 环境的 embedded 回退分支，但本证据不引用它的运行结果 |
| 迁移 | `applied=80 skipped=0 total=80` |
| 证据性质 | 隔离库实跑。**不是生产验收；生产准入仍 NOT ADMITTED**；未写 `release.CONSUMABLE`（§8 审批边界未决） |

## 1. 改动

只加测试与证据，**不改产品代码**：

- `governance/test/acx-a-type-ontology-verify.test.mjs`：独立命名的隔离库验证测试（2 个用例：矩阵八行 + 编译 JSON 不是 Release 反向）。
  - 通过 HTTP 走 Ontology 的创建、类型校验/草稿编译、冻结、Digest 读回、评估、发布、RolePackage 组包、BuildArtifact、PackageRelease、ReleaseManifest。
  - Tool 精确版本夹具由测试直接写入（Tool 类型验证属于 `ACX-A-TYPE-TOOL.VERIFY`，不是本单八行）；Ontology 本身全部经 HTTP 路径。
  - 支持 `ACX_ONTOLOGY_VERIFY_USE_DOCKER=1` 使用一次性 Docker `postgres:16` 容器，并打印 `[evidence][env]` 的 `server_version`/`server_encoding`；创建行测试新增断言锁住 `asset_definition.asset_type_code === null`。
- `governance/test/acx-a-type-ontology-release-closure.test.mjs`：仅为让 PR #99 原测试在复跑日志打印 `server_version` 增加环境查询与一行日志，未改任何断言或业务路径。
- `.tasks/in-progress/ACX-A-TYPE-ONTOLOGY.VERIFY/evidence.md` 与 `runs/*.out.txt`：八行表、实跑命令、原始输出与缺口。

不做：不改 `governance/src/ontology-*` 或任何产品代码；不改迁移；不改 `node-agent/**`；不写 `release.CONSUMABLE`；不碰生产。

复核修订（PR #104 Grok 复核）：本证据统一为 Docker `postgres:16`（16.15）实跑矩阵八行与 PR #99 原测试，日志打印 `server_version`，删除「本机 Docker daemon 不可用」的旧说明；测试断言 `asset_definition.asset_type_code === null`。

卡面点名提醒的既有 `node-agent/test/ontology-consume.test.mjs` 已实际运行（不是只看文件存在）。按卡面，LOADED 与 `registerProvider` 属于 M4 装载范围，本单不以此冒充 M4 结论，也不把它们算作本单八行之外的额外验收。

## 2. 验收命令（实际执行）

工作目录与命令。Windows 沙箱内 node 测试运行器 spawn 子进程需要提升权限；中文路径下既有 PostgreSQL 测试需要 ASCII 盘符 `Z:`（沿用前序 verify 凭证方式）。

```powershell
# 本单矩阵测试（工作目录 governance；显式使用一次性 Docker postgres:16 容器）
$env:ACX_ONTOLOGY_VERIFY_USE_DOCKER = '1'
node --import tsx --test --test-reporter=spec test/acx-a-type-ontology-verify.test.mjs

# PR #99 原测试复跑（Windows 分支使用一次性 Docker postgres:16；日志打印 server_version）
node --import tsx --test --test-reporter=spec test/acx-a-type-ontology-release-closure.test.mjs

# 相关治理测试（工作目录 Z:\，Z: 映射 governance/，避免中文路径导致 UTF8 initdb 失败）
node --import tsx --test --test-reporter=spec test/phase2-ontology-wiring.test.mjs
node --import tsx --test --test-reporter=spec test/phase2-ontology-delivery.test.mjs
node --import tsx --test --test-reporter=spec test/asset-type-validate-ontology.test.mjs
node --import tsx --test --test-reporter=spec test/ontology-api.test.mjs
node --import tsx --test --test-reporter=spec test/asset-ontology-s5.test.mjs
node --import tsx --test --test-reporter=spec test/gapa-r3-03-freeze-hard-cycle.test.mjs
node --import tsx --test --test-reporter=spec test/ontology-compiler.test.mjs test/ontology-validator.test.mjs test/ontology-term-mapping-b6.test.mjs test/r4-01-ontology-digest.test.mjs test/phase2-ontology-delivery-gate.test.mjs test/phase2-ontology-node-capability.test.mjs test/p07-ontology-agent-read.test.mjs test/p07-ontology-provider-patch.test.mjs test/rs0-f1-ontology-freeze.test.mjs

# 类型检查（工作目录 governance）
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit

# 既有 node-agent 参考测试（工作目录 node-agent；不作本单八行或 M4 验收结论）
node --test --test-reporter=spec test/ontology-consume.test.mjs
node --test --test-reporter=spec test/ontology-provider.test.mjs

# 证据目录与 diff 检查
git diff --cached --check
```

### 2.1 测试结果

| 命令 | 结果 | 原始输出 |
|---|---|---|
| 本单矩阵测试 `test/acx-a-type-ontology-verify.test.mjs`（`ACX_ONTOLOGY_VERIFY_USE_DOCKER=1`） | **PASS**（2 tests / 2 pass / 0 fail；Docker `postgres:16`，日志 `[evidence][env]` 打印 `server_version=16.15 (Debian 16.15-1.pgdg13+2)`、`server_encoding=UTF8`，80 migrations） | `runs/acx-a-type-ontology-verify.out.txt` |
| PR #99 原测试 `test/acx-a-type-ontology-release-closure.test.mjs` | **PASS**（3 / 3；Docker `postgres:16`，日志 `[evidence][env]` 打印 `server_version=16.15 (Debian 16.15-1.pgdg13+2)`、`server_encoding=UTF8`） | `runs/acx-a-type-ontology-release-closure.out.txt`（补充版本查询：`runs/postgres16-version.out.txt`） |
| `test/phase2-ontology-wiring.test.mjs` | **PASS**（4 / 4） | `runs/phase2-ontology-wiring.out.txt` |
| `test/phase2-ontology-delivery.test.mjs` | **PASS**（9 / 9） | `runs/phase2-ontology-delivery.out.txt` |
| `test/asset-type-validate-ontology.test.mjs` | **PASS**（8 / 8） | `runs/asset-type-validate-ontology.out.txt` |
| `test/ontology-api.test.mjs` | **PASS**（7 / 7） | `runs/ontology-api.out.txt` |
| `test/asset-ontology-s5.test.mjs` | **PASS**（7 / 7） | `runs/asset-ontology-s5.out.txt` |
| `test/gapa-r3-03-freeze-hard-cycle.test.mjs` | **PASS**（16 / 16） | `runs/gapa-r3-03-freeze-hard-cycle.out.txt` |
| 9 个相关单元测试合跑 | **PASS**（69 / 69） | `runs/ontology-unit-related.out.txt` |
| `tsc -p tsconfig.json --noEmit` | **PASS**（exit 0，无诊断） | `runs/tsc-noemit.out.txt` |
| 既有 `node-agent/test/ontology-consume.test.mjs`（参考） | **PASS**（3 / 3） | `runs/node-agent-ontology-consume.out.txt` |
| 既有 `node-agent/test/ontology-provider.test.mjs`（参考） | **PASS**（6 / 6） | `runs/node-agent-ontology-provider.out.txt` |
| `git diff --cached --check` | **PASS**（无输出） | 见提交记录 |

治理相关测试（含本单矩阵与 PR #99 复跑）共 56 个用例全部通过；另加 69 个相关单元用例与 9 个 node-agent 参考用例。本轮复核按复核要求只重跑了本单矩阵（2/2）、PR #99 原测试（3/3）与 `tsc`；其余相关治理测试与 node-agent 参考测试沿用同分支先前实跑结果（其日志显示 embedded PostgreSQL 18.4 或无库，不影响本单矩阵与 PR #99 的 Docker `postgres:16.15` 结论）。`runs/*.out.txt` 为实际控制台输出，仅统一为 UTF-8/LF 并去除行尾空白以便提交。

## 3. 矩阵八行（实跑证据）

测试文件：`governance/test/acx-a-type-ontology-verify.test.mjs`。第 1 个用例走完八行并在末尾打印 `MATRIX_EVIDENCE`；第 2 个用例走反向并打印 `REVERSE_EVIDENCE`。原始输出见 `runs/acx-a-type-ontology-verify.out.txt`。

| 行 | 结论 | 隔离库实跑证据 |
|---|---|---|
| 创建 | PASS | `POST /api/v1/assets` 创建 `ontology.erp-kitting`，`kind=ontology`，`canonical_kind=ontology`，`tenant_id=tenant-a`，`status=draft`。测试断言锁住 `asset_definition.asset_type_code === null`（类型按 `canonical_kind=ontology` 解析；版本行类型投影见下一行） |
| 类型化配置 | PASS | 种子 `asset_type.code=ontology`：`schema_version=eaagp.ontology/v1`，`content_model=hybrid`，`manifest_type=ONTOLOGY`，`delivery_channels=["ARTIFACT"]`，`lifecycle_policy.requiresApproval=false`，`limits={sourceBytes:524288, compiledBytes:1048576, maxObjects:500, maxRules:200}`，`status=active`。`asset_type_schema` 种子 `validator_id=asset-type-structural-skeleton/v1` 且 `x-p02-skeleton=true`（骨架种子）；真实校验走专用 compiler：`POST /api/v1/asset-types/ontology/validate` 返回 `valid=true`、`skeleton=false`、`readyForBuild=true`、`validatorId=ontology-compiler-validator/0.1.0`、四层全 `PASS`、counts `{objects:5,properties:27,relations:5,actions:5,rules:2}`。种子 evaluator `ontology.dependency` / `ontology.schema` / `ontology.semantic` 与 adapter `ontology-artifact` 均 `active`。草稿保存 + 编译返回同一 `compiledDigest=sha256:e7c617d95f522541ae774c5e5e9a5841ceb33501ad3a4eabaf372620c4f60017`，且草稿不落 `asset_version`（行数 0）。负向：缺 `domain` 的 Ontology 校验返回 422 `ASSET_TYPE_CONTENT_INVALID`，首错 `ONT_SCHEMA_INVALID @ /domain` |
| 版本冻结 | PASS | `POST /api/v1/assets/ontology.erp-kitting/ontology-versions` 冻结 `assetv_ontology_erp_kitting_verify_20261214`，`version=0.1.0`，`lifecycleState=FROZEN`，`asset_type_code=ontology`、`type_schema_version=eaagp.ontology/v1`、`compiler_version=ontology-compiler/0.1.0`。同事务写入 `ontology_spec`、`asset_artifact(COMPILED)`（`art.f841846a635e687cf0251f5e88bda530`，`size_bytes=5685`，`media_type=application/vnd.eaagp.ontology+json`）、生命周期事件 `ASSET_VERSION_FROZEN` 与审计 `ast.version.freeze`（`SUCCEEDED`）。重复冻结返回 409 `ASSET_VERSION_ALREADY_EXISTS`，Digest 与状态不变；`version=latest` 返回 400 `IMMUTABLE_VERSION_REQUIRED` 且不落行 |
| Digest | PASS | `asset_version.content_digest = compiled_digest = sha256:e7c617d95f522541ae774c5e5e9a5841ceb33501ad3a4eabaf372620c4f60017`。复算 `sha256(canonicalJson(ontology_spec.compiled_json))` 与 `ontology-spec` 返回的 `bytesDigest` 均等于该值。`source_digest=sha256:0236aea824e96bd9847b322f43d843bd853849fae3a7ffe32b0fae95c2d7225a` 重算一致且与 compiledDigest 不同。`asset_artifact(COMPILED).digest` 与 `sha256(canonicalJson(inline_json))` 均等于 compiledDigest。库级：`SET LOCAL ROLE eaagp_app` 后 `UPDATE asset_version SET content_digest=...` 失败 42501，旧 Digest 不变 |
| 依赖 | PASS | 冻结产生 5 条 `asset_dependencies`（`relation_type=uses_tool`、`required=true`、`source_path` 为 5 个 toolRef、目标为 5 个精确 Tool 版本 ID），`ontology_spec.tool_refs` 与 `dependency_closure.toolVersionIds` 一致。负向：`assetId@latest` 依赖冻结返回 422 `ONT_EXACT_DEPENDENCY_REQUIRED` 且不落版本行；跨租户依赖返回 422 `ONT_CROSS_TENANT_DEPENDENCY` 且不落版本行；RolePackage 只绑定 1 个 Tool 时 `ONT_TOOL_REF_UNBOUND`（422，事务回滚不留 `role_package` 行，见验证行） |
| 验证 | PASS | `POST /api/v1/ontology-versions/:id/evaluate` 实跑评估 `aer.dc14dc3b-9652-4557-84d5-e428b131f289`：`status=passed`，7 项检查全 true（`contentDigest` / `compiledDigest` / `sourceDigest` / `artifactBinding` / `schemaVersion` / `toolRefClosure` / `counts`），`content_digest` 等于冻结 Digest，生命周期 `EVALUATED`。随后显式生命周期 `PUBLISHED`：`asset_version.lifecycle_state=PUBLISHED`、`eval_status=passed`、`asset_definition.status=active`、`current_version=0.1.0`。负向：非法内容校验 422；冻结但未评估的 `assetv_ontology_erp_kitting_unpublished_20261214`（0.2.0）发布返回 409 `ASSET_EVALUATION_REQUIRED`，状态保持 `FROZEN` |
| BuildArtifact 或等价产物 | PASS | 原生 `POST /api/v1/roles/role.acx.ontology.verify/packages` 绑定 ontology + 5 个 Tool 精确版本后，`POST /api/v1/build-artifacts` 产出 `ba.acx.ontology.verify`：`content_digest=sha256:0daec3da6e7d43cc8f2c5e821bc435ef71a690c79352f9b77a9757d819a7c592`，`dependency_manifest.schemaVersion=eaagp.build-dependency-manifest/v1`，`contentDigestSchema=eaagp.build-content-digest/v3`，`closureDigest=sha256:e3cac70adf45b44e887a1f6639a444b0dd7ea17a81e8919ac72361c2ab0c970c`。`ontologies[0]` 固定 `assetId=ontology.erp-kitting`、`assetVersionId=assetv_ontology_erp_kitting_verify_20261214`、`version=0.1.0`、`compiledDigest=contentDigest=sha256:e7c617...0017`、`schemaVersion=eaagp.ontology/v1`、`sourceDigest=sha256:0236ae...225a`、5 个 toolRefs；`tools` 固定 5 个 Tool 精确版本/Digest；`patch` 中 `@mfg/ontology-provider` 行恰好 1 条。等价产物为 `ontology_spec` + `asset_artifact(COMPILED)` 内容寻址字节（`art.f84184...`）。产物评估 `evr.acx.ontology.verify` 通过：`closure.passed=true`、`declaredTotal=5`、`referencedTotal=5`、`ontologyProjectionBound.passed=true` 且 evidence 指向该 Ontology 版本 |
| Release | PASS | `rel.acx.ontology.verify` 创建 `PENDING_APPROVAL`，本地 `AUTH_DISABLED` 开发评估绑定后审批到 `APPROVED`（不进入 `release.CONSUMABLE`）。`POST /api/v1/releases/rel.acx.ontology.verify/ontology-release-manifests` 签发 ACTIVE Manifest：DB ACTIVE 行 id `rmf.acx.ontology.verify`，签名 body 的 `releaseManifestId` 为 `.base` 行 id（见 §5 已知偏差），`contentDigest` 由 `verifyReleaseManifest` 验证 `{digestBound:true, signatureValid:true}`。`ONTOLOGY` Entry：`ref=ontology.erp-kitting`、`assetVersionId=assetv_ontology_erp_kitting_verify_20261214`、`version=0.1.0`、`digest=sha256:e7c617...0017`、`delivery=ARTIFACT`、`mandatory=true`、`metadata.contentDigest`/`sourceDigest`/`schemaVersion`/`toolRefs` 一致，条目不含 `compiledJson` 与 `"objects"`。该条目可反查回 `asset_version`（`lifecycle_state=PUBLISHED`，Digest 一致）。`artifact_release_pointer` 中 `release.CONSUMABLE` 计数 0；编译产物 id `art.f84184...` 在 `package_release` 的计数 0 |

八行均有通过记录：创建、类型化配置、版本冻结、Digest、依赖、验证、BuildArtifact/等价产物、Release。本证据不把父任务标成 DONE，也不把 Ontology 标成可消费。

## 4. 反向：编译 JSON 文件不是 Release（复跑记录）

### 4.1 PR #99 原测试复跑

- 命令：`node --import tsx --test --test-reporter=spec test/acx-a-type-ontology-release-closure.test.mjs`
- 结果：**PASS**，3 tests / 3 pass / 0 fail。Windows 分支使用一次性 Docker `postgres:16`；本次复跑日志实际打印 `[evidence][env] PostgreSQL 16.15 ... server_version=16.15 (Debian 16.15-1.pgdg13+2) server_encoding=UTF8`（不再只用版本查询推断）。
- 覆盖：正向 ONTOLOGY 条目解析；编译 JSON / 路径 / artifact id 不得记成 Release；未 PUBLISHED 精确版本被拒且不落 Release。
- 原始输出：`runs/acx-a-type-ontology-release-closure.out.txt`。

### 4.2 本单独立复跑的反向

第 2 个用例 `反向：编译 JSON 文件/路径/artifact id、latest、未发布精确版本不得记成 Release，且不改旧 Digest` **PASS**。在隔离库里实际走 HTTP：

| 引用形态 | 结果 | 错误码 | `release_manifest` 行数 |
|---|---|---|---|
| `compiledJson` 正文 + digest | 422 | `ONT_COMPILED_FILE_NOT_RELEASE` | 0 |
| 编译文件路径字符串 `ontology.compiled.json` | 422 | `ONT_COMPILED_FILE_NOT_RELEASE` | 0 |
| `{ artifactId, digest }`（`asset_artifact` COMPILED id） | 422 | `ONT_COMPILED_FILE_NOT_RELEASE` | 0 |
| `{ assetId, versionId: 'ontology.erp-kitting@latest' }` | 422 | `ONT_EXACT_DEPENDENCY_REQUIRED` | 0 |
| 未 PUBLISHED 精确版本（`assetv_ontology_erp_kitting_unpublished_20261214`，`FROZEN`） | 422 | `ONT_MANIFEST_ENTRY_INVALID`（details `lifecycleState=FROZEN`） | 0 |

反向前后：正例 `asset_version` 的 `content_digest` / `compiled_digest` 不变；未发布版本 Digest 与 `FROZEN` 状态不变；正例 Release 的 ACTIVE Manifest 仍是原 ONTOLOGY 条目（版本/AssetVersionId/Digest 一致）；正例 `release_manifest` 行数不变；`release.CONSUMABLE` 指针仍为 0；编译产物 id 不是 `package_release` 行。原始输出见 `runs/acx-a-type-ontology-verify.out.txt` 末尾 `REVERSE_EVIDENCE`。

## 5. 缺口 / 未覆盖 / 已知偏差（如实保留）

- **生产与 §8**：没有写 `release.CONSUMABLE`（`artifact_release_pointer` 计数 0）；`package_release` 停在 `APPROVED`。种子 `requiresApproval=false` 未被写成已受控；进入 `release.CONSUMABLE` 仍需 §8 Owner 决定。生产仍 NOT ADMITTED。
- **M4 两段证明不在本单**：装载 LOADED 与 `registerProvider` 两段不属于本卡验收；本单不以其冒充 M4。为响应卡面「`ontology-consume` 测试文件存在不等于已跑」，实际运行了既有 `node-agent/test/ontology-consume.test.mjs`（3/3）与 `ontology-provider.test.mjs`（6/6）作为相关参考，不改 `node-agent/**`，也不把它们记作本单八行或 M4 结论。
- **定义级类型投影**：`POST /api/v1/assets` 创建后 `asset_definition.asset_type_code` 为 `null`，按 `canonical_kind=ontology` 解析；冻结版本行写明 `asset_type_code=ontology`、`type_schema_version=eaagp.ontology/v1`。本卡不改产品代码。
- **`asset_type_schema` 种子**仍是结构骨架（`x-p02-skeleton=true`、`validator_id=asset-type-structural-skeleton/v1`）；Ontology 真校验经专用 `ontology-compiler-validator/0.1.0`（`skeleton=false`），本证据没有把骨架种子当真实校验通过。
- **依赖范围**：本单 Ontology 依赖行覆盖 fixture 的 5 条 `uses_tool` 精确闭包与负向（非精确、跨租户、toolRef 未绑定）；未单独构造 ontology→ontology import 依赖边。Tool 类型八行属于 `ACX-A-TYPE-TOOL.VERIFY`，本测试只把 Tool 精确版本作为夹具。
- **Manifest id 已知偏差（契约 §8.1(1)）**：`issueOntologyAwareReleaseManifest` 的 additive 包装先签一条 `.base` 中间行（后置 `SUPERSEDED`），再插入 ACTIVE 行。观测到 ACTIVE 行 id 为请求的 `rmf.acx.ontology.verify`，而签名 body 的 `releaseManifestId` 仍是 `rmf.acx.ontology.verify.base`；正例 Release 共 2 条 `release_manifest` 行（1 ACTIVE + 1 SUPERSEDED）。这是既有契约已登记偏差，本卡只记录，不改产品代码。
- **PostgreSQL 版本**：本单矩阵测试与 PR #99 原测试均实跑一次性 Docker `postgres:16`，两次日志均打印 `server_version=16.15 (Debian 16.15-1.pgdg13+2)`、`server_encoding=UTF8`。测试代码保留 embedded 回退分支供无 Docker 环境使用，但本证据不引用 embedded 结果。
- **未跑全量**：未跑全量 `npm test` / `test:ui`；只跑本文件、PR #99 测试、相关 ontology 模块测试、node-agent 参考测试与 `tsc --noEmit`。

## 6. 回滚

证据单，不改产品代码、不改迁移、不写生产。回滚为关闭/删除本分支 PR；没有需要回退的产品行为。已写出的测试证据保留不删除。
