# EAAGP-003 S3～S8 实施报告（Full-stack Developer Agent）

- 日期：2026-11-19（Asia/Shanghai）
- 执行者：Full-stack Developer Agent
- 任务：完成 EAAGP-003 剩余切片 S3～S8（优先 S3／S4）
- 设计依据：`.tasks/review/EAAGP-003/implementation-slices.md` §5～§9、`data-contracts.schema.json`、
  `s0-contract-route-decision.md`（G／D 项）
- 前置：S0（契约／路由／决策）、S1（`role_assignment` 租户化）、S2（PEP 接线）已完成并推送
- 边界：只改 `governance/`（源码／测试／文档／迁移）；未改契约方向、未改 `.tasks/` 设计正文；
  **未 commit／push**；使用项目 Node `C:\Program Files\nodejs\node.exe`

## 1. 逐切片交付

| 切片 | 交付 | 性质 |
|---|---|---|
| S2 收尾 | `src/decision-cache.ts`；`pdp.ts`（`cacheKey/cacheExpiresAt` + `DecisionCacheLike`）；`pep.ts`（按模式接线 + `environment.cacheHit/cacheKey`） | 本轮新增 |
| **S3** | `src/data-permission.ts`（KCX／MKT 数据权限 + ShareGrant + Context nonce）；`src/connector-envelope.ts`（Principal 传播信封）；`src/route-security.ts` +57 条 KCX／MKT／Connector 路由（总 87） | 本轮新增 |
| **S4** | `src/action-execution.ts`（同事务消费／执行状态机／UNKNOWN 对账／Round 两阶段投影／PG store）；`db/migration-v41-sec-action-execution.sql` | 本轮新增 |
| S5 | `src/offline-lease.ts`（lease-v2 Ed25519、绑定／配额／epoch、LeaseUsage 连续性与对账）；`db/migration-v42-offline-lease-v2.sql` | 本轮新增 |
| S6 | `src/audit-chain.ts`（追加链／Merkle Checkpoint／PENDING_ANCHOR）；`src/export-job.ts`（申请→生成→下载→投递逐阶段 PDP、raw 双权限、Egress、READY 后撤权）；`db/migration-v43-audit-export.sql` | 本轮新增 |
| S7 | `src/legacy-write-guard.ts`（15 条旧写口登记，`off/warn/enforce`，`index.ts` 接线默认 warn）；`src/ui-state.ts`（五类共享状态投影） | 后端新增；Console React NOT RUN |
| S8 | E2／E3 前置与证据口径 | **NOT RUN**（外部环境／企业材料未提供） |

### 复用已验证（未重建）

- `pdp.ts`（Principal／Decision／policyDigest／filterScope）、`route-security.ts` 既有 30 条 registry、
  `idempotency.ts` 六段键（D-06）、`error-codes.ts` 边界映射（D-04）、`sec-approvals.ts`（S4 唯一审批写者，
  本轮**未改**）、`lease-v1.ts`／`policy_lease`（历史只读）、`authz_log`／`run_ledger`（审计历史表）。
- 001 的 `share_grant`／`assets/share-grant-service.ts` 继续作为 ShareGrant 写者；S3 只做跨租户**只读**
  判定，不建第二套 ShareGrant 表。

## 2. 关键语义（对拍设计）

1. **决策缓存**：只缓存 R0/R1 普通只读 PERMIT；R2/R3、写／导出／执行、列表、带义务决定永不缓存；
   TTL 默认 5s、硬上限 30s；缓存键绑定 `policyDigest + 身份三版本 + 撤销 epoch + requestHash`；
   命中仍读策略快照并按请求重签 `decisionId`；撤权可 `invalidateSubject` 立即失效。
2. **S3 数据权限**：身份只取 `req.auth`；body 的 roles／scopes／permissions 被剥离并登记；search／raw 分权；
   跨租户只允许显式只读 ShareGrant（不共享 raw）；跨租户不可见统一 404；confidential 不跨租户；
   MKT 可见 ≠ 申请 ≠ 安装 ≠ 执行；安装后执行仍需 `rbr.role.execute`；Context nonce 单用途 5 分钟。
3. **S4 消费**：单事务「锁 approvals → 状态/tenant/payloadHash → 原子消费 nonce → 插 Execution（approval 唯一）
   → Request=CONSUMED」；`SUCCEEDED` 必须 receipt；`UNKNOWN` 不可变、只能对账；Round 只有
   「SUCCEEDED + RECONCILED_SUCCEEDED + receiptDigest」才投影 CONSUMED，否则 CONSUME_PENDING；
   外部 Connector 调用在事务提交之后。
4. **S5 租约**：Ed25519 + 可信 keyId；R3 永不离线；完整绑定／显式 scope／配额／epoch；
   sequence 连续 + nonce／execution 去重；缺口／超配额显式 quarantine 并出对账清单。
5. **S6 审计／导出**：追加链 + `correctsEventId`；Checkpoint 有 Merkle root 与独立审计键，
   **缺外部锚点只能 PENDING（对外 PENDING_ANCHOR）**；ExportJob 每阶段重新 PDP、raw 双权限、
   Egress allowlist、READY 后撤权即 REVOKED、明确 receipt 才 DELIVERED。
6. **S7 旧写禁用**：15 条旧写口登记替代路由；默认 warn（只登记），enforce 才 410／404；
   内部 Connector 直调同样不可绕过；五类共享状态把 UNKNOWN／CONSUME_PENDING／PENDING_ANCHOR／R3
   钉死为非成功。

## 3. 文件清单

新增源码（9）：

| 文件 | 行数量级 | 说明 |
|---|---|---|
| `governance/src/decision-cache.ts` | ~380 | Decision 缓存／TTL／撤权失效／模式 |
| `governance/src/data-permission.ts` | ~470 | KCX／MKT 数据权限、ShareGrant、分类、Context nonce |
| `governance/src/connector-envelope.ts` | ~330 | Connector 主体传播信封与校验 |
| `governance/src/action-execution.ts` | ~610 | 消费／执行状态机／对账／Round 投影／PG store |
| `governance/src/offline-lease.ts` | ~620 | lease-v2 签发／校验／使用／对账 |
| `governance/src/audit-chain.ts` | ~450 | 审计链／Checkpoint／锚定与投影 |
| `governance/src/export-job.ts` | ~480 | ExportJob 状态机／逐阶段授权／Egress |
| `governance/src/legacy-write-guard.ts` | ~230 | 旧写口登记与守卫 |
| `governance/src/ui-state.ts` | ~380 | 五类共享状态投影 |

修改源码（4）：`governance/src/pdp.ts`、`governance/src/pep.ts`、`governance/src/route-security.ts`、
`governance/src/index.ts`（注册旧写守卫）。

迁移（3）：`db/migration-v41-sec-action-execution.sql`、`db/migration-v42-offline-lease-v2.sql`、
`db/migration-v43-audit-export.sql`；`db/migrations.mjs` 各登记一次。

测试（7 新 + 1 既有白名单更新）：`decision-cache`、`s3-data-permission`、`action-execution`、
`offline-lease-v2`、`s6-audit-export`、`s7-legacy-ui-state`、`s3-s6-migrations`（真实 PG）、
`sec-approvals-boundary`（S4 唯一消费写者 `action-execution.ts` 加入白名单，见 §6 风险 3）。

文档：`governance/docs/s3-s8-remaining-slices.md`。

## 4. 迁移与约束证据

真实 embedded PostgreSQL（非持久，独立数据目录）应用前置迁移 + v41／v42／v43，验证：

- `approvals.round/rbr_round_id` expand；`action_execution`：`approval_id`／`nonce_hash` 唯一、
  `SUCCEEDED` 必须 receipt、状态／对账枚举 CHECK；`rbr_approval_round` 三唯一键
  （PK / `(rbr_release_id, round)` / `approval_request_id`）。
- `offline_lease`：R3 拒绝、通配 `allowedActions`／`dataScope` 拒绝、TTL ≤ 24h、`used_runs ≤ max_runs`；
  `lease_usage`：`(lease_id, sequence)` PK、nonce／execution 唯一；`lease_quarantine` 追加证据；
  `policy_lease` 只 expand `lease_version/key_id/revocation_epoch`。
- `audit_event`：链内 `(chain_id, sequence)` 与 `(chain_id, event_hash)` 唯一、actor／outcome／
  classification／hash 格式 CHECK；`audit_checkpoint`：缺锚点不得 VERIFIED；
  `export_job`：`DELIVERED` 必须有 receipt、状态枚举 CHECK。
- 三个迁移重复应用两次后结构不变、既有行不被改写。

## 5. 测试结果

| 项 | 命令 | 结果 |
|---|---|---|
| tsc | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **0 error** |
| decision-cache | `... test/decision-cache.test.mjs` | 10/10 PASS |
| S3 | `... test/s3-data-permission.test.mjs` | 13/13 PASS |
| S4 | `... test/action-execution.test.mjs` | 9/9 PASS |
| S5 | `... test/offline-lease-v2.test.mjs` | 11/11 PASS |
| S6 | `... test/s6-audit-export.test.mjs` | 13/13 PASS |
| S7 | `... test/s7-legacy-ui-state.test.mjs` | 8/8 PASS |
| migrations（真实 PG） | `... test/s3-s6-migrations.test.mjs` | 7/7 PASS |
| approval boundary | `... test/sec-approvals-boundary.test.mjs` | 4/4 PASS |
| 既有 PEP／PDP 回归 | `route-pep` + `sec-pdp-idempotency` | 34/34 PASS |
| **governance 全量** | `node --import tsx --test --test-concurrency=1 test/*.test.mjs` | 见 §5.1 |

### 5.1 全量回归（`--test-concurrency=1`）

- 第 1 次全量：**748 tests / 746 pass / 2 fail**（`governance/.tmp/s3-s8-full-test-20261119.log`）。
  - `sec-approvals-boundary`：本卡 S4 消费写者 `action-execution.ts` 触发既有两文件白名单断言
    → 已按 S4 设计更新白名单并单测 4/4 PASS。
  - `rbr-role-definition-pg`：断言「无 closure 表」，但并行工作流登记的
    `migration-v46-dependency-s7.sql` 创建了 `dependency_closures` → **外部变更导致，非本卡文件**
    （本卡三个迁移不含 closure 表）。
- 第 2 次全量（边界修复后，`governance/.tmp/s3-s8-full-test-20261119-r2.log`）：
  **764 tests / 763 pass / 1 fail**；唯一失败仍是上述 `rbr-role-definition-pg` 外部冲突
  （并行 `migration-v46-dependency-s7.sql` 与 EAAGP-002 B 阶段测试断言冲突），与本卡改动无关。

### 5.2 结论

- 本卡新增／修改的测试全部通过；全量中无本卡引起的回归。
- 剩余 1 条失败需 EAAGP-001 S7 负责人处理（更新 B 阶段测试期望，或将测试限定到 v37 之前的迁移子集），
  本卡不代为修改他人迁移／测试。

## 6. 风险与偏差（需 Lead／QA 关注）

1. **PEP 默认 shadow**：S3 新增 57 条 registry 已进入统一 PEP，但未切 enforce；需要真实流量／差异报表
   后逐域开启（S2 NOT RUN 同口径）。默认不放行任何新权限：shadow 只记录，不改变现有 handler 判定。
2. **Decision 缓存默认 on（5s/30s）**：符合 H6-1／H6-3 已拍板口径；`off` 可一键回退。
   多副本部署时每个副本独立失效，在线撤权 5s 窗口内仍可能有旧 Decision（H6-3 目标 ≤5s）。
3. **`sec-approvals-boundary` 白名单由 2 → 3 个文件**：新增的是 `action-execution.ts`（S4 唯一审批消费／
   nonce 原子消费写者）。`approvals.ts` legacy 仍不在白名单，P0-3 不变；请 QA 确认这是 S4 预期范围内的
   单写者扩展，而不是放宽旧写边界。
4. **S4 路由接线未做**：`beginExecution` 尚未替换 `sec-approvals.ts` 的现有 decide/consume 流程；
   需与既有 nonce／SoD／Round 流程一起改并回归（见 NOT RUN）。
5. **S5 节点侧持久化未做**：`offline-lease.ts` 是纯逻辑 + 对账；`node-agent` 本地事务、中心
   `lease_usage` 写入未接。
6. **S6 应用角色 GRANT 未做**：迁移只建表与约束；生产角色（INSERT/SELECT only，无 UPDATE/DELETE）
   由部署脚本执行，仓库无生产角色定义。
7. **外部全量失败**：`rbr-role-definition-pg` 与并行 `migration-v46-dependency-s7.sql` 冲突，
   建议由 EAAGP-001 S7 负责人更新该 B 阶段测试的期望（或将其限定到 v37 之前的迁移子集）。

## 7. NOT RUN

| 项 | 原因 |
|---|---|
| Console `DecisionView／ApprovalState／ExecutionState／LeaseState／AuditExportState` React 共享组件、`npm run test:ui`、真实浏览器／可访问性 | `console/src` 不在本卡负责目录；只交付后端投影与单测 |
| KCX／MKT／Connector 逐域 enforce 与 shadow 差异报表（负责人、p95/p99、查询计划） | 需真实流量／观测 |
| `sec-approvals.ts` decide 流程切换到 `beginExecution`（含 nonce／SoD／Round 同事务） | 需成组修改并全量回归，超本卡边界 |
| `node-agent` 本地持久事务、中心 lease_usage 落库、断网／重启 E2 | 节点包不在 `governance/`；E2 环境未提供 |
| 审计应用角色 GRANT 与 WORM／SOC 真实实例 | 无生产角色定义／无 WORM 实例（H5-4） |
| E2（真实 HTTPS／mTLS／隔离 CA／DSL／Connector／出口／WORM／SOC） | 外部环境未提供 |
| E3（企业微信／企业 CA／真实业务写／企业 SOC／WORM 签认） | 企业材料与责任人未提供（H-SEC-08） |
| 生产库迁移执行、并发／隔离级别压测 | 只跑独立 embedded PG；未对生产库执行 |

## 8. 回滚

1. `AUTHZ_DECISION_CACHE_MODE=off`（Decision.cacheKey 回到 null）；或 `AUTHZ_PEP_MODE=shadow`。
2. 从 `AUTHZ_PEP_ENFORCE_ROUTES` 移除新域 route id；registry 保留（不影响旧 handler）。
3. `LEGACY_WRITE_GUARD_MODE=warn|off`（只回 UI／开关；后端登记不放宽）。
4. 停 S4／S5／S6 新入口调用并在线对账；不重开 CONSUMED、不复用 nonce；已发生业务写走补偿。
5. 迁移不 DROP；保留 `action_execution`／`offline_lease`／`lease_usage`／`lease_quarantine`／
   `audit_event`／`audit_checkpoint`／`export_job` 证据。

## 9. 证据路径

- 测试日志：`governance/.tmp/s3-s8-full-test-20261119.log`、`...-r2.log`
- 迁移单测：`governance/test/s3-s6-migrations.test.mjs`
- 设计说明：`governance/docs/s3-s8-remaining-slices.md`
- 数据契约对照：`.tasks/review/EAAGP-003/data-contracts.schema.json`（`decision`／`actionExecution`／
  `rbrApprovalRound`／`offlineLease`／`leaseUsage`／`auditEvent`／`auditCheckpoint`／`exportJob`）
