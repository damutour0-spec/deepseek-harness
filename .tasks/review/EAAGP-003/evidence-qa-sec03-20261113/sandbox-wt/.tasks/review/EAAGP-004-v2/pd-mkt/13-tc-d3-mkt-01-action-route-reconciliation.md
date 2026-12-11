# 13 · TC-D3-MKT-01　MKT 路由与注册表 42 条 `mkt.*` 对账

- 文档状态：NEW（本卡交付；不覆盖已有设计文件，不回写 `open-questions.md`）
- 日期：2026-11-13（Asia/Shanghai，UTC+8）
- 作者：MKT 模块（应 Manager 卡片 TC-D3-MKT-01，须在 S1 开工前完成）
- 卡片出处：`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md` § TC-D3-MKT-01（箱内副本 `audit/eaagp-001-003-audit-retro-2026-11-13.md` L155–160）
- 依据：ADR-0011（平台 ADR-13，`docs/adr/0011-market-install-retirement.md`，accepted，Human 2026-11-11）；注册表 v2 `mkt.*` 42 条
- 关联：同目录 [11-mkt-oq-disposition.md](./11-mkt-oq-disposition.md) §4、[12-t4-mkt-kickoff-checklist.md](./12-t4-mkt-kickoff-checklist.md)
- 约束：本卡不做应用代码；不 commit / push；不修改 `open-questions.md`

## 1. 方法与材料

### 1.1 核对问题

逐条确认：MKT 路由（契约编号 R-/T-/E-/G-，以及页面/API 表）是否与注册表 v2 的 42 条 `mkt.*` 对应；三类审批 kind 是否与 ADR-0011 / M-05 一致；并据此判断 OQ-13、OQ-14、OQ-26 能否关闭。

### 1.2 权威材料（只使用箱内已有文件，不发明 Action 或路由）

| 层 | 文件 | 用途 |
|---|---|---|
| 注册表 | `audit/action-registry.json` | `schemaVersion=action-registry-v2`，`registryId=eaagp-action-registry-2026-11-06`，**`status=proposed`**，共 171 条，其中 `mkt.*` **恰好 42 条**（`active` 39、`deprecated` 3） |
| 退役 | 同上 `retirements` | `market-install`（approvalKind，`readAndReplayOnly`）；`mkt.install.request/approve/execute`（action，`newWritesForbidden`） |
| ADR | `/workspace/dsh-project/docs/adr/0011-market-install-retirement.md` | 三类 kind；`market-install` 退役；新 kind 仍以提案交 SEC 登记 |
| OQ 台账（只读） | `audit/open-questions-v2.md` | OQ-13/14 仍 OPEN（L25–26）；OQ-26 一行 OPEN（L38）、一行 PROPOSED（L93），即已知台账漂移 |
| MKT handoff（2026-11-11） | `pd-mkt/06-design-handoff.md` §1、§3 | 页面 → API → Action，以及动作 → API |
| MKT IA（同日，16 页） | `pd-mkt/01-page-inventory-and-ia.md` | MKT-01～12 + DSH-01～04；仍写 G-09 / `mkt.task.start` |
| MKT IA 返工（18 页） | `audit/01-page-inventory-and-ia.md` | 审批归 SEC（A1）；启动改 E-01 / `mkt.session.create`；标明 G-09 SUPERSEDED |
| 契约路由 | `architect/usage-grant-contract.md` §6（G-01～G-09）、`architect/automation-subscription-contract.md` §10（A-01～A-10）、`architect/execution-pool-and-dsh-registration.md` §6（R-01～R-08）、`architect/ready-evidence-schema.md` §4（E-01～E-06）、`architect/immediate-termination.md`（T-01～T-05） | R-/T-/E-/G-（及 A-）编号的定义处 |
| 决策 | `decision-log.md` §A D3、§B M-05、§H C-01；`adopted-decisions.md` §1 F2、§7 H-3（Human 2026-11-12 同意）；`decisions/consolidated-summary.md` §3.10 | 三类 kind、C-01 新增 `mkt.*`、F2 退役 G-09、H-3 保留前缀 + `owner` |
| 既有处置 | `pd-mkt/11-mkt-oq-disposition.md` | 本卡之前对 OQ-01～14 相对 D1–D3/M-05 的结论，**原文保留** |

根目录 `design-handoff.md` 仍含旧安装链（P03/P08–P13，`mkt.install.*`，P10 的 `kind=market-install`）以及 L230 的 G-09。它只作为过时对照，**不得作为新写路由依据**。

### 1.3 两套 MKT 页面基线（冲突不隐藏）

箱内同时存在两套未完全回写的 MKT 材料，对账时分层标注，不以新材料默默覆盖旧表：

- **层 A（2026-11-11 设计包）**：`pd-mkt/01` + `pd-mkt/06`。12 个控制台页 + 4 个 DSH 页。MKT 自带上架审核 / 授权审批 / 市场审批页。DSH-03 启动走 **G-09 `POST /market/dsh/tasks` + `mkt.task.start`**。
- **层 B（返工 IA）**：`audit/01-page-inventory-and-ia.md`。18 页。按 A1，审批/撤权入口深链 SEC，MKT 不再做决策页。按 F2，DSH-07 启动走 **E-01 `POST /api/v1/market/sessions` + `mkt.session.create`**，并写明 G-09 SUPERSEDED。

**现行设计口径**：页面与启动入口以层 B + 已入账决策（M-05、A1、F2、H-3）为准。层 A 与根目录 handoff 的安装链、G-09 作为必须标明的残留冲突。F2 已写入 `adopted-decisions.md` §1（该文件页眉仍为「ADOPTED，待 Human 签批」；§7 H-1～H-11 记为 2026-11-12 全部同意）。`usage-grant-contract.md` L224 的 G-09 与 `pd-mkt/06` L30/L127 **尚未回写**。

### 1.4 分类口径

| 标签 | 含义 |
|---|---|
| 已映射（MKT 主责） | 现行 MKT 页面或 MKT 域 API 以该 Action 为权限，且路由由 MKT 实施 |
| 已映射（决策/撤权在 SEC） | Action 仍属 MKT 域（上架审核、授权/订阅审批、撤权），页面按 A1 在 SEC，MKT 只深链 |
| 页面映射、路由他模块 | MKT 页面触发，但 API 主责不在 MKT（典型：DSH-07 → E-01 / DELIV） |
| 已退役（禁止新写） | 注册表 `deprecated` 且 `retirements.scope=newWritesForbidden` |
| 无 MKT 路由 | 在 42 条内，但现行 MKT 不拥有对应写/读路由；或仅历史只读 / 已被取代 / 主责在其他模块 |
| handoff 有、注册表无 | MKT 页面/handoff 使用了不在 42 条中的 Action 名 |

「主责模块」按对象权威与已确认决策填写（H-3：`mkt.*` 前缀一期不改，权威用注册表 `owner` 表达）。本份注册表 JSON **没有 `owner` 字段**（Action 对象键仅为 `action, domain, resource, risk, aliases, status`）。

## 2. 42 条正向对照表

注册表状态列抄自 JSON；「映射」列写现行口径（层 B + 契约），层 A 残留在备注中说明。

| # | Action | 注册表 status | 映射的 MKT 路由 / 页面 / API，或「无 MKT 路由」 | 主责模块 | 备注 |
|---:|---|---|---|---|---|
| 1 | `mkt.catalog.read` | active | 已映射（MKT 主责）。MKT-01/02、DSH-01/02（层 B）；`GET /api/v1/market/listings`、R-07 `GET /market/dsh/listings`、G-08 同族的能力查询为身份自检（无独立 `mkt.*`） | MKT（DSH 目录另加 FLT 资源门禁） | 与注册表一致。风险 R1 |
| 2 | `mkt.package.read` | active | 无 MKT 路由 | 历史 MKT（旧 6 条之一） | 现行设计读 Listing，不再走 MarketplacePackage。OQ-13 方案 A（把 listing 操作复用 package.*）已被 C-01 否定。建议冻结时改为只读历史/别名，或标明不得用于新接口 |
| 3 | `mkt.package.publish` | active | 无 MKT 路由 | 历史 MKT | 同上。新写应使用 `mkt.listing.create/update/submit`，不得再映射到 `package.publish` |
| 4 | `mkt.listing.create` | active | 已映射（MKT 主责）。MKT-04；`POST /market/listings`（handoff §3） | MKT | 对应 S1 骨架 |
| 5 | `mkt.listing.update` | active | 已映射（MKT 主责）。MKT-04；`PUT /market/listings/{id}/revisions/{no}` | MKT | 对应 S1 |
| 6 | `mkt.listing.submit` | active | 已映射（MKT 主责）。MKT-04；`POST .../revisions/{no}/submit` → 创建 `market-listing-review` | MKT | 对应 S1；审批创建用 mock，不得冒充真实 SEC 决策 |
| 7 | `mkt.listing.review` | active | 已映射（决策/撤权在 SEC）。层 B：SEC P05/P06；`POST /approvals/{id}/decide`（kind=`market-listing-review`）。层 A 仍写 MKT-05 / `POST /market/review-queue/{approvalId}/decision` | 对象属 MKT，决策页属 SEC | 与 D3/M-05 一致。MKT 不再自建决策入口（A1） |
| 8 | `mkt.listing.unlist` | active | 已映射（MKT 主责）。MKT-03；`POST /market/listings/{id}/unlist` | MKT | 对应 S1；OQ-11 未关闭前不得做 relist |
| 9 | `mkt.grant.request` | active | 已映射（MKT 主责）。层 B：MKT-06、DSH-03；G-01 / G-04 | MKT | S1 不做；属后续 S2 |
| 10 | `mkt.grant.read` | active | 已映射（MKT 主责）。层 B：MKT-05/07、DSH-04/05/06；G-02 / G-03 / G-07 / R-08 | MKT | R-08 与 G-07 同族（DSH「我的岗位」+ 门禁） |
| 11 | `mkt.grant.approve` | active | 已映射（决策在 SEC）。`POST /api/v1/approvals/{id}/decide`（kind=`market-agent-grant`）。层 A 曾挂在 MKT-08/12 | 对象属 MKT，决策页属 SEC | 与 M-05 一致 |
| 12 | `mkt.grant.revoke` | active | 已映射（撤权在 SEC）。G-05；层 B 深链 SEC P01/P02/P12（A1）。层 A 曾在 MKT-08 直接撤销 | 对象属 MKT，入口属 SEC | A1 仍待该文件头的 Human 签批，但返工 IA 已按此落地 |
| 13 | `mkt.grant.manage` | active | 已映射（MKT 主责）。G-06 到期扫描（内部）；层 B MKT-07 授权管理员「重试激活」`POST /agent-grants/{id}/retry-activation` | MKT | 重试激活未出现在层 A §3 动作表，属返工补充 |
| 14 | `mkt.automation.subscribe` | active | 已映射（MKT 主责）。层 B：MKT-09；A-01 / A-02 | MKT | 后续 S5 |
| 15 | `mkt.automation.manage` | active | 已映射（MKT 主责）。层 B：MKT-10；A-04 / A-05 / A-06 | MKT | 暂停/恢复/停用、新修订 |
| 16 | `mkt.automation.read` | active | 已映射（MKT 主责）。层 B：MKT-08/10、DSH-08；A-03。A-08 运行列表为只读投影 | MKT（运行投影只读，事实在 RUN/AUTO） | DSH-08 写「订阅读权限」，对应本 Action |
| 17 | `mkt.automation.approve` | active | 已映射（决策在 SEC）。`POST /approvals/{id}/decide`（kind=`market-automation-subscribe`） | 对象属 MKT，决策页属 SEC | 与 M-05 一致 |
| 18 | `mkt.automation.review` | active | 无 MKT 路由。A-10 `GET/POST /review-tasks`；AUTO/RUN 复核页 | RUN（ReviewTask）；H-3：一期不拆 `run.review.read` | 前缀 `mkt.*` 按 H-3 保留，注册表缺 `owner` |
| 19 | `mkt.automation.terminate` | active | 无 MKT 路由。A-09 / T-02 `POST /automation-runs/{taskId}/terminate` | RUN | 同上 |
| 20 | `mkt.automation.trigger` | active | 无 MKT 路由。A-07 `POST /triggers/{triggerId}:fire` | AUTO | 外部 API 触发，不在 MKT 18 页内 |
| 21 | `mkt.pool.read` | active | 无 MKT 主责路由。R-06 `GET /api/v1/market/pools`；MKT-09 向导只读引用 `poolId` | FLT（A7 / FLT-D1） | MKT 不得实施池管理。前缀按 H-3 保留 |
| 22 | `mkt.pool.manage` | active | 无 MKT 路由。R-06 `POST /pools` 等，FLT-P04 | FLT | 同上 |
| 23 | `mkt.session.create` | active | 页面映射、路由他模块。层 B DSH-07 → **E-01** `POST /api/v1/market/sessions` | DELIV（会话装载唯一入口，F2） | 与 G-09 / `mkt.task.start` 冲突，见 §5。E-01 须执行与 `/dsh/*` 相同的资源门禁 |
| 24 | `mkt.session.read` | active | 无 MKT 路由。E-02 / E-06 | DELIV | GW/DELIV 三评审已提示非市场页误用 `mkt.session.read` 等前缀（H-3 允许保留前缀，但页面权限文案不得把 DELIV/GW 页写成 MKT 域操作） |
| 25 | `mkt.session.ready` | active | 无 MKT 路由。E-03；T-04 上报终止证据亦用本 Action | DELIV | — |
| 26 | `mkt.session.heartbeat` | active | 无 MKT 路由。E-04 | DELIV | — |
| 27 | `mkt.session.terminate` | active | 无 MKT 路由。E-05 / T-01 | DELIV / RUN | 与 E-05、T-01 路径重叠，属契约编号重复，不在本卡关闭范围内 |
| 28 | `mkt.tool.read` | active | 无 MKT 路由。`GET /api/v1/market/tools`（根 handoff L288） | GW | 前缀保留；GW 设计另使用大量未登记的 `mkt.tool.*` 细分名，见 §7 |
| 29 | `mkt.tool.manage` | active | 无 MKT 路由。`POST /api/v1/market/tools` | GW | 同上 |
| 30 | `mkt.tool.grant` | active | 无 MKT 路由。`POST /api/v1/market/tool-grants` | GW | 与 UsageGrant 不是同一对象 |
| 31 | `mkt.tool.execute` | active | 无 MKT 路由。`POST /api/v1/market/tool-executions` | GW / RUN（审计对账见 TC-D3-ARCH-02） | 审计卡已指出尚未与 `run.tool.invoke` 对账 |
| 32 | `mkt.resource.read` | active | 无 MKT 路由。R-04；FLT-P05/P06/P09/P10 | FLT | 注册/心跳本身是 `dsh.resource.*`，不在这 42 条内 |
| 33 | `mkt.resource.manage` | active | 无 MKT 路由。R-05 暂停/吊销 | FLT（吊销审批另见 SEC） | — |
| 34 | `mkt.audit.read` | active | 无当前 MKT 页。旧 P14 / MKT-API-19；A3 把市场审计归 SEC，MKT 深链 P14 | SEC（A3） | OQ-09（导出是否另走审批）仍待确认，不在本卡关闭。证据原文再授权亦引用本 Action（ready-evidence-schema §7） |
| 35 | `mkt.audit.export` | active | 无当前 MKT 页。旧 MKT-API-20 `POST /market/audit-exports` | SEC（A3） | 同上 |
| 36 | `mkt.compensation.read` | active | 无 MKT 路由。T-05 | RUN（H-3 另增 `run.compensation.read` 的提案，不在本 42 条内） | — |
| 37 | `mkt.compensation.manage` | active | 无 MKT 路由。T-05 决策 | RUN / SEC（H-3：审批走 `sec.compensation.approve`） | 与本条并存，冻结时需写清分工 |
| 38 | `mkt.task.start` | active | 无当前有效路由（冲突残留）。层 A DSH-03 / handoff §3：G-09 `POST /market/dsh/tasks` | 原建议 MKT；已被 F2 取代 | 注册表仍为 active，**与 F2 / 层 B 矛盾**。不得再作为 S1 或启动接口。见 §5 |
| 39 | `mkt.install.request` | deprecated | 已退役（禁止新写）。旧 P03/P08/P09、根 handoff `POST /acquisition-requests` | 历史 MKT | `retirements`：replacedBy `mkt.grant.request`；`newWritesForbidden`。alias `market.install.request` 仅历史回放 |
| 40 | `mkt.install.approve` | deprecated | 已退役（禁止新写）。旧 P10/P11，`kind=market-install` | 历史 MKT / SEC | replacedBy `mkt.grant.approve` + `mkt.automation.approve` |
| 41 | `mkt.install.execute` | deprecated | 已退役（禁止新写）。旧 P09 `POST .../install` | 历史 MKT | replacedBy `mkt.grant.request` + `mkt.automation.subscribe`；alias `market.install` 不得进入新写路径 |
| 42 | `mkt.install.read` | active | 无当前 MKT 页（历史只读）。旧 P08/P12/P13、对账 `reconcile` | SEC/Manager（OQ-31 / H-MKT-10） | 仍为 active，用于历史审批/快照只读映射；本包申请/安装路径不得出现。OQ-31 台账已由 Manager 标 RESOLVED，实施映射不在本卡 |

### 2.1 计数（按上表口径）

| 分类 | 条数 | 清单 |
|---:|---:|---|
| 已映射（含「决策/撤权在 SEC」与 DSH-07→E-01） | 16 | `catalog.read`；`listing.create/update/submit/review/unlist`；`grant.request/read/approve/revoke/manage`；`automation.subscribe/manage/read/approve`；`session.create` |
| 其中 MKT 主责实施 | 11 | 上款去掉 `listing.review`、`grant.approve`、`grant.revoke`、`automation.approve`、`session.create` |
| 已退役（禁止新写） | 3 | `mkt.install.request/approve/execute` |
| 无 MKT 路由（含遗留 package.*、历史 `install.read`、被取代的 `task.start`、以及他模块主责） | 23 | `package.read/publish`；`automation.review/terminate/trigger`；`pool.read/manage`；`session.read/ready/heartbeat/terminate`；`tool.read/manage/grant/execute`；`resource.read/manage`；`audit.read/export`；`compensation.read/manage`；`task.start`；`install.read` |
| handoff 使用、注册表无 | 1 | **`mkt.listing.read`**（见 §3） |

16 + 3 + 23 = 42。`mkt.listing.read` 不计在 42 内。

## 3. 反向表：MKT 路由/页面没有对应已登记 Action

只列现行 MKT 材料（层 A §1/§3 与层 B 页面表）中「建议 Action / 路由」对不上 42 条的项。深链到 SEC/AUTO/RUN/FLT 且不声称自有 `mkt.*` 的入口不列入。

| 页面 / 路由 | 材料中的 Action 或缺口 | 判定 | 建议（仅建议，MKT 不改注册表） |
|---|---|---|---|
| MKT-03「我的上架」`GET /market/listings?owner=me` | 层 A §1、两份 IA 均写 **`mkt.listing.read`** | **注册表无此名**。42 条中最接近的是 `mkt.catalog.read`（目录检索）或写操作 `mkt.listing.update`，语义都不等于「发布方查看自己的上架列表」 | 由 SEC 在冻结前补登记 `mkt.listing.read`（推荐，与 create/update/submit/unlist 对称）；或书面规定该 GET 复用 `mkt.catalog.read`，并回写 handoff/IA。在此之前 S1 列表读权限不得假装已经注册 |
| G-08 `GET /market/me/capabilities` | handoff 写「身份自检 / 无」 | 有意不挂 `mkt.*`，不是漏登记 | 保持身份自检；不因此关闭 OQ-13 |
| `GET /market/sources`（MKT-04 选来源） | 层 A §1 未单列 Action，与 create/update 共用 | 可视为编辑器读依赖，复用 RBR/EVA 查询 `EXTEND` | 不新增 Action，除非 Architect 单列来源检索权限 |
| 层 B：`POST /agent-grants/{id}/retry-activation` | `mkt.grant.manage` | 已在 42 条中 | 无缺口；须写入正式 Grant 契约（G- 编号待补） |
| 层 A：DSH-03 G-09 `POST /market/dsh/tasks` + `mkt.task.start` | Action 在 42 条且为 active | 不是「缺 Action」，而是 **路由已被 F2 取代**，见 §5 | 新写只走 E-01 + `mkt.session.create`；G-09 / `mkt.task.start` 应在冻结时改为 deprecated 或 SUPERSEDED |
| 根目录 handoff P03/P08–P13 安装链 | `mkt.install.request/approve/execute/read` | 写路径已退役；只读可保留给历史映射 | 不得再实现这些写路由 |
| 根目录 handoff P10 `GET /approvals?kind=market-install` | `mkt.install.approve` | kind 与 Action 均已退役 | 队列过滤改为三类现行 kind |

## 4. 三类审批 kind 核对

ADR-0011（平台 ADR-13，accepted）与 M-05（`decision-log.md` §B，CONFIRMED，2026-11-11）规定的三类 kind 为：

| kind | 对象 | 决策 Action | MKT / SEC 入口（现行层 B） | 结论 |
|---|---|---|---|---|
| `market-listing-review` | ListingRevision | `mkt.listing.review` | 提交：MKT-04；决策：SEC P05/P06 | 与 D3 + M-05 一致 |
| `market-agent-grant` | UsageGrant | `mkt.grant.approve` | 提交：MKT-06 / DSH-03；决策：SEC | 与 M-05 一致 |
| `market-automation-subscribe` | AutomationSubscription | `mkt.automation.approve` | 提交：MKT-09；决策：SEC | 与 M-05 一致 |

同时确认：

- `market-install` 在注册表 `retirements` 中为 approvalKind、`readAndReplayOnly`，replacedBy 上表后两款。新写不得再使用。与 OQ-31（历史只读映射，台账已 RESOLVED）一致。
- 层 B、层 A §2.4、`audit/functional-spec.md` PR-30、`audit/12-data-model-and-authority-contract.md` §2.3 均使用上述三类。**MKT 侧三类 kind 已对齐。**
- SEC 另有第四类 **`market-grant-bulk-revoke`**（权威契约 §4，决策 Action 提案为 `sec.revocation.approve`）。这不属于 MKT 的三类，也不在 OQ-14/OQ-26 原题范围内；本卡不把它算作 MKT kind 冲突，只作为残留说明。
- 根目录 `design-handoff.md` P10 仍写 `kind=market-install`，属于过时材料，不能作为实施依据。
- ADR-0011 正文仍写「新 kind 以 `PROPOSED_NOT_REGISTERED` 提案由 SEC 登记」。kind 枚举的**正式冻结**仍待 SEC/Manager，与注册表 `status=proposed` 同一门禁。

## 5. 必须保留可见的冲突：G-09 vs E-01

| 材料 | 启动入口 | Action |
|---|---|---|
| `architect/usage-grant-contract.md` G-09 L224 | `POST /dsh/tasks`（handoff 写 `/market/dsh/tasks`） | `mkt.task.start` |
| `pd-mkt/06-design-handoff.md` L30、L127、L203 | 同上（G-09） | `mkt.task.start` |
| `pd-mkt/01-page-inventory-and-ia.md` DSH-03 | 同上 | `mkt.task.start` |
| `design-handoff.md` L230 | 同上 | `mkt.task.start` |
| `decisions/consolidated-summary.md` §3.10 | **建议拍板**：唯一入口 E-01 `POST /sessions`，G-09 SUPERSEDED | `mkt.session.create` |
| `adopted-decisions.md` §1 F2 | 同上，已 ADOPTED（文件头仍待 Human 签批） | `mkt.session.create` |
| `audit/01-page-inventory-and-ia.md` DSH-07、§1、§6 | E-01 `POST /api/v1/market/sessions`；写明 G-09 SUPERSEDED | `mkt.session.create` |
| 注册表 | 两条 **都还是 `active`** | `mkt.task.start` 与 `mkt.session.create` 并存 |

本卡结论：**现行实现与 S1 之后的会话启动，只承认 E-01 + `mkt.session.create`。** G-09 与 `mkt.task.start` 不得再作为新写路由。注册表尚未把 `mkt.task.start` 标为 deprecated，属于冻结前必须处理的残留，不在 MKT 改表权限内。路径前缀（`/api/v1/market/sessions` vs OQ-PD-DLV-16 的收口）由 DELIV/Architect 处理，本卡不关闭。

## 6. OQ-13 / OQ-14 / OQ-26 能否关闭

关闭权在 Manager（卡片完成标准：本对账表供 **TC-D3-MGR-03** 关闭 OQ）。MKT 只给建议，不回写 `open-questions.md`。若 Human/SEC/Manager 签批仍缺，不写成「已关闭」。

### 6.1 OQ-13（新 `mkt.listing.*` / `install.read` / `audit.*` 未在旧 6 条注册表登记）

- **原题**：SEC 旧表只有 `catalog/package/install` 6 条；设计用了 listing/audit/install.read。推荐方案 B（新增登记）。决策人：SEC + Manager + Human。台账仍 OPEN。
- **已落地的部分**：C-01（Human 批准）同意新增 `mkt.*` / `dsh.*`，即方案 B，而不是复用旧 6 条。注册表 v2 **已经收入** `mkt.listing.create/update/submit/review/unlist`、`mkt.install.read`、`mkt.audit.read/export`，以及 grant/automation 等扩展，总数 42。11 号对照表当时未能当场核到注册表，现已核到。
- **仍不能整项关闭的缺口**：
  1. 注册表 **`status=proposed`，尚未正式冻结**。ADR-0011 也仍要求 SEC 登记新 kind。OQ-13 原文要求「需 SEC/Manager 冻结」。
  2. handoff/IA 使用的 **`mkt.listing.read` 不在 42 条中**（§3）。
  3. H-3 要求注册表增加 **`owner` 字段**；当前 JSON 无此键。池/资源/会话/工具/补偿等仍挂 `mkt.*` 前缀，权威与前缀不一致。
  4. `mkt.package.read/publish` 仍为 active，与现行 listing 模型并存，冻结清单未写清退役或只读别名。
  5. `mkt.task.start` 仍为 active，与已采纳的 F2 冲突（§5）。
- **建议**：**部分可关闭**。原「要不要新增 listing/audit/install.read，还是复用旧 6 条」这一问题已被 C-01 + 注册表 v2 草案回答。整项关闭须等：正式冻结、补登记或改写 `mkt.listing.read`、补 `owner`、处理 package.* 与 `task.start` 残留，并由 Manager 入账。

### 6.2 OQ-14（是否接受 `market-listing-review`，或统一为 `market-install`）

- **原题**：新设计用 `market-listing-review` + `market-install`；SEC 是否接受前者。决策人：SEC + Human。台账仍 OPEN。`human-decision-card.md` 仍列待确认，属已指出的台账漂移。
- **已确认决策**：D3 接受 `market-listing-review`；M-05 进一步拆出 `market-agent-grant` 与 `market-automation-subscribe`，并退役 `market-install`。这比原选项 A 更完整。ADR-0011 accepted。§4 核对现行 MKT 材料（层 B 与层 A §2.4）均使用这三类。
- **剩余**：kind 枚举的正式冻结与台账回写仍归 Manager/SEC（与注册表 `proposed` 同一门禁）。这不是设计分歧，而是入账手续。
- **建议**：**可关闭（待 Manager 入账）**。不因台账仍写 OPEN 而否定已确认的 D3/M-05。11 号对照表「已取代（D3 + M-05）」仍然成立，本卡补上路由侧核对。

### 6.3 OQ-26（授权与订阅 kind 分开，还是复用 `market-install`）

- **原题**（L38，OPEN）：`market-agent-grant` + `market-automation-subscribe` 分开，还是复用 `market-install`。决策人：Human + SEC。
- **同号第二行**（L93，PROPOSED）：「分开：…；上架审核 `market-listing-review`」。这是已知的一号两行漂移，不是新的设计问题。
- **已确认决策**：M-05 即「分开」且退役 `market-install`；OQ-02 已由该结论取代。§4 三类 kind 与 MKT 路由一致。
- **建议**：**可关闭（待 Manager 入账）**。请 Manager 在 TC-D3-MGR-03 合并两行、标 RESOLVED，并与 OQ-14 一并回写。MKT 不改台账原文。

## 7. 残留风险（供冻结与 S1，但不在本卡「关闭 OQ」之外再开新题）

1. **注册表未冻结**（`proposed`）。S1 可用已出现在 42 条中的 `mkt.listing.create/update/submit/unlist` 与 `mkt.catalog.read`，但须在代码与测试中标明「按 proposed 注册表，待冻结」；**不要使用未登记的 `mkt.listing.read` 作为已注册权限名**。
2. **G-09 / `mkt.task.start` 与 E-01 / `mkt.session.create` 双活**。S1 不实现启动接口；后续也不得按层 A 实现 G-09。
3. **H-3 的 `owner` 未写入注册表**。前缀 `mkt.*` 出现在 FLT/DELIV/GW/RUN/AUTO 页上，容易被读成「MKT 拥有这些 API」。三评审已在 GW/DELIV 指出误用前缀的文案问题。这不阻止 S1 Listing 骨架，但冻结前须补 `owner`。
4. **他模块手写、不在 42 条中的 Action 名**（本卡不替 GW/AUTO 关闭）：例如 GW handoff 中的 `mkt.tool.activate/revoke/executor.read/health.manage/grant.read/grant.revoke/evidence.read/evidence.export/review`。属注册表缺口，转交相应模块/SEC。
5. **早期提案文件** `audit/action-contract-proposals.json` 仍列 `mkt.catalog.raw.read`、`mkt.install.cancel` 等，且把当时的 listing.* 标为 `PROPOSED_NOT_REGISTERED`。该文件已被 v2 注册表取代，冻结时不要把它当成现行清单。
6. **第四类审批** `market-grant-bulk-revoke` 属 SEC，不要并进 MKT 三类。
7. 层 A 的 `pd-mkt/06` 与 `usage-grant-contract.md` G-09 **尚未回写**。回写属原文件维护，本卡按「只新建或追加」不改这些文件。

## 8. 对 T4-MKT / S1 的直接含义

- 本卡不启动任何应用代码。
- S1 只做 Listing/Revision 后端骨架时，权限名以注册表已有的 `mkt.listing.create/update/submit/unlist` 与目录读 `mkt.catalog.read` 为准；提交创建 `market-listing-review`（mock）。
- 「我的上架」列表读若需要独立权限，先与 SEC 确认补登记 `mkt.listing.read`，或临时书面复用 `mkt.catalog.read`，不要把未登记名写进将提交的实现。
- 三类 kind 可作为 S1 mock 的既定枚举。
- 不实现 install 写路径、不实现 G-09、不改注册表、不改 `open-questions.md`。

## 9. 追溯

| 项 | 出处 |
|---|---|
| 卡片范围 | `audit/eaagp-001-003-audit-retro-2026-11-13.md` L155–160 |
| 42 条与退役 | `audit/action-registry.json`（v2Changes、actions、retirements） |
| 三类 kind | ADR-0011；`decision-log.md` M-05 / D3；本文件 §4 |
| OQ 原文 | `audit/open-questions-v2.md` L25–26、L38、L93 |
| 关闭手续 | 本表 → TC-D3-MGR-03（Manager 入账） |
