# Task Order U-11：RUN 卡 task_run_artifact + run.task.read + 撤权联动

- 状态：**IMPLEMENTED**。不是 VERIFIED，也不是 ACCEPTED。测试通过不等于 Human 验收。
- 角色：Full-stack Developer（Grok）。日期：2026-12-04。
- 基线：`feat/eaagp001-ontology-skill` @ `644eb0a5a1487956535352e5d74f0c7f1ef9a3c2`（PR #18 已合并的 Rebase 确认）。
- 依据：`.tasks/review/dsh-u01-u12-correction-list.md` U-11；`.tasks/completed/REBASE-001-003/rebase-evidence.md` §U-11。
- 证据：`fix-evidence.md`。
- PR：https://github.com/damutour0-spec/deepseek-harness/pull/22。

## 范围

1. 新迁移 `task_run_artifact(run_id, digest, ref, retention, classification)`，纯 SQL，登记 `migrations.mjs`，无函数体、无 `DO $$`。
2. `run.task.read` 读取产物元数据。正常、异常、无权限、撤权后都有用例。
3. 来源撤权后，相关 Candidate / S8 路径进入 `BLOCKED`，不再放行。
4. 只调用已登记动作 `run.task.read` 与 `run.task.control`。不注册、不调用提案 `run.artifact.read`。
5. 不改变既有 TaskRun 状态机，不把 `task_run.result` 当作授权产物。S8 内容证据保持 E0。

## 明确不做

- 不写入 Action Registry（U-12）。
- 不提供产物字节接口。
- 不把 S8 证据级别升到 E2。
- 不回填历史 TaskRun 行。
