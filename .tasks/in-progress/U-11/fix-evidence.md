# U-11 实施证据

- 日期：2026-12-04。
- 基线：`644eb0a5a1487956535352e5d74f0c7f1ef9a3c2`。
- 状态：IMPLEMENTED。不是 VERIFIED / ACCEPTED。
- 实施提交 SHA：`f9f1ba0fa4cf2795ac2bd89870ed4c90cbcd9d76`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/22（目标分支 `feat/eaagp001-ontology-skill`）。

## 实现清单

| 项 | 落点 |
|---|---|
| 表 `task_run_artifact(run_id, digest, ref, retention, classification)` | `governance/db/migration-v65-task-run-artifact.sql`，登记于 `governance/db/migrations.mjs` |
| 来源撤权行 | 同迁移 `task_run_source_grant`。没有行表示来源仍有效。撤权不改 `task_run` |
| 元数据读取 | `GET /api/v1/task-runs/:id/artifacts`，动作 `run.task.read` |
| 撤权联动 | `POST /api/v1/task-runs/:id/source-revocation`，动作 `run.task.control`；Candidate 收成 `BLOCKED` |
| 来源重校验 | `governance/src/candidates/source-verification.ts` 同时识别 grant 与 revoked/cancelled/deleted |
| PEP | `route-security.ts` 两条路由，resolver `task-run.item`。动作均已在 aliases-v2 登记 |

`run.task.read` 返回 digest、retention、classification。不返回 `ref`，不返回 `task_run.input` / `result`。请求 ref、bytes、result 时 `403 RUN_ARTIFACT_BYTES_FORBIDDEN`。`actionEntry('run.artifact.read')` 为 null，字节路由未注册（请求内容路径 404）。

## 迁移与测试

隔离库：Docker Postgres 16，`127.0.0.1:55432`，库 `u11`。不是生产库。Node `v24.19.0`（`C:\Program Files\nodejs`）。

```
DATABASE_URL=postgres://u11:u11@127.0.0.1:55432/u11
node --import tsx --test test/task-run-artifact-u11.test.mjs
```

结果：5/5 通过（约 7.3s，含全量迁移）。

- 迁移列顺序为 run_id、digest、ref、retention、classification；非法 digest 被 CHECK 拒绝；v65 语句可再执行。
- 正常读取返回两条元数据，`contentEvidenceLevel=E0`，响应不含 `artifact://` 与 result 哨兵。`task_run.status` 仍为 completed，result 未被改写。
- 异常：未知 id 404，非法 id 400，非法 classification 400。
- 无权限：未认证 401；他租户 404；同租户非本人非 operator 403 `RUN_TASK_READ_DENIED`；admin 无策略 403 `NO_MATCHING_POLICY`；显式 deny 403 `EXPLICIT_DENY`。本人（snapshot principal + viewer 的 read 策略）200。
- 仅有 `run.task.read` 时 `?include=ref` 与 `?view=result` 均为 403。内容路径 404。
- 撤权：非 operator 403；无 `run.task.control` 策略的 admin 403。撤权后 Candidate `BLOCKED`，Handoff 409 `CANDIDATE_BLOCKED`，再次创建 409 `TASK_RUN_SOURCE_REVOKED`，读取 409。`task_run.status` 与 result 与撤权前相同。重复撤权 `alreadyRevoked=true`，不再推进 revision。
- `task_run.status=cancelled` 时，既有 S8 重校验把 Candidate 收成 `BLOCKED`，result 不变。

另跑 `governance/test/route-security-registry.test.mjs`：8/8 通过。`npx tsc --noEmit` 退出码 0。

## 未覆盖

- 没有产物写入接口。写入需要新动作时先走 U-12，本卡不调用未登记名字。测试用 SQL 插入行。
- `run.artifact.read` 未登记，产物字节接口不存在。
- S8 全文件 `asset-candidate-s8.test.mjs` 依赖本机 embedded-postgres。Windows 账户名使 initdb 失败，本轮未跑该文件。U-11 测试覆盖了同一条 `resolveTaskRunSource` 路径上的 E0 与撤权 Blocked。
- 未对生产库执行迁移。
- 契约脚本 `run_validation.py` 会改写冻结场景报告，本卡 **NOT RUN**。
- 没有浏览器界面。本卡没有新增页面。
