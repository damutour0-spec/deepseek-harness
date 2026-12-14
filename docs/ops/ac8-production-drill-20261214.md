# AC8 生产回滚演练记录（2026-12-14）

- 窗口：临时提前（Owner 批准），10:42–11:00 CST
- 执行：刘国良；见证：黄国庆；QA/SEC 观察
- 范围：**R1–R3 + 恢复目标态**；AC7 **NOT RUN**（本次仅 AC8）
- 结论：**CONDITIONAL PASS**（R1 有证据缺口；R2/R3/恢复通过）

## 时间线
| 步骤 | 时间（UTC） | 结果 |
|---|---|---|
| S0 | 02:40 | health 200、epoch2、policy target1、rollback-b1 存在 |
| R1 节点回 legacy | 02:42:39–02:45 | 配置删 `SESSION_PENDING_ROUTE`、任务 Running；**legacy 决策未观测到**（无活跃 session） |
| R2 删 policy #18 | 02:52:15 | `DELETE 1`；总数 1、target 0 |
| R3 镜像回切 | 02:52:34 | `055be0b3…`；health 200 |
| 恢复镜像 | 02:53:04 | `a038a1f5…`；health 200 |
| 恢复 policy | 02:53:04 | 新 id=19；总数 2、target 1 |
| 恢复节点 nodes | 02:55:08 | `SESSION_PENDING_ROUTE=nodes`、任务 Running、新 PID |
| 恢复验证 | 02:58:17 | Phase B：V4 **200**、V6 403、V7 403 |

## 判定
| 项 | 结果 |
|---|---|
| R1 节点回 legacy | **CONDITIONAL**：配置/进程/任务符合；legacy `mkt.session.list` 未出现（无活跃会话），未取得行为证据 |
| R2 删 policy | **PASS**：target=0、总数1、#13 未动 |
| R3 镜像回切 | **PASS**：`055be0b3…`、health 200 |
| 恢复目标态 | **PASS**：`a038a1f5…`、policy target1、nodes 配置、V4 200 |
| R4 | 未执行（桌面推演） |

## 偏差
- D-15：`stop-resident.mjs` 20s 超时；改用 `Stop-Process` 强杀，任务曾保持 Running；重做后 State Ready→Running。
- D-16：R1 期间治理面无 legacy 决策（无活跃 session），行为证据缺失；仅配置级验证。
- D-17：恢复 policy 生成新 `id=19`（原 #18 删除）；语义等价，非原 id。
- D-18：恢复后节点轮询 `mkt.session.node.list` 决策未立即出现；Phase B 直接验证 V4 200。

## 回滚点
- 镜像：`rollback-b1=055be0b3…`；目标 `a038a1f5…`
- policy：当前 id=19；删除后重放 SQL 可恢复
- 节点：配置 `SESSION_PENDING_ROUTE=nodes`；备份/清理已完成

## 未执行
- AC7-08/09 生产负向（本次未跑，**NOT RUN**）
- AC8 R4 生产恢复（桌面推演）
- 生产准入

## 证据
- 本文件 + 执行命令输出
- 治理面健康/镜像/policy 查询
- 节点 Phase B 输出
- 见证/QA/SEC 签署栏留空

## 后续状态（2026-12-14）：QA/SEC 独立判定（只读复核）

> 本节为**状态登记**，不改变上方任何执行事实、数值与 `CONDITIONAL PASS` 的执行侧结论。

- 独立 QA/SEC 只读复核已出具：[ac8-qa-sec-ruling-20261214.md](ac8-qa-sec-ruling-20261214.md)（证据包 [`evidence/ac8-qa-20261214/`](evidence/ac8-qa-20261214/README.md)）。
- **AC8 整体：`CONDITIONAL`**（不得表述为 `PASS`）；R2/R3/镜像与 policy 恢复机械 PASS；**R1 缺口不接受 config-level，需补做行为证据（最小重跑 R1）**。
- **D-16 更正**：R1 期间无 legacy 决策的**原因不是“无活跃 session”**，而是节点在线期间**未发出任何 session 发现请求**（legacy 请求 0、`mkt.session.list` 决策 0；12-10 前 legacy 轮询累计 `DENY/NO_ROLE_ASSIGNMENT` 30,584 条，与业务 session 无关）。
- **D-18 升级为 D-19（P1）**：恢复后 `mkt.session.node.list` 最后决策 `02:58:17.932Z`（3 条为 Phase B 手工探针），复核时点 `03:07:24Z` 仍无节点自身轮询 → **“恢复目标态 PASS”应为“机械/状态 PASS；行为未恢复”**。
- AC7 仍 `NOT RUN`；生产准入仍 `NOT ADMITTED`。
