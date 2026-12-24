# GAPC-P0-07 C 侧：`grant.ts` 撤权只写 C 授权状态 + 移除旧 session/lease/task_run 级联契约

- 状态：**实现与契约同 PR 提交（独立 QA / Owner 批准 / 联合 LAB 复核前不合并）**；PR **#156** — https://github.com/damutour0-spec/deepseek-harness/pull/156（**不合并**；合并需独立 QA + Owner 批准 + 联合 LAB 复核）；分支 `feat/gapc-p0-07-c-grant-revocation-20261225`，基线主线 `feat/eaagp001-ontology-skill` @ `9b4322b`（P0-05 #143、P0-06 #146、P0-07 RUN #147、P0-07 B #151 已合；联合 LAB 证据 PR #154 已合）
- 主责：C 线（`governance/src/market/grant.ts` 的 `revokeGrant` 撤权路径；`market/subscription.ts` 无需改动，`grant-api.ts` 路由沿用）
- 依据：`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2.1/§2.2/§2.3/§2.4、§4.1 B4/B5/B7/B8/B10/B11；`docs/contracts/gapc-p0-07-b-session-decision-consumption.md`；`docs/contracts/gapc-p0-07-run-revocation.md`
- 证据：`.tasks/in-progress/GAPC-P0-07-C/evidence.md`

## 1. 边界（硬）与三边分工

本 PR 只改 C 侧文件：

- 修改：`governance/src/market/grant.ts`（仅 `revokeGrant` 撤权路径 + 文档注释）
- 新增：`governance/test/gapc-p0-07-c-grant-revocation.test.mjs`
- 文档：本契约、`.tasks/in-progress/GAPC-P0-07-C/evidence.md`、`governance/README.md`（不变量说明同步）

**不碰**：`governance/src/delivery/session-api.ts`、`governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/src/runtime-identity/pep.ts`（B）；`governance/src/fleet-v1.ts`、`governance/src/assignment-grant.ts`、`governance/src/task-run-revocation.ts`、`governance/src/automation/dispatch.ts`（RUN）；`governance/src/market/subscription.ts`、`governance/src/market/grant-api.ts`（无行为改动）；v72–v82 迁移文本 / `migrations.mjs`；`node-agent`；生产配置/开关；不写 `release.CONSUMABLE`；不称 M3/生产准入；**不合并**（合并需独立 QA + Owner 批准 + 联合 LAB 复核）。

三边职责保持 AC-M3 §2.1：

| 侧 | 本 PR 后行为 | 明确不做 |
|---|---|---|
| **C（本 PR）** | 撤权单一事务：CAS `market_grant`（`ACTIVE → REVOKED`、`revocation_epoch+1`、`revision+1`）+ 撤权审计 + outbox `market.grant.revoked.v1`；可更新 C 自有授权投影 `market_subscription`；无 `market_session`/`market_lease`/`task_run`/`task_run_lease_binding` 写入 | 不再级联终止会话/租约/TaskRun；不选择终止/暂停/收尾策略；不写 Assignment 状态 / PDP Decision；不改写历史 TaskRun/Release/Digest |
| **B（PR #151）** | 消费 PEP/PDP 产生的新 DENY Decision，经既有单一写入路径终止 `market_session`、撤销 `market_lease`，并提交 RUN helper 收尾在途 TaskRun | 不写 `market_grant`/`runtime_assignments`/`task_run`；不铸造 Decision |
| **RUN（PR #147）** | 权威 Grant 失效时把 Assignment 置 `draining`/`accept_new_tasks=false`；拒绝新 TaskRun；消费 Decision 按引用策略收尾在途 TaskRun | 不写 `market_grant`/`market_session`/`market_lease`；无 Decision 不自选收尾 |

部署前置（沿用 AC-M3 §2.1 / §4.1 B5/B8）：B 的 Decision 路径与 RUN 的 DRAINING/执行路径已在联合 LAB 证明（PR #154），C 才移除旧级联；不得出现「C 已不停会话、B/RUN 尚无 Decision」窗口。

## 2. C 撤权事务（单一事务，失败关闭）

`revokeGrant(pool, ctx, input)` 在 `withTransaction` 内执行，任一语句失败整体 `ROLLBACK`：

1. 校验 `reason`（空/长度 < 2 → 400 `GRANT_REVOKE_REASON_REQUIRED`，不进入事务）；
2. `SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2 FOR UPDATE`（不存在/跨租户 → 404 `GRANT_NOT_FOUND`）；
3. 状态判定：
   - `REVOKED` → 幂等重放（`idempotentReplay: true`），不二次递增、不重复审计/outbox、不改订阅；
   - `EXPIRED` → 403 `GRANT_EXPIRED`；
   - 其他非 `ACTIVE` → 409 `GRANT_NOT_ACTIVE`；错误码/响应语义保持不变；
4. CAS `market_grant`：
   ```sql
   UPDATE market_grant SET
     status='REVOKED', revoked_at=now(), revoked_by=$3, revoke_reason=$4,
     revocation_epoch=revocation_epoch+1, revision=revision+1, updated_at=now()
   WHERE grant_id=$1 AND tenant_id=$2 AND status='ACTIVE' AND revision=$5
   RETURNING *
   ```
   CAS 未命中（并发状态变更）→ 409 `GRANT_CONCURRENT_STATE`；并发撤权由 `FOR UPDATE` 串行 + CAS 双保险，只有一个赢家；
5. 更新 C 自有授权投影 `market_subscription`（`PENDING/ACTIVE/SUSPENDED → REVOKED`，`revoke_reason='GRANT_REVOKED: <reason>'`，`revision+1`，记录 `revoked_at/revoked_by`）；直接 SQL 写 MKT 自有表，不引入 `subscription.ts` 反向依赖；
6. 写撤权审计 `authz_log`（`action='mkt.grant.revoke'`，`resource='market:grant:<grantId>'`，`reason='GRANT_REVOKED'`），`data_scope` 含 `requestId`、`reason`、`grantId`、`tenantId`、`revocationEpoch`、`subjectDigest`、`revokedSubscriptions`、`cascadeRemoved: true`；
7. 写 outbox `market.grant.revoked.v1`（`aggregate_type='market_grant'`，`aggregate_id=<grantId>`）；
8. `COMMIT`；审计/outbox 与 Grant 变更同事务，不依赖 outbox 投递时延。

## 3. 写入表清单（测试以 SQL 触发器审计 + 静态守卫证明）

| 表 | C 撤权事务写入 | 说明 |
|---|---|---|
| `market_grant` | ✅ 仅撤权列（`status`/`revoked_at`/`revoked_by`/`revoke_reason`/`revocation_epoch`/`revision`/`updated_at`） | 唯一 epoch 权威与唯一写入方 |
| `market_subscription` | ✅ C 自有授权投影（仅 `PENDING/ACTIVE/SUSPENDED → REVOKED` 及相关列/revision） | P1-6 / 契约 §2.5 不变量 3 |
| `authz_log` | ✅ 追加 1 条撤权审计（幂等重放不追加） | 与 Grant 变更同事务 |
| `outbox_events` | ✅ 追加 1 条 `market.grant.revoked.v1`（幂等重放不追加） | 通知/异步对账，Decision 不依赖其投递时延 |
| `market_session` | ❌ **零写入** | 由 B 消费 Decision 后经既有 DELIV 路径终止 |
| `market_lease` | ❌ **零写入** | 由 B 消费 Decision 后经既有 Lease 路径撤销 |
| `task_run` | ❌ **零写入** | 由 RUN 按 Decision 引用策略收尾；历史 result/digest 不改写 |
| `task_run_lease_binding` | ❌ **零写入** | RUN 占用关系权威 |
| `runtime_assignments` | ❌ **零写入** | RUN 投影（`DRAINING`）由 RUN 更新 |
| `authorization_decisions` | ❌ **零写入** | 由 PDP/PEP（B）产生；C 不写 Decision |

## 4. outbox payload 与审计

`market.grant.revoked.v1` payload 固定 7 个字段（测试逐键断言）：

```json
{
  "grantId": "<market_grant.grant_id>",
  "tenantId": "<market_grant.tenant_id>",
  "revocationEpoch": 4,
  "revokedAt": "<同事务 revoked_at 的 ISO-8601>",
  "revokedBy": "<ctx.principalId>",
  "reason": "<trim 后的撤权原因>",
  "orgPositionIds": ["pos.1", "pos.2"]
}
```

- `orgPositionIds` 取自同事务 `RETURNING *` 的 `subject_json.orgPositionIds`（与 Grant 权威行一致）；
- 审计 `data_scope.dataScope.cascadeRemoved=true` 明确旧级联已移除；审计保留 `revokedSubscriptions` 便于对账（未更新订阅时为空数组）。

## 5. 幂等 / 并发 / 非 ACTIVE 语义

| 场景 | 行为 |
|---|---|
| 重复撤权（已 `REVOKED`） | 返回首次结果（HTTP `Idempotent-Replay: true`），`revocation_epoch`/`revision` 不变，不重写 `revoke_reason/revoked_*`，不新增审计/outbox，不二次更新订阅，零非 C 表写入 |
| 并发撤权（N 个同时 `revokeGrant`） | `FOR UPDATE` 串行 + CAS 只有一个赢家（`idempotentReplay:false`），其余返回幂等重放；`revocation_epoch+1` 与 `revision+1` 各只发生一次，审计 1 条、outbox 1 条、订阅 revision 只 +1 一次 |
| 非 ACTIVE（DRAFT/PENDING_APPROVAL/REJECTED/SUPERSEDED） | 409 `GRANT_NOT_ACTIVE`，Grant 不变，无审计/outbox |
| `EXPIRED` | 403 `GRANT_EXPIRED`，Grant 不变，无审计/outbox |
| 不存在 / 跨租户 | 404 `GRANT_NOT_FOUND`（不泄露另一租户对象），不变更任何行 |
| 缺理由 | 400 `GRANT_REVOKE_REASON_REQUIRED` |

## 6. B10：订阅投影更新失败

- 订阅更新与 Grant CAS、审计、outbox 在**同一事务**；订阅 `UPDATE` 失败（测试用 `BEFORE UPDATE` 触发器注入）→ 整笔 `ROLLBACK`：
  - `market_grant` 保持 `ACTIVE`（`revocation_epoch`/`revision` 不变，`revoked_*` 仍为 NULL）；
  - `market_subscription` 保持原状态/原 revision；
  - 无 `market.grant.revoked.v1` outbox、无 `mkt.grant.revoke` 审计；无非 C 表写入；
  - 调用方收到错误（不返回成功），故障解除后可用同一调用重试并一次性提交全部变更。
- 结论：**不存在「Grant 已撤但无审计/无 outbox」状态**；失败关闭（Grant 未撤、可重试），无跨表半提交。

## 7. 旧级联移除前后对照

| 维度 | 移除前（基线 `9b4322b`） | 移除后（本 PR） |
|---|---|---|
| 撤权事务 SQL 表 | `market_grant` + `market_session`（`TERMINATED`, `revocation_epoch+1`）+ `market_lease`（`REVOKED`, `revocation_epoch=max`）+ `market_subscription` + `authz_log` + `outbox_events` | `market_grant` + `market_subscription` + `authz_log` + `outbox_events` |
| 会话 / Lease 终止时点 | 撤权事务内同步级联（不递增 `lease_generation`） | 撤权事务后由 B 消费新 DENY Decision 经既有路径终止（`session.revocation_epoch+1` 一次；`lease.lease_generation+1` 一次） |
| TaskRun 收尾 | C 不写（仍由 RUN） | 不变：C 不写；由 RUN 消费 Decision 执行 |
| 审计 `data_scope` | 含 `terminatedSessions`/`revokedLeases` 计数 | 移除旧级联计数字段；保留 `revokedSubscriptions`，新增 `cascadeRemoved: true` |
| outbox payload | 7 字段（不变） | 7 字段（不变） |
| 失败语义 | 订阅失败整笔回滚 | 不变（B10：整笔回滚、可重试） |
| 回滚 | — | **不得单独回退 C 旧级联移除**：须与 `GAPC-P0-05`/`GAPC-P0-07` 整段一起退回（AC-M3 §2.4 / §4.1 B8），全程失败关闭 |

## 8. 回滚（AC-M3 §2.4）

- 不单独去掉/恢复 C 的旧级联；若需回退，关闭 `GAPC-P0-05` 必须与 `GAPC-P0-07` **整段一起退回**，全程失败关闭。
- 退回后：停止新的受保护执行；在途 TaskRun 在下一次受保护调用处停下；全部审计保留；PDP 不可达不得执行；不得恢复「没有 Decision 的放行」；不能留下「既不停会话也没有 Decision」的窗口。
- 回滚不含 DROP、不含改写历史 TaskRun、不改旧 Digest、不 force-push。本 PR 未执行任何生产回滚/部署。

## 9. 测试与未覆盖

- 新测试 `governance/test/gapc-p0-07-c-grant-revocation.test.mjs`（隔离 embedded PG 18.4 + 全量真实迁移；7 用例）：
  1. 撤权事务写表断言（触发器审计 6 张非 C 表零写入；Session READY/Lease ACTIVE/TaskRun RUNNING/Assignment/Decision/Binding 逐行不变；订阅投影更新）；
  2. outbox `market.grant.revoked.v1` 7 字段与 epoch/orgPositionIds + 审计行；
  3. 幂等重复撤权 + 非 ACTIVE（409/403/404/400）+ 跨租户；
  4. 并发撤权（4 并发：1 赢家 3 重放，epoch/审计/outbox/订阅各一次）；
  5. B10 订阅更新失败注入（整笔回滚、无「Grant 已撤但无审计/无 outbox」、重试成功）；
  6. C+B+RUN 新链集成（真实 C `revokeGrant` → 零非 C 表写入；旧 ALLOW 不重放；DENY_ONLY 不终止；B STOP 消费 → Session TERMINATED、Lease REVOKED、RUN TaskRun TERMINATION_REQUESTED；历史不改写；其他 Grant 不受影响）；
  7. 静态守卫：`grant.ts` 无对 6 张非 C 表的 `UPDATE/INSERT/DELETE` SQL。
- 回归（明细与结果见证据）：`market-grant`、`p1-mkt-subscription`、`p1-mkt-application`、P0-04/P0-05/P0-06/P0-07 RUN/P0-07 B/TD-02/P0-01/P0-02/P0-03/Release/migration、`sec-approvals-boundary`、`tsc --noEmit`、`git diff --check`。
- **NOT RUN**：Docker PG16 / 外部 PG16（本机无可用 Docker/PG16）、UI 浏览器专项、完整并发 `npm test`、真实 RIT 签名 + 真实 HTTP 的端到端（本 PR 集成以真实 `revokeGrant` + `recordToolDecision` 模拟旧 ALLOW/新 DENY/DENY_ONLY Decision + 真实 B 消费入口/RUN helper；真实工具门 DENY 路径由 B 测试覆盖）、生产部署/回滚演练。不称 M3/生产准入。

## 10. 合并门

- PR-C 独立 PR，三边文件集合互不覆盖；合并前需 **独立 QA + Owner 批准 + 联合 LAB 复核**（AC-M3 §2.1/§2.4）；本 PR **不合并**。
- 生产部署、迁移（v81/v82）、`release.CONSUMABLE`、开关（`AUTHZ_PEP_MODE`/`MARKET_*`/`LEASE_ENFORCEMENT`）均未触碰。
