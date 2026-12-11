# 10 · 返工响应（Rework Response）— 按 Human 采纳决策与评审问题逐项落实

- 文档状态：DRAFT（2026-11-12 返工交付；**设计基线未冻结，待复审与 Human 签批**）
- 触发：Human 已采纳四方调和决策（[adopted-decisions.md](../decisions/adopted-decisions.md)）、[design-review-decision-table.md](../design-review-decision-table.md)、设计评审报告 [09-mkt-design-review.md](./09-mkt-design-review.md)
- 范围：仅修改 `.tasks/review/EAAGP-004-v2/pd-mkt/`；未写生产代码、未改其他模块 PD 文件、未改 Architect 契约、未 commit/push。
- 原型：`prototype-mkt.html`（返工版）；截图 [`screenshots/`](./screenshots/) 49 张；证据与哈希见 [07](./07-screenshot-evidence.md)。

## 1. 页面归属与 IA 重排（A1 / A2 / A3 / A4 / A6）

| 原页面（返工前） | 处理 | 返工后 | 依据 |
|---|---|---|---|
| MKT-05 上架审核（含通过/驳回决策） | **移除决策页**；上架只保留编辑与我的上架只读状态，审核/发布深链 SEC P05/P06 | 我的上架（MKT-03）内「审核进度」+ `SEC · 审批 P06` 深链 | A1；OQ-SEC-02 |
| MKT-06 授权管理列表（含撤销） | **归 SEC P01/P02**；MKT 改为「我的授权申请」申请方列表，撤销/授权管理深链 | MKT-05 我的授权申请 | A1 |
| MKT-08 授权详情（审批决策卡 + 撤销） | **改为申请方只读详情**；审批/撤销深链 SEC；仅保留激活回执、重试激活（授权管理员）与只读证据 | MKT-07 授权申请详情 | A1 / C1 |
| MKT-11 订阅详情（含审批决策） | 保留 MKT 订阅详情；**审批深链 SEC**；新增 **AUTO 只读调度子区** | MKT-10 订阅详情（含 AUTO 只读 Tab） | A2 / A4 |
| MKT-12 市场审批中心 | **移除**（整页归 SEC P05/P06），MKT 只保留深链 | 导航footer + 各处 `SEC · 审批` 深链 | A1 |
| 市场审计 P14 | 归 SEC（A3）；MKT 不建页，详情页给只读深链 | 深链 `/audit/market` | A3 |
| — | **新增** DSH 条目详情、DSH 授权申请向导、DSH 申请详情、DSH 自动化只读页 | DSH-02/03/05/08 | B1、P1-1/6/21 |
| — | **新增**「我的订阅」列表与订阅申请向导（对象/页面归 MKT） | MKT-08/09 | A2 |

### 1.1 返工后页面清单（18 页）

| ID | 页面 | 类型 | 归属 | 截图 |
|---|---|---|---|---|
| MKT-01 | 市场目录 | 发现 | MKT | 01～04 |
| MKT-02 | 条目详情（固定版本/能力/证据） | 发现 | MKT | 05～06 |
| MKT-03 | 我的上架（活动/待审修订、审核状态只读） | 上架 | MKT | 07 |
| MKT-04 | ListingRevision 编辑器（4 步） | 上架 | MKT | 08～09 |
| MKT-05 | 我的授权申请（申请方列表） | 申请 | MKT | 10～11 |
| MKT-06 | 授权申请向导（5 步） | 申请 | MKT | 12～14、22～24 |
| MKT-07 | 授权申请详情（只读 + 激活回执） | 申请 | MKT | 15～21 |
| MKT-08 | 我的订阅（活动/待审修订） | 订阅 | MKT | 25 |
| MKT-09 | 订阅申请向导（6 步，含 Event 裁剪/负责人/可配置策略） | 订阅 | MKT | 26～28 |
| MKT-10 | 订阅详情（AUTO 只读调度子区 + 运行控制） | 订阅 | MKT | 29～35 |
| DSH-01 | 企业 Agent 市场（资源自检门禁 + 筛选） | 消费 | MKT | 36～40 |
| DSH-02 | 条目详情（未授权可看） | 消费 | MKT | 41 |
| DSH-03 | 授权申请向导（本人岗位） | 消费 | MKT | 42 |
| DSH-04 | 我的申请（effectiveState + 说明） | 消费 | MKT | 43 |
| DSH-05 | 申请详情（只读 + 时间线 + 深链） | 消费 | MKT | 44 |
| DSH-06 | 我的岗位（S-NOENV / 到期提示 / 新版本） | 消费 | MKT | 45 |
| DSH-07 | 岗位详情/启动前校验（E-01 唯一入口、B2 单岗位） | 消费 | MKT | 46～48 |
| DSH-08 | 自动化（AUTO/RUN 只读投影，修复死链） | 消费 | MKT（只读） | 49 |

> 不属于 MKT 的页面（SEC P01/P02/P05/P06/P12/P14、AUTO 调度队列、RUN P18/P19、FLT 资源、DELIV 会话装载）在 MKT 页面中以**深链 + 只读投影**出现，不重复建页。

## 2. 采纳决策逐项落实

| 决策 | 要求 | 设计落点 | 证据 |
|---|---|---|---|
| **A1** | MKT-05/06/08/11/12 归 SEC；MKT 保留发现、上架编辑、申请向导（控制台+DSH）、我的申请、申请方只读详情（审批/撤销深链 SEC） | 删除 MKT-05 决策页、MKT-06 管理列表、MKT-12；MKT-06→我的授权申请；MKT-08→只读详情；MKT-11→保留详情但无决策；所有审批/撤销按钮改为 `SEC · P05/P06/P01/P02/P12` 深链；README/01/06 更正职责描述；PD-MKT-04 标注已裁定 | 截图 10～21、26、29～35、43～44；[01 §2](./01-page-inventory-and-ia.md)、[06 §1](./06-design-handoff.md) |
| **A2** | 订阅对象/页面归 MKT；AUTO 在 MKT-11 嵌入只读调度子区；审批参数只读、修改走新 revision；运行期只允许 trigger.enabled 与暂停/恢复；池只引用 poolId 深链 FLT | MKT-08/09/10 保留；MKT-10 增加「调度与配额（AUTO 只读）」Tab + 排队/调度决策/配额；运行控制卡仅列允许项；参数变更提示必须新修订重审；池候选按 D5 动态计算、跨池不可相加 | 截图 29（配置）、**30（AUTO 只读）**、31～35；[01 §3](./01-page-inventory-and-ia.md)、[06 §2](./06-design-handoff.md) |
| **B1** | 业务用户在 DSH 以本人岗位申请；管理员可代申请但不得自审；DSH 申请向导与「我的申请」由 MKT 设计实现；DSH 申请接口执行资源门禁；Grant 绑定岗位不绑定设备 | 新增 DSH-02/03/05；DSH-03 只列本人岗位；控制台 MKT-06 提供 `role=admin` 代申请视图并标注 SoD；DSH 申请受资源门禁（未注册→403/门禁） | 截图 22（代申请 SoD）、42、43、44；[04 §3](./04-interaction-spec.md) |
| **C1** | 接入 effectiveState（激活四态）；前端只渲染服务端 effectiveState | 全包状态改为 `WAITING_APPROVAL / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED` + 业务终态；新增激活回执卡（回执 ID/截止/失败码/重试）；删除「审批通过 → ACTIVE」表述；列表/详情/DSH 一致 | 截图 15～20、25、31～35、43～44；[05 §2](./05-ui-state-matrix.md) |
| **C2** | 复核闸门 = 副作用/生效前闸门（非创建即待复核）；复核前不得有外部副作用 | 订阅向导复核策略说明；MKT-10 运行投影标注「AWAITING_REVIEW = 副作用前阻断」；不设计「创建即待复核」状态 | 截图 27、29、32、49；[04 §4](./04-interaction-spec.md) |
| **D3** | 停用→派生展示「终止 · 未生效」（effectiveState=STOPPED + 终止链；非枚举值）；AWAITING_REVIEW 进终止链、复核任务关闭；PAUSED 时复核照常 | MKT-10 `STOPPED` 变体展示终止进度（RUN 只读投影）+ `终止 · 未生效`；待复核行改为「复核任务已关闭」；PAUSED 横幅明确「复核照常」 | 截图 32（PAUSED）、**33（STOPPED 终止链）**；[05 §3.7](./05-ui-state-matrix.md) |
| **E1** | 下架后 ACTIVE 订阅继续，只禁新申请；下架后编辑订阅等同新申请应拒绝 | 我的订阅/订阅详情增加「Listing 已下架 · 继续运行」变体与横幅；编辑/新申请入口禁用说明 | 截图 34；[04 §5](./04-interaction-spec.md) |
| **E2** | 活动修订 + 待审修订并存；通过后原子切换；驳回/过期/激活失败丢弃待审；同一时刻最多一个待审 | 我的订阅/订阅详情「活动 rev1 + 待审 rev2」双修订组件与横幅；修订历史表；列表双 chip | 截图 25、31；[02 §11](./02-wireframe.md) |
| **F2** | 会话启动唯一入口 E-01 `POST /sessions`；G-09 SUPERSEDED；E-01 增加 orgPositionId；同资源门禁 | DSH-07 启动按钮/说明改为 E-01 唯一入口；携带 `orgPositionId`；标注 G-09 已 SUPERSEDED | 截图 46～48；[06 §1](./06-design-handoff.md) |
| **G5** | Event 适用裁剪（allowedCapabilities ⊆ manifest + capabilityDigest 纳入 payloadHash + PEP）；主体为组织岗位/组织单元；另设负责人用户字段 | 订阅向导新增「Event 能力裁剪（默认最小集）」与「负责人用户（联系/告警/复核 SoD，不作授权主体）」；预览摘要与 payloadHash 说明 | 截图 28；[06 §2](./06-design-handoff.md) |

## 3. P0 阻断问题修复

### P0-1 模块边界与 OQ-SEC-02 冲突 → 已修

- 删除 MKT-05（审核决策）、MKT-06（授权管理列表）、MKT-12（市场审批中心）；MKT-08/MKT-11 的决策卡全部移除。
- 所有审批/撤销/授权管理入口改为深链 `SEC · 审批 P05/P06`、`SEC · 授权管理 P01/P02`、批量撤权 `SEC P12`。
- README §2、01 §1/§2、06 §1 已更正 SEC 职责；08 中 PD-MKT-04 标注为「已裁定：并入 SEC 审批中心，MKT 不建页」。
- 证据：截图 10、15～21、29～35、43～44；[01 §2](./01-page-inventory-and-ia.md)。

### P0-2 「审批通过 ≠ 生效」两层状态 → 已修

- 全包渲染 `effectiveState`；新增 `ACTIVATION_PENDING / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED`。
- 决策按钮文案不再出现在 MKT；审批通过后页面显示「审批通过 · 等待激活」，不显示「已授权」。
- 激活回执卡展示 state / receiptId / deadlineAt / failureCode / failureReason / lastQueriedAt / retryable；`RECEIPT_LOST` 只能由服务端按 deadline 判定，前端不推断。
- 重试激活：`POST /agent-grants/{id}/retry-activation` / `.../automation-subscriptions/{id}/retry-activation`；授权管理员可用，业务用户只读。
- 证据：截图 15～20、31～35、43～44；[05 §2/§3.3](./05-ui-state-matrix.md)、[06 §4](./06-design-handoff.md)。

## 4. P1 重要问题逐项修复

| ID | 问题 | 修复 | 证据 |
|---|---|---|---|
| P1-1 | Session 授权申请入口偏离基线（应在 DSH 按本人岗位申请） | 新增 DSH 授权申请向导（本人岗位）；保留控制台向导（管理员代申请）；两者提交后都在「我的申请」可查 | 截图 42～44，21～24 |
| P1-2 | 原型 SoD 违例（申请人看到可用决策卡） | MKT 页面不再有决策卡；控制台代申请显示「提交后不得审批同一申请」；DSH 申请详情只读、无决策 | 截图 22、44 |
| P1-3 | 冲突态仍可审批、EXPIRED 与 INVALIDATED 混淆 | 冲突变体：状态切到 `PARAM_CHANGED`、旧审批 INVALIDATED、无决策入口、给重新提交；区分 EXPIRED（到期）与 INVALIDATED（参数/版本变化）文案 | 截图 19、23；[05 §3.6](./05-ui-state-matrix.md) |
| P1-4 | EVENT-only 条目暴露会话入口 | 新增对称规则：非 SESSION 无会话申请/启动；控制台与 DSH 卡片按 executionModes 渲染 CTA | 截图 01、36、41 |
| P1-5 | DSH 门禁语义不一致（列表 200+空、动作 403、缺暂停/吊销/过期；删除只读目录） | DSH-01 拆为四种资源自检门禁（未注册/暂停/吊销/证明过期）+ 自检不可用 fail-closed；明确列表 200+空、动作 403；无「只读目录」；空列表与「暂无可见条目」区分 | 截图 36～40；[05 §3.5](./05-ui-state-matrix.md) |
| P1-6 | DSH 缺未授权条目详情与搜索筛选 | 新增 DSH-02 条目详情（固定版本/能力上限/风险/数据范围/适用方式）；DSH-01 增加搜索与筛选 | 截图 36、41 |
| P1-7 | DSH 启动前校验缺 S-NOENV/池级部署/Release 签名/executor；到期误阻断 | 启动前校验 7 项；新增 S-NOENV（授权生效但无执行环境）与「即将到期仅提示不阻断」；B2 启动时选单一岗位 | 截图 45～48 |
| P1-8 | 撤权/停用缺终止过程态 | 新增终止进度组件（RUN 只读）：REQUESTED → TERMINATING → TERMINATED（可带 isPartial 标记）/ TERMINATED_UNCERTAIN / OFFLINE_HALTED；停用时 AWAITING_REVIEW 进终止链、复核关闭、派生展示「终止 · 未生效」 | 截图 21、33；[05 §3.7](./05-ui-state-matrix.md) |
| P1-9 | 新版本升级路径缺失 | MKT-02 新版本横幅 + 基于新版本申请；DSH-06「新版本可申请」；授权详情固定版本与新版本提示；订阅新版本需新订阅/新修订 | 截图 05、20、45 |
| P1-10 | Grant 主体未按本人岗位收敛；缺投影不可用态 | 业务用户只列本人岗位（非本人不可选）；授权管理员可代申请；岗位投影不可用→选择器禁用+提示（OQ-28） | 截图 12、22、42 |
| P1-11 | 市场审计 P14 归属未定 | 按 A3 归 SEC：MKT 不建页，详情页只读深链；README/01 明确归属 | [01 §2](./01-page-inventory-and-ia.md) |
| P1-12 | 订阅页面归属 MKT 与 AUTO 不清 | 按 A2/A4：订阅对象/页面归 MKT；AUTO 只读调度子区嵌入 MKT-10；AUTO 调度队列/健康深链；P18/P19 归 RUN | 截图 30；[01 §1](./01-page-inventory-and-ia.md) |
| P1-13 | 已关闭 OQ 仍按未决处理 | 同步裁定：OQ-35 默认最小集（裁剪默认全不选）；OQ-28 SEC 岗位投影；OQ-29 mTLS/资源状态；OQ-31 历史只读映射；OQ-32 一期触发器；OQ-33 复核；OQ-34 容量；OQ-35 裁剪。冲突项（OQ-31 与 usage-grant §10.6「不迁移」）列入 08 待 Architect/Manager | [08 §1](./08-open-questions-and-not-run.md) |

## 5. P2 优化项处理

| ID | 状态 | 说明 |
|---|---|---|
| P2-1 角色命名 | 已修 | 统一「授权管理员」；角色切换器含业务用户/授权管理员/岗位负责人/审批人 |
| P2-2 目录筛选维度 | 已修 | 增加场景/标签/所有者/兼容性/风险筛选 |
| P2-3 敏感证据需授权 | 已修 | MKT-02 增加「截图与敏感证据：需授权查看（PR-15）」遮罩 |
| P2-4 上架状态缺口 | 已修 | 我的上架含驳回→新修订、UNLISTED→重新上架、活动+待审双修订、DRAFT 待补全 |
| P2-5 下架影响面 | 部分 | 订阅详情展示「Listing 已下架 · 继续运行」；下架确认影响面数字未做（依赖真实统计，标注待实现） |
| P2-6 上架审核队列 | 已按 A1 归 SEC | MKT 不建队列页，深链 SEC P05；我的上架展示审核状态 |
| P2-7 审批交互与 SEC 契约 | 已修 | MKT 不再有决策/nonce/expectedPayloadHash 输入；withdraw 标注 MVP 关闭 |
| P2-8 DRAFT/REJECTED/激活失败筛选 | 已修 | 统计条 + 筛选覆盖；ACTIVE 详情执行环境只做提示（部分） |
| P2-9 Grant 向导细节 | 已修 | 版本选择器、幂等键只读、allowedResourceIds 多选、预览含状态时间线 |
| P2-10 订阅向导可配置 | 已修 | 失败/复核策略可编辑；时长用「分钟」显示 |
| P2-11 PENDING 详情数据混淆 | 部分 | 等待审批变体不再显示活动修订运行统计（页面横幅区分）；运行投影模板仍共用，标注待实现细化 |
| P2-12 订阅主体/负责人 | 已修 | 新增负责人用户字段 + 说明其不作授权主体；主体岗位失效处置列 08（N10） |
| P2-13 DSH-04 状态/时间线 | 已修 | 增加 effectiveState、时间线、原因、只读详情页 |
| P2-14 错误码 | 已修 | 统一 `SHR_*`（SHR_RESOURCE_NOT_REGISTERED / SUSPENDED / REVOKED / ATTESTATION_EXPIRED / SHR_RESOURCE_CHECK_UNAVAILABLE 等）；详见 06 §4 |
| P2-15 池 API/D5 | 已修 | 池改为 R-06 引用；跨池不可相加、候选动态计算说明 |
| P2-16 会话启动 API 两套 | 已修 | E-01 `POST /sessions` 唯一入口；G-09 标 SUPERSEDED |
| P2-17 状态矩阵「—」 | 已修 | 18 页 × 9 状态补齐/说明不适用原因；新增 effectiveState、S-REG、S-NOENV、S-TERM |
| P2-18 角色切换 | 已修 | `?role=` + 顶栏角色选择器；截图含 admin 代申请 |
| P2-19 批量撤权 | 已修 | 深链 SEC P12；撤销入口注明批量撤权二次审批 |
| P2-20 首修订 diff / visibility | 已修 | 首修订不显示「相对 rev 0」；visibility 枚举 TENANT/ORG_POSITION/PUBLIC |
| P2-21 DSH 自动化死链 | 已修 | 新增 DSH-08 自动化只读投影页，导航可路由 |
| P2-22 截图标注/错误态/D06 | 部分 | 截图编号与页面一致、补充 49 张；错误态以目录/列表为代表；D06 通知归属列入 08 开放问题 |

## 6. 文档同步

- [README](./README.md)：页面数 18、截图 49、归属与边界、原型参数、返工说明。
- [01 页面清单与 IA](./01-page-inventory-and-ia.md)：重排导航与页面、SEC/AUTO/FLT/RUN/DELIV 深链、角色与权限、追溯。
- [02 Wireframe](./02-wireframe.md)：18 页线框（含 DSH 向导/详情/自动化、AUTO 子区、effectiveState/终止链）。
- [03 高保真 UI](./03-high-fidelity-ui.md)：设计系统、新状态视觉、激活/终止/门禁组件、49 张截图索引。
- [04 交互规格](./04-interaction-spec.md)：effectiveState 流程、角色/SoD、DSH 申请、E-01、E1/E2、D3、C2。
- [05 状态矩阵](./05-ui-state-matrix.md)：18 页 × 状态（含 effectiveState、S-REG、S-NOENV、S-TERM、激活四态）。
- [06 Design Handoff](./06-design-handoff.md)：页面→API→权限→深链→错误码→回填项；SEC/AUTO/FLT/RUN/DELIV 边界。
- [07 截图证据](./07-screenshot-evidence.md)：49 张截图 URL/尺寸/SHA-256、生成命令、E0 定级、NOT RUN。
- [08 开放问题与 NOT RUN](./08-open-questions-and-not-run.md)：已裁定项、仍待 Human/Architect 决定项、未执行项。

## 7. 未在本次返工覆盖（诚实边界）

- 未实现真实 API/DB/审批/激活回执/调度；未与 SEC P05/P06、AUTO、FLT、RUN、DELIV 实际联调。
- 未做浏览器交互自动化、多分辨率/暗色/可访问性审计；截图为静态原型渲染（E0）。
- 下架影响面数字、PENDING 运行投影细化、D06 通知归属仍待实现/裁定。
- 设计基线仍未冻结；本文件不构成 Human 确认。

## 8. 第二轮定点返工（MKT-R1～R4，2026-11-12）

| # | 返工要求 | 落实 | 证据 |
|---|---|---|---|
| MKT-R1 | 删除旧 partial 状态值；grace 超时 → `TERMINATED_UNCERTAIN`；`TERMINATED` 可带 `isPartial` | 设计文件 grep = 0（09 评审归档保留原文，见下）；05 §1/§5.3 改为「TERMINATED（可带 isPartial 标记）」；原型终止链展示 `isPartial=true` 文案 | 05 §1/§5.3；截图 21、33 |
| MKT-R2 | 「终止 · 未生效」纳入契约或派生标签 | 选**派生展示标签**：`effectiveState=STOPPED`（P2 枚举）+ 终止链状态派生「终止 · 未生效」；不新增枚举；来源注明于 05 §5.3 / 06 §3.1 | 05 §1/§5.3；06 §3.1 |
| MKT-R3 | P0 拒绝引用 `400 SUB_PRIORITY_NOT_ALLOWED`（P9） | 向导不提供 P0；05 §8、06 §5、08 §1.1 含该码；无自定义优先级拒绝码 | 05 §8；06 §5；08 §1.1 |
| MKT-R4 | E-01 响应 202 / Action `mkt.session.create` / Task 由 RUN 绑定 | 06 §2/§4、01 DSH-07、04 §8 已改；原型 DSH-07 说明与按钮反馈同步；无旧 task-start Action | 06 §2/§4；01 DSH-07；04 §8 |

> 关于 09-mkt-design-review.md：该文件为二轮前的评审归档（评审人产物），保留原文不改；其中旧状态/旧口径属于历史引用，不属于本设计基线。设计基线文件（README/01～08/10/prototype）已完成 R1～R4。

## 9. 页面任务卡 TC-PD-MKT-01（订阅页调度子区，2026-11-13）

- 依据：[task-cards-2026-11-13.md §D TC-PD-MKT-01](../decisions/task-cards-2026-11-13.md)、A2、G1、G2、E2、H-12/C3。
- 交付：
  - [02-wireframe §10](./02-wireframe.md)：MKT-10 主结构 + **§10.2 调度子区（AUTO 只读）线框** + §10.3 运行期允许项 + **§10.4 订阅暂停 vs 任务暂停** + §10.5 活动/待审修订。
  - [04-interaction-spec §5.1](./04-interaction-spec.md)：暂停语义、运行期仅两项、无手动触发/P0。
  - [05-ui-state-matrix §5.4](./05-ui-state-matrix.md)：订阅暂停 vs 任务暂停状态说明。
  - [06-design-handoff](./06-design-handoff.md) §2/§4：AUTO 只读投影、任务暂停 409、运行期允许项。
  - 原型 MKT-10：AUTO 面板标注「无手动触发（G1）」「P0 不可用（G2）」；运行控制卡与订阅暂停按钮文案区分任务暂停；配置区与列表双修订展示。
  - 截图：29（ACTIVE）、**30（AUTO 只读调度子区）**、31（活动+待审修订）、32（PAUSED）、33（STOPPED 终止链）、34（E1）、35（激活失败）。
- 完成标准核对：
  - **线框落盘**：是，02 §10.1～§10.5。
  - **任务暂停与订阅暂停文案不混淆**：是；全包统一「暂停订阅/恢复订阅」，明确任务暂停已取消（H-12/C3，`/pause` 409）；不存在「暂停任务」按钮或状态。
  - 不提供控制台手动触发（G1）、不提供 P0（G2）；运行期只允许 `trigger.enabled` 与订阅暂停/恢复；AUTO 子区只读、重试/死信/取消排队深链 AUTO。
- NOT RUN：未实现真实暂停/恢复 API、未联调 AUTO/RUN；原型交互为设计演示；未 commit/push。


