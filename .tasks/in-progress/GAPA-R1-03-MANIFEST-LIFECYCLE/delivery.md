# GAPA-R1-03-MANIFEST-LIFECYCLE 交付记录

日期：2026-12-11。基线：`090f6468e907941c873610d2304b490d5f77e879`（默认 `feat`，self-hosted CI）。
分支：`damutour0-spec/m1-manifest-lifecycle-pdp`。PR：[#52](https://github.com/damutour0-spec/deepseek-harness/pull/52)，base `feat/eaagp001-ontology-skill`。
实现提交：`6934f0be729df65ca9d0343462e3217de24e3b7b`；交付记录最终提交见 PR HEAD。**本记录不是 M1 验收；本切片完成不等于 M1 通过。生产 NOT ADMITTED。**

## 结论

- `governance/src/asset-production.ts` 的 ReleaseManifest 签发、读取（按 Release / 按 manifestId）、校验四个路由，
  以及 `governance/src/asset-lifecycle.ts` 的 `POST /api/v1/asset-versions/:versionId/lifecycle`，
  已在保留既有 Release 管理 / 租户 / AssetPermission / 发布守卫的同时接入真实 `evaluateDecision`。
- 允许与拒绝都写 `authorization_decisions`；`asset_audit_event.decision_id` 与同一条 Decision 的
  `decisionId` 配对。成功审计不再出现 `dec_local_none`。
- 跨租户按不可见对象 404 投影且不返回 `decisionId`；未登记动作仍在读取对象前 403 `ACTION_NOT_REGISTERED`；
  PDP 策略存储不可达时 503 `AUTHORIZATION_UNAVAILABLE`，既不写 Decision 也不产生业务副作用。
- 没有修改 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api`、`node-agent`，
  没有改 package-release 独立 approve、`requiresApproval` 内置默认值、生产 env/DB/Secret/`AUTHZ_PEP_MODE`/Gate，
  没有启动 RS-4/5/6、M2 或生产。
- R1-04 的 SEC 消费、合法重放、再批准周期、事务回滚和现有 Release/Manifest 模型保持不变；本卡片只替换
  生命周期路由的 Decision 来源与审计标识，不改消费条件、锁、幂等键或状态机。

## Owner e724 范围与跨域 Action 契约

Owner 在 item 43 e724 确认 M1 范围并允许本任务实现。本切片只覆盖：

- ReleaseManifest 四个管理路由；
- 显式生命周期迁移 `POST /api/v1/asset-versions/:versionId/lifecycle`。

不在本切片：`GET lifecycle`（仍走既有 `requireAssetPermission` 读门）、`package_release` 独立 approve、
R1-04 消费语义调整、grant/epoch、`GAPC-P0-05` Decision 形状、M2。

Action 契约遵循既有 `action-registry-v2` 三段式命名与同族动作：

- 不复用 `rbr.release.create`：它表示创建 `PackageRelease`，签发 Manifest 是独立治理动作；
- Lifecycle 不发明 `ast.version.transition`，而是补登既有冻结审计名 `ast.version.evaluate` /
  `ast.version.approve`，避免同一事实出现第二套 Action 名称；
- 新动作均填写 `owner`、`semantics`、`authorization`，不新增宽泛别名；
- 生成的 `governance/src/action-registry.data.ts` 由脚本生成，未手改快照，也未增加平行名单。

## 已登记 Action

在 canonical 源 `.tasks/review/EAAGP-003/action-registry.json` 登记 5 个动作，再运行
`node governance/scripts/gen-action-registry-snapshot.mjs` 生成快照（190 → 195 actions，`ast.*` 51 → 53）。

| Action | domain | resource | risk | alias | 语义 |
| --- | --- | --- | --- | --- | --- |
| `rbr.manifest.issue` | rbr | ReleaseManifest | R2 | `rbr.release-manifest.issue` | 从已发布 `PackageRelease` 签发 ACTIVE ReleaseManifest，不改变 Release 状态。 |
| `rbr.manifest.read` | rbr | ReleaseManifest | R1 | `rbr.release-manifest.read` | 读取 Release 的 ACTIVE Manifest 或按 manifestId 读取信封。 |
| `rbr.manifest.verify` | rbr | ReleaseManifest | R1 | `rbr.release-manifest.verify` | 复算 contentDigest 与 Ed25519 签名，不签发新清单。 |
| `ast.version.evaluate` | ast | AssetVersion | R2 | `asset.version.evaluate` | 显式迁移到 EVALUATED，不重新执行评估。 |
| `ast.version.approve` | ast | AssetVersion | R3 | `asset.version.approve` | 显式迁移到 APPROVED；SEC approvalId 消费仍由既有逻辑校验。 |

同步更新 `.tasks/review/EAAGP-001/architecture-design-package.md` 的 `rs0-registry-citation`
（`actionCount: 195`、`astActionCount: 53`），保持 C-7 / RS-0 静态校验与注册表一致。
`rs3-static-guard.test.mjs` 的基线例外删除已登记的 `src/ontology-delivery.ts ast.version.evaluate`，
只保留仍未登记的 `src/asset-permission.ts ast.permission.read`。

## 实际接入路径

以下路径在 `AUTH_DISABLED !== 'true'` 时先由服务端 `req.auth` 构建 Principal，再调用现有 `evaluateDecision`；
`AUTH_DISABLED=true` 保持本地开发放行（生产配置禁止该模式）。

| 方法/路径 | Action | PDP resource | 结果 |
| --- | --- | --- | --- |
| `POST /api/v1/releases/:releaseId/release-manifests` | `rbr.manifest.issue` | `release:<releaseId>` | 同租户且 PDP 允许 → 200；策略拒绝 → 403 `ACTION_DENIED`；跨租户 → 404 `RELEASE_NOT_FOUND`，与不存在同正文。 |
| `GET /api/v1/releases/:releaseId/release-manifest` | `rbr.manifest.read` | `release:<releaseId>` | 同上；ACTIVE Manifest 不存在时仍是业务 404 `RELEASE_MANIFEST_NOT_FOUND`，但 Decision 与审计已落库。 |
| `GET /api/v1/release-manifests/:id` | `rbr.manifest.read` | `release-manifest:<id>` | 同租户允许 → 200；拒绝 → 403；跨租户 → 404 `RELEASE_MANIFEST_NOT_FOUND`，不返回 decisionId。 |
| `POST /api/v1/release-manifests/:id/verify` | `rbr.manifest.verify` | `release-manifest:<id>` | 允许 → `digestBound/signatureValid`；拒绝/跨租户同 read；只读，不改 Manifest 状态。 |
| `POST /api/v1/asset-versions/:versionId/lifecycle` | 目标动作：`ast.version.freeze` / `evaluate` / `approve` / `publish` / `deprecate` | `asset-version:<versionId>` | 先过 PDP + 既有 MAINTAIN/human/租户守卫，再进入原事务；允许时事件审计带真实 decisionId，拒绝时 403 + DENY 审计。 |

ReleaseManifest 的既有 P2-2 语义保留：匿名 401 `AUTH_REQUIRED`；节点证书主体 403 `NODE_PRINCIPAL_FORBIDDEN`；
admin 或对象租户成员才可见。非 admin 跨租户不再返回 403 `TENANT_FORBIDDEN`，而是按不可见对象 404 投影。
`loadReleaseGraph` 的不存在消息改为通用 `release not found`，避免把 id 拼进跨租户正文。

生命周期路由的既有守卫保留：`loadLifecycleContext` → asset 租户可见性 → `MAINTAIN` + human →
合法迁移 / 评估门禁 / approvalId 门禁 → 同一事务锁行、写事件、投影、审计。`body.tenantId` 仍只作为选择器，
必须属于 Principal 的权威租户集合，且与对象租户一致，否则 403/404（不能借选择器越权）。

## Decision / 审计 / 事务语义

- ReleaseManifest 路由在 `authorizeReleaseManifest` 内写 Decision 与审计：允许 `SUCCEEDED`，PDP 拒绝 `DENY`，
  跨租户拒绝 `DENY` + 404 正文。审计的 `decision_id` 直接来自同一条 Decision。
- 生命周期路由复用 `authorizeSubresource`：PDP、租户、AssetPermission 与拒绝审计一次完成；
  成功审计由 `recordLifecycleEvent` 在业务事务内写，携带同一 PDP `decisionId` / `policyVersion` / `policyDigest`。
  这样同一请求不会出现两条 SUCCEEDED 审计，也满足既有“每次真实迁移只有一条审计 / 幂等回放不写第二条”测试。
- `consumeControlledApproval` 的允许日志使用真实 PDP Decision。审批失败时：真实 Decision 已存在则写带同一
  `decision_id` 的 DENY 审计（不再回填 `dec_local_*`）；只有 `AUTH_DISABLED` 开发模式才回退本地守卫标识。
- 拒绝/失败不产生业务副作用：ReleaseManifest 拒绝不新增行；生命周期拒绝/503 不新增事件、不改变
  `lifecycle_state`、不消费审批、不写 `approval.consumed.v1`。
- 未注册动作在读取对象与 PDP 求值之前 403，不写 `authorization_decisions`。
- PDP 不可达时 503，不写 Decision、不写业务行。
- SEC 消费的重放、同键冲突、再批准周期、行锁和事务回滚未改；`package_release` 独立 approve 路径未改。

## 测试与证据

### 环境

WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 `/home/c1test`，用户 `c1test`（合法 UTF-8），
`LANG/LC_ALL=en_US.UTF-8`，Node `v24.19.0`。定向用例使用 `embedded-postgres`；全量套件的
`DATABASE_URL=postgres://mfg@127.0.0.1:15441/mfg` 指向本卡自建的一次性 PostgreSQL 18.4 集群
（`/home/c1test/m1-pg`，仅本机回环，未触碰 B-1 lab、QA 或其它既有库），测试后停止删除。

### 命令与结果

```sh
# 1) 注册表快照
node governance/scripts/gen-action-registry-snapshot.mjs
# wrote .../action-registry.data.ts (195 actions)

# 2) 构建 / tsc
npm run build
# tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs
# exit 0

# 3) 本卡新增定向用例
node --import tsx --test test/m1-r1-manifest-lifecycle-pdp.test.mjs
# 6/6 pass

# 4) 相关回归（14 个文件）
node --import tsx --test \
  test/m1-r1-manifest-lifecycle-pdp.test.mjs \
  test/m1-r1-tenant-subresource.test.mjs \
  test/skill-manifest.test.mjs \
  test/asset-v2-lifecycle.test.mjs \
  test/asset-v2-permission.test.mjs \
  test/asset-version-lifecycle.test.mjs \
  test/sec-approval-asset-consumption.test.mjs \
  test/sec-action-registry.test.mjs \
  test/u12-action-registry-alignment.test.mjs \
  test/rs0-contract.test.mjs \
  test/rs3-static-guard.test.mjs \
  test/sec-pdp-idempotency.test.mjs \
  test/rs1-idempotency-route-lock.test.mjs \
  test/require-kind-case.test.mjs
# 181/181 pass（79 + 102 两批；均不含重复文件）

# 5) 全量（DATABASE_URL 指向本卡一次性 PostgreSQL）
DATABASE_URL=postgres://mfg@127.0.0.1:15441/mfg \
  node --import tsx --test test/*.test.mjs
# tests 1792 / pass 1792 / fail 0 / skipped 0 / todo 0
# duration_ms 213598.544782
```

全量汇总（实测）：

| 树 | 文件 | 测 | 通过 | 失败 |
| --- | ---: | ---: | ---: | ---: |
| 基线 `090f646`（任务给定 1786/1786/0） | 179 | 1786 | 1786 | 0 |
| 本次 | 180 | 1792 | 1792 | 0 |

本次新增 1 个测试文件、6 个用例，全部通过；相对基线净增 6 个通过用例，没有新增失败。
没有删除、`skip`、`todo` 或放宽既有断言；既有测试的改动仅为适配新 PDP 门的策略夹具、
跨租户 404 语义、进程内桩表与已登记 Action 基线：

- `asset-v2-lifecycle.test.mjs` / `asset-v2-permission.test.mjs` / `sec-approval-asset-consumption.test.mjs`：
  补 `ast.version.evaluate/approve/deprecate` 的 operator/admin allow 策略；断言不变。
- `skill-manifest.test.mjs`：进程内 DB 桩补齐 `policy` / `authorization_decisions` / `asset_audit_event`
  必要 SQL；跨租户预期从 403 `TENANT_FORBIDDEN` 收紧为 404 `RELEASE_NOT_FOUND` /
  `RELEASE_MANIFEST_NOT_FOUND`；新增同租户 DENY 与 Decision/审计配对断言。
- `rs3-static-guard.test.mjs`：从“已登记但曾作为例外”的基线中删除 `ast.version.evaluate`，其余基线不变。

`git diff --check`：无输出；未修改禁改文件；仓库根未跟踪的 `package-lock.json` 未纳入提交；
本卡临时文件（归档、启动脚本、建库脚本）不纳入提交。

### GitHub regression

PR #52 的 self-hosted regression 目前为 **queued / NOT RUN**：实现提交 `6934f0b` 的 push `48742446786` /
pull_request `48742548084`，交付记录提交 `d070015` 的 push `48742682965` / pull_request `48742692148`，
均为 `status=queued`、`runner_id=null`、`steps=0`，自托管 runner 未接单。这不是代码通过，也不是代码失败；
代码验证以上述 WSL 隔离实测为准。

### 新增用例覆盖

- 5 个 Action 均为 canonical/active；未登记名称在读取前 403 `ACTION_NOT_REGISTERED`。
- 四个 Manifest 路由的 allow；同租户 DENY（Decision `DENY` + 审计 `DENY` 配对）；
  跨租户 404（不返回 decisionId）；PDP 不可达 503；拒绝不新增 Manifest。
- 生命周期 allow/deny/跨租户/PDP 不可达；事件审计 `decision_id` 为真实 `dec_`；
  同一事实回放不写第二个事件、不写第二条成功审计；拒绝与 503 不改变状态。
- 所有成功审计 `decision_id` 不为 `dec_local_none`，Manifest 动作审计不存在 `dec_local_%`。

## #52 条件修复：Decision 租户归属（2026-12-11）

评审条件：`authorization_decisions.tenant_id` 必须与 `asset_audit_event.tenant_id` 同口径，
即 Decision 证据记到对象租户，而不是主体默认租户。参照 #51 `package-release-auth.ts` 的同类修法。

- `governance/src/assets/release-manifest-authz.ts`、`governance/src/assets/subresource-boundary.ts`：
  `recordRouteDecision` 落库改用 `scopedPrincipal = { ...principal, selectedTenantId: objectTenantId }`
  （`pep.ts` 的 `authorization_decisions.tenant_id` 取 `principal.selectedTenantId`）。
  PDP 求值范围、租户可见性与 404 投影判定均不变。
- 新增多租户用例：主体成员集合含 `tenant-a`、默认租户为 `tenant-b`，对象（Release / 资产）属于 `tenant-a`。
  allow（operator PERMIT）与 deny（observer PDP DENY）两条路径都断言 Decision 与审计的 `tenant_id`
  都是 `tenant-a`，按 `decision_id` 成对，且不存在不一致配对：
  - `governance/test/m1-r1-manifest-lifecycle-pdp.test.mjs`（ReleaseManifest 读，走 `authorizeReleaseManifest`）
  - `governance/test/m1-r1-tenant-subresource.test.mjs`（资产草稿列表读，走 `authorizeSubresource`）
- 反向验证：临时回退两处落库调用后，两个新用例均以 `actual: 'tenant-b', expected: 'tenant-a'` 失败，
  其余 24 个用例仍通过；恢复修复后 26/26 通过。证明新增用例确实覆盖该缺陷。

### 验证（本机实测）

- `node node_modules/typescript/bin/tsc -p governance/tsconfig.json --noEmit`：exit 0。
- `node --import tsx --test test/m1-r1-manifest-lifecycle-pdp.test.mjs test/m1-r1-tenant-subresource.test.mjs`：
  tests 26 / pass 26 / fail 0 / skipped 0。
- `git diff --check`：无输出。

### 仍存条件（不在本任务范围）

- `GET /lifecycle` 接 PDP 不在本切片范围：本次未接入。

## admin `tenantIds: []` 语义保留（2026-12-11）

owner 决策：本切片**保留**平台 admin 的 `tenantIds: []` 旧语义，并披露。这是历史兼容，不是新的放宽。
语义收紧（空租户 admin 改为失败关闭）另开卡，不在本提交里做，也不通过改测试预期来掩盖。

改动前，`requireReleaseManagementAccess` 用原始 `auth.roles` 判定平台 admin，admin 与对象租户无关，
`tenantIds: []` 仍可管理 ReleaseManifest。`#52` 接入 PDP 后，`buildPrincipal` 对显式空 `tenantIds`
的人类主体清空角色，admin 因此变成 `NO_ROLE_ASSIGNMENT`。当时把 `skill-manifest.test.mjs` 的夹具改成
`tenantIds: ['tenant-a']` 才保住 200，等于用测试预期盖住了行为变化。本提交把该夹具恢复为 `tenantIds: []`，
并保持 200。

- 只在新产品路径补回角色：`release-manifest-authz` 与 `subresource-boundary` 在调用 PDP 前，
  若主体是平台 admin 且 `tenantIds` 显式为 `[]`，只把 `admin` 补回求值主体。其他角色保持清空。
  不修改全局 `buildPrincipal`，市场等其他 PDP 调用点的「无租户则无角色」不变。
- 可见性：这两条路径把该 admin 视为租户无关，因此显式 admin allow 策略仍能 PERMIT。
  子资源上的 AssetPermission 仍走授权行：admin 默认 MAINTAIN，显式 DENY 仍优先；
  不把 `assetTenantScope` 的空成员资格拒绝套到这个历史例外上。
- 有其他租户成员资格的 admin 在子资源上仍只看成员集合，不因本例外跨租户。
- 非 admin 的空 `tenantIds` 与跨租户仍按不可见对象 404，正文与不存在一致，不返回 decisionId。
- 列表查询仍用成员集合做 SQL 过滤。空数组成员看不到其他租户的行。

回归：

- `skill-manifest.test.mjs`：admin `tenantIds: []` 读清单仍 200；editor `tenantIds: []` 仍 404。
- `m1-r1-manifest-lifecycle-pdp.test.mjs`：admin 空租户读清单 200，Decision 与审计的 `tenant_id` 都是对象租户；
  operator 空租户与跨租户仍 404。
- `m1-r1-tenant-subresource.test.mjs`：admin 空租户读草稿 200，Decision 与审计同记对象租户；
  operator 空租户、跨租户、以及只属于其他租户的 admin 仍 404。

### 验证（本机实测）

- Windows Node v24.19.0：`node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` exit 0。
- Windows Node v24.19.0：`node --import tsx --test test/skill-manifest.test.mjs`：
  tests 28 / pass 28 / fail 0 / skipped 0。
- SUSE c1test、ext4、Node v24.19.0、`LANG=en_US.UTF-8`：同一 `tsc --noEmit` exit 0。
  `node --import tsx --test --test-concurrency=1` 跑
  `m1-r1-manifest-lifecycle-pdp.test.mjs`、`m1-r1-tenant-subresource.test.mjs`、
  `asset-v2-lifecycle.test.mjs`、`asset-v2-permission.test.mjs`：
  tests 46 / pass 46 / fail 0 / skipped 0。
  其中两条新回归（admin 空租户放行，非 admin 空租户/跨租户仍 404）都通过。
- 未合并、未改 base、未 force-push、未接 `GET /lifecycle` PDP、未切 PEP/MARKET。

## 未覆盖项 / 边界

- 本切片完成 ≠ M1 通过；R1-05、ACX-B-M1、M2 仍按各自依赖。
- 不改 R1-04 的消费/重放/再批准语义；不改 `package_release` 独立 approve。
- 不新增 grant / revocationEpoch；不改 `GAPC-P0-05` Decision 形状。
- `AUTH_DISABLED=true` 的开发模式不伪造 PDP Decision，成功审计仍可能回退本地标识；生产配置禁止该模式。
- Manifest 的 `GET /api/v1/releases/:releaseId/evaluation` 仍使用既有 `requireReleaseManagementAccess`，
  不在本卡四个路由范围内，未接 PDP。
- 跨租户生命周期保留既有 AssetPermission 语义：返回 404 `ASSET_NOT_FOUND`，与不存在版本（首次读取即 404
  `ASSET_VERSION_NOT_FOUND`）正文不同；两者都不返回 decisionId。本卡未把版本不存在与资产不可见合并为同一正文。
- 生产库、真实 QMS/ERP、真实企业 CA、真实 RAGFlow、B-1 新 24h 观测均未执行；GitHub self-hosted regression
  以 PR 实际 run 为准（若再次 0 步骤则记为 NOT RUN，不写成代码通过）。

## 回滚

- 代码回滚：普通 revert 本提交；Action 注册表条目与快照、架构引用计数一并回退。不得把默认拒绝改成默认允许。
- 运行态回滚：停止调用新 Action 或从策略中收回 allow 即可恢复默认拒绝；不改写历史 Decision/审计、不删除已写事件。
- 误拒合法流量时向前修复策略/AssetPermission，或用普通 revert 撤回本提交；不 force-push / rebase 已推历史。
- 本卡不涉及生产配置、数据库迁移或 B-1 观测，回滚不影响生产数据。

## 改动文件

- `.tasks/review/EAAGP-003/action-registry.json`（登记 5 个 Action + `v2Changes` 说明）
- `.tasks/review/EAAGP-001/architecture-design-package.md`（C-7 引用块计数同步）
- `governance/src/action-registry.data.ts`（脚本生成）
- `governance/src/assets/release-manifest-authz.ts`（新增：Manifest canonical Action + PDP + 审计边界）
- `governance/src/assets/subresource-boundary.ts`（`requestedTenant` / `requireHuman` / `auditSuccess`；
  拒绝不再丢失 AssetPermission `details`）
- `governance/src/asset-production.ts`（四个 Manifest 路由接 PDP；`RELEASE_MANIFEST_ACTIONS`）
- `governance/src/asset-lifecycle.ts`（lifecycle POST 接 PDP；事件审计带真实 decisionId；审批失败拒绝审计配对）
- `governance/test/m1-r1-manifest-lifecycle-pdp.test.mjs`（新增 6 个用例）
- `governance/test/skill-manifest.test.mjs`、`asset-v2-lifecycle.test.mjs`、`asset-v2-permission.test.mjs`、
  `sec-approval-asset-consumption.test.mjs`、`rs3-static-guard.test.mjs`（适配新 PDP 门与注册表基线）
- `.tasks/in-progress/GAPA-R1-03-MANIFEST-LIFECYCLE/delivery.md`（本记录）
