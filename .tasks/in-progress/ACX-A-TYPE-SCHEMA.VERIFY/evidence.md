# ACX-A-TYPE-SCHEMA.VERIFY 证据

实验室证据。没有合并，没有连接生产，没有写入 `release.CONSUMABLE`。本卡只改测试和证据，不改产品代码。

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SCHEMA.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5） |
| 依赖 | `ACX-A-TYPE-SCHEMA.SEED` 与 `.RELEASE-CLOSURE` 已在主线（PR #100 及之前的 v71） |
| 基线 | `feat/eaagp001-ontology-skill` @ `34d4c5157b3930ce18907388558212405735146f`（PR #101 合并后） |
| 分支 | `lab/acx-a-type-schema-verify` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/105 （未合并） |
| 日期 | 2026-12-14 |
| 环境 | Windows lab。Node v24.19.0（`C:\Program Files\nodejs`）。一次性 embedded-postgres，`@embedded-postgres/windows-x64` |
| PostgreSQL | `PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`。`server_version=18.4`。`server_encoding=SQL_ASCII` |
| 迁移 | `applied=80 skipped=0` |
| 证据性质 | 隔离库实跑。不是生产验收。生产仍 NOT ADMITTED |

PostgreSQL 16 没有跑。本机 Docker daemon 未启动。UTF8 initdb 在 post-bootstrap 失败：`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`（Windows 用户名不是合法 UTF-8）。测试改用 `--locale=C --encoding=SQL_ASCII` 再初始化。日志为 `starting PostgreSQL 18.4 on x86_64-windows`。SQL_ASCII 不转换字节。没有设置外部 `DATABASE_URL` 指向生产，没有连接生产。

`AUTH_DISABLED=true` 只用于这条隔离库的创建、冻结、岗位包、BuildArtifact、审批和 ReleaseManifest 签发。审批因此走隔离开发分支，`approved_by=dev`，不消费 SEC 审批。这不是生产鉴权证明。

发现的投影缺口只记在表上。没有改 `governance/src/**`，没有重做 v71 种子迁移。

## 八行

测试文件：`governance/test/acx-a-type-schema-verify.test.mjs`。一条用例走完八行，另外四条是负向。没有把未执行的检查记成通过。

| 行 | 结论 | 实跑 |
|---|---|---|
| 创建 | 通过 | `POST /api/v1/schemas` 写入 `schema.acx.verify.imported`。`kind=Schema`，`canonical_kind=schema`，`tenant_id=tenant-a`，`status=active` |
| 类型化配置 | 种子行通过；版本类型列缺口 | 种子 `asset_type.code=schema`，`schema_version=eaagp.schema/v1`，`dialect=json-schema`，`dialectVersion=2020-12`，`manifest_type=null`，`delivery_channels=[]`，`validator_id=asset-type-structural-skeleton/v1`。冻结行 `schema.acx.verify.root@1.0.0` 的 `asset_type_code` 与 `type_schema_version` 都是 null。只核对了种子和方言，版本行没有类型投影，类型列不记通过 |
| 版本冻结 | 不可变版本通过；lifecycle 投影缺口 | 同一版本再提交 `POST /api/v1/schemas/schema.acx.verify.root/versions` 返回 409 `SCHEMA_VERSION_ALREADY_EXISTS`，`content_digest` 不变。`lifecycle_state` 为 null。不把该列记成 `FROZEN` |
| Digest | 通过 | `content_digest=sha256:d4cecfb82093ce51237679d5dba1c6e34a6a01fae0073a0c575b458f5db526ba`。按冻结信封 `digestContent({schema,deps:[],acl:{},source:{dialect,dialectVersion,governance:'S4'}})` 复算一致。`resolveSchemaReleaseClosure` 的 `recomputedDigest` 相同。签发后 digest 不变 |
| 依赖 | 通过 | `schema.acx.verify.root@1.0.0` 导入 `schema.acx.verify.imported@1.0.0`。`schema_imports.imported_digest=sha256:aedfc8a010e2beed98a795565b9a3b6a30c187b6fd33726c167354aec7af0eac`，等于被导入版本的 `content_digest`。闭包摘要 `sha256:13419d8089e7bcfc57d3ccbbcd7fba6e6ad05ac8fc1af64fe69ace76ddefa446` |
| 验证 | 通过（Schema 校验）；通用产物评估未通过 | `POST /api/v1/schemas/schema.acx.verify.root/validate`，`validationId=sval_8b3780d70ec3adb15ce8d17a`，`status=COMPLETED`，`result=compatible`，`subjectDigest` 等于根版本 digest。另一次 `POST /api/v1/evaluation-runs` 对 tools-only BuildArtifact 返回 HTTP 200、`status=failed`，唯一失败检查是 `reproducibleBuild`。那一次不记成验证通过 |
| BuildArtifact 或等价产物 | 等价指针通过；清单未嵌入 Schema digest | `POST /api/v1/tool-build-artifacts` 得到 `ba.tool.29e38951-dd77-4b24-9953-f4b911f0a275`，`content_digest=sha256:dd649b07f2ed41516b1762b23b59571d53fa4c768a78d87bc447f795149fe4b0`。`dependency_manifest` 不含根 Schema digest。Schema 指针是 `tool_runtime_bindings.schema_version_id=schema.acx.verify.root@1.0.0`，Release 采集读的是这条绑定 |
| Release | 通过（不是 CONSUMABLE） | `rel.acx.schema.verify` 从 `PENDING_APPROVAL` 经隔离库 `approve` 到 `APPROVED`，`approved_by=dev`。`POST /api/v1/releases/rel.acx.schema.verify/release-manifests` 的 SCHEMA 条目：`ref=schema.acx.verify.root`，`assetVersionId=schema.acx.verify.root@1.0.0`，`version=1.0.0`，`digest` 等于上面的 content_digest，`metadata.seed.code=schema`，`metadata.seed.typeSchemaVersion=eaagp.schema/v1`，`metadata.seed.dialect=json-schema`，`metadata.seed.dialectVersion=2020-12`，导入边双方 digest 相等。验签 `digestBound=true`、`signatureValid=true`。`artifact_release_pointer` 中 `release.CONSUMABLE` 行数为 0 |

创建、Digest、依赖、Schema 校验、Release 条目有通过记录。类型化配置的版本类型列、版本冻结的 `lifecycle_state` 是缺口，不把这两列记成通过。BuildArtifact 行存在，但 Schema digest 没有写进 `dependency_manifest`；可指出的等价物是 Tool 绑定上的精确 Schema 版本。本证据不把父任务标成 DONE，也不把 Schema 标成可消费。

通用产物评估失败之后，测试插入了一条与 artifact digest 绑定的 `passed` 评估和 gate，隔离库 `approve` 才把发布固定到这条评估上。这是为了让签发能够执行。它不是通用评估器的通过结果，也不是生产四眼审批。

## 负向

| 用例 | 实跑 |
|---|---|
| 缺种子 | 删掉 `asset_type.code=schema` 与对应 `asset_type_schema` 后，`GET /api/v1/schemas/schema.acx.verify.root/release-reference` 返回 409 `SCHEMA_SEED_MISSING`。响应不含根 digest 或被导入 digest。随后按删除前的行原样插回。方言漂移在事务内把 `x-schema-dialect-version` 改成 `2019-09`，`resolveSchemaSeedRow` 抛 409 `SCHEMA_SEED_DIALECT_MISMATCH`，回滚后仍是 `2020-12` |
| Digest 不符 | `POST /api/v1/schemas/:id/imports` 与 `POST /api/v1/schemas` 对错误 `importedDigest` 返回 409 `SCHEMA_IMPORT_DIGEST_MISMATCH`，不落边、不落资产。把存储行改成错值后，`resolveSchemaReleaseClosure` 与 `issueReleaseManifest` 都以 `SCHEMA_IMPORT_DIGEST_MISMATCH` 拒绝，该 release 的 `release_manifest` 行数为 0。恢复正确 digest 后闭包的 content digest 仍是原值 |
| 自导入 | `POST .../imports` 与创建时自导入都是 422 `SCHEMA_IMPORT_SELF`，自导入创建不留 `asset_definition`。直接 `INSERT` 被 `schema_imports_check` 拒绝，SQLSTATE `23514` |
| 链式自导入 | A 已导入 B 后，B 再导入 A：`POST /api/v1/schemas/schema.acx.verify.imported/imports` 返回 400 `SCHEMA_IMPORT_CYCLE`，边行数为 0。条目层 A↔B 被 `assertSchemaReleaseEntry` 以 400 `SCHEMA_IMPORT_CYCLE` 拒绝。绕过 API 写入 B→A 后，`resolveSchemaReleaseClosure` 同样 400 `SCHEMA_IMPORT_CYCLE`。测完删除该行 |
| 新路由跨租户 | `AUTH_DISABLED=false` 时，`GET /api/v1/schemas/:id/release-reference`：同租户拥有者 200；tenant-b 成员不选租户 404 `ASSET_NOT_FOUND`；选择 tenant-a 403 `TENANT_ACCESS_DENIED`；无 membership 403 `TENANT_MEMBERSHIP_REQUIRED`。拒绝响应不含 digest、`contentIntegrity`、`releaseEntry`、`importClosure` 或被导入资产 id |

## 命令与输出

工作目录 `governance`。Node 为 `C:\Program Files\nodejs\node.exe` v24.19.0。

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

exit 0。产品 `src` 没有改动。见 `runs/tsc-noemit.out.txt`。

`git diff --check` 无输出。

全量 `npm test`、生产库、生产部署 **NOT RUN**。

## 缺口

- 冻结后的 `asset_version.asset_type_code` 与 `type_schema_version` 为 null。类型化配置行已经把这个缺口写在结论上。冻结路径只给 Tool 填受保护类型列。本卡不改产品代码。
- `asset_version.lifecycle_state` 为 null。不可变版本和 409 重放已经测到。不把空列写成 `FROZEN`。
- `POST /api/v1/tool-build-artifacts` 的 `dependency_manifest` 不含 Schema `content_digest`。Release 靠 `tool_runtime_bindings.schema_version_id` 指出 Schema。不把未嵌入的 digest 写成已经在产物清单里。
- 通用 `POST /api/v1/evaluation-runs` 对这条 tools-only 产物失败，检查项只有 `reproducibleBuild`。签发用的是其后插入的 digest 绑定评估。不把通用评估记成通过。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。进入 `release.CONSUMABLE` 仍要 §8。种子 `requiresApproval=false` 没有被写成已经可消费。
- 父任务不因本证据标成 DONE。版本类型列和 `lifecycle_state` 两格仍是缺口。

## 回滚

- `git revert <本 PR 提交>` 即可回退新增测试与证据。无数据库迁移，无产品代码变更，无生产数据变更。
- 业务回滚口径：停止把新的 Schema 放进可消费 Release。不改旧 Digest。
