# GAPC-P0-05.IMPL 实现证据（B 线，2026-12-23）

- 任务：`GAPC-P0-05.IMPL`（Decision 输入含 `grant_id` + 当前 `revocation_epoch`；撤权后新 DENY、旧 ALLOW 不重放；Decision 可查询/审计；Grant 权威读取；供 P0-06/P0-07/ACX-B-M3）
- 分支：`feat/p0-05-impl-20261223`；基于主线 `feat/eaagp001-ontology-skill` @ `b5e3d52`
- PR：**#143** — https://github.com/damutour0-spec/deepseek-harness/pull/143（commit `6c3b955`，rebase 到主线 `99c6147`；不 force、不推主线）
- 工作树：`E:\work\deepseek harness\.wt-p0-05-impl`（独立 worktree；因 `.tmp` 继承 ACL 使 embedded-postgres `initdb` 无法创建数据目录，从 `.tmp/worktrees/p0-05-impl` 迁到仓库根下；分支与提交不变）
- 契约：`docs/contracts/gapc-p0-05-decision-grant-authority.md`
- 状态：**实现与定向/回归测试完成，待 PR 复核**；不部署、不碰生产；`AUTHZ_PEP_MODE`/`MARKET_*`/`RUNTIME_IDENTITY_MODE` 未改；不构成生产准入、不构成 M3 门禁 PASS
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；embedded-postgres `PostgreSQL 18.4`（动态端口、独立数据目录）；真实迁移 `governance/db/migrations.mjs` 全量应用（最新登记 v80）。

## 1. 交付内容

### 1.1 新增

| 文件 | 作用 |
|---|---|
| `governance/src/grant-authority.ts` | Grant 单一权威读取（只读 SELECT）、快照/摘要、Grant 判定、`GRANT_DENY_POLICY_CATALOG`（`pol.grant.*`）、P0-06 字段映射、Decision 证据查询 helper |
| `governance/src/decision-policy-snapshot.ts` | ActionRegistry / PolicySnapshot 只读快照（复用 TD-02 `bPolicySnapshot`/`actionRegistry` 形状）+ Grant 策略目录 |
| `governance/test/gapc-p0-05-fixture.mjs` | 可复用夹具（Grant 行、C 撤权结果模拟、runtimeActor 投影、策略行） |
| `governance/test/gapc-p0-05-grant-authority.test.mjs` | fake DB 单测（17 例） |
| `governance/test/gapc-p0-05-grant-decisions-db.test.mjs` | embedded-postgres + 全量迁移真实库测试（6 例） |
| `docs/contracts/gapc-p0-05-decision-grant-authority.md` | 六项接口契约（Decision 落点/查询、Grant 读取、grantSnapshot、PolicySnapshot、夹具、窗口/回滚） |
| 本文件 | 证据与未覆盖 |

### 1.2 修改（B 线）

| 文件 | 变化 |
|---|---|
| `governance/src/pdp.ts` | `EvaluateInput.grantId`；每次受保护调用读权威 Grant 行（`readAuthoritativeGrant`）并在缓存前判定；失效 → 新 DENY（`GRANT_*` + `pol.grant.*`）；`AuthzDecision` 增加 `policyId`/`grantId`/`revocationEpoch`/`grantStatus`/`grantRevision`；`resourceDigest` 含 Grant 引用；缓存 lookup/store 带 Grant 维度 |
| `governance/src/decision-cache.ts` | 键版本 `decision-cache-v2`；键含租户/grant/epoch/状态/revision/期限/action/digest/策略摘要+版本；`observeGrant` / `invalidateGrant` / `grantEpochObserved`；shadow 委托 |
| `governance/src/pep.ts` | `evaluateRoutePep({grantId})` 与 `registerRoutePep({grantIdOf})`；`environment` 增 Grant/Policy 字段；带 Grant 的 enforce DENY 先落 `authorization_decisions` 再拒绝（非 Grant 路由行为不变） |
| `governance/src/tools/tool-invocation.ts` | `evaluateToolDecision({grantId})` 透传；Decision 结果/Decision 记录增 Grant/Policy 字段；内容寻址 id 带 grant+epoch |
| `governance/src/integrations/erp-decisions.ts` | 工具门/写门 Grant 透传；`environment` 可查询字段；内容寻址 id 带 grant+epoch |
| `governance/src/integrations/erp-mcp-server.ts` | 从 `context.grantId`/`runtimeActor.grantId` 取 Grant；透传 authorizer；Decision 记录与拒绝详情带 Grant/Policy |
| `governance/src/integrations/erp-mcp-http.ts` | 传输层从已验证 RIT 会话绑定派生 `grantId` 传给 MCP server |
| `governance/src/integrations/erp-write.ts` / `erp-types.ts` | 写门 Grant 透传（`runtimeActor.grantId`）；写决策结果增 Grant/Policy 字段 |
| `governance/src/integrations/qms-mcp-server.ts` / `qms-mcp-http.ts` | 会话上下文带 `grantId`（签名 Manifest）；工具门透传；Decision 记录/拒绝详情带 Grant/Policy |
| `governance/src/delivery/runtime-resolve.ts` | PDP 输入带 `grantId`；Decision 环境补顶层 `revocationEpoch`/`grantStatus`/`grantRevision`/`policyId`（既有 Grant 预检保留） |
| `governance/src/delivery/session-authz-decision.ts` | E-01 决策证据补 Grant 当前 epoch/状态/revision 与 Grant 策略 ID（只读 best-effort；`session-api.ts` 未改） |
| `governance/src/context/context-access.ts` | PDP 输入带 `grantId`；预检/PDP 的 Decision 环境补顶层 Grant/Policy 字段（既有 reason/HTTP 码不变） |
| `governance/test/p1-16-qms-mcp-http.test.mjs` | fake DB 补 `market_grant` 权威行（与 manifest `grantId` 同源） |
| `governance/test/p1-tool-asset-v2.test.mjs` | 真实库补 `market_grant` 收据行（`grant.qms.1`，工具门读取权威行所需） |

**未改**（边界核对）：`governance/src/market/grant.ts`、`governance/src/fleet-v1.ts`、`governance/src/delivery/session-api.ts`、`governance/src/task-definition.ts`、`governance/db/migrations.mjs`、任何迁移 SQL、`AUTHZ_PEP_MODE`/`MARKET_*`/生产配置；**无新增迁移**（v81/v82 仍留给 P0-06；v80 仍最新）。

### 1.3 六项接口落地

1. **Decision 落点+查询**：`authorization_decisions.environment` 顶层 `grantId`/`revocationEpoch`/`grantStatus`/`grantRevision`/`policyId`（+既有 `pdpDecisionId`）；无新列、无迁移；查询 SQL 示例与 `queryGrantDecisionEvidence` 见契约 §2–§3；使用既有 `idx_authorization_decisions_tenant (tenant_id, decided_at)` 与 `idx_authz_decisions_env_session`。
2. **Grant 权威读取**：`readAuthoritativeGrant(db, {grantId, tenantId, now?})`（只读 SELECT，按 `(grant_id, tenant_id)` 隔离；跨租户/不存在返回 null；DB 错误上抛）；`projectAuthoritativeGrant`、`evaluateGrantAuthority`。
3. **grantSnapshot**：`GrantAuthoritySnapshot` 覆盖 `grant_id/status/effectiveStatus/revocation_epoch/release_id/release_content_digest/tenant_id/subject_type/subject(subjectDigest)/allowedCapabilities/capabilityRefs/capabilityDigest/revision/effectiveAt/expiresAt`；`P06_GRANT_SNAPSHOT_FIELD_MAP` 给出 P0-06 snake→camel 映射；稳定 `digest`；parity 测试对齐 C `effectiveGrantStatus`/`canonicalCapabilities`。
4. **ActionRegistry/PolicySnapshot**：`loadDecisionPolicySnapshot(db)` 的 `bPolicySnapshot`/`actionRegistry` 与 TD-02 `buildPolicySnapshot` 输出 `deepEqual`（单测 + 真实库）；`grantPolicies` 暴露 `pol.grant.*` 目录；`snapshotRole=READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION`。
5. **撤权/旧 ALLOW 夹具**：`governance/test/gapc-p0-05-fixture.mjs` + 两套测试（见 §2）；真实库测试覆盖 ACTIVE→PERMIT(epoch=1) → C 撤权(epoch=2) → 同一 requestId 新 DENY、Adapter 未执行、旧 ALLOW 行不改、新旧 epoch 均可按 environment 路径查询。
6. **PR/窗口**：PR 开出即同步 A/C；预计 1–2 工作日；回滚见契约 §10/本文件 §5。

## 2. 实际执行的测试与结果

### 2.1 构建

| 命令 | 结果 |
|---|---|
| `cd governance && npm run build`（`tsc -p tsconfig.json && node scripts/copy-erp-assets.mjs`） | **PASS**（tsc 0 错；复制 2 个 ERP asset） |

### 2.2 新增定向测试

| 命令（`cd governance`） | 结果 |
|---|---|
| `node --import tsx --test test/gapc-p0-05-grant-authority.test.mjs` | **17/17 PASS**（~0.5s） |
| `node --import tsx --test test/gapc-p0-05-grant-decisions-db.test.mjs` | **6/6 PASS**（embedded-postgres 18.4 + 全量迁移；约 20–62s，随 PG 初始化/冷缓存变化） |

新增测试覆盖点（摘要）：

- Grant 读取：SQL 仅 `SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2`；租户隔离/不存在→null；DB 错误上抛；真实库读取不改 `market_grant` 行（status/epoch/revision/updated_at 前后一致）；ACTIVE+过期→`effectiveStatus=EXPIRED`；`P06_GRANT_SNAPSHOT_FIELD_MAP` 逐项可解析；摘要跨读取时刻稳定。
- Grant 判定：ACTIVE/过期/REVOKED/撤销时间/非 ACTIVE/未生效/不存在/跨租户/无租户 → 对应 `GRANT_*` + `pol.grant.*`。
- Decision：ACTIVE → PERMIT 带 `policyId`（`policy:<id>`）+ `grantId` + `revocationEpoch` + `grantStatus` + `grantRevision` + `policyVersion`/`policyDigest`/`decisionId`；失效 → 新 DENY 同样带全字段；失效判定先于策略匹配/缓存。
- 缓存：键对 tenant/grant/epoch/status/revision/grant tenant/action/requestHash/policyDigest/policyVersion 任一变化均改变；旧 ALLOW 在撤权（epoch+1）后不命中、旧条目被 `observeGrant` 丢弃；**过期但 epoch 不变**也不命中；PDP/Grant 不可达时抛出，不返回缓存旧 ALLOW；`observeGrant` 同/更小 epoch 不清、更大 epoch 清该 grant；`invalidateGrant` 精确清理。
- 工具门/Route PEP：`evaluateToolDecision` 透传 Grant；Route PEP 经 `grantIdOf` 注入 Grant 后，撤权 DENY 落 `authorization_decisions`（`environment.grantId`/`revocationEpoch`/`policyId`/`enforced`）且 handler 不执行；拒绝审计 `dataScope` 带 `policyId`/`grantId`/`revocationEpoch`/`decisionId`。
- 策略快照：`loadDecisionPolicySnapshot` 的 `bPolicySnapshot`/`actionRegistry` 与 TD-02 `buildPolicySnapshot` 输出 `deepEqual`（fake DB 单测 + 真实库）。
- 真实库：ERP MCP 工具门（真实 PDP + 真实 `market_grant`/`authorization_decisions`/`erp_audit_event`）：
  - ACTIVE（epoch=1）→ PERMIT；`environment` 顶层 Grant/Policy 字段齐全；`queryGrantDecisionEvidence` 按 epoch=1 命中；
  - 撤权（`revokeGrantFixture`：`status=REVOKED`、`revocation_epoch+1`、`revision+1`）→ 同一 requestId 下一次调用得到**新 DENY `GRANT_REVOKED`**（`pol.grant.revoked.stop`、epoch=2、新 `pdpDecisionId`），Adapter 调用次数不变（未执行）、ERP 业务审计行数不变；旧 ALLOW 证据行保持原 id/epoch=1；新旧 epoch 查询分别返回 PERMIT/DENY，不带 epoch 返回两条；
  - 过期（status=ACTIVE 但 `expires_at` 已过）→ DENY `GRANT_EXPIRED`（epoch=4，`pol.grant.expired.stop`）；DRAFT → `GRANT_NOT_ACTIVE`；不存在/跨租户 → `GRANT_NOT_FOUND`；均不触达 Adapter；
  - Grant 存储不可达（仅 `market_grant` 读取失败）→ `ERP_AUTHORIZATION_UNAVAILABLE`、reasonCode `AUTHORIZATION_UNAVAILABLE`、Adapter 0 调用、ERP 业务审计不变、落 DENY 证据（`grantId` 保留、epoch 为 null 不伪造、`policyId` null）；
  - 真实库上 TD-02 快照 parity；无新增迁移（v80 仍在、v81/v82 未占）。

### 2.3 必要回归（定向文件）

> 这些是与本次改动直接相关的既有测试文件；结果均为实际运行。

| 命令（`cd governance`，`node --import tsx --test ...`） | 结果 |
|---|---|
| `test/decision-cache.test.mjs test/route-pep.test.mjs` | **28/28 PASS** |
| `test/p07-erp-tool-policy.test.mjs test/p07-erp-mcp-transport.test.mjs test/p17-rit-pep.test.mjs` | **38/38 PASS** |
| `test/p07-erp-mcp-decisions-db.test.mjs` | **8/8 PASS**（embedded PG） |
| `test/p1-16-qms-mcp-http.test.mjs` | **19/19 PASS**（fake DB + RIT 路径） |
| `test/p1-tool-asset-v2.test.mjs` | **11/11 PASS**（embedded PG） |
| `test/p1-runtime-resolve.test.mjs test/p1-context-provider.test.mjs test/session-authz-decision.test.mjs` | **58/58 PASS**（embedded PG） |
| `test/p1-manifest-knowledge-context.test.mjs test/p1-10-manifest-wiring.test.mjs test/lease-authz.test.mjs test/c1-ac7-negative-matrix.test.mjs test/p1-7b-bearer-rit.test.mjs test/session-observability.test.mjs test/b-1-node-session-discovery.test.mjs` | **107/107 PASS**（embedded PG 混合，约 101s） |

### 2.4 完整门禁（如实标注）

| 命令 | 结果 |
|---|---|
| `cd governance && npm test`（全部 225 个 `test/*.test.mjs`；默认并发） | **未完整通过：环境导致的失败已隔离复核通过，完整全量未重跑（NOT COMPLETE / environment-blocked）** — 详见下方备注 |
| `npm run test:core`（根：governance build/test + dsh-version + node-agent + runtime + mtls + console build/lint） | **NOT RUN** |
| `npm run test:ui`（浏览器专项） | **NOT RUN** |
| `npm run test:runtime` / `test:mtls` | **NOT RUN**（本次无运行时/节点/mTLS 代码变更） |
| 真实 RIT + 真实 DB 的 HTTP 端到端（ERP/QMS `tools/call` → 撤权 → 新 DENY） | **NOT RUN**（ACX-B-M3 / LAB；本卡不是生产验收） |
| `delivery/session-api.ts` 消费 Decision 终止会话/释放租约 | **NOT RUN / 未实现**（P0-07 B 侧） |
| C `grant.ts` 撤权事务实际改写 / RUN `DRAINING` / Assignment 快照 | **NOT RUN**（C / RUN 域；P0-06/P0-07） |
| 生产部署 / 受控窗口 / `AUTHZ_PEP_MODE=enforce` 切换 | **未做**（本卡不部署、不改开关） |

> 完整 `npm test` 备注（2026-12-23）：
> - 在默认并发（本机 18+ 个 embedded-postgres 实例同时初始化/迁移）下，全量运行进行了约 35 分钟；日志显示 13 条失败，集中在 4 个既有测试文件：`acx-a-rel-02-five-failures.test.mjs`（`before` 300s 超时）、`acx-a-type-ontology-verify.test.mjs`（180s 超时）、`ac-get-lifecycle-pdp.test.mjs`（180s 超时）、`acx-a-type-knowledge-reference-closure.test.mjs`（`%TEMP%` 下 `initdb` 权限拒绝）。失败均为既有测试的 setup/初始化超时或临时目录 ACL 问题，不是断言差异；当时未完成的全量运行已中止，未作为通过依据。
> - 将 `TMP`/`TEMP` 指向本工作树内目录、以 `--test-concurrency=1` 顺序重跑上述 4 个文件：**19/19 PASS**（`acx-a-rel-02` 25s、`ontology-verify` 21s、`ac-get-lifecycle-pdp` 21s、`knowledge-reference-closure` 20s）。
> - 因此本卡**不声称** `npm test` 全量通过；只声称：新增定向 23/23、已列明的定向回归 269/269（见 §2.3 各表；与隔离重跑的 19 例有文件重叠，不重复计入结论）、上述全量失败文件隔离重跑 19/19，以及 `npm run build` 通过。完整 `npm test` 的干净环境重跑留给 CI/集成窗口（NOT RUN / environment-blocked）。
> - 测试运行曾在工作树改写 `.tasks/in-progress/ITEM111/run-evidence.json`、`.tasks/in-progress/ITEM165/run-evidence.json`（既有测试副作用）；已回退，不进入本 PR。
> - 最终 `context-access.ts` 微调（顶层 `grantId` 取实际读取到的 Grant 行）后，以 `TMP`/`TEMP` 在工作树内、`--test-concurrency=1` 复跑 `p1-context-provider` + `p1-runtime-resolve` + `p1-manifest-knowledge-context` + `p1-10-manifest-wiring`：**78/78 PASS**（约 93s）。

## 3. 环境/夹具真实性声明

- embedded-postgres 测试使用本机 PostgreSQL 18.4（动态端口、独立目录、全量真实迁移），**不是**生产库；数据/时间为本地观测，不是生产 SLA。
- ERP MCP 工具门测试的 `runtimeActor` 是服务端 RIT 会话字段的进程内投影夹具（`runtimeActorForGrant`），**不是**真实 RIT 签名；ERP Adapter 为 mock fixture（`adapterMode='mock'`），**不是**真实 ERP 验收。
- 撤权由 `revokeGrantFixture` 在测试库执行 SQL 模拟 C 事务结果；B 代码不写 `market_grant`；不触达 `market_session`/`market_lease`/`task_run`。
- `GAPC_P0_05_PG_URL` 未设置；测试使用 embedded-postgres。`GAPC_P0_05_PGDATA_DIR` 可覆盖数据目录（本卡未用）。

## 4. 风险 / 未覆盖（保留）

1. **无 Grant 上下文的 legacy 路径保持原行为**：只有当服务端能派生 `grantId`（RIT 会话/Manifest、工具门 runtimeActor、路由 `grantIdOf`）时，PDP 才读取权威 Grant 行并强制失效判定。既有 worker/stdio/无会话工具门（无 grantId）仍按策略判定；**P0-06/LEASE-M3 负责把「会话绑定 + grant 快照非空」变成运行前置**，否则撤权不会作用于这些 legacy 调用。该边界在契约 §2.4 明示。
2. **`session-api.ts` 未改**：E-02/E-03 已有权威 Grant 预检（`grantSnapshotForSession`）；E-01 决策证据补 epoch 为 best-effort；P0-07 的 Decision 消费/会话终止/租约释放未实现，留待 P0-07 B 侧。
3. **`context-access.ts` 预检 DENY 的 `policyVersion` 仍为 `'precheck'`**（既有行为），P0-05 只补 `environment` 顶层 Grant/Policy 字段与 `policyId`；未重构其预检为 PDP 快照。
4. **无 grant 专用表达式索引**：按 environment + 既有 `(tenant_id, decided_at)`/`(environment->>'sessionId')` 检索；大租户下按 grant 过滤仍需在租户/时间窗内扫描。若后续列入 SLO，可另立 v83 `((environment->>'grantId'))` 索引（本卡不占 v83；需与 A/C 对齐后登记）。
5. **`registerRoutePep` 默认不注入 `grantIdOf`**：带 Grant 的 route 调用由 P0-07/调用方注入；默认路由行为不变。
6. **`pol.grant.*` 的消费语义**：`STOP_SESSION_AND_REVOKE_LEASE` 仅为 B 声明的建议；P0-07 消费方按 Decision 引用执行终止/释放/收尾（B 不写 session/lease/task_run）。
7. **真实 RIT HTTP 端到端未在真实 DB 上跑**（NOT RUN）；已用 fake DB RIT 测试（p1-16 RIT 路径）+ 真实 DB 工具门（直调 server，runtimeActor 夹具）分别覆盖两半；组合链由 ACX-B-M3/LAB 验收。
8. **`context-access`/`runtime-resolve` 新证据字段**未被既有测试逐字段断言（既有回归通过；其 Decision 行中的新顶层字段在实现中已写入）；未新增针对它们的断言，如实保留。

## 5. 回滚

- 本卡无新迁移、无开关变更、无生产部署；回退即 revert 本 PR（Grant 证据字段/缓存键/工具门接线回退到 `b5e3d52` 行为）。旧 `authorization_decisions` 行（含 `environment.grantId`/`revocationEpoch`）保留，不删除。
- 若 C 侧旧级联已按 P0-07 移除：按 AC-M3 §2.4 / §4.1 B8 与 GAPC-P0-05 回滚要求，**关闭 P0-05 必须与 P0-07 整段一起退回**，全程失败关闭：停止新的受保护执行，在途 TaskRun 在下一次受保护调用处停下，审计保留；PDP 不可达不得执行；不得恢复「没有 Decision 的放行」；不 DROP、不改写历史 TaskRun/Release/Digest、不 force-push。
- 回滚后不得声称 Grant 证据/授权门仍生效。

## 6. 待 A/C 确认（不阻断本 PR 复核）

1. P0-07 消费方引用「Decision ID」的口径（`authorization_decisions.id` vs `environment.pdpDecisionId`）——两者都已保留/可查；建议以证据行 `id` 为主、`pdpDecisionId` 关联 PDP 签发。
2. `pol.grant.*` 的 `consumerGuidance` 是否与 P0-07 终止策略一致。
3. P0-06 合入后是否需要 v83 表达式索引（按查询量评估）。
