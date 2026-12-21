# RS-4 闭包与许可分离交付证据（2026-12-21）

- 角色：EAAGP B 线 Developer Agent（Owner 指示按顺序推进）
- 日期：2026-12-21（Asia/Shanghai）
- 主线基线：`feat/eaagp001-ontology-skill` @ `f7a495375c1ef03bfb11efee254ee7cf2b36f371`（fetch 后与 `origin/feat/eaagp001-ontology-skill` 一致）
- 实施分支：`feat/rs-4-closure-permission-20261221`（独立 worktree `.tmp/worktrees/rs-4-closure-permission-20261221`）
- 实现提交：`4d11f815dc5b59f8c660f9461993f07017fbef24`（主实现）、`6e1f659d808dc777b3a893f099ba89099e557513`（成功审计与真实 consume Decision 配对）、`63c1bbc`（`aclDecision` 投影负向断言）
- 文档提交：本文件所在提交（见 PR / `git log`；不 force）
- PR：[#132](https://github.com/damutour0-spec/deepseek-harness/pull/132)（base `feat/eaagp001-ontology-skill`）
- 状态：**IMPLEMENTED，本地相关测试 PASS；不是 VERIFIED，不是 ACCEPTED，不是生产准入。未部署、未改生产、未改任何开关。**
- Requirement / 设计输入：RS-4（U-08、C-9、C-10）。依据 `.tasks/in-progress/REBASE-SLICES-PLAN/slices-plan.md` §RS-4、`.tasks/review/EAAGP-001/implementation-slices.md` §15.3（U-08／C-9／C-10）、`.tasks/review/EAAGP-002/s0-c06-ast-closure.md` §2.2／§2.3／§2.4。

## 0. 结论

`resolveRoleClosure` 现在只解析依赖闭包、计算摘要并持久化快照，**不再签发本地授权决定**。消费许可只由 SEC PEP/PDP 对 `ast.version.consume` 逐根版本求值：服务端从认证上下文派生 12 字段 Principal，真实 Decision 写入 `authorization_decisions`；PDP DENY → 403 `CONSUME_DENIED`（带真实 `decisionId`），PDP 不可用 → 503 `AUTHORIZATION_UNAVAILABLE`，均不写闭包快照。

请求体中的 5 字段 Principal 投影（`principal`／`principalSummary`／扁平身份字段）、`aclDecision`／`decisionSummary`／`decisionId`、以及缺 `obligations` 等必填字段的 Decision 对象，在进入 PEP/PDP 之前被 403/400 拒收，不产生 `authorization_decisions` 或快照。跨租户 consume 由 PEP 租户绑定按 H-SEC-02 拒绝，不把跨租户 root 送进 PDP。

002 仍只调用现有 `POST /api/v1/asset-versions/batch-consume-check`；无新路由、新动作、新表或 migration。未改 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/*`。

## 1. 前置门核实（开工前，只读）

| 门 | 核实结果 | 证据 |
|---|---|---|
| integration 已合入主线 | **是**。`integration/eaagp-20261207`（`e2dd581`）经 merge commit `e712b02837355dcc40285cbb1c064b5413da128f` 合入主线；`git merge-base --is-ancestor e712b02837355dcc40285cbb1c064b5413da128f HEAD` 为真。 | `git log -1 e712b02`；`docs/ops/integration-acceptance-20261210.md` §1／§4 |
| B-1 已收口 | **是**。B 线状态记录：B-1 已部署；24h PASS（5,762/5,777 PERMIT、legacy 0、5xx 0）；AC7 `CLOSED WITH ACCEPTED GAPS`、AC8 `CLOSED`。未重做 `mkt.session.read` 路由。 | `docs/ops/handoff-to-ac-manager-20261214.md` §1；`docs/ops/handoff-to-ac-manager-20261211.md` |
| 当前 `pdp.ts`／`route-security.ts`／`role-closure-service.ts` | 已在 `f7a4953` 核对。`pdp.ts` 保留 B-1 的 node 主体匹配；`route-security.ts` 保留 U-11 `run.task.*` 与 B-1 `mkt.session.node.list`；`role-closure-service.ts` 仍在使用本地 `localDecision`／`asset-local-scope-guard-v1` 签发 consume/read 许可。 | `git show f7a4953:governance/src/dependencies/role-closure-service.ts`；`git show f7a4953:governance/src/pdp.ts` |
| 调用点 | `governance/src/dependencies/routes.ts` 仅把 `POST /api/v1/asset-versions/batch-consume-check` 接到 `resolveRoleClosure`；生产代码中无第二调用点。`governance/src/role-definitions.ts` 明确不调用它。 | grep 结果见 §5 |

## 2. 范围与不变项

**已做（仅本片）：**

- `governance/src/dependencies/role-closure-service.ts`：移除本地 `localDecision`／`decisionIdOf` 与本地 consume/read 许可；改为调用新的闭包 PEP；`parseRequest` 先拒收 caller 自报身份与 Decision 投影；`consumeDecisions`／`aclDecisions` 只来自真实 PDP Decision；审计 payload 追加 `consumeDecisionIds`。
- `governance/src/dependencies/role-closure-pep.ts`（新增）：闭包消费 PEP 输入边界、12 字段 Principal/Decision 校验、逐根 `ast.version.consume` PDP 求值、`authorization_decisions` 落库、PEP 租户绑定与失败投影。
- `governance/test/asset-role-closure.test.mjs`：原有成功/失败用例更新为带真实 policy 夹具；新增 3 条真实 DB 负向用例（PEP/PDP 拒绝、自报 5 字段 Principal、伪造 decisionId/Decision 投影/缺 obligations）。
- `governance/test/rs4-closure-pep-guards.test.mjs`（新增）：纯单测覆盖 5 字段 Principal、`aclDecision`/`decisionSummary`/伪造 `decisionId`/缺 `obligations` 不进入 PEP、跨租户/租户 scope、PDP 不完整 Decision 与 PDP 不可用 fail-closed。

**明确未做（遵守禁止范围）：**

- 不新建闭包表、不改 migration；继续复用 `dependency_closures`。
- 不改 `share_grant` 写入点（`assets/share-grant-service.ts` 未动）。
- 不做 U-09 主键切换；不改 `role_assignment` 读取。
- 不重做 B-1 的 `mkt.session.read` 路由；不改 `delivery/session-api.ts`。
- 不改 `pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、`pep.ts`；不改 `AUTHZ_PEP_MODE`／`AUTH_DISABLED`／`RUNTIME_IDENTITY_MODE` 等开关；不碰 node-agent、部署或生产。
- 不改 `action-registry.json`／`action-registry.data.ts`；`ast.version.consume` 已登记且 active。
- 不新增 002 调用方；002 仍只调用现有 `POST /api/v1/asset-versions/batch-consume-check`。

## 3. 实现说明

### 3.1 闭包解析与许可分离

`role-closure-service.ts` 的 `resolveRoleClosure` 处理顺序：

1. 认证（`requireAuthentication`）→ `parseRequest`（先在 PEP 之前拒收 caller 自报身份/Decision 投影）。
2. 资产租户 scope 由 `assetTenantScope` 从认证上下文派生；`selectedTenantOf` 得到选中租户。
3. `deriveClosureConsumePrincipal` 用 `buildPrincipal(req.auth, { requestedTenantId })` 派生 **12 字段 Principal**（`schemaVersion`、`kind`、`subjectId`、`tenantIds`、`selectedTenantId`、`roles`、`attributes`、`statusVersion`、`membershipVersion`、`roleVersion`、`authn`、`runtimeBinding`）。
4. `walkClosure` 只做依赖闭包/可见性/环/预算解析；节点生命周期、评估证据、兼容性、知识快照校验沿用既有逻辑。
5. `authorizeClosureConsume` 对每个根版本执行 `ast.version.consume`：
   - 先做 PEP 租户绑定：`ownerTenantId` 必须在服务端派生的有效租户 `scopeTenants` 内；跨租户直接 403 `CONSUME_DENIED`（`details.reasonCode=CROSS_TENANT_CONSUME_NOT_SHAREABLE`、`source=pep-tenant-binding`），不调用 PDP、不写 Decision。
   - 同租户：`evaluateDecision`（`action=ast.version.consume`、`resource=asset-version:<versionId>`、`selectedTenantId=scope=ownerTenantId`、`requestHash` 覆盖服务端业务输入）→ 校验 12 字段 Decision（含 `obligations` 全部必填子字段）→ 通过 `recordRouteDecision` 写 `authorization_decisions`（`environment.routeId=asset.closure.consume`）。
   - PDP DENY：403 `CONSUME_DENIED`，带真实 `decisionId`／`reasonCode`／`policyVersion`／`policyDigest`；PDP 不可用或返回不完整 Decision：503 `AUTHORIZATION_UNAVAILABLE`；均不写快照、不返回部分许可。
6. 用真实 Decision 投影 `consumeDecisions`（`versionId`、`effect`、`decisionId`、`policyVersion`、`policyDigest`、`reasonCode`）与 `aclDecisions`（`versionId`、`action`、`effect`、`reasonCode`、`decisionId`），再计算 `dependencyDigest`／`closureDigest`／`closureSnapshotId` 并持久化快照。
7. 成功审计 payload 追加 `consumeDecisionIds`；`auditSuccess` 现在支持可选 `decisionId`/`policyVersion`/`policyDigest`，闭包成功审计取首条真实 consume Decision（不再落 `dec_local_none` 或本地 guard `policyVersion`）；响应仍为原 `role-closure-response-v1` 形状。

**本地许可已彻底移除：** `localDecision`、`decisionIdOf`、`asset-local-scope-guard-v1`、`OWNER_SAME_TENANT`、`EXPLICIT_SHARE_GRANT_READ` 不再出现在 `role-closure-service.ts` 的非注释代码或响应中；`aclDecisions` 不再携带合成 read 许可。旧的本地 guard 许可只在历史 `dependency_closures` 行中保持可读，不重写。

### 3.2 PEP 输入边界（C-9／C-10）

`role-closure-pep.ts` 的 `rejectCallerSuppliedAuthorizationInput` 在 `parseRequest` 最前执行：

| 请求体内容 | 结果 | 说明 |
|---|---|---|
| `principal`／`principalSummary`／`actor`／`user`／`subject`／`approver`／扁平 `kind`/`subjectId`/`tenantIds`/`selectedTenantId` 等 | **403 `PRINCIPAL_OVERRIDE_FORBIDDEN`**（5 字段摘要另标 `projection=true`、`missingFields` 7 项） | 身份只从认证上下文派生；5 字段摘要不是 12 字段 Principal |
| `aclDecision`／`decisionSummary`／`aclDecisions`／`consumeDecisions` | **403 `DECISION_PROJECTION_FORBIDDEN`** | 5 字段投影不是完整 SEC Decision，不能提交给 PEP |
| `decisionId`／`obligations`／`effect`／`policyVersion`／`policyDigest`／`evaluatedAt` 等 | **403 `DECISION_OVERRIDE_FORBIDDEN`** | 调用方不能自报 Decision 字段 |
| `decision: {...}` 缺 `obligations` 等必填 | **400 `DECISION_INPUT_INCOMPLETE`**（`missingFields` 精确列出，如 `obligations`、`obligations.approvalRequired`） | 缺必填的对象不进入 PEP/PDP |
| `decision: {...}` 完整 12 字段 | **403 `DECISION_OVERRIDE_FORBIDDEN`** | 完整 Decision 也只能由 PDP 产生 |
| 合法业务字段（`versionIds`、`knowledgeSnapshotIds`、`consumerContext`、`requestId`、自报闭包 digest 比对字段） | 继续走原 schema 校验 | 自报 digest 只用于 `CLOSURE_MISMATCH` 比对，不覆盖服务端值、不进 PEP |

`assertCompletePrincipal` 校验 12 字段 Principal；5 字段投影 → 403 `PRINCIPAL_PROJECTION_FORBIDDEN`；`selectedTenantId` 不属于 `tenantIds` → 403 `PRINCIPAL_TENANT_SELECTION_INVALID`。`assertCompleteDecision` 校验 12 字段 Decision 与 `obligations` 六个子字段：caller 来源缺字段 → 400；PDP 来源缺字段 → 503 fail-closed 且不落 Decision/快照。

## 4. 负向验收对照

以下均在真实 PostgreSQL（embedded-postgres，全量迁移）上执行；`authorization_decisions`、`dependency_closures` 为实际表行断言。测试文件：`governance/test/asset-role-closure.test.mjs`、`governance/test/rs4-closure-pep-guards.test.mjs`。

| 验收点 | 用例 | 实测结果 |
|---|---|---|
| 无 `ast.version.consume` 时组包失败，且失败来自 PEP 而非解析器本地过滤 | `RS-4 负向：无 ast.version.consume 许可时失败来自 PEP/PDP，不是解析器本地过滤`（`observer` 角色无 policy，根 `asset.rc.a@1.0.0`） | **403 `CONSUME_DENIED`**；`details.source=pdp`、`reasonCode=NO_MATCHING_POLICY`、`failedVersionId=asset.rc.a@1.0.0`；`error.decisionId` 为 `dec_<uuid>` 且 `authorization_decisions` 存在对应 **DENY** 行（`action=ast.version.consume`、`resource=asset-version:asset.rc.a@1.0.0`、`policy_version=pol_*`、`obligations` 非空、`environment.routeId=asset.closure.consume`）；`dependency_closures` 数量不变；无 `asset-local-scope-guard-v1` 行。 |
| 自报 5 字段主体 403 | `RS-4 负向：自报 5 字段 Principal 投影一律 403，不进入 PEP`（`principal`／`principalSummary`／扁平 4 字段三种形态） | 三种均 **403 `PRINCIPAL_OVERRIDE_FORBIDDEN`**；`details.field` 分别为 `principal`／`principalSummary`／`kind`；5 字段对象 `projection=true`、`missingFields.length=7`（含 `roles`、`authn` 等）；`authorization_decisions` 与 `dependency_closures` 数量均不变。 |
| 伪造 `decisionId` | 同上 `RS-4 负向：伪造 decisionId／完整 Decision 403…` 第 1 段 | **403 `DECISION_OVERRIDE_FORBIDDEN`**（`details.field=decisionId`）；无新 Decision／快照。 |
| 把 `aclDecision` 当完整 Decision 提交 | 同上第 2 段 | **403 `DECISION_PROJECTION_FORBIDDEN`**（`details.field=aclDecision`；`missingFields` 含 `schemaVersion`、`obligations`）；无新 Decision／快照。 |
| `decisionSummary` 投影 | 同上第 3 段 | **403 `DECISION_PROJECTION_FORBIDDEN`**（`details.field=decisionSummary`）；无新 Decision／快照。 |
| 完整 12 字段 Decision 自报 | 同上第 4 段 | **403 `DECISION_OVERRIDE_FORBIDDEN`**（`details.field=decision`）；无新 Decision／快照。 |
| 缺 `obligations` 等必填不得进 PEP | 同上第 5 段（`decision` 缺 `obligations`）；以及单测 `RS-4 请求体…`、`RS-4 Decision 完整性…` | HTTP：**400 `DECISION_INPUT_INCOMPLETE`**（`missingFields` 含 `obligations`、`obligations.approvalRequired`）；`authorization_decisions`／`dependency_closures` 均无新增。PDP 返回缺 `obligations` 的 Decision：**503 `AUTHORIZATION_UNAVAILABLE`**，`record` 未被调用（不落 Decision/快照）。5 字段 Principal 传入 PEP 函数：**403 `PRINCIPAL_PROJECTION_FORBIDDEN`**，`evaluate` 未被调用。 |
| 跨租户 consume 失败 | `失败：跨租户根版本 consume 返回 403 CONSUME_DENIED…`、`RS-4 PEP：同租户…` | 他租户 root（持有 `ast.version.read` ShareGrant）：**403 `CONSUME_DENIED`**，`details.reasonCode=CROSS_TENANT_CONSUME_NOT_SHAREABLE`、`source=pep-tenant-binding`、`failedVersionId=asset.rc.x@1.0.0`；不调用 PDP、不写 Decision、不写快照。即使 `operator` 有宽 allow policy 也不放行。多租户成员显式选 `tenant-a` 时消费 `tenant-b` root 同样被 PEP 拒绝。 |
| 租户绑定失败 | 同上（`tenantId: tenant-b` 但认证上下文仅 `tenant-a`） | **403 `TENANT_ACCESS_DENIED`**（`assetTenantScope` 权威成员校验）；无新 Decision／快照。 |
| 同租户正向（真实 PDP Decision） | `成功：精确根版本…`、`成功：两个根…`、`失败：跨租户…` 中 `memberB` 消费自有 `X` | 200；`consumeDecisions[i].decisionId` 在 `authorization_decisions` 有对应 **PERMIT** 行（`subject=u.owner-a`／`u.member-b`、`tenant_id` 为对象租户、`policy_version=pol_*`、`obligations` 非空）；`asset_audit_event` 的 `ROLE_CLOSURE_RESOLVED` 行 `decision_id`/`policy_version`/`policy_digest` 与该真实 Decision 一致；`aclDecisions` 与投影逐字段一致；`dependencyDigest` 可按 snapshot 复算；快照可回查。 |
| 既有失败码不被改坏 | `失败：latest 被拒绝；缺根；自报 digest 不一致；deprecated；硬环；评估无效`、`失败：无验证证据…` | `EXACT_VERSION_REQUIRED`、`CLOSURE_MISSING_TARGET`、`CLOSURE_MISMATCH`、`DEPRECATED_VERSION`、`CLOSURE_CYCLE`、`EVALUATION_INVALID`、`CLOSURE_INCOMPATIBLE` 均保持 422/409/422…；无快照写入。 |

## 5. 代码 diff 与调用点

实现提交：`4d11f81` + `6e1f659` + `63c1bbc`（相对基线 `f7a4953`）

```text
 governance/src/dependencies/role-closure-pep.ts     | 521 +++++++++++++++++++++
 governance/src/dependencies/role-closure-service.ts | 121 +++--
 governance/src/slices/shared.ts                     |   7 +
 governance/test/asset-role-closure.test.mjs         | 263 +++++++++-
 governance/test/rs4-closure-pep-guards.test.mjs     | 396 ++++++++++++++++
 docs/ops/README.md                                  |   6 +
 docs/ops/rs-4-evidence-20261221.md                  | 206 ++++++++
 7 files changed, 1467 insertions(+), 53 deletions(-)
```

调用点核实（基线 `f7a4953`，`grep` 全仓 `batch-consume-check|resolveRoleClosure|role-closure`）：

- `governance/src/dependencies/routes.ts`：`POST /api/v1/asset-versions/batch-consume-check` → `resolveRoleClosure`；`GET /api/v1/asset-closure-snapshots/:id` → `getRoleClosureSnapshot`。
- `governance/src/idempotency.ts`：注释说明该路径走六段键（未改行为）。
- `governance/src/role-definitions.ts`：注释明确不调用 `resolveRoleClosure`、不生成 RolePackage。
- 002 B 阶段生产代码仍没有对 `batch-consume-check` 的调用；mock 夹具在 `governance/test/fixtures/rbr-mock-closure.mjs`，`rbr-closure-contract.test.mjs` 继续通过（未改 mock/契约）。

`governance/src/slices/shared.ts` 仅追加可选 `decisionId`/`policyVersion`/`policyDigest` 透传（缺省行为不变），用于让闭包成功审计引用已落库的真实 consume Decision。

未改 `pdp.ts`、`route-security.ts`、`pep.ts`、`runtime-identity/pep.ts`、`delivery/session-api.ts`、`node-agent/*`、`action-registry*`、数据库 migration。

## 6. 测试与证据

### 6.1 环境

- WSL2 `SUSE-Linux-Enterprise-15-SP6`，ext4 独立工作副本 `/home/c1test/rs4-wg`（Windows 用户名非 ASCII，embedded-postgres 的 `initdb` 在 Windows 路径下不可用；沿用前序切片做法在 WSL 执行，不改服务器）。
- Node `v24.19.0`（`/home/c1test/node24/bin`）；`LANG/LC_ALL=en_US.UTF-8`。
- `embedded-postgres` 使用测试自带 PostgreSQL 18.4 临时实例；全量测试不连接生产库、不触碰 `deploy-*` 容器。
- 工作副本与 `E:\work\deepseek harness\.tmp\worktrees\rs-4-closure-permission-20261221` 同步；除 `node_modules`／`.git` 外复制的测试、夹具、`.tasks` 与 `node-agent` 用于全量尝试。

### 6.2 命令与结果

```sh
# TypeScript
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit --pretty false
# TSC_EXIT=0（0 error）

# RS-4 定向（2 个文件）
node --import tsx --test test/asset-role-closure.test.mjs test/rs4-closure-pep-guards.test.mjs
# tests 16 / pass 16 / fail 0 / skipped 0

# 相关回归（+5 个文件）
node --import tsx --test \
  test/asset-role-closure.test.mjs test/rs4-closure-pep-guards.test.mjs \
  test/rs1-idempotency-route-lock.test.mjs test/rbr-closure-contract.test.mjs \
  test/route-security-registry.test.mjs test/sec-pdp-idempotency.test.mjs test/asset-routes-s1.test.mjs
# tests 78 / pass 78 / fail 0 / skipped 0 / duration_ms 9541.50384
```

### 6.3 全量回归（尝试记录）

`node --import tsx --test test/*.test.mjs` 在 WSL 副本执行；结果见下。**如实记录，不把无关失败写成通过。**

实测（WSL 副本，最终代码，`full-test3.log` 本地保留，未入库）：

```text
node --import tsx --test test/*.test.mjs
ℹ tests 2012
ℹ pass 2005
ℹ fail 1
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 183760.101491
```

唯一失败不在本片改动面，且不引用 `role-closure` 模块：

- `test/gapa-r2-00-app-write.test.mjs`：隔离库用例依赖 `docker run ... postgres:16`，当前 WSL 无可用 Docker daemon（`docker run ... failed: undefined`），父用例失败后子用例被取消；本片未改 `eaagp_app` 角色、迁移或 GAPA-R2-00，该项需在有 Docker 的环境重跑（NOT RUN）。

其余 2005 个用例通过，包含全部闭包、PDP/PEP、幂等、路由安全、资产回归与 `deliv-session-e2`。说明：同一副本的前一次尝试中 `deliv-session-e2` 曾因环境波动失败若干 E2-* 用例，最终重跑通过；以最终结果为准。**本片不把该全量结果写成“全量绿”或 CI 通过；`gapa-r2-00` 的 Docker 环境重跑与独立 QA 仍 NOT RUN。**

### 6.4 未执行 / 未覆盖（NOT RUN）

- GitHub Actions / 远端 CI：**NOT RUN**（本分支未触发或未验证；不写成 CI PASS）。
- 生产部署、生产迁移、生产 DB／Secret、真实节点装载、企业 CA／企微实物：**NOT RUN**；本片不部署、不改生产。
- 浏览器 `test:ui`、node-agent 专项、`deploy/*`：**NOT RUN**（本片未改这些层）。
- `pdp.ts`／`route-security.ts` 的 B-1 差异复核：**本片未改这两个文件**，因此未做它们的新 diff；开工前已只读核对 `f7a4953` 现状。若后续 RS-5 触碰，另做差异复核。
- 只跑过本地 WSL 副本；未做独立 QA 复核，不代签。

## 7. 未覆盖项 / 残余风险

1. **read 类决策未接 PDP**：`ast.version.read`／`ast.dependency.readgraph` 的可见性过滤仍由闭包解析器按既有租户/ShareGrant 逻辑执行（`walkClosure`），不签发本地 Decision，也不写入 `aclDecisions`。因此 `aclDecisions` 现在只包含真实 `ast.version.consume` PDP Decision；不再有合成的 read 许可。这是 RS-4「只把消费许可接 PEP/PDP」的范围边界；若 002 或后续 U-10 要求 read 类 PEP 证据，需要另开切片把 read 过滤改为 PDP 求值并补策略/夹具。当前 `closureFreezeBlockers`（002 mock 契约）不要求 read 条目存在，只要求 `aclDecisions` 中有的都 PERMIT；真实 002 调用方尚未实现，未做端到端验证。
2. **consumption 粒度按根版本**：按 `.tasks/review/EAAGP-002/s0-c06-ast-closure.md` §2.3 第 6 步「对每个根执行 `ast.version.consume`」实现；依赖节点只参与 read 可见性，不逐个做 consume PDP。若 Owner 要求闭包每个节点都做 consume PEP，需要扩展 `targets` 与响应投影（会影响 `consumeDecisions` 语义）。
3. **`aclDecisions` 语义变化**：真实 Decision 的 `decisionId` 是逐请求随机 UUID（PDP 每次签发新证据），`dependencyDigest` 包含 `aclDecisions`，所以同一内容不同请求的 `closureSnapshotId` 会随请求变化（与改动前按 `requestId` 派生的行为方向一致，但不再由 `requestId` 决定）。`Idempotency-Key` 重放仍返回首次响应。依赖旧 `dcs_` 稳定性的调用方需注意；这是把 Decision 纳入摘要的既定契约效果，本片未改摘要算法。
4. **AUTH_DISABLED 开发模式**：沿用既有资产 PEP 适配器口径，`AUTH_DISABLED=true` 时跳过 PDP（`production-config.ts` 禁止生产启用），不伪造 Decision；此路径下 `consumeDecisions`／`aclDecisions` 为空。未新增该模式的 DB 测试。
5. **契约措辞差异**：`role-closure-contract.json` 的 `authority.computation`／`s0-c06` 原文写「请求体自报身份仅作为提示」；RS-4 Owner 指示明确要求自报 5 字段主体 403。本实现按 Owner 指示在入口拒绝（更强），未修改冻结设计文档；建议 Owner/Architect 在契约层追认该收紧（本片记录为待追认项，不自行改写设计基线）。
6. **`ast.version.consume` 策略风险**：测试夹具用 `('operator','asset-version:*','ast.version.consume',NULL,'allow')`；生产策略若过宽（无 `data_scope`、宽角色）会允许同租户更多主体消费，需由 SEC 策略治理负责；PEP 只强制租户绑定与 PDP 结果，不替代策略管理。
7. **PDP 每根一次查询**：最多 200 个根时会有最多 200 次 `evaluateDecision`（每次加载策略快照）；未做批量/缓存优化。RS-4 未要求性能验收；如成为瓶颈另开优化，不在本片引入跨请求 Decision 缓存。
8. **002 生产调用方**：仓内没有 002 对真实 `batch-consume-check` 的生产调用；本片只锁定 001 生产端与契约测试，不宣称 002 端到端验证。

## 8. 回滚

- 回滚单位为 `4d11f81`（实现+测试）与本证据文档提交；普通 `git revert`／关闭 PR 即可，**不 force、不 rebase 已推历史**。
- 本片无 migration、无新表、无生产配置、无开关变更；`dependency_closures` 既有行与历史 `aclDecisions` 保持可读，不重写、不删除。
- 回滚后恢复旧行为即重新回到本地 `asset-local-scope-guard-v1` 消费许可（仅作回滚，不把旧的本地许可当作目标态）。
- 不通过恢复默认允许来「回滚」误拒；误拒合法同租户流量应向前修 `policy`／`scopeTenants` 或 `role-closure-pep.ts` 的租户绑定条件，不改写历史 Decision。

## 9. 变更文件

- `governance/src/dependencies/role-closure-service.ts`
- `governance/src/dependencies/role-closure-pep.ts`（新增）
- `governance/src/slices/shared.ts`（`auditSuccess` 可选 Decision 证据透传）
- `governance/test/asset-role-closure.test.mjs`
- `governance/test/rs4-closure-pep-guards.test.mjs`（新增）
- `docs/ops/rs-4-evidence-20261221.md`（本文件）
- `docs/ops/README.md`（索引登记）
