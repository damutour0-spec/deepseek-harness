# item 179 修复：Grant 主体核对（P0-05 evaluateGrantAuthority / 工具门）

- 分支：`fix/item179-grant-subject-20261224`；基线 `9b4322b`（含 PR-B #151）
- PR：**#155**（https://github.com/damutour0-spec/deepseek-harness/pull/155）
- 目的：修复 A/C LAB `q3-non-grantee-position`（同租户、持 `qms.tool.invoke` allow policy 的非 Grant 岗位节点可调用 Grant 会话）
- 范围：P0-05/PDP/工具门（QMS/ERP）主体核对；不改 Grant/Assignment/TaskRun 写入；不改 STOP 撤权语义；不部署/不碰生产/不改开关/无迁移

## 1. 根因
- `evaluateGrantAuthority` 只看租户/状态/撤权/过期/生效时间，不比较 Grant 主体；
- `evaluateDecision` 传 `grantId` 时未传调用者/会话主体岗位；
- QMS/ERP 工具门未把会话 Manifest principal / RIT 会话主体的 `orgPositionIds` 带入 Grant 判定；
- 结果：同租户节点只要自己有 allow policy，就能对“Grant 岗位不属于会话主体”的会话调用工具（q3 FAIL）。

## 2. 修复
- `grant-authority.ts`
  - 新增 `GRANT_SUBJECT_MISMATCH` + policy `pol.grant.subject_mismatch.deny`（`DENY_ONLY`）；
  - `evaluateGrantAuthority(..., { callerOrgPositionIds })`：**在撤权/过期/非 ACTIVE/未生效判定之后**核对 Grant 主体：
    - `subject_type` 必须 `ORG_POSITION`；`subject_digest` 必须非空；Grant `orgPositionIds` 非空；
    - 调用者/会话岗位集合必须非空，且 **Grant 的全部岗位 ∈ 调用者岗位集合**（多岗位）；
    - 不一致 → `GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny`；
    - 撤权/过期/非 ACTIVE 仍优先返回 STOP（不因主体不匹配漏掉终止/释放）。
- `pdp.ts`
  - `EvaluateInput.subjectOrgPositionIds`（服务端派生，非请求体）；缺省回退 `principal.attributes.orgPositionIds`；
  - 带 `grantId` 时把调用者岗位传入 `evaluateGrantAuthority`；Grant 失效 → 新 DENY，Decision 带 Decision ID/Policy ID/grant_id/epoch/reason。
- `tools/tool-invocation.ts`：`ToolActor.orgPositionIds` / `evaluateToolDecision({orgPositionIds})`；透传 `subjectOrgPositionIds`。
- QMS：`QmsResolvedSession`/`QmsMcpSessionContext` 增 `orgPositionIds`（Manifest principal / session.orgPositionId）；`qms-mcp-server` 工具门传会话岗位集合（缺省 `[]` → fail-closed）；`qmsActorFromAuth/RuntimeIdentity` 同步。
- ERP：`ErpActor.orgPositionIds`；`RuntimeSessionBinding.orgPositionIds`（Manifest principal / session）；`erpActorFromRuntimeIdentity`/`erpActorFromAuth`/`principalAuthContext` 透传；`erp-decisions` 工具门传 `subjectOrgPositionIds`。
- **DENY_ONLY**：主体不匹配只拒本次工具调用，不终止 Grant 持有者会话、不释放 Lease；STOP 路径（撤权/过期/非 ACTIVE）保持不变。
- 兼容：未带 `callerOrgPositionIds` 的既有内部 `evaluateGrantAuthority`（assignment/dispatch/fleet 只判 Grant 有效性）行为不变；P0-05 既有测试（无岗位的 fake principal）不变；生产工具门路径传会话/RIT 岗位。

## 3. 验证（本地实际执行；2026-12-24）
| 测试 | 结果 |
|---|---|
| `gapc-p0-05-grant-authority.test.mjs` | **19/19 PASS**（含新增主体核对：匹配/多岗位/空集合/非 ORG/空 digest/撤权优先 STOP；工具门主体不匹配 DENY + 匹配 PERMIT） |
| `p1-tool-asset-v2.test.mjs` | 11/11 PASS（QMS 工具门既有放行/负向） |
| `p1-16-qms-mcp-http.test.mjs` | PASS（既有 QMS） |
| `gapc-p0-07-b-session-decision.test.mjs` | 11/11 PASS（PR-B 行为未回退） |
| `tsc --noEmit` / `git diff --check` | PASS |
| 完整 batch（P0-05 DB/P0-06/P0-07 RUN/P0-04/Release/TD-02 等） | 见 PR 检查/追加记录；A/C 复验以 `.tasks/in-progress/P0-07-B-LAB/run-lab.mjs q3-non-grantee-position` 为准 |

### 3.1 B 线本地 LAB 实跑（2026-12-24 11:11 CST）
- 命令：`node --import tsx .tasks/in-progress/P0-07-B-LAB/run-lab.mjs`（embedded PostgreSQL 18.4；`AUTH_DISABLED=false`；QMS 默认 STOP hook；不连生产/不使用真实 QMS）
- 结果：**13 PASS / 0 FAIL**，其中 **`q3-non-grantee-position` PASS**（持 policy 但不在 Grant 岗位的节点被拒绝）
- 同批：q1-permit/STOP/DENY_ONLY/non-terminating、q2-human-read/hook-failure/skipped、q3-cross-tenant-qms/no-policy/cross-tenant-session、q4-c-cascade 全部 PASS
- 该次运行生成的 `.tasks/.../results.json` / `report.md` 已还原，不入 PR；A/C 复验以 A/C 环境为准
- 其余回归：`gapc-p0-05-grant-decisions-db` + `gapc-p0-06-assignment-grant-snapshot` + `gapc-p0-07-run-revocation` + `gapc-p0-07-b-session-decision` + `gapc-p0-04-grant-authority` + `acx-run-td-02-task-definition` + `p07-erp-mcp-decisions-db` + `p17-rit-pep`：**75/75 PASS**

## 4. A/C 复验入口
- 用 `P0-07-B-LAB/run-lab.mjs` 的 `q3-non-grantee-position`：
  - 同租户非 Grant 岗位节点（自有 allow policy）→ **DENY、无成功 tool invocation、Session 保持 READY（不终止）**；
  - Grant 岗位节点 → PERMIT；
  - 无 policy 节点 → 拒；
  - 跨租户/未认证 QMS 401/403 无 tool invocation；
  - Decision 保留：`GRANT_SUBJECT_MISMATCH` / `pol.grant.subject_mismatch.deny` / `DENY_ONLY` / grant_id / epoch；
  - 撤销 Grant 仍走 STOP（`pol.grant.revoked.stop`）→ 原 PR-B STOP 行为不回退。
- A/C 复验通过 → 关 item 179/169；12-25 T-4h 冻结/部署按 runbook；若 12-25 16:00 未完成须提前告知 Owner 调窗。

## 5. NOT RUN / 边界
- 本机无 Docker PG16 / A/C LAB 环境：真实 `q3-non-grantee-position` 由 A/C 复验（本 PR 本地仅 embedded PG/定向测试）；
- 真实 RIT/QMS/ERP 外部 E2E、生产部署、完整 `npm test`/`test:ui` NOT RUN；
- 未改 `market_grant`、`runtime_assignments`、`task_run`、迁移、开关、生产；回滚 = revert 本 PR（无迁移/无数据变更）。
