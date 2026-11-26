# 发布说明：node-task-0001（节点常驻进程相对路径修复）

- 任务卡源文件：`docs/ops/node-task-0001-resident-relative-paths.md`
- 发布文件名（Caddy 静态）：`console/dist/tools/node-tasks/node-task-0001-resident-relative-paths.md`
- 服务器访问 URL：`https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0001-resident-relative-paths.md`
- `taskId`：`node-task-0001-resident-relative-paths`
- 报告接口：`POST https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0001-resident-relative-paths/report`
- 报告查询：`GET  https://eaagp.lcetron.com:4433/api/v1/node-tasks/node-task-0001-resident-relative-paths/reports`（human admin）
- 证据目录（服务器）：`/opt/eaagp/evidence/node-tasks/node-task-0001-resident-relative-paths/`

## 发布步骤（Manager）

1. 同步仓库 `console/dist/` 到服务器 `/srv/console`（Caddy 只读挂载点），或直接上传本卡到
   服务器 `console/dist/tools/node-tasks/` 与仓库同名路径（**不提交 `console/dist`**：`console/.gitignore` 忽略 `dist`）。
2. 校验静态可下载：

   ```bash
   curl -fsS -o /tmp/card.md -w '%{http_code}\n' \
     https://eaagp.lcetron.com:4433/tools/node-tasks/node-task-0001-resident-relative-paths.md
   sha256sum /tmp/card.md
   ```

3. 通过安全通道把以下内容发给节点执行人（**不放进卡片**）：
   - 卡片 URL；
   - `NODE_TASK_REPORT_TOKEN`（当前 `.env.prod` 值）。
4. 节点回传后，用 §查询接口 或服务器证据目录验收；`runtime_audit_event` 核对
   `action='node.task.report'` 且 `outcome='PERMIT'`。

## 备注

- 卡片内容变更（步骤/命令）时更新 `taskId` 后缀或另发新卡，**不要**让同一 `taskId` 的卡片内容
  在任务执行期间漂移；`reportId` 由节点按执行轮次生成，服务器端按 `reportId` 幂等。
- token 生成、轮换、取报告、回滚与排障见 `docs/ops/node-task-report-runbook.md`。
- 本卡只修节点侧**非密**配置（resident.env 4 个路径），不涉及 ERP 写、不部署、不重启治理面。
