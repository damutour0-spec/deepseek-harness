# item 62 ③：admin `tenantIds: []` 语义收紧（T1 fail-closed，2026-12-25）

- 背景：Owner 2026-12-25 决策，admin `tenantIds: []` 口径定为 **收紧（T1）**——取消平台 admin 空 `tenantIds` 的隐式跨租户兼容，统一要求显式租户 membership。
- 依据：A/C 后续设计提案（`docs/ops/ac-followups-design-20261211.md`，该文件在分支 `docs/ac-followups-design-20261211`）第 3 节 T1；B/ops 只读盘点 item 199 确认现网 admin 2 人（`00001509` 黄国庆、`00002018` 刘国良）均有 `tenant-a` membership；4 名 active 用户全部 `tenant-a`、`is_default=true`；`default` 租户 active 但 0 membership；无空 membership active 用户、无 tenant-admin/tenant-gateway-admin/auditor 分配行 → 收紧不会锁死现有 admin。
- 分支：`fix/item62-admin-tenantids-tightening-20261225`；基线 `origin/feat/eaagp001-ontology-skill` @ `e035c6a`（2026-12-25 rebase 后；原基线 `25375c6`，前稿误写 `12212f9` 已更正；rebase 仅解决 `docs/ops/README.md` 索引与 base 新增条目的冲突，并保留 base 的 item 94 条目与本文条目）。
- 范围：纯代码 + 测试 + 文档；不改 DB/迁移、不碰生产/MARKET、不阻断 M4/item 182；不合并（待 A/C 复核/QA 按流程合并）。

## 1. 目标与范围

- 空 `tenantIds` 的 admin 不再隐式跨租户：对象路由（资产子资源/生命周期/ReleaseManifest）按不可见对象 404 投影，响应不带 `decisionId`；列表路由保持失败关闭，不放开跨租户读。
- 显式 membership admin 保持其租户内能力（读/写均按对象租户 membership 判定）。
- `default` 租户 active 但 0 membership 的边界：`tenantIds: []`（即使 `defaultTenantId=default`）与仅属于 `default` 的 admin 均不得访问 `tenant-a` 对象。
- 非 admin 行为不变：空租户与非成员继续 404；跨租户继续 404；同租户 PDP 拒绝继续 403 并带 `decisionId`。
- 不扩 scope 到其他残留：`subresource` 求值 scope（已有对象租户规则，本 PR 不改）、空租户 admin 显式 DENY 写路径、list membership SQL 过滤细节等仅作为观察记录，不作为本 PR 新增改动。

## 2. 变更内容

### 代码

- `governance/src/assets/subresource-boundary.ts`
  - 删除历史兼容函数 `isLegacyEmptyTenantPlatformAdmin` / `principalRetainingLegacyPlatformAdmin`，不再为 `tenantIds: []` 的 admin 补回 `admin` 角色。
  - `sameTenant` 只由 `principal.tenantIds.includes(objectTenantId)` 决定，admin 角色本身不构成跨租户可见。
  - 删除 `legacyPlatformAdmin` 的 `resolveAssetPermission` 旁路；拒绝发生在 PDP/租户可见性阶段，空租户 admin 与非 admin 同样按不可见对象 404 投影并写配对 DENY Decision/审计。
- `governance/src/assets/release-manifest-authz.ts`
  - 删除 `principalRetainingLegacyPlatformAdmin` 调用与 `admin` 角色可见性旁路；`sameTenant` 只看 membership。
  - `tenantIds: []` 的 admin 因 `buildPrincipal` 清空角色而 PDP 拒绝，再按不可见对象 404 投影；有对象租户 membership 的 admin 仍可命中 admin allow 策略。
- `governance/src/asset-lifecycle.ts`
  - 删除 GET lifecycle 的 `isLegacyEmptyTenantPlatformAdmin` 前置 403 分支（T1 落地后随例外一并删除）。
  - 空租户 admin 走统一 `authorizeSubresource`，按不可见对象 404 投影并留下 DENY Decision/审计；不再产生“本路由 403、其他子资源 200”的分裂。
- `governance/src/asset-production.ts`
  - `requireReleaseManagementAccess`（Release 评估/ONTOLOGY ReleaseManifest 等既有管理守卫）改为只认显式 `auth.tenantIds.includes(tenantId)`；admin 角色不替代 membership（节点证书仍 403 `NODE_PRINCIPAL_FORBIDDEN`，匿名仍 401 `AUTH_REQUIRED`）。

### 测试

- `governance/test/m1-r1-manifest-lifecycle-pdp.test.mjs`
  - 原「admin `tenantIds: []` 仍 200」用例改为空 tenantIds/default 无 membership/显式 default 成员/他租户 admin/非 admin 全部 404，响应无 `decisionId`、与不存在正文一致。
  - 显式 `tenant-a` 成员 admin 读/写 ReleaseManifest 仍 200，Decision/审计均记对象租户；空租户/他租户 admin 写路径同样 404 且不产生 Manifest。
- `governance/test/m1-r1-tenant-subresource.test.mjs`
  - 原「admin `tenantIds: []` 仍 200」用例改为空 tenantIds / `defaultTenantId=default` / 显式 default 成员 / 他租户 admin / 非 admin 读统一 404、写统一 404 且不落草稿。
  - 显式 `tenant-a` 成员 admin 读草稿、创建草稿保持 200；列表路由 `/assets` 与 `/api/v1/assets` 对空租户 admin 均 403 `TENANT_MEMBERSHIP_REQUIRED` 且不泄露 `tenant-a` 资产 id。
- `governance/test/ac-get-lifecycle-pdp.test.mjs`
  - 原「空租户平台 admin 403 TENANT_MEMBERSHIP_REQUIRED 且无 Decision」改为 404 `ASSET_NOT_FOUND`、无 `decisionId`、写配对 DENY Decision/审计（记对象租户）；POST 写路径同样 404 且事件/状态不变。
  - 新增显式 `tenant-a` 成员 admin 读取 200（Decision/审计记对象租户）；`tenantIds: []` 且 `defaultTenantId=default`（并非 `default` 成员）与他租户 admin 失败关闭（404）。显式 `default` 成员（`tenantIds: ['default']`）的失败关闭覆盖在 `m1-r1-manifest-lifecycle-pdp.test.mjs` 与 `m1-r1-tenant-subresource.test.mjs` 两个测试文件中。
- `governance/test/skill-manifest.test.mjs`
  - admin `tenantIds: []` 读清单由 200 改为 404 `RELEASE_MANIFEST_NOT_FOUND`、无 `decisionId`、与跨租户同正文；显式 `tenant-a` 成员 admin 仍 200，他租户 admin 404。
  - 旧 `GET /api/v1/releases/:releaseId/evaluation` 守卫：空租户/他租户 admin 403 `TENANT_FORBIDDEN`，`tenant-a` 成员 admin 200。

### 文档

- 本文（`docs/ops/item62-admin-tenantids-tighten-20261225.md`）与 `docs/ops/README.md` 索引。
- 代码头注释同步改为 T1 fail-closed 口径；未改 `.tasks/in-progress/GAPA-R1-03-MANIFEST-LIFECYCLE/delivery.md` 历史记录（其“语义保留”段落由本变更按 Owner 2026-12-25 决策收紧）。

## 3. 契约与文档口径

- 租户可见性统一口径：`membership = principal.tenantIds` 是唯一租户访问依据；`admin` 角色只影响 PDP 主体与 AssetPermission 默认等级，不替代 membership。
- 对象路由：非成员（含空 `tenantIds` 的 admin）按不可见对象 404 投影，响应不带 `decisionId`；库内仍写配对 DENY Decision/审计（`tenant_id` 取对象租户）。
- 同租户 PDP 拒绝：403 `ACTION_DENIED` 带 `decisionId`。
- 列表路由：空 `tenantIds` 的 human 仍 403 `TENANT_MEMBERSHIP_REQUIRED`，不新增“空数组=全部租户”语义。
- `AUTH_DISABLED=true` 仅保留既有本地开发放行（生产配置禁止）；不伪造 PDP Decision。
- `buildPrincipal` 全局“显式空 tenantIds 清空角色”规则未改；市场/其他 PDP 调用点保持既有“无租户则无角色”。

## 4. 验证证据

环境：Windows Node `v24.19.0`；`governance` 本地 embedded PostgreSQL 18.4（隔离目录，测试后删除）；未触碰生产/外部系统。受限沙箱下 `governance` 子目录写入与测试运行器管道 spawn 子进程被拒，按任务约定使用 sandbox 升级执行；ACL 诊断脚本报告 `NOT_THIS_CLASS`（无可修复权限项，详见报告目录 `acl-recovery-item62`，不入库）。

| 验证 | 命令（workdir `governance`） | 结果 |
| --- | --- | --- |
| TypeScript | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | exit 0 |
| 语法检查 | `node --check test/ac-get-lifecycle-pdp.test.mjs` 等 4 个改动测试文件 | exit 0 |
| 空白检查 | `git diff --check` | 无输出 |
| 相关回归批次 1（31 文件） | `node --import tsx --test --test-concurrency=2 test/ac-get-lifecycle-pdp.test.mjs test/m1-r1-manifest-lifecycle-pdp.test.mjs test/m1-r1-tenant-subresource.test.mjs test/skill-manifest.test.mjs test/asset-v2-lifecycle.test.mjs test/asset-v2-permission.test.mjs test/asset-version-lifecycle.test.mjs test/route-security-registry.test.mjs test/route-security-high-risk.test.mjs test/route-security-tenant-scope.test.mjs test/role-assignment-tenant.test.mjs test/tenant-admin-auth.test.mjs test/fleet-auth.test.mjs test/sec-role-grant-caller.test.mjs test/sec-role-grant-single-tenant.test.mjs test/sec-pdp-idempotency.test.mjs test/p11-b-human-read.test.mjs test/session-observability.test.mjs test/gapa-r2-04-asset-read-projection.test.mjs test/gateway-round2.test.mjs test/gateway-tenant-isolation.test.mjs test/gateway-rules-authz.test.mjs test/gapc-p0-01-release-authority.test.mjs test/p1-10-manifest-wiring.test.mjs test/rbr-role-definition.test.mjs test/route-pep.test.mjs test/run-tenant-termination.test.mjs test/sec-approvals-lifecycle.test.mjs test/auth-security.test.mjs test/auth-flow.test.mjs test/lease-authz.test.mjs` | tests 401 / pass 401 / fail 0 |
| 相关回归批次 2（10 文件） | `node --import tsx --test --test-concurrency=2 test/sec-approval-asset-consumption.test.mjs test/rs3-static-guard.test.mjs test/u12-action-registry-alignment.test.mjs test/rs0-contract.test.mjs test/rs1-idempotency-route-lock.test.mjs test/package-release-sec-auth.test.mjs test/skill-manifest-pg.test.mjs test/deliv-session-owner-authz.test.mjs test/sec-approvals-auth-disabled.test.mjs test/sec-approvals-create.test.mjs` | tests 110 / pass 110 / fail 0 |

## 5. 未覆盖项与风险

- **NOT RUN**：生产环境、真实数据库快照/迁移、`MARKET_*`、真实 QMS/ERP/RIT 外部 LAB、浏览器/UI、node-agent；本 PR 不含 DB 迁移和生产配置变更，不阻断 M4/item 182。
- **NOT RUN**：governance 全量 180+ 文件与根 `npm test` / `test:core` / `test:ui`；由 PR CI 双绿补齐证据。
- 观察（未在本 PR 改，避免扩 scope）：
  - `subresource` 对象求值 scope 已按对象租户成员选择（既有实现）；空租户 admin 的 `selectedTenantId` 为空且角色被清空，PDP 直接拒绝。
  - 空租户 admin 的显式 DENY 写路径/精细写路由不再由 legacy 旁路承载；写请求在租户可见性阶段即 404，未单独构造“有 membership 的空租户 admin 显式 DENY”组合。
  - 列表 membership SQL 过滤与 `assetTenantScope` 未改；空租户 human 在 `/assets` 与 `/api/v1/assets` 均 403 `TENANT_MEMBERSHIP_REQUIRED`。
  - 平台 admin 的其他既有能力不在本 PR 范围：网关全局规则、成员管理 `PUT/DELETE /auth/users/:userId/tenants/:tenantId`、`buildPrincipal` 全局清角色规则未改。
- 运行态依赖：现网 admin 2 人已有 `tenant-a` membership（item 199 盘点）；若某 admin 令牌在部署后缺少显式 membership，将按新口径收到 404/403，需要在身份侧确认成员关系并重新登录/刷新令牌。本 PR 不代填 membership、不做迁移。
- 回滚风险：回滚后空租户 admin 会恢复隐式跨租户兼容；回滚需与 Owner 决策一致，历史 Decision/审计不删除不改写。

## 6. 回滚方式

- 代码回滚：普通 `git revert` 本 PR 提交即可（或恢复 `subresource-boundary.ts` / `release-manifest-authz.ts` 的补回函数与 `sameTenant` 旁路、`asset-lifecycle.ts` 前置分支、`asset-production.ts` 的 admin 豁免）。
- 数据层：无 schema 迁移、无数据回填、无生产配置/开关变更，无需 DB 回滚；已写入的 `authorization_decisions` / `asset_audit_event` 保持不可变。
- 误拒处理：优先在身份侧为对应 admin 写入明确租户 membership 并刷新令牌；如 Owner 决定恢复旧口径，再回退代码，不通过放宽 `buildPrincipal` 或新增通配租户掩盖。
