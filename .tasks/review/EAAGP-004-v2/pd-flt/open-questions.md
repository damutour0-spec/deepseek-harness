# 开放问题、待确认项与 NOT RUN — FLT 模块

- 文档状态：`proposed`
- 用途：把 FLT 设计包中**不能由 PD 单方决定**的事项集中提交 Human / Manager / Architect / SEC 决策；同时显式列出未执行项，避免把演示当验收。
- 规则：未决项不影响本设计包评审，但**影响开发前冻结**；未关闭前不得把相关界面写进实现验收。

> **2026-11-12 决策更新**：D1–D5 已重编号为 **FLT-D1～FLT-D5** 并入 Decision Log；四方调和决策已采纳（见 [adopted-decisions](../decisions/adopted-decisions.md)）。**OQ-FLT-01、OQ-FLT-04 关闭**；**OQ-FLT-14/17/18 关闭**（H-F、R-11、B4）；**OQ-FLT-08/10/11/13 建议关闭**（R-09～R-21、R-03、R-12、R-15/R-16 已定义，待契约落盘）；**OQ-FLT-07 部分关闭**（池配置/调度已分离）。**二轮定点返工 FLT-R1～R5 已落地**：B7 三分法、B8 吊销 202/双人复核、P11 池排队语义、A5 Lease 只读校验、N4 信任根归 SEC。功能点见 [functional-points.md](./functional-points.md)。

## 1. 待确认问题（按决策人分组）

### 1.1 Human / Manager 决策

| ID | 事项 | 背景 | 选项 | PD 建议 | 影响页面 | 状态 |
|---|---|---|---|---|---|---|
| OQ-FLT-01 | FLT 页面在工作区中的归属 | 平台 IA 把 P17 放在「Agent 市场」，本原型放在「运行中心 · 舰队与资源」；两处都合理 | A. 运行中心（运维日常）B. Agent 市场（订阅配置时）C. 双入口同一页面不同深链 | **C**（运维入口在运行中心，订阅页深链到同一 P17） | 全部 | **CLOSED（D2=C，Lead 2026-11-12）** |
| OQ-FLT-02 | 管理面是否展示 PENDING/SUSPENDED/REVOKED 资源 | 本设计在 P05 展示全量（便于排障），DSH 市场不展示 | A. 展示全量 + 状态区分 B. 仅展示 REGISTERED C. 分 Tab | **A**（运维需要看到“待证明/已吊销”才能修复） | P05/P06/P09 | OPEN |
| OQ-FLT-03 | 池 DRAINING 期间运行中任务的语义 | 契约只说“拒绝新任务，等待运行中完成”，未说是否可恢复/是否终止 | A. 等待完成、可恢复 B. 超时后终止 C. 需人工终止 | **A + 超时告警**（立即终止另立安全事件） | P02 | **CLOSED（P11/N9：PAUSED 冻结排队 TTL；DRAINING/CLOSED 排队项 REJECTED；运行中不终止、不 bump epoch）** |
| OQ-FLT-04 | 容量展示口径 | 池上限/成员可供/订阅配额三者取最小值；是否在池页显示“有效并发” | A. 三者并列 + 有效并发 B. 仅池上限 C. 仅有效并发 | **A**（避免“上限 32 但实际只能 12”的误解） | P01/P02/P09 | **CLOSED（D5：按资源全局并发扣减；池页“跨池不可相加”，池内/全局并列展示）** |
| OQ-FLT-05 | 健康判定阈值 | 心跳 15s、3× 判 UNREACHABLE、临期 ≤2h 均为契约建议值，未实测 | 待 SEC/Architect 给定 | 建议值先用于设计，实现前复核 | P05/P06/P09 | OPEN（建议值） |
| OQ-FLT-06 | 复核/调度入口的跨模块归属 | 池详情是否显示调度决策（AUTO P18）、资源详情是否显示装载诊断（DELIV P22） | A. 仅深链 B. 内嵌摘要 C. 不显示 | **A**（保持模块边界，避免页面重复） | P02/P06 | OPEN（与 AUTO/DELIV 对齐） |
| OQ-FLT-07 | 角色能力边界 | 原型中安全管理员可暂停/吊销且可注册，但不拥有 `mkt.pool.manage` | 待 SEC 确认 | 建议职责分离：安全管资源，不改池 | P01～P10 | **PARTIAL（D3：池配置=平台运维、调度=AUTO 值班；资源管理在运维/安全间的切分仍待 SEC）** |

### 1.2 Architect 决策/补契约

| ID | 事项 | 缺什么 | 影响 | 状态 |
|---|---|---|---|---|
| OQ-FLT-08 | 读取 API 缺口 | 契约 §6 只有 R-01～R-08（注册/复证/心跳/证明/池管理/门禁），**缺**资源列表、资源详情、池候选、舰队健康、门禁事件查询 | P01/P02/P03/P05/P06/P09/P10 无法实现 | OPEN（`PROPOSED_GAP`，见 Handoff H-FLT-01） |
| OQ-FLT-09 | 池候选判定的权威位置 | 判定应在服务端（含原因码），前端只展示；需确认判定顺序与错误码 | P03 的 `checks[]`/`exclusionCodes[]` | OPEN（Handoff H-FLT-03） |
| OQ-FLT-10 | 心跳 v2 字段与兼容 | 需扩展现有 `/runtime-instances/{id}/heartbeat` 或新增资源心跳 | P05/P06/P09 容量/心跳来源 | OPEN（Handoff H-FLT-06） |
| OQ-FLT-11 | 轮换密钥接口 | 契约无 rotate-key 端点；吊销级联 Lease/ToolGrant 需契约 | P08 危险操作 | OPEN（Handoff H-FLT-08） |
| OQ-FLT-12 | 审计事件命名/字段 | `resource_access` 字段、保留期、导出策略未定 | P10 | OPEN（Handoff H-FLT-10） |
| OQ-FLT-13 | 池/资源 revision 与并发语义 | 池编辑 CAS、资源证明 revision 的权威字段 | P02/P04/P06 冲突态 | 建议关闭（R-15/R-16 已定义，待契约落盘） |
| OQ-FLT-17 | **matched-pools 反查口径** | 独立 API 还是复用候选查询；是否分页/返回原因；派生计算性能 | P06 匹配条（FP-RES-09） | **CLOSED（R-11 独立 API，复用派生函数）** |
| OQ-FLT-18 | **容量全局扣减的展示口径** | 调度按资源全局并发扣减已定；池页“池内口径”与健康页“全局口径”如何同时表达、告警阈值 | P01/P02/P09 容量与告警（FP-POOL-03/07、FP-ATT-12） | **CLOSED（B4：L1/L2/L3 分层；池页 dispatchableNow + 理论槽位；P09 去重全局摘要）** |

### 1.3 SEC 决策

| ID | 事项 | 影响 | 状态 |
|---|---|---|---|
| OQ-FLT-14 | attestation 强度与合规声明是否硬门禁 | 若合规声明升级硬门禁，P06 合规页需增加“硬门禁”标记与阻断；池候选需增加合规过滤 | **CLOSED（H-F 采纳：保持 informational，不升硬门禁）** |
| OQ-FLT-15 | 资源 Principal / Action 注册 | `mkt.pool.*`、`mkt.resource.*`、`dsh.resource.register/attest` 的正式注册与 PEP 判定点 | OPEN（Handoff H-FLT-05） |
| OQ-FLT-16 | 吊销权限与安全事件关联 | 吊销是否必须关联安全事件编号；是否双人复核 | OPEN |
| OQ-31 | 历史 node/instance 无 DSHResource 的展示与迁移（原“D5 历史实例”议题） | 影响资源列表/健康页的历史实例标记（FP-RES-13） | OPEN（Manager/SEC；additive 原则） |

## 2. 本设计包内的待验证假设（不是决策）

| # | 假设 | 若不成立的影响 |
|---|---|---|
| A-01 | 资源 `tenant` 与池 `tenant` 必须一致（EP-INV-03） | 若允许跨租户池，候选/门禁页面需重做 |
| A-02 | `REGISTERED + attestation 有效 + tenant 匹配` 是市场可见的唯一条件（EP-INV-02） | 若增加额外条件（合规/审批），P05/P09/P10 需扩展 |
| A-03 | 容量/排队是调度输入，不是 ready 证据（EP-INV-04/05） | 若业务要求“容量=可接单”，状态语义需重定义 |
| A-04 | 未注册/暂停/吊销资源的列表返回空 + 200，动作 403（PR-28） | 若改为 404/其它，P10 文案与截图需同步 |
| A-05 | 无容量策略为“排队 + 告警 + TTL 拒绝，不自动扩缩容”（OQ-34） | 若改为自动扩容，P09/P02 需增加扩缩容入口与状态 |
| A-06 | 池成员判定顺序：租户 → 注册 → 证明 → 标签 → 兼容 → 健康 | 若顺序不同，P03 的展示顺序与原因优先级需调整 |

## 3. NOT RUN / 未执行项（证据边界）

### 3.1 实现与联调

- `NOT RUN`：DSHResource 表/API、attestation 表/挑战响应、ExecutionPool 表/API、池候选查询、舰队健康聚合、`resource_access` 审计落库。
- `NOT RUN`：真实 mTLS 握手、Ed25519 生成/验签、challenge nonce 防重放、证书轮换/吊销级联、心跳 v2。
- `NOT RUN`：调度器评分、容量收敛、排队 TTL 拒绝、订阅/Lease/ToolGrant 联动。
- `NOT RUN`：与 DSH 客户端（D01 门禁提示）、MKT/AUTO/DELIV/GW 页面联调。

### 3.2 设计与评审

- `NOT RUN`：Human 评审点一（页面结构）、点二（高保真）、点三（交互）**均未进行**；设计基线**未冻结**。
- `NOT RUN`：**TC-FLT-01/02** 仅为设计认领（事件上报/落盘、取消服务身份）；节点采集/WAL/上报、服务端事件表/API、服务身份/审计未实现，E2 未执行。
- `NOT RUN`：**TC-PD-FLT-01** 入口与深链清单已落盘（[entry-deeplink-catalog](./entry-deeplink-catalog.md)），但控制台路由/view id、深链解析、权限、既有 Node 页展示位均**未实现/未验证**。
- `NOT RUN`：容量约束（300MB/任务、节点 16 并发）未做压测/真实 16 并发验证；阈值以 T-1 实测为限。
- `NOT RUN`：QA 可测试性独立复核；本包未给出 QA 结论。
- `NOT RUN`：与 Architect 的阶段四联合校验（本包字段/API 标记为 `proposed`/`PROPOSED_GAP`）。
- `NOT RUN`：Decision Log 正式条目（如 OQ-FLT-01 等需 Manager 纳入 `decision-log.md`）。

### 3.3 验证范围

- `NOT RUN`：真实后端数据、生产租户、企业 CA、企业身份源。
- `NOT RUN`：跨浏览器矩阵（仅 Edge Headless 1440×900 截图）；Safari/Firefox/移动端未测。
- `NOT RUN`：1024px 以下响应式与触屏交互。
- `NOT RUN`：无障碍自动化检测（仅设计层保证原生控件、文本+符号+颜色三重编码）。
- `NOT RUN`：性能/容量实测（并发、心跳频率、队列深度均为建议值）。

### 3.4 原型与截图的边界

- 26 张截图与可交互原型均为**演示数据**；`立即复证`、`暂停/吊销`、`注册`、`创建池` 等按钮只做界面演示，不产生真实副作用。
- 原型自检 25/25 只证明原型状态逻辑自洽，不证明 API/数据库/mTLS/调度/审计。
- 不得把截图或自检结果表述为“AC-1/AC-2/AC-3 已通过”；验收需在 T5 实现后由 E2 测试与 QA 独立验证。

## 4. 建议的关闭顺序（供 Manager 排程）

1. Human/Manager 先定 **OQ-FLT-01/02/04**（页面归属、可见性、容量口径）→ 冻结 IA/高保真。
2. Architect 补 **OQ-FLT-08/09/10/11/13** → Handoff 转正式 API。
3. SEC 定 **OQ-FLT-14/15/16** → 合规模块与权限矩阵冻结。
4. Human 完成三评审点 → 设计基线冻结 → Manager 拆 T5 开发任务。
## 4. 2026-11-12 返工后仍未关闭（冻结前必须）

| 项 | 内容 | 归属 | 状态 |
|---|---|---|---|
| **B5** 池状态机 | PAUSED/DRAINING 对排队项的处理、关闭/取消排空入口、poolSelector 一期仅 poolId、资源级“停止接单”；本包 P02 已按 P11 落文案与排队语义，AUTO 执行侧与 SEC 关闭权限待落 | Architect + AUTO + SEC | **PD 侧已落地（P11）；AUTO 执行仍 OPEN** |
| **B7** 证明过期三分法 | 安全失败（INVALID/吊销/手动/越权）→ 立即终止；时效过期（TTL/离线/抖动）→ 只阻断新任务、走 Lease TTL；P06/P08 已拆分 S-ATT-SECURITY/S-ATT-TIMELINESS | Architect + SEC + Human | **PD 侧已落地；B7 关闭（契约 P3/B7）** |
| **B8** 信任根/吊销 | 一期平台 CA、企业 CA import、M1 判定+快照、吊销双人复核、事件号、Action 7 项与 request≠approve；P08 已落 202 REQUESTED + 事件号 + SoD + break-glass | SEC（主）+ Human | **PD 侧已落地（202/双人/事件号）；SEC 实现与注册仍 OPEN** |
| **B2** P07 | 节点侧独占密码学动作；管理面只签发 token/观察/请求；本包 P07 已加“信任根归 SEC / 管理面不代签”提示，正式交互仍需按“节点执行中”只读化 | FLT PD + Architect + Runtime | 部分（文案已加，交互未重做） |
| **B3** 管理面可见性 | A′：治理面本租户全量、REVOKED 收历史；AC-1 证据改 DSH API；本包 P05 展示全量、P10 以 API 级证据为准 | FLT PD + Human/Manager | 部分（A′ 待最终确认） |

> 上述项未关闭前，本设计包不得进入基线冻结；B4/D5/P06 的本轮返工已完成（见 [functional-points §0.1](./functional-points.md)）。
