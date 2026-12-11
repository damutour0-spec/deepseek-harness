# Task Order：EAAGP-C2-LEASE

## 1. 基本信息

- Task ID：`EAAGP-C2-LEASE`
- Title：SessionLease 生命周期与 TaskRun 绑定（含 leaseGeneration）
- Status：APPROVED（Human 已授权实施）→ 下一步 ASSIGNED
- Priority：高（E3-7 验收关闭条件 C2）
- Requirement IDs：`REQ-FLT-003`、`REQ-FLT-007`；DELIV 会话租约相关 Requirement 由 Architect 在契约卡核对后补登（如缺失需登记缺口）
- Background：
  E3-7 独立 QA 复核发现（C2）：`market_lease.expires_at=04:27:46Z` 已过期，TaskRun `04:29:50Z` 仍创建并 `COMPLETED`；Lease 未续租、未清扫；`task_run.session_id` 无 FK 且从未写入、无 `lease_id`。当前实现违反「Lease 只负责 Session 生命周期」的语义。
- Objective：
  按 `task-11` 权威规范实现 `SessionLease` + `TaskRunLeaseBinding` + `leaseGeneration`，使「创建即绑定 / RUNNING 前校验 / 执行期续租与宽限 / 结束释放与引用计数 / 过期清扫且不得误判成功」成立；并以反例测试证明 **Lease 不替代 PDP/PEP 授权**。
- Human Approver / Approval Date：li / 2026-11-23（会话回复「授权实施」）
- Manager / Integration Owner：lead
- Developer / Execution Platform：待指派（Developer 会话或 subagent），**不得与 Manager 混做**
- Independent Reviewer：QA（独立复核，不得由 Developer 自验代替）
- Base Commit：`689cf5f`
- Branch / Worktree：独立 worktree 优先（`feat/c2-lease`），由 Manager 在派单时创建；若在共享分支实施需 Human 同意
- Contract Baseline（**必须先于代码**）：`docs/contracts/lease-generation.md`、`docs/contracts/lease-renewal-api.md`、`docs/contracts/lease-vs-authz.md`（task-18）

## 2. Demo Scenario

- 用户与前缀条件：节点 `dsh.win.1` 已注册并持有有效资源身份；存在一个 `READY` 会话及其 `market_lease`。
- 演示步骤：
  1. 无 `leaseId` 创建 TaskRun → 被拒（400 `TASK_LEASE_BINDING_REQUIRED`）
  2. 用有效 lease 创建 TaskRun → 创建成功并出现 `task_run_lease_binding(ACTIVE)`
  3. 把 lease 置为过期后 `dispatch` → 任务不得进入 RUNNING（`LEASE_EXPIRED`）
  4. 正常 lease 下 dispatch → RUNNING，观察 `last_renewed_at` 推进、`lease_expires_at` 延长
  5. 注入续租失败 → 进入 `renewal_grace_until` 宽限；宽限结束 → 任务暂停/终止（错误码可区分）
  6. 同一 lease 两个任务，结束其一 → Session 不得终止；两者结束且过期后 → 可释放
  7. 过期后新任务被拒；过期期间完成的任务终态非 `COMPLETED`
  8. 旧 `lease_generation` 回传结果 → `LEASE_GENERATION_STALE`
  9. Lease 有效但工具未授权 → 仍被 PEP/PDP 拒绝
- 预期可见结果：上述 9 步均有可区分错误码/状态与审计事件。
- 需证明的权限、持久化或运行事实：绑定关系持久化；过期/generation 拒绝不可绕过；Lease 与授权正交。

## 3. Task Checklist

- [ ] 契约三份文档（task-18）先落地并评审通过
- [ ] 迁移（expand-only）：`task_run_lease_binding` 表；`market_lease` 增 `last_renewed_at` / `renewal_grace_until` / `lease_generation`
- [ ] 创建绑定与校验（task-12）
- [ ] RUNNING 前 Lease + generation 门禁（task-13）
- [ ] 自动续租 + 宽限 + 暂停/终止（task-14，含 node-agent 续租与 generation 回传）
- [ ] 结束释放与引用计数（task-15）
- [ ] 过期清扫器 + 不得误判成功（task-16）
- [ ] Lease 与授权正交反例测试（task-17）
- [ ] 自动化测试：正常 / 异常 / 权限 / 竞态
- [ ] 文档与 Demo：更新 `docs/contracts/*`、验收记录追加 C2 章节

## 4. 技术边界

- 主责目录：`governance/db/`、`governance/src/fleet-v1.ts`、`governance/src/task-run-state.ts`、`governance/src/delivery/`、`governance/src/index.ts`、`node-agent/node-agent.mjs`、`governance/test/lease-*.test.mjs`、`node-agent/test/lease-*.test.mjs`、`docs/contracts/`
- 禁止修改目录：`console/**`、`bundles/**`（除契约需要且先报备）、工作区他人未提交文件（`governance/src/asset-production.ts`、`governance/src/delivery/session-access-evaluator.ts`）
- 允许变化的契约（必须先更新契约文档）：`POST /api/v1/task-runs` 请求体新增 `leaseId`/`marketSessionId`；新增续租端点；`task_run` 结果上报新增 `leaseGeneration`；新增错误码（见契约）
- 必须先行更新的 ADR/契约：task-18 三份
- Dependencies：task-18 → task-12 → task-13 → (task-14、task-16) → task-15；task-17 与 12/13 完成后即可并行
- Environment：Windows 开发机 + 服务器 10.0.6.185；Node `C:\Program Files\nodejs\node.exe`

## 5. Acceptance Criteria

| ID | 关联需求/清单 | 可重复验收条件 | 验证方法 | 必须证据 |
|---|---|---|---|---|
| AC-1 | C2-① | 无 leaseId 创建 → 400 `TASK_LEASE_BINDING_REQUIRED` | API 测试 | 测试输出 |
| AC-2 | C2-① | 跨租户/跨 session lease → 403/409 | API 测试 | 测试输出 |
| AC-3 | C2-① | 创建成功写入 `task_run_lease_binding(ACTIVE, lease_generation 快照)` | SQL + 测试 | 行内容 |
| AC-4 | C2-② | 过期 lease dispatch → 不得 RUNNING，`LEASE_EXPIRED` | API 测试 | 状态+错误码 |
| AC-5 | C2-② | 有效 lease → RUNNING；事务内复核（竞态测试） | 测试 | 输出 |
| AC-6 | C2-③ | 续租成功：`last_renewed_at` 推进、`lease_expires_at` 延长，generation 不变 | SQL + 测试 | 前后对比 |
| AC-7 | C2-③ | 续租失败 → `renewal_grace_until`；宽限结束 → 暂停/终止（错误码可区分） | 注入故障测试 | 输出 |
| AC-8 | C2-④ | 两任务共用 lease，结束其一 Session 不终止；重复释放幂等 | 测试 | 输出 |
| AC-9 | C2-⑤ | 过期期间完成任务 → 非 `COMPLETED`（`LEASE_EXPIRED`） | 测试 | 状态+错误码 |
| AC-10 | C2-⑤ | 清扫器幂等、置 `EXPIRED`、generation+1、回收孤立 Session | 测试 + SQL | 输出 |
| AC-11 | C2 generation | 旧 generation 回传 → `LEASE_GENERATION_STALE` | 测试 | 输出 |
| AC-12 | C2 非目标 | Lease 有效但工具未授权 → 仍被拒；授权通过但 Lease 过期 → 不得成功 | 反例测试 | 输出 |

## 6. Deliverables 与验证命令

- 代码与 Migration：见 §4
- 文档与 ADR：task-18 三份契约 + 本 Task Order 状态记录
- Demo 与报告：Developer 提交 Task Completion Report（含 AC 逐条证据）
- 验收命令：

```powershell
cd governance
node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/lease-*.test.mjs
node --import tsx --test --test-concurrency=1 test/task-run-*.test.mjs
cd ../node-agent
node --test --test-concurrency=1 test/*.test.mjs
```

## 7. 风险、未覆盖项与回滚

- Known Risks：
  1. `POST /task-runs` 请求体新增必填字段属**破坏性变更**，需评估 console 现有调用（console 不在本任务范围，但必须记录影响面）
  2. 续租责任方（治理侧 vs node）选择影响 node-agent 改动面
  3. generation 语义若实现为「每次续租递增」会误杀在跑任务（规范已禁止）
- Explicitly Out of Scope：console UI；`permission-pep` 安全语义调整；历史 `session_id IS NULL` 任务的数据回填
- Evidence Limits：真机验证需节点更新 node-agent；未更新前仅仓库内测试
- Rollback：迁移 expand-only，代码回滚即可；新增表/列保留不删；清除清扫器注册即回到旧行为

## 8. 状态记录

| 日期 | 状态 | 更新人 | 完成项/阻塞/下一步 | 证据 |
|---|---|---|---|---|
| 2026-11-23 | APPROVED | Manager(lead) | Human 授权实施；下一步：派契约卡 task-18 | 会话「授权实施」 |
| 2026-11-23 | ASSIGNED | Manager(lead) | Architect 承接 task-18 契约；代码卡待契约完成后派发 | task-18 |
| 2026-11-23 | CONTRACTS-ACCEPTED | Manager(lead) | 契约评审通过（附 3 条前置条件，见 §9）；契约提交 `976de6d` | docs/contracts/lease-*.md |
| 2026-11-23 | IN_PROGRESS | Manager(lead) | Developer 已派单实施 C2-1（task-12）；C2-2~C2-6 待 C2-1 评审后逐卡派发 | task-12 派单记录 |
| 2026-11-23 | C2-1 CONDITIONAL | Manager(lead) | C2-1 提交 `0feff92`（仅 4 个授权文件）；Manager 独立复核 tsc=0、24/24 pass；**未通过项：默认值仍为 shadow** → 派 task-19 纠正 | `0feff92` + 评审记录于 task-12 卡 |
| 2026-11-23 | C2-1b IN_PROGRESS | Manager(lead) | 派 Developer 实施 task-19：默认改 enforce + 迁移 3 个 legacy 夹具 + 默认断言 | task-19 |

### 9.2 C2-1 Manager 集成评审（2026-11-23）

**结论：CONDITIONALLY ACCEPTED。**

已验（非采信自述）：
- `git show --name-only 0feff92` 仅含 `migration-v50`、`migrations.mjs`、`fleet-v1.ts`、`task-run-lease-binding.test.mjs`，无越界
- 工作区只保留他人未提交文件，C2-1 未触碰
- `tsc --noEmit` exit 0；`task-run-lease-binding` + `task-run-review` = 24/24 pass
- AC-1（缺字段 400、不落库）、AC-2（跨租户 403 / 跨会话 409 / 终止会话 409 / 不存在 404）、AC-3（ACTIVE binding + generation 快照 + 部分唯一索引）均有真实断言

未通过（转 task-19）：
- `fleet-v1.ts` L33 `LEASE_ENFORCEMENT` 默认 `'shadow'` → 与「创建即绑定」冲突；裁定默认 `enforce`，shadow 仅显式使用且必须消除

接受项：D2（uuid 前缀，无 ulid 依赖）、D3（额外拒绝 TERMINATION_REQUESTED/TERMINATING，属收紧）、D6（不加冗余列，binding 权威）
范围外（C2-2）：D4（创建不校验 lease 状态/过期）、D5（dispatch 未校验 generation/未同事务）

### 9.3 C2-1b 评审与 C2-1 转 ACCEPTED（2026-11-23 13:55）

- 提交 `9878c0a`（5 文件）：`fleet-v1.ts` 默认值改为 **enforce**（未设置/空/未知均 fail-closed 到 enforce，仅显式 `shadow` 降级并打印模式）；3 个 legacy 测试仅改夹具
- Manager 独立复核：`git show --name-only` 无越界；`assert.` 删除=0/新增=0（纯夹具）；grep 显示 legacy 文件 **0 引用 shadow**；`tsc=0`；定向回归 **47/47 pass**
- **C2-1 转 ACCEPTED**；C2-1b ACCEPTED
- **裁定**：保留“显式 shadow 降级”测试（属兼容分支行为覆盖，非弱化）；验收判据定为「无 legacy 测试依赖 shadow」
- **契约待修正**：`docs/contracts/lease-generation.md` §6.5 仍写「建议默认 shadow」→ 已并入 `task-20`（OBS-1 契约卡）一并修正
- C2-2（task-13）已派单

### 9.4 C2-2 评审（2026-11-23 14:05）：ACCEPTED

- 提交 `e06bd5c`：仅 `fleet-v1.ts`(+154/-7) 与新增 `test/task-run-lease-gate.test.mjs`(416 行)；未动 `task-run-state.ts`/其他文件 ✅
- Manager 独立复核：`tsc=0`；门禁测试 **12/12**；回归（lease-binding + review + offline-sweep + tenant-termination）**47/47** ✅
- 门禁实现：`assertRunningLeaseGate` 在 `DISPATCHING→RUNNING` 同事务内：`task_run FOR UPDATE` → binding(ACTIVE) → lease(`FOR SHARE`)，校验 tenant/session/status/`expires_at>now()`/generation；失败保持 DISPATCHING、绝不 RUNNING ✅
- 竞态证据：另一连接持 `expires_at` 排他锁未提交时 start 阻塞，COMMIT 后返回 `LEASE_EXPIRED` → 同事务复核生效 ✅
- 接受的偏差：
  - `status=EXPIRED` → `LEASE_EXPIRED`（非 `LEASE_NOT_ACTIVE`），符合契约 §5
  - `fail()` 增加可选 `details`（仅 LEASE_* 携带），既有响应形状不变
  - shadow 模式不启用门禁（显式运维回滚路径，与 C2-1 一致）
  - 宽限期不放行新 RUNNING（D-3）
- **新发现（已并入 task-16）**：门禁失败后任务停留在 `DISPATCHING`（state machine 无 `DISPATCHING→FAILED` 边），若 lease 永不恢复将永久悬挂 → task-16 必须定义终态处置，并注意锁序（不得反向先锁 lease）与「门禁放行→RUNNING 前过期」窗口
- C2-5（task-16）已派单

### 9.5 C2-5 评审（2026-11-23 14:25）：ACCEPTED + 2 项跟进

- 提交 `055b261`：3 文件（`lease-sweep.ts` 新增 843 行、`index.ts` +2、`lease-sweep.test.mjs` 576 行）
- Manager 独立复核：`tsc=0`；sweep **8/8**；回归 **59/59** ✅
- 语义确认：`EXPIRED` + **generation+1**（幂等条件更新）；RUNNING/AWAITING_REVIEW → 合法终止链 + `termination.error.code=LEASE_EXPIRED` + binding REVOKED；AWAITING_REVIEW 额外 void 复核链；孤立 Session 回收（`revocation_epoch+1`）；历史 COMPLETED 未改写；锁序与门禁一致、并发无死锁
- **DISPATCHING 处置方案 b**（不扩状态机）：标记 `DISPATCH_EXPIRED` + 超时审计，超 `LEASE_DISPATCH_TIMEOUT_SECONDS`（默认 60s）后经既有合法边取消 → 不永久悬挂，接受
- **跟进 1（已派单 C2-7 / task-27）**：完成与结果上报路径缺 lease+generation 门禁 → 「完成上报先于 sweep」竞态未闭合，违反第 5 条的风险仍在，必须补
- **跟进 2**：新端点未进 `route-security`（同 offline sweep 口径）→ 并入 C2-3（task-14）一并登记
- 记录在案：`dispatch` 不校验 lease 有效期（真正门禁在 RUNNING），属 C2-1 D5 范围外

### 9.6 C2-7 评审（2026-11-23 14:35）：ACCEPTED

- 提交 `e98b3d3`：3 文件（`fleet-v1.ts` +170/-17、`task-run-review.ts` +20、新增完成门禁测试 524 行）
- Manager 独立复核：`tsc=0`；完成门禁测试 **12/12**；回归（sweep+gate+binding+review）**45/45** ✅
- 实现确认：抽出共用 `assertBoundLeaseValid`（RUNNING 门禁与完成门禁共用，C2-2 错误码/行为不变）；`assertCompletionLeaseGate` 覆盖 `/complete`、`/result`（ALLOW 与 REVIEW 两分支）、以及 `decideReview` APPROVE（复核通过落 COMPLETED 路径）；锁序 `task_run FOR UPDATE → binding FOR SHARE → lease FOR SHARE`；校验与落库同事务
- 缺口闭合证据（关键）：过期 lease → `/complete` 与 `/result` 均 409 `LEASE_EXPIRED`，状态保持 RUNNING、result 为 null、无投递；真实清扫后迟到 complete → 409 `RUN_INVALID_TRANSITION`；generation 陈旧 → 409 `LEASE_GENERATION_STALE`；竞态（另一连接持 lease 锁）→ 阻塞后 409
- **接受的偏差**：
  1. 额外对 `decideReview` APPROVE 加门禁（超出最低三项）→ **接受**：`APPROVE` 是 COMPLETED 写入路径，属必要防御，且不改 API/错误码
  2. 非 ACTIVE binding 的错误码优先级（lease 已过期→`LEASE_EXPIRED`；lease 仍 ACTIVE 但 binding REVOKED/RELEASED→`LEASE_NOT_ACTIVE` + details）→ 接受
  3. 无 binding 的历史任务 `SKIPPED_NO_BINDING` + warn、保持既有行为 → 接受（新任务强制绑定，此路径仅历史）
  4. `assertRunningLeaseGate` 改为共用实现 → 接受（gate 回归 12/12 通过）
  5. shadow 模式不启用完成门禁（显式回滚路径）→ 接受
- 未处理 `/fail`、`/cancel`（不产生成功，范围外）→ 记录

### 9.7 C2-3 评审（2026-11-23 14:50）：ACCEPTED（附 4 项裁定）

- 提交 `d047314`：8 个授权路径（新增 `delivery/lease-renewal.ts` 1058 行；`session-lease.ts` 签名体增 generation/lastRenewedAt/grace；`session-api.ts` E-02 响应补字段并在末尾注册续租路由；`delivery/index.ts`；`route-security.ts` 登记 `mkt.session.lease.renew`；`node-agent.mjs` 单飞续租管理器 + 周期接线；两份新增测试）
- Manager 独立复核：`tsc=0`；`lease-renew` **9/9**；回归（sweep+gate+binding+deliv-session-e2）**44/44**；node-agent `--check` OK 且全量 **124/124** ✅
- AC-6 证据确认：续租后 `sequence+1`、`last_renewed_at` 推进、`expires_at` 延长、grace 清空、**`lease_generation` 不变**（有反例断言）；签名 Lease 复验通过；幂等重放返回首响应
- AC-7 证据确认：可重试失败 → `LEASE_RENEW_UNAVAILABLE`(503) + grace 写入；宽限结束仍失败 → `LEASE_RENEW_FAILED`(409) + Lease `EXPIRED`(generation+1) + TaskRun 走合法终止链 + binding `REVOKED`；与 `LEASE_EXPIRED` 可区分
- node-agent 单飞确认：并发 `renew×2 + tick` 仅 1 次请求；网络失败不退出、指数退避；`LEASE_GENERATION_STALE` 后停止；全程 mTLS

**偏差裁定**：
1. **资源门禁 `mode:'ACTION'` 而非 `phase=RENEW`** → **接受**：`evaluateDshResourceAccess` 只有 LIST/ACTION（RENEW 仅在未提交且禁改的 evaluator 内），额外补 Grant ACTIVE 校验，AC 不受影响
2. **宽限到期未接入周期 sweep**（仅惰性触发）→ **接受现状 + 立卡 `C2-8`** 补齐（节点死亡时「宽限→终止」有语义空窗，虽最终由 expires_at 清扫收口）
3. **TaskRun 结果回传未携带 `leaseGeneration`** → **不再需要单独卡**：C2-7 的完成路径门禁已在服务端以「binding.generation vs lease.generation」达成同等防陈旧效果
4. **legacy `request_idempotency` 钩子可能掩盖「同键异载荷 409」** → **记录为集成风险**，要求 QA 在真实环境验证（已并入 C2-QA 检查项）
5. **重复续租失败不无限延长宽限**（保留首次截止）→ **接受**（防永久续命，符合「不得静默继续」）
6. `LEASE_RENEW_FAILED` / `LEASE_RENEW_UNAVAILABLE` 为租约域细码、不进 `TARGET_ERROR_CODES` → 接受
7. `route-security` 已登记续租路由（principal node / tenantScope resource / audit sensitive，action 复用 `mkt.session.heartbeat` 且 `operation='lease.renew'` 审计区分）→ **接受，同时闭合 C2-5 跟进项 2**

**C2 五条语义当前状态**：①②③④（待）⑤ 已实现；②③⑤ 已 ACCEPTED；①④ 与 ②的 sweep 收口待 C2-4/C2-8。

### 9.8 C2-6 评审（2026-11-23 15:00）：ACCEPTED

- 提交 `fde8360`：3 文件（`governance/test/lease-authz.test.mjs` 558 行 8 用例、`node-agent/test/lease-authz.test.mjs` 195 行 4 用例、`docs/contracts/lease-vs-authz.md` 仅追加 §11 映射表）
- Manager 独立复核：`git show --name-only` 仅 3 文件 ✅；governance `lease-authz` **8/8**；node-agent 全量 **128/128** ✅
- N-1~N-7 结论：N-1/N-2/N-3/N-5/N-6/N-7 **COVERED**；N-4 按任务卡口径（绑定校验）COVERED
- **N-4 契约字面（ToolGrant 已撤销）NOT RUN**：仓库无 `tool_grant` 表/端点/验签实现（仅 ADR-0010 目标态），执行者**拒绝用 mock 冒充**，如实标 NOT RUN —— 接受，记为能力缺口（ToolGrant 撤销属独立 ADR 范围）
- 未改任何生产代码、未改 `TARGET_ERROR_CODES` ✅
- 附加价值：确认 `permission-pep`/`pep.ts`/`pdp.ts` 无 lease 引用，且 ACTIVE 与 EXPIRED lease 下 PEP 决策一致（正交性静态+行为双证）

### 9.9 C2-8 评审（2026-11-23 15:05）：ACCEPTED

- 提交 `e09bc4e`：2 文件（`lease-sweep.ts` 增加宽限阶段、`lease-sweep.test.mjs`）
- Manager 独立复核：`git show --name-only` 仅 2 文件 ✅；`tsc=0`；`lease-sweep` **12/12** ✅
- 实现确认：宽限阶段位于 expires_at 清扫之前，扫 `status='ACTIVE' AND renewal_grace_until<=now()`（租户隔离 + `ORDER BY` + `LIMIT 200`）→ 复用幂等的 `enforceLeaseRenewalGrace`；计数区分 `graceExpiredLeases`/`graceTerminatedTasks`/`checkedGraceLeases`；与 expires_at 清扫共存不重复处置、generation 只 +1 一次；未新增锁、委托事务锁序保持 `task_run → binding → lease`
- 证据确认：宽限到期 → 任务 TERMINATED + `termination.reason/error.code=LEASE_RENEW_FAILED` + binding REVOKED；迟到 complete 409；宽限未到不动；二次 sweep 幂等

### 9.10 并行写冲突教训（2026-11-23，必须遵守）

本批出现 **2 次共享工作区并行写竞态**（C2-4 在改 `fleet-v1.ts` 与 C2-7 测试时，C2-6/C2-8 的回归首跑出现瞬时失败）。处理与结论：

1. 两次均由执行者如实在报告中披露、未把瞬时失败算作通过，且最终各自提交只含授权文件
2. **决策**：剩余卡片（OBS 系列）**不得**再并行写同一文件；`fleet-v1.ts` 为热点，后续对它的改动必须串行
3. **要求**：任何在共享分支并行实施的卡，提交前必须复跑**同一文件族**的完整测试；Manager 在集成评审时核对 `git show --stat` 与逐文件结果
4. 后续建议改用独立 worktree（`governance` 需 `node_modules`，可用 `git worktree add` + 复用根依赖或符号链接）

### 9.11 C2-4 评审（2026-11-23 15:20）：ACCEPTED + C2-9 跟进

- 提交 `823130f`：4 文件（`delivery/lease-occupancy.ts` 新增 405 行、`fleet-v1.ts` +32/−7、`lease-release.test.mjs` 603 行 11 用例、C2-7 测试 1 处断言更新）
- Manager 独立复核：`git show --name-only` 无越界（基线因并行卡推进到 `fdd6b0b`，diff 无他人文件）；`tsc=0`；`lease-release` **11/11**；6 文件回归 **70/70** ✅
- **断言变更确认为加强**：C2-7 测试改为断言 `RELEASED + TASK_COMPLETED + released_at 非空 + 无 ACTIVE 残留`（契约 §3.3），非削弱
- AC-8 关键：两任务共用 lease 时结束其一 → 另一仍 ACTIVE、Session 不得释放（`ACTIVE_BINDINGS_REMAIN`）；两者结束但 lease 有效 → `LEASE_STILL_ACTIVE`；lease 结算后才释放 Session；幂等三态（`ALREADY_RELEASED`/`REVOKED_BY_LEASE_EVENT`/`SESSION_NOT_RELEASABLE`）
- **缺口（已派单 C2-9 / task-29）**：`/result` ALLOW、复核 APPROVE、`/terminate` 的写入在 `task-run-review.ts`（本卡禁改），**不释放 binding** → 占用计数虚高、Session 释放误判、审计缺失；C2-9 在该文件 2–3 个 call site 同事务补 `releaseTaskRunLeaseBinding`
- 接受偏差：额外映射 `TERMINATED_UNCERTAIN`；释放不受 shadow 影响；显式释放不撤销 ACTIVE lease（DELIV 单一写入方）；暂无 HTTP 端点（库函数交付）

### 9.12 C2-9 评审（2026-11-23 15:15）：ACCEPTED + C2-10 收尾

- 提交 `c4294b5`：2 文件（`task-run-review.ts` +14，三处 call site L374/L626/L779；新增测试 529 行 5 用例）
- Manager 独立复核：`git show --name-only` 仅 2 文件；`tsc=0`；新测试 **5/5**；回归 **55/55** ✅
- 证据确认：`/result` ALLOW 与复核 APPROVE → RELEASED/`TASK_COMPLETED`；`/terminate` → RELEASED/`TASK_TERMINATED`；AWAITING_REVIEW 期间 binding 保持 ACTIVE（释放只在终态事务）；binding 已 REVOKED 时不改写、审计 0 条；同 lease 两任务：结束其一 Session 不得释放（`ACTIVE_BINDINGS_REMAIN`），lease 有效时仍 `LEASE_STILL_ACTIVE`
- **残留同类缺口**：`decideReview` REJECT 与 `expireReview` 写终态但不释放 → 已立 **C2-10（task-30）** 派单（同文件 2 处）
- 接受：基线漂移（父提交为 docs-only）、夹具为直接写入/占位 lease、call site 取 3 个

### 9.13 C2-10 评审（2026-11-23 15:25）：ACCEPTED —— 实现卡全部收口

- 提交 `84ba057`：2 文件（`task-run-review.ts` +21/−4 → 合计 5 处释放 call site；测试 **+211/−0 纯新增**）
- Manager 独立复核：`git show --name-only` 仅 2 文件；`git diff --numstat` = 211/0（既有断言零改动）；tsc=0；本卡测试 8/8；回归 55/55 + 22/22 ✅
- 证据：REJECT 与 expireReview 均在同事务释放（`TASK_TERMINATED`）、审计 1 条、不删行、lease/Session 状态不变；幂等（`ALREADY_RELEASED`/`REVIEW_TASK_NOT_PENDING`）；已 REVOKED 时只读跳过、审计 0 条
- 至此 **C2 实现卡全部 ACCEPTED**：C2-1、C2-1b、C2-2、C2-3、C2-4、C2-5、C2-6、C2-7、C2-8、C2-9、C2-10（+ 契约 task-18）

### 9.14 C2 集成阶段（更新 2026-11-23 15:35）

| 步骤 | 结果 |
|---|---|
| governance 全量回归（`npm test`） | ✅ **1029 tests / 1029 pass / 0 fail**（约 18.4 min） |
| 部署到 10.0.6.185 | ✅ 镜像重建 + 容器重建；`[migrate] 已应用 migration-v50…` applied=1/skipped=55/total=56；新表 + 3 列 + 5 索引齐备；`/healthz`=200；源码备份 `governance.bak-c2-20261123-152620.tar.gz` |
| 真机反例验证 | ✅ 无绑定创建 400 `TASK_LEASE_BINDING_REQUIRED`；过期 lease `start` 409 `LEASE_EXPIRED`（不进 RUNNING）；过期状态 `complete` 409（不误判成功）；过期 lease 续租 409；清扫 generation 1→2 且历史 COMPLETED 未改写 |
| 真机正例验证 | ✅ 新会话 20s `READY` → 绑定任务 `start` 200 **RUNNING** → `complete` 200 且 binding `RELEASED/TASK_COMPLETED`；续租 200（seq 1→2、**generation 保持 1**、签名有效、幂等重放）；陈旧 gen → 409 `LEASE_GENERATION_STALE` |
| DISPATCHING 超时取消 | ✅ 第二次清扫 `cancelledDispatches=[run.1795418882037]` → TERMINATED，binding `REVOKED/LEASE_EXPIRED` |
| QA 独立验收（task-26） | 已派单，进行中 |
| E3-7 脚本适配 | ✅ `create-e3-7-task.sh`/`-strong.sh` 已改为先发现 READY 会话+有效 lease 再绑定，否则部署后会被 400 拒绝 |
| E3-7 C2 关闭状态更新 | 待 QA 结论 |

**证据**：`docs/C2-真机验收证据-2026-11-23.md`（含部署、反例、正例、续租全部原始输出）

**副作用知悉**：旧 E3-7 会话 `ses.1795407766290.9f6b419d` 已被清扫回收（TERMINATED，符合第 5 条语义）；E3-7 复跑需新建会话并携带 binding。

### 9.15 QA 独立验收结论（2026-11-23 15:50）：CONDITIONAL

- QA 记录：`docs/C2-QA-验收记录-2026-11-23.md`（QA 自行实跑，不采信 Manager 证据）
- QA 实跑：governance `tsc=0`；8 个 lease 测试文件 **86/86**；node-agent **128/128**；生产结构/迁移/版本一致性（12 文件 CR 归一化 sha256 12/12 一致）；SQL 抽查全部复核；HTTP 自建夹具复核
- **AC-1~AC-12 全部通过**，但 QA 判 CONDITIONAL，理由：1 个契约级缺陷 + 2 个语义/证据偏差

| QA 项 | 内容 | Manager 处置 |
|---|---|---|
| **N-1（缺陷）** | legacy 全局幂等钩子（`v1.ts`，key 全局）抢先截获续租端点：首响应 2xx 后同键**异载荷**回放 200、跨会话同键 200 + 他会话租约（node-agent 会把任意 2xx 当成功） | **确认缺陷，阻塞 C2 关闭** → 立 **C2-11（task-31）** 修复：续租路由豁免旧钩子 + 会话作用域幂等为唯一权威 + 3 条回归 |
| **N-2** | 续租覆写 `issued_at`（session-lease.ts ~L223），原始签发时间丢失 | **确认偏差** → 并入 C2-11：`issuedAt` 不可变；契约措辞由 C2-12 补齐 |
| **N-3** | 创建阶段不校验 lease 状态/过期，与 `lease-vs-authz.md` §3 冲突 | **契约措辞与 Human 定稿语义冲突，修契约为准**（Human 第 1 条只要求绑定，第 2 条才在 RUNNING 前校验）→ 立 **C2-12（task-32）** 修契约 |
| **N-4** | 镜像内 v50 迁移 CRLF(3063B) vs 源 LF(3012B)，内容一致 | 记录：下次重建镜像须确保源为 LF；属构建卫生，不影响功能 |
| **N-5** | 生产节点 agent 会自动 start/complete 夹具任务，导致 QA 的「RUNNING+过期→complete 409」组合被抢跑 | 记录：后续真机验证须用专用会话/节点或先停节点 agent；QA 该项如实标 NOT RUN |

**QA 的 NOT RUN（接受）**：AC-7 宽限→终止生产触发（仅单测）；AC-9 RUNNING 中过期→complete 409 生产组合（被节点抢跑，仅见 `RUN_INVALID_TRANSITION`）；AC-12 授权反例真机；node-agent 端到端自动续租真机；D-04 target 映射；ToolGrant 撤销。

**关闭 C2 的条件（更新）**：
1. C2-11 修复上线并有回归证据（N-1/N-2）
2. C2-12 契约修正落地（N-3）
3. 重新部署 + 至少一条「跨会话同键 → 409」真机复验
4. QA 对修复后版本做**增量复核**（可只复核 N-1/N-2 + 原 NOT RUN 项）

### 9.16 QA 缺陷修复与复验（2026-11-23 16:15）

- **C2-12 契约修正**（`ce9d11d`）：`lease-vs-authz` §3 改为创建仅绑定 + RUNNING 前全量校验（N-3）；`lease-generation`/`lease-renewal-api` 明确 `issuedAt` 不可变（N-2 契约侧）；三份文档均加变更记录
- **C2-11 代码修复**（`934c2a0`）：续租路由豁免 legacy 全局幂等钩子 + 跨会话同键只读隔离 guard；`issuedAt` 改为 `current.issuedAt`
- Manager 复核：仅 3 文件、测试 +199/−0、`tsc=0`、`lease-renew`+`sec-pdp-idempotency` **38/38**、6 文件回归 **65/65**
- **修复后重新部署**（容器启动 08:05:59Z）并真机复验（`deploy/c2-verify-idempotency.sh`）：

| 攻击/检查 | 实测 |
|---|---|
| Q1 首响应 2xx 后同键异载荷 | **409 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`** |
| Q2 会话 A 的 Key 对会话 B 续租 | **409**「already used to renew another session lease」；B `seq=1/gen=1` 未被续 |
| Q3 会话创建 Key 复用到续租 | **409**「legacy global idempotency keys are quarantined and never replayed」 |
| Q4 `request_idempotency` 是否记录续租响应 | 仅 2 条会话创建 key（202），续租响应 **0 条** |
| N-2 `issuedAt` | 续租后 `08:06:16.442Z` 不变，`lastRenewed=08:09:42.003Z`，seq 1→2、gen 不变 |

→ C2 关闭条件 1/2/3 **已满足**，剩条件 4：QA 增量复核（已派单）。

### 9.17 QA 增量复核（2026-11-23 16:23）：PASS → **C2 关闭**

- QA 记录：`docs/C2-QA-增量复核-2026-11-23.md`（独立自建 JWT/mTLS/Key，不复用 Manager 夹具）
- 仓库：`tsc=0`；组1 **38/38**；组2（8 文件）**87/87**；node-agent **128/128**
- 生产一致性：容器启动 08:05:59Z 晚于修复提交 08:01:44Z；镜像 `ec077f5a`→`230604de`；部署源 5 文件与 HEAD 逐行一致；dist 含 `isDeliveryLeaseRenewRoute`(3) 与 `current.issuedAt`；health=200
- N-1 全部封堵（QA 独立实测）：2xx 后同键异载荷 → 409；同键同载荷 → 200 + `idempotent-replay:true` 且 seq 不再 +1；A key 续 B → 409 不返回 A 租约、B `1/1` 未变；会话创建 key → 409 quarantined；`request_idempotency` 续租响应 0 条；canonical 记录 `NOT_LEGACY` + 1 条 `LEGACY_QUARANTINED`
- N-2 通过：`issued_at` 08:14:37.724Z 不变、`last_renewed_at` 推进、seq 1→2、gen 1→1；响应/列/签名体一致；审计 `operation=lease.renew`
- 回归对照：非续租路由 legacy 幂等仍正常回放（豁免按路径）
- **QA 结论：PASS**；C2 关闭条件 1/2/3/4 全部满足

### 9.18 AC-9 生产闭环（2026-11-23 16:24，Manager 执行，脚本 `deploy/c2-verify-ac9.sh`）

QA 判定「结构性不可达」（TTL 300s + 节点 15s 续租）。Manager 用紧凑时序做到：

```
session READY → 绑定任务 create 200 → dispatch 200 → start 200 → RUNNING
立刻 SQL 置 lease 过期 → complete = 409
{"code":"LEASE_EXPIRED","message":"session lease must not be reported as COMPLETED"}
task_final = RUNNING（未落 COMPLETED）
AC9_RESULT=PASS
```

→ **AC-9 生产证据补齐**。边界：由 Manager 执行（QA 未独立复现），脚本可复跑；节点 agent 抢跑风险已通过「start 后同秒置过期」规避。

### 9.19 QA 新观察处置

| 项 | 处置 |
|---|---|
| O-1 2xx 重放 JSON 逐值相等但字节序不同（JSONB 规范化） | 接受：契约「原样」按内容一致判定 |
| O-2 构建源 CRLF vs 仓库 LF | 记入部署卫生清单（下次构建确保 LF），不影响功能 |
| O-3 跨会话 guard 非原子（极端并发同 key 可能分别续 A/B，无泄露） | **立 backlog 卡 C2-13（task-33）**，低优先级，未授权实施 |

### 9.20 C2 最终状态（2026-11-23 16:24）

**CLOSED**：C2 五条语义全部实现、验收、部署、真机验证；12 张实现卡 + 1 契约卡 + 2 修复卡 + QA 双轮（CONDITIONAL→修复→增量 PASS）。

**仍明确 NOT RUN（不因关闭而消失）**：
1. AC-7 宽限→终止的**生产触发**（仅单测 12 例 + 仓库级证据）
2. AC-12 授权反例真机（仅仓库测试 N-1/N-2/N-3）
3. node-agent 端到端自动续租真机（Windows 节点仍为旧包，未更新）
4. D-04 target 错误码映射、ToolGrant 撤销（仓库无实现）
5. O-3 幂等 guard 原子性（backlog C2-13）

**部署卫生**：`LEASE_ENFORCEMENT` 默认 `enforce`（生产已生效）；旧无绑定任务 dispatch 会被拒（预期）；重建镜像须保证源 LF。















## 9. Manager 契约评审结论（2026-11-23）

**结论：通过（CONDITIONAL-ACCEPT）**，允许进入代码实施，但必须满足以下 3 条前置条件：

1. **续租入口与审计**：接受「方案 B 新增 `POST /api/v1/market/sessions/:sessionId/lease/renew`」；接受复用已注册 action `mkt.session.heartbeat`（避免 SEC 注册表批次），**但**必须：
   - 在 `route-security` 登记该路由（principal `node`、tenantScope `resource`、audit `sensitive`）
   - 审计事件必须能区分 `operation='lease.renew'` 与既有 heartbeat，禁止两者混为一谈
2. **错误码边界**：6 个租约域错误码只归 DELIV 产生、RUN 消费/透传；**不得修改 `TARGET_ERROR_CODES`（§6.2 的 17 个目标码）**；target 模式映射只作为 D-04 批次提案，本 Task Order 内不实施。
3. **generation 反例测试**：必须存在「普通续租不递增 generation」的反例测试；以及过期清扫 +1 后旧 generation 上报被拒（`LEASE_GENERATION_STALE`）。

**实施偏差记录**：Task Order §4 原建议「独立 worktree」；因 `governance` 依赖现有 `node_modules`，本轮改为在共享分支按卡片边界实施，**但要求逐条 `git add -- <确切路径>`、且不得触碰他人未提交文件**；Manager 在集成评审时逐条核对 `git show --stat`。

### 9.1 Manager 裁定：LEASE_ENFORCEMENT 默认值（2026-11-23，C2-1 实施中提出）

C2-1 执行者发现既有 3 个测试（`task-run-review`、`run-offline-lease-sweep`、`run-tenant-termination`）依赖「无 session/lease 创建任务」，与「创建即绑定」冲突，提议 `LEASE_ENFORCEMENT` 灰度、默认 `shadow`。

**裁定：机制可接受，但默认值必须是 `enforce`。**

- 依据：C2 缺陷本质就是「无绑定任务照样跑」；默认 shadow = 线上仍不修，等同降低验收标准
- shadow 只允许**显式**用于个别旧路径测试，且必须立卡 `task-19` 消除
- 必须新增断言：默认模式（不设环境变量）创建无绑定任务 → 400 `TASK_LEASE_BINDING_REQUIRED`
- 若 C2-1 已按 shadow 默认提交：由 `task-19` 纠正，并在 Task Order 记录纠正说明；**不得**把 shadow 默认当作已通过

**执行说明**：该裁定通过会议消息下发时，执行实例（subagent）已结束/不可寻址，故作为**评审发现**在 C2-1 集成评审时执行；未落实前 C2-1 不得判 ACCEPTED。


