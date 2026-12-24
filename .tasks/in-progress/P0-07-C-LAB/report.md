# P0-07 C 联合 LAB 报告

- 执行树：临时分支 `lab/p0-07-c-verify` @ `ec8e35077882d0721b390c05c9774b13ab73f979`。
- 该树是 `git fetch` 后的 mainline `origin/feat/eaagp001-ontology-skill` 再合并 PR #156 head `f5c7acc`。没有推回 PR #156，没有改产品代码。
- 已获取的 mainline：`efb2849f4812ea5773c7597a69a233f2594f9e47`。
- 认证：`AUTH_DISABLED=false`。QMS 走 `buildGovernanceApp` 注册的工具门，Decision 由 PDP 现铸。脚本不调用 `recordToolDecision`。
- 数据库：docker-postgres:18 / PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
- 迁移：88 个文件，末项 `migration-v82-runtime-assignment-grant-unique.sql`。
- 路由：`/api/v1/integrations/qms/mcp` registered=true。
- 结论计数：PASS 8 / FAIL 0 / NOT RUN 1。

| id | verdict | title |
|---|---|---|
| c1-revoke-c-only | PASS | C revokeGrant 只写 Grant/订阅/审计/outbox，会话租约 TaskRun 零更新，重放不二次递增 |
| c2-real-deny | PASS | 撤权后真实 QMS 工具门新 DENY，B 消费终止会话/租约/TaskRun，旧 ALLOW 不重放 |
| c3-deny-only-not-found | PASS | GRANT_NOT_FOUND DENY_ONLY：拒绝本次调用，不终止，无成功执行 |
| c4-subject-mismatch | PASS | 同租户非 Grant 岗位节点自有 policy：GRANT_SUBJECT_MISMATCH DENY_ONLY，不终止 |
| c4-cross-tenant | PASS | 跨租户/未认证 QMS 与 Manifest 失败关闭，无 tool invocation，不终止 |
| c5-assignment-drain | PASS | 受影响 Assignment 投影 draining 且新 TaskRun 0 行；另一 Grant 仍可创建 TaskRun |
| c6-b10-subscription | PASS | 订阅更新失败整笔回滚，解除后重试成功且再次调用幂等 |
| c6-pdp-unreachable | PASS | PDP policy 表不可读：无成功执行、无新业务结果、会话不终止 |
| c-not-run-external | NOT RUN | 真实 RIT/QMS/ERP、生产、PG16、UI、完整 npm test、GRANT_TENANT_REQUIRED 工具门 |

请求、响应和库快照在 `evidence/results.json`。nonce 和 token 已脱敏。

## 覆盖

- c1：真实 `revokeGrant`。断言 Grant CAS REVOKED、epoch+1、revision+1、审计、outbox 七字段、订阅 REVOKED。写触发器证明撤权事务没有更新 session/lease/task_run/binding/assignment/decision。历史 Release/Artifact/TaskRun 行不变。第二次调用幂等。
- c2：撤权前真实 QMS 调用得到 PERMIT。撤权后旧 ALLOW 经 session-api 返回 `DECISION_NOT_DENY`。随后同一会话的真实 QMS 调用现铸 `GRANT_REVOKED` / `pol.grant.revoked.stop`。生产工具门用与 session-api 相同的消费函数终止会话和租约，并把 TaskRun 收到 `TERMINATION_REQUESTED`。session-api 再消费同一 Decision ID。
- c3：缺失 Grant 的真实 QMS 调用得到 `GRANT_NOT_FOUND` DENY_ONLY。
- c4：持有自身 qms policy、但会话岗位不是 Grant 岗位的节点得到 `GRANT_SUBJECT_MISMATCH`。跨租户节点和未认证调用被拒绝。跨租户 human 读 Manifest 为 404。
- c5：撤权后向受影响 Assignment 创建 TaskRun，走 RUN 的 Grant 拒绝和 draining 投影。另一 Grant 的 Assignment 仍创建出新 TaskRun。
- c6：订阅 BEFORE UPDATE 触发器抛错，撤权整笔回滚；去掉触发器后重试成功，再调用幂等。PDP 读取的 `policy` 表在调用期间被改名，真实 QMS 调用失败关闭，随后表名恢复。

## 观察

- 工具门到达后的 DENY（`GRANT_NOT_FOUND`、`GRANT_SUBJECT_MISMATCH`）会写一行 `tool_invocations.status=DENIED`，`result_status` 不是 `SUCCEEDED`，适配器没有执行，会话保持 READY。跨租户和未认证请求在工具门之前被拒绝，`tool_invocations` 行数保持 0。
- PDP 的 `policy` 表被改名时，QMS HTTP 状态是 200，JSON-RPC 结果里的 reason 是 `AUTHORIZATION_UNAVAILABLE`。没有成功执行，TaskRun 结果和会话状态都没有变。这不是产品缺陷记录；C 撤权路径按上述断言通过。

## NOT RUN

- 真实 RIT 设备证书、真实 QMS MySQL、真实 ERP。本 LAB 的 QMS 适配器是 `QMS_DB_MODE=mock`。ERP HTTP 工具门没有单独调用；QMS 与 ERP 共用 `evaluateToolDecision`。
- `GRANT_TENANT_REQUIRED` 没有从 QMS/ERP 工具门打到：这两条生产路径在认证主体上总是带租户。未另造一条绕过工具门的 Decision。
- 生产、12-25 部署窗口、PG16、UI、完整 `npm test`。
- 不构成 M3 或生产准入。
