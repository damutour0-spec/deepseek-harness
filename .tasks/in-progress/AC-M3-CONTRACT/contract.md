# AC-M3 对接契约：P0-06 / P0-07 / TD-02 · LEASE-M3 接口面

| 项 | 内容 |
|---|---|
| 状态 | **草案，待 B / RUN 逐项确认**（见 §4）。仅契约与夹具，不写实现、测试或迁移 |
| 基线 | 主线 `feat/eaagp001-ontology-skill` @ `adef7af`（已 fetch）；本分支 `damutour0-spec/ac-m3-contract` |
| 依据 | B 线 M3 同步（2026-12-15，item 141/item 150）；`docs/ops/m3-run-b-confirmation-20261215.md` @ `881fda5`（B 线确认 M3 RUN 执行口径与 item 150 复核清单）；`docs/ops/m3-contract-b-review-20261215.md` @ `11b6d76`（B 线复核 PR #118，B1–B12 原则同意 + B4/B6/B10/B11 修订）；`GAP-C-REMEDIATION-1.0` §2.1/§2.2/§2.4/§4.2/§4.3/§7.1；`AC-M0-M5-ROADMAP-1.0` §5；ADR-C01/C02；REQ-FLT-003、REQ-MKT-009、REQ-RUN-001/002/004、REQ-SEC-005 |
| 边界 | 仅文档与夹具；不改产品代码 / PDP / 节点 / `delivery/session-api.ts` / console / governance 迁移；不落库、不碰生产；**不构成生产准入**；M3 Governed Consumption Gate 仍为 BLOCKED；W3 编码须满足 §4 W3 启动条件后另行授权 |

## 0. 当前事实锚点（只读核对 @ `adef7af`）

- `runtime_assignments` 没有 `grant_id`/快照列，旧唯一约束 `UNIQUE (runtime_instance_id, role_id)` 在 `governance/db/migration-v31-detailed.sql:48` 仍生效；`POST /api/v1/runtime-assignments` 仍以 `ON CONFLICT (runtime_instance_id, role_id)` 写入（`governance/src/fleet-v1.ts:1298`）。
- `revokeGrant` 在同一事务更新 `market_session` 为 `TERMINATED`、`market_lease` 为 `REVOKED`（`governance/src/market/grant.ts:1116-1134`）。
- TaskRun 创建读取 Assignment 与 `package_release`/`build_artifact`/`role_package`，在同一事务写 `task_run` 与 `task_run_lease_binding`（`fleet-v1.ts:805-944`）；当前无独立 `task_definition` 聚合；`task_run_lease_binding` 是占用关系权威（`docs/contracts/lease-generation.md` §3）。
- 最新已登记迁移是 v77（`governance/db/migrations.mjs`）；v72–v77 已占用。

---

## 1. GAPC-P0-06：Assignment 保存 Grant 快照（主责 RUN；A/C 协同迁移/DTO）

### 1.1 `runtime_assignments` 列清单（按 GAP-C §2.1/§2.2 逐项）

**创建时授权快照（只写一次，事后不可改；换 Grant/换主体必须新建行）**

| 列（GAP-C 原名） | 权威来源（服务端读取） | 规则 |
|---|---|---|
| `grant_id` | `market_grant.grant_id` | 新写入路径必填；不得用 Listing/角色名猜测回填；不提供“改绑另一个 Grant” |
| `grant_revision_at_create` | `market_grant.revision` | 创建事务内快照；之后 Grant 变化不改此列 |
| `grant_epoch_at_create` | `market_grant.revocation_epoch` | 创建事务内快照；**不是**当前 epoch（当前 epoch 由 B 读 Grant 行） |
| `release_id` | `market_grant.release_id`（等于 C Release 行） | 钉住的 Release；与现有 `desired_release_id` 关系见 §4.2 R2；创建后不可变 |
| `release_content_digest` | `market_grant.release_content_digest`（等于 C Release digest 及 A Release digest 闭包） | 观测 digest 必须与此列一致才可 `READY`；GAP-C 无单独 `grant_digest` 列（见 §4.2 R1） |
| `tenant_id` | `market_grant.tenant_id`，须等于服务器验证的实例/节点租户 | 跨租户不插入，不泄露另一租户对象是否存在 |
| `subject_type` | `market_grant.subject_type`（当前 `ORG_POSITION`） | 与服务器主体快照一致；不采用调用方自报 |
| `subject_id` | 服务器主体快照中的单个岗位 `position_id` | 禁止填调用方用户 ID；多岗位每岗位一行，每行保存该岗位 ID |
| `subject_digest` | 服务器复制的主体快照摘要（`market_grant.subject_digest` 对应主体） | 禁止把 `subject_id` 收成 `subject_digest` |
| `scope_digest` | Assignment 本次生效能力子集的规范摘要；创建时校验 `scope ⊆ grant.allowed_capabilities` | 不混用 `market_grant.capability_digest`（已授全部）；摘要定义见 §4.2 R3 |

**保留/新增的当前投影（可更新，不是授权权威）**

| 列 | 说明 |
|---|---|
| `role_id` | 保留（兼容旧约束/查询；新约束不再以它作为唯一键，见 §4.2 R2） |
| `desired_release_id`、`observed_artifact_id`、`observed_digest` | 现有对账投影；`observed_digest` 与 snapshot `release_content_digest` 一致才允许 `READY` |
| `observed_grant_status`（新增投影） | 从权威 Grant 行观察到的状态（如 `ACTIVE`/`REVOKED`/`EXPIRED`）；不是授权依据 |
| `observed_grant_epoch`（新增只读观察列，RUN owner R6 确认） | 从权威 Grant 行观察到的 `revocation_epoch`；**可空**；仅用于观察/READY/漂移展示，不写 Grant、不作为授权来源；权威仍是 Grant 行，**不替代 B 读权威 Grant** |
| `accept_new_tasks`、`state` | 现有投影；`state` 目标语义见 GAP-C §4.2：`PENDING → READY`（观测一致）、`DRAINING`（Grant 不再有效 ACTIVE）、`RETIRED`（不再接新工作，保留行）；现有小写词表兼容见 §4.2 R5 |

迁移要求：所有快照新列**先可空**以保留旧行；新写入路径要求快照列非空；**不回填**虚构 `grant_id`，不删旧行。

### 1.2 唯一键与基数（ADR-C01 方案 1）

- 以 `UNIQUE (runtime_instance_id, grant_id, subject_id)` 替换 `UNIQUE (runtime_instance_id, role_id)`；一个 Grant 可对应多个 Assignment，一个 Assignment 只绑定一个有效 Grant。
- 多岗位：每个岗位一行，每行各自保存该岗位的 `subject_id` 与服务器主体快照。
- 替换落地前：不插入会与旧约束冲突的第二行，也不宣称库已支持同实例多行；旧约束上第二行失败只证明旧约束仍在。替换落地后：同实例不同 `grant_id` 或不同 `subject_id` 的第二行成功；同一三元组重复被拒。

**迁移登记建议（本次不写文件/不编号落地）**：避开已用 v72–v80；已用编号：**v78 = GAPC-P0-02（PR #119，`migration-v78-role-package-authority-manifest.sql`）、v79 = GAPC-P0-03（PR #125，已合 `e07f6ed`）、v80 = TD-02（PR #126，rebase 中）**。P0-06 建议两段式、按序登记在 `governance/db/migrations.mjs` v80 之后：
1. `migration-v81-runtime-assignment-grant-snapshot.sql`：expand-only 加 §1.1 可空快照列与 `(grant_id, state)` 查询索引；单条可重放语句（测试 runner 按分号切分，**不使用 `DO $$`、函数体或 PL/pgSQL**），不写回填。
2. `migration-v82-runtime-assignment-grant-unique.sql`：仅在新写入路径就绪、无冲突行后执行——`DROP CONSTRAINT IF EXISTS` 旧 `UNIQUE (runtime_instance_id, role_id)`（落地前核对实际约束名）+ `CREATE UNIQUE INDEX IF NOT EXISTS ... (runtime_instance_id, grant_id, subject_id)`；同时把 `ON CONFLICT` 目标切到新键。两段迁移与代码同一发布序列，但**不要**在旧写入代码仍在写时先删旧约束；旧键退役（v82）完成前，旧约束上的第二行失败只证明旧约束仍在。

**Backfill 策略**：不把旧行回填成任何虚构 `grant_id`/revision/epoch/digest；没有权威来源的旧行保持快照列 NULL，只做数量统计与报告；禁止按 Listing 名称、角色名或当前 Grant 反推匹配；禁止批量改写旧行或重算其 digest；新 TaskRun/调度选择条件必须排除快照不完整、无 `grant_id` 的旧行（不把旧行当已授权）。

### 1.3 与 P0-04 / P0-05.IMPL 的字段与时点

| 时点 | 动作 | 关联 |
|---|---|---|
| T0 创建 Assignment（同一事务） | 服务端回读 Grant 行、C Release 行与 A Release 闭包，逐项核验后一次写入全部快照列；任一不一致则 **0 新行**。不接受请求体自报状态、租户、digest、岗位、范围、有效期 | P0-04：只允许 `authority_reconciled=true` 的 Listing revision 产生的新 Grant；Grant 只在再次对账通过后 `ACTIVE`。快照 digest 必须对得上该 Grant 行与 A/C Release 行 |
| T1 观测 | 节点心跳/Manifest/Load 回报 observed artifact/digest；仅当 `observed_digest == release_content_digest`、`scope` 与 `scope_digest` 匹配且 Grant 当前有效 ACTIVE 才允许 `READY`/`accept_new_tasks=true`；PENDING 期间不接任务 | 观测不一致或 scope 不匹配保持非 READY，不降级继续 |
| T2 Grant 后续变化 | RUN 更新投影 `observed_grant_status`/`observed_grant_epoch`/`accept_new_tasks`/`state`（如 `DRAINING`）；快照列一律不变 | 当前 Grant 有效性的唯一权威始终是 C 的 Grant 行（status、`revocation_epoch`、期限）；`observed_grant_epoch` 仅只读观察 |
| T3 每次受保护调用 | B 的 Decision 输入引用 `grant_id` + 当前 `revocation_epoch`；`grant_id` 与 Assignment 快照的 `grant_id` 相同；epoch 取自权威 Grant 行，不取 `grant_epoch_at_create` 或 `observed_grant_epoch` | 与 GAPC-P0-05.IMPL 对齐；epoch 增大后旧 ALLOW 不重放；PDP 不可达失败关闭 |

**单一 epoch 来源（硬约束）**：唯一权威与唯一写入方是 C 的 `market_grant.revocation_epoch`（撤权事务内 `+1` 并写审计/outbox；Grant 行是唯一权威，不复制到 Assignment/Decision 以外的第二张权威表）。Assignment 的 `grant_epoch_at_create` 只是创建时快照；RUN 不写 Grant epoch，只保存创建快照与更新只读观察投影 `observed_grant_epoch`（可空；仅观察/READY/漂移展示，不写 Grant、不作为授权来源，**只能作投影，不替代 B 读权威 Grant**）；B 的 Decision 每次读取权威 Grant 行的当前 `revocation_epoch` 作为输入；任何缓存/Manifest/Lease/`observed_grant_epoch` 的 epoch 不得被当成 Grant 权威。epoch 递增后旧 ALLOW 不重放；`READY` 以观测 digest 一致 + Grant 当前有效 ACTIVE + scope 匹配为准，不以创建快照 epoch 作为授权依据。

`READY` 条件：`state` 为可接任务态、`observed_artifact_id == 目标 artifact_id`、观测 digest 等于快照 `release_content_digest`、`scope` 与 snapshot `scope_digest` 匹配（`scope ⊆ grant.allowed_capabilities`）、Grant 当前有效 ACTIVE（status 与 `[effective_at, expires_at)`，不只看 status 列）、实例就绪；Grant 不再有效 ACTIVE 时 RUN 投影转 `DRAINING`/`accept_new_tasks=false`，快照列不变。`grant_epoch_at_create` 只证明创建时点；不得用它代替 B 读到的当前 epoch。

### 1.4 负向验收（全部要求无新 Assignment 行）

| 用例 | 期望 |
|---|---|
| Grant 非 ACTIVE（DRAFT/PENDING_APPROVAL/REVOKED/EXPIRED/SUPERSEDED/REJECTED） | 0 新行；拒绝且不泄露另一租户对象 |
| Grant 过期：`now` 不在 `[effective_at, expires_at)` 内，即使 status 列仍是 ACTIVE | 0 新行 |
| 跨租户：Grant / 调用者已验证租户 / 目标节点或实例 / Release 任一不一致 | 0 新行 |
| Digest 不符：Grant `release_content_digest` ≠ C Release 行 digest ≠ A Release digest 闭包；或请求自报 digest | 0 新行，不降级继续 |
| 主体不符：Grant `subject_type`/`subject_id`/`subject_digest` 与服务器主体快照不符，或调用方自报岗位 | 0 新行 |
| 范围扩大：Assignment 能力不是 `allowed_capabilities` 子集 | 0 新行 |
| 缺快照字段（新路径） | 0 新行 |
| **旧唯一约束仍在时**：同 `runtime_instance_id` + `role_id` 第二行 | 必须失败（只证明旧约束仍在，不能当作目标多行模型已支持） |
| 唯一键替换后 | 同实例不同 `grant_id` / 不同 `subject_id` 可多行；同三元组重复被拒；多岗位每岗位一行 |

### 1.5 回滚

- 关闭新 Assignment 创建路径；**旧无 `grant_id` 的行不得被新 TaskRun/调度当成已授权**（选择条件必须要求快照完整且 Grant 当前有效）。
- 实验行标 `RETIRED`，**不 DELETE**；不批量回填、不改写旧行；不 DROP 表。
- 若 v82 已落地而需回退到旧代码：先停写路径并核对无冲突行，再决定是否恢复旧约束；不得靠删除历史行来恢复旧约束，也不得在回滚后宣称旧行已授权。

---

## 2. GAPC-P0-07：撤权拆分（主责 C；B / RUN 按写路径分侧）

### 2.1 三份写路径、文件范围与 PR 边界

| 侧 | 文件范围（建议） | 写职责 | 明确不写 / 边界 | PR 与门 |
|---|---|---|---|---|
| **C** | `governance/src/market/grant.ts`（`revokeGrant`；`market/subscription.ts` 仅在 C 自有授权投影确需时）；`grant-api.ts` 路由沿用 | CAS `market_grant`：`ACTIVE → REVOKED`、`revocation_epoch+1`、`revision+1`、撤权审计；发布 `market.grant.revoked.v1`（`grantId`、`tenantId`、`revocationEpoch`、`revokedAt`、`revokedBy`、`reason`、`orgPositionIds`）。C 可更新自有 `market_subscription` 投影；**不得写 session/lease/task_run**；不得让订阅更新失败造成「Grant 已撤但无补偿/无审计」（见 §4.1 B10） | **不再更新 `market_session` / `market_lease` / `task_run`**；不选择终止/暂停/收尾策略；不写 Assignment 状态；不写 PDP Decision | C 侧独立 PR；不碰 `delivery/session-api.ts`、`pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`。不得先删旧级联再补新链 |
| **B** | `governance/src/delivery/session-api.ts`（**只消费** Decision 并按 Decision 引用策略终止会话）；PDP/PEP Decision 产生路径（`pdp.ts`/`route-security.ts`/`runtime-identity/pep.ts` 等，改这些文件触发 B 线门）与 B 拥有的 Decision/审计辅助 | **PDP/PEP** 对撤权后的受保护调用产生**新的** Decision（DENY；带 Policy ID、Decision ID、原因），输入含当前 Grant 状态与 epoch；`session-api.ts` **只消费**该 Decision 并按 Decision 引用的策略终止会话（不在 session-api 内产出/铸造 Decision）；写审计；缓存键含 `tenant_id`/`grant_id`/`revocation_epoch`/Action/Digest/策略版本，见更大 epoch 即丢弃旧快照，PDP 不可达失败关闭；Decision 的 `grant_id`/`revocation_epoch` 落点由 P0-05.IMPL 定稿且必须可查询/可审计（新列，或明确 `environment` 路径+索引/检索方式，不得只留不透明 blob） | 不写 Grant 表、Assignment 快照/投影、TaskRun 行；不临场自选收尾策略；旧 ALLOW 不重放 | B 侧独立 PR。**改 `delivery/session-api.ts`（或 `pdp.ts`/`route-security.ts`/`runtime-identity/pep.ts`）触发 B 线门**：继承 `GAPC-P0-05` 的 integration 合入、差异复核与 RS-4 排序前置 |
| **RUN** | `governance/src/fleet-v1.ts`（公开运行侧；如确需触及 RUN 拥有的 task-run 状态/清扫文件，在 PR 中逐一声明） | 收到/感知 Grant 撤权后：以 `assignment.grant_id = 被撤权 grant_id` 过滤，将该 Grant 的 Assignment 置 `DRAINING`/`accept_new_tasks=false`；不再接新 TaskRun；在途 TaskRun 的下一次受保护调用由 PEP/PDP 得到 DENY Decision；按 Decision 引用的 Policy ID 执行终止/暂停/非受保护收尾；Lease 失效不启动新 TaskRun；历史 TaskRun/Release/Digest 不改写 | 不在没有 Decision 时自选收尾；不写 `market_grant`；不直接改写历史 `task_run` 结果/digest；不把 Lease 当授权 | RUN 侧独立 PR；三边不合并为一个跨域 PR；Reviewer 不能是这三份写路径的实现者 |

部署顺序（失败关闭）：B 的 Decision 路径与 RUN 的 DRAINING/执行路径先在 LAB 证明可用，然后 C 才能移除旧会话/租约级联（ADR-C02：在 LAB 证明新链之前不删除现有级联）。不得出现“C 已不停会话、B/RUN 尚无 Decision”的窗口。

**三 PR 顺序与互不覆盖**：
- PR-B（B 线，session-api 侧）：改 `delivery/session-api.ts`（只消费 Decision 并终止会话）及 B 拥有的 PDP/PEP Decision 产生路径/审计辅助，触发 B 线门并继承 P0-05 的 integration/RS-4 前置；不碰 C 的 `grant.ts`、不碰 RUN 的 `fleet-v1.ts`、不写 Assignment/TaskRun 行。
- PR-RUN（RUN 域）：改 `fleet-v1.ts`（及 RUN 声明的任务运行文件）实现 Assignment `DRAINING`、在途 TaskRun 按 Decision 执行、Lease 失效不启新 TaskRun；不碰 `grant.ts`、`delivery/session-api.ts`、PDP/路由安全。
- PR-C（C 域）：改 `grant.ts` 使撤权事务只写 C 授权状态；只在 PR-B/PR-RUN 新链于 LAB 证明后移除旧级联；不碰 session-api/PDP/节点。
- 三份文件集合互不覆盖，合并为独立 PR，不合成跨域单 PR；如实施确需改共享文件（`pdp.ts`/`route-security.ts`/`runtime-identity/pep.ts`/`delivery/session-api.ts`），须先按 B 线窗口排序并走对应门，不得静默越界。

### 2.2 新 epoch 如何传到 Decision（对齐 P0-05.IMPL）

1. C 撤权事务提交：`market_grant.status='REVOKED'`、`revocation_epoch = N+1`，写审计与 outbox。outbox 仅作通知/异步对账，**Decision 不依赖 outbox 投递时延**。
2. B 的 PDP/PEP 路径在每次受保护操作读取权威 Grant 行（`grant_id`、`status`、`revocation_epoch`、期限、tenant），产生新的 Decision；Decision 记录引用 `grant_id` + `revocation_epoch`（与 P0-05.IMPL 的字段一致），并带 Policy ID、Decision ID、effect DENY/原因；`grant_id`/`revocation_epoch` 必须可查询/可审计（新列，或明确的 `environment` 路径 + 索引/检索方式，不得只留不透明 blob；由 P0-05.IMPL 定稿并保持 snake/camel 映射一致）。
3. RUN/节点携带或比对已观察 epoch：若已观察到更大的 epoch 而手中 Decision 仍引用更小 epoch，丢弃并重新询问；尚未观察新 epoch 时，下一次受保护调用仍必须询问 PDP，由 B 读权威 Grant 行。传播时限数值不在本契约冻结（ADR-C02，M3 测量后另决，不写成 SLO）。
4. 缓存：只可缓存策略文档与“已见 Grant epoch”；缓存键含 `tenant_id`、`grant_id`、`revocation_epoch`、Action、Digest、策略版本；C 发布更大 epoch 后 B 丢弃该 `grant_id` 更小 epoch 快照，新快照可读前评估失败关闭；不允许旧 ALLOW 跳过新评估。
5. 会话/Lease：C 不终止会话；B 的 `delivery/session-api.ts` **只消费** PDP/PEP 产生的对应 Decision 并按该 Decision 引用策略终止会话（DELIV 侧按既有单一写入路径处理 `market_session`/`market_lease`，终止后 Lease 失效，不得启动新 TaskRun，具体写入归属见 §4.1 B7）；不在 session-api 内产出/铸造 Decision。在途 TaskRun 的下一次受保护调用仍必须得到新的 DENY Decision；有 Lease 但没有新 Decision 不执行受保护 Tool。
6. 历史：所有 `task_run` 行、已发布 Release 及其 Digest 不删除、不改写；C 的撤权事务不再更新 `task_run`。

### 2.3 正向/负向验收（GAP-C 原文五件事 + 补充）

| # | 场景 | 期望证据 |
|---|---|---|
| 1 | 撤权后依赖该 Grant 的 Assignment | 变为 `DRAINING`，不再接新 TaskRun（新 TaskRun 拒绝且无新行） |
| 2 | 在途 TaskRun 的下一次受保护 Tool 调用 | 得到**新的 DENY Decision**（Policy ID、Decision ID、原因）；没有 Decision 不执行；旧 ALLOW 不被重放 |
| 3 | Lease 失效后 | 不再启动新的 TaskRun；有 Lease 但无新 Decision 时不执行受保护 Tool |
| 4 | 另一个 Grant 的 Assignment | 仍可接新 TaskRun，投影不受影响 |
| 5 | 历史 TaskRun 与已发布 Release/Digest | 行仍在、digest 未被改写；C 撤权事务不再更新 TaskRun（且不再更新 session/lease） |
| 补 | 失败关闭 | PDP 不可达：无新有效业务结果、无执行；缓存失效不能替代 PEP |

### 2.4 回滚

- 不单独去掉 C 的旧级联；若 C 旧级联已移除，关闭 `GAPC-P0-05` 必须与 `GAPC-P0-07` **整段一起退回**，全程失败关闭。
- 退回后：停止新的受保护执行；在途 TaskRun 在下一次受保护调用处停下；全部审计保留；PDP 不可达不得执行；不得恢复“没有 Decision 的放行”；不能留下“既不停会话也没有 Decision”的窗口。
- 回滚不含 DROP、不含改写历史 TaskRun、不改旧 Digest、不 force-push。

---

## 3. ACX-RUN-TD-02 / ACX-RUN-LEASE-M3（主责 RUN；A/C 提供契约/夹具）

### 3.1 Task Definition 装配的输入/输出面

归属：Task Definition 归 **RUN**（ACX-RUN-TD-01 已接受），不是 A 资产，也不建第二份权威；A 只提供被引用的 Release 与 Digest，B 提供策略快照，C 提供 RolePackage Release/Digest 与 Grant 快照。顺序：**Release → RolePackage → Assignment → Task Definition 装配 → TaskRun**。**调度前必须装配；未装配不调度**（RUN owner R8 已确认方向：未装配时 create/dispatch 均失败关闭，错误码 `TASK_DEFINITION_NOT_ASSEMBLED`；表名/API/状态枚举由 RUN 在 TD-02 设计 PR 定稿，并与 TD-02 验收保持一致）。

**输入面（装配时只读引用 + 服务端派生，不接受调用方自报）**

| 来源 | 字段 |
|---|---|
| A（仅引用） | Asset Release ID、version IDs、`content_digest`、`version_set_digest`、冻结/`release.CONSUMABLE` 指针证据（如 `artifact_release_pointer`）；只保存引用，不重编号、不建 A 权威副本 |
| C | RolePackage Release ID / `version_label`、包 digest（`content_digest`/`package_digest`）、`dependency_manifest` 中 Skill/Tool/Knowledge/Context/Ontology 的精确版本与 digest 及依赖闭包；Listing revision ID、`authority_reconciled=true`；Grant 快照：`grant_id`、`release_id`、`release_content_digest`、`tenant_id`、`subject_id`/`subject_digest`、`allowed_capabilities`、`capability_digest`、`revision`、`revocation_epoch`、期限 |
| RUN Assignment（P0-06） | `assignmentId`、`runtimeInstanceId`、`roleId`、快照列（§1.1）、配额/资源绑定、`state`/`accept_new_tasks` |
| B | 策略快照：Policy ID/版本/digest、Action Registry 动作名、obligations（审批/租约/审计）；不把 Grant 权威或业务行写进 B |
| 任务输入 | `taskDefinitionId`/版本、`tenantId`（服务端派生）、业务目标、发起人、优先级、输入引用、数据范围（REQ-RUN-001）、`outputTarget`（如适用）、资源绑定 |
| 会话/租约 | `marketSessionId`、`leaseId`（enforce 下必填，现有 C2-1 前置保持）；绑定时取 `lease_generation` 快照，不重建第二套 Lease 门禁 |

**输出面（装配结果不可变）**

| 输出 | 字段（建议名，待 RUN 定稿） |
|---|---|
| Task Definition Version | `task_definition_id`、`task_definition_version`（RUN 铸造）、`tenant_id`、`role_package_release_id` + digest、`artifact_id` + digest、`assignment_id`（含 Grant 快照引用）、资源绑定摘要/快照、授权与策略快照摘要（policy IDs/versions/digests、Grant scope digest）、配额、装配状态（`ASSEMBLED` 等）、`assembly_digest`、创建人/时间 |
| TaskRun 固定当次事实（REQ-RUN-002） | `task_run.id`、`assignment_id`、`package_release_id`、`role_package_id`、`artifact_id`、`runtime_instance_id`/`runtime_type`/`runtime_version`、`context_snapshot_id`、输入/`input`、`output_target`、`task_definition_version_id` 及上述 digest 快照；创建后不被后续 Release 变化改写 |
| Lease 绑定（与 TD-02 同事务） | 创建 TaskRun 时写 `task_run_lease_binding`（`binding_id`、`task_run_id`、`lease_id`、`tenant_id`、`session_id`、`lease_generation` 快照、`status='ACTIVE'`）；`task_run.session_id` 只是可查询投影；同一 TaskRun 仅一条 ACTIVE binding；创建后行状态为 `PENDING`，进入 `RUNNING` 前由现有 Lease 门禁复核 |

> **注记（来自 B 线 TD-02 复核 C1/C2，2026-12-15；不改 B1–B12/R1–R13 既有确认）**：
> ① `policy_snapshot` 的 Policy ID/版本/digest 与 Action Registry 以 TD-02 设计/契约定稿为准（TD-02 PR #126）；本契约 §3.1 的 B 输入面要求不因此改变。
> ② P0-06 之后，`authorization_snapshot.grantSnapshot` 必须非空（Assignment 有 `grant_id` 时 TD-02 装配要求 `grantSnapshot` 非空且完整，不得静默 `null`）；该项由 P0-06 承接，并与 P0-06 快照列/digest/epoch 对齐。

### 3.2 与 `task_run_lease_binding` 及 LEASE-M3 的关系

- TD-02 先于 LEASE-M3，二者不是可互相跳过的条件；LEASE-M3 不重做 C2-13/C2-1 的创建绑定实现，也不新增第二套门禁，只做 M3 同链验证：`task_run` 行可为 `PENDING` 而非 `RUNNING`；进入 `RUNNING` 前 Lease 无效则状态不变；续租失败宽限及宽限结束停止；Lease 失效后不能启动新 TaskRun；**有 Lease 但没有新的 PDP Decision 时受保护 Tool 不执行**；撤权五件事与历史不改写。
- Lease 只负责会话/占用生命周期，**不是 Decision**；`task_run_lease_binding` 只证明占用关系，不能替代 Grant 快照或受保护调用的新 Decision。

### 3.3 A / C 侧需提供的字段与夹具清单

- **A**：Release 只读引用字段（Release ID、version IDs、`content_digest`、`version_set_digest`、冻结/可消费状态、闭包引用）；不提供 Task Definition 资产类型，不与 RUN 各写一份权威。
- **C**：RolePackage Release 字段与统一 Manifest（含 Ontology 闭包）、Listing revision 对账标志、Grant 全量快照字段（§1.1 对应列 + `allowed_capabilities`/`capability_digest`/`revision`/`revocation_epoch`/期限/主体）；多岗位样例；撤权后 epoch+1 样例。
- **夹具样本**：见 [`fixtures.md`](./fixtures.md)。夹具仅用于接口确认与后续 LAB 开发，**不是** S4 验收、不是生产准入；样本中的 ID/digest 为占位符，不冒充真实签名或真实发布。

### 3.4 验收/证据口径（四卡汇总，字段/时序/回滚/证据）

| 卡 | 正向验收 | 负向验收 | 必须留存的证据字段 |
|---|---|---|---|
| P0-06 | ACTIVE Grant 的快照列与权威 Grant/Release 行逐项一致；观测 digest 一致且 Grant 有效 ACTIVE 后才 `READY`；唯一键替换后同实例按不同 `grant_id`/`subject_id` 多行成功，多岗位每岗位一行且带服务器主体快照；回滚后旧行不被当已授权 | 非 ACTIVE/过期/跨租户/digest 不符/主体不符/范围扩大/缺快照字段 → 0 新行；旧唯一约束仍在时同 `(instance_id, role_id)` 第二行失败（仅证明旧约束仍在）；不回填虚构 grant_id | Assignment ID、`grant_id`、`grant_revision_at_create`、`grant_epoch_at_create`、`release_id`/`release_content_digest`、`tenant_id`、`subject_type`/`subject_id`/`subject_digest`、`scope_digest`、观测 digest、`observed_grant_epoch`（只读观察列，可空，仅投影，不替代 B 读权威 Grant）、插入计数（负向为 0）、v81/v82 迁移与旧键状态、旧行数量统计（未回填） |
| P0-07 | 撤权后该 Grant 的 Assignment → `DRAINING` 不再接新任务；在途 TaskRun 下一次受保护调用得到新 DENY Decision；Lease 失效后不启新 TaskRun；其他 Grant 仍可接新任务；历史 TaskRun/Release/Digest 行保留且未改写；C 撤权事务不再写 session/lease/task_run；PDP 不可达失败关闭 | 旧 ALLOW 不重放；无新 Decision 不执行受保护 Tool；C 事务不得出现 market_session/market_lease/task_run 更新；不能出现既不停会话也无 Decision 的窗口；回滚不得恢复 fail-open | 撤权前后 Grant `status`/`revocation_epoch`、Assignment `state`/`accept_new_tasks`、新 TaskRun 计数（受影响=0，其他 Grant=1）、在途 TaskRun 的 Decision ID/Policy ID/grant_id/revocation_epoch/effect/原因、旧 ALLOW 重放拒绝记录、C 事务写入表清单、TaskRun 行数与 result/release digest 前后值、审计保留 |
| TD-02 | 调度前 Task Definition Version 已装配：固定 Release、RolePackage Release 与 Digest、资源绑定、授权/策略快照；TaskRun 固定当次 Assignment/Release/Artifact/Context/Lease 事实；后续 Release 变化不改写旧 TaskRun | 未装配/缺任一必需字段/字段与 Assignment 不一致 → 失败关闭，无 RUNNING TaskRun；不把 Task Definition 做成 A 资产或第二份权威 | Task Definition Version ID 与 `assembly_digest`、Release/RolePackage/Artifact ID+digest、Policy ID/版本/digest、Grant 快照引用、Assignment ID、TaskRun ID 与固定事实、`task_run_lease_binding` 行、失败时的 0 RUNNING 证据 |
| LEASE-M3 | TaskRun 创建为 `PENDING` 非 `RUNNING`；进入 `RUNNING` 前有效 Lease 门禁通过；续租失败宽限与到期停止可观察；有 Lease 但无新 PDP Decision 时受保护 Tool 不执行；撤权五件事同链成立 | Lease 过期/撤销/无 ACTIVE binding/generation 陈旧 → 状态不变且不进入 RUNNING；Lease 失效后新 TaskRun 被拒（0 新行）；旧 generation 完成上报被拒；PDP 不可达无执行 | `task_run_lease_binding`（ACTIVE/RELEASED/REVOKED、`lease_generation` 快照）、Lease 状态/generation 前后值、TaskRun 状态迁移记录、续租宽限起止与终止链、受保护 Tool 调用计数（无 Decision/失效时 0）、Decision ID 有无、审计与历史行未改写 |

**B11 证据补充（逐条纳入后续契约/测试）**：
1. Decision 证据必须含：`grant_id`、`revocation_epoch`（新旧值）、Policy ID、Decision ID、effect/原因；旧 ALLOW 重放被拒的记录。
2. `session-api` 终止证据：session 终止 + lease 释放/失效 + 审计；**Lease ≠ Decision**。
3. PDP 不可达：无执行、无新业务结果；缓存失效不替代 PEP。
4. 旧无 `grant_id` 行**不被新 TaskRun/调度当作已授权**；旧唯一约束未替换前的冲突第二行失败仅证明旧约束仍在。
5. 状态词表：夹具/代码中 `state` 大小写映射（`ready` vs `READY`）按 R5 定稿并保持单一映射，不在同一层混用。
6. 多岗位/多 Grant：同实例不同 `grant_id` 或 `subject_id` 多行；同三元组重复拒绝。

**无 Decision / Lease 失效不执行（统一口径）**：任何受保护调用必须有本次新 Decision；PDP 不可达或 Decision 引用旧 epoch 时失败关闭。Lease 只证明会话占用，不替代 Decision；Lease 失效或 `task_run_lease_binding` 无效时不得启动新 TaskRun，也不得继续执行受保护 Tool。不得用缓存 ALLOW、旧 generation、历史 TaskRun 或 Lease 行作为授权依据。

---

## 4. B/RUN 确认与 W3 启动条件

**W3 启动条件（写入 §4，按 B 线复核文档 §4 与 2026-12-15 协调消息）**：
1. A/C 按 B4/B6/B10/B11 修订本契约（文档）并提交修订 commit；
2. RUN owner 对 §4.2 R1–R13 完成确认（已记录于本节，含 R6 只读观察列、R8 未装配不调度与 TD-02 一致）；
3. B 线复核该修订 commit 后同意开 W3（不要求先改实现）；
4. W3 编码前 `GAPC-P0-05.IMPL` 需完成/排定，B 线门与 RS-4 顺序不变；不改 `AUTHZ_PEP_MODE`/`MARKET_*`/生产；
5. 以上条件未满足前不开 W3，不把未确认契约带进 W3；M3 强制清单未满足不记 M3 PASS，本契约不构成生产准入。

### 4.1 B 线复核确认（PR #118，B1–B12 原则同意 + B4/B6/B10/B11 修订）

| # | B 线复核项（对应 `docs/ops/m3-contract-b-review-20261215.md`） | 本契约位置与修订后口径 | 确认（B 线，2026-12-15） |
|---|---|---|---|
| B1 | P0-06 快照列、单一 epoch 来源（谁写/何时写/READY 条件） | §1.1/§1.3：Grant 的 `revocation_epoch` 唯一权威与唯一写入方；Assignment 只保存创建快照与投影；B 的 Decision 每次读权威 Grant 行；READY 需观测 digest 一致 + Grant 有效 ACTIVE + scope 匹配 | **同意** |
| B2 | 旧 `UNIQUE (runtime_instance_id, role_id)` 如何退役；迁移登记/backfill/回滚；无 `DO $$`/函数体 | §1.2/§1.5：v81 expand（可空列，不写回填、无 `DO $$`）+ v82 swap（新写入就绪后旧键退役）；已用编号 v78 = GAPC-P0-02（PR #119，`migration-v78-role-package-authority-manifest.sql`）、v79 = GAPC-P0-03（PR #125，已合 `e07f6ed`）、v80 = TD-02（PR #126，rebase 中）；不回填虚构 `grant_id`；旧行保持 NULL 且不得被当已授权；实验行 `RETIRED` 不 DELETE | **同意**（迁移号按最新占用调整为 v81/v82，v78 归 P0-02、v79 归 P0-03、v80 归 TD-02） |
| B3 | 与 P0-04/P0-05 的时序；不复制 Grant 权威 | §1.3：T0 统一核验后写快照、T1 观测一致才 READY、T2 投影随 Grant 变化、T3 Decision 引 `grant_id`+当前 `revocation_epoch`；快照不可变，不建第二份 Grant 权威 | **同意** |
| B4 | P0-07 三边写路径边界、`delivery/session-api.ts` 终止路径、epoch 传播、缓存失效不替代 PEP | §2.1/§2.2：C 只写 C 授权状态（不写 session/lease/task_run）；**Decision 由 PDP/PEP 产生**；`session-api.ts` **只消费** PDP/PEP 产生的 Decision 并终止会话，**不在 session-api 内产出/铸造 Decision**；RUN 负责 Assignment `DRAINING`/在途执行/Lease 失效阻断；缓存键含 `tenant_id`/`grant_id`/`revocation_epoch`/Action/Digest/策略版本，PDP 不可达失败关闭 | **同意+修订**：Decision 由 PDP/PEP 产生；`session-api.ts` 只消费 Decision 并终止会话，不得写成产出/铸造 Decision |
| B5 | 历史 TaskRun/Release 不改写；三 PR 顺序、回滚、互不覆盖 | §2.1/§2.4：三份独立 PR，文件集合互不覆盖；B+RUN 新链在 LAB 证明后 C 才移除旧级联；若 C 已移除，关闭 P0-05 必须与 P0-07 整段一起退回、全程失败关闭；不 DELETE、不改写历史与旧 Digest | **同意** |
| B6 | Decision 中 `grant_id` + `revocation_epoch` 的字段落点与命名（`authorization_decisions.environment` 或新列），由 P0-05.IMPL 定 | 由 B 在 P0-05.IMPL 契约中定稿并保持 snake/camel 映射一致；**必须可查询/可审计**（新列，或明确的 `environment` 路径 + 索引/检索方式），**不得只留不透明 blob**；本契约只固定语义：引用当次权威 Grant 行，不用 Assignment 的创建时快照 epoch | **同意+条件**：P0-05.IMPL 定稿但必须可查询/可审计（新列或明确 `environment` 路径 + 检索方式），不得只留不透明 blob |
| B7 | P0-07 中 `market_session`/`market_lease` 的写入归属与 `session-api.ts` 终止路径 | 沿用 DELIV 单一写入方：B `session-api` 经既有终止/释放路径终止 `market_session` 并按 Lease 契约结算 `market_lease`；RUN/FLT 不写 `market_lease`，C 撤权不再写；改 `session-api.ts` 触发 B 线门与 integration/RS-4 前置 | **同意** |
| B8 | C 移除旧级联的时点与回滚窗口 | B+RUN 新链先落地并在 LAB 证明，再由 C 移除旧级联；若 C 已移除，回滚时关闭 P0-05 与 P0-07 整段一起退回，不能留下既不停会话也无 Decision 的窗口 | **同意** |
| B9 | 在途 TaskRun 收尾策略由哪个 Policy ID 引用、谁先注册 | B 按 Action 在 Action Registry 登记策略并由 Decision 引用 Policy ID；RUN 只执行该 Decision 引用策略，不默认套用 ADR-0012 或临场另选 | **同意** |
| B10 | C 撤权事务是否仍更新 `market_subscription` | C 可更新自有 `market_subscription` 投影；**不得写 session/lease/task_run**；**不得因订阅更新失败造成「Grant 已撤但无补偿/无审计」**；其余按 §2.1 | **同意+条件**：C 可更新自有 `market_subscription`；不得写 session/lease/task_run；不得因订阅失败造成 Grant 已撤但无补偿/无审计 |
| B11 | 验收/证据口径与夹具字段是否覆盖 B 线要求（含旧 ALLOW 不重放、无新 Decision/Lease 失效不执行、历史不改写） | §2.3/§3.4/`fixtures.md`：逐卡列正向/负向/证据字段；§3.4 已补 B11 六项证据；夹具仅接口确认用、非 S4/非准入 | **同意+补证据**：§3.4 B11 六项逐条纳入（Decision 字段/旧 ALLOW 拒绝、session 终止+lease 释放+审计、PDP 不可达/缓存、旧行/旧约束、状态词表单映射、多岗位/多 Grant 多行与同三元组拒绝） |
| B12 | W2 差异复核与 W3 启动条件：本契约确认后另授权，不改 `AUTHZ_PEP_MODE`/`MARKET_*`、不碰生产 | 仅文档与夹具，未改实现；W3 启动条件写入 §4（契约修订 + RUN R1–R13 确认 + B 线复核修订 commit 后同意开 W3）；不宣称 M3 PASS 或生产准入 | **同意** |

### 4.2 RUN owner 确认（字段 / 时点 / 唯一键 / 回滚）

> Owner 指定 manager agent 2 为 RUN owner；以下确认以 RUN 运行时语义为准（2026-12-15），已写入确认列。

| # | 问题 | 推荐答案（供 RUN owner 勾选） | 确认（RUN owner，2026-12-15） |
|---|---|---|---|
| R1 | GAP-C 只列 `release_content_digest`，任务文字提到 `grant_digest`；是否需要独立 Grant 载荷 digest 列？ | 列名按 GAP-C 用 `release_content_digest`，不新增 `grant_digest`；若确需 Grant 载荷 digest，单列并写清算法/写入方 | **同意**：列名按 GAP-C 用 `release_content_digest`；不新增 `grant_digest`（如需 Grant 载荷摘要由 R3 `scope_digest` 覆盖；B 线若坚持要独立 `grant_digest` 再单列并写算法/写入方） |
| R2 | `role_id` 是否保留？`release_id`（快照）与现有 `desired_release_id`（投影）并存关系？ | 保留 `role_id NOT NULL` 兼容查询；`release_id` 创建快照不可变，`desired_release_id` 保留为对账投影，创建时二者相等；换 Grant/Release 必须新建 Assignment | **同意**：保留 `role_id NOT NULL` 兼容；`release_id` 创建快照不可变，`desired_release_id` 为对账投影，创建时相等；换 Grant/Release 必须新建 Assignment |
| R3 | `scope_digest` 的算法与来源（Grant `capability_digest` 还是 Assignment 生效子集摘要）？ | 取 Assignment 生效能力范围（Grant `allowed_capabilities` 子集）的规范摘要；创建时同时校验其子集关系；若直接取 `market_grant.capability_digest` 需保证不混淆“已授全部”与“本次生效” | **同意**：`scope_digest` = Assignment **本次生效能力子集**的规范摘要；创建时校验 `scope ⊆ grant.allowed_capabilities`；不混用 `market_grant.capability_digest`（已授全部） |
| R4 | 唯一键迁移拆两段（v81 expand / v82 swap；v78 已被 P0-02 占用、v79 已被 P0-03 占用、v80 已被 TD-02 占用）、约束名及旧代码 `ON CONFLICT (runtime_instance_id, role_id)` 何时切换？ | 采用两段 v81/v82，按序登记在 `migrations.mjs` v80 后；v82 与新写入代码同一发布切换 `ON CONFLICT` 目标；落地前核对旧约束实际名；旧约束未替换前不插入冲突第二行 | **同意**：v81 expand / v82 swap 两段、按序登记 v80 后；v82 与写入代码切换 `ON CONFLICT` 同发布；落地前核对旧约束实际名；旧约束未替换前不插入冲突第二行（已用编号：v78 = GAPC-P0-02 / PR #119、v79 = GAPC-P0-03 / PR #125 已合 `e07f6ed`、v80 = TD-02 / PR #126 rebase 中） |
| R5 | `state` 词表：GAP-C 用 `PENDING/READY/DRAINING/RETIRED`，现有代码为 `pending/ready/deploying/paused/offline/drift`；如何兼容？ | 明确映射并新增 `draining`/`retired` 语义；保留旧值的读兼容或按 RUN 方案统一，不在本契约里静默改名 | **同意**：新增 `draining`/`retired` 语义；旧值保留读兼容，不静默改名；实施时给状态映射表与测试（`DRAINING` 不接新任务） |
| R6 | `observed_grant_status` 由谁、何时更新？是否需新增 `observed_grant_epoch` 列？ | RUN 从权威 Grant 行更新 `observed_grant_status` 投影；不把投影当授权；GAP-C 未列 `observed_grant_epoch`，如 RUN 需要当前 epoch 观察值请明示后另列 | **同意+修改：新增 `observed_grant_epoch` 只读观察列**：`observed_grant_status` 由 RUN 从 Grant 权威行更新（投影，不授权）；新增 `observed_grant_epoch`（可空；仅观察/READY/漂移展示用，不写 Grant、不作为授权来源；权威仍是 Grant 行）；**只能作投影，不替代 B 读权威 Grant 行** |
| R7 | P0-07 是否需要在 `task_run` 增加 `grant_id` 列？ | 不必；经 `task_run.assignment_id → runtime_assignments.grant_id` 关联即可满足 P0-07 与历史追溯；若 B/RUN 需要直接列，另立迁移并由 RUN 认领 | **同意**：`task_run` 不加 `grant_id`；经 `task_run.assignment_id → runtime_assignments.grant_id` 关联满足 P0-07 与历史追溯；若 B 线要直接列另立迁移、RUN 认领 |
| R8 | Task Definition 装配的 API/表名/状态枚举与“未装配不调度”错误码？TaskRun 创建在装配前还是后允许？ | 建议 RUN 定稿：装配版本表与 `ASSEMBLED` 状态；未装配时 create/dispatch 均失败关闭（建议错误码 `TASK_DEFINITION_NOT_ASSEMBLED`）；装配完成才允许创建/调度 | **同意方向**：由 RUN 在 TD-02 设计 PR 定稿表名/API/状态枚举；未装配时 create/dispatch 均失败关闭，错误码采用 `TASK_DEFINITION_NOT_ASSEMBLED`；装配完成才允许创建/调度；**“未装配不调度”与 TD-02 装配/验收保持一致** |
| R9 | Lease 失效后禁止新 TaskRun 的检查是否完全复用现有 `resolveLeaseBindingTarget`/`assertRunningLeaseGate` 与 B 的会话终止？ | 复用现有 C2-1/C2-2/C2-4 门禁，不新增第二套；确认 B 终止会话会按既有路径使 Lease 失效（REVOKED/EXPIRED）从而阻断新绑定与新 TaskRun | **同意**：复用现有 `resolveLeaseBindingTarget` / `assertRunningLeaseGate`（C2-1/C2-2/C2-4），不新增第二套；B 终止会话按既有路径使 Lease 失效（REVOKED/EXPIRED）→ 阻断新绑定/新 TaskRun |
| R10 | A/C 夹具字段是否足够？A 是否需要新只读接口，还是用现有 Release/`artifact_release_pointer` 读取形状？ | A 只需提供 Release 引用与 digest 的只读形状（P0-01 输出）；C 提供 RolePackage Release/Manifest、Listing revision、Grant 全量快照；夹具按 `fixtures.md` 提供 | **同意**：A 只提供 Release 引用与 digest 的只读形状（P0-01 输出）；C 提供 RolePackage Release/Manifest、Listing revision、Grant 全量快照；夹具按 `fixtures.md` |
| R11 | 旧无 `grant_id` Assignment 行在新 TaskRun 路径中的错误码与拒绝方式？ | 新路径拒绝并返回冲突/未就绪（建议 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`），不猜测回填、不把旧行当已授权 | **同意**：新路径拒绝旧无 `grant_id` Assignment 行，错误码 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`；不猜回填、不把旧行当已授权 |
| R12 | §1.3 的单一 epoch 来源与 READY 条件是否按 RUN 运行时语义确认（Grant 行唯一权威、RUN 不写 Grant epoch、READY 不以创建快照 epoch 授权）？ | 同意 §1.3：RUN 只保存 `grant_epoch_at_create` 快照与观察投影；当前 epoch 由 B 读权威 Grant 行；READY 需观测 digest 一致且 Grant 当前有效 ACTIVE | **同意**：Grant 行是 epoch 唯一权威；RUN 只存 `grant_epoch_at_create` 快照 + `observed_grant_epoch` 投影；READY 需观测 digest 一致且 Grant 当前有效 ACTIVE（且 scope 匹配）；READY 不以创建快照 epoch 授权 |
| R13 | P0-07 RUN 侧文件边界是否接受：仅 `fleet-v1.ts`（及 RUN 声明的任务运行文件），不覆盖 C 的 `grant.ts` 或 B 的 `session-api.ts`？ | 同意；三侧分 PR、文件互不覆盖，如确需越界先按 B 线窗口排序并单独确认 | **同意**：P0-07 RUN 侧文件仅 `fleet-v1.ts`（及 RUN 声明的运行文件），不覆盖 C `grant.ts` 或 B `session-api.ts`；三侧分 PR、文件互不覆盖，越界需按 B 线窗口排序并单独确认 |

**确认后的实施边界**：本文件只解除字段/时序/回滚口径的对接；RUN owner 对 §4.2 R1–R13 已确认（R6 新增 `observed_grant_epoch` 只读观察列并仅作投影；R8 与 TD-02 一致），B 线对 §4.1 B1–B12 原则同意并将 B4/B6/B10/B11 修订写入本契约（迁移号按最新占用调整为 v81/v82；已用编号 v78 = P0-02、v79 = P0-03、v80 = TD-02）；P0-06、P0-07、TD-02、LEASE-M3 的产品代码与迁移需按各自主责与前置另行授权，W3 编码须满足 §4 W3 启动条件（含 B 线复核本修订 commit 后同意）后开始，M3 门禁与生产准入状态不因本契约确认而改变。
