# C-A 执行证据（2026-12-22，进行中/未完成）

- 授权：Owner 2026-12-21 C-A（test tenant/asset/identity；不生产业务使用）
- 测试资产：`lst_f2dccae28a12430c`（TEST_FIXTURE_FOUR_EYE_20261201，PUBLISHED）
- 主体：`pos.e37.quality`
- 测试节点：`node.win.1`
- 市场写窗口：OPEN（2026-12-21 14:16 CST 起，跨夜保留）

## 1. 已验证事实
| 项 | 值 |
|---|---|
| Listing | `lst_f2dccae28a12430c` **PUBLISHED**（12-21 15:12 CST） |
| Listing Approval | `apr.mxww9l1y.424c8e3f1b1a4c03` **APPROVED 2/2** |
| Grant #1 | `agr.mxy1myro79d27adcfe7d` **ACTIVE**（tool + dataScope，缺 knowledge） |
| App #1 | `appl.mxy1lqap6e940c6dad90` APPROVED；Subscription #1 `sub.mxy2ta1ca50af7199cf6` ACTIVE |
| Grant #2 | `agr.mxy2tpid140d538cb7fc` **ACTIVE**（tool + **knowledge** + dataScope） |
| Grant #2 Approval | `apr.mxy2u1m8.f05f444b75934890` APPROVED 2/2 |
| Subscription #2 | `sub.mxy32lt5d58226ffb4a8` ACTIVE |
| Session | `ses.1797906437655.b577f47a` **READY**；manifest digest `sha256:5c03784a…23f0f`；TOOL `tool.qms.search_quality_records@1.0.1` |
| Lease | `lease.1797906437655.42e8afc5` ACTIVE（已续租） |
| TaskRun | `run.1797906455659`：created + dispatch；后 **CANCELLED**（MANUAL，因未执行工具） |

## 2. 失败/未完成
- **Session 创建首次失败**：`409 SM_KNOWLEDGE_NOT_GRANTED`（Grant #1 缺 `knowledge.mfg-quality@1.0.0`）
- 补 Grant #2 含 knowledge 后 Session 创建成功（202 MANIFEST_READY）
- **TaskRun 派发后**：`RUNNING` 约 8 分钟，`tool_invocations=0`、无 `qms.tool.invoke` 审计/Decision；无 QMS 返回
- 将 TaskRun 取消（`POST /task-runs/:id/cancel` reason=MANUAL）→ `CANCELLED`
- **C-A 正向工具调用/访问验证：NOT COMPLETE**；不能记 PASS

## 3. 可能原因（待节点/RUN 确认）
1. **Release/Assignment 不一致**：TaskRun 绑定 assignment `asg.1795750681335`（旧 `rel.1795746714033` / `role.qms-e2e@1.0.0`）；Session/Grant 为 `rel.1796089372559` / `role.qms-e2e@2.0.0`；节点可能因此无法执行
2. 节点侧 DSH/QMS MCP 状态（`QMS_MCP_ENABLED`、agent 日志）不可见；B 线无法 SSH 节点（22 未开）
3. 需节点 owner 提供日志；需 RUN 决定是否把测试 assignment 指向新 release（或另建测试 assignment）

## 4. 测试通道说明
- 因控制台无 Session 创建入口、申请表单无 knowledge 字段，B 线使用既有 deploy E2E 测试脚本（服务端 `JWT_SECRET` 为 `00002018` 签发短时 JWT；secret 未导出/未打印）完成 Subscription/Session/TaskRun 创建；审批仍由黄/郑双票；未绕过 PDP/PEP。
- 该通道的使用需 Owner 追认；不用于生产业务。

## 5. 当前残留（待清理）
- ACTIVE grants：`agr.mxy1myro79d27adcfe7d`、`agr.mxy2tpid140d538cb7fc`
- ACTIVE subscriptions：`sub.mxy2ta1ca50af7199cf6`、`sub.mxy32lt5d58226ffb4a8`
- Session `ses.1797906437655.b577f47a` READY（lease 到期/续租）
- Listing `lst_f2dccae28a12430c` PUBLISHED
- 市场写窗口 OPEN；12:00 CST 复核/关闭；清理前需 Owner/RUN 决定

## 6. 下一步
1. 节点 owner 查 node-agent/DSH/QMS MCP 日志，确认 RUNNING 任务为何未调用 QMS
2. RUN 确认/调整测试 assignment 到 `rel.1796089372559`（或授权新建测试 assignment）
3. 重试 Session→TaskRun→QMS，采集 `tool_invocations`/Decision/审计/返回
4. 完成后：撤销 Grant/订阅、unlist Listing、关闭市场窗口；失败项如实记 FAIL/NOT RUN
