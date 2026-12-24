# ACX-B-M3 B 线验证证据（2026-12-24）

- 主线：`01a6461`（含 P0-05 #143、P0-06 #146、P0-07 RUN #147、PR-B #151、PR-C #156、item179 #155、LEASE-M3 #159）
- 分支：`docs/acx-b-m3-20261224`
- 环境：Windows Node v24.19.0；embedded PostgreSQL 18.4（一次性数据目录/全量迁移至 v82）；`AUTH_DISABLED=false`；真实 Fastify `buildGovernanceApp` + `registerQmsMcpRoutes`；真实 RIT（`issueRuntimeIdentity`）；QMS adapter=**mock**（非真实 QMS）；`app.inject` 走真实 HTTP 路由（非外部网络）
- 脚本：`.tasks/in-progress/P0-07-B-LAB/run-lab.mjs`（A/C 可复跑；无需 Docker；B 已更新 q4 以匹配 PR-C 后语义）
- 不连生产/不使用真实 QMS/ERP；不部署、不改开关

## 1. 结果（2026-12-24 14:03–14:04 CST）
**13 PASS / 0 FAIL**（`evidence/results.json` 已更新；`report.md` 为同次运行输出）

| 用例 | 结果 | 对应 M |
|---|---|---|
| q1-permit（ACTIVE Grant + policy allow → QMS 执行，会话不终止） | PASS | M1 |
| q1-stop（工具门 Grant STOP DENY → 会话 TERMINATED、Lease REVOKED、TaskRun TERMINATION_REQUESTED） | PASS | M2/M7 |
| q1-deny-only（DENY_ONLY → 仅拒本次，不终止） | PASS | M4 |
| q1-non-terminating（策略不匹配/旧 ALLOW/无 Decision → 不终止） | PASS | M3/M4 |
| q2-no-session-target（无 Session 证据 → NO_SESSION_TARGET，不猜终止） | PASS | M7 |
| q2-hook-failure（注入 connect 失败 → 审计 CONSUME_FAILED，不放行） | PASS | M7/M8 |
| q2-skipped-task-runs（grant 不匹配的在途 TaskRun → skippedTaskRuns，不提交） | PASS | M7 |
| q2-human-read（human 列/读 200；未认证 401；viewer/跨租户拒绝） | PASS | M6 |
| q3-cross-tenant-qms（跨租户/未认证 QMS 401/403、无成功 tool invocation、会话不变） | PASS | M6 |
| q3-no-policy-subject（无 policy 节点拒绝、不执行、不终止） | PASS | M6 |
| q3-cross-tenant-session（跨租户 Manifest 404；无权限 viewer 拒绝） | PASS | M6 |
| **q3-non-grantee-position**（持 policy 但非 Grant 岗位节点 → 拒绝） | PASS | M5 |
| **q4-c-cascade**（PR-C 后 C `revokeGrant` 只写授权状态；B 消费新 DENY 终止/释放/提交 RUN、幂等、不改历史 result/digest） | PASS | M2/M9/M10 |

### q4 说明（PR-C 后语义）
- `revokeGrant` 为 **真实 C `market/grant.ts` 撤权**（非 fixture）；PR-C #156 后 C 只写 `market_grant`（REVOKED/epoch=2/revision=2），**不再级联写 session/lease**：
  - revoke 后：Session **READY** / Lease **ACTIVE**（`afterCascade`）→ 证明 C 不再级联；
  - B 消费新 DENY `ad_tool_*`（`pol.grant.revoked.stop`/STOP）→ Session **TERMINATED**（epoch 1→2）、Lease **REVOKED**（generation 1→2）、TaskRun `TERMINATION_REQUESTED`、审计 `SESSION_GRANT_DECISION_TERMINATED`/`RUN_SUBMITTED`；
  - 重放 → `idempotentReplay=true`、`cascadeCompatibility=true`，不二次递增、不重复审计；
  - 历史 `result`/`assembly_digest` 前后一致。
- q1-stop 使用 `revokeGrantFixture` 模拟 C 撤权后新 DENY（B 消费路径）；q4 覆盖真实 `revokeGrant`。

## 2. 503/409 命名（B 线确认；与 A/C PR #160/LEASE-M3 §9 一致）
B 接受两侧现有映射、不要求 RUN 改名：
- RUN Grant 存储不可达：`503 AUTHORIZATION_DECISION_UNAVAILABLE`（detail `reason=GRANT_STORE_UNAVAILABLE`）
- B Grant 存储不可达：`503 AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`；Decision 存储不可达：`503 AUTHORIZATION_DECISION_UNAVAILABLE`
- B→RUN 失败：`502 AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED` + 审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`；不依赖 RUN 细分码
- 共享 409：`AUTHORIZATION_DECISION_EPOCH_STALE` / `..._EPOCH_MISMATCH` / `AUTHORIZATION_DECISION_STALE` / `..._GRANT_MISMATCH`
- 本 LAB 的 q2-hook-failure 覆盖 B→RUN 失败审计/不放行；RUN 侧细分 503 由 A/C M1–M10 PR #160 独立验证。

## 3. 未覆盖 / NOT RUN（如实）
- **真实外部 QMS/ERP 网络**：未连接；QMS adapter 为 mock；ERP 未纳入本次 lab（ERP 工具门由 P0-05/PR-B 定向测试覆盖；真实 ERP 外部 HTTP 未跑）
- **字面 ToolGrant 撤权全链**：q4 已用真实 C `revokeGrant` + B 消费 + RUN 收尾；但真实 RIT/节点 + 真实外部 QMS/ERP 的联合 LAB 仍需受控环境（item 182 残余）
- **真实 RIT 节点**：使用 `issueRuntimeIdentity` 签发的本地 RIT 走真实校验；外部节点未使用
- PG16/Docker、UI、完整 `npm test`/`test:ui`、生产部署/只读冒烟：NOT RUN
- 本证据为本地一次性 embedded PG + Fastify 真实路由；**不是生产验收**

## 4. A/C 复核/联合验证
- 复跑方式：在最新主线工作树根目录执行 `node --import tsx .tasks/in-progress/P0-07-B-LAB/run-lab.mjs`（embedded PG 自动启停；约 1–2 分钟）
- A/C 可只读复核本 PR 的 `run-lab.mjs` q4 变更 + 本次 `evidence/results.json` / 本证据；或使用 A/C 自己的 lab 脚本做独立联合验证
- 若 A/C 本地 lab 同样能跑 q3/q4，建议把 A/C 结果与 B 结果并列记录；真 RIT/QMS 写窗口由 Owner/B 另排
- A/C 复核通过后：item 182 残余（真实 RIT/ToolGrant 联合 LAB）保留；item 183 可按 A/C 规则关闭；不在本 PR 关闭 A/C item

## 5. 回滚/边界
- 仅改 `.tasks/in-progress/P0-07-B-LAB/run-lab.mjs` q4 断言（PR-C 后语义）+ 证据/结果；**不改产品代码/迁移/开关/生产**
- 回滚：revert 本 PR；无迁移/数据变更
