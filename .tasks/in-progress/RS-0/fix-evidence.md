# RS-0 证据

- 基线 SHA：`87d6fe7436d7a22f946e13afa0ec20394ceb92d1`。
- 实施提交：`98d6cd1a0316984a24abaceb0cd56ec4923d2a25`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/33 （目标 `feat/eaagp001-ontology-skill`）。
- 日期：2026-12-08。
- 本文件记录处置、前后对照、测试和负向用例。PASS 不是 ACCEPTED。

## 逐项处置

| 项 | 之前 | 之后 |
|---|---|---|
| C-1 | 001 schema 的版本 id 是 `^av_`。代码新写入已是 `assetId@version`。 | schema 新 id 为 `^asset_[A-Za-z0-9][A-Za-z0-9._-]*@\d+\.\d+\.\d+$`。`freezeAssetVersion` 拒绝 `assetId` 以 `av_` 开头（400 `LEGACY_VERSION_ID`）。`exactVersionId` 仍接受无 `@` 的旧 `av_` 与已存非 semver 文本，不改那些行。 |
| C-2 | schema `version` 为 integer。冻结只拒绝空串和 `latest`/`stable`。 | schema 改为 TEXT，pattern `^\d+\.\d+\.\d+$`。新写入非 semver 为 400 `VERSION_NOT_SEMVER`。空串和 `latest`/`stable` 仍是 400 `IMMUTABLE_VERSION_REQUIRED`。物化不再生成 `mat-` 标签；新物化必须带 semver。已存行不改写、不加第二列。 |
| C-3 | API 枚举已是 `ACTIVE`/`DEPRECATED`，定义表比较小写、版本表比较大写，但 `asset-production.ts` 没有显式映射。 | 增加 `definitionStatusToApi` / `apiStatusToDefinition` / `versionStatusToApi`。定义表继续小写，版本表继续大写。`draft` 不升成 `ACTIVE`。图与影响响应增加 `definitionLifecycleStatus`，`status` 仍是库内原值。 |
| C-4 | `^tenant_` / `^asset_` 未放宽。切片 Demo 仍写 `tenant-A` / `asset-A`。 | 正则未放宽。`implementation-slices.md` 的 Demo 改为 `tenant_A` / `tenant_B` / `asset_A`。`tenant-A` 与 `asset-A` 对这两条正则失败。 |
| C-5 | schema 枚举含 `prompt`，缺 `knowledge` / `preset` / `agent` / `dataProduct`。创建资产接受 `prompt`。 | 枚举为 `skill`、`tool`、`ontology`、`knowledge`、`preset`、`agent`、`dataProduct`、`schema`、`context`。新写入 `prompt` 为 422 `ASSET_KIND_INVALID`。`canonicalizeKind` 仍宽松，历史行不改写。 |
| C-6 | `variant.kind` 已是 `skill`/`prompt`，Tool 创建返回 422，但 S6 测试清单仍把 Tool 派生放在一期。 | 枚举不扩大。S6 清单把 Tool 派生改标二期。测试继续断言 `VARIANT_KIND_NOT_ALLOWED`。 |
| C-7 | 架构文第 295 行保留 `aliases-v1`。追加注记仍写 `ast.*` 44 条。 | 第 295 行原文未改。注记改为注册表现数，并加 `rs0-registry-citation`。机读断言比较该块与 `action-registry.json`，引用块内不得出现 44。当前注册表为 188 条动作，其中 `ast.*` 49 条，`aliasVersion` 为 `aliases-v2`。注册表文件未改。 |
| A-2 | 002 `secApprovalRequest` 与 003 `approvalRequest` 必填名相同，仍是两份 JSON。 | 不删除 002 定义，不增加 003 没有的字段。测试断言 002 的审批必填集和属性名，以及 `actionExecution` 的必填集和属性名，都是 003 的子集。 |

正例 `data-examples.json` 的版本 id 从 `av_001` 改为 `asset_001@1.0.0`，`version` 从整数 `3` 改为 `"1.0.0"`。`contentDigest` 仍按 `frozenContent` 计算，未改。

## 负向用例

| 用例 | 结果 |
|---|---|
| 新写入 `assetId=av_001`、`version=1.0.0` | 400 `LEGACY_VERSION_ID`。库内预置 `av_001` 行的 `version=draft-1` 仍可读。 |
| 新写入 `version=draft-1` | 400 `VERSION_NOT_SEMVER`。预置 `skill.e37.01@draft-1` 仍可读。 |
| 新写入 `version=latest` | 400 `IMMUTABLE_VERSION_REQUIRED`。 |
| `canonicalKind=prompt` | 函数层 422 `ASSET_KIND_INVALID`。S1 HTTP POST 同样 422，随后用 `skill` 完成元数据写入。 |
| `tenant-A` / `asset-A` | 不匹配 schema 的 `^tenant_` / `^asset_`。`tenant_A` / `asset_A` 匹配。 |
| schema id `av_001` | 不匹配新的 `assetId@version` pattern。`asset_A@1.0.0` 匹配。 |
| Tool 派生 | 422 `VARIANT_KIND_NOT_ALLOWED`。`variant.kind` 仍只有 `skill`/`prompt`。 |

## 测试

Windows Node `v24.19.0`（`C:\Program Files\nodejs`），在 `governance/`：

```text
node --import tsx --test test/rs0-contract.test.mjs test/asset-version-freeze-conflict.test.mjs
```

8/8 通过。这两组不连数据库。

S1 与 S6 使用测试自带的 embedded-postgres。Windows 账户名会使 `initdb` 失败，所以改在 `node:24` 容器里以用户 `c1test` 跑，不连生产库。容器 Node `v24.23.0`。initdb 出来的是该包自带的 PostgreSQL 18.4，不是单独的 Docker Postgres 16 容器，也不是生产 `deploy-postgres-1`。

```text
node --import tsx --test test/asset-variant-s6.test.mjs
node --import tsx --test test/asset-routes-s1.test.mjs
```

S6 5/5 通过。S1 6/6 通过。S1 第一次失败是断言仍期待名称 `Renamed Prompt`，已改成 `Renamed Skill` 后重跑通过。

契约脚本：

```text
python .tasks/review/validation/run_validation.py --domain EAAGP-001
python .tasks/review/validation/run_validation.py --domain EAAGP-002
python .tasks/review/validation/run_validation.py --domain EAAGP-003
python .tasks/review/cross-domain-joint-review-check.py
```

EAAGP-001 schema 4/4、场景 14/14。EAAGP-002 schema 4/4、场景 13/13。EAAGP-003 schema 4/4、场景 22/22。联合检查 `overall=DESIGN_ALIGNED`，`open=0`。003 报告里的动作计数由上次留下的 180 更新为注册表实数 188。这些脚本改写了各包 `scenario-validation-report.md`、`.tasks/review/validation/results/` 和 `cross-domain-joint-review-results.json`。DESIGN-E0 PASS 只说明设计自洽，不是实施授权，也不是 ACCEPTED。

未跑：`governance` 全量 `npm test`，生产迁移，Kimi QA。

## 未覆盖

- `ui-preview.md` 目录筛选说明仍把 `prompt` 列在类型标签里。新写入已经拒绝。该文件本片未改，避免碰到 A-1 的共享文案。
- 架构文第 67 行一带的走查例子仍写 `av_001`。第 295 行 `aliases-v1` 按要求保留。新口径在文末注记和 `rs0-registry-citation`。
- `role-closure-contract.json` 的历史示例仍含 `av_001`。联合检查通过。本片改的是 schema 正例 `data-examples.json`。
- 运行时认证夹具仍使用 `tenant-a`。C-4 收的是契约正则和 Demo，没有把已有成员租户 id 改写成下划线，也没有新增运行时拒绝。
- A-3、A-4、`run.artifact.read`、PEP enforce、新表均未做。
