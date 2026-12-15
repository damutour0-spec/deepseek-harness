# ACX-A-TYPE-SKILL.VERIFY

item 125 实验室证据。没有合并，没有连接生产，没有写入 `release.CONSUMABLE`。本卡补上两处先前缺口：`eaagp_app` 不能再 `UPDATE skill.content_digest`，技能冻结行按 `asset_type` 种子写入类型列和 `lifecycle_state=FROZEN`。

| 项 | 内容 |
|---|---|
| 任务卡 | item 125。先前 `ACX-A-TYPE-SKILL.VERIFY`（PR #101）记下应用层已禁止、库级仍可改，以及版本类型列为 null |
| 基线 | `feat/eaagp001-ontology-skill` @ `1320133537ccb1b10563a169cedfd8309f93174e`（PR #113，含 v76） |
| 分支 | `damutour0-spec/item-125-skill-digest-v77` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/116 （未合并） |
| 迁移 | `governance/db/migration-v77-skill-content-digest-revoke.sql`。不改 v72 / v75 / v76 文本 |
| 日期 | 2026-12-15 |
| 环境 | Windows lab。Node v24.19.0 |
| 矩阵库 | 一次性 Docker `postgres:16`。`PostgreSQL 16.15 (Debian 16.15-1.pgdg13+2)`。`server_encoding=UTF8`。容器只监听 `127.0.0.1`，跑完删除 |
| 迁移计数 | 矩阵库 `applied=83 skipped=0` |
| 证据性质 | 隔离库实跑。不是生产验收。生产仍 NOT ADMITTED |

`AUTH_DISABLED=true` 只用于这条隔离库：资产冻结、评估、岗位包、BuildArtifact、PackageRelease 审批和 ReleaseManifest 签发都走现有 HTTP。审批因此走隔离开发分支，不消费 SEC 审批。这不是生产鉴权证明。

运行时连接仍是表所有者。`mfg` 绕过 `GRANT` / `REVOKE`。v77 约束的是 `eaagp_app`。把连接改成这个角色仍是后续部署，不在本卡。

## 八行

测试文件：`governance/test/skill-type-matrix.test.mjs`。一条用例走完八行和反向。没有把未执行的检查记成 PASS。

| 行 | 结论 | 实跑 |
|---|---|---|
| 创建 | PASS | `POST /api/v1/assets` 写入 `asset_definition` `skill.matrix-prod`，`kind=skill`，`canonical_kind=skill`，`tenant_id=default`，创建后 `status=draft` |
| 类型化配置 | PASS | 种子 `asset_type.code=skill`，`schema_version=eaagp.skill/v1`，`manifest_type=SKILL`，`status=active`。`json_schema.required` 为 `description`、`whenToUse`、`skillMarkdown`。冻结行这三字段与请求一致。`skill.matrix-prod@1.0.0` 的 `asset_type_code=skill`，`type_schema_version=eaagp.skill/v1`，`lifecycle_state=FROZEN`。定义行 `asset_type_code=skill`。依赖库 `skill.matrix-lib@1.0.0` 与草稿冻结的 `1.1.0` 同样写入这三列；发布后 `1.1.0` 的类型列仍是种子值，`lifecycle_state` 变为 `PUBLISHED` |
| 版本冻结 | PASS | `POST /api/v1/assets/skill.matrix-prod/versions` `1.0.0` 后 `lifecycle_state=FROZEN`。同一版本再冻结返回 409 `ASSET_VERSION_ALREADY_EXISTS`，`content_digest` 不变 |
| Digest | PASS | 信封 `asset_version.content_digest=sha256:1f3a8aad024651b63e638dd4b350a12a1adcca3d5c0ab1cf5626ca80ca4bcaf5`。正文 `skill_bundle.content_digest=sha256:b6f9ab949475ab1d848bda071d99f6b6e3731c54baa7ff11310be4ebeb96cc27`。两者都冻结，且不相等 |
| 依赖 | PASS | `skill.matrix-prod@1.1.0` hard → `skill.matrix-lib@1.0.0`，`required=true`。反向 hard 边 `POST /api/v1/dependencies` 返回 422 `DEPENDENCY_HARD_CYCLE`，该边行数为 0。种子评估器：`skill.content-digest`、`skill.dependency-closure`、`skill.regression`、`skill.secret-scan` |
| 验证 | PASS | 夹具已执行，见下一节。评估 `aer.matrix.prod.1.1.0` 为 `passed`。`studioFixedRegression.evidence` 等于这次 `studio_test_runs` id，不是 `not-required`。`verify-bundle` 为 `passed=true` |
| BuildArtifact 或等价产物 | PASS | `POST /api/v1/build-artifacts` `ba.matrix`，`content_digest=sha256:53f606b16fde338d8bead72156d2377e2cab549c1566da3da3833bbfbf37b0d3`，`role_package_id=role.matrix@1.0.0`。`skill_bundle` 两行（1.0.0 与 1.1.0），1.0.0 已回读校验 |
| Release | PASS | `package_release` `rel.matrix` 从 `PENDING_APPROVAL` 到 `APPROVED`。`POST /api/v1/releases/rel.matrix/release-manifests` 得到 ACTIVE `rmf.1797311438261.0e97c013`。SKILL 条目：`ref=skill.matrix-prod`，`assetVersionId=skill.matrix-prod@1.1.0`，`version=1.1.0`，`digest=sha256:b6f9ab949475ab1d848bda071d99f6b6e3731c54baa7ff11310be4ebeb96cc27`，`delivery=ARTIFACT` |

创建、类型化配置、冻结、Digest、依赖、验证、BuildArtifact、Release 有通过记录。验证的通过来自夹具实跑，不是种子行。本证据不把父任务标成 DONE，也不把 Skill 标成可消费。

## 验证：回归夹具

种子里的 `skill.regression` 只说明评估器已登记。本行执行了现有 HTTP，没有另接模型。

1. `POST /api/v1/assets/skill.matrix-prod/drafts`，草稿 `draft.matrix-prod-1.1.0`。正文含 `description` / `whenToUse` / `skillMarkdown`（长度不少于 40），`deps` 固定 `skill.matrix-lib@1.0.0`，`source.studioValidationRequired=true`。
2. `POST /api/v1/studio/drafts/draft.matrix-prod-1.1.0/validate`，`status=passed`。
3. `POST /api/v1/skill-studio/drafts/draft.matrix-prod-1.1.0/regression-fixtures`，夹具 `matrix-root-cause`，id `srf.1797311438073.f3b24309`。固定输出 `{ "rootCause": "工艺窗口偏移" }`，禁止串 `确定根因`。
4. `POST /api/v1/skill-studio/drafts/draft.matrix-prod-1.1.0/run-regression`。`studio_test_runs` id `str.1797311438084.bba03249`，`test_kind=skill-regression-fixture`，`status=passed`。`modelInvoked=false`，`externalSystemCalled=false`。
5. `POST /api/v1/assets/skill.matrix-prod/drafts/draft.matrix-prod-1.1.0/freeze`，版本 `1.1.0`，`draft_id` 写上该草稿。
6. `POST /api/v1/asset-evaluation-runs`，id `aer.matrix.prod.1.1.0`，`status=passed`。检查均为 true：`contentDigest`、`plaintextSecretScan`、`dependencyClosure`、`schemaContent`、`studioSpecializedValidation`、`studioFixedRegression`、`sourceDeclared`。`studioFixedRegression.evidence=str.1797311438084.bba03249`。
7. `POST /api/v1/skill-studio/versions/skill.matrix-prod@1.0.0/verify-bundle`，`passed=true`。

## 反向

结论：应用层已禁止写入；DB 层 `eaagp_app` 直接 `UPDATE skill.content_digest` 被 `42501` 拒绝。Digest 保持初稿那一枚。

应用层（`skills.ts` 的 HTTP，旧列在这些请求之后仍是初稿 Digest）：

1. `POST /skills` 注册 `matrix-legacy`，正文 `# 初稿`。`skill.content_digest=sha256:4c6dc038199e00af1a78b1094e2b197fbc778dc9c4763381356fdbfd38ddcad6`。
2. `PATCH` 正文 `# 第二版`、版本 `1.1.0`，并在请求体放一个伪造的 `content_digest`。旧表 Digest 仍是初稿那一枚。权威行 `skill.matrix-legacy@1.1.0` 的 Digest 是 `sha256:f6318fca2c11a410f5785f3bbf01a7a741ab54f601e94489403b41ca3f18e939`，不是伪造值。
3. 只改正文、不升版本：409 `IMMUTABLE_SKILL_VERSION`。旧表 Digest 与正文都不变。
4. 只提交 `content_digest`：400 `no_fields_to_update`。旧表 Digest 不变。
5. `GET /skills/matrix-legacy` 的 `content` 是 `# 第二版`，`contentDigest` 是权威行的新 Digest。

DB 层（这次用 `SET LOCAL ROLE eaagp_app` 实际执行）：

- `public.skill` 上没有非内部触发器。
- `eaagp_app` 对 `skill` 的表级权限是 `DELETE`、`INSERT`、`SELECT`。表级 `UPDATE` 为 false。`has_column_privilege(eaagp_app, skill.content, UPDATE)=true`。`has_column_privilege(eaagp_app, skill.content_digest, UPDATE)=false`。
- 同一角色 `SELECT` 读到初稿 Digest。`UPDATE skill SET description=...` 的 `rowCount=1`，`content_digest` 不变。`INSERT` 探针 `rowCount=1`。这两笔随后回滚，库里没有探针行，描述仍是 `质检`。
- `UPDATE skill SET content_digest=$1 WHERE name='matrix-legacy'` 失败，SQLSTATE `42501`。回滚后列仍是 `sha256:4c6dc038199e00af1a78b1094e2b197fbc778dc9c4763381356fdbfd38ddcad6`。
- 同一角色 `UPDATE asset_version SET content_digest=$1 WHERE id='skill.matrix-legacy@1.1.0'` 仍失败，SQLSTATE `42501`。`has_column_privilege(eaagp_app, asset_version.content_digest, UPDATE)=false`。
- `has_column_privilege(mfg, skill.content_digest, UPDATE)=true`。表所有者不受这条 `REVOKE` 限制。
- 同一条测试把 v77 再执行两遍。之后 `content_digest` 的列更新权限仍是 false，`content` 的列更新、`SELECT`、`INSERT` 仍是 true，再一次 `UPDATE content_digest` 仍是 `42501`。

## 共享路径

第二条用例在同一隔离库上检查 schema 没有被技能投影带走，缺技能种子时失败关闭：

- `kind=schema` 的 `schema.matrix-shared@1.0.0` 仍是 `asset_type_code=schema`，`type_schema_version` 等于种子 `eaagp.schema/v1`，`lifecycle_state=FROZEN`。不是 `skill`，也不是 `tool`。
- 把 `asset_type.code=skill` 的 `status` 改成 `disabled` 后，技能冻结返回 409 `SKILL_SEED_MISSING`，版本行数为 0。恢复 `active` 后冻结写入 `skill` / `eaagp.skill/v1` / `FROZEN`。

`governance/test/acx-a-type-schema-verify.test.mjs` 在 embedded PostgreSQL 18.4、`SQL_ASCII` 上 5/5。冻结行 `versionTypeColumns=present`，缺 schema 种子仍是 `SCHEMA_SEED_MISSING`。`governance/test/gapa-r2-00-app-write.test.mjs` 在它自己的一次性 `postgres:16` 上 7/7。Schema 正文带 `eaagp.tool/v2` 时类型列仍是 `schema` / `eaagp.schema/v1`。Context、Knowledge、Tool、MCP Server 的受保护列断言没有失败。

## 其它命令

工作目录 `governance`。Node 为 `C:\Program Files\nodejs\node.exe`。

```text
node --version
v24.19.0

SKILL_TYPE_MATRIX_PG_URL=postgres://mfg:***@127.0.0.1:55477/mfg_item125
node --import tsx --test --test-reporter=spec test/skill-type-matrix.test.mjs
✔ 矩阵八行实跑，回归夹具执行，旧表 Digest 的库级 UPDATE 被拒绝
✔ schema 冻结仍按种子投影，skill 缺种子失败关闭，v77 可重入
ℹ tests 2
ℹ pass 2
ℹ fail 0

node --import tsx --test --test-reporter=spec test/skill-manifest.test.mjs
ℹ tests 32
ℹ pass 32
ℹ fail 0

SKILL_SINGLE_SOURCE_PG_URL 指向同一 postgres:16 的空库
node --import tsx --test --test-reporter=spec test/skill-single-source.test.mjs
ℹ tests 1
ℹ pass 1
ℹ fail 0

SKILL_MANIFEST_PG_URL 指向同一 postgres:16 的空库
node --import tsx --test --test-reporter=spec test/skill-manifest-pg.test.mjs
ℹ tests 6
ℹ pass 6
ℹ fail 0

node --import tsx --test --test-reporter=spec test/gapa-r2-00-app-write.test.mjs
ℹ tests 7
ℹ pass 7
ℹ fail 0

node --import tsx --test --test-reporter=spec test/p17-rit-migration.test.mjs
PostgreSQL 18.4，UTF8 initdb 因 Windows 用户名失败后改用 SQL_ASCII
ℹ tests 3
ℹ pass 3
ℹ fail 0

node --import tsx --test --test-reporter=spec test/acx-a-type-schema-verify.test.mjs
PostgreSQL 18.4，SQL_ASCII，applied=83
ℹ tests 5
ℹ pass 5
ℹ fail 0

node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
exit 0

git diff --check
exit 0
```

`skill-manifest-pg` 的默认 embedded initdb 在本机仍会因 Windows 用户名失败。上面 6/6 是显式 `SKILL_MANIFEST_PG_URL` 的 PostgreSQL 16。`p17-rit-migration` 的文件本身在 SQL_ASCII 回退后 3/3，迁移顺序含 v75、v76、v77。同一顺序也在 PostgreSQL 16.15 上重放过：v59 可重入，`eaagp_app` 改 `runtime_audit_event` 为 `42501`，改 `skill.content_digest` 为 `42501`，改 `skill.description` 仍成功。

全量 `npm test` 未跑。node-agent 未改。生产未连接。
