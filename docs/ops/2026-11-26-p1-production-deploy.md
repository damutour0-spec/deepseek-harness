# P1 生产部署记录（D-D，2026-11-26）

- 执行：Manager；批准：Human（2026-11-26「现在部署」）
- 目标：10.0.6.185 / https://eaagp.lcetron.com:4433
- 备份：`/opt/eaagp/backups/p1-20261126-112019`（governance + console dist + .env.prod，331M）
- 回滚：`bash /tmp/rollback-p1.sh 20261126-112019`

## 1. 部署内容
- governance：HEAD `06a77d8`（含 P1-1..P1-12 全部代码）
- console dist：含 P1-6 UI + `tools/node-tasks/*`
- 迁移：v58–v63（容器启动自动应用）

## 2. 结果
| 项 | 结果 |
|---|---|
| 容器 | running / RestartCount=0（StartedAt 2026-11-26T03:20:58Z；compose 修正后 03:22 重建） |
| healthz | 200 |
| 迁移 | v58/v59/v60/v61/v62/v63 **全部 applied**（03:20:59–03:21:00Z） |
| adapter-status | 200（real / oracle-db；ssh-program 配置保留） |
| console | index 200 |
| asset-types | 200 |
| 任务卡静态 | card-0001/0002 均 200 |
| 报告端点 | 无 token 401；正确 token 201；同 reportId 重放 200；审计 PERMIT/DENY 各 1 |
| 证据落盘 | `/opt/eaagp/evidence/node-tasks/deploy-smoke-test/20261126T032247278Z-smoke-auth-2.json` + index.jsonl（宿主可见） |

## 3. 过程中发现并修复
**compose 未同步**：首轮部署只同步了 governance/console，`docker-compose.prod.yml` 仍是旧版 → `/data/node-task-evidence` 未挂载（报告写入容器层）。
处置：备份旧 compose → 同步新 compose → `docker compose up -d governance` 重建 → 挂载确认 `/opt/eaagp/evidence -> /data/node-task-evidence` → 重新 smoke 201 + 宿主文件存在。
后续：`deploy/deploy-p1.sh` 增加"若存在 /tmp/docker-compose.prod.yml 则同步"步骤。

## 4. 环境变量（.env.prod）
- `NODE_TASK_REPORT_TOKEN`（已生成，32 字节 hex；节点侧同值）
- `NODE_TASK_EVIDENCE_DIR=/data/node-task-evidence/node-tasks`
- `EAAGP_EVIDENCE_DIR=/opt/eaagp/evidence`
- 其他 P1 默认：`RUNTIME_IDENTITY_MODE=shadow`、`LEGACY_WRITE_GUARD_MODE=warn`、`market.subscription.required=false`（未显式设置时按代码默认）

## 5. 后续
- 节点：其他平台 Agent 执行 `node-task-0002`（升级+修复+启动）→ 报告回传 → Manager 核对 D1-C
- 切换：D-F（观察后 enforce）、D-G（secrets 迁移/轮换）、D-H（ERP SSH 口令）、D-I/D-J（P1-9 前）
- P1-9：RAGFlow/QMS 环境就绪后执行
