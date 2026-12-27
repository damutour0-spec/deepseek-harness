# item 223 / item 94 phase ② 离线准备（PREPARED / NOT RUN）

- 日期：2026-12-27
- 批准：Owner item 222 event e3240，只批准波次 1 纯离线准备
- 对接：item 223、item 94 phase ②、item 80 条件③（R2-02）
- 基线：已合并 PR #176；本文件所在分支从 `feat/eaagp001-ontology-skill` 另开，不合并
- 状态：**离线文档与脚本准备**。生产切换、PG16 实跑、远端 LAB、节点操作均为 **NOT RUN**

本准备不执行 phase ②，不授权生产切到 `eaegp_app`。生产切换必须先等到 **2026-12-30 12:30 CST** 节点 72h 稳定复查 PASS，再由 Owner 另行书面批准。本文件不称 item 94、item 117 或 item 182 全量验证，不称 M4 PASS，不称准入。

## 1. 三条前置落在哪里

| A/C 前置 | 文件 | 本次做法 |
|---|---|---|
| ① 账号分离，去掉 `POSTGRES_PASSWORD` 复用 | [item94-mfg-eaagp-app-account-separation-plan.md](item94-mfg-eaagp-app-account-separation-plan.md) §4、§5 | `.env.prod` 没有 `DATABASE_URL`。owner 口令留在 `POSTGRES_PASSWORD`，只给 `mfg`。运行口令用独立的 `EAAGP_APP_PASSWORD` 与 `docker-compose.l3-eaegp-app.override.yml`。示例只有占位符 |
| ② L3 精确回滚单元、重建、排空、旧凭据、职责 | [item94-l3-switch-rollback-runbook.md](item94-l3-switch-rollback-runbook.md) §4、§6.1 | 切换与回滚都只重建 governance，`--no-build`。排空使用 `docker stop`、`idle in transaction` 和 `pg_terminate_backend`。A/C 只见证 |
| ③ run-drill 临时目录与镜像钉扎 | `.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs`、`drill-guards.mjs` | 每次使用带 marker 的独立 `run-<pid>-<id>` 目录，不删除 `.tmp` 父目录，不复用非空 PGDATA。镜像钉为 `postgres:16.16`，拒绝浮动 `postgres:16` |

## 2. item 80 条件③

v72 收回 `asset_version` 内容列 `UPDATE` 和表级 `DELETE` 之后，hard 边写入仍要 `SELECT id FROM asset_version WHERE id=$1 FOR UPDATE`，再插入 `asset_dependencies`。演练脚本在真实 `eaegp_app` 登录上检查这条路径无 `42501`，同时内容列 UPDATE 和 DELETE 仍返回 `42501`。不新增 GRANT，不关闭 RLS，不把 `mfg` 的所有者绕过算作通过。

本次没有启动数据库。期望字段和失败判定写在 `.tasks/in-progress/ITEM-94-PHASE2-OFFLINE/evidence-template.json`，`liveDrill` 为 `NOT RUN`。

## 3. NOT RUN

- 隔离 PG16 / embedded 演练重跑：NOT RUN。未调用 `docker pull`，未把 item 137 记录的 index digest 重新验证成本次拉取结果。
- 生产 `ALTER ROLE`、L3 切换、排空、回滚计时：NOT RUN。
- 远端 LAB、新窗口、`node.win.1` 保留对象 `RBK-ITEM117-NODE-20261227-121738`、备份 191、staging、解包和 `$E` 23 文件：未触碰。
- 历史 phase ① 证据 `ITEM-94-PHASE1-DRILL/evidence/` 与 `report.md`：未改。
