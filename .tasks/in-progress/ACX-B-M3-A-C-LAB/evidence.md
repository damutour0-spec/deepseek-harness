# ACX-B-M3 A/C 独立验证（2026-12-24）

- 基线：`feat/eaagp001-ontology-skill` @ `01a6461cd525ec5e27e373db3a6f5f3feb7ac4c1`
- 隔离库：Docker `postgres:18.7`（Debian 18.7-1.pgdg13+5），`127.0.0.1:55448`，库 `mfg_acx_b_m3_ac_lab`，跑完已删除容器。不是生产库。
- 迁移：`governance/db/migrations.mjs` 全量，末项 `migration-v82-runtime-assignment-grant-unique.sql`
- `AUTH_DISABLED=false`，`LEASE_ENFORCEMENT=enforce`
- 身份：进程内 Fastify `inject`。人类 admin/approver 走 `req.auth`；TaskRun `start`/`complete` 使用已注册夹具节点 `node.acx.m3.ac` 的 `nodeId`（路由 `requireNode`）。没有 mTLS 证书，没有真实 RIT。
- 受保护调用：真实 ERP MCP `tools/call` → 真实 PDP/PEP → `authorization_decisions`。ERP adapter 为 mock（响应 `adapterMode=mock`），不代表外部 ERP。
- 撤权：真实 C `revokeGrant`。终止：真实 B `createGrantStopDecisionHook` / `session-api`，真实 RUN `applyGrantDecisionToTaskRun`。
- 新 DENY 来自撤权或过期之后的下一次 `tools/call`。`recordToolDecision` 只用来种植「当前 Grant 仍有效时工具门不会发出的」历史 STOP 行（旧 epoch / 旧 DENY），不代替新 DENY。
- 不改产品、迁移、B/C/RUN 代码。不构成 M3 准入，不构成生产准入。
- 编号按本任务 M1–M10。计划 `docs/ops/acx-b-m3-plan-20261224.md` 的 M3 是「旧 ALLOW/旧 epoch 重放」，本报告把该项放在 M2。

原始脱敏结果：`runs/results.json`。脚本：`lab.mjs`。

## 矩阵

| ID | 结果 | 结论 |
|---|---|---|
| M1 | PASS | Active Grant `agr.ac.m1-f2472fd8` + 岗位匹配 → `erp.query_work_order` PERMIT，执行 1 次。Decision `ad_erp_a5ab280e45243abcbc0bb78428c13c5a`。Session 保持 READY，TaskRun 保持 RUNNING。 |
| M2 | PASS | C 撤权后新 DENY `GRANT_REVOKED` / `pol.grant.revoked.stop`；Session TERMINATED，Lease REVOKED，TaskRun `TERMINATION_REQUESTED`。旧 ALLOW → `DECISION_NOT_DENY`。Grant 仍 ACTIVE 时旧 DENY → 409 `AUTHORIZATION_DECISION_STALE`（B 与 RUN）。撤权后旧 epoch → 409 `AUTHORIZATION_DECISION_EPOCH_STALE`。更大 epoch → 409 `AUTHORIZATION_DECISION_EPOCH_MISMATCH`。工具在撤权后不再执行。 |
| M3 | PASS | `expires_at` 已过 → 新 DENY `GRANT_EXPIRED` / `pol.grant.expired.stop`，同一终止链，工具 0 次执行。 |
| M4 | PASS（`GRANT_NOT_FOUND`） | 缺失 Grant → `pol.grant.not_found.deny`，手工消费 `DENY_ONLY`，Session/Lease/TaskRun 不变，工具 0 次。 |
| M4 租户 | NOT RUN | `GRANT_TENANT_REQUIRED` 不能从 ERP 工具门构造：actor 在进 PDP 前必须有 tenant。`evaluateGrantAuthority(null, { expectedTenantId: null })` 静态结果是 `GRANT_TENANT_REQUIRED` / `pol.grant.tenant_required.deny`，这不是受保护调用。 |
| M5 | PASS | 同租户节点 `node.acx.m3.ac.other`，自有 allow policy `node-operator` / `erp-tool:*` / `erp.tool.invoke`，岗位 `pos.not-on-grant` → `GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny`，工具 0 次，Session 保持 READY。 |
| M6 | PASS | 未认证 401 `AUTHENTICATION_REQUIRED`；同租户无 `mkt.session.terminate` 403 `AUTHZ_DENIED`；跨租户 admin 404 `SESSION_NOT_FOUND`。Session 保持 READY。Decision 行仍在。 |
| M7 | PASS | Grant 存储故障时工具门 `AUTHORIZATION_UNAVAILABLE`，执行次数不增加，TaskRun 仍 RUNNING。无 Decision → 400 `AUTHORIZATION_DECISION_REQUIRED`。旧 ALLOW → `DECISION_NOT_DENY`。Lease 过期/撤销/旧 generation/无 ACTIVE binding → start 409，状态停在 DISPATCHING。旧 generation `/complete` → 409 `LEASE_GENERATION_STALE`，result 仍空。Session 已 TERMINATED 后新 TaskRun 409 `SESSION_TERMINATED`，`task_run` 与 binding 增量为 0。 |
| M8 | PASS（可构造项） | B Decision 存储不可达 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（reason `DECISION_STORE_UNAVAILABLE`），状态不变。B Grant 存储不可达 → 503 `AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`。RUN Grant 存储不可达 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（reason `GRANT_STORE_UNAVAILABLE`）。B→RUN 写入失败 → 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`（retryable）+ 审计 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`；同一 decisionId 重试后 TaskRun `TERMINATION_REQUESTED`。共享 409 见 M2。 |
| M9 | PASS | `package_release` / `build_artifact` digest 与 TaskRun `artifact_digest` / `assembly_digest` / `result` 在终止后未改写。 |
| M10 | PASS | `revokeGrant` 之后、B 消费之前：Grant `REVOKED` epoch 2，Session 仍 READY，Lease 仍 ACTIVE，TaskRun 仍 RUNNING；session/lease/task_run/binding/assignment/decision 行数不增。终止只出现在随后的新 DENY 消费。 |
| ToolGrant | NOT RUN | `public.tool_grant` 不存在。无签发/撤销端点，无 B 隔离库脚本。未用 mock 冒充 `TOOL_GRANT_INVALID`。Market Grant 链见 M2/M8/M10。 |
| QMS / 外部 HTTP | NOT RUN | 无受控 QMS MySQL 或 ERP DB HTTP。PG16、UI、full `npm test`、真实 RIT/mTLS 均未跑。 |

当次对象（`runs/results.json` `generatedAt` `2026-12-24T05:58:57.886Z`）：M2 Grant `agr.ac.m2-d78c5ebc`，旧 ALLOW `ad_erp_0d28503dba0c3f6ecdd84faac5e9949e`，新 DENY `ad_erp_ecfb5338ccfeaa0c8c03c2dc4d9b97c5`（`dec_624d5abf-4d07-45ad-b0b4-0d60b1f98faf`）。M8 Decision `ad_erp_76302b644ce6418f11545c3068d46a3d`。

## 503 映射

B 线已在 `docs/ops/acx-b-m3-plan-20261224.md` §3 确认，不要求 RUN 改名。本 PR 已把该确认写入：

- `docs/contracts/gapc-p0-07-run-revocation.md` §9
- `.tasks/in-progress/ACX-RUN-LEASE-M3/evidence.md`

可构造的 503/502 与本表 M8 一致。未改 RUN/B 产品代码。

## 与 B 证据

检查时没有 `acx-b-m3-verification` 或 ToolGrant 证据 PR。无法做交叉核对。未发现可构造路径上的产品缺陷。

需要 B 补的点：真实 RIT/节点上的 ToolGrant 撤权脚本或隔离库；QMS/ERP 外部 HTTP；若要与窗口口径对齐的 PG16 复跑。真实节点缓存路径上的旧 ALLOW 重放仍未在本 lab 覆盖。

## 复跑

在 `governance/` 下，Node 24，一次性 Postgres 18：

```text
AUTH_DISABLED=false
DATABASE_URL=postgres://mfg:<throwaway>@127.0.0.1:55448/mfg_acx_b_m3_ac_lab
node --import tsx ../.tasks/in-progress/ACX-B-M3-A-C-LAB/lab.mjs
```

容器名 `acx-b-m3-ac-lab-pg`。不要指向生产 `5432`。
