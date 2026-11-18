# EAAGP-001 S2 实施报告：版本生命周期（deprecate / 引用保护）与资产前缀幂等

- 日期：2026-11-18
- 执行者：Full-stack Developer Agent（C 组）
- 设计依据：`implementation-slices.md` §5 S2、`architecture-design-package.md` §6.1、
  `s0-contract-route-decision.md` D-06（幂等 expand 已由 73a2dd9 交付）
- 边界：只修改 `governance/`；未改契约方向；**未 commit/push**
- 结论：资产侧后端闭环（生命周期 + 引用保护 + canonical 幂等 + 审计）已交付；DB 触发器与 Console/UI 标 NOT RUN

## 1. 交付

| 类别 | 文件 | 说明 |
|---|---|---|
| DB | `governance/db/migration-v38-asset-version-lifecycle.sql`、`db/migrations.mjs` | `asset_version` 生命周期列 + 索引（expand，可重跑） |
| Service | `governance/src/assets/version-lifecycle.ts` | deprecate 事务、替换链校验、消费守卫、生命周期视图 |
| 路由 | `governance/src/assets/routes.ts` | `POST /api/v1/assets/:id/versions/:version/deprecate` |
| 视图 | `governance/src/assets/access.ts` | 版本列表/详情补 `lifecycleStatus/consumable/replacedBy/contentDigest/...` |
| 引用保护 | `governance/src/asset-production.ts`、`governance/src/v1.ts` | 组包 / 新冻结依赖 / Variant 派生 / 物化 / publish |
| 常量 | `governance/src/assets/identity.ts` | `ast.version.freeze/publish/deprecate/consume` |
| 测试 | `governance/test/asset-version-lifecycle.test.mjs` | 9 项 E0 |
| 文档 | `governance/docs/asset-version-lifecycle.md` | API／错误码／引用保护／回滚 |

## 2. 验证（实际执行）

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（workdir `governance`） | **0 error** |
| S2 测试 | `node --import tsx --test --test-concurrency=1 test/asset-version-lifecycle.test.mjs` | **9/9 PASS** |
| S1 回归 | `... test/asset-routes-s1.test.mjs` | **6/6 PASS** |
| 幂等/PDP 回归 | `... test/sec-pdp-idempotency.test.mjs` | **24/24 PASS** |
| 安全单测 | `... sec-action-registry / route-security-* / route-pep` | **45/45 PASS**（含 003 S2 新增） |
| governance 全量 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs`（65 文件） | **648/648 PASS，exit 0**（`governance/.tmp/s2-full-test-fresh-20261118.log`，≈783s） |

测试覆盖：ACTIVE→DEPRECATED 保留 digest；同/异 `replacedBy` 幂等与冲突；self/missing/cross-asset/deprecated
替换目标 422；替换链成环 409；引用保护 5 个入口；历史详情/引用/RolePackage digest；跨租户 404 + 拒绝审计；
canonical 六段键（route_template `/api/v1/assets/:id/versions/:version/deprecate`、`legacy_state=NOT_LEGACY`、
旧全局表不写、回放不二次执行）。

## 3. NOT RUN

| 项 | 原因 |
|---|---|
| 冻结内容 UPDATE/DELETE DB 触发器 | 共享 Migration runner 按 `;` 切分，不能承载 PL/pgSQL；引用保护在 service 层实现 |
| 历史数据异常报表（`data_migration_exceptions`） | 本卡无历史异常；新列默认 ACTIVE，未做异常扫描 |
| 并发冻结双线程压测 | 幂等基座已由 `sec-pdp-idempotency` 覆盖；本卡未新增并发冻结用例 |
| Console/UI（Draft 编辑器、冻结确认、版本详情） | 本卡只交付后端，`console/` 未改 |
| EAAGP-002 组包端到端／packageDigest | 跨域联调不在本卡；仅资产侧契约测试通过 |
| 生产库 Migration／真实企业身份 | 未部署 |

## 4. 回滚

停止 deprecate／引用保护入口并回退代码；保留 lifecycle 列、历史版本与审计；错误废弃用 roll-forward
新建正确版本，不删除审计与历史 digest；Migration 不 DROP 列。
