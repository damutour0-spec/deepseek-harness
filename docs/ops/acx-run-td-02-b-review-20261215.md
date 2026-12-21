# ACX-RUN-TD-02 B 线复核意见（PR #126，2026-12-15）

- 输入：PR #126 head `f101e3e`（base `853d638`），未合并
- 文件：`task-definition.ts`、`fleet-v1.ts`、`migration-v80-task-definition.sql`、`task-definition.md`、`design.md`、新测试 + 11 个既有测试适配
- 结论：**CONDITIONAL ACCEPT（设计/方向）；满足下列条件后可合入**
- 边界：未改 PDP/route-security/pep/session-api/node-agent；不写 release.CONSUMABLE；不称 M3/准入

## 1) 是否越界重造 Policy/Decision
**未越界重造**：
- 未改 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`；不产生 Decision
- `policy_snapshot` 复制 `role_package.policies` 现有形状；`authorization_snapshot` 镜像 Assignment/Grant；不建第二份 Policy/Decision 权威
- **需澄清（条件 C1）**：AC-M3 契约 §3.1 要求 B 提供 Policy ID/版本/digest + Action Registry；当前 `policy_snapshot` 仅 `rolePackageId/roleId/policies/policyDigest`。请二选一：
  - 证明 `role_package.policies` 已含上述 B 所需字段并写入契约；或
  - 在 `policy_snapshot` 增加 B 的 Policy ID/版本/digest + Action Registry（只读快照，不重造 Policy）
  - 明确“策略/授权快照不是 Decision；每次受保护调用仍需新 Decision”

## 2) 与 B 线 session-api/Decision 兼容
- 未改 `session-api.ts`/Decision 路径；兼容
- `authorization_snapshot.grantSnapshot` 当前基线为 `null`（P0-06 未合）；P0-06 后必须：
  - Assignment 有 `grant_id` 时，TD-02 装配要求 `grantSnapshot` 非空且完整；不得静默 `null`
  - 与 P0-06 快照列/digest/epoch 对齐
- `POST /api/v1/task-runs` 新增必填 `taskDefinitionVersionId` 是**破坏性 API 变更**：确认所有调用方/测试/控制台已更新；B 线无直接调用方需改
- 既有 C2 Lease 门禁与错误码顺序保持，同意

## 3) 11 个既有测试适配
**可接受**：
- diff 仅增加 `task-definition-fixture` 预置 + `taskDefinitionVersionId` 等；**未删除/跳过/放宽断言**（已查无 `skip`/`only`/删除 assert）
- C2 断言与错误码顺序保持；同意以 fixture 预置已装配版本的方式适配
- 条件：合并前 CI/Linux 回归须全绿；TD-02 的 PG16 覆盖仍为 NOT RUN/后续（ACX-B-M2 不在此列：其 PG16 已由 item 109 CI Docker 16.16 复跑，item 137 固定镜像 tag 为 `postgres:16.16`）

## 4) 迁移号/顺序（**必须修正**）
- 当前 PR 在 `migrations.mjs` 中把 `v80-task-definition` 紧接 `v78`，**v79 缺口**；v79 由 P0-03/PR #125 预留
- **#126 不得先于 #125 合并**；必须等 v79 合入后 rebase，最终顺序 `v78 → v79 → v80`
- **P0-06 迁移号冲突**：AC-M3 契约现写 P0-06 = v79 expand / v80 swap，与 P0-03 v79、TD-02 v80 冲突 → P0-06 必须改为 **v81 expand / v82 swap**，并同步修改：
  - `AC-M3-CONTRACT/contract.md`（B2/R4、迁移段、验收证据字段）
  - `design.md` 中“P0-06 v79/v80”表述
- #126 的 v80 文件本身为 expand-only、无 `DO $$`、不回填；同意

## 5) 其他
- 未写 `release.CONSUMABLE`；Task Definition 独立于 A 资产；历史 TaskRun 可空列不回填、dispatch/start 失败关闭；同意
- `TASK_DEFINITION_NOT_ASSEMBLED`/`ASSIGNMENT_MISMATCH` 等错误码/顺序与 C2 兼容；同意
- 未改 `AUTHZ_PEP_MODE`/`MARKET_*`/生产

## 6) 合入条件
1. C1 Policy 快照口径补齐/证明
2. C2 P0-06 后 `grantSnapshot` 非空要求
3. C3 v79 先合、#126 rebase；P0-06 迁移号改 v81/v82 并同步契约
4. C4 CI/回归全绿；PG16 NOT RUN 明示
满足后可合入；W3 继续按 P0-06→TD-02→LEASE-M3 顺序。
