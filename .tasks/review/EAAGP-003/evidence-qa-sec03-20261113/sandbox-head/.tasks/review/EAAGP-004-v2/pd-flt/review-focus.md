# FLT 设计包 · 重点评审清单（Review Focus）

- 文档状态：`proposed`（供 Human / Architect / SEC / Manager 评审使用；不是验收结论）
- 目的：从 68 个功能点中筛出**必须拍板、拍错会返工**的少数项；其余按普通评审处理
- 上游：[functional-points.md](./functional-points.md)、[integration-context.md](./integration-context.md)、[ui-state-matrix.md](./ui-state-matrix.md)、[screenshot-evidence.md](./screenshot-evidence.md)
- 评审表决表：[review-agenda.md](./review-agenda.md)（P0 七项逐项选项与结论栏）
- 原则：**先评决策与风险，再评页面细节**；没有结论的项不得进入设计基线冻结

## 1. P0 重点（不确认会阻塞基线冻结）

| # | 评审主题 | 为什么是重点（风险/影响） | 看什么（证据） | 需要谁拍板 | 结论形式 |
|---|---|---|---|---|---|
| P0-1 | **门禁语义 + 管理面可见性（AC-1）** | 未注册/暂停/吊销资源：市场列表返回空 + 动作 403（不泄露目录），但**管理面是否展示全量** PENDING/SUSPENDED/REVOKED 仍未定。两者冲突会让“运维排障”与“安全不泄露”互相打架 | 截图 11（资源空态）、13（证明过期）、21（拒绝事件）、22（403）；[ui-state-matrix](./ui-state-matrix.md) S-REG/S-D | Human/Manager（可见性）+ SEC（不泄露口径） | 管理面可见范围；错误码/文案；是否加“仅审计可见”开关 |
| P0-2 | **attestation 过期 fail-closed 的运营影响（AC-2）** | 过期即市场不可见、池排除、运行中按安全点终止；复证失败不延长。TTL 12h、心跳 15s/3×、临期 2h 均为**建议值**，未实测；阈值过严会造成误伤，过松会造成门禁虚设 | 截图 13/14（过期/不可达）、17/18（生命周期/吊销确认）、20（无容量）；[integration-context §6.4](./integration-context.md) | Human/Manager（可接受性）+ Architect/SEC（阈值） | 阈值定稿；运行中任务终止策略；告警与恢复 SLA |
| P0-3 | **池↔资源关系与容量口径（AC-3）** | D5 已定“动态派生、不物化；容量按资源全局并发扣减；跨池不可相加”。但**池页“成员可供并发”仍可能被误读为全局容量**；是否需要“全局容量视图”未定 | 截图 01/04/05（池容量）、06/07（候选）、19/20（健康）；[integration-context §8](./integration-context.md) | Architect（扣减口径）+ Human（是否加全局视图） | 池内/全局容量展示规则；是否纳入 MVP；OQ-FLT-18 关闭 |
| P0-4 | **池状态动作与职责分离（D1/D3）** | 池归 FLT、AUTO 只读；暂停/排空/关闭影响调度但**不影响资源**；DRAINING 期间运行中任务语义仍未定。谁有权“排空/关闭”直接关系事件任务可用性 | 原型 P02 操作区、截图 05（DRAINING）；[open-questions OQ-FLT-03](./open-questions.md) | Manager/AUTO（语义）+ SEC（权限） | DRAINING 定义；暂停/排空/关闭权限矩阵；审计要求 |
| P0-5 | **注册/证明的身份与密钥安全边界** | mTLS + Ed25519 + tenant 绑定；token 一次性；合规声明默认 informational；轮换/吊销是否需双人复核。这是“资源身份可信”的根，UI 不能只做得像 | 截图 15/16（注册/挑战失败）、17/18（生命周期）；[ADR-0008](../../../../docs/adr/0008-dsh-resource-registration.md) | SEC（主）+ Architect | 合规是否升级硬门禁（OQ-29）；吊销审批；Action 注册；密钥轮换策略 |
| P0-6 | **读取 API 与契约缺口（架构侧）** | 契约只有 R-01～R-08；**缺**资源列表/详情、池详情/候选、matched-pools、舰队健康、门禁事件查询；D5 还要求删除/降级 `market_pool_member`、候选 API 以派生+原因码为准；`execution_pool` 归属需从 MKT 更正为 FLT | [design-handoff §5](./design-handoff.md) H-FLT-01/02/13/14；[open-questions OQ-FLT-08/17/18](./open-questions.md) | Architect（主）+ Manager（表归属更正） | 补 API 清单与字段；派生/物化契约；池表归属更正；容量全局扣减口径 |
| P0-7 | **MVP/P1 范围与验收可测性** | 64 项中哪些进 MVP、哪些依赖缺口 API 无法一期验收；AC-1/2/3 的测试证据是否可构造（E2） | [functional-points §7-8](./functional-points.md)、[open-questions §3](./open-questions.md) | Manager + QA | MVP 清单；AC 证据形式；哪些项因 API 缺口延期 |

## 2. P1 重点（重要，但可在基线冻结后迭代）

| # | 评审主题 | 关注点 | 证据 |
|---|---|---|---|
| P1-1 | **双入口同页（D2）** | 运行中心为主 + 订阅页深链同一页；面包屑/返回/权限是否一致；是否会出现“两个入口状态不同步”的误解 | IA §2、原型两入口路径 |
| P1-2 | **状态表达一致性（8+5 状态）** | UNKNOWN/stale/empty/error/403 不互相伪装；证明过期 vs 心跳中断分开；无容量不静默；颜色+文本+符号三重编码 | 截图 02/03/11/13/14/20/22/23；state matrix |
| P1-3 | **重点页面信息优先级（Human 三评审点）** | 池列表先看容量/告警；资源详情先看门禁/证明；候选页先看排除原因；健康页先看告警排序；门禁页先看拒绝解释 | 截图 01/04/06/07/12/13/19/21 |
| P1-4 | **文案风险** | “匹配的池”不是调度承诺；“成员可供并发”不是全局容量；“合规声明 informational”不是合规通过；“容量/负载”不是 ready 证据 | 截图 12、04、19/20、13 |
| P1-5 | **历史实例兼容（OQ-31）** | 旧 node/instance 无 DSHResource 如何展示；additive 迁移；列表是否出现“历史实例”标记 | functional-points FP-RES-13 |
| P1-6 | **非功能与验证边界** | 真实 mTLS/Ed25519、调度器、DB、审计落库均 NOT RUN；<1024px 响应式、跨浏览器、无障碍、性能未验证；原型/截图不得当验收 | [open-questions §3](./open-questions.md) |

## 3. 按角色的评审清单

### 3.1 Human（产品与体验，三评审点）

| 评审点 | 看哪些页面 | 需要回答 |
|---|---|---|
| 一、页面结构 | IA 双入口；P01 池列表 → P02 详情 → P03 候选；P05 资源 → P06 详情 | 入口是否合理？层级是否清楚？路径是否过长（池 3 击 / 资源 2 击）？ |
| 二、高保真 | 截图 01/04/06/07/12/13/19/20/21 | 容量/健康/证明是否一眼可读？主操作是否好找？危险操作是否足够显眼但不误触？ |
| 三、交互 | 原型状态模拟；暂停/排空/吊销确认；注册失败/重试 | 是否符合运维习惯？异常是否有明确反馈？是否遗漏路径（无候选/无容量/证明过期/跨租户）？ |
| 附：可接受性 | P0-2 阈值、P0-3 全局容量、P0-4 DRAINING | 业务上能否接受“过期即不可用/运行中终止/无容量排队拒绝”？ |

### 3.2 Architect（技术契约）

1. 读取 API 缺口清单（H-FLT-01/13/14）：资源列表/详情、池详情/候选、matched-pools、健康、门禁事件。
2. D5 契约化：删除/降级 `market_pool_member`；候选 API 返回 `checks[]/exclusionCodes[]`；调度时点物化 `dispatchDecision`。
3. 容量：资源全局并发扣减；池页/健康页的池内 vs 全局展示口径。
4. 心跳 v2 字段与兼容（现有 `runtime-instances/{id}/heartbeat` EXTEND）。
5. rotate-key、revision/CAS、`execution_pool` 表归属更正（技术方案 v1.2 §8）。
6. 门禁语义：200 空列表 vs 403 动作、不泄露目录、`resource_access` 字段。

### 3.3 SEC（安全与权限）

1. 合规声明是否升级硬门禁（OQ-29）；若升级，UI 需加“硬门禁”标记与候选过滤。
2. Action 注册：`mkt.pool.*`、`mkt.resource.*`、`dsh.resource.register/attest`；PEP 判定点。
3. 吊销审批：是否关联安全事件、是否双人复核；级联 Lease/ToolGrant 失效。
4. 租户/密钥生命周期：证书轮换、信任库、tenant 绑定不可交叉。
5. 不泄露：管理面 403 文案、错误码不解释对象存在性；审计字段与保留期。

### 3.4 Manager（流程与收口）

1. 关闭 OQ-FLT-02/03/05（Human/Manager）与 OQ-FLT-08/17/18/10/11/13（Architect）、OQ-FLT-14/15/16（SEC）。
2. 更新技术方案 v1.2 §8 的 `execution_pool` 归属（MKT → FLT，D1）。
3. 确认 MVP/P1 清单与 AC 证据形式（E2）。
4. 组织 Human 三评审点 → 修改回写 → 基线冻结 → 再拆 T5。
5. 维持 NOT RUN 标注，禁止把原型/截图当验收。

## 4. 建议走查顺序（45–60 分钟）

```text
1) IA 双入口（2 min）→ 2) 池列表 01 → 详情 04 → 排空 05 → 候选 06/07（10 min）
→ 3) 资源列表 10/11 → 详情 12 → 证明过期 13 → 不可达 14（10 min）
→ 4) 注册 15/16 → 生命周期 17/18（8 min）
→ 5) 健康 19/20（5 min）→ 6) 门禁 21/22/23（8 min）
→ 7) 自检 24 + 状态模拟（5 min）
→ 8) 结论：按 P0-1～P0-7 逐项给结论（10 min）
```

## 5. 通过标准（冻结门禁）

- P0-1～P0-7 **每项有明确结论**（接受 / 修改 / 拒绝），修改项回写页面、原型、截图、Handoff。
- Architect 关闭 OQ-FLT-08/17/18/10/11/13，并完成 `execution_pool` 归属更正与 D5 契约化。
- SEC 关闭 OQ-FLT-14/15/16，明确合规/吊销/Action。
- Human 关闭 OQ-FLT-02/03/05，确认三评审点。
- Manager 更新 Decision Log / 交付索引；Design Baseline 标记冻结后，才允许 T5 实施。
- 所有 NOT RUN 项保留标注，不在冻结文档中写成“已验证/已通过”。

## 6. 不需要重点评审（避免耗时）

| 项 | 原因 |
|---|---|
| 页面配色/圆角/间距等视觉细节 | 控制台设计语言已复用，非本次决策点 |
| 既有 Node/Instance/Assignment/TaskRun 页面 | D4：复用不重绘 |
| P1 级 UI 细节（审计导出、历史实例样式、轮换过渡期展示） | 可在基线后迭代 |
| 原型“演示按钮”（立即复证/提交池） | 仅演示，不产生真实副作用；不是实现证据 |
| 原型自检 25/25 | 只证明原型逻辑自洽，不是验收证据 |
---

## 7. 2026-11-12 返工后状态（更新）

- **B4（容量口径）**：已由 Architect 给出 [capacity-metric-definition.md](../architect/contract-rework/b4-b7-b8/capacity-metric-definition.md)；PD 已改 P01/P02/P04/P09（`dispatchableNow` + 理论槽位 + P09 去重全局摘要）。
- **D5**：已按 [d5-pool-candidate-contract.md](../architect/contract-rework/d5-pool-candidate-contract.md) 落地 member/eligible 与 `CAND_*`/`SHR_*` 分离。
- **P06**：H-F 采纳 informational（新增截图 25）。
- **P0-7**：AC 证据改 API 级 E2；MVP 按 S1b/S2/S5 重排（见 functional-points §7.1）。
- **A1/A2/A4**：池写入口仅 FLT；AUTO-P01~P09 删除；MKT-10 只读深链。
- **仍未关闭**：B5 池状态机、B7 过期三分法、B8 信任根、A′ 管理面可见性最终确认；这些仍是冻结前必须项。
