# P1 四眼审批（listing / grant requiredApproverCount=2）实现与测试证据

- 日期：2026-11-30（Asia/Shanghai）
- 任务来源：EAAGP 执行 Agent，Human 授权技术项 2
- 范围：代码 + 测试 + 证据；**不部署、不 push、不改变生产准入**
- 结论：代码与自动化测试已完成（本地真实 PostgreSQL 嵌入式实例）；生产部署与真实双人验收 **NOT RUN**，生产准入仍为 **NOT ADMITTED**
- **2026-11-30 更新**：生产部署已执行并完成只读验证（镜像 `sha256:1e01f243…`、healthz 200、容器内 grant/listing=2），见
  [`post-p1-execution-evidence.md`](./post-p1-execution-evidence.md) §14；**真实双人四眼验收仍为 NOT RUN**（未创建模拟审批、未代替真人）。
- **2026-12-01 更新**：`00001481`（曾宇）DB 身份/`tenant-a`/审批角色已配置，上游企业微信账号 active 且在应用可见范围；
  真实四眼执行卡见 [`four-eye-real-acceptance-card.md`](./four-eye-real-acceptance-card.md)，身份证据见
  [`four-eye-identity-00001481-2026-12-01.md`](./four-eye-identity-00001481-2026-12-01.md)。
  **仍未创建审批、未投票、未开窗；真实双人四眼仍为 NOT RUN。**
- **2026-12-02 账号改派**：Human 授权第三审批人由 `00001481`（旧）改为 `10043051`（郑茂）。
  DB 已迁移（`10043051` = tenant-a default + 两个审批角色，无 admin；`00001481` = `left` + 无角色，users 行保留）；
  证据见 [`four-eye-account-10043051.md`](./four-eye-account-10043051.md)。**仍未创建审批、未投票。**

## 1. 结论摘要

| 项 | 结果 |
|---|---|
| listing / grant 新审批 `requiredApproverCount=2` | 已完成 |
| 两名审批人必须是不同真实主体 | 已完成（按 `approver_id` trim + 小写归一，以 decision 行去重计数为准） |
| 同一人第二票拒绝 | 已完成（decide 与 decision-nonce 均拒绝，`409 APPROVAL_SECOND_APPROVER_REQUIRED`） |
| 申请人自批拒绝（SoD） | 已完成（`403 APPROVAL_SOD_VIOLATION`，admin 同样受限） |
| 进度 / 审计 / outbox 明确 | 已完成（`approvalsRemaining`、`distinctApprovers`、`pendingCode`、`APPROVAL_PARTIALLY_APPROVED`） |
| 历史 `count=1` 数据兼容 | 已完成（按行内计数读取，新配置不追溯） |
| `tsc -p tsconfig.json --noEmit` | **0** |
| 生产部署 / 真实双人验收 | **NOT RUN** |

## 2. 变更清单

### 2.1 `governance/src/sec-approval-kinds.ts`

- 新增 `SEC_APPROVAL_FOUR_EYES_COUNT = 2`，并注明不提供运行时环境变量降级（降低审批人数属于安全边界变更）。
- `market-agent-grant`：`requiredApproverCount` 由 `1` 改为 `SEC_APPROVAL_FOUR_EYES_COUNT`（2）。
- `market-listing-review`：`requiredApproverCount` 由 `1` 改为 `SEC_APPROVAL_FOUR_EYES_COUNT`（2）。
- `market-automation-subscribe` 保持 `1`（本卡范围仅 listing/grant；订阅沿用既有单票契约）。
- `market-grant-bulk-revoke` / `market-install` 未改动。

### 2.2 `governance/src/sec-approvals.ts`

1. **计数读取兼容**：新增 `requiredApproverCountOf(row)`。
   - 库内合法值（历史 `1` 或新写 `2`）原样使用；
   - 缺失/损坏值回落到该 kind 的当前配置（grant/listing=2），而不是 1，避免坏数据被当作“一票即过”。
2. **通过判定改为“不同主体数”**：新增 `distinctApproverCount(db, approvalId)`，按 `count(DISTINCT lower(btrim(approver_id)))` 统计 `APPROVE` 决策行。
   - `approved` 条件从“`approvals_received` 自增到 required”改为“不同主体数 ≥ required”；
   - `approvals_received` 仅作为展示投影写入，不再单独决定是否通过；
   - 第一票后 `status=PENDING`、`activation_state=N/A`；第二票不同主体后才 `APPROVED` 并写入 `activationOnApprove`（`ACTIVATION_PENDING`）。
3. **同一人第二票拒绝**：
   - `decide` 在插入前按 `lower(btrim(approver_id))` 查重；四眼场景命中既有 APPROVE 时返回 `409 APPROVAL_SECOND_APPROVER_REQUIRED`（details.reason=`SAME_APPROVER`）；
   - DB 唯一索引冲突（23505）同样映射为上述码；
   - `decision-nonce` 阶段也拒绝已投过 APPROVE 的人再次取票，避免无意义 nonce。
4. **申请人自批（SoD）**：保留并复用既有 `sodPrincipalsOf` 检查；`APPROVE` 与 `REJECT`、admin、nonce 下发、decide 全部生效，错误码 `403 APPROVAL_SOD_VIOLATION`。
5. **进度字段**：
   - 决策响应新增 `approvalsRemaining`、`distinctApprovers`、`secondApproverRequired`、`pendingCode`；
   - 详情新增 `distinctApproverCount`、`approvalsRemaining`、`secondApproverRequired`、`pendingCode`；
   - 列表/摘要新增 `approvalsRemaining`；
   - 第一票的 `canDecide` 对已投票者为 `false`。
6. **审计 / outbox**：
   - 第一票审计 `reason=APPROVAL_PARTIALLY_APPROVED`，`dataScope` 含 required/received/distinct/remaining/pendingCode；
   - 第二票审计 `reason=APPROVAL_DECIDED`，含 `distinctApprovers=2`；
   - `approval.decided.v1` 事件携带 `approvalsReceived`、`requiredApproverCount`、`distinctApprovers`、`pendingCode`。
7. **附带修复（本次测试发现）**：`listApprovals` 在仅按 `status=APPROVED` 等（不含 PENDING/EXPIRED）过滤时会多绑定一个未使用的 `$n` 时间参数，PostgreSQL 报 `could not determine data type of parameter $n`（HTTP 500）。改为仅在需要时间投影时追加参数。这是读路径缺陷修复，不改变四眼语义；由本卡测试覆盖。

### 2.3 `approval_decisions` 唯一性

- 既有 DB 唯一索引 `approval_decisions_approver_uq (approval_id, approver_id) WHERE approver_id IS NOT NULL` 保留，作为数据库兜底（测试验证重复 INSERT → `23505`）。
- 应用层在插入前用 `lower(btrim(approver_id))` 归一查重，覆盖大小写/首尾空格变体；四眼额外拒绝“同一人第二票”。
- 本卡**未新增迁移**：不引入新的函数索引，避免部署期因历史大小写重复数据导致索引创建失败；生产写路径由 `test/sec-approvals-boundary.test.mjs` 约束为仅 `sec-approvals.ts`（及 S4 `action-execution.ts`），应用层归一检查是实际闸门。该残余风险已登记，见 §7。

## 3. 行为矩阵

| 场景 | 结果 |
|---|---|
| grant/listing 0 票 | `PENDING`，`activation=N/A` |
| grant/listing 第 1 票（非申请人） | `200`，`PENDING`，`activation=N/A`，`approvalsReceived=1/2`，`pendingCode=APPROVAL_SECOND_APPROVER_REQUIRED` |
| grant/listing 第 2 票（不同主体、非申请人） | `200`，`APPROVED`，`activation=ACTIVATION_PENDING`，`distinctApprovers=2` |
| 同一人用新 nonce 投第二票 | `409 APPROVAL_SECOND_APPROVER_REQUIRED`，状态不变、票数不变、nonce 不消费 |
| 同一人大小写/空格变体再取 nonce | `409 APPROVAL_SECOND_APPROVER_REQUIRED` |
| 申请人（含 admin 角色）自批 | `403 APPROVAL_SOD_VIOLATION`，不产生 decision |
| 第 2 票 `expectedPayloadHash` 不符 | `409 GRANT_APPROVAL_PAYLOAD_MISMATCH`，仍 `PENDING`、1 票、nonce 不消费；同 nonce 修正后可完成 |
| 第 2 票前存储 payload 被篡改 | `409 GRANT_APPROVAL_PAYLOAD_MISMATCH` + `details.status=STALE`，`STALE`/`N/A`，不产生第 2 票 |
| 历史行 `required_approver_count=1` | 一票即 `APPROVED`/`ACTIVATION_PENDING`；读取投影 `requiredApproverCount=1`、`approvalsRemaining=0` |
| 任意 REJECT | `REJECTED`（一票否决，四眼同样适用） |

## 4. 测试证据

环境：Windows，Node.js v24.19.0，`embedded-postgres` 18.4（本地真实 PostgreSQL 实例，非生产），`tsx` 加载 TypeScript 源码。

新增测试文件：`governance/test/sec-approvals-four-eye.test.mjs`（10 个用例）。

```powershell
cd 'E:\work\deepseek harness\governance'
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-four-eye.test.mjs
```

结果：`tests 10 / pass 10 / fail 0`。覆盖：

1. 配置：listing/grant=2，订阅=1；
2. grant 第一票不通过（PENDING/N/A、1/2 进度、审计与 outbox 明确码）；
3. 同一人第二票拒绝（decide + nonce + 大小写空格变体；不同主体仍可补票）；
4. 两名不同主体 2/2 通过（ACTIVATION_PENDING、审计/outbox 记录两名主体）；
5. 申请人自批拒绝（admin 同样受限；第一票后仍不能补位）；
6. 第二票 payloadHash 不符的行为与修正重试；
7. payload 篡改 → STALE；
8. listing 同样四眼；
9. 历史 `count=1` 兼容（含列表/详情读取投影）；
10. `approval_decisions` 唯一索引 23505 兜底。

回归套件（均通过）：

| 套件 | 结果 |
|---|---|
| `test/sec-approvals-decide.test.mjs` | 13/13 pass |
| `test/sec-approvals-lifecycle.test.mjs` | 10/10 pass（含四眼第二票后再 invalidate/consume） |
| `test/sec-approvals-auth-disabled.test.mjs` | 4/4 pass（成功决策改用单票订阅 kind；dev 自批仍 403） |
| `test/sec-approvals-create.test.mjs` | 9/9 pass |
| `test/sec-approvals-arc04.test.mjs` | 5/5 pass |
| `test/sec-approvals-boundary.test.mjs` | 4/4 pass（写路径边界未破坏） |
| `test/sec-approvals-migration.test.mjs` | 8/8 pass |
| `test/sec-approvals-number.test.mjs` | 6/6 pass |
| `test/market-grant.test.mjs` | 15/15 pass（审批助手改为双人各一票；listing E2E 双 reviewer） |
| `test/market-listing.test.mjs` | 11/11 pass |

类型检查：

```powershell
& "C:\Program Files\nodejs\node.exe" node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
# exit=0
```

## 5. 兼容性与回滚

- **历史数据**：审批是否通过取决于该行 `required_approver_count`，历史 `1` 行不会被新配置追溯为 2；读取响应按行内值返回 `requiredApproverCount`。无需数据回填，未新增 schema 变更。
- **代码回滚**：revert 本次提交即可。若已产生 `required_approver_count=2` 的 PENDING 行，回滚后旧代码按 `required_approver_count` 读取仍会要求 2 票；如需收口，可由 Human 授权的运维按既有治理流程撤销/失效，不做隐式改写。
- **无迁移**：本卡不新增/修改 SQL 迁移，部署回滚不涉及 schema 回退。

## 6. 未覆盖 / NOT RUN

以下项目本卡**未执行**，不得作为验收结论：

1. **生产部署**：未部署到任何环境，未重启服务。
2. **真实双人四眼验收**：未使用两名真实生产账号完成 listing/grant 全链路审批。
3. **生产数据兼容验证**：未对生产库历史 `count=1` 行做抽样读取（本地嵌入式 PG 已覆盖逻辑）。
4. **全量 `npm test` / `test:core`**：未执行；仅执行了与审批/Listing/Grant 直接相关的套件。
5. **浏览器 UI / 控制台审批页面**：未验证；本次只覆盖 HTTP/进程内 API 与响应字段。
6. **并发双人同时决策**：未做独立并发压测；代码依赖 `SELECT … FOR UPDATE` 串行化，已有逻辑性保护但未专项压测。
7. **数据库大小写变体直写的 DB 级拦截**：现有唯一索引大小写敏感；生产写路径受边界测试约束，仅在应用层归一拒绝。见 §7 残余风险。

## 7. 残余风险与边界

- **生产准入未改变**：本次仅完成代码与测试；`docs/planning/EAAGP-PHASE2-P1-场景B收口-2026-11-27.md` 的生产准入结论仍为 `NOT ADMITTED`。真实四眼 + 正式策略登记仍需 Human 另行授权与验收。
- **不存在运行时降级开关**：四眼计数写死在代码注册表，避免环境变量把 2 降为 1；变更必须走代码评审与部署授权。
- **DB 唯一索引大小写敏感**：`(approval_id, approver_id)` 唯一索引无法阻止仅大小写不同的两条直写；应用层 `lower(btrim())` 已覆盖，且边界测试保证只有 SEC 审批模块写这些表。若未来引入第二写路径或直接 SQL 运维，应在部署窗口评估追加 `lower(btrim(approver_id))` 唯一索引（需先处理历史重复）。
- **测试夹具声明**：全部测试使用嵌入式 PostgreSQL 与测试身份（`u.approver.a/b`、`u.reviewer.a/b` 等），不是生产账号，不构成生产验收结论。

## 8. 复现与证据位置

- 源码：`governance/src/sec-approval-kinds.ts`、`governance/src/sec-approvals.ts`
- 测试：`governance/test/sec-approvals-four-eye.test.mjs`（新增）；既有相关测试按双人语义更新
- 本地测试日志（不提交）：`.tmp-four-eye-test.log`、`.tmp-decide-test.log`、`.tmp-sec-regression-2.log`、`.tmp-market-grant-test.log`
- 提交：本文件与源码/测试同一提交（精确路径见交付消息的 commit 记录）；**未 push**
