# 节点任务卡报告回传 Runbook（P1-12）

适用：Manager / 运维（服务器）、节点执行人、QA。
关联：`docs/ops/node-task-card-template.md`（卡片模板）、`docs/ops/node-task-0001-resident-relative-paths.md`（首卡）、
`governance/src/node-tasks/**`（实现）、`deploy/docker-compose.prod.yml`（env + bind mount）。

## 0. 一句话架构

```
Manager 写卡 → console/dist/tools/node-tasks/<taskId>.md（Caddy 静态）
            → 节点下载执行 → POST /api/v1/node-tasks/<taskId>/report（x-node-task-token）
            → 服务器 ${EAAGP_EVIDENCE_DIR:-/opt/eaagp/evidence}/node-tasks/<taskId>/<UTC>-<reportId>.json
                                                     <taskId>/index.jsonl（append）
            → runtime_audit_event(action='node.task.report')
Manager/QA ← GET /api/v1/node-tasks/<taskId>/reports（human admin，仅 index 元数据）
```

- 不引入对象存储；证据就是服务器本地目录（compose bind mount，容器重建不丢）。
- 报告正文**不**通过查询 API 返回；需要正文时在服务器按 `storedPath` 读取（运维流程）。
- token 是**单一共享回传 token**，与 human JWT / 节点 mTLS 证书相互独立；轮换即旧 token 立即失效。

## 1. 首次部署（服务器）

1. 生成 token（≥32 字节随机；任选其一）：

   ```bash
   openssl rand -hex 32
   ```

   ```powershell
   [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLower()
   ```

2. 写服务器 `deploy/.env.prod`（**不提交仓库**）：

   ```dotenv
   NODE_TASK_REPORT_TOKEN=<刚生成的 token>
   NODE_TASK_EVIDENCE_DIR=/data/node-task-evidence/node-tasks
   EAAGP_EVIDENCE_DIR=/opt/eaagp/evidence
   ```

3. 准备宿主证据目录（持久化、权限收紧）：

   ```bash
   sudo install -d -m 700 -o root -g root /opt/eaagp/evidence /opt/eaagp/evidence/node-tasks
   ```

4. 重建 governance（compose 会挂载 `${EAAGP_EVIDENCE_DIR:-/opt/eaagp/evidence}:/data/node-task-evidence`；
   `NODE_TASK_EVIDENCE_DIR` 默认 `/data/node-task-evidence/node-tasks`，因此报告落宿主
   `/opt/eaagp/evidence/node-tasks/<taskId>/`）：

   ```bash
   cd /opt/eaagp/deploy   # 或实际部署目录
   docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build governance
   docker compose -f docker-compose.prod.yml ps governance
   curl -fsS http://127.0.0.1:3000/healthz   # 或经 Caddy: https://<host>:4433/healthz
   ```

5. 冒烟（用一张临时卡验证 401/403/413/201；节点 token 缺失时返回 401）：

   ```bash
   # 缺 token → 401
   curl -s -o /dev/null -w '%{http_code}\n' -X POST \
     -H 'content-type: application/json' -d '{}' \
     https://<host>:4433/api/v1/node-tasks/smoke-task-0001/report

   # 正确 token + 合法 body → 201（把 $TOKEN 换成 .env.prod 中的值，勿写进历史命令/工单）
   curl -s -X POST https://<host>:4433/api/v1/node-tasks/smoke-task-0001/report \
     -H "x-node-task-token: $TOKEN" -H 'content-type: application/json' \
     -d '{"reportId":"rep-smoke-0001","taskId":"smoke-task-0001","status":"SUCCESS",
          "startedAt":"2026-11-26T10:00:00.000Z","finishedAt":"2026-11-26T10:00:01.000Z",
          "steps":[{"name":"smoke","status":"SUCCESS"}],"summary":"smoke","evidence":{}}'
   # 期望 201 {"storedPath":"smoke-task-0001/...-rep-smoke-0001.json","reportId":"rep-smoke-0001","receivedAt":"..."}

   # 同 reportId 重放 → 200 {...,"replayed":true}
   ```

   > 冒烟卡会真实落盘到证据目录；确认后按 §7 归档/删除（推荐保留，作为管道首次证据）。

## 2. 发布任务卡（Manager）

1. 按 `docs/ops/node-task-card-template.md` 写卡，`taskId` 与文件名一致。
2. 放到 **`console/dist/tools/node-tasks/<taskId>.md`**（Caddy 静态根是 `console/dist`，容器只读挂载 `/srv/console`）。
   - 开发机：仓库内 `console/dist/` 是构建产物（`.gitignore` 忽略），由 Manager 上传/同步到服务器同名路径。
   - 服务器校验：
     ```bash
     curl -fsS https://<host>:4433/tools/node-tasks/<taskId>.md | head -20
     ```
3. 通过**安全通道**（企业微信/密码管理/一次性链接）把以下两项发给节点执行人：
   - 卡片 URL；
   - `NODE_TASK_REPORT_TOKEN`（**不要**写进卡片文件、聊天群公告或日志）。
4. 记录发布：`taskId`、URL、token 轮换周期、执行人、期望完成时间。

## 3. 节点执行与回传

按任务卡执行；回传要点：

- 只把 token 放当前会话环境变量（`$env:NODE_TASK_REPORT_TOKEN`），不落盘；
- `report.json` UTF-8 无 BOM；
- `reportId` 一次执行一个（建议 `<taskId>-<UTC 时间>-<序号>`），网络失败用**同一** `reportId` 重试（幂等）；
- 失败也要回传（`status=FAILED/PARTIAL`），保留错误输出到 `evidence`。

## 4. 取报告

### 4.1 元数据（API，推荐 QA 用）

```bash
curl -fsS https://<host>:4433/api/v1/node-tasks/<taskId>/reports \
  -H "authorization: Bearer <human admin token>" | jq .
# 200 {"taskId":"...","count":1,"reports":[{"ts":"...","reportId":"...","status":"SUCCESS","size":1234,"storedPath":"<taskId>/...-<reportId>.json"}]}
```

- 仅 `admin` 角色（平台管理员）；未认证 401，非 admin 403，非法 `taskId` 400；不存在任务返回 200 空列表。
- 查询 API **不返回正文**（summary/steps/evidence 只在证据目录文件里）。

### 4.2 正文（服务器本地，运维/QA 有服务器权限时）

```bash
TASK=<taskId>
sudo ls -l  /opt/eaagp/evidence/node-tasks/$TASK
sudo tail -n 20 /opt/eaagp/evidence/node-tasks/$TASK/index.jsonl
sudo cat /opt/eaagp/evidence/node-tasks/$TASK/<UTC>-<reportId>.json | jq '.report.summary, .report.steps[]?.name'
```

- 文件内容为 `{schemaVersion, taskId, receivedAt, report:{...原始 body...}}`。
- `index.jsonl` 是 append-only：`{ts, reportId, status, size, storedPath}`；不要手工改写（审计用）。

### 4.3 审计

```sql
SELECT occurred_at, action, outcome, task_id, details
FROM runtime_audit_event
WHERE action = 'node.task.report'
ORDER BY occurred_at DESC
LIMIT 50;
```

- `outcome`：`PERMIT`（落盘/重放）/ `DENY`（token 缺失/错误、body 非法）/ `ERROR`（token 未配置、存储/审计失败）。
- `details` 只含 `reportId/status/size/storedPath/errorCode` 等元数据，**不含报告正文**。
- 不新增 SEC action registry 条目；`node.task.report` 只用于本表。

## 5. token 轮换

1. 生成新 token（§1.1）。
2. 更新服务器 `deploy/.env.prod` 的 `NODE_TASK_REPORT_TOKEN`。
3. `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d governance`（重建容器使 env 生效）。
4. 立即验证：旧 token → 403；新 token → 201/200。
5. 通过安全通道把新 token 发给仍在执行任务的节点；作废旧 token 的本地副本（含 PowerShell 历史/临时文件）。
6. 记录轮换时间与执行人；token 至少 90 天轮换一次，泄露时立即轮换。

> env 变更也可以用 `docker compose up -d --force-recreate governance`；不要把 token 写进镜像或 compose 文件。

## 6. 回滚

| 场景 | 回滚动作 | 影响 |
| --- | --- | --- |
| 回传功能异常，需先停用 | 从 `.env.prod` 删除/改错 token 并重建 governance（端点变 403/500，不再落盘） | 节点回传失败；证据目录保留 |
| 路由/代码回归 | `git revert <P1-12 commit>` + 重建 governance | 端点 404；已落盘证据不受影响 |
| compose 挂载异常 | 注释该 volume + env 后重建 | 证据目录不再增长；已挂载数据保留在宿主 /opt/eaagp/evidence |
| 误操作 | 证据文件与 `index.jsonl` 是 append-only；从备份/快照恢复整个 `/opt/eaagp/evidence` | 不要手工改索引行 |

回滚后验证：`/healthz` 200、`GET .../reports`（若保留）鉴权行为不变、证据目录仍在。

## 7. 容量与清理

- 每份报告 ≤256KB；`index.jsonl` 每行约 200B。按任务数估算：1000 卡/天 ≈ 256MB/天（最坏）。
- 磁盘告警阈值建议：`/opt/eaagp/evidence` 使用率 >80% 告警。
- 清理：先备份（tar 整个 `<taskId>/`）再删除；不要删除正在执行任务的目录。保留期按审计要求（建议 ≥180 天）。

## 8. 故障排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| 401 `NODE_TASK_TOKEN_MISSING` | 节点未带 `x-node-task-token` | 检查请求头；token 是否只在当前会话设置。 |
| 403 `NODE_TASK_TOKEN_INVALID` | token 不匹配（轮换后未更新 / 多了空格） | 用 `.env.prod` 当前值重发；确认 `docker compose up -d` 已重建容器。 |
| 500 `NODE_TASK_REPORT_TOKEN_NOT_CONFIGURED` | 服务端 env 缺失（compose 未注入） | 检查 `docker compose exec governance printenv NODE_TASK_REPORT_TOKEN`；补齐后重建。 |
| 400 `INVALID_REPORT` | body 字段/时间/状态/证据形状非法 | 按模板 §2.5 修 `report.json`；`details.reasons` 给出具体字段。 |
| 400 `INVALID_JSON_BODY` | JSON 语法错误或 content-type 不是 json | `Get-Content -Raw` 后 UTF8 字节提交；`-ContentType 'application/json; charset=utf-8'`。 |
| 413 `NODE_TASK_REPORT_TOO_LARGE` | 正文 >256KB | 把大日志改为文件引用 + sha256；不要把完整日志塞进报告。 |
| 500 `NODE_TASK_REPORT_STORE_FAILED` | 证据目录不可写/磁盘满/权限 | 检查宿主 `/opt/eaagp/evidence/node-tasks` 权限（root 0700）与磁盘；容器内路径 `/data/node-task-evidence/node-tasks`。 |
| 500 `NODE_TASK_REPORT_AUDIT_UNAVAILABLE` | `runtime_audit_event` 写入失败 | 检查 PostgreSQL；报告可能已落盘，用**同 reportId** 重试（幂等）即可补审计。 |
| 查询 403 `ADMIN_REQUIRED` | 非平台 admin | 用 admin human token；节点/服务身份不能读报告索引。 |
| 查询 200 但 count=0 | 报告未落盘 / taskId 不一致 | 核对报告响应 `storedPath` 前缀 = `<taskId>/`；检查证据目录。 |

## 9. 变更记录

| 日期 | 变更 | 执行人 |
| --- | --- | --- |
| 2026-11-26 | P1-12 首次上线：报告回传/查询 API + compose env/mount + 首卡 node-task-0001 | Full-stack Developer（待部署） |
