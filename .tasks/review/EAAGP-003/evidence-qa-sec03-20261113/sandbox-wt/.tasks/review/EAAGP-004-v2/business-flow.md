# Business Flow — 业务流程与操作路径（EAAGP-004-v2）

- 文档状态：DRAFT（阶段二，待 Human 评审点一/三）
- 上游：[Product Brief](./product-brief.md)、[Business Requirement Brief](./business-requirement-brief.md)
- 追溯编号约定（本设计派生，不改变 BRB 内容）：
  - BRB §2 决策 → `BRB-D1`～`BRB-D5`；§7 业务规则第 n 条 → `BRB-R1`～`BRB-R7`；§8 异常表第 n 行 → `BRB-E1`～`BRB-E8`；§9 验收第 n 条 → `BRB-A1`～`BRB-A5`。
  - 页面 `MKT-P01`～`MKT-P14` 见 [information-architecture](./information-architecture.md)；功能 `MKT-F01`～`MKT-F16` 见 [functional-spec](./functional-spec.md)。

## 1. 端到端流程总览

```mermaid
flowchart LR
  subgraph 发布方
    A1[P05 选择合格来源] --> A2[P05 编辑展示元数据]
    A2 --> A3[P05 提交审核]
  end
  subgraph Marketplace审核方
    A3 --> B1[P06 待审队列]
    B1 --> B2[P07 核对证据/范围/风险]
    B2 -->|通过| B3[Listing=PUBLISHED]
    B2 -->|驳回| B4[Revision=REJECTED]
  end
  subgraph 使用方
    B3 --> C1[P01 目录发现]
    C1 --> C2[P02 详情核对固定版本/证据]
    C2 --> C3[P03 提交获取申请]
  end
  subgraph 审批人
    C3 --> D1[P10 市场审批队列]
    D1 --> D2[P11 审批详情]
    D2 -->|通过| D3[SEC Approval=APPROVED]
    D2 -->|拒绝| D4[申请=REJECTED]
  end
  subgraph 安装与运行
    D3 --> E1[P09 生成 InstallSnapshot]
    E1 --> E2[调用 RBR Release + Fleet Assignment]
    E2 --> E3{Observed 与 Desired 一致?}
    E3 -->|是| E4[Assignment=ready]
    E3 -->|否/无回执| E5[处理中/UNKNOWN]
    E5 -->|对账| E3
  end
  subgraph 后续治理
    E4 --> F1[P13 升级：新版本新申请新审批]
    F1 --> F2[撤权：后续 DENY，历史保留]
    F2 --> F3[下架：目录隐藏，历史保留]
  end
```

> 核心时序原则：**Listing 与 Revision 是“展示事实”；AcquisitionRequest/Approval 是“获取意图与授权”；InstallSnapshot/Assignment 是“部署事实”；四者状态不得互相伪装**（BRB-R2/R5，REQ-MKT-005/008/009）。

## 2. Demo 角色与数据（贯穿全部 10 步）

| 项 | 值 | 说明 |
|---|---|---|
| 租户 | `tenant_qms`（单租户内部目录，BRB-D2） | 一期所有页面在租户范围内查询 |
| 发布方 | 质量部·岗位负责人 `u_qual_owner` | 上架、创建新修订、下架 |
| 审核方 | 治理中心·Marketplace 审核员 `u_mkt_reviewer` | 不得与发布方同一主体（职责分离） |
| 业务用户 | 生产部·业务用户 `u_prod_user` | 发现、申请、查看安装 |
| 审批人 | 生产部·审批人 `u_prod_approver` | `kind=market-install` 审批 |
| 授权管理员 | 资产中心·授权管理员 `u_ast_admin` | 撤权（复用 `ast.share.revoke`，C-04 未关闭） |
| 审计员 | 安全运营·审计员 `u_auditor` | 审计查询与导出（导出再授权） |
| 来源对象 | `rpkg_001`（岗位包 v1.2）、`rel_001`（PackageRelease）、`evr_001`（EvaluationRun=PASSED） | RBR 权威对象，MKT 只引用 |
| MKT 对象 | `lst_001`、`lrev_002`（已发布修订）、`acq_001`、`apr_001`、`snap_001`、`asg_001`、`grant_001` | 演示 ID |
| 升级版本 | `rpkg_002` / `rel_002` / `evr_002` → `lrev_003` / `acq_002` / `apr_002` / `snap_002` | 第 8 步 |
| 数据范围 | `QMS-READ`（只读质量数据） | 申请与审批绑定；扩大范围需重审 |

> 说明：BRB §6 第 5 步固定 `lrev_002`，本设计将 Listing 草稿保存/提交视为修订递增：`lrev_001` 为未提交的早期草稿（后被 `lrev_002` 取代），审核通过的发布修订为 `lrev_002`。该解释不改业务语义，已记录于 [open-questions](./open-questions.md) OQ-12。

## 3. 10 步 Demo 主表

> ⚠ **2026-11-11 产品定位调整**：本节 10 步是原“获取→安装→ready→使用”单链路，现作为 **Event/部署线参考**保留；新的 Session 线、Event 线、审批 kind 与运行中终止语义见 [§10](./business-flow.md) 与 [product-mode-integration](./product-mode-integration.md)。以 §10 为准。

| 步 | 角色 | 页面 | 入口与操作 | 关键校验 / 规则 | 成功结果（状态） | 必须走查的反例 |
|---|---|---|---|---|---|---|
| 1 上架 | 发布方 | P05 上架编辑器（P04 我的上架进入） | 新建上架 → 选择来源 `rel_001` → 填写元数据 → 可见范围/风险/数据范围 → 保存草稿 → 提交审核 | 来源必须冻结、依赖闭合、评估合格（BRB-R1）；必填元数据齐全（BRB-R3）；只引用不复制（BRB-R2） | `lst_001`=IN_REVIEW，`lrev_002`=IN_REVIEW，产生 audit + SEC `market-listing-review` 待办 | 选择评估 stale / 依赖不闭合的来源 → 不可选或提交返回 `MKT_SOURCE_NOT_ELIGIBLE` + 原因码（BRB-E1） |
| 2 审核 | 审核方 | P06 队列 → P07 详情 | 打开待审 → 逐项核对元数据/证据/可见范围/风险 → 通过 | 职责分离：发布方不能审批（BRB-R1/REQ-MKT-003）；Revision 提交后不可变 | `lst_001`=PUBLISHED，`lrev_002`=PUBLISHED，`publishedAt` 写入 | 发布方打开审核页 → 决策按钮禁用 + 403 原因“不得审核自己提交的上架”；驳回路径 → REJECTED |
| 3 发现 | 业务用户 | P01 市场目录 | 搜索“质量” → 领域/兼容性/数据范围筛选 → 翻页 | 只返回当前身份有权发现的条目（REQ-MKT-004）；计数/分页不含隐藏项（BRB-E2） | 列表出现 `lst_001`（固定 `lrev_002`，评估 PASSED，QMS-READ） | 直接访问已下架/无权限条目 URL → 统一 404（提示文案与不存在完全一致）；筛选无结果 → 空状态 |
| 4 详情 | 业务用户 | P02 条目详情 | 打开条目 → 查看证据/依赖/兼容/风险/授权范围 → 查看修订历史 | 展示可回查真实对象（REQ-MKT-005）；stale/样本不足/兼容未知必须明示（BRB-R2） | 详情显示 `rpkg_001`/`rel_001`/`evr_001` 的 ID+digest、PASSED 证据、兼容性、数据范围、风险声明、能力标识 | 团队把评估快照改为 stale（演示开关）→ 黄色 stale 横幅 + 申请按钮被阻断并说明原因，不显示“安全/已通过” |
| 5 申请 | 业务用户 | P03 申请表单（从 P02 发起） | 选择 target 环境/实例 → 填写用途 → 核对数据范围 → 提交 | 绑申请人/租户/revision/目标/数据范围/用途/payloadHash（REQ-MKT-007）；幂等；同键异载荷 409（BRB-E3） | `acq_001`=PENDING_APPROVAL，SEC `apr_001`（`kind=market-install`）待办，payloadHash 固定 | 同一幂等键重复提交 → 返回原 `acq_001`，无第二次副作用；改动数据范围后用旧键/旧参数提交 → 409 冲突面板 |
| 6 审批 | 审批人 | P10 队列 → P11 详情 | 打开待办 → 核对固定版本/数据范围/目标/风险 → 通过 | 职责分离 + 参数/范围一致（REQ-MKT-007/008）；旧审批在参数变化后失效（BRB-E4） | `apr_001`=APPROVED，`acq_001`=APPROVED（可安装），审批决定写入 SEC | 审批人自审/申请人自审 → 拒绝并说明职责分离；审批过期或申请被修改 → 旧审批失效，需新审批 |
| 7 安装 | 业务用户（触发）/系统执行 | P09 申请详情 → P13 安装详情 | 审批通过后“开始安装” → 生成 `snap_001` → 调用 `rel_001` → 创建/更新 `asg_001` | 无合格 Release/兼容实例/必要审批不得部署（REQ-MKT-008）；受理≠ready（BRB-R5，BRB-E6） | `snap_001`=RELEASED（已受理），Assignment=Desired 已下发、Observed 未确认 → 页面显示“处理中/UNKNOWN” | 人为将 `asg_001` 置为 drift/无心跳 → 页面继续 UNKNOWN 并给出原因与对账入口，绝不出现“安装成功/已就绪” |
| 8 升级 | 发布方 + 业务用户 + 审批人 | P05 → P02 → P03 → P10/P11 → P13 | 发布 v1.3 新来源 → 新 `lrev_003` → 生产部发起 `acq_002`（intent=UPGRADE，pin `lrev_003`）→ 新审批 → 新 `snap_002` | 新版本必须新评估、新审批、新决策，禁止 `latest` 静默替换（BRB-R4，REQ-MKT-006） | `lst_001` 仍为 PUBLISHED 且展示 `lrev_003` 为最新；`lrev_002` 标记 SUPERSEDED 但历史可见；旧安装保持 `snap_001` 事实 | 在旧安装上点“升级”但未走新审批 → 阻断并提示“需新的升级审批”；不存在“自动更新到最新”控件 |
| 9 撤权 | 授权管理员 | P02 授权范围面板 / P13 | 撤销 `grant_001` → 确认影响范围 → 提交 | 撤权只影响后续，不改写历史（BRB-R6，REQ-MKT-009，BRB-E7） | 后续申请/安装/执行 DENY（`MKT_GRANT_REVOKED`）；历史 `snap_001`/审计仍按权限可查；详情显示“授权已撤销” | 撤权后业务用户刷新详情并重新申请 → 申请按钮禁用 + 拒绝原因；直接调接口语义为 403/404（原型演示禁用态） |
| 10 下架 | 发布方/审核方 | P04 → P02 | 打开已发布条目 → 下架（二次确认，展示影响范围） | 下架不删除历史安装/运行/审计（BRB-E8，REQ-MKT-003） | `lst_001`=UNLISTED；目录不再出现、计数减少；直接访问统一 404；历史安装/审计可查 | 下架后从历史链接进入 → 统一 404，不泄露“已下架”；重新上架必须走新修订/新审核（BRB-E8） |

## 4. 逐步细化的操作路径与页面状态

### 步骤 1 — 上架（发布方）

- **入口**：全局导航「Agent 市场」→ 二级「我的上架」→ 右上「新建上架」。
- **操作路径**：来源选择（只列 `frozen=true && closureComplete=true && evalStatus=PASSED && evalFreshness=CURRENT` 的候选）→ 展示元数据（标题/一句话价值/适用场景≥1/输入输出/owner/支持方式/许可与来源/风险声明/数据范围声明/截图引用/版本说明）→ 可见范围（一期固定“本租户内部”，BRB-D2）→ 预览（列出将写入 Listing 的字段与只读引用 digest）→ 保存草稿或提交审核。
- **页面状态**：加载候选（骨架）；候选为空（“当前没有满足上架条件的岗位包”+ 前往 RBR 查看原因）；候选不可选（禁用 + 原因 tooltip）；表单校验错误（字段级）；提交中（按钮 single-flight + 进度）；提交成功（跳 P04，toast + 状态 IN_REVIEW）；提交冲突（revision CAS → `MKT_REVISION_CONFLICT`，提示刷新后重试）；无权限（`mkt.listing.create` 缺失 → 403 面板，不显示表单）。
- **状态变化**：`Listing DRAFT → IN_REVIEW`；`Revision DRAFT → IN_REVIEW`；创建 SEC `market-listing-review` 待办；写审计。
- **反例（BRB-E1）**：在来源选择器把 `evr_001` 演示为 STALE 时，该候选不可选，原因“评估证据已过期，需重新评估后上架”；若通过构造请求提交，返回 `MKT_SOURCE_EVAL_STALE`，Listing 不产生。

### 步骤 2 — 审核（审核方）

- **入口**：「上架审核」→ 待审队列（SLA、风险等级、提交人、修订号）→ 详情。
- **操作路径**：核对摘要（来源 ID/digest、评估证据、兼容性、数据范围、可见范围、风险声明、必填完整性）→ 查看修订 diff（与上一修订对比）→ 通过 / 驳回（填写原因码 + 说明）。
- **页面状态**：正常（清单逐项）；空（队列为空）；加载；错误（队列读取失败 + 重试，不显示为 0）；无权限（非审核角色 403）；冲突（已被其他审核人决策 → 409，页面刷新显示最新态）；stale（提交后来源评估变更 → 详情提示“提交后证据发生变化，需重新核对”，通过按钮要求确认重新核对）；UNKNOWN（SEC 决策回执未知 → 显示“决策结果处理中”，禁止重复决策）。
- **状态变化**：通过 → `Revision IN_REVIEW → APPROVED → PUBLISHED`，`Listing IN_REVIEW → PUBLISHED`；驳回 → `Revision IN_REVIEW → REJECTED`，`Listing IN_REVIEW → REJECTED`（发布方可基于新修订重提）。
- **反例**：发布方访问 P07 → 决策区替换为“职责分离：发布方不可审核本人提交的上架”，按钮禁用；提交自审请求 → 403 `MKT_SELF_REVIEW_FORBIDDEN`。

### 步骤 3 — 发现（业务用户）

- **入口**：「市场目录」；支持关键字、领域、场景、标签、所有者、风险、兼容性、授权范围筛选；游标分页。
- **页面状态**：加载（骨架卡片，不显示 0）；空（“没有符合筛选条件的岗位”+ 清空筛选）；错误（“目录读取失败”+ 重试 + 关联 requestId；不显示为空）；无权限（`mkt.catalog.read` 缺失 → 403 页面）；stale（“目录数据更新时间”与刷新按钮，不把旧数据当实时）；UNKNOWN（若可见性服务降级 → 只展示确定可见条目 + 降级提示，不猜测）。
- **反例（BRB-E2）**：隐藏/下架条目不出现在列表、计数与分页；直接访问 URL → 统一 404（“未找到该条目或你无权访问”，与不存在完全一致）。

### 步骤 4 — 详情（业务用户）

- **入口**：目录卡片/行 → 详情。
- **信息结构**：抬头（标题、状态、风险等级、owner）→ 能力条（可见/可申请/可安装/可执行，含禁用原因）→ 固定版本证据（rpkg/rel/evr + digest + 评估新鲜度 + 兼容性）→ 适用场景/输入输出/支持/许可 → 风险与数据范围 → 授权范围 → 修订历史 → 最近治理事实（审批/安装摘要，按权限）。
- **页面状态**：正常；加载；错误；404（隐藏/无权限统一）；stale（评估/兼容性过期，申请被策略阻断）；UNKNOWN（兼容性未知/证据不足，显示“未知，需人工确认”，不使用绿色通过）；无权限（无权查看敏感证据 → 证据区间显示“需授权查看”+ 申请查看入口，不泄露原文）；冲突（详情 pending 数据与列表版本不一致 → 顶部“条目已更新，刷新查看”）。
- **反例**：把 `evr_001` 置 stale → 申请按钮禁用，原因“评估证据已过期，按策略不可申请”；把兼容性置 UNKNOWN → 不显示“兼容”。

### 步骤 5 — 申请（业务用户）

- **入口**：详情「申请获取」；升级场景从安装详情「升级」进入（预填 intent=UPGRADE 与目标版本）。
- **表单字段**：intent（ACQUIRE/UPGRADE，只读）、Listing+Revision（只读、固定）、目标环境/实例（必选，来自 Fleet 可用实例）、数据范围（从 Listing 声明范围内勾选，默认最小）、用途（必填，≥10 字）、联系/租户（自动）、payloadHash 预览（只读）。
- **页面状态**：正常；加载（实例列表）；错误；无权限（不可申请 → 按钮禁用 + 原因；提交 403）；冲突（幂等键同键异载荷 409、目标实例被占用/不兼容 409）；stale（提交时 revision 已被新修订取代 → 要求确认“仍按固定 lrev_002 申请”或刷新）；UNKNOWN（审批服务不可用 → 申请草稿保留，显示“提交结果未知，请勿重复提交”，提供按幂等键查询）。
- **反例（BRB-E3）**：同键同载荷重复提交 → 返回原 `acq_001`（页面提示“已提交，显示原申请”）；同键改数据范围 → 409 冲突面板，不产生第二次申请、审批或审计副作用。

### 步骤 6 — 审批（审批人）

- **入口**：「市场审批」→ 待办（`kind=market-install`）→ 详情。
- **详情信息**：申请人/租户、目标岗位与固定版本/digest、目标环境/实例、数据范围、用途、风险、payloadHash、审批时效、已有决策、职责分离检查结果。
- **页面状态**：正常；空（无待办）；加载；错误；无权限；冲突（审批已过期/参数变化 → “审批已失效，需重新申请或重新发起”）；stale（申请内容在打开后变化 → 强制刷新并提示旧审批失效）；UNKNOWN（决策提交后回执未知 → 显示“处理中”，按 approvalId 查询，不重复提交）。
- **反例（BRB-E4）**：通过后申请人修改数据范围 → `apr_001` 标记 INVALIDATED，安装按钮不可用；同一审批被第二个审批人并发决策 → 后到者 409。

### 步骤 7 — 安装（受理 ≠ ready）

- **入口**：审批通过后，P09 申请详情出现「开始安装」；或审批通过自动进入“待安装”。点击后生成 `snap_001`。
- **页面呈现（双轨）**：
  - 业务轨：申请 → 审批通过 → 已受理（快照已创建）→ 已交付 Release → 部署请求已下发 → 完成/失败；
  - 运行轨：Assignment（`asg_001`）Desired（目标 release/digest）→ Observed（节点上报 artifact/digest/state）→ ready。
- **状态规则**：只有 Observed 与 Desired 一致且 `state=ready` 才显示绿色“已就绪”；`state ∈ {pending, deploying, drift, paused, offline}` 或无心跳/无回执 → 显示“部署中/未就绪/UNKNOWN”及原因；UNKNOWN 必须附“最后观测时间/对账”入口。
- **反例**：`snap_001=RELEASED` 但 Assignment 无 Observed → 页面显示“已受理，等待节点确认（UNKNOWN）”，不显示成功；点击“刷新/对账”只重新读取权威事实，不伪造 ready。

### 步骤 8 — 升级

- **操作路径**：发布方从 RBR 新来源 `rel_002` 创建 `lrev_003` → 审核通过（Listing 仍 PUBLISHED，最新修订变更）→ 生产部从 P02/P13 发起 UPGRADE（pin `lrev_003`）→ `acq_002` → `apr_002` → `snap_002` → `asg_001` Desired 更新 → Observed/ready 再确认。
- **关键规则**：旧 `lrev_002` 标记 SUPERSEDED 但历史可见；已有安装不会自动变更；旧审批不适用于新版本；无“latest”入口。
- **反例（BRB-R4）**：不发起新申请直接尝试把安装指向 `lrev_003` → 拒绝（`MKT_APPROVAL_REQUIRED_FOR_VERSION`），并提示需新申请+新审批。

### 步骤 9 — 撤权

- **操作路径**：授权管理员在 P02「授权范围」面板或 P13 对 `grant_001` 执行撤销 → 二次确认（展示影响：受影响申请/安装/后续执行）→ 提交。
- **结果**：撤销成功；后续申请与执行按策略 DENY（`MKT_GRANT_REVOKED`）；历史安装/运行/审计保留，按权限可查；详情显示“授权已撤销”横幅与撤销事实（actor/时间/原因/requestId）。
- **反例（BRB-E7）**：撤权后业务用户仍看到缓存详情 → 申请按钮禁用；刷新后条目可能仍可见（若目录可见性不依赖该 grant），但申请/安装 DENY；历史记录不消失。

### 步骤 10 — 下架

- **操作路径**：发布方/审核方在 P04 条目操作「下架」→ 二次确认（影响范围：目录不可见、直接访问 404、历史保留）→ 提交。
- **结果**：`Listing=UNLISTED`；目录/筛选/计数/分页隐藏；直接 URL 统一 404；已有安装、运行、审计保留；重新上架需新修订或新流程（建议，见 OQ-11）。
- **反例（BRB-E8）**：下架后从历史安装详情点“查看条目” → 统一 404（不显示“已下架”原因）；历史安装详情仍显示来源快照事实。

## 5. Demo 走查脚本（原型可执行）

> 原型位置与操作见 [interactive-prototype.md](./interactive-prototype.md)。以下“用例 ID”用于 Human 走查与后续 QA 引用。

| 用例 | 步骤 | 操作 | 预期 |
|---|---|---|---|
| DEMO-01 | 上架 | 进入「我的上架」→ 新建上架 → 选 `rel_001` → 填写元数据 → 提交审核 | 跳转我的上架，`lst_001` 状态“待审核”，出现 `apr_rev_001` 关联 |
| DEMO-02 | 审核（反例） | 切到发布方身份 → 打开审核详情 | 决策按钮禁用，显示职责分离说明 |
| DEMO-03 | 审核 | 切审核方 → 通过 | `lst_001` → 已上架；目录出现条目 |
| DEMO-04 | 发现 | 目录搜索“质量” → 筛选 QMS-READ | 仅 1 条 `lst_001`；计数=1 |
| DEMO-05 | 详情 | 打开详情 | 显示 `rpkg_001/rel_001/evr_001` digest、PASSED、QMS-READ、风险 |
| DEMO-06 | 申请（冲突反例） | 申请 → 同键重复提交 / 改数据范围再提交 | 第一次返回原申请；第二次 409 冲突 |
| DEMO-07 | 审批（反例） | 申请人自审 / 非审批角色打开 | 拒绝并说明 |
| DEMO-08 | 审批 | 审批人通过 | 申请详情出现“开始安装” |
| DEMO-09 | 安装（UNKNOWN） | 开始安装 → 查看状态 | 显示“已受理/UNKNOWN”，无“已就绪”；点“模拟节点上报”后再显示 ready（明确标注为演示回执） |
| DEMO-10 | 升级 | 发布 v1.3 → 审核 → 新申请 → 新审批 → 新快照 | 旧安装/旧修订历史可见；未走新审批的升级被拒 |
| DEMO-11 | 撤权 | 授权管理员撤权 → 业务用户刷新申请 | 申请/安装按钮 DENY；历史仍可查 |
| DEMO-12 | 下架 | 下架 → 目录搜索 / 直接 URL | 目录不显示；直接访问统一 404；历史安装与审计仍可查 |

## 6. 对象状态机与非法流转

### 6.1 Listing

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create
  DRAFT --> IN_REVIEW: submit(revision)
  IN_REVIEW --> PUBLISHED: review approve
  IN_REVIEW --> REJECTED: review reject
  REJECTED --> DRAFT: revise(new revision)
  PUBLISHED --> UNLISTED: unlist
  UNLISTED --> IN_REVIEW: relist via new revision(proposed)
  DRAFT --> DRAFT: save(revision++)
```

非法：`DRAFT→PUBLISHED`、`REJECTED→PUBLISHED`、`UNLISTED→PUBLISHED`（必须经新修订/审核）、`PUBLISHED` 原地改写。

### 6.2 ListingRevision

```mermaid
stateDiagram-v2
  [*] --> DRAFT: create
  DRAFT --> DRAFT: save(revisionNo++)
  DRAFT --> IN_REVIEW: submit
  IN_REVIEW --> APPROVED: approve
  IN_REVIEW --> REJECTED: reject
  APPROVED --> PUBLISHED: publish
  PUBLISHED --> SUPERSEDED: new published revision
  REJECTED --> [*]
```

非法：提交后编辑（404/409 `MKT_REVISION_IMMUTABLE`）、`APPROVED` 直接原地改内容、跳过审核直接发布。

### 6.3 AcquisitionRequest

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: submit(idempotent)
  PENDING_APPROVAL --> APPROVED: approval approved
  PENDING_APPROVAL --> REJECTED: approval rejected
  PENDING_APPROVAL --> EXPIRED: approval expired
  APPROVED --> INSTALLING: install accepted(snapshot created)
  APPROVED --> INVALIDATED: payload/scope changed
  INSTALLING --> DEPLOYED: release delivered
  DEPLOYED --> READY: assignment observed ready
  DEPLOYED --> UNKNOWN: no authoritative receipt
  UNKNOWN --> READY: reconcile confirmed
  UNKNOWN --> FAILED: reconcile failed
  PENDING_APPROVAL --> CANCELLED: cancel
```

非法：未审批直接安装、审批参数变化后沿用旧审批、失败后盲重试产生重复快照。

### 6.4 InstallSnapshot / Assignment 投影

```mermaid
stateDiagram-v2
  [*] --> CREATED: snapshot created
  CREATED --> RELEASED: RBR release delivered
  RELEASED --> DEPLOYING: assignment desired applied
  DEPLOYING --> READY: observed == desired
  DEPLOYING --> UNKNOWN: no observed / stale heartbeat
  UNKNOWN --> READY: reconcile confirmed
  UNKNOWN --> DRIFT: observed != desired
  READY --> DRIFT: later heartbeat drift
```

> 页面只读投影：`ready` 必须来自 Observed 权威事实；`UNKNOWN` 不改写业务轨道状态，也不显示成功（BRB-R5/E6）。

## 7. 异常分支汇总与页面归属

| 编号 | 场景 | 触发点 | 页面表现 | 恢复路径 |
|---|---|---|---|---|
| BRB-E1 | 来源未冻结/依赖不闭合/评估 stale | P05 选择来源、提交 | 候选禁用 + 原因码；提交返回 400/409 + 原因 | 换来源或回 RBR 补齐/重评 |
| BRB-E2 | 隐藏条目直接访问 | P02 直链、P03 深链 | 统一 404（与不存在同文案） | 返回目录 |
| BRB-E3 | 同键异载荷 | P03 提交 | 409 冲突面板，展示原申请 vs 新载荷，不产生副作用 | 使用原申请或新建幂等键（需取消旧申请） |
| BRB-E4 | 审批过期/参数变化 | P11 决策、P09 安装 | 审批标记 EXPIRED/INVALIDATED；安装禁用；提示重新申请 | 重新申请/重新审批 |
| BRB-E5 | 无合格 Release/兼容实例 | P03 选目标、P09 安装 | 目标选项禁用/安装返回 `MKT_NO_DEPLOYABLE_RELEASE`/`MKT_TARGET_INCOMPATIBLE` | 换实例或等 Release 合格 |
| BRB-E6 | 安装后未 ready | P12/P13 | `UNKNOWN/处理中` + 最后观测时间 + 对账入口 | 对账/等待节点心跳，超时转失败 |
| BRB-E7 | 撤权后 | P02/P03/P13 | 申请/安装/执行 DENY + 原因；历史保留 | 重新授权（新 grant） |
| BRB-E8 | 下架后 | P01/P02/P04 | 目录隐藏、直链 404；历史安装/审计保留 | 重新上架走新流程 |

## 8. 跨页面数据传递

| 来源 | 目标 | 传递 | 规则 |
|---|---|---|---|
| P01 目录行 | P02 详情 | `listingId` + 当前可见 `revisionNo` | 详情以服务端返回的固定修订为准；列表 revision 过期时提示刷新 |
| P02 详情 | P03 申请 | `listingId`、`revisionNo`、intent、建议数据范围 | 申请固定 revision；用户不可改 revision |
| P03 提交成功 | P08/P09 申请详情 | `requestId` | 以 requestId 轮询状态；幂等键保存在会话，用于重复提交查询 |
| P09 审批通过 | P13 安装 | `snapshotId`/`requestId` | 无 snapshot 时不得显示安装详情成功态 |
| P10 审批队列 | P11 审批 | `approvalId` | 审批详情读 SEC；决策后再刷新申请/安装 |
| P13 升级 | P03 申请 | intent=UPGRADE、目标 revision、`sourceSnapshotId` | 升级必须新申请新审批，不复用旧审批 |
| P14 审计 | P09/P13 | `requestId/traceId/snapshotId` | 审计可下钻到对象详情（按权限） |

## 9. 与 BRB 验收目标的对应

| BRB 验收 | 本设计的落实 |
|---|---|
| BRB-A1 每步可独立走查 + 反例 | §3 表 + §5 走查脚本（DEMO-01～12，含 6 个反例） |
| BRB-A2 结论可回查治理对象 | 每步列出真实对象 ID；详情/审批/安装页显示 digest（[design-handoff](./design-handoff.md)） |
| BRB-A3 越权/并发/撤权/下架/UNKNOWN 有明确表现 | §7 异常表 + [ui-state-matrix](./ui-state-matrix.md) |
| BRB-A4 不伪造 ready、不用静态卡片冒充 | 原型可交互（[interactive-prototype](./interactive-prototype.md)）；ready 仅由 Observed 演示回执触发 |
| BRB-A5 证据分级、未执行标 NOT RUN | 本阶段为设计交付，不产生运行证据；未执行项在 [deliverable-index](./deliverable-index.md) 标注 |

## 10. 任务执行模式调整：Session / Event 双线（2026-11-11）

> 依据 Human 决策 M-01～M-07；完整对象模型与规则见 [product-mode-integration](./product-mode-integration.md)。

### 10.1 共享段（两条线相同）

1. 发布方上架（Listing/Revision 绑定 RolePackage/Release/Evaluation）。
2. 审核方通过（`market-listing-review`）。
3. 业务用户在 DSH（**仅已注册资源**）看到企业 Agent 市场，按租户/组织岗位/已授权范围过滤。

不同点：Session 线进入“授权申请”；Event 线进入“自动化订阅申请”。

### 10.2 Session 线（用户主动）

| 步 | 角色/入口 | 操作 | 状态/结果 | 反例 |
|---|---|---|---|---|
| S1 | 业务用户 / DSH 市场 | 打开岗位详情，核对固定版本、能力上限、风险、数据范围 | 仅注册 DSH 资源可见；未注册资源无清单 | 未注册设备访问 → 无目录，不泄露条目 |
| S2 | 业务用户 / DSH | 申请会话使用权：选择组织岗位、裁剪能力（Skill/Tool/上下文/数据范围）、确认执行环境约束 | `market-agent-grant` 待审批 | 裁剪超出 RolePackage 上限 → 拒绝；空选择 → 校验失败 |
| S3 | 审批人 / 管理后台 | 核对组织岗位、能力子集、数据范围、风险、有效期（长期） | Grant ACTIVE（长期，撤销/离岗失效） | 申请人自审/职责分离 → 拒绝；能力越界 → 拒绝 |
| S4 | 系统 / 池级 | 检查池级部署与已注册 DSH 资源可用性（不产生 per-user 安装） | 「我的岗位」出现岗位；无可用环境 → 不可启动 | 池不可用/Release 验签失败 → 显示不可用，不伪造 ready |
| S5 | 业务用户 / DSH | 启动任务 → 轻量任务信息 → 创建 Task(mode=SESSION) + 打开 Session | 会话运行，PEP 逐工具校验 Grant 子集与数据范围 | 无执行授权/数据范围不足 → 工具调用 DENY |
| S6 | 业务用户 / DSH | 查看结果、证据、版本 | 结果回写，审计串链 | 会话中组织岗位失效 → 立即终止 |
| S7 | 授权管理员 / 管理后台 | 撤销 Grant | 新任务拒绝；运行中会话任务**立即终止**（安全点、partial 标记） | 撤权后仍可启动 → 应拒绝；历史事实保留 |

### 10.3 Event 线（系统触发）

| 步 | 角色/入口 | 操作 | 状态/结果 | 反例 |
|---|---|---|---|---|
| E1 | 业务负责人 / 管理后台 | 申请自动化订阅：触发类型（定时/API）、任务模板、执行池/标签、并发/配额、输出、失败策略、复核策略 | `market-automation-subscribe` 待审批 | 缺少触发/池/输出 → 校验失败 |
| E2 | 审批人 / 管理后台 | 核对触发范围、池、配额、数据范围、自主体风险 | Subscription ACTIVE | 自审/越权/高风险未配置复核 → 拒绝或阻断 |
| E3 | 平台运维 / 管理后台 | 确认执行池容量与调度策略（池/标签、负载分配） | 可调度；无容量 → 排队并告警 | 绑定单客户端（本期不支持）→ 拒绝；无容量静默丢弃 → 禁止 |
| E4 | 调度器 / 后台 | 触发器命中 → 创建 Task(mode=EVENT)（幂等去重）→ 按负载调度到已注册 DSH 资源 | TaskRun 运行 | 重复事件/重放 → 幂等去重，不重复副作用 |
| E5 | 系统/PDP | 高风险任务：PDP 判定需人工复核，PEP 阻止下游副作用 | `AWAITING_REVIEW` | 未复核直接生效 → 禁止 |
| E6 | 复核人 / DSH 或后台 | 通过/驳回/转会话处理 | 通过后结果生效；驳回可转会话；全程审计 | 超时未复核 → 按策略阻断/告警，不默认通过 |
| E7 | 订阅负责人/管理员 | 停用订阅 | 新任务拒绝；运行中事件任务**立即终止**；历史证据保留 | 停用后仍触发 → 拒绝 |

### 10.4 Demo 重构建议（待 Human 复评）

- **Demo A（Session）**：上架→审核→DSH 市场（含未注册资源反例）→授权申请→审批→授权生效→DSH 启动会话→工具/数据范围校验→撤权立即终止→审计。
- **Demo B（Event）**：上架→审核→订阅申请→审批→池/标签→事件触发→后台 Task→高风险复核→结果生效→停用立即终止→审计。
- 原 10 步中的 `market-install`、InstallSnapshot ready、单链路升级保留为 Event/池级部署参考，不再作为 Session 的必经路径。

### 10.5 与 §6/§7 状态机的差异

- Session 不经过 `InstallSnapshot/Assignment ready` 作为用户级事实；新增 `UsageGrant` 状态机：`PENDING_APPROVAL → ACTIVE → REVOKED/EXPIRED`，运行中任务状态增加 `TERMINATION_REQUESTED → TERMINATED`。
- Event 新增 `AutomationSubscription` 状态机：`DRAFT → PENDING_APPROVAL → ACTIVE → PAUSED/STOPPED/EXPIRED`；TaskRun 增加 `AWAITING_REVIEW → APPROVED/REJECTED` 与终止状态。
- 两线共用 Listing/Revision、审核、审计与能力裁剪规则；审批 kind 不同。
