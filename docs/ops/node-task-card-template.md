# 节点任务卡模板（P1-12）

> 适用角色：Manager（编写/发布）、测试节点 Agent（下载/执行/回传）、QA（验收）。
> 目标：把人工排障/测试动作固化成**可下载、可执行、可回传证据**的任务卡，避免口头指令与截图丢失。
> 最小基础设施：Caddy 静态文件 + 治理面报告回传/查询 API + 服务器证据目录，不引入对象存储。

## 1. 任务卡元信息（每张卡必填）

| 字段 | 说明 |
| --- | --- |
| `taskId` | 全局唯一，`^[a-z0-9][a-z0-9-]{2,63}$`（小写字母/数字/连字符，3–64 位）。**同时是证据目录名与报告回传的路径参数**。 |
| 标题 | 一句话说明本卡目标。 |
| 发布路径 | `console/dist/tools/node-tasks/<taskId>.md`（Caddy 静态根 `console/dist`，服务器上经 `https://<host>:4433/tools/node-tasks/<taskId>.md` 下载）。 |
| 报告接口 | `POST https://<host>:4433/api/v1/node-tasks/<taskId>/report` |
| 报告查询 | `GET https://<host>:4433/api/v1/node-tasks/<taskId>/reports`（人类 admin Bearer） |
| 证据目录 | 服务器 `${EAAGP_EVIDENCE_DIR:-/opt/eaagp/evidence}/node-tasks/<taskId>/`（容器内 `/data/node-task-evidence/node-tasks/<taskId>/`）。 |
| 回传 token | 由 Manager 通过**安全通道单独下发**；任务卡文件内**绝不出现** token 明文。 |

## 2. 任务卡固定结构

按以下 6 段编写（顺序固定，缺段视为不合格任务卡）：

### 2.1 目标

- 本卡要达成/验证什么（可判定）。
- 明确**不做什么**（防止测试机执行超范围写操作）。
- 完成标准（对应 2.4 期望输出）。

### 2.2 前置条件

- 机器/盘符/目录（例：仅 C 盘，无 E 盘）。
- 账号权限（管理员 PowerShell？计划任务？）。
- 依赖（Node/DSH CLI/network/control plane 可达）。
- 预计耗时与风险等级；是否需要先备份、备份到哪里。
- **回滚方式**（文件/服务/配置）。

### 2.3 步骤命令

- 每条命令可**直接复制执行**（PowerShell 以 `# step N:` 编号；不要混用 bash）。
- 诊断先于修改：先只读采集，再改配置，再重启，再自检。
- 修改配置前必须备份（`Copy-Item`），并记录备份路径。
- 每步标注预期：成功继续、失败停止并进入 2.6。

### 2.4 期望输出

- 关键命令的期望 stdout/stderr 片段（正则/关键字）。
- 服务/进程/端口/心跳的期望状态。
- 日志中**必须出现**与**必须不出现**的标记（例：不得出现 `erp MCP registration` / `DSH gateway token ready`）。
- 对应到报告 `steps[].status` 与 `summary` 的判定口径。

### 2.5 报告 JSON schema

回传 body 必须满足（治理面 `validateNodeTaskReport` 同步校验）：

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "EAAGP node-task report v1",
  "type": "object",
  "required": ["reportId", "taskId", "status", "startedAt", "finishedAt", "steps", "summary", "evidence"],
  "additionalProperties": true,
  "properties": {
    "reportId": { "type": "string", "pattern": "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" },
    "taskId": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{2,63}$" },
    "status": { "enum": ["SUCCESS", "FAILED", "PARTIAL"] },
    "startedAt": { "type": "string", "format": "date-time" },
    "finishedAt": { "type": "string", "format": "date-time" },
    "steps": {
      "type": "array",
      "maxItems": 500,
      "items": {
        "type": "object",
        "required": ["name"],
        "properties": {
          "name": { "type": "string", "minLength": 1, "maxLength": 200 },
          "status": { "type": "string" },
          "exitCode": { "type": ["integer", "null"] },
          "outputSummary": { "type": "string" }
        },
        "additionalProperties": true
      }
    },
    "summary": { "type": "string", "maxLength": 8000 },
    "evidence": { "type": ["object", "array"] }
  }
}
```

约束（硬性）：

- 正文 ≤ **256KB**（超限 413）；`taskId` 必须与路径参数一致；`finishedAt >= startedAt`。
- `reportId` 同一 `taskId` 内**幂等**：同 reportId 重放返回 `200 {storedPath, reportId, receivedAt, replayed:true}`，**不覆盖**、不重复追加索引。
- `evidence` 只放**证据引用/摘要**（文件路径、命令、sha256、日志片段），不要放 token、密钥、完整敏感数据。
- 报告正文只落证据目录；`runtime_audit_event.details` 只记元数据（reportId/status/size/storedPath），**不含正文**。

### 2.6 失败处理

- 明确失败判定：命令非零退出 / 期望标记缺失 / 服务未启动 / 心跳未恢复。
- 就地回滚步骤（备份恢复、停止进程、恢复配置、必要时上报）。
- **失败也要回传报告**：`status=FAILED`（部分完成 `PARTIAL`），`summary` 写失败原因，`evidence` 附错误输出；这样服务器能留痕而不是"节点静默失联"。
- 禁止事项：不删证据目录、不把 token 写入任务卡/日志、不执行未在卡内列出的写操作。

## 3. 节点回传方式（PowerShell 示例）

```powershell
# $env:NODE_TASK_REPORT_TOKEN 由 Manager 安全下发（不要写进任务卡/脚本/日志）
$taskId  = 'node-task-0001-resident-relative-paths'
$base    = 'https://eaagp.lcetron.com:4433'
$report  = Get-Content .\report.json -Raw -Encoding UTF8

$response = Invoke-RestMethod -Method Post `
  -Uri "$base/api/v1/node-tasks/$taskId/report" `
  -Headers @{ 'x-node-task-token' = $env:NODE_TASK_REPORT_TOKEN } `
  -ContentType 'application/json; charset=utf-8' `
  -Body ([System.Text.Encoding]::UTF8.GetBytes($report))

$response | ConvertTo-Json -Depth 5
# 首次：201 {storedPath, reportId, receivedAt}
# 重放：200 {..., replayed: true}（网络重试安全）
```

## 4. 查询报告（Manager/QA，人类 admin）

```powershell
$adminToken = '<human admin Bearer token>'
Invoke-RestMethod -Uri "$base/api/v1/node-tasks/$taskId/reports" `
  -Headers @{ authorization = "Bearer $adminToken" } | ConvertTo-Json -Depth 6
# 200 {taskId, count, reports:[{ts, reportId, status, size, storedPath}]}
# 只返回 index 元数据；正文在服务器证据目录按 storedPath 读取（不通过 API 回传正文）。
```

## 5. 发布与验收

1. Manager 把卡片文件放到 `console/dist/tools/node-tasks/<taskId>.md`（Caddy 静态；服务器 `curl` 校验 200）。
2. Manager 通过安全通道把 `NODE_TASK_REPORT_TOKEN` 与卡片 URL 发给节点执行人。
3. 节点执行 → 生成 `report.json` → 回传 → 记录 `reportId`/`storedPath`。
4. QA：`GET .../reports` 核对条数/状态；服务器证据目录核对文件与 `index.jsonl`；`runtime_audit_event` 核对 `action='node.task.report'`。
5. 归档：报告文件与索引保留在证据目录（append-only），不应手工改写；需要清理走运维流程（备份后归档）。

## 6. 编写检查清单

- [ ] `taskId` 合法且与文件名一致；报告 URL 中的 `taskId` 已替换为真实值。
- [ ] 诊断命令全部只读；修改命令前有备份步骤。
- [ ] 没有 token/密钥/口令明文；没有内网口令。
- [ ] 期望输出包含"必须不出现"的标记（如 ERP MCP/gateway token）。
- [ ] 报告 schema 与 §2.5 一致，失败路径也定义。
- [ ] 回滚方式可执行且不依赖已损坏的配置。
- [ ] 发布路径与查询方式写明；已提醒 token 单独下发。
