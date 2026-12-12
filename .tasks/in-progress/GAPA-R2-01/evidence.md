# GAPA-R2-01 实现证据（实验室，隔离库）

- 任务卡：`GAPA-R2-01`（`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1）
- 分支：`damutour0-spec/r2-01-legacy-map`（基于 `origin/feat/eaagp001-ontology-skill` @ `c36d07b`）
- 环境：Windows；Node v24.19.0；一次性 `postgres:16`（Docker，PostgreSQL 16.15）；数据库 `gapa_r2_01`
- 生产：未连接；未执行生产迁移；未切换 `AUTHZ_PEP_MODE` / `MARKET_*`；未改 workflow
- 证据时间：2026-12-12

## 1. 验收命令与结果

```sh
# 在 governance/ 下；隔离库用一次性 postgres:16
node --import tsx --test test/legacy-asset-version-map.test.mjs
```

结果（9 / 9 通过）：

```
✔ v70 已登记在末尾，且只新增 append-only 表与最新 revision 视图
✔ v70 是 expand-only：不改写旧 asset 行与权威 asset_version 行
✔ 对照表约束：MAPPED 必须带权威目标与 Digest，UNMAPPED 必须为空，revision 不能重复
✔ backfill：已对照样本可从旧 ID 找到权威版本，Digest 与对照时一致；未映射单独列出
✔ 只追加且幂等：重复 backfill 不新增/不改写；旧 asset 与权威行仍原样
✔ 读取失败关闭：未对照 / 未映射 / 未知旧 ID 都拒绝解析
✔ 后来出现的权威版本追加 revision 2，旧 revision 1 保留（append-only remap）
✔ 对账：干净对照返回 valid=true；Digest 漂移被拒绝并计入问题清单
✔ 反向：迁移与实现没有全表重写旧 asset（无 UPDATE/DELETE/DROP）
ℹ tests 9  ℹ pass 9  ℹ fail 0
```

```sh
npx tsc -p tsconfig.json --noEmit     # 无输出（通过）
git diff --check                      # 无输出（干净）
```

说明：本机用户目录包含非 ASCII 字符，`embedded-postgres` 的 `initdb` 无法在该路径启动，因此本次证据用
一次性 `postgres:16` 容器，并设置 `GAPA_R2_01_PG_URL` 指向隔离库；测试默认仍走仓库既有的
embedded-postgres 路径，测试逻辑与断言相同。v70 之前登记的全部迁移已按 `db/migrations.mjs` 顺序应用，
v70 连续应用两次（幂等）。

## 2. 抽样对照结果

夹具：3 对旧 `(id, version)`：

- `skill.legacy.alpha@1.0.0`：权威版本存在，Digest 为 `sha256:aaaa…`；
- `skill.legacy.beta@2.0.0`：首次对照时权威版本不存在，后补权威版本后追加 revision 2；
- `knowledge.legacy.gamma@1.0.0`：权威版本存在但 `content_digest` 缺失。

应用 v70 并执行两次 `backfillLegacyAssetVersionMap` 后，`legacy_asset_version_map`：

```
    legacy_asset_id     | legacy_version | mapping_status | mapping_revision | authoritative_version_id |   digest_prefix    |                notes
------------------------+----------------+----------------+------------------+--------------------------+--------------------+--------------------------------------
 knowledge.legacy.gamma | 1.0.0          | UNMAPPED       |                1 |                          |                    | AUTHORITATIVE_VERSION_DIGEST_MISSING
 skill.legacy.alpha     | 1.0.0          | MAPPED         |                1 | skill.legacy.alpha@1.0.0 | sha256:aaaaaaaaaaa |
 skill.legacy.beta      | 2.0.0          | UNMAPPED       |                1 |                          |                    | AUTHORITATIVE_VERSION_MISSING
 skill.legacy.beta      | 2.0.0          | MAPPED         |                2 | skill.legacy.beta@2.0.0  | sha256:bbbbbbbbbbb |
```

- `skill.legacy.alpha@1.0.0` 可由旧 ID/版本找到权威版本，返回 Digest 与对照时一致；
- 未映射清单单独返回 `knowledge.legacy.gamma@1.0.0`（Digest 缺失）与 `skill.legacy.beta@2.0.0`（首次无权威版本）；
  beta 后来补上权威版本后，revision 1 的 `UNMAPPED` 保留，revision 2 变 `MAPPED`；
- 未映射/未知/Digest 漂移在 `resolveLegacyAssetVersion` 全部失败关闭。

## 3. 反向核对

- `asset` 与 `asset_version` 行在应用 v70 前后逐字段快照一致（测试比较 `SELECT *` JSON）；
- 重复 backfill 后对照表行逐字段不变（不 UPDATE）；新增对照只追加；
- 迁移文件无 `DROP`、无 `UPDATE asset`、无 `DELETE FROM asset`、无 `ALTER TABLE asset`；
- 实现文件无 `UPDATE legacy_asset_version_map` / `DELETE FROM legacy_asset_version_map` / 旧 `asset` 重写。

## 4. 残余与未覆盖

- 对照只按精确 `(asset_id, version)`，不做模糊/内容等价匹配；
- 表只追加由实现与测试保证，未加数据库触发器（共享迁移 runner 不能承载 PL/pgSQL 块）；
- 本卡不接线 Release 消费方、不改 `POST /assets`（`R2-03`）与 `GET /assets`（`R2-04`）；
- 未执行生产迁移、未连生产；生产准入仍为 **NOT ADMITTED**。
