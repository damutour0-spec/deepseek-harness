# P0-07 B 联合 LAB 报告

- 执行树：mainline `01a6461`（含 P0-05 #143、P0-06 #146、P0-07 RUN #147、PR-B #151、PR-C #156、item179 #155、LEASE-M3 #159）。
- 本 LAB 的 q4 已按 PR-C 后语义（C revokeGrant 只写授权状态、不级联）；q3 按 item 179 主体核对（GRANT_SUBJECT_MISMATCH/DENY_ONLY）。
- 认证：`AUTH_DISABLED=false`。QMS 走生产装配 `buildGovernanceApp` → `registerQmsMcpRoutes`（未注入 createRuntime）。
- 数据库：embedded-postgres / PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit

- 迁移：88 个文件，末项 `migration-v82-runtime-assignment-grant-unique.sql`。
- 路由注册：`/api/v1/integrations/qms/mcp` registered=true。
- 结论计数：PASS 13 / FAIL 0 / NOT RUN 0。

| id | verdict | title |
|---|---|---|
| q1-permit | PASS | ACTIVE Grant + policy allow：QMS 工具执行，会话不终止 |
| q1-stop | PASS | QMS 工具门 Grant STOP DENY：会话终止、Lease REVOKED、TaskRun TERMINATION_REQUESTED |
| q1-deny-only | PASS | DENY_ONLY（Grant 不存在）：拒绝本次调用，不终止 |
| q1-non-terminating | PASS | 策略不匹配 / 旧 ALLOW / 无 Decision：不终止 |
| q2-no-session-target | PASS | 无 Session 证据：NO_SESSION_TARGET，不猜测终止 |
| q2-hook-failure | PASS | 注入决策存储 connect 失败 → 503 AUTHORIZATION_DECISION_UNAVAILABLE / 审计 CONSUME_FAILED，不放行（非 B→RUN 502） |
| q2-skipped-task-runs | PASS | grant 不匹配的在途 TaskRun 进入 skippedTaskRuns，不提交终止 |
| q2-human-read | PASS | 认证开启：human admin 列/读会话 200；未认证 401；viewer 与跨租户拒绝 |
| q3-cross-tenant-qms | PASS | 跨租户 / 未认证 QMS：401/403，无 tool invocation，会话不变 |
| q3-no-policy-subject | PASS | 同租户无 qms policy 的节点：PDP/工具门拒绝，不执行工具，不终止 |
| q3-cross-tenant-session | PASS | 跨租户 human 读 Manifest 404；无 mkt.session.read 的 viewer 拒绝 |
| q3-non-grantee-position | PASS | 持 policy 但非 Grant 岗位节点 → GRANT_SUBJECT_MISMATCH/DENY_ONLY（不执行、不终止） |
| q4-c-cascade | PASS | PR-C 后 C revokeGrant 只写授权状态；B 消费新 DENY 终止/释放/提交 RUN、幂等、不改历史 result/digest |

原始请求/响应与库快照：`evidence/results.json`（nonce/token 已脱敏）。

## 产品观察（本 LAB 不改产品）

- `q3-non-grantee-position`（item 179 修复后）：同租户节点即使自有 `qms.tool.invoke` allow policy，只要其会话岗位不在 Grant `orgPositionIds` 内，即被 `GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny` / `DENY_ONLY` 拒绝；无成功 tool invocation，Session 保持 READY、不终止。Grant 岗位匹配仍 PERMIT；无 policy 节点仍被拒。

## NOT RUN

- 真实 RIT 设备证书与真实 QMS/MySQL（本 LAB 的 QMS 适配器是 `QMS_DB_MODE=mock`）。
- 生产、12-25 部署窗口、PG16、UI、完整 `npm test`。
- 不构成 M3 或生产准入。

