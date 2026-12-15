# ACX-A-TYPE-SCHEMA.VERIFY 证据

实验室证据。没有合并，没有连接生产，没有写入 `release.CONSUMABLE`。2026-12-14 的核对只改测试和证据，对应已合并的 PR #105。2026-12-15 的修复在 PR #108，改了 Schema 冻结投影和 BuildArtifact manifest，没有改 v71 种子，没有改 node-agent。

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SCHEMA.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 依赖 | `ACX-A-TYPE-SCHEMA.SEED` 与 `.RELEASE-CLOSURE` 已在主线（PR #100 及之前的 v71） |
| 基线 | `feat/eaagp001-ontology-skill` @ `0d6ed75192fc5f5fdb5b7ce0957380b89c5c712e`（PR #107 合并后） |
| 分支 | `damutour0-spec/schema-type-projection` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/108 （未合并） |
| 日期 | 2026-12-15（初次核对 2026-12-14，见文末保留的当天记录） |
| 环境 | Windows lab。Node v24.19.0（`C:\Program Files\nodejs`）。一次性 embedded-postgres，`@embedded-postgres/windows-x64` |
| PostgreSQL | `PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`。`server_version=18.4`。`server_encoding=SQL_ASCII` |
| 迁移 | `applied=80 skipped=0` |
| 证据性质 | 隔离库实跑。不是生产验收。生产仍 NOT ADMITTED |

`gapa-r2-00-app-write.test.mjs` 依赖的 Docker PostgreSQL 16 本轮未复跑，也没有留下含 `server_version` 的输出，PG16 未覆盖。本卡实测为 embedded PostgreSQL 18.4。UTF8 initdb 在 post-bootstrap 失败：`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`（Windows 用户名不是合法 UTF-8）。测试改用 `--locale=C --encoding=SQL_ASCII` 再初始化。日志为 `starting PostgreSQL 18.4 on x86_64-windows`。SQL_ASCII 不转换字节。没有设置外部 `DATABASE_URL` 指向生产，没有连接生产。

`AUTH_DISABLED=true` 只用于这条隔离库的创建、冻结、岗位包、BuildArtifact、审批和 ReleaseManifest 签发。审批因此走隔离开发分支，`approved_by=dev`，不消费 SEC 审批。这不是生产鉴权证明。

本 PR 改了这些 `governance` 文件，原因是 Schema 冻结原先不写类型列和 `FROZEN`，构建清单也不带被引用 Schema 的 digest：

| 文件 | 原因 |
|---|---|
| `governance/src/asset-production.ts` | 共享 `freezeAssetVersion` 只在资产不是 Tool、且 `kind` 或 `canonical_kind` 为 schema 时，从 `asset_type.code=schema` 写入 `asset_type_code`、`type_schema_version`、`lifecycle_state=FROZEN`。缺种子抛 409 `SCHEMA_SEED_MISSING`。Skill、Tool、Knowledge、Context、Ontology 不进这条分支 |
| `governance/src/schemas/schema-service.ts` | Schema 创建和新增版本在同一事务调用已有的 `recordFrozenAssetVersionFacts` |
| `governance/src/schemas/schema-release-closure.ts` | 按 Release 闭包的同一引用查出 Schema 版本 digest，供构建写入 |
| `governance/src/tools/tool-delivery.ts` | 有引用时把 `schemas` 写入落库的 `dependency_manifest`。响应顶层 `dependencyManifest` 仍是 tools 闭包 |
| `governance/src/v1.ts` | canonical `POST /api/v1/build-artifacts` 把同一份 `schemas` 追加进落库的 `dependency_manifest`。这条路由直接返回行，没有另一份顶层 `dependencyManifest` |
| `governance/test/acx-a-type-schema-verify.test.mjs` | 断言类型列、`FROZEN`、两处 manifest 口径、digest 不含 `schemas`，以及缺种子时冻结拒绝 |
| `governance/test/gapa-r2-00-app-write.test.mjs` | Schema 正文带 `eaagp.tool/v2` 时，类型列按种子为 `schema`，不得写成 `tool` |

没有新迁移，没有重做 v71 种子。

## 八行

测试文件：`governance/test/acx-a-type-schema-verify.test.mjs`。一条用例走完八行，另外四条是负向。没有把未执行的检查记成通过。

| 行 | 结论 | 实跑 |
|---|---|---|
| 创建 | 通过 | `POST /api/v1/schemas` 写入 `schema.acx.verify.imported`。`kind=Schema`，`canonical_kind=schema`，`tenant_id=tenant-a`，`status=active` |
| 类型化配置 | 通过 | 种子 `asset_type.code=schema`，`schema_version=eaagp.schema/v1`，`dialect=json-schema`，`dialectVersion=2020-12`，`manifest_type=null`，`delivery_channels=[]`，`validator_id=asset-type-structural-skeleton/v1`。2026-12-15 复跑：冻结行 `schema.acx.verify.root@1.0.0` 的 `asset_type_code=schema`，`type_schema_version=eaagp.schema/v1`。两列来自 `asset_type` 种子，不来自正文里的 schemaVersion。`asset_definition.asset_type_code` 同步为 `schema` |
| 版本冻结 | 通过 | 同一版本再提交 `POST /api/v1/schemas/schema.acx.verify.root/versions` 返回 409 `SCHEMA_VERSION_ALREADY_EXISTS`，`content_digest` 不变。2026-12-15 复跑：`lifecycle_state=FROZEN`，同一事务有一条 `asset_lifecycle_event.to_state=FROZEN` |
| Digest | 通过 | `content_digest=sha256:d4cecfb82093ce51237679d5dba1c6e34a6a01fae0073a0c575b458f5db526ba`。按冻结信封 `digestContent({schema,deps:[],acl:{},source:{dialect,dialectVersion,governance:'S4'}})` 复算一致。`resolveSchemaReleaseClosure` 的 `recomputedDigest` 相同。签发后 digest 不变 |
| 依赖 | 通过 | `schema.acx.verify.root@1.0.0` 导入 `schema.acx.verify.imported@1.0.0`。`schema_imports.imported_digest=sha256:aedfc8a010e2beed98a795565b9a3b6a30c187b6fd33726c167354aec7af0eac`，等于被导入版本的 `content_digest`。闭包摘要 `sha256:13419d8089e7bcfc57d3ccbbcd7fba6e6ad05ac8fc1af64fe69ace76ddefa446` |
| 验证 | Schema 校验通过；canonical 通用评估通过；tools-only 仍失败 | `POST /api/v1/schemas/schema.acx.verify.root/validate` 仍是 `COMPLETED` / `compatible`，`subjectDigest` 等于根版本 digest。2026-12-15：对 `POST /api/v1/build-artifacts` 的 `POST /api/v1/evaluation-runs`（`evr.acx.schema.verify.http`）返回 HTTP 200、`status=passed`，`reproducibleBuild` 通过。同一岗位包的 tools-only 工件评估仍是 HTTP 200、`status=failed`，唯一失败检查是 `reproducibleBuild`。那一次仍不记成验证通过 |
| BuildArtifact 或等价产物 | 通过 | 2026-12-15：两处落库的 `dependency_manifest.schemas` 都有一条 `assetVersionId=schema.acx.verify.root@1.0.0`，`digest` 等于根 `content_digest`（`sha256:d4cecfb82093ce51237679d5dba1c6e34a6a01fae0073a0c575b458f5db526ba`）。tools-only 响应顶层 `dependencyManifest` 没有 `schemas` 键，见下方「两处口径」。没有 Schema 引用时落库也不加 `schemas` 键。`content_digest` 公式没有把 `schemas` 算进去 |
| Release | 通过（不是 CONSUMABLE） | `rel.acx.schema.verify` 从 `PENDING_APPROVAL` 经隔离库 `approve` 到 `APPROVED`，`approved_by=dev`。2026-12-15：`evaluation_run_id` 固定为通用评估 `evr.acx.schema.verify.http`，不再手工插入 passed 评估或 gate。SCHEMA 条目仍是 `ref=schema.acx.verify.root`，`assetVersionId=schema.acx.verify.root@1.0.0`，`version=1.0.0`，`digest` 等于根 content_digest，种子行与导入边 digest 不变。验签 `digestBound=true`、`signatureValid=true`。`artifact_release_pointer` 中 `release.CONSUMABLE` 行数为 0 |

创建、Digest、依赖、Schema 校验、Release 条目有通过记录。2026-12-15 起，版本类型列、`lifecycle_state=FROZEN`、以及 `dependency_manifest.schemas` 里的根 Schema digest 也有通过记录。本证据不把父任务标成 DONE，也不把 Schema 标成可消费。

正向审批走通用 `POST /api/v1/evaluation-runs` 对 canonical `POST /api/v1/build-artifacts` 的 passed 结果，`approve` 写入的 `evaluation_run_id` 就是这条评估。这是隔离库 `AUTH_DISABLED=true` 的开发审批，`approved_by=dev`，不是生产四眼审批。tools-only 工件的通用评估仍然失败，测试把它留作负向对照，不用它审批。digest 不符的第二条 release 也先走一次真实 `evaluation-runs` 再 `approve`，然后才断言签发拒绝。

## 负向

| 用例 | 实跑 |
|---|---|
| 缺种子 | 删掉 `asset_type.code=schema` 与对应 `asset_type_schema` 后，`GET /api/v1/schemas/schema.acx.verify.root/release-reference` 返回 409 `SCHEMA_SEED_MISSING`。同一窗口里 `POST /api/v1/schemas`（`schema.acx.verify.seedless`）也返回 409 `SCHEMA_SEED_MISSING`，事务回滚后 `asset_definition` 与 `asset_version` 都没有该 id。响应不含根 digest 或被导入 digest。随后按删除前的行原样插回。方言漂移在事务内把 `x-schema-dialect-version` 改成 `2019-09`，`resolveSchemaSeedRow` 抛 409 `SCHEMA_SEED_DIALECT_MISMATCH`，回滚后仍是 `2020-12` |
| Digest 不符 | `POST /api/v1/schemas/:id/imports` 与 `POST /api/v1/schemas` 对错误 `importedDigest` 返回 409 `SCHEMA_IMPORT_DIGEST_MISMATCH`，不落边、不落资产。把存储行改成错值后，`resolveSchemaReleaseClosure` 与 `issueReleaseManifest` 都以 `SCHEMA_IMPORT_DIGEST_MISMATCH` 拒绝，该 release 的 `release_manifest` 行数为 0。恢复正确 digest 后闭包的 content digest 仍是原值 |
| 自导入 | `POST .../imports` 与创建时自导入都是 422 `SCHEMA_IMPORT_SELF`，自导入创建不留 `asset_definition`。直接 `INSERT` 被 `schema_imports_check` 拒绝，SQLSTATE `23514` |
| 链式自导入 | A 已导入 B 后，B 再导入 A：`POST /api/v1/schemas/schema.acx.verify.imported/imports` 返回 400 `SCHEMA_IMPORT_CYCLE`，边行数为 0。条目层 A↔B 被 `assertSchemaReleaseEntry` 以 400 `SCHEMA_IMPORT_CYCLE` 拒绝。绕过 API 写入 B→A 后，`resolveSchemaReleaseClosure` 同样 400 `SCHEMA_IMPORT_CYCLE`。测完删除该行 |
| 新路由跨租户 | `AUTH_DISABLED=false` 时，`GET /api/v1/schemas/:id/release-reference`：同租户拥有者 200；tenant-b 成员不选租户 404 `ASSET_NOT_FOUND`；选择 tenant-a 403 `TENANT_ACCESS_DENIED`；无 membership 403 `TENANT_MEMBERSHIP_REQUIRED`。拒绝响应不含 digest、`contentIntegrity`、`releaseEntry`、`importClosure` 或被导入资产 id |

## 命令与输出

下面第一段是 2026-12-14 核对时的命令。对应的 `runs/*.out.txt`（无日期前缀）保留当天输出，其中 `versionTypeColumns=gap`。那不是本 PR 的当前结果。2026-12-15 的输出在日期前缀文件里。工作目录 `governance`。Node 为 `C:\Program Files\nodejs\node.exe` v24.19.0。

```text
node --import tsx --test --test-reporter=spec test/acx-a-type-schema-verify.test.mjs
```

5 / 5 通过。PostgreSQL 18.4，`encoding=SQL_ASCII`，迁移 `applied=80`。stdout 摘录见 `runs/acx-a-type-schema-verify.out.txt`。

```text
node --import tsx --test --test-reporter=spec test/asset-schema-s4.test.mjs
```

7 / 7 通过。同一 PostgreSQL 18.4 / SQL_ASCII。见 `runs/asset-schema-s4.out.txt`。

```text
node --import tsx --test --test-reporter=spec test/acx-a-type-schema-release-closure.test.mjs
```

7 / 7 通过。见 `runs/acx-a-type-schema-release-closure.out.txt`。

```text
node --test --test-reporter=spec test/schema-studio-content-get.test.mjs
```

1 / 1 通过。不连库。见 `runs/schema-studio-content-get.out.txt`。

```text
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

exit 0。当时产品 `src` 没有改动。见 `runs/tsc-noemit.out.txt`。

`git diff --check` 无输出。

### 2026-12-15 修复复跑

分支 `damutour0-spec/schema-type-projection`，基线 `0d6ed75192fc5f5fdb5b7ce0957380b89c5c712e`。Node v24.19.0。下面这组用套件自带的 embedded-postgres，没有用 PostgreSQL 16。UTF8 initdb 仍因 Windows 用户名失败（`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`），回落后是 PostgreSQL 18.4、`encoding=SQL_ASCII`、迁移 `applied=80`。没有设置外部 `DATABASE_URL`，没有连接生产。摘录见 `runs/2026-12-15-acx-a-type-schema-verify.out.txt` 与 `runs/2026-12-15-related.out.txt`。

```text
node --import tsx --test --test-reporter=spec test/acx-a-type-schema-verify.test.mjs
```

5 / 5 通过。`versionTypeColumns=present`，`lifecycleProjection=present`，`schemaDigestEmbedded=true`，`evaluationSource=http`，`httpEvaluationState=passed`，`toolFailedChecks=["reproducibleBuild"]`，`consumablePointers=0`。缺种子冻结：`freezeStatus=409`，`freezeCode=SCHEMA_SEED_MISSING`，`definitionRows=0`，`versionRows=0`。tools-only 顶层 `dependencyManifest` 无 `schemas`，落库 `dependency_manifest.schemas` 有根 digest；两套 `content_digest` 复算都不含 `schemas`。

```text
node --import tsx --test --test-concurrency=2 --test-reporter=spec test/acx-a-type-schema-release-closure.test.mjs test/asset-schema-s4.test.mjs test/p1-c2-tool-only-manifest.test.mjs test/skill-type-matrix.test.mjs test/schema-studio-content-get.test.mjs
```

这五个文件 18 / 18 通过。Skill 矩阵的版本行仍是 `asset_type_code=null`、`type_schema_version=null`、`lifecycle_state=FROZEN`。P1-C2 无 Schema 引用时 manifest 行为不变。`schema-studio-content-get` 不连库，1 / 1 通过。`gapa-r2-00-app-write.test.mjs` 的 Docker PG16 依赖本轮未复跑，未留输出。

`acx-a-type-tool-verify.test.mjs` 与 `acx-a-type-tool-release-closure.test.mjs` **NOT RUN**。两文件把 initdb 固定成 UTF8，没有 SQL_ASCII 回落。本机 post-bootstrap 仍是 `0xc1 0xf5`。这是既有 Windows 用户名问题，不是这次产品改动的断言失败。

```text
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

exit 0。见 `runs/2026-12-15-tsc-noemit.out.txt`。

全量 `npm test`、生产库、生产部署 **NOT RUN**。

## 共享程度

- 类型列和 `lifecycle_state=FROZEN` 写在共享的 `freezeAssetVersion` 里，但只在资产不是 Tool、且 `kind` 或 `canonical_kind` 为 schema 时查 `asset_type.code=schema`。Skill、Tool、Knowledge、Context、Ontology 不进这条分支。Schema 的创建和新增版本路由再调用已有的 `recordFrozenAssetVersionFacts`，所以生命周期事件和投影在同一事务。通用 `POST /api/v1/assets/:id/versions` 本来就会记这条事件；Schema 若走那条路由，类型列仍由冻结函数写入。
- `schemas` 加在两条构建路径落库的 `dependency_manifest` 上。引用来源与 Release 闭包相同：`role_package_assets.usage_type=schemas`，以及 Tool 绑定的 `schema_version_id`。没有引用就不加键。`createOntologyBuildArtifact` 没有改。
- 没有新迁移。v71 种子文件没有改。

## 两处口径

QA 看到 tools-only 响应顶层没有 `schemas`。核对后的口径是：

- 落库列 `build_artifact.dependency_manifest`（HTTP 里是 `artifact.dependency_manifest`，canonical 路由则是响应本体的 `dependency_manifest`）在有 Schema 引用时包含 `schemas[]`，元素为 `{assetId, assetVersionId, version, digest}`。这是构建写入、评估读取的那份 JSON。
- tools-only `POST /api/v1/tool-build-artifacts` 的响应另外返回顶层 `dependencyManifest`。它等于 `buildToolDependencyManifest` 的 tools 闭包（`schemaVersion`、`rolePackageId`、`tools`、`closureDigest`），故意不合并 `schemas`。测试断言这个对象没有 `schemas` 键。
- canonical `POST /api/v1/build-artifacts` 返回插入行本身，没有第二份顶层 `dependencyManifest`。`schemas` 只出现在该行的 `dependency_manifest`。

`schemas` 不进入 `content_digest`，这是这次写入时写明的契约，不是漏改公式：

- tools-only 摘要仍是 `digestContent({ schemaVersion: 'eaagp.tool-build-artifact/v1', patch, tools, closureDigest })`（ADR-0020）。测试用落库行复算，与 `content_digest` 相等，payload 里没有 `schemas`。
- canonical 摘要仍由 `compileDshPackage` / `buildArtifactContentDigestPayload` 决定，输入是 patch、profileBundleRefs、compilerVersion、runtimeVersion，以及已有的 knowledge 或 ontologies。测试复算与 `content_digest` 相等，payload 没有 `schemas`。
- 因此改 `schemas` 数组不会改变工件摘要，评估器也不会因为这个数组单独变红或变绿。tools-only 的 `reproducibleBuild` 失败仍是 ADR-0020 的两套公式不同，与 `schemas` 是否在清单里无关。

## 缺口

- tools-only BuildArtifact 的通用评估仍然失败，唯一失败检查是 `reproducibleBuild`。原因是 ADR-0020 已写明的 digest 公式不同：工件存的是 `eaagp.tool-build-artifact/v1`，评估器复算的是 `compileDshPackage`。把 Schema digest 放进 manifest 没有改变这两边的公式，所以这条不会转绿。审批改用 canonical `POST /api/v1/build-artifacts`，那条评估的 `reproducibleBuild` 通过。
- `schemas` 不参与 `content_digest` 是当前契约，见上一节。若以后要求工件摘要覆盖 Schema digest，需要另改公式并处理 ADR-0020，本 PR 没有做。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。进入 `release.CONSUMABLE` 仍要 §8。种子 `requiresApproval=false` 没有被写成已经可消费。
- 父任务不因本证据标成 DONE。`release.CONSUMABLE` 仍是缺口。
- 未覆盖：`gapa-r2-00-app-write.test.mjs` 的 Docker PG16 依赖项本轮未复跑、未留输出；本卡实测为 embedded PG18.4；PG16 未覆盖。`acx-a-type-tool-verify.test.mjs` 与 `acx-a-type-tool-release-closure.test.mjs` 在本机 **NOT RUN**。两文件把 initdb 固定成 UTF8，没有 SQL_ASCII 回落，post-bootstrap 仍是 `invalid byte sequence for encoding "UTF8": 0xc1 0xf5`。全量 `npm test`、生产库、生产部署 **NOT RUN**。真实引擎（RAGFlow/ContextForge）**NOT RUN**。Ontology 的 `createOntologyBuildArtifact` 没有改，本证据没有为它单跑 ontology 矩阵。

## 回滚

- `git revert <本 PR 提交>` 回退冻结投影、manifest 追加字段、测试和本证据。无数据库迁移，无生产数据变更。已冻结的历史 Schema 版本不会被改写；只有这次之后新冻结的 Schema 版本带类型列和 `FROZEN`。
- 业务回滚口径：停止把新的 Schema 放进可消费 Release。不改旧 Digest。
