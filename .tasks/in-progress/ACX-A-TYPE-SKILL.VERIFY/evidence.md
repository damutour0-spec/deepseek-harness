# ACX-A-TYPE-SKILL.VERIFY

实验室证据。没有合并，没有连接生产，没有写入 `release.CONSUMABLE`。本卡只改测试和证据，不改产品代码。

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SKILL.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5、§7.14；路线图 §3 Skill 列） |
| 依赖 | `ACX-A-TYPE-SKILL.SINGLE-SOURCE` 已合（PR #95，`93f20cd`） |
| 基线 | `feat/eaagp001-ontology-skill` @ `6db99f2776fca0087a01ae030f0449dfa73e0da9`（PR #100） |
| 分支 | `lab/acx-a-type-skill-verify` |
| PR | https://github.com/damutour0-spec/deepseek-harness/pull/101 （未合并） |
| 日期 | 2026-12-14 |
| 环境 | Windows lab。Node v24.19.0。一次性 embedded-postgres，`@embedded-postgres/windows-x64` |
| PostgreSQL | `PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`。`server_version=18.4`。`server_encoding=SQL_ASCII` |
| 迁移 | `applied=80 skipped=0` |
| 证据性质 | 隔离库实跑。不是生产验收。生产仍 NOT ADMITTED |

PostgreSQL 16 没有跑。UTF8 initdb 在 post-bootstrap 失败：`invalid byte sequence for encoding "UTF8": 0xc1 0xf5`（Windows 用户名不是合法 UTF-8）。测试改用 `--locale=C --encoding=SQL_ASCII` 再初始化。日志为 `starting PostgreSQL 18.4 on x86_64-windows`。SQL_ASCII 不转换字节。没有设置外部 `DATABASE_URL`，没有连接生产。

`AUTH_DISABLED=true` 只用于这条隔离库：资产冻结、评估、岗位包、BuildArtifact、PackageRelease 审批和 ReleaseManifest 签发都走现有 HTTP。审批因此走 `v1.ts` 的隔离开发分支，不消费 SEC 审批。这不是生产鉴权证明。

DSH 复核后按 §7.14 改了三行：验证行实际执行了 `skill.regression` 夹具；反向行写成应用层已禁止、DB 级仍可改；类型化配置行写明版本类型列为空。库级不可变和版本类型投影不在本卡改产品代码。

## 八行

测试文件：`governance/test/skill-type-matrix.test.mjs`。一条用例走完八行和反向。没有把未执行的检查记成 PASS。

| 行 | 结论 | 实跑 |
|---|---|---|
| 创建 | PASS | `POST /api/v1/assets` 写入 `asset_definition` `skill.matrix-prod`，`kind=skill`，`canonical_kind=skill`，`tenant_id=default`，创建后 `status=draft` |
| 类型化配置 | 字段核对通过；版本类型列缺口 | 种子 `asset_type.code=skill`，`schema_version=eaagp.skill/v1`，`manifest_type=SKILL`，`status=active`。`json_schema.required` 为 `description`、`whenToUse`、`skillMarkdown`。冻结行 `schema` 这三字段与请求一致。`skill.matrix-prod@1.0.0` 的 `asset_type_code` 与 `type_schema_version` 都是 null。只核对了种子和 schema 字段，版本行没有类型投影，类型列不记通过 |
| 版本冻结 | PASS | `POST /api/v1/assets/skill.matrix-prod/versions` `1.0.0` 后 `lifecycle_state=FROZEN`。同一版本再冻结返回 409 `ASSET_VERSION_ALREADY_EXISTS`，`content_digest` 不变 |
| Digest | PASS | 信封 `asset_version.content_digest=sha256:1f3a8aad024651b63e638dd4b350a12a1adcca3d5c0ab1cf5626ca80ca4bcaf5`。正文 `skill_bundle.content_digest=sha256:b6f9ab949475ab1d848bda071d99f6b6e3731c54baa7ff11310be4ebeb96cc27`。两者都冻结，且不相等 |
| 依赖 | PASS | `skill.matrix-prod@1.1.0` hard → `skill.matrix-lib@1.0.0`，`required=true`。反向 hard 边 `POST /api/v1/dependencies` 返回 422 `DEPENDENCY_HARD_CYCLE`，该边行数为 0。种子评估器：`skill.content-digest`、`skill.dependency-closure`、`skill.regression`、`skill.secret-scan` |
| 验证 | PASS | 夹具已执行，见下一节。评估 `aer.matrix.prod.1.1.0` 为 `passed`。`studioFixedRegression.evidence` 等于这次 `studio_test_runs` id，不是 `not-required`。`verify-bundle` 为 `passed=true` |
| BuildArtifact 或等价产物 | PASS | `POST /api/v1/build-artifacts` `ba.matrix`，`content_digest=sha256:53f606b16fde338d8bead72156d2377e2cab549c1566da3da3833bbfbf37b0d3`，`role_package_id=role.matrix@1.0.0`。`skill_bundle` 两行（1.0.0 与 1.1.0），1.0.0 已回读校验 |
| Release | PASS | `package_release` `rel.matrix` 从 `PENDING_APPROVAL` 到 `APPROVED`。`POST /api/v1/releases/rel.matrix/release-manifests` 得到 ACTIVE `rmf.1797254676334.d284d4f4`。SKILL 条目：`ref=skill.matrix-prod`，`assetVersionId=skill.matrix-prod@1.1.0`，`version=1.1.0`，`digest=sha256:b6f9ab949475ab1d848bda071d99f6b6e3731c54baa7ff11310be4ebeb96cc27`，`delivery=ARTIFACT` |

创建、冻结、Digest、依赖、验证、BuildArtifact、Release 有通过记录。验证的通过来自夹具实跑，不是种子行。类型化配置的版本类型列是缺口，不把该列记成通过。本证据不把父任务标成 DONE，也不把 Skill 标成可消费。

## 验证：回归夹具

种子里的 `skill.regression` 只说明评估器已登记。§7.14 不允许把未执行记成 PASS。本行执行了现有 HTTP，没有另接模型。

1. `POST /api/v1/assets/skill.matrix-prod/drafts`，草稿 `draft.matrix-prod-1.1.0`。正文含 `description` / `whenToUse` / `skillMarkdown`（长度不少于 40），`deps` 固定 `skill.matrix-lib@1.0.0`，`source.studioValidationRequired=true`。
2. `POST /api/v1/studio/drafts/draft.matrix-prod-1.1.0/validate`，`status=passed`。
3. `POST /api/v1/skill-studio/drafts/draft.matrix-prod-1.1.0/regression-fixtures`，夹具 `matrix-root-cause`，id `srf.1797254676280.4126dbad`。固定输出 `{ "rootCause": "工艺窗口偏移" }`，禁止串 `确定根因`。
4. `POST /api/v1/skill-studio/drafts/draft.matrix-prod-1.1.0/run-regression`。`studio_test_runs` id `str.1797254676283.61b26c43`，`test_kind=skill-regression-fixture`，`status=passed`。`modelInvoked=false`，`externalSystemCalled=false`。
5. `POST /api/v1/assets/skill.matrix-prod/drafts/draft.matrix-prod-1.1.0/freeze`，版本 `1.1.0`，`draft_id` 写上该草稿。
6. `POST /api/v1/asset-evaluation-runs`，id `aer.matrix.prod.1.1.0`，`status=passed`。检查均为 true：`contentDigest`、`plaintextSecretScan`、`dependencyClosure`、`schemaContent`、`studioSpecializedValidation`、`studioFixedRegression`、`sourceDeclared`。`studioFixedRegression.evidence=str.1797254676283.61b26c43`。
7. `POST /api/v1/skill-studio/versions/skill.matrix-prod@1.0.0/verify-bundle`，`passed=true`。

## 反向

结论：应用层已禁止写入；DB 层直接 SQL 仍可改。反向在 DB 级未满足。

应用层（`skills.ts` 的 HTTP，旧列在这些请求之后仍是初稿 Digest）：

1. `POST /skills` 注册 `matrix-legacy`，正文 `# 初稿`。`skill.content_digest=sha256:4c6dc038199e00af1a78b1094e2b197fbc778dc9c4763381356fdbfd38ddcad6`。
2. `PATCH` 正文 `# 第二版`、版本 `1.1.0`，并在请求体放一个伪造的 `content_digest`。旧表 Digest 仍是初稿那一枚。权威行 `skill.matrix-legacy@1.1.0` 的 Digest 是 `sha256:f6318fca2c11a410f5785f3bbf01a7a741ab54f601e94489403b41ca3f18e939`，不是伪造值。
3. 只改正文、不升版本：409 `IMMUTABLE_SKILL_VERSION`。旧表 Digest 与正文都不变。
4. 只提交 `content_digest`：400 `no_fields_to_update`。旧表 Digest 不变。
5. `GET /skills/matrix-legacy` 的 `content` 是 `# 第二版`，`contentDigest` 是权威行的新 Digest。

DB 层残余（这次用 `SET LOCAL ROLE eaagp_app` 实际执行，不是推断）：

- `public.skill` 上没有非内部触发器。
- `eaagp_app` 对 `skill` 的表权限是 `DELETE`、`INSERT`、`SELECT`、`UPDATE`。`has_column_privilege(eaagp_app, skill.content_digest, UPDATE)=true`。
- `UPDATE skill SET content_digest=$1 WHERE name='matrix-legacy'` 以 `eaagp_app` 执行，`rowCount=1`。列变成 `sha256:efefefefefefefefefefefefefefefefefefefefefefefefefefefefefefefef`。
- 同一角色 `UPDATE asset_version SET content_digest=$1 WHERE id='skill.matrix-legacy@1.1.0'` 失败，SQLSTATE `42501`。服务器日志：`permission denied for table asset_version`。`has_column_privilege(eaagp_app, asset_version.content_digest, UPDATE)=false`。
- v72 只对 `eaagp_app` 撤销 `asset_version` 的 UPDATE/DELETE。它不覆盖 `skill`。表所有者 `mfg` 同样不受这条 GRANT/REVOKE 限制。

所以不能写「DB 级已不可改」。

## 缺口 / 未覆盖

- 冻结后的 `asset_version.asset_type_code` 与 `type_schema_version` 为 null。类型化配置行已经把这个缺口写在结论上。冻结路径只给 Tool 填受保护类型列。版本类型投影另开后续项，本卡不改产品代码。
- `skill.content_digest` 在 DB 级仍可被直接 SQL 修改。库级不可变另开后续项，本卡不改产品代码，不加触发器，也不扩大 v72 的 REVOKE。
- 没有单独的 skill 类型 BuildArtifact 行。通过依据是岗位包 `build_artifact`，加上内容寻址的 `skill_bundle`。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。Release 行停在 `package_release.status=APPROVED` 的 ReleaseManifest。进入 `release.CONSUMABLE` 仍要 §8。种子 `requiresApproval=false` 没有被写成已经可消费。
- 全量 `npm test` 未跑。`governance/test/skill-manifest-pg.test.mjs` 未跑：它固定端口初始化，没有 SQL_ASCII 回退，本机 UTF8 initdb 会因用户名失败。

## 命令与输出

工作目录 `governance`。Node 为 `C:\Program Files\nodejs\node.exe`。复核这次重跑了矩阵测试和 `tsc`。

```text
node --version
v24.19.0

node --import tsx --test --test-reporter=spec test/skill-type-matrix.test.mjs
✔ 矩阵八行实跑，回归夹具执行，旧表 Digest 的库级反向未满足 (6814.6445ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0
ℹ duration_ms 7912.6244
```

这次输出里的 `MATRIX_EVIDENCE` 记录了夹具 id `srf.1797254676280.4126dbad`、测试运行 `str.1797254676283.61b26c43`、评估证据与该 id 相同，以及 `eaagp_app` 对 `skill.content_digest` 的 UPDATE 成功、对 `asset_version.content_digest` 的 UPDATE 为 `42501`。服务器同时打出 `ERROR: permission denied for table asset_version`。

先前相关测试（本卡复核没有重跑这一组）：

```text
node --import tsx --test --test-reporter=spec test/skill-manifest.test.mjs test/skill-single-source.test.mjs
ℹ tests 33
ℹ pass 33
ℹ fail 0
```

```text
npx tsc -p tsconfig.json --noEmit
exit 0
```

产品代码没有改。
