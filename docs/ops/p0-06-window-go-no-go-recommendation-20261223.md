# v65–v82 部署窗口与 Go/NoGo 建议（供 Owner 决策，2026-12-23）

- 准备阶段：**PASS**（备份 + 隔离恢复/回滚演练；证据 `docs/ops/p0-06-v65-v82-deploy-prep-20261223.md` / `/opt/eaagp/evidence/P0-06-DEPLOY-PREP-20261223/`）
- B 线复核：v81/v82 通过；生产门禁 **CONDITIONAL GO**（`docs/ops/v81-v82-b-review-20261223.md`）
- A/C 门禁计划：`docs/ops/p0-06-v81-v82-prod-deploy-gate-plan-20261223.md`
- 生产现状：镜像 `eb1681d`；migrations **70**（末项 v64）；health 200；C-A PASS；无 ACTIVE Grant/PUBLISHED Listing；`MARKET_*` 关；`AUTHZ_PEP_MODE` unset；epoch=2

## 建议（推荐）
**建议：CONDITIONAL GO — window1 仅部署 governance（v65–v82 共 18 个迁移）**
- 建议窗口：**2026-12-24（周四）20:00–23:00 CST**（2–3 小时；与 12-24 下午 PR-B 本地 LAB 分开；低业务时段）；备选 12-25 20:00–23:00
- 发布范围：**仅 governance 镜像**；不更新 console dist/node-agent/compose/env；不启 `MARKET_*`；`AUTHZ_PEP_MODE` 保持 unset
- 发布源：pin 一个经复核的 commit（建议在冻结时取 mainline 并记录 archive sha；本建议基于 `3b4af68` 附近；**不含 PR-B #151 / PR-C / PR-B 联合 LAB**）
- 理由：生产当前无 ACTIVE Grant/无 PUBLISHED Listing、市场窗口关闭，P0-06 旧 Assignment fail-closed 与 P0-07 RUN 行为变更的业务暴露低；准备/回滚演练已 PASS；可先完成 schema/代码升级，再做 PR-B/PR-C 与 MARKET/C-A 写窗口（window2）

### 若 Owner 要求 P0-07 端到端（PR-B+PR-C）先完成
**则本窗口 No-Go / 顺延**：等 PR-B #151 合并 + 联合 LAB 通过 + PR-C 启动/合并 + LEASE-M3/ACX-B-M3 后，再做一次包含完整 P0-07 的受控窗口（避免 P0-07 分两次跨窗口生效）。

## Owner 需确认的决策
1. **范围**：批准 **v65–v82 共 18 个迁移**（70→88）；不接受仅 v71–v82（12 个，v75 会 42P01）
2. **窗口**：12-24 20:00–23:00（或指定）；操作人/见证人/回滚责任人；证据归档人
3. **发布源/tag**：pin commit + 新镜像 tag（不覆盖 `rollback-eb1681d1-20261223`/`rollback-a038-20261223`）；从净源构建
4. **范围边界**：仅 governance；不捆绑 console/node-agent/PR-B/PR-C/MARKET 写窗口/PG16/v83
5. **回滚接受**：旧镜像 + 窗口前 DB dump 恢复；**RTO 目标 ≤30 分钟**（DB 隔离恢复实测 26.68s；完整生产回滚 NOT RUN）；迁移部分失败默认恢复 dump，不窗口内向前修复（除非 Architect+Owner 另批）
6. **旧数据行为**：接受旧 Assignment / 旧 TaskRun 部署后 fail-closed（`ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED` / TD-02 门禁）；需先盘点生产旧行与业务依赖；无业务依赖才开窗
7. **开窗前**：刷新/确认新 dump（当前 09:19Z，若之后有变更需重做）+ 隔离恢复；K-3 约束名 preflight；旧 Assignment 盘点；policy 20/21/22/env/compose/health/epoch 基线；独立见证
8. **备份/证据保留**：≥14 天或至下一稳定检查点；保留 `CA-EPOCH-20261223`、本次 `P0-06-DEPLOY-PREP-20261223` 与新 dump
9. **D-9 接受度**：接受 P0-05/P0-06/P0-07 RUN/RS-4/P11 等行为随镜像生效（PR-B/PR-C 未包含）；或顺延至完整 P0-07

## Go / NoGo 条件
### Go（全部满足）
- Owner 书面批准上述 1–9；窗口/人员/见证确定
- 生产基线：migrations 70/v64、health 200、AUTHZ unset、MARKET off、epoch=2、policy 20/21/22 在；与准备证据一致
- 新 dump + sha + TOC + 隔离恢复成功；旧镜像 rollback tag 可用
- preflight：K-3 旧约束名存在；旧 Assignment/TaskRun 盘点完成且业务可接受 fail-closed；无 MARKET 写窗口
- 操作人+见证人到位；回滚包/脚本就绪；观察窗 ≥15–30 分钟

### NoGo（任一即停）
- 迁移账本不是 70/v64；v65–v82 超出 Owner 批准范围
- K-3 约束名不符（v82 DROP IF EXISTS 静默 no-op 风险）
- 存在依赖旧 Assignment/TaskRun 的正常业务；旧行 fail-closed 影响不可接受
- 备份/隔离恢复未完成、dump 过旧、rollback tag 不可用
- health/5xx/节点/policy/env/epoch 偏离基线；出现非计划写入
- 要求 PR-B/PR-C/联合 LAB 一起生效（则改期）

## 风险要点（来自门禁计划/复核）
- 18 迁移 v65–v82 一次 apply；部分失败不回滚已提交前序；默认恢复 dump
- v82 后旧镜像 upsert 42P10 → 必须 DB dump 恢复，不能只换镜像
- K-3 约束名 preflight；K-4 旧 Assignment 全部 fail-closed、新 Grant 同 Release 优先
- 不随本次更新：console dist、node-agent、compose/env
- 生产窗口前需刷新 dump（当前 09:19Z）；本建议不构成窗口批准

## 附录：旧 Assignment/TaskRun 盘点（2026-12-23 17:30 CST，只读）
| 项 | 数值 | 结论 |
|---|---|---|
| ACTIVE Grant / PUBLISHED Listing / live Session / ACTIVE Lease | 0 / 0 / 0 / 0 | 无活动业务 |
| `runtime_assignments` 总数 | 5 | 均旧行（生产尚无 `grant_id` 列；v81 后为 NULL） |
| accept_new_tasks=true | 2（`asg.1795750681335` ready；`asg.1795051653120` pending/离线 ui-verify） | 部署后旧行 fail-closed；`asg.1795750681335` 为 QMS 测试行，随 Grant 撤销已无活动授权 |
| ready | 1（`asg.1795750681335`） | node.win.1 可能不再 READY；无活动业务，接受 |
| `task_run` 总数 | 50 | 22 AWAITING_REVIEW / 19 COMPLETED / 6 TERMINATED / 3 CANCELLED |
| in-flight（PENDING/DISPATCHING/RUNNING） | **0** | 无在途任务；AWAITING_REVIEW 为历史行 |
| 节点 | `node.win.1` ready epoch=2；`node-ui-verify-01` building/离线 | 无活动依赖 |

盘点结论：**旧行均为测试/历史行，无活动业务依赖；接受部署后 fail-closed**（但开窗前 T-2h 须重盘，任何变化/新增 in-flight → No-Go）。

## 附录：Owner 建议的防疲劳/止损门禁（B 线接受）
- 窗口：**优先 12-25 20:00–23:00 CST**；12-24 仅当 LAB 按时结束、团队不疲劳、三方在场；LAB 超时/疲劳 → 自动顺延 12-25
- **21:30 止损线**：21:30 前未完成迁移+启动+健康门+核心只读验证 → 立即回滚（旧镜像 + dump 恢复），不向前硬修
- **T-2h**：重盘旧 Assignment/TaskRun + 刷新 dump + sha/TOC + 隔离恢复 + K-3/ledger/policy/env 基线；同步 Owner；不合格 No-Go
- 三方全程在线：操作人 + 独立见证人 + 回滚责任人；缺一 → No-Go
