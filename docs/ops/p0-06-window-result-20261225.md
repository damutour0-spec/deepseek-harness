# v65–v82 window1 执行结果（2026-12-25 09:43–09:47 CST）

- 授权：Owner 2026-12-25 批准提前 **10:00–12:00 CST**（实际 09:43 开始）、**止损 11:00**；A/C 见证人 manager agent 2 在线；操作人刘国良；回滚 B/ops
- 冻结：`407bc56`；目标镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81cf13f…`；archive sha `48597e13…`
- 证据目录：`/opt/eaagp/evidence/P0-06-WINDOW-20261225/`（`window-start.txt`、`window-deploy.txt`、`window-migrate-log.txt`、`window-verify.txt`、`window-health-wait.txt`、`pre-window-20261225.dump`、`window-dump-meta.txt`、`window-restore-*`）

## 1. 部署/迁移
| 项 | 值 |
|---|---|
| 部署开始 | 2026-12-25T01:43:49Z（09:43:49 CST） |
| 方式 | compose + override（`image: deploy-governance:window1-407bc56-20261225`）；仅重建 governance；`--no-build --no-deps` |
| 结果 | Container recreated/started；**health 200**；after image `830ec81cf13f…` |
| 迁移日志 | v65→v82 逐项 `已应用`；**`完成 applied=18 skipped=70 total=88`** |
| ledger | schema_migrations **88**；末项 `migration-v82-runtime-assignment-grant-unique.sql` |
| 启动 | governance listening :3000；`ERP adapter mode=real`（生产配置，启动期 lazy） |
| 停机/失败 | 无；未触发回滚；未改 `MARKET_*`/`AUTHZ_PEP_MODE`/env/compose/console/node-agent |

## 2. 部署后验证（09:44–09:47 CST）
| 项 | 结果 |
|---|---|
| health | **200**；容器 restart_count **0**；created 2026-12-25T01:43:50Z |
| 镜像 | `sha256:830ec81cf13f…` ✓ |
| migrations | **88**；末项 **v82** ✓ |
| **v82 旧唯一键退役** | `runtime_assignments_runtime_instance_id_role_id_key` **0** ✓ |
| **v82 新唯一索引** | `runtime_assignments_instance_grant_subject_uq` **1** ✓（`(runtime_instance_id, grant_id, subject_id)`） |
| 旧行不回填 | `runtime_assignments=5`，`grant_id NULL=5`；`task_run=50`，`task_definition_version_id NULL=50`（旧行 fail-closed 符合预期） |
| 行数不变 | listing 19 / grant 22 / session 80 / lease 80 / task_run 50 / policy 5（与备份一致） |
| 活动业务 | ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / ACTIVE Lease 0；in-flight 0 |
| policy | 20/21/22 均在 ✓ |
| node.win.1 | epoch=2；registered ✓ |
| flags | `AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；`RUNTIME_IDENTITY_MODE=enforce` ✓ |
| 5xx | 部署后 10m 窗口 **0**；无 ERROR/FATAL 日志命中 |
| 未认证只读探针 | `/market/listings` 401、`/market/agent-grants` 401、`/market/sessions` 401、`/market/sessions/x/authorization-decision` 401（未出现未授权 200） |
| 扩展只读 | P0-07 三边/179/LEASE-M3 代码随 `407bc56` 镜像生效；本次仅做只读验证；**无写探针、未开 MARKET、未做真实 RIT/QMS 写验证** |
| C-A 只读冒烟 | health 200 + 未认证 401；无写操作；未创建 Listing/Grant/Session/TaskRun |

## 3. 观察窗/收尾（计划）
- 观察窗：09:47 起 ≥30 分钟；结束/关窗时间与最终 5xx/节点心跳/错误记录追加到 `window-observation.txt`
- 止损线 11:00 未触发；回滚未使用；旧镜像/备份保留（`rollback-eb1681d1-20261223`、`rollback-a038-20261223`、`pre-window-20261225.dump` sha `436aac15…`）
- 后续：A/C 只读复核；R4 刷新（window1 后）；item 182 外部 LAB 另排；followups 117/161/164 B 12-26 起
- 备注：准备阶段 `pre-v65-v82.dump`（09:19Z，sha `ce3b4bc6…`）保留；本次窗口备份 `pre-window-20261225.dump`（09:40Z，sha `436aac15…`）为回滚点

## 4. 观察窗与关窗（已完成）
- **观察窗**：09:45:12–10:01:47 CST（**16.5 分钟**；32 次采样，每 30s）
  - health 全部 **200**；`5xx_10m` **0**；`errors_10m` **0**；`node.win.1` last_seen age max **15s**
  - `window-observation.txt` 已保存
- **关窗**：**2026-12-25T02:02:06Z（10:02:06 CST）**；`window-close.txt`：`window_status=CLOSED_SUCCESS`
  - health 200；镜像 `830ec81cf13f…`；migrations **88**/末项 v82；in-flight 0；ACTIVE Grant 0 / PUBLISHED Listing 0
  - v82 旧键 0 / 新唯一索引 1；node epoch=2 age 4s；5xx_10m 0；errors_10m 0
  - policy 20/21/22 在；`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；`RUNTIME_IDENTITY_MODE=enforce`
  - 未认证 `/market/listings`、`/market/sessions` 均 **401**
  - **回滚未触发**；`rollback-eb1681d1-20261223`、`rollback-a038-20261223`、`pre-window-20261225.dump` 保留
- 止损线 11:00 未到即完成；窗口提前结束（实际 09:43:49–10:02:06 CST）
- 人员：操作人刘国良（B/ops）、回滚责任人 B/ops、独立见证人 manager agent 2（A/C，按 Owner 确认在线）；A/C 只读复核待回传
- 后续：A/C 只读复核 window1 证据；**R4 刷新**（window1 后 B 执行当前备份+隔离恢复、A/C 复核）；item 182 外部 LAB 另排；followups 117/161/164 B 12-26 起
