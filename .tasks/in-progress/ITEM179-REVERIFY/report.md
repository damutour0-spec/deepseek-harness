# item 179 A/C 复验（PR #155）

- 结论：**PASS**。不构成 M3 或生产准入。
- 复验树：`c27fdcca16c6c286872fd55c878b8490fac4ee8d`（PR #155 head，分支 `fix/item179-grant-subject-20261224`）。
- 基线：`9b4322b22360e63c1dda1432b040f7fdd060cf65`（`feat/eaagp001-ontology-skill`）。
- 工作区：本机 F: `albatross`，本地分支 `docs/item179-ac-reverify-20261224`。未使用 B 线 worktree `.wt-item179`。未改产品、未推 PR #155 分支、未合并、未碰生产。
- 环境：Windows，Node v24.19.0。治理依赖在 `governance/` 执行 `npm ci --ignore-scripts`。请求的 LAB 库是一次性 Docker `postgres:18`（PostgreSQL 18.7），只绑定 `127.0.0.1`，结束时删除容器。

## 1. 范围

PR #155 相对 `9b4322b` 只有这两次提交：`b108a61`（实现）和 `c27fdcc`（B 线本地 LAB 记录）。`git diff --name-only 9b4322b...c27fdcca` 为 13 个文件：

- `governance/src/grant-authority.ts`
- `governance/src/pdp.ts`
- `governance/src/tools/tool-invocation.ts`
- `governance/src/runtime-identity/authority.ts`
- `governance/src/integrations/erp-decisions.ts`
- `governance/src/integrations/erp-mcp-http.ts`
- `governance/src/integrations/erp-types.ts`
- `governance/src/integrations/erp-write.ts`
- `governance/src/integrations/qms-mcp-http.ts`
- `governance/src/integrations/qms-mcp-server.ts`
- `governance/test/gapc-p0-05-grant-authority.test.mjs`
- `docs/contracts/gapc-p0-05-decision-grant-authority.md`（第 12 节）
- `docs/ops/item179-grant-subject-mismatch-fix-20261224.md`

未出现：`market/grant.ts`、`fleet-v1.ts`、`assignment-grant.ts`、`task-run-revocation.ts`、`delivery/session-api.ts`、v72–v82 迁移文本、`migrations.mjs`、node-agent、`release.CONSUMABLE`。无迁移、无数据变更。回滚是 revert 这两次提交。

## 2. 语义

`evaluateGrantAuthority` 先处理租户缺失、不存在、跨租户、`REVOKED`、过期、非 `ACTIVE`、未生效，然后才做主体核对。主体核对只在调用方传入 `callerOrgPositionIds`（含空数组）时发生。Grant 必须是 `ORG_POSITION`、`subject_digest` 非空、岗位集合非空，且 Grant 的全部岗位都属于调用者/会话岗位集合。否则 `GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny` / `consumerGuidance=DENY_ONLY`。未传入岗位集合的 assignment、dispatch、fleet 调用保持原判定。

QMS 把 Manifest principal 或 `session.orgPositionId` 放进会话上下文，工具门把这个集合传给 PDP。ERP 从 RIT session / auth 上下文带 `orgPositionIds`。请求体不能自报岗位。空集合按不匹配拒绝本次调用。

## 3. LAB

命令是仓库内 `.tasks/in-progress/P0-07-B-LAB/run-lab.mjs`。`AUTH_DISABLED=false`。QMS 由 `buildGovernanceApp` 注册 `registerQmsMcpRoutes`（`/api/v1/integrations/qms/mcp`，registered=true）。迁移 88 个文件，末项 `migration-v82-runtime-assignment-grant-unique.sql`。

探针默认先起 embedded Postgres。这次为了走任务指定的 Docker `postgres:18`，工作副本在 `openDatabase` 里对 `P007B_FORCE_DOCKER=1` 直接跳过 embedded。判定条件没有改。为了留下 q3 的调用前快照和 `authz_log`，工作副本多查了这两项，同样不改变 PASS/FAIL 条件。跑完后 `run-lab.mjs`、探针自己的 `report.md` 和 `evidence/results.json` 已还原到 `c27fdcca`。

同一探针在 embedded PostgreSQL 18.4 上也是 13/13。下面以 Docker 18.7 为准。

| id | 结果 | 本次核对 |
|---|---|---|
| q1-permit | PASS | Decision `PERMIT` / `EXPLICIT_ALLOW`；会话 `READY`；成功调用 1；`isError=false` |
| q1-stop | PASS | `GRANT_REVOKED` / `pol.grant.revoked.stop`；epoch 2；会话 `TERMINATED`；Lease `REVOKED`；TaskRun `TERMINATION_REQUESTED` |
| q1-deny-only | PASS | `GRANT_NOT_FOUND` / `pol.grant.not_found.deny`；会话 `READY`；Lease `ACTIVE` |
| q1-non-terminating | PASS | 会话保持 `READY` |
| q3-cross-tenant-qms | PASS | 未认证 401；跨租户 403；调用前后 invocation 都是 0；会话 `READY` |
| q3-no-policy-subject | PASS | HTTP 200 且 `isError=true`；Decision `DENY` / `NO_MATCHING_POLICY`；成功调用 0；会话 `READY` |
| q3-cross-tenant-session | PASS | 探针判定通过（跨租户 Manifest 404，viewer 拒绝） |
| q3-non-grantee-position | PASS | 见下 |
| q4-c-cascade | PASS | 会话 `TERMINATED`；Lease `REVOKED`；TaskRun `TERMINATION_REQUESTED` |
| q2-no-session-target / q2-hook-failure / q2-skipped-task-runs / q2-human-read | PASS | 探针 13 项之一，控制台逐项 PASS |

### q3-non-grantee-position

同租户节点 `node-nopolicy` 自己有 `qms.tool.invoke` allow。会话 Manifest principal 岗位是 `pos.p007b.lab`。Grant `agr.lab.nongrantee` 的岗位是 `pos.only-grantee`，状态仍为 `ACTIVE`。

调用前：会话 `READY`，Lease `ACTIVE`，TaskRun `RUNNING`，成功调用 0，拒绝台账 0。

调用后：

- JSON-RPC HTTP 200，`result.isError=true`，`TOOL_DENIED`，`reasonCode=GRANT_SUBJECT_MISMATCH`。
- `authorization_decisions`：`ad_tool_71fb27f2293bf73397e240ef9636bd69`，`DENY`，`pol.grant.subject_mismatch.deny`，`grant_id=agr.lab.nongrantee`，`revocation_epoch=1`，`grant_status=ACTIVE`。PDP Decision ID `dec_62d87939-9bd0-4f59-858b-214d5b044b27`。
- 成功 `tool_invocations` 仍为 0。拒绝台账 1 条（`tinv_ffe339e6501d573399fcb3a4505dd866`，`DENIED`），工具没有执行成功。
- 会话仍 `READY`，Lease 仍 `ACTIVE`，TaskRun 仍 `RUNNING`，epoch 仍为 1。
- 按该 Decision ID 查 `authz_log` 为 0 行。`DENY_ONLY` 在 `session-grant-decision.ts` 写终止审计之前返回，所以没有 `SESSION_GRANT_DECISION_TERMINATED`。保留的审计是 Decision 行和这条拒绝台账。

原始行在 `evidence/docker-results.json`（探针已去掉 nonce/token）。`evidence/probe-generated-report.md` 的表格与这次计数一致；它正文里的「产品观察」是探针模板的旧句子，不要当成这次结论。

## 4. 测试

| 命令 | 结果 |
|---|---|
| `gapc-p0-05-grant-authority.test.mjs` | 19/19 |
| `p1-16-qms-mcp-http.test.mjs` | 19/19 |
| `gapc-p0-07-b-session-decision.test.mjs`、`p1-tool-asset-v2.test.mjs`、`gapc-p0-06-assignment-grant-snapshot.test.mjs`、`gapc-p0-06-migrations.test.mjs`、`gapc-p0-07-run-revocation.test.mjs`、`gapc-p0-05-grant-decisions-db.test.mjs`、`gapc-p0-04-grant-authority.test.mjs`、`acx-run-td-02-task-definition.test.mjs`、`p07-erp-mcp-decisions-db.test.mjs`、`p17-rit-pep.test.mjs` | 合计 89/89，fail 0，skipped 0 |
| `tsc --noEmit -p governance/tsconfig.json` | exit 0 |
| `git diff --check` | exit 0 |

89 项里包含 P0-07 B 的 STOP / `DENY_ONLY` / CA-2 负向、P0-06 `grantSnapshot`、P0-07 RUN 的 STOP 与 `DENY_ONLY` 不终止、TD-02。命令记录在 `logs/commands.txt`，回归输出在 `logs/regression-utf8.txt`。

## 5. NOT RUN

- 真实 RIT 设备证书、真实 QMS/MySQL、真实 ERP。LAB 的 QMS 是 `QMS_DB_MODE=mock`。
- 生产、12-25 部署、PG16、UI、仓库根目录完整 `npm test` / `test:ui`。
- 本复验不写 `release.CONSUMABLE`，不改开关。

## 6. 给 Owner 的冻结门

复验通过。item 179 的非 Grant 岗位调用被 `GRANT_SUBJECT_MISMATCH` 拒绝且不终止会话。item 169 / CA-2 的无权限主体负向在 `q3-no-policy-subject` 和 `q3-cross-tenant-qms` 上仍然拒绝。建议在 12-25 16:00 冻结前由 Owner 决定是否合入 PR #155。本证据 PR 只增加本目录，不合并。
