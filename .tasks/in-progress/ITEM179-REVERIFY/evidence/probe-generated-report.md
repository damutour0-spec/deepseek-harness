> 这是探针 `renderReport` 的原样输出。表格是这次 Docker `postgres:18` 运行的 13/13。下面「产品观察」仍是探针模板里的修复前说明，不是这次结果。判定以同目录 `../report.md` 和 `docker-results.json` 的 Decision 为准。文中执行树 `fb8c226` 是探针写死的；实际检出是 `c27fdcca`。

# P0-07 B 联合 LAB 报告

- 执行树：PR-B `fb8c226`（不修改、不推回 PR #151）。已 `git fetch` 主线 `4f9d9b3`。
- 主线比 PR-B 多的提交是文档和 P11 UI，本 LAB 的治理路径在 `fb8c226` 上已经包含 P0-05/P0-06/P0-07 RUN 与 v82。未把主线并入执行树，避免把产品差异混进证据。
- 认证：`AUTH_DISABLED=false`。QMS 走生产装配 `buildGovernanceApp` → `registerQmsMcpRoutes`（未注入 createRuntime）。
- 数据库：docker-postgres:18 / PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit
- embedded Postgres 未用：P007B_FORCE_DOCKER=1: skip embedded postgres and use docker postgres:18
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
| q2-hook-failure | PASS | 注入 connect 失败：审计 SESSION_GRANT_DECISION_CONSUME_FAILED，不放行 |
| q2-skipped-task-runs | PASS | grant 不匹配的在途 TaskRun 进入 skippedTaskRuns，不提交终止 |
| q2-human-read | PASS | 认证开启：human admin 列/读会话 200；未认证 401；viewer 与跨租户拒绝 |
| q3-cross-tenant-qms | PASS | 跨租户 / 未认证 QMS：401/403，无 tool invocation，会话不变 |
| q3-no-policy-subject | PASS | 同租户无 qms policy 的节点：PDP/工具门拒绝，不执行工具，不终止 |
| q3-cross-tenant-session | PASS | 跨租户 human 读 Manifest 404；无 mkt.session.read 的 viewer 拒绝 |
| q3-non-grantee-position | PASS | 探针：持 policy 但不在 Grant orgPosition 的节点调用 QMS |
| q4-c-cascade | PASS | C revokeGrant 级联后再消费：补审计、提交 RUN、不二次递增、不改历史 result/digest |

原始请求/响应与库快照：`evidence/results.json`（nonce/token 已脱敏）。

## 产品观察（本 LAB 不改产品）

- `q3-non-grantee-position`：同租户另一个已登记节点，只要自己有 `qms.tool.invoke` allow policy，就可以对「Grant 岗位不是自己」的仍有效会话执行 QMS 工具。工具门核对的是会话 Grant 是否仍有效，以及调用者 policy，不核对 `subject_json.orgPositionIds`。无 policy 的节点（`q3-no-policy-subject`）会被拒绝且不执行工具。

## NOT RUN

- 真实 RIT 设备证书与真实 QMS/MySQL（本 LAB 的 QMS 适配器是 `QMS_DB_MODE=mock`）。
- 生产、12-25 部署窗口、PG16、UI、完整 `npm test`。
- 不构成 M3 或生产准入。
