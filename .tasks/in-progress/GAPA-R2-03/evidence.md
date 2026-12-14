# GAPA-R2-03

实验室写路径。没有删除旧表，没有破坏性迁移，没有连接生产。

基线是 `feat/eaagp001-ontology-skill` @ `f1d23d4fd1a5e46fe16ac67240e0bfc81e6c784f`（PR #84 合并，含 R2-01 与 R2-02）。

## 行为

`POST /assets`、`POST /semantics/metrics`、`POST /semantics/ontologies` 只在一个事务里写入 `asset_definition` 与 `asset_version`。响应保留旧字段，并带 `authoritativeAssetId`、`authoritativeVersionId`、`contentDigest`。`id` 就是权威定义 ID，版本 ID 是 `${id}@${version}`。

内容列在 `INSERT` 时写完。随后只 `UPDATE asset_definition.current_version`。不 `UPDATE` `asset_version` 的内容列。

`LEGACY_WRITE_GUARD_MODE` 不决定第二套写入：

- `warn` 与 `off`：创建进入权威表，旧表行数不增加。
- `enforce`：守卫返回 410，处理器不执行，两表都不增加行。

权威写失败则回滚。没有回落到 `INSERT INTO asset`。`GET /assets` 仍只读旧行，投影留给 R2-04。

`asset_version.acl` 同时写 `scopes` 与 `dataScopes`（同一数组）。请求体仍是 `acl.dataScopes`。`context-service`、`domain-studios`、`knowledge-studio` 读 `acl.scopes`；只写 `dataScopes` 时范围为空，等于不限制。

`POST /assets/:id/deprecate` 先更新已有旧行。没有旧行时只把 `asset_definition.status` 改为 `deprecated`，不改版本内容，不产生新身份。两边都没有则 404。契约在 `docs/assets/legacy-asset-create.md`：成功响应的 `authoritativeAssetId`、`authoritativeVersionId`、`contentDigest`，以及重复创建的 409 `authoritative_asset_exists`。

## 命令

一次性 `postgres:16`（PostgreSQL 16.15），镜像 `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97`，容器 `gapa-r2-03-pg`，`127.0.0.1:15482`，库 `mfg_r203`，用户 `mfg`。用完已 `docker rm -f`。没有连接生产。

Node v24.19.0。按 `governance/scripts/migrate-up.mjs` 应用全部 78 个迁移（applied=78 skipped=0）。

```
node --import tsx --test --test-concurrency=1 test/gapa-r2-03-canonical-create.test.mjs
```

环境变量只有 `GAPA_R2_03_PG_URL=postgres://mfg:mfg@127.0.0.1:15482/mfg_r203`。测试自己把这个地址交给迁移器，不沿用进程里原有的 `DATABASE_URL`。

## 结果

`gapa-r2-03-canonical-create.test.mjs`：2 pass / 0 fail。`s7-legacy-ui-state.test.mjs`：8 pass / 0 fail。`npm run build`（tsc）退出码 0。

QA 跟进后再跑同一文件：2 pass / 0 fail。覆盖 `acl.scopes` 与 `dataScopes` 同值、`principalAllowed` 按 `scopes` 拒绝越界主体、新资产 deprecate 更新权威 `status` 且 digest 不变、旧行 deprecate 仍只改旧表、缺失 404、`enforce` 下 deprecate 为 410。`tsc --noEmit` 退出码 0。库是一次性 postgres:16 `127.0.0.1:15484/mfg_r203`，用完已删除。

## CI 端口冲突

同 SHA `74cece4` 的 push run `49209130542` 失败，pull_request run `49209159105` 通过。失败点 `p1-manifest-knowledge-context.test.mjs:216` 是文件级 `before` 没起来，node:test 把它记到第一个用例上。钩子日志是 `could not bind 127.0.0.1:34281` / `Address already in use`，不是旧表缺行。

该 `before` 的 `seedProducerRows` 直接 `INSERT` `asset_definition` / `asset_version`，版本 ID 已是 `ref@version`。它不调用 `POST /assets`，也不 `SELECT` 旧 `asset` 表。全仓测试里，真正打到 `POST /assets` 后再读旧表的只有 `gapa-r2-03-canonical-create.test.mjs`，它断言旧表行数不增加。`legacy-asset-version-map.test.mjs` 的 `INSERT INTO asset` 是历史夹具，不是新创建。没有把旧 INSERT 重新打开。

`before` 改为走 `bootEmbeddedPostgres`：端口被占用就换端口再起。本地用一次性 postgres:16（`127.0.0.1:15483/mfg_p1_manifest`，用完已删除）跑该文件 18/18。`tsc --noEmit` 退出码 0。

隔离库断言：

- `warn` 下 `POST /assets` 后，旧表 `asset` 行数不变，`asset_definition` 与 `asset_version` 各加一行。响应权威 ID 与库中行一致。新 ID 不在旧表。历史行 `GET /assets/skill.hist.keep` 仍返回旧行；新 ID 的旧读路径是 404。
- `off` 下指标与本体创建同样只增加权威行。
- `enforce` 下资产与指标创建都是 410，旧表和权威表行数都不变。
- 重复创建返回 409，行数不再增加。
- `asset_version.version <> '9.9.9'` 使权威写入失败后，三表行数都不变，失败 ID 不在旧表。
- `SET ROLE eaagp_app` 后同一写入成功，说明内容列是在 `INSERT` 时写入的。旧表仍不增加该 ID。

## 后续，不在本卡做迁移

v72 只收回了 `eaagp_app` 对 `asset_version` 的 UPDATE 与 DELETE。旧表 `asset` 在库层仍可被 `eaagp_app` INSERT、UPDATE、DELETE。本卡只关闭应用路由上的新创建。收回旧表写权限留给后续 v73，本卡不加迁移。表所有者与超级用户仍绕过 GRANT 与 REVOKE。
