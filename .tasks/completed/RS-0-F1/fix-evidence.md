# RS-0-F1 证据

- 基线 SHA：`d3511eb1a409d45580e945861179bcfffc39f84b`。
- 日期：2026-12-09。
- 本文件记录校验逻辑、前后对照、测试和负向用例。PASS 不是 ACCEPTED。
- 对照：资产侧 PR #33（`freezeAssetVersion`）的 C-1 / C-2。该 PR 尚未进入本基线，本卡在 ontology 冻结路由内复用同一错误码和同一正则，不改资产路由。
- 本卡 PR：https://github.com/damutour0-spec/deepseek-harness/pull/34 。

## 校验逻辑

只加在 `governance/src/ontology-delivery.ts` 的 `freezeOntologyVersion`，位于查库和编译之前。

1. `assetId` 为空仍是 422 `ASSET_ID_REQUIRED`。
2. `version` 为空，或大小写不敏感等于 `latest` / `stable`，仍是 400 `IMMUTABLE_VERSION_REQUIRED`。
3. `version` 不匹配 `/^\d+\.\d+\.\d+$/` 时 400 `VERSION_NOT_SEMVER`，消息 `new versions must match ^\d+\.\d+\.\d+$`。
4. 将要写入的唯一 id 是请求里的 `assetVersionId`，否则是 `assetId@version`。`assetId` 或该唯一 id 以 `av_` 开头时 400 `LEGACY_VERSION_ID`。消息与资产侧相同，是字面量 `new version ids must be ${assetId}@${version}; av_ is not accepted for new writes`（不插入变量）。这一步先于原有的 `assetv` / UUID 形态检查，所以 `av_` 主键不再落到 422 `EXACT_DEPENDENCY_REQUIRED`。
5. 其余失败语义不变。GET `/api/v1/ontology-versions/:versionId/ontology-spec` 与评估路由未加这两条校验。

## 前后对照

| 项 | 之前 | 之后 |
|---|---|---|
| 非 semver | 只拒绝空串和 `latest` / `stable`。`draft-1`、`1.0`、`9.9.9-rollback` 可以新写入 `assetId@version`。 | 新写入返回 400 `VERSION_NOT_SEMVER`。不插入 `asset_version`。 |
| `av_` 唯一 id | `assetId` 以 `av_` 开头时，唯一 id 为 `av_...@version`，可以新写入。请求体 `assetVersionId=av_*` 若不是 `assetv` / UUID，返回 422，而不是资产侧的 400。 | `assetId` 或唯一 id 以 `av_` 开头返回 400 `LEGACY_VERSION_ID`。不插入新行。 |
| 存量行 | `av_` 主键和非 semver `version` 已在库内。 | 本函数在拒绝前不查询、不更新。GET 仍按主键读取；没有 `ontology_spec` 时仍是 404 `ONT_COMPILED_NOT_FOUND`，不是新的 400。预置行的 `version` 保持 `draft-1`。 |
| 事务回滚夹具 | 版本标签 `9.9.9-rollback` 用来触发 `ontology_spec` 插入失败。 | 该标签现在会在进入事务前被 `VERSION_NOT_SEMVER` 拒绝。夹具改为合法 semver `9.9.9`，触发器改为匹配 `%@9.9.9`，回滚断言仍覆盖同一失败点。 |

## 负向用例

| 用例 | 结果 |
|---|---|
| `POST /api/v1/assets/ontology.erp-kitting/ontology-versions`，`version=draft-1`，带可编译 source | HTTP 400 `VERSION_NOT_SEMVER`。库内无 `ontology.erp-kitting@draft-1`。 |
| 同一路由，`version=1.0.0` 且 `assetVersionId=av_new_write` | HTTP 400 `LEGACY_VERSION_ID`。库内无 `av_new_write`。 |
| `POST /api/v1/assets/av_ont_kept/ontology-versions`，`version=1.0.0`。该资产已有唯一 id `av_ont_kept`、`version=draft-1` | HTTP 400 `LEGACY_VERSION_ID`。该资产版本行数仍为 1，`version` 仍为 `draft-1`。 |
| 同一路由，`version=latest` | HTTP 400 `IMMUTABLE_VERSION_REQUIRED`。 |
| 函数层 `draft-1`、`1.0`、`9.9.9-rollback` | 400 `VERSION_NOT_SEMVER`，且不调用 `pool.query`。 |
| 函数层 `assetId=av_001` 或 `assetVersionId=av_new_write`，`version=1.0.0` | 400 `LEGACY_VERSION_ID`，且不调用 `pool.query`。 |
| `GET /api/v1/ontology-versions/av_ont_kept/ontology-spec` | HTTP 404 `ONT_COMPILED_NOT_FOUND`。主键被读到，没有 spec，也没有被改写。 |
| `GET /api/v1/ontology-versions/ontology.legacy@draft-1/ontology-spec` | HTTP 404 `ONT_COMPILED_NOT_FOUND`。该行 `version` 仍为 `draft-1`。 |
| 读谓词 `isExactOntologyAssetVersionId('ontology.legacy@draft-1')` | 仍为 true。`@latest` 仍为 false。本卡未改这个谓词。 |

## 测试

Windows 账户名会使 embedded-postgres `initdb` 因非法 UTF-8 失败。测试在本地 `node:24` 容器内、用户 `c1test`、`LANG=C.UTF-8` 下执行。容器 Node `v24.23.0`。initdb 出来的是该包自带的 PostgreSQL 18.4，不是单独的 Docker Postgres 16，也不是生产 `deploy-postgres-1`。

```text
node --import tsx --test test/rs0-f1-ontology-freeze.test.mjs test/phase2-ontology-delivery.test.mjs
```

13/13 通过（约 7.0s）。其中既有 `phase2-ontology-delivery` 用例全部通过。事务回滚用例的日志仍是 `P0-4 injected ontology_spec failure`，说明 `9.9.9` 进入了插入而不是被新校验提前拒绝。

同一容器另跑：

```text
node --import tsx --test test/phase2-ontology-wiring.test.mjs
```

4/4 通过。`assetv_ontology_erp_kitting_20261124` 与 `version=0.1.0` / `0.2.0` 仍可冻结。

未跑：`governance` 全量 `npm test`，生产迁移，Kimi QA。
