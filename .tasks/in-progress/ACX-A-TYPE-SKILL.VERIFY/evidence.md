# ACX-A-TYPE-SKILL.VERIFY

实验室证据。没有合并，没有连接生产，没有写入 `release.CONSUMABLE`。

| 项 | 内容 |
|---|---|
| 任务卡 | `ACX-A-TYPE-SKILL.VERIFY`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.5；路线图 §3 Skill 列） |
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

## 八行

测试文件：`governance/test/skill-type-matrix.test.mjs`。一条用例走完八行和反向。缺行没有被记成通过。

| 行 | 结论 | 实跑 |
|---|---|---|
| 创建 | PASS | `POST /api/v1/assets` 写入 `asset_definition` `skill.matrix-prod`，`kind=skill`，`canonical_kind=skill`，`tenant_id=default`，创建后 `status=draft` |
| 类型化配置 | PASS | 种子 `asset_type.code=skill`，`schema_version=eaagp.skill/v1`，`manifest_type=SKILL`，`status=active`。`json_schema.required` 为 `description`、`whenToUse`、`skillMarkdown`。冻结行 `schema` 这三字段与请求一致。`lifecycle_policy.requiresApproval=false`，没有因此写成可消费 |
| 版本冻结 | PASS | `POST /api/v1/assets/skill.matrix-prod/versions` `1.0.0` 后 `lifecycle_state=FROZEN`。同一版本再冻结返回 409 `ASSET_VERSION_ALREADY_EXISTS`，`content_digest` 不变 |
| Digest | PASS | 信封 `asset_version.content_digest=sha256:0544369c97c06a4d866f4d66c14bda44ebbb2d226279ed3b68935388ab8a07a2`。正文 `skill_bundle.content_digest=sha256:0529ee2d17abe6824d24874ffd20bdea890d5d1bd1d6015bd67bac2e3cb13913`。两者都冻结，且不相等 |
| 依赖 | PASS | `skill.matrix-prod@1.1.0` hard → `skill.matrix-lib@1.0.0`，`required=true`。反向 hard 边 `POST /api/v1/dependencies` 返回 422 `DEPENDENCY_HARD_CYCLE`，该边行数为 0。种子评估器：`skill.content-digest`、`skill.dependency-closure`、`skill.regression`、`skill.secret-scan` |
| 验证 | PASS | `POST /api/v1/asset-evaluation-runs` `aer.matrix.prod.1.1.0` 为 `passed`。`contentDigest`、`plaintextSecretScan`、`dependencyClosure` 均为 true。`POST /api/v1/skill-studio/versions/skill.matrix-prod@1.0.0/verify-bundle` 为 `passed=true` |
| BuildArtifact 或等价产物 | PASS | `POST /api/v1/build-artifacts` `ba.matrix`，`content_digest=sha256:53f606b16fde338d8bead72156d2377e2cab549c1566da3da3833bbfbf37b0d3`，`role_package_id=role.matrix@1.0.0`。`skill_bundle` 两行（1.0.0 与 1.1.0），1.0.0 已回读校验 |
| Release | PASS | `package_release` `rel.matrix` 从 `PENDING_APPROVAL` 到 `APPROVED`。`POST /api/v1/releases/rel.matrix/release-manifests` 得到 ACTIVE `rmf.1797253865035.c1e73b73`。SKILL 条目：`ref=skill.matrix-prod`，`assetVersionId=skill.matrix-prod@1.1.0`，`version=1.1.0`，`digest=sha256:0529ee2d17abe6824d24874ffd20bdea890d5d1bd1d6015bd67bac2e3cb13913`，`delivery=ARTIFACT` |

八行都有通过记录。父任务不因缺行 BLOCKED。本证据不把父任务标成 DONE，也不把 Skill 标成可消费。

## 反向

结论：通过。内容变化之后旧表 Digest 不变。

1. `POST /skills` 注册 `matrix-legacy`，正文 `# 初稿`。`skill.content_digest=sha256:4c6dc038199e00af1a78b1094e2b197fbc778dc9c4763381356fdbfd38ddcad6`。
2. `PATCH` 正文 `# 第二版`、版本 `1.1.0`，并在请求体放一个伪造的 `content_digest`。旧表 Digest 仍是初稿那一枚。权威行 `skill.matrix-legacy@1.1.0` 的 Digest 是 `sha256:f6318fca2c11a410f5785f3bbf01a7a741ab54f601e94489403b41ca3f18e939`，不是伪造值。
3. 只改正文、不升版本：409 `IMMUTABLE_SKILL_VERSION`。旧表 Digest 与正文都不变。
4. 只提交 `content_digest`：400 `no_fields_to_update`。旧表 Digest 不变。
5. `GET /skills/matrix-legacy` 的 `content` 是 `# 第二版`，`contentDigest` 是权威行的新 Digest，不是旧列。

`public.skill` 上没有非内部触发器。应用写路径不更新这一列。直接 SQL `UPDATE` 仍能改列；那不是 `skills.ts` 的写路径，也不是这次反向所测的内容改写。

## 缺口 / 未覆盖

这些没有被记成八行失败，也没有被写成已覆盖。

- 冻结后的 `asset_version.asset_type_code` 与 `type_schema_version` 为 null。类型化配置的通过依据是种子 `eaagp.skill/v1` 和 `schema` 字段。冻结路径只给 Tool 填受保护类型列，Skill 版本行没有类型投影。
- `skill.regression` 已种子化。本路径的 `source` 没有 `studioValidationRequired`，`studioFixedRegression` 记为 not-required，没有另跑回归夹具。
- 没有单独的 skill 类型 BuildArtifact 行。通过依据是岗位包 `build_artifact`，加上内容寻址的 `skill_bundle`。
- 没有库级触发器拦住 `skill.content_digest` 的 SQL `UPDATE`。
- 没有写入 `artifact_release_pointer.release_state='release.CONSUMABLE'`（计数为 0）。Release 行停在 `package_release.status=APPROVED` 的 ReleaseManifest。进入 `release.CONSUMABLE` 仍要 §8。种子 `requiresApproval=false` 没有被写成已经可消费。
- 全量 `npm test` 未跑。`governance/test/skill-manifest-pg.test.mjs` 未跑：它固定端口初始化，没有 SQL_ASCII 回退，本机 UTF8 initdb 会因用户名失败。本次 PostgreSQL 证据来自新测试和 `skill-single-source.test.mjs`。

## 命令与输出

工作目录 `governance`。Node 为 `C:\Program Files\nodejs\node.exe`。

```text
node --version
v24.19.0

node --import tsx --test --test-reporter=spec test/skill-type-matrix.test.mjs
✔ 矩阵八行通过，内容变化不改写旧表 Digest (7172.7379ms)
ℹ tests 1
ℹ pass 1
ℹ fail 0

node --import tsx --test --test-reporter=spec test/skill-manifest.test.mjs test/skill-single-source.test.mjs
ℹ tests 33
ℹ pass 33
ℹ fail 0

npx tsc -p tsconfig.json --noEmit
exit 0
```

`skill-manifest.test.mjs` 32 条，`skill-single-source.test.mjs` 1 条，合计 33 通过。两条隔离库测试都是先 UTF8 initdb 失败，再以 SQL_ASCII 启动 PostgreSQL 18.4，并应用 80 个迁移。

产品代码没有改。
