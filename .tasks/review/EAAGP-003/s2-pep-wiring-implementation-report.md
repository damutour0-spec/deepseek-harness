# EAAGP-003 S2 实施报告：PEP 接线（registry → PDP Principal/Decision）

- 日期：2026-11-18
- 执行者：Full-stack Developer Agent（C 组）
- 设计依据：`implementation-slices.md` §4 S2、`s0-contract-route-decision.md` D-02／D-04／D-05／D-07、
  `architecture-design-package.md` §4.2／§4.3／§6.3
- 边界：只修改 `governance/`（源码/测试/文档）；未改契约正文；**未 commit/push**
- 前置：001 S1、002 B、003 S1 已在基线（HEAD 3174f76，工作区无源码改动）

## 1. 交付

| 类别 | 文件 | 说明 |
|---|---|---|
| PEP | `governance/src/pep.ts`（新增） | registry → Principal/Decision；shadow/enforce；Decision 审计；启动门禁 |
| 接线 | `governance/src/index.ts` | 模块挂载前 `assertRouteSecurityRegistry()` + `registerRoutePep()` |
| D-05 | `governance/src/policy.ts` | `/authz/check` 自 S2 起**默认 enforce**；显式 shadow 回退 |
| 类型 | `governance/src/route-security.ts` | `RouteSecurityDenial.status` 补 503（授权存储不可用） |
| 测试 | `governance/test/route-pep.test.mjs`（新增 10 项）、`sec-pdp-idempotency.test.mjs`、`sec-action-registry.test.mjs` | shadow/enforce/fail-closed；D-02/D-05 回归 |
| 文档 | `governance/docs/route-pep-pdp-wiring.md` | 数据流、模式矩阵、覆盖、回滚、NOT RUN |

关键语义：

- **shadow（默认）**：并行计算旧调用者策略与新 PDP Decision，只写 `authorization_decisions`
  （`environment` 记录 `pepMode/routeId/enforced/legacy/diff`）与差异日志；**不以 shadow PERMIT 放行**。
- **enforce（全局或 `AUTHZ_PEP_ENFORCE_ROUTES` 白名单）**：PDP DENY → 403 `ACTION_DENIED` + 拒绝审计；
  PDP PERMIT → Decision 落库，失败 → 503 `AUTHORIZATION_UNAVAILABLE`；既有 handler 守卫保留为第二道 fail-closed。
- **D-05**：`AUTHZ_ACTION_REGISTRY_SHADOW=true` / `AUTHZ_ACTION_REGISTRY_ENFORCE=false` 才回退 shadow；
  未注册 403 `ACTION_NOT_REGISTERED`、歧义 403 `ACTION_ALIAS_AMBIGUOUS`，审计写真实原因。
- **D-02/D-04**：审批 8 态与 `INVALIDATED→STALE`、`WITHDRAWN→REVOKED`、`UNKNOWN` 只读（73a2dd9 已交付），
  本卡新增词表回归断言；错误码复用 `error-codes.ts` 边界映射。

## 2. 验证（实际执行）

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **0 error** |
| PEP 测试 | `node --import tsx --test --test-concurrency=1 test/route-pep.test.mjs` | **10/10 PASS** |
| 安全单测 | `sec-action-registry / route-security-registry / route-security-high-risk / route-security-tenant-scope / route-pep` | **45/45 PASS** |
| D-05/PDP 回归 | `... test/sec-pdp-idempotency.test.mjs` | **24/24 PASS** |
| 001 S1/S2 回归 | `asset-routes-s1` / `asset-version-lifecycle` | **6/6 + 9/9 PASS** |
| governance 全量 | `node --import tsx --test --test-concurrency=1 test/*.test.mjs`（65 文件） | **648/648 PASS，exit 0**（`governance/.tmp/s2-full-test-fresh-20261118.log`，≈783s） |

## 3. NOT RUN / 保留

| 项 | 原因 |
|---|---|
| AST／RBR 全路由 `security` + 域 Resolver 回填 | S2 的 DB/Resolver 子项；本卡只接 registry 已有敏感路由 |
| shadow→enforce 差异报表（负责人、p95/p99、查询计划） | 需真实流量/观测；本卡只落 Decision 证据 |
| Decision 缓存与撤权 TTL（H-SEC-06） | `pdp.ts` 一期 `cacheKey/cacheExpiresAt=null`，参数未落到实现 |
| 移除 legacy 守卫（PEP 唯一准入） | 属 S7 旧写禁用波次；本阶段保留第二道 fail-closed |
| 357 条业务路由“漏配 security 即失败”的全量扫描 | 门禁只覆盖 registry 已登记条目 |
| E2/E3（真实企业微信、mTLS、生产库）、Console/浏览器 | 外部环境/责任人未提供，无 UI 改动 |

## 4. 回滚

删除 `index.ts` 的 PEP 注册调用或设 `AUTHZ_PEP_MODE=off`；回退 `pep.ts` 与 D-05 默认值
（显式 `AUTHZ_ACTION_REGISTRY_SHADOW=true` 即回到 S0 shadow 口径）；保留 `authorization_decisions` 证据，
不回退认证与既有 handler 守卫。
