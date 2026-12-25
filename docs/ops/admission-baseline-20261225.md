# 生产准入基线与门禁（2026-12-25，Owner 最终判定）

- 状态：**CONDITIONALLY ADMITTED**（暂不转正式/无条件准入）
- 基线：主线 **`407bc56`** / 生产镜像 **`830ec81c`** / migrations **88（v82）** / health 200 / 5xx 0
- M3 门禁（item 141）：**M3 PASS（带明示残余 item 182）**；允许推进 M4
- 详细记录：`docs/ops/m3-gate-readiness-20261225.md`、`docs/ops/p0-06-window-result-20261225.md`、`docs/ops/r4-current-restore-20261225.md`

## 1. 已满足/已记录条件
| 条件 | 状态 |
|---|---|
| C-A | **PASS（test-only）**；跨租户/无权限负向由 item 179 / ACX-B-M3 覆盖 |
| window1 | v65–v82 共 18 迁移；`applied=18 skipped=70 total=88`；`830ec81c`；09:43–10:02 关窗成功；health 200/5xx 0/errors 0；v82 键/旧行/策略核对通过；**待 A/C 只读复核归档** |
| R4 | 当前状态刷新（backup `ab3c16b9…`、隔离恢复 32.30s）**验收通过**（item 184 关闭）；3 条历史 digest 差异接受；回滚点保留：`current-20261225.dump`、`rollback-eb1681d1-20261223`、`rollback-a038-20261223` |
| QA/SEC 签字 | Owner-attested（原件未归档；不伪称） |
| PN-11 | 接受 BLOCKED（不阻断） |
| M3 强制卡 | P0-02/03/04、TD-02、P0-05/06/07（C/B/RUN）、LEASE-M3、ACX-B-M3、item 179、**GAPC-P2-01（PR #130/`1aeb83f`；本地 LAB 无企微 OAuth，使用合成 token）** 全部合入/闭环 |
| 生产当前 | 无 ACTIVE Grant/PUBLISHED Listing/live Session/ACTIVE Lease；`MARKET_*` 关闭；`AUTHZ_PEP_MODE` unset；`AUTH_DISABLED=false`；epoch=2 |

## 2. 未闭环门禁（不得开启 MARKET_* / 不得转正式准入）
| 门禁 | 内容 | 关闭条件 |
|---|---|---|
| **item 182** | 真实外部 QMS/ERP HTTP + 外部 RIT 节点/证书受控联合 LAB | Owner/环境 owner 提供独立受控环境；B 出脚本/隔离库；A/C 独立复核；证据归档 → item 182 关闭。**M3 残余后置，不阻断 M3；但为开启 `MARKET_*` / M4 退出前硬前置** |
| **item 161** | P0-03 审计 `data_scope`/rolePackageId/自报 digest 口径 | **CLOSED**：PR #164 `96f2df1` 已合；A/C 复核 PASS / 关闭（2026-12-25） |
| **item 164** | P0-04 四眼/历史 `required_approver_count=1` 口径 + ① 提交路径回读比较 | **CLOSED**：②③ PR #164 `96f2df1` + ① PR #165 `904c6c9` 已合；A/C 复核 PASS / 关闭（2026-12-25）；**161/164 全清** |
| item 186 | PR #164/#165 复核任务 | **CLOSED**（A/C 2026-12-25） |
| item 117 | CONTEXT node metadata 回显 / node-agent（PR #164 已合代码；真机/隔离库/PG16/真实引擎复跑待 M4；空 evaluationRunId 错误码口径 M4 确认统一） | 归入 **M4 节点联调跟踪项**（不阻断 M3；不是 MARKET 硬前置）；A/C 12-26 10:00 提醒 |
| 字面 ToolGrant | `public.tool_grant` / ADR-0010 | 从 item 182 **剥离**；当前消费链统一走 `market_grant`；后续另立需求，不作为 M3 阻断项 |
| P11 | 整体 CONDITIONAL ACCEPT（139/144/153/160/173/174/177 关闭；UI-B 列表徽标仅 DOM JSON、截图仅详情等观察在案） | 不称生产验收；非 M3 卡 |

## 3. 操作约束（Owner 2026-12-25）
- **在 item 182 未闭环前**（161/164 已于 2026-12-25 关闭，MARKET 前必关项已清）：
  - **保持 `MARKET_*` 关闭**；**不开放生产 C 类业务写入**
  - `AUTHZ_PEP_MODE` 保持 unset；不新开 C-A/MARKET 窗口
  - 不把 item 182 降级为“已验证”；不宣称正式/无条件准入
- **item 182 未关前的硬前置**：真实外部 QMS/ERP HTTP + 外部 RIT 节点/证书受控联合 LAB；未完成前 MARKET 不开启、M4 退出不通过；字面 ToolGrant 已剥离（后续另立需求）
- M4 可推进（按 Owner 判定）；item 117 纳入 M4 节点联调跟踪；item 182 为 M4 退出硬前置
- 回滚点/证据保留；生产当前 `830ec81c`、migrations 88

## 4. 后续（B 线）
- 12-26 10:00 起：启动 item 161 / 164 / 117（A/C 已设提醒；B 线同步）
- item 182：B 准备外部 LAB 脚本/隔离库；等 Owner/环境 owner 给受控环境与外部 RIT 节点/证书窗口；A/C 独立复核
- A/C 只读复核 window1 证据并归档（item 176/184 记录）
- MARKET 开关仍关；C-A 不重开；无新生产写入
