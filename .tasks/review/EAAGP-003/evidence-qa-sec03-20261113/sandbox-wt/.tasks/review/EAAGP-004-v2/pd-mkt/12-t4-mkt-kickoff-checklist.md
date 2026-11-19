# T4-MKT 开工准备清单（Listing / Grant / Subscription）

- 文档状态：NEW（只新建，不改已有 Task Order 或设计文件）
- 日期：2026-11-13（Asia/Shanghai，UTC+8）
- 作者：MKT 模块（应 Manager 本周任务 §6：T4-MKT 开工准备）
- 任务单：`.tasks/approved/T4-MKT/task-order.md`（Status：READY；Human 2026-11-11 批准；尚未登记执行平台，未开工）
- 计划依据：`.tasks/review/project-plan-2026-11-13.md` §2 / §6；`T4-task-order-index.md` §3；`T4-launch-packages.md` §2；`architect/implementation-slices.md` S1 / S2 / S5；`architect/module-impact-plans/mkt.md`
- 关联：同目录 [11-mkt-oq-disposition.md](./11-mkt-oq-disposition.md)
- 约束：不覆盖已有文档；未经 Manager 与 Human 授权不 commit / push

## 0. 总体判断

T4-MKT 任务单已批准且计划记为 READY，但**设计基线尚未冻结**，代码侧尚无 `market_*` 表与 `governance/src/market/`（`module-impact-plans/mkt.md` §7、`pd-mkt/08-open-questions-and-not-run.md` §4）。按切片顺序，**可以先做 S1 Listing/Revision 的后端骨架**（对 SEC 审批使用契约 mock，不得冒充真实审批）；Grant 与 Subscription 还有跨模块前置，不建议与 Listing 在同一步铺开。

Higress：D-4 已确认暂缓，PoC 已停（`decision-log-2026-11-13.md` §1 D-4）。部署层强制由 GW 的 **TC-GW-02** 覆盖，**不在 T4-MKT 范围**，本清单不再申请 Higress 环境或向 SEC 发送 PEP 草案。

验收命令更正：任务单所写 `npm test -- --filter market` 不可用（`T4-launch-packages.md` §5：`regression.mjs` 不支持 `--filter`）。第一步改用 `npx tsx governance/test/market-listing.test.mjs`；Windows 上必要时用 `npm.cmd`，Node 用 `C:\Program Files\nodejs\node.exe`（计划 §5）。

## 1. 三条线的前置依赖

状态取值：`ready`（有已确认决策或已入库的上游交付，可在本线使用） / `blocked`（缺决策或上游未完成，本线不能诚实开工） / `unknown`（本轮未能核到实据）。

### 1.1 Listing（共享域，对应切片 S1）

| 依赖 | 状态 | 说明 | 出处 |
|---|---|---|---|
| 对象模型 Listing + ListingRevision，引用不复制 | ready | D1 已确认 | `decision-log.md` §A L12 |
| 一期单租户内部目录 | ready | D2 已确认；跨租户不做 | 同文件 L13 |
| 上架审核 kind = `market-listing-review`，SoD 由 SEC PEP 保证 | ready | D3 + M-05 已确认 | 同文件 L14、L27；见 11 号对照表 OQ-14 |
| SEC 审批创建 API、payloadHash / nonce / SoD、kind 已在注册表落地 | unknown | H-MKT-04 待回填。计划 §2：T4-SEC READY（TC-SEC-01 已入库，TC-SEC-02 代码完成未提交）；T4-CGATE READY、交付报告待 QA。本轮未核注册表是否已含该 kind。S1 允许先用**契约 mock**，不得冒充真实审批 | `06-design-handoff.md` §7 H-MKT-04；`implementation-slices.md` S1「风险」；`project-plan-2026-11-13.md` §2 |
| Action `mkt.listing.*` / `mkt.catalog.read` 已登记 | unknown | C-01 / H-3 已批准新增 `mkt.*`；清单落地属 SEC，MKT **禁止改注册表** | `decision-log.md` §H；`.tasks/approved/T4-MKT/task-order.md` §4；对照表 OQ-13 |
| RBR/EVA 来源校验（未冻结 / 依赖不闭合 / STALE → 拒绝） | ready（消费侧） | 阈值权威仍开放（OQ-06），但不阻塞「见到 STALE 就拒绝」 | `implementation-slices.md` S1 验收；对照表 OQ-06 |
| 租户内可见性枚举（全员 / 授权过滤 / 两级） | blocked（仅限该枚举） | OQ-05 剩余项未关闭；H-MKT-01 待回填。第一步不做 visibility UI，默认按租户 + `mkt.catalog.read` | 对照表 OQ-05；`06-design-handoff.md` §7 H-MKT-01 |
| 重新上架（relist）规则 | blocked（仅限该路径） | OQ-11 仍开放；E1 只约束下架后的订阅。第一步**不实现** relist / 下架后再编辑新修订 | 对照表 OQ-11；Human 评审 H2-P1-1 |
| 截图存储 | ready | 只存 `screenshotRefs[]` 引用；数量/大小可后补 Schema | 对照表 OQ-08 |
| 设计基线冻结 / Human 三评审点签批 | blocked（UI） | 有条件通过，6 项 P1 须签批前修复；08 §4 写明设计基线未冻结。后端 S1 可与 PD 修 P1 并行，控制台/DSH 页面不要按未修截图实现 | `pd-mkt/10-mkt-human-review-3points.md` §0、§5；`pd-mkt/08` §4、§6 |
| 数据模型与 Migration 草案 | blocked | 契约仍为 proposed；H-MKT-01 待 Architect 回填。现状无表。第一步需**新建** additive migration，并在注释标明「按 D1/D2 最小字段，visibility 枚举待 OQ-05」 | `module-impact-plans/mkt.md` §7；`06-design-handoff.md` §7 H-MKT-01 |

### 1.2 Grant（Session 授权，对应切片 S2）

| 依赖 | 状态 | 说明 | 出处 |
|---|---|---|---|
| 本线依赖 Listing S1 先可用 | blocked | 申请绑定已发布 ListingRevision；切片顺序 S1 → S2 | `implementation-slices.md` §1 |
| kind = `market-agent-grant`，`market-install` 退役 | ready | M-05 / ADR-13 已确认 | `decision-log.md` §B L27、§G L80 |
| 授权主体 = 组织岗位；无 per-user 安装 | ready（决策） | M-02 / M-03 已确认 | `decision-log.md` §B L24–L25 |
| 组织岗位数据源 / 投影（OQ-28） | blocked | 决策层按 08 §1 已关闭（SEC 投影，MKT 只读），但 H-MKT-06 仍待 SEC 契约落地。切片允许测试夹具，**不得冒充企业真实身份源** | `usage-grant-contract.md` §11；`06-design-handoff.md` §7 H-MKT-06；`implementation-slices.md` S2 风险 |
| 审批 ≠ 生效（`effectiveState` / 激活回执） | ready（决策） / unknown（契约落地） | C1 已采纳；回执表/事件为 H-MKT-05，状态机契约仍为提案 | `adopted-decisions.md` §1 C1（待签批）；`grant-subscription-state-machine.md`；`06-design-handoff.md` §7 H-MKT-05 |
| SEC 审批 API 与撤权入口（P05/P06/P15，P01/P02/P12） | blocked | OQ-SEC-02：审批与授权管理归 SEC，MKT 只深链、不调用决策 API。A1 待签批。撤权执行者（OQ-01）待确认。MKT 不改 SEC 页 | `06-design-handoff.md` §1；对照表 OQ-01；`decisions/mkt-response.md` 引用的 OQ-SEC-02 |
| DSH 资源门禁（列表 200 空、动作 403，OQ-29 / F1） | blocked | 消费 FLT S1b / T4-FLT。计划 §2：T4-FLT READY，TC-FLT-01/02 已入库，但本轮未核门禁 API 是否可被 MKT 调用。DSH 目录/申请依赖此门禁 | `06-design-handoff.md` §7 H-MKT-07；`implementation-slices.md` S1b、S2；F1 |
| 申请发起规则（B1：DSH 本人岗位；控制台可代申请不得自审） | ready（决策） | B1 已采纳（待签批）；设计已按此返工。实施须在服务端强制 SoD | `adopted-decisions.md` §2 B1；`pd-mkt/08` §3 PD-MKT-01 |
| 能力裁剪默认最小集（OQ-35） | ready（决策） | 默认空（全不选）；越界 409 | `usage-grant-contract.md` §11；`pd-mkt/08` §1 |
| 撤权 → 运行中终止（M-07）与 RUN 终止链 | blocked（联调） | 决策已确认；H-MKT-10 待 RUN 契约。计划 §2：T4-RUN READY（RUN-03～09 已入库），联调接口本轮未核 | `decision-log.md` §B L29；`06-design-handoff.md` §7 H-MKT-10 |
| DELIV 会话入口 E-01 | blocked（会话消费，非申请本身） | Grant ACTIVE 之后才需要。H-MKT-09；T4-DELIV READY 但未开工（计划 §2） | `06-design-handoff.md` §1、§7 H-MKT-09 |
| 历史 `market-install` 迁移（OQ-31） | ready（本线策略） | 契约明确：不迁移、不伪造等价物；历史只读映射由 Manager + SEC 处理，MKT 不建历史页 | `usage-grant-contract.md` §10 第 6 条；`pd-mkt/08` §2 OQ-31 冲突 |

### 1.3 Subscription（Event 订阅，对应切片 S5）

| 依赖 | 状态 | 说明 | 出处 |
|---|---|---|---|
| 本线依赖 Listing S1；与 Grant（S2）可在契约就绪后并行 | blocked | 切片：S1 → S5；S5 与 S2 可并行但需契约先行 | `implementation-slices.md` §1 |
| kind = `market-automation-subscribe` | ready | M-05 已确认 | `decision-log.md` §B L27 |
| 订阅对象/页面归 MKT，AUTO 只读调度子区，池只引用 `poolId` | ready（决策） | A2 / A4 / FLT-D1 / A7 已入账或采纳 | `adopted-decisions.md` §2 A2/A4；`decision-log.md` §K |
| FLT 池候选 / 容量快照（H-MKT-08，R-06） | blocked | T4-FLT READY，但池只读快照与跨池不可相加的消费 API 本轮未核。MKT 不得自建 `market_pool` | `06-design-handoff.md` §7 H-MKT-08；`implementation-slices.md` S1b 注 |
| AUTO 调度、配额、排队投影 | blocked（只读消费） | T4-AUTO READY，TC-AUTO-01 已入库；T4-launch-packages 写明 AUTO 依赖 T4-MKT / FLT / RUN，故订阅对象须先存在，调度联调在后。MKT-10 只嵌只读子区 | `T4-launch-packages.md` §2；`adopted-decisions.md` A2 |
| 活动修订 + 待审修订并存（E2）、下架后 ACTIVE 继续（E1） | ready（决策） | 须在状态机落地；下架后编辑视同新申请应拒绝（与 H2-P1-1 一致） | `adopted-decisions.md` §1 E1、§2 E2 |
| 一期复核只做结果投递闸门（D-2 / H-13） | ready（决策） | 与较早的 C2「副作用前闸门」相比，一期范围已收紧。订阅向导/运行投影文案须与 D-2 对齐，避免再写成执行中工具闸门 | `decision-log-2026-11-13.md` §1 D-2 |
| 订阅主体岗位失效（N10） | blocked（该路径） | 仍待 Human；08 §2、H-MKT-11。第一步不要实现自动暂停或自动终止 | `adopted-decisions.md` §3 N10；对照之外的开放项 |
| P0 优先级 / 控制台手动触发 | ready | G1/G2：一期不开放；服务端拒绝 `SUB_PRIORITY_NOT_ALLOWED` | `adopted-decisions.md` §1 G1/G2；`pd-mkt/08` §1.1 MKT-R3 |
| DD-31 失败与部分装载 | blocked（交付/投递，非创建订阅本身） | 计划 §4 第 7 项仍待 Human；订阅契约 §12 仍列 PENDING | `project-plan-2026-11-13.md` §4 #7；`automation-subscription-contract.md` §12 |
| D-14 `automation-operator` 租户级过滤 | ready（决策，属 AUTO） | AUTO 变更端点按 tenant 过滤；MKT 不实现该角色，但跨租户写操作须拒绝 | `decision-log-2026-11-13.md` §8 D-14 |

### 1.4 横切依赖

| 依赖 | 状态 | 说明 | 出处 |
|---|---|---|---|
| T4-SEC / T4-FLT 作为任务单 Dependencies | unknown（「通过」与否） | 启动包要求「两者通过」才启动 T4-MKT。计划 §2 记二者为 READY 且部分已入库，但「通过」是否含 QA 复验 / Human 门禁，本轮未见到明确放行。建议 Manager 书面确认：S1 是否允许在 mock 审批下先行 | `T4-launch-packages.md` §2；`.tasks/approved/T4-MKT/task-order.md` §4；计划 §5 依赖链 |
| GW TC-GW-02 部署层强制 | ready（与 MKT 解耦） | 替代 Higress，不改跨模块契约。MKT 不依赖此卡才能做 Listing | `task-cards-2026-11-13.md` TC-GW-02；D-4 |
| 环境：Node、内嵌 PG、编码 | ready（有已知约束） | 默认 PATH 可能是 node v16，须用 `C:\Program Files\nodejs\node.exe`；内嵌 PG 在仓库内可写目录运行；先设 UTF-8 再读中文文件 | `project-plan-2026-11-13.md` §5 |
| 执行平台登记 | blocked | 任务单「Developer / Execution Platform：待登记」。按启动包 §5–§6，未登记 Assignment 前不把分工写成已启动事实 | `.tasks/approved/T4-MKT/task-order.md` §1、§8；`T4-launch-packages.md` §5 |
| 仓库主责目录尚不存在 | ready（允许新建） | 主责：`governance/src/market/`、`governance/db/migration-*`（additive）。禁止改 SEC 注册表与 FLT 主责目录 | 任务单 §4；`module-impact-plans/mkt.md` §7 |

## 2. 最新 Human 三评审点中影响实施的 P1

来源：`pd-mkt/10-mkt-human-review-3points.md`（2026-11-13，有条件通过，P0=0 / P1=6 / P2=12）。签批前须全部修好。对实施的约束如下（不在本清单里改设计稿）。

| ID | 问题 | 对实施的约束 |
|---|---|---|
| **H2-P1-1 / H3-P1-1** | 横幅已阻断或限制，主按钮仍可点。涉及 MKT-02 / MKT-06 的 STALE，MKT-10 的 E1 下架与 E2 已有待审修订 | **服务端必须 fail-closed**：STALE 拒绝申请与提交；下架后拒绝视同新申请的编辑；同一订阅最多一个待审修订。UI 禁用只是展示，不能当唯一闸门 |
| **H2-P1-2** | DSH-01 证明过期标题误写「市场只读不可启动」，与 F1「不存在只读目录」矛盾 | 门禁实现按 F1：列表 200 + 空，动作 403 `SHR_*`，不提供只读目录。不要实现「只读市场」分支 |
| **H2-P1-3** | MKT-02 能力条同时出现「未生效」与「可在 DSH 使用」；后者只看 Listing 是否支持 SESSION，不看当前用户是否已有 ACTIVE Grant | 能力投影（G-08）必须根据**当前身份的生效授权**计算，不能只看 Listing.executionModes |
| **H2-P1-4** | 授权申请预览主区是 canonical proposal JSON | API 仍生成并校验 payloadHash；给业务用户的读模型应提供可读摘要，JSON 作次级/可折叠字段，不要当主画布 |
| **H3-P1-2** | MKT-10 激活失败变体的修订历史仍写「活动修订已生效」 | `effectiveState` 与修订历史必须同源；ACTIVATION_FAILED 不得渲染「已生效」。不要复用 ACTIVE 详情模板 |
| **H1-P1-1** | 「岗位」一词三义：上架对象 / 组织岗位 / DSH 已授权 Agent | 字段与文案在实现时分开：Listing 称条目或 Agent 能力包；主体字段用 `orgPositionId`；DSH 已生效授权称可用 Agent。向导步骤 1 不要再用「选择岗位与版本」 |

P2 不阻塞最小第一步，但 H3-P2-1（一笔申请默认勾选多个组织岗位 vs 启动时只选一个）建议在 Grant API 注释中标明粒度，避免先写成不清晰的多主体绑定。

## 3. 最小第一步（具体文件与验收标准）

**只做切片 S1 的后端最小闭环：Listing / ListingRevision 的表、API 与测试。不做 Grant、Subscription、UI 页面，不接真实 SEC 决策，不申请新环境。**

建议在 Manager 登记 T4-MKT Assignment、并书面允许「SEC 审批先 mock」之后开始。PD 同时修 6 项 P1，不在本步改 `pd-mkt/` 已有文件。

### 3.1 拟新建文件（均为新文件；落地前用 Test-Path / `test ! -e` 确认不存在；文件名中的 migration 序号开工时按仓库最新惯例确定，不改已有 migration）

| 拟新建路径 | 内容 |
|---|---|
| `governance/db/migration-<next>-market-listing.sql` | additive 表 `market_listing`、`market_listing_revision`（含 `tenant_id`、来源引用、`screenshot_refs` 文本/JSON 引用、修订号、状态、CAS 版本）。不存资产二进制，不建 Grant/Subscription 表 |
| `governance/src/market/listing.ts` | 领域对象与仓储：创建、保存草稿、提交审核、下架、按租户查询目录/详情 |
| `governance/src/market/listing-api.ts` | `GET/POST /api/v1/market/listings`、`GET /listings/{id}`、`PUT .../revisions/{no}`、`POST .../submit`、`POST /listings/{id}/unlist`。前缀与错误格式跟 `06-design-handoff.md` §2 建议对齐，最终以正式契约为准 |
| `governance/src/market/listing-review-client.ts` | 向 SEC 创建 `market-listing-review` 的适配器；第一步实现 **mock**（记录请求、拒绝自审、返回待审），接口形状对齐 `sec-approval-api-contract.md`，明显标注非真实审批 |
| `governance/test/market-listing.test.mjs` | 隔离 PG 上的 E2 测试（见下方验收） |

若现有 `governance` 路由/测试目录惯例与上表不完全一致，**只调整新建文件的落点，不改已有文件**；在交付报告里写明实际路径。Feature flag 建议：`market.listing.enabled`（`implementation-slices.md` S1 回滚）。

### 3.2 验收标准（第一步，覆盖任务单 AC-1 的可测试子集，证据级别先到 E2：隔离 PG）

1. 同租户可创建 Listing 与草稿修订，保存带修订 CAS；冲突写返回 409，不覆盖他人版本。
2. 来源只保存引用（RolePackage / Release / Evaluation / `screenshotRefs`），库中无资产二进制（D1）。
3. 来源未冻结、依赖不闭合或评估为 STALE 时，提交被拒绝（消费标志，不发明阈值）。
4. 提交后进入待审，并调用审核客户端创建 `market-listing-review`（mock 可验证调用次数与 payloadHash）；发布方不能作为同一条的审核人（SoD，D3）。
5. 目录与详情带 `tenant_id` 过滤，跨租户读不到、也不通过 404 之外的方式泄露隐藏/下架子条目的存在性（S1 验收：隐藏条目 404 不泄露）。
6. 下架后目录不可见，历史修订仍在；**不提供**重新上架或下架后再提交新修订的 API（OQ-11、E1/H2-P1-1）。
7. 不做租户内 visibility 枚举字段的产品行为（OQ-05 未关闭）；若表中预留列，须默认关闭且无 API 开关。
8. 修订编号第一步按方案 A（`lrev_001` 草稿，首次提交 `lrev_002`），测试夹具注明待 OQ-12 确认。
9. flag 关闭时上述写接口不可用。
10. 测试命令（不要用 `--filter`）：

```powershell
$env:NODE_PATH = "C:\Program Files\nodejs"
& "C:\Program Files\nodejs\npx.cmd" tsx governance/test/market-listing.test.mjs
```

显式 Out of Scope（第一步不做）：UsageGrant / AutomationSubscription 表与 API；真实 SEC 注册表或决策 API；DSH 门禁；UI / 原型修改；Higress；commit / push。

### 3.3 第一步完成后的下一步（仅预告，不在本步执行）

S2 Grant：在 SEC 确认 `market-agent-grant` 可创建、组织岗位投影（或测试夹具）可用、激活回执契约可 mock 之后开工。S5 Subscription：在 Listing 发布可用、FLT `poolId` 只读引用可测之后开工，并与 AUTO 只读投影联调。UI 须等 6 项 P1 修复且 Human 完成三评审点确认。

## 4. 待 Manager 确认后才能把「准备」改成「已开工」

1. 是否允许 T4-MKT 在 SEC 审批 mock 下启动 S1（尽管启动包写的是 T4-SEC / T4-FLT「通过」后才启动）。
2. 登记执行平台 / 工作目录 / 基线提交（启动包 §6）。
3. 将 OQ-01 / OQ-04 / OQ-05 / OQ-09 / OQ-10 / OQ-11 与 A1、A3、S-C 一并纳入 Human 签批卡（本模块不代签、不回写 `open-questions.md`）。

## 5. 附记：TC-D3-MKT-01（2026-11-13，Asia/Shanghai，UTC+8）

本卡已完成对账，见 [13-tc-d3-mkt-01-action-route-reconciliation.md](./13-tc-d3-mkt-01-action-route-reconciliation.md) 与 [11-mkt-oq-disposition.md](./11-mkt-oq-disposition.md) §4。本文其余章节不改写。

对 S1 的直接影响（仍不在此开工写代码）：Listing 权限名以注册表已有的 `mkt.listing.create/update/submit/unlist` 与 `mkt.catalog.read` 为准；**不要把未登记的 `mkt.listing.read` 当成已注册权限**。三类审批 kind 已与 M-05 对齐，提交审核用 `market-listing-review`（mock）。不要实现 `mkt.install.*` 写路径，也不要按 G-09 / `mkt.task.start` 做启动接口（F2：改走 E-01 + `mkt.session.create`）。注册表仍为 `proposed`，S1 须标明待冻结。OQ-13 仅部分可关闭；OQ-14 / OQ-26 可关闭但须待 Manager 入账。
