# T4-SEC 设计交付索引（pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**。已按 Human 2026-11-12 评审（架构 8/10、流程 7/10、职责 7/10、页面 8/10）修订；**设计基线未冻结，不构成开发授权**。
- Task：`T4-SEC` — SEC 平台 v2.1 扩展（Action/kind、Principal/Decision v2、审批、密钥、撤权）
- 主责：Product Designer Agent（SEC 板块 · 会话 `pd-sec`）；流程负责人：Manager Agent
- 修订任务：[revision-task.md](./revision-task.md)；修订顺序按 Human 指定：定位 → IA/业务流程 → 数据模型/Handoff → Wireframe/原型/截图
- 边界：只改 `pd-sec/`；未写生产代码、未改其他模块/Architect 文件、未 commit/push；不伪造 Human 确认或基线冻结。

## 1. 修订结论

- **保留 P01–P08 八页骨架**，不推翻重做；页面内部按 R01–R14 增强。
- 新增 **P09 身份与主体（Principal Registry）**、**P10 Action 注册表（只读）**、**P11 安全审计关联**、**P12 批量撤权（申请/执行）**。
- 批量撤权**不复用 M01**：新增 `market-grant-bulk-revoke` kind + impactSnapshot + 二次审批 + 逐 Grant 结果。
- 撤权三层权威明确：**MKT**（Grant 事实/回执）、**RUN/GW/DSH**（Lease/ToolGrant/epoch/fencing/终止）、**SEC**（命令/审批/证据）；禁止 SEC 单方面记"已撤"而 RUN 仍执行。
- 五项 Human 决策（OQ-SEC-02/03、OQ-28、OQ-SEC-05/08、OQ-SEC-06）已同步到 IA/Handoff/决策记录/原型；OQ 状态区分「Human 已决策」与「Architect 技术契约」。
- SEC 定位升级为 **EAAGP 企业安全治理控制面**（身份主体、权限策略引用、授权决策、凭证信任、运行时安全状态、审计证据），并区分 SEC Decision / PDP Policy Decision / PEP 执行。

## 2. 交付清单（15 份文档 + 原型 + 48 截图）

| # | 文件 | 内容 |
|---|---|---|
| 1 | [00-deliverable-index.md](./00-deliverable-index.md) | 本文件：修订索引、计数、边界、NOT RUN、剩余 OQ |
| 2 | [01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md) | 页面清单与 IA：12 页、角色权限、导航、对象状态、跨页数据、五项决策落点 |
| 3 | [02-wireframe.md](./02-wireframe.md) | Wireframe（12 页 + M01 + 自检；v2 修订标注） |
| 4 | [03-high-fidelity-ui.md](./03-high-fidelity-ui.md) | 高保真 UI（视觉规范 + 48 截图逐页说明） |
| 5 | [04-interaction-spec-and-prototype.md](./04-interaction-spec-and-prototype.md) | 交互规格、原型运行、32 项自检 |
| 6 | [05-ui-state-matrix.md](./05-ui-state-matrix.md) | 12 页（P05 含资源吊销子视图）× 8 状态矩阵（正常/空/加载/错误/无权限/冲突/stale/UNKNOWN） |
| 7 | [06-design-handoff.md](./06-design-handoff.md) | 页面—读模型—API—权限映射、跨模块状态、GAP |
| 8 | [07-design-decisions-and-open-questions.md](./07-design-decisions-and-open-questions.md) | DD-SEC 决策、OQ 状态（Human 已决策 vs Architect 契约） |
| 9 | [08-screenshot-evidence.md](./08-screenshot-evidence.md) | 48 张截图证据（sha256/尺寸/方法/目视记录） |
| 10 | [09-traceability-and-review-checklist.md](./09-traceability-and-review-checklist.md) | REQ/ADR/R01–R14 追溯、Human 走查脚本、NOT RUN |
| 11 | [10-system-position-and-design-rationale.md](./10-system-position-and-design-rationale.md) | **定位与设计思路（v2）**：企业安全治理控制面、SEC/PDP/PEP 三层、撤权三层权威、批量撤权、fencing |
| 12 | [11-business-flows.md](./11-business-flows.md) | 业务流程：身份同步、审批→激活回执、单条撤销、批量撤权、密钥轮换/紧急吊销、审计关联、跨模块状态 |
| 13 | [12-data-model-and-authority-contract.md](./12-data-model-and-authority-contract.md) | 数据模型与跨模块权威契约（Principal/Approval/Activation/Bulk/Wave/Key/Audit） |
| 14 | [13-resource-revocation-and-incident-design.md](./13-resource-revocation-and-incident-design.md) | **TC-PD-SEC-01**：P05 资源吊销视图、P11 SECURITY_INCIDENT 链、双人复核、break-glass+24h、R-05 202 的线框与流程 |
| 15 | [14-dsh-version-lock-and-trigger-guard.md](./14-dsh-version-lock-and-trigger-guard.md) | **TC-SEC-03/01**：DSH 定锁方案 A（0.2.2-rc.1，Human 已批准）、触发能力禁用、升级断言；实现与测试结果 |

### 2.1 可运行原型与截图

| 项 | 路径 | 说明 |
|---|---|---|
| 可交互原型（单文件、零依赖） | [`prototype/sec-console.html`](./prototype/sec-console.html) | 12 页 + M01 + 8 状态模拟 + 身份切换 + 32 项自检 |
| 截图（1440×900） | [`assets/01-grant-list.png`](./assets/01-grant-list.png) ～ [`assets/48-selftest.png`](./assets/48-selftest.png) | 48 张 Chrome Headless 实际渲染 |
| 截图工具（设计工具） | [`tools/capture-screenshots.mjs`](./tools/capture-screenshots.mjs) | Chrome CDP 零 npm 依赖 |
| 采集证据 | [`evidence/capture-result.json`](./evidence/capture-result.json) | 尺寸、URL、运行时错误 0、自检 32/32 |

## 3. 计数

| 指标 | 数量 |
|---|---|
| 产品页面 | **12**（P01–P12；P06 含 4 类 kind 变体；P05 含资源吊销子视图） |
| 关键模态 | **1**（M01 单条撤销；**不复用**于批量撤权） |
| 原型自检视图 | **1**（U01） |
| 截图 | **48**，全部 1440×900，运行时错误 0，溢出 0 |
| 原型自检 | **32 / 32 PASS**，含 13 页面 × 8 状态 = 104 组合渲染 |
| 审批 kind | **4**（grant / subscribe / listing-review / **bulk-revoke**；`market-install` 退役只读） |

## 4. 关键修订证据（截图）

| 修订 | 证据 |
|---|---|
| R01 Principal Registry | [32 主体列表](./assets/32-principal-list.png)、[33 主体详情](./assets/33-principal-detail.png)、[34 同步异常](./assets/34-principal-sync-exception.png)、[35 归属缺失](./assets/35-principal-orphaned.png) |
| R02 批量撤权审批 | [36 批量申请](./assets/36-bulk-request.png)、[31 批量审批 kind](./assets/31-bulk-approval.png)、[37 逐 Grant 结果](./assets/37-bulk-execution.png) |
| R03 撤权权威边界 | [09 联动看板（责任模块/异常/风险）](./assets/09-revocation-board.png)、[12 联动详情](./assets/12-revocation-detail.png) |
| R04 fencing/顺序 | [14 fencing](./assets/14-revocation-fencing.png)、[15 风险/关闭](./assets/15-revocation-risk.png)、[13 UNKNOWN](./assets/13-revocation-detail-unknown.png) |
| R06 激活回执 | [30 RECEIPT_LOST](./assets/30-activation-receipt.png)、[02 授权链/激活状态](./assets/02-grant-detail.png) |
| R07 Action 注册表 | [38 只读注册表](./assets/38-action-registry.png) |
| R08 审计关联 | [39 关联链与缺环](./assets/39-audit-links.png) |
| R09–R11 页面增强 | [01 筛选/主体下钻](./assets/01-grant-list.png)、[02 授权链](./assets/02-grant-detail.png)、[15 风险处理](./assets/15-revocation-risk.png) |
| R12 Hash 服务端计算 | [26 批量审批 Hash 面板](./assets/31-bulk-approval.png)、[19 授权审批](./assets/19-approval-grant.png) |
| R13/R14 密钥 | [41 密钥总览（目标能力）](./assets/41-keys-overview.png)、[46 未实现 purpose 禁用](./assets/46-key-target-disabled.png)、[47 紧急吊销 NOT RUN](./assets/47-key-emergency.png) |
| 状态覆盖 | [04 空](./assets/04-grant-list-empty.png)、[05 加载](./assets/05-grant-list-loading.png)、[06 错误](./assets/06-grant-list-error.png)、[07 无权限](./assets/07-grant-list-denied.png)、[08 stale](./assets/08-grant-list-stale.png) |
| TC-PD-SEC-01 | [25 资源吊销视图](./assets/25-resource-revocation-view.png)、[26 202 REQUESTED](./assets/26-resource-202.png)、[27 SoD 禁止自审](./assets/27-resource-sod.png)、[29 break-glass](./assets/29-resource-breakglass.png)、[40 SECURITY_INCIDENT 链](./assets/40-audit-incident-chain.png) |
| 自检 | [48 selftest 32/32](./assets/48-selftest.png) |

## 5. 边界与 NOT RUN

1. 只做设计；未写生产代码、未改 Migration/SEC 注册表/其他模块文件、未 commit/push。
2. 原型数据/审批/批量执行/激活回执/fencing/终止/密钥轮换均为演示；自检不是 QA/E2E/验收。
3. 真实身份同步、审批事务、payloadHash 服务端复算、批量执行、epoch/fencing、终止回证/补偿、Ed25519 验签、HSM/信任分发、企业 SSO/CA、生产部署：**NOT RUN**。
4. 独立 QA、E1–E3、Human 冻结：**PENDING**；本包不声称已冻结/已批准接口。
5. 目标能力（Manifest/Lease/ToolGrant/Ready 密钥、紧急吊销）明确标注 NOT RUN，不把设计定义当已实现。

## 6. 剩余开放问题（Human 已决策项不再列为 OPEN）

| ID | 问题 | 决策人/状态 |
|---|---|---|
| OQ-SEC-07 | 终止证据/补偿队列归属（SEC 聚合 vs RUN 提供） | Architect + RUN + SEC，OPEN |
| OQ-SEC-09 | `market-install` 历史审批只读映射范围 | Manager + SEC，OPEN（OQ-31 已建议） |
| OQ-SEC-10 | 审计导出再授权入口 | Human + SEC，OPEN（本模块不含导出页） |
| OQ-SEC-14 | 批量撤权 impactSnapshot 变化后的重审批阈值 | Architect + SEC，OPEN（建议任何增加即重审） |
| OQ-SEC-15 | revocationEpoch/fencing 本地缓存持久化与防回滚 | Architect + SEC，OPEN |
| 技术契约 | 四类 kind payload/API、ActivationReceipt、Principal 读模型、Action 注册表、审计关联索引、`approvals` 扩展 Migration 顺序 | Architect 联合检查（阶段三/四） |
| V-1 | DSH 定锁方案 A（0.2.2-rc.1） | **Human 2026-11-13 已批准**；GW lock 已更新 |
| V-2 | `webhook` 按工具名 deny 是否足够（无同名插件包）；升级断言 CI 归属 | SEC/GW + Manager/QA，OPEN |
| TC-SEC-01 | DSH 触发器禁用 + 升级断言 | **已实现**：node-agent patch + PEP guard + CI 断言；测试 33/33 PASS |
| TC-SEC-02 | 资源吊销后端（双人表/事件号/R-05 202） | **已实现**：migration + API + 嵌入 PG 测试 7/7 PASS；R-05=202、request≠approve |
| TC-SEC-03 | DSH 版本锁定 | **已实现**：0.2.2-rc.1；env/default/fixture/lock 一致；版本断言 5/5 PASS |

> 已确认（不再 OPEN）：OQ-SEC-02 导航归 SEC；OQ-SEC-03 扩展 `approvals`、`approval` 退役/合并；OQ-28 组织岗位 SEC/企业身份权威 + MKT 只读投影；OQ-SEC-05/08 单条可撤销、批量需二次审批；OQ-SEC-06 目标态 5 purpose 且仅 Release 已实现。

## 7. 下一步

1. 交 Architect 联合检查（重点：四类 kind/激活回执/fencing/Principal/Action 注册表/审计关联、Migration 顺序）。
2. Human 评审修订后的定位/IA/流程/原型；确认后更新 Decision Log 并冻结设计基线。
3. 冻结前本目录全部保持 `DRAFT/PROPOSED`，不得据此修改生产代码或注册表。
