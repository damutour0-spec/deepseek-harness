# v65–v82 受控窗口执行卡（2026-12-25 20:00–23:00 CST）

- Owner 确认：**窗口 12-25 20:00–23:00 CST + CONDITIONAL GO + 21:30 止损 + T-2h 盘点/新 dump 门禁**
- **Owner 最终确认（2026-12-23）**：操作人 **刘国良（B/ops）**；回滚责任人 **B/ops**（与见证分离）；**12-25 16:00 T-4h 放行预检**；**18:00 看 T-2h preflight Go/NoGo**；21:30 止损/回滚（旧镜像 `rollback-eb1681d1-20261223` + 窗口前新 dump 恢复）确认
- **Owner 确认（2026-12-24 晚，按 B 建议）**：**冻结 `407bc56`**（当前 mainline；`c86e597` 之后仅 ACX-B-M3 证据/docs，governance 代码与 `c86e597` 一致；含 PR-B #151、PR-C #156、179 #155、LEASE-M3 #159）并**扩展只读验证矩阵**；R4 刷新安排在 **window1 后**由 B 执行、A/C 只读复核；真实外部 QMS/ERP/RIT 联合 LAB 12-25 10:00–12:00 若环境就绪则做、否则 window1 后另排（不入 window1）；followup 161/164/117 B 12-26 起排
- 范围：**window1 仅 governance**（v65–v82 共 18 个迁移；账本 70→88）；`MARKET_*`/console/node-agent/compose/env 不变；**不含写业务/联合 LAB 验证**
- **冻结 commit（Owner 已确认）**：**`407bc56`**（含 PR-B #151、PR-C #156、item179 #155、LEASE-M3 #159；`c86e597` 之后仅证据/docs）；从净源 archive 构建新 tag；不覆盖旧 tag
- **已预构建（2026-12-24 19:07）**：`deploy-governance:window1-407bc56-20261225` = `sha256:830ec81cf13f…`；archive sha `48597e13…`；T-4h 复核 archive/镜像 ID；详见 `p0-06-window1-image-build-20261225.md`
- 生产现状（12-23 17:30）：镜像 `eb1681d`；migrations 70/v64；health 200；C-A PASS；无 ACTIVE Grant/PUBLISHED Listing/live Session/ACTIVE Lease；旧 Assignment 5（1 ready 测试行）、TaskRun 50（22 AWAITING_REVIEW 历史、**0 in-flight**）
- T-4h 提醒：`schedule-4220c807-5e26-4d52-9b43-1f10e442f163`（12-25 16:00 CST）
- T-2h 提醒：`schedule-15963da4-1ddf-43b8-8ac8-1d84bddd9667`（12-25 18:00 CST）

## 1. 人员/见证安排（T-4h 16:00 前确认）
| 角色 | 建议 | 职责 |
|---|---|---|
| Owner/批准人 | Owner | 窗口批准、Go/NoGo、止损/回滚决定 |
| 操作人 | B 线/ops 主操作（刘国良） | 执行备份/迁移/健康门/证据 |
| 独立见证人 | **A/C 或 QA**（非操作人） | 实时核对命令/输出/证据；独立签署 |
| 回滚责任人 | B 线/ops（可与操作人同人，但与见证分离） | 执行旧镜像 + dump 恢复；报告 RTO |
| 证据归档人 | B 线 + A/C 复核 | 目录/hash/索引/留存 |

> 三方（操作人 + 独立见证人 + 回滚责任人）全程在线缺一 → **No-Go**；见证人无生产 SSH 时通过共享输出/证据只读复核；具体人选 T-4h 确认。

### 已确认人选（A/C 2026-12-23 回复）
- **独立见证人 = manager agent 2（A/C 经理）**：非操作人、无生产 SSH、只读复核共享输出/证据；在线 **12-25 16:00 T-4h、18:00 T-2h、20:00–23:00 全程**；A/C 已设 15:45/17:45 提醒（item 176）
- **操作人**：B 线/ops 刘国良（Owner 已确认）
- **回滚责任人**：B 线/ops（与见证分离；Owner 已确认）
- 21:30 止损/回滚步骤、三方到场、冻结 `407bc56`/新 tag 均为 T-4h 确认项

### A/C 见证核对清单（任一不符 → No-Go/立即止损回滚）
- 基线：health 200、镜像 `eb1681d`、migrations 70/末项 v64、`AUTHZ_PEP_MODE` unset、`MARKET_*` absent、`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`、epoch=2、5xx 0、policy 20/21/22、node 在线
- 旧记录：`runtime_assignments`/`task_run` **in-flight=0**，无新业务依赖
- **新 dump**（独立目录、不覆盖准备 dump）+ sha256 + TOC；隔离 `postgres:16 --network none` 恢复（计数/孤儿/策略/RTO）——**不用 12-21 旧 dump**
- 回滚包：`rollback-eb1681d1-20261223` 可用、`a038` tag 保留；env/compose/policy/ledger 指纹
- **K-3** 旧约束名 `runtime_assignments_runtime_instance_id_role_id_key` 存在；**K-4** 旧 Assignment fail-closed 可接受；**K-2** 回滚=旧镜像+窗口前新 dump 恢复
- 冻结 `407bc56`/新 tag（含 PR-B/PR-C/179/LEASE-M3；不含未决定变更）；三方到场；21:30 止损/回滚步骤确认

> window1 不含写业务/联合 LAB 写验证；P0-07/179/LEASE-M3 仅做**只读冒烟**（无写探针、不开 MARKET）；A/C 若发现风险在 12-25 16:00 前告知。

## 2. 时间线（CST）
| 时间 | 动作 |
|---|---|
| T-4h 16:00 | 三方确认；冻结 `407bc56`/新 tag；确认扩展只读矩阵；确认无新业务写入；Owner 放行预检 |
| **T-2h 18:00** | 执行 preflight（见 §3）；刷新 dump + 隔离恢复；重盘旧行；向 Owner/A/C 报 Go/NoGo |
| T-30m 19:30 | 最终基线核对；Owner 最终 Go；窗口开始前不再变更生产 |
| **T-0 20:00** | 开始：停/限写 → 迁移 v65–v82 → 启动 → 健康门/只读验证 |
| **21:30 止损线** | 未完成迁移+启动+健康门+核心只读验证 → **立即回滚**（旧镜像 + dump 恢复），不向前硬修 |
| 22:00–23:00 | 观察窗 ≥15–30 分钟；收尾/关窗/证据归档；Owner 宣布结果 |
| 23:00 | 窗口结束（超时按回滚/Owner 裁定） |

## 3. T-2h preflight（18:00；任一失败 → No-Go）
1. **基线**：health 200；镜像 `eb1681d`；migrations **70**/末项 `migration-v64-p1-tenant-config.sql`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；`AUTH_DISABLED=false`；`RUNTIME_IDENTITY_MODE=enforce`；epoch=2；5xx 0；policy 20/21/22 在；node.win.1 在线
2. **旧行重盘**：`runtime_assignments`、`task_run` 的 in-flight **=0**；旧行无新增业务依赖/无新 Grant/Listing/Session/Lease；有变化 → No-Go
3. **新 dump**：`pg_dump -Fc` 新文件（独立目录/时间戳）+ sha256 + 大小 + TOC；不得覆盖准备阶段 `pre-v65-v82.dump`（09:19Z）
4. **隔离恢复**：`postgres:16 --network none` 恢复新 dump；exit 0；migrations 70/v64；关键表计数与生产一致；孤儿 0；policy 20/21/22；记录 RTO（参考 26.68s）
5. **回滚包**：旧镜像 tag `deploy-governance:rollback-eb1681d1-20261223` 可用；更早 `rollback-a038-20261223` 保留；`pre-v65-v82.dump` 保留；env/compose/policy/ledger 指纹
6. **K-3**：核对 `runtime_assignments_runtime_instance_id_role_id_key` 默认名存在；不符 → No-Go
7. **K-4**：确认旧 Assignment 业务依赖可接受 fail-closed；首轮新 Grant 同 Release 约束已知
8. **目标源/tag**：冻结 `407bc56`；重新计算 archive sha 须为 `48597e13…`；核对新 tag 镜像 ID `830ec81c…`；不覆盖旧 tag
9. **三方/止损/回滚步骤**确认；向 Owner/A/C 发 preflight 结果

## 4. 窗口执行/验证
- 部署源：预构建 `deploy-governance:window1-407bc56-20261225`（`830ec81c…`）；**仅** `governance` 服务；`--no-build` 使用新 tag；不覆盖旧 tag
- 迁移：`migrate-and-start` 应用 v65–v82；期望日志 `applied=18 skipped=70 total=88`
- 健康门/只读验证：health 200；5xx 0；`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；epoch=2；policy 20/21/22；ledger 88/末项 v82；v82 旧键退役+新键存在；旧行 NULL 不回填/不授权；`grantSnapshot`（LAB/代码证据）；C-A 只读冒烟（不写、不开 MARKET）
- **扩展只读冒烟（冻结 407bc56）**：P0-07 三边（C/B/RUN）只读核对；item179 主体核对/LEASE-M3 只读/无写探针（真实 RIT/QMS 写验证不入 window1）；P0-05/06/07/LEASE-M3 代码版本核对
- **21:30 止损**：未过 → 回滚；回滚步骤：停 governance → 恢复窗口前 dump（`pg_restore --no-owner --no-privileges --exit-on-error`）→ 镜像 `rollback-eb1681d1-20261223` → 仅启动 governance → health/AUTHZ/MARKET/epoch/5xx 核对 → 记录 RTO/证据
- 禁止：窗口内向前硬修、开 `MARKET_*`、改 `AUTHZ_PEP_MODE`、写业务/写探针、更新 console/node-agent/compose/env
- 证据目录：`/opt/eaagp/evidence/P0-06-WINDOW-20261225/`（新 dump/恢复/日志/health/ledger/policy/校验/时间线）

## 5. 当前状态
- **未部署**；生产 `eb1681d`、migrations 70 不变；准备证据 `P0-06-DEPLOY-PREP-20261223` 保留
- 本窗口冻结 `407bc56`（含 PR-B/PR-C/179/LEASE-M3；只读冒烟，不含写验证）
- **R4**：Owner 已同意 window1 后 B 刷新当前备份 + 隔离恢复，A/C 只读复核；3 条 digest 差异由 Owner/QA 判定
- **真实外部 LAB**（item 182/LEASE-M3 残余）：**A/C 2026-12-25 09:20 确认无外部 QMS/ERP/RIT 环境访问权限，10:00–12:00 外部 LAB 未就绪 → 按 Owner 决定 window1 后另排**；不入 window1；item 182 保留
- **A/C 见证确认（09:20）**：T-4h 16:00 / T-2h 18:00 / 20:00–23:00 在线（manager agent 2）；15:45/17:45 提醒；核对清单与 B runbook 一致
