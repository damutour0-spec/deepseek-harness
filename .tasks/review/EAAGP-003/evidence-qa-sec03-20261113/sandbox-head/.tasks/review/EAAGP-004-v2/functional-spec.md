# Functional Specification — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：DRAFT（待 Human 评审点一/三）
- 上游：[Product Brief](./product-brief.md)、[Business Flow](./business-flow.md)、[Business Requirement Brief](./business-requirement-brief.md)
- 规则编号：`BRB-R1`～`BRB-R7`（BRB §7 派生）、`BRB-E1`～`BRB-E8`（BRB §8）、`BRB-D1`～`BRB-D5`（BRB §2）、`BRB-A1`～`BRB-A5`（BRB §9）；本文件新增产品规则 `PR-01`～`PR-24`，均有 BRB/REQ 追溯。
- 页面 `MKT-P01`～`MKT-P14` 见 [information-architecture](./information-architecture.md)；API 与字段见 [design-handoff](./design-handoff.md)。

## 1. 功能清单

| ID | 功能 | 使用角色 | 页面 | 输入 | 输出/结果 | 关键规则 | 需求追溯 |
|---|---|---|---|---|---|---|---|
| MKT-F01 | 市场目录发现与筛选 | 业务用户、租户管理员 | P01 | 关键字、领域、场景、标签、所有者、风险、兼容性、授权范围、游标 | 条目卡片列表 + 总数 + nextCursor | 只返回有权发现条目；隐藏项不参与计数/分页 | REQ-MKT-004；BRB-R2；BRB-E2 |
| MKT-F02 | 条目详情与证据核对 | 业务用户、审批人、审计员 | P02 | listingId、固定 revision | 固定版本证据、能力标识、风险、数据范围、修订历史 | 展示可回查真实对象；stale/UNKNOWN 明示；敏感证据需授权 | REQ-MKT-005；BRB-R2；BRB-E1 |
| MKT-F03 | 上架来源选择与资格校验 | 发布方 | P05 | 岗位包/Release/Evaluation 候选 | 合格候选列表；不可选原因 | 仅冻结、闭包闭合、评估合格且新鲜 | REQ-MKT-001；BRB-R1；BRB-E1 |
| MKT-F04 | 上架元数据编辑与草稿修订 | 发布方 | P05、P04 | 标题、说明、场景、输入输出、owner、支持、许可来源、风险、数据范围、截图引用、版本说明 | Listing + Revision（DRAFT） | 必填齐全才可提交；已发布内容不可原地改，只能新修订 | REQ-MKT-002；BRB-R3 |
| MKT-F05 | 提交上架审核 | 发布方 | P05、P04 | revisionNo、完整性检查 | Revision=IN_REVIEW，创建 SEC 审核待办 | revision CAS；职责分离（提交人≠审核人） | REQ-MKT-003；BRB-R1 |
| MKT-F06 | 上架审核队列与决策 | 审核方 | P06、P07 | approvalId/listingId、decision、reasonCode、备注 | 通过→PUBLISHED；驳回→REJECTED | 非发布方；提交后不可变；并发决策 409 | REQ-MKT-003；BRB-R1 |
| MKT-F07 | 获取/升级申请（幂等） | 业务用户、租户管理员 | P03、P08 | intent、revision、目标实例、数据范围、用途、幂等键 | AcquisitionRequest + SEC 安装审批 | 绑定固定 revision/digest/payloadHash；同键异载荷 409 | REQ-MKT-007；BRB-E3 |
| MKT-F08 | 市场审批（SEC 复用） | 审批人 | P10、P11 | approvalId、decision、reason | 申请 APPROVED/REJECTED；参数变化使旧审批失效 | 职责分离、时效、nonce 原子消费 | REQ-MKT-007/008；BRB-E4 |
| MKT-F09 | 安装受理与快照 | 系统/业务用户触发 | P09、P13 | requestId、approvalId | InstallSnapshot + Release 调用记录 | 无合格 Release/兼容实例不部署；受理≠ready | REQ-MKT-008；BRB-R5；BRB-E5 |
| MKT-F10 | Assignment ready 投影与对账 | 业务用户、运维 | P12、P13 | snapshotId、assignmentId | Desired/Observed/ready 只读投影；UNKNOWN 对账 | 只认真实 Observed；UNKNOWN 不显示成功 | REQ-MKT-008/009；BRB-R5；BRB-E6 |
| MKT-F11 | 升级流程 | 发布方、业务用户、审批人 | P05/P02/P03/P13 | 新来源、新修订、intent=UPGRADE、sourceSnapshotId | 新审批、新快照；旧安装不变 | 禁止 latest/静默升级；新版本新审批 | REQ-MKT-006；BRB-R4 |
| MKT-F12 | 撤权 | 授权管理员（建议） | P02、P13 | grantId、原因 | 后续 DENY；历史保留 | 撤权只影响后续；缓存失效不替代 PEP | REQ-MKT-009；BRB-R6；BRB-E7 |
| MKT-F13 | 下架 | 发布方、审核方 | P04、P02 | listingId、原因 | Listing=UNLISTED；目录隐藏 | 历史安装/运行/审计保留；直链统一 404 | REQ-MKT-003；BRB-E8 |
| MKT-F14 | 市场审计与导出再授权 | 审计员 | P14 | 时间、事件类型、actor、条目、requestId/traceId、导出范围 | 审计列表 + 详情 + 导出任务 | 全链事件；导出再次授权并记录 | REQ-MKT-010；BRB-R7 |
| MKT-F15 | 权限与能力投影 | 全部 | 全局 | 当前身份/租户/目标对象 | 可见/可申请/可安装/可执行 + 禁用原因 | 四类能力独立；拒绝不泄露存在性 | REQ-MKT-009；BRB-R6 |
| MKT-F16 | 统一状态与错误表达 | 全部 | 全部 | 请求结果、错误码、requestId | 加载/空/错误/无权限/冲突/stale/UNKNOWN 一致表现 | 错误不伪装为空；成功以业务事实为准 | REQ-UI-002/003/006 |

> 页面/功能是“产品能力”，不是实施切分；技术实现将由 Architect 在阶段三定义服务、数据与 API。

## 2. 业务规则（来源 BRB，细化为界面可判定规则）

### 2.1 上架资格与内容

| 产品规则 | 内容 | 界面判定点 | 追溯 |
|---|---|---|---|
| PR-01 | 上架来源只能选择 `frozen=true` 且 `dependencyClosureComplete=true` 的 RolePackage/Release | P05 来源列表只展示合格项；不合格项显示禁用与原因 | BRB-R1/REQ-MKT-001 |
| PR-02 | 评估必须 `PASSED` 且 `evaluationFreshness=CURRENT`；样本不足按不合格处理 | 来源不可选；提交返回 `MKT_SOURCE_EVAL_STALE`/`MKT_SOURCE_EVAL_INSUFFICIENT` | BRB-R1/E1 |
| PR-03 | 展示元数据只存 ListingRevision；页面不允许上传/编辑产物、评估、证据原文 | P05 无资产上传控件；digest 字段只读 | BRB-R2/REQ-MKT-002 |
| PR-04 | 必填元数据缺失时不可提交；保存草稿允许不完整，但 P04 标记“待补全” | P05 字段级校验 + 底部完整性清单 | BRB-R3/REQ-MKT-002 |
| PR-05 | 已发布内容只能通过新 Revision 修改；历史修订只读且可查 | P04/P05 “创建新修订”；P02 修订历史只读 | BRB-R3/REQ-MKT-002 |
| PR-06 | 可见范围一期固定为“本租户内部”，不提供公开/跨租户选项 | P05 可见范围只读展示 | BRB-D2/REQ-MKT-004 |

### 2.2 审核与生命周期

| 产品规则 | 内容 | 界面判定点 | 追溯 |
|---|---|---|---|
| PR-07 | 只有 Marketplace 审核方可通过/驳回；发布方（及同一主体）不得审核自己的上架 | P07 决策区按身份禁用并说明；提交自审返回 403 | BRB-R1/REQ-MKT-003 |
| PR-08 | Revision 提交审核后不可变；审核期间修改必须撤回/新修订 | P05 编辑按钮在 IN_REVIEW 禁用 | BRB-R3 |
| PR-09 | 审核通过后 Listing=PUBLISHED；下架才影响目录可见性 | P04/P07 状态标签 | REQ-MKT-003 |
| PR-10 | 下架不删除历史安装、运行、审计；重新上架需新修订/新流程 | P04 下架确认弹窗列影响范围 | BRB-E8/REQ-MKT-003 |

### 2.3 发现、详情与能力

| 产品规则 | 内容 | 界面判定点 | 追溯 |
|---|---|---|---|
| PR-11 | 目录查询强制租户范围；无权限条目与不存在条目表现一致 | 统一 404 页；列表/计数/分页排除 | BRB-E2/REQ-MKT-004 |
| PR-12 | 可见、可申请、可安装、可执行分别由能力投影返回；任一不满足都要显示原因 | P02 能力条 4 个独立状态 | BRB-R6/REQ-MKT-009 |
| PR-13 | 详情必须展示固定 revision、来源 ID、digest、评估状态/新鲜度、兼容性、数据范围、风险 | P02 证据区；缺失显示“未知/未提供”，不留空 | REQ-MKT-005 |
| PR-14 | 评估 stale、样本不足、兼容性 UNKNOWN 不得显示为“通过/安全/兼容” | P02 黄色/灰色状态 + 文本说明 | BRB-R1/REQ-MKT-005 |
| PR-15 | 敏感证据原文默认不可见；查看需授权并记录审计 | P02 “需授权查看” + 授权后揭示 | REQ-MKT-010/REQ-SEC-008 |

### 2.4 申请与审批

| 产品规则 | 内容 | 界面判定点 | 追溯 |
|---|---|---|---|
| PR-16 | 申请固定 revision 与 digest，提交后不可改为其他版本 | P03 revision 只读；服务端复算校验 | REQ-MKT-006/007 |
| PR-17 | 申请必须绑定申请人、租户、目标环境/实例、数据范围、用途、payloadHash | P03 表单必填；payloadHash 预览只读 | REQ-MKT-007 |
| PR-18 | 幂等：同键同载荷返回首个结果且不重复副作用；同键异载荷 409 | P03 提交按钮 single-flight；重复提交提示“已提交”；409 冲突面板 | BRB-E3/REQ-MKT-007 |
| PR-19 | 数据范围不得超过 Listing 声明范围与申请人授权范围；扩大范围必须重新审批 | P03 范围选项受限；P11 显示越界拒绝 | REQ-MKT-007/REQ-SEC-002 |
| PR-20 | 审批绑定 payloadHash/范围/目标/时效；任一变化旧审批失效 | P11 变更检测；P09 安装按钮禁用并提示 | BRB-E4/REQ-SEC-004 |
| PR-21 | 审批人不得审批本人申请（职责分离） | P11 决策禁用 + 原因 | REQ-MKT-007/REQ-SEC-004 |

### 2.5 安装、升级、撤权与审计

| 产品规则 | 内容 | 界面判定点 | 追溯 |
|---|---|---|---|
| PR-22 | 安装必须复用 PackageRelease/RuntimeAssignment；页面不提供直写节点产物 | P09/P13 展示 Release/Assignment 引用，无节点写控件 | REQ-MKT-008/BRB-R5 |
| PR-23 | 受理、审批、Desired、Observed、ready 分开展示；无权威回执显示 UNKNOWN，禁止重复盲重试 | P12/P13 双轨状态 + 对账入口 | BRB-R5/E6/REQ-MKT-008 |
| PR-24 | 撤权只影响后续动作，历史事实保留；导出审计再次授权并记录 | P02 撤权影响提示；P14 导出确认 | BRB-R6/R7/REQ-MKT-009/010 |

## 3. 边界与约束

### 3.1 一期范围边界

- **范围内**：§1 的 F01～F16；单租户；Listing/Revision/申请/快照四类 MKT 对象；复用 SEC/RBR/FLT/AST 治理链。
- **范围外**：跨租户共享（二期，H-SEC-02 参数未决）、公开市场、计费分账、评论评价、任意代码上传、第二套资产/Secret 存储、静默升级、安装即授权执行。
- **不新增资产权威**：Marketplace 不成为 RolePackage/Release/Evaluation 的权威；关闭来源数据缺失时 fail-closed（不展示“通过”，不允许申请）。

### 3.2 业务边界条件

| 条件 | 规则 |
|---|---|
| 来源评估在提交后变 stale | 审核详情提示；可按当前证据重新核对后决策；发布后详情显示 stale 并阻断新申请（PR-14） |
| Listing 已发布但无任何可见 grant | 仍按租户目录可见性策略展示；可申请能力由 PEP 决定（OQ-05） |
| 目标实例离线/不兼容 | 申请表单禁用该项；已提交申请在安装阶段返回 `MKT_TARGET_INCOMPATIBLE` |
| Assignment 长期 UNKNOWN | 显示最后观测时间与失败原因；超过租户策略时限转 FAILED（阈值由技术设计定义，前端不臆定） |
| 审批过期 | `apr` 状态 EXPIRED；申请可重新提交审批或取消 |
| 条目下架时存在进行中申请 | 已完成审批/安装按事实继续；新申请拒绝 `MKT_LISTING_UNLISTED` |
| 同一 revision 被并发提交 | revision CAS 冲突 409，提示刷新后重试 |
| 同一幂等键并发提交 | 只有一个产生副作用，另一个返回同首响应（PR-18） |

### 3.3 非功能相关产品约束

- 列表使用游标分页；筛选与搜索条件可回填 URL（便于分享与审计复现）。
- 页面文案必须用业务语言解释错误，同时展示 `requestId`/错误码便于排障（REQ-UI-006）。
- 危险操作（驳回、下架、撤权、审计导出）二次确认并说明影响范围（REQ-UI-003）。

## 4. 角色—功能权限矩阵

> 权限语义以 SEC PEP 为准；下表是“界面应期望的能力投影”，不是授权实现。`○`=可操作，`△`=按数据范围/对象授权，`—`=不可见或无入口。

| 功能 | 发布方 | 审核方 | 业务用户 | 审批人 | 审计员 | 授权管理员 |
|---|---|---|---|---|---|---|
| F01 目录发现 | △（本租户） | △ | △ | △ | △（审计视图） | △ |
| F02 详情 | △ | △ | △ | △ | △ | △ |
| F03 来源选择 | ○ | — | — | — | — | — |
| F04 元数据编辑 | ○（本人/本部门） | — | — | — | — | — |
| F05 提交审核 | ○ | — | — | — | — | — |
| F06 审核决策 | — | ○（非自审） | — | — | — | — |
| F07 申请 | — | — | ○ | — | — | — |
| F08 审批 | — | — | — | ○（非本人申请） | — | — |
| F09 安装受理 | — | — | ○（触发） | — | — | — |
| F10 ready 投影 | △ | △ | △ | △ | △ | △ |
| F11 升级 | ○（发布方） | — | ○（发起） | ○（审批） | — | — |
| F12 撤权 | — | — | — | — | — | ○（建议） |
| F13 下架 | ○（本人/本部门） | ○ | — | — | — | — |
| F14 审计查询 | — | △（本人范围） | — | — | ○ | — |
| F14 审计导出 | — | — | — | — | ○（再授权） | — |

## 5. 对象状态与页面可见动作

| 对象 | 状态 | 页面 | 可用动作 |
|---|---|---|---|
| Listing | DRAFT | P04/P05 | 编辑、提交审核、删除草稿（如策略允许） |
| Listing | IN_REVIEW | P04/P07 | 发布方只读；审核方决策 |
| Listing | PUBLISHED | P01/P02/P04 | 发现、申请、创建新修订、下架 |
| Listing | REJECTED | P04/P05 | 查看驳回原因、创建新修订重提 |
| Listing | UNLISTED | P04 | 只读、查看历史（按权限） |
| Revision | DRAFT / IN_REVIEW / PUBLISHED / REJECTED / SUPERSEDED | P04/P05/P07/P02 | 草稿可编辑；其余只读 |
| AcquisitionRequest | PENDING_APPROVAL / APPROVED / REJECTED / EXPIRED / INVALIDATED / INSTALLING / DEPLOYED / READY / UNKNOWN / FAILED / CANCELLED | P08/P09/P13 | 取消（未审批）、安装（已审批）、对账（UNKNOWN） |
| InstallSnapshot | CREATED / RELEASED / DEPLOYING / READY / UNKNOWN / DRIFT / FAILED | P13 | 刷新、对账、查看证据 |
| SEC ApprovalRequest | PENDING / APPROVED / REJECTED / EXPIRED / CONSUMED | P10/P11 | 决策（PENDING）、查看 |

## 6. 错误与原因码（界面使用）

> 错误码为产品层约定，最终以 SEC/服务实现为准；页面必须同时展示业务解释 + requestId，不得只显示代码。

| 错误码 | HTTP（建议） | 业务含义 | 展示位置与文案要点 |
|---|---|---|---|
| `MKT_SOURCE_NOT_ELIGIBLE` | 409 | 来源未冻结/闭包不闭合/越权 | P05 候选禁用；提交失败清单 |
| `MKT_SOURCE_EVAL_STALE` | 409 | 评估证据过期 | P05/P02 黄色提示“需重新评估” |
| `MKT_SOURCE_EVAL_INSUFFICIENT` | 409 | 样本不足无法判定 | P05/P02 灰色“样本不足” |
| `MKT_LISTING_NOT_FOUND` | 404 | 不存在或无权限（统一） | 统一 404，不区分原因 |
| `MKT_LISTING_UNLISTED` | 409/404 | 条目已下架 | 目录隐藏；直链 404 |
| `MKT_NOT_VISIBLE` | 404 | 不可发现 | 与不存在一致 |
| `MKT_NOT_REQUESTABLE` | 403 | 可见但不可申请 | P02/P03 按钮禁用 + 原因 |
| `MKT_GRANT_REVOKED` | 403 | 授权已撤销 | 申请/安装禁用 + 撤权事实 |
| `MKT_SELF_REVIEW_FORBIDDEN` | 403 | 职责分离 | P07 决策禁用 + 原因 |
| `MKT_SELF_APPROVE_FORBIDDEN` | 403 | 审批本人申请 | P11 决策禁用 + 原因 |
| `MKT_REVISION_CONFLICT` | 409 | 并发修订冲突 | 提示刷新后重试，不覆盖 |
| `MKT_REVISION_IMMUTABLE` | 409 | 已提交/发布修订被改 | 禁止编辑，提示创建新修订 |
| `MKT_REQUEST_CONFLICT` | 409 | 同键异载荷 | 冲突面板：原申请 vs 新参数 |
| `MKT_APPROVAL_EXPIRED` | 409 | 审批过期 | 需重新审批 |
| `MKT_APPROVAL_INVALIDATED` | 409 | 参数/范围变化使审批失效 | 安装禁用 + 重新审批 |
| `MKT_APPROVAL_REQUIRED_FOR_VERSION` | 409 | 新版本未获新审批 | 升级阻断提示 |
| `MKT_NO_DEPLOYABLE_RELEASE` | 409 | 无合格 Release | 安装失败原因 |
| `MKT_TARGET_INCOMPATIBLE` | 409 | 目标实例不兼容 | 申请/安装阻断 |
| `MKT_IDEMPOTENT_REPLAY` | 200 | 幂等重放（非错误） | 提示“已提交，显示原申请” |
| `MKT_INSTALL_UNKNOWN` | 200/202 | 无权威回执 | UNKNOWN 状态 + 对账入口 |
| `MKT_EXPORT_REAUTH_REQUIRED` | 403 | 导出未再授权 | P14 导出弹窗引导再授权 |

## 7. 追溯矩阵（REQ-MKT → 功能 → 页面 → 规则 → 状态/证据）

| 需求 | 功能 | 页面 | 规则 | 状态覆盖 | Demo 步 | 验收证据（设计阶段） |
|---|---|---|---|---|---|---|
| REQ-MKT-001 | F03/F04 | P05 | PR-01/02/03，BRB-R1，BRB-E1 | 加载/空/不可选/无权限/stale/错误 | 1 | 来源不可选与拒绝原因（原型 S-07/S-04） |
| REQ-MKT-002 | F04/F05 | P04/P05 | PR-03/04/05，BRB-R2/R3 | 正常/校验错误/冲突/stale | 1/2/8 | 必填清单、修订历史、只读 digest |
| REQ-MKT-003 | F05/F06/F13 | P04/P06/P07 | PR-07/08/09/10，BRB-R3 | 正常/空/无权限/冲突/404 | 2/10 | 职责分离、非法流转阻断、下架确认 |
| REQ-MKT-004 | F01/F02 | P01/P02 | PR-11/13，BRB-E2 | 空/加载/错误/无权限/404/stale/UNKNOWN | 3/4 | 防枚举、计数、筛选状态 |
| REQ-MKT-005 | F02 | P02 | PR-12/13/14/15 | 正常/加载/错误/stale/UNKNOWN/无权限 | 4 | 固定版本/digest/证据/风险展示 |
| REQ-MKT-006 | F11/F07 | P02/P03/P13 | PR-16，BRB-R4 | 正常/冲突/禁用 | 8 | 无 latest、升级需新审批 |
| REQ-MKT-007 | F07/F08 | P03/P10/P11 | PR-16/17/18/19/20/21 | 正常/校验错误/冲突/无权限/stale | 5/6 | 幂等、409、审批失效 |
| REQ-MKT-008 | F09/F10 | P09/P12/P13 | PR-22/23，BRB-R5 | 正常/UNKNOWN/错误/冲突 | 7 | 双轨状态、UNKNOWN 不伪 ready |
| REQ-MKT-009 | F10/F12/F15 | P02/P12/P13 | PR-12/14/24，BRB-R6 | 正常/无权限/DENY/撤权 | 9 | 四能力分离、撤权后 DENY |
| REQ-MKT-010 | F14 | P14 | PR-15/24，BRB-R7 | 正常/空/加载/错误/无权限/再授权 | 全链 | 审计串链、导出再授权 |
| REQ-UI-001/002/003/006 | F16 + 全部 | 全部 | §2 全部 | 8 类状态 | 全链 | [ui-state-matrix](./ui-state-matrix.md) |
| REQ-SEC-002/004/008 | F08/F12/F15 | P02/P11/P14 | PR-19/20/21/24 | 无权限/DENY/冲突 | 6/9 | 权限矩阵、职责分离 |
| REQ-RBR-002/005/006/007 | F03/F11 | P05/P13 | PR-01/02/16 | stale/UNKNOWN | 1/8 | 来源资格、评估绑定 |
| REQ-FLT-003/004/005 | F09/F10 | P12/P13 | PR-22/23 | UNKNOWN/drift/错误 | 7 | Desired/Observed/ready 分离 |

> 完整页面—数据—API 映射见 [design-handoff](./design-handoff.md)；逐状态细节见 [ui-state-matrix](./ui-state-matrix.md)。

## 8. 2026-11-11 产品定位调整：Session / Event 双模式功能增补

> 详见 [product-mode-integration](./product-mode-integration.md)。本节新增功能覆盖 DSH 消费面与两类任务模式；与上文冲突时以本节为准。

| ID | 功能 | 使用角色 | 端/页面 | 关键规则 | 需求追溯 |
|---|---|---|---|---|---|
| MKT-F17 | DSH 企业 Agent 市场（注册资源门禁 + 目录/详情摘要） | 业务用户 | DSH D01 | 仅已注册且合规的 DSH 资源可拉取清单；未注册资源不返回任何条目；目录按租户/组织岗位/授权过滤 | REQ-MKT-004；M-03 |
| MKT-F18 | 会话使用权申请（UsageGrant） | 业务用户、审批人 | DSH D01/D02 + 后台 P15 | 主体=组织岗位；能力/Tool/上下文/数据范围可裁剪（只减不增）；长期有效；审批 kind=`market-agent-grant` | REQ-MKT-007/009；M-02/M-05 |
| MKT-F19 | DSH 启动会话任务 | 业务用户 | DSH D02/D03 | 需 Grant ACTIVE + 池级可用 + 已注册资源；轻量任务信息后创建 Task(mode=SESSION) + Session；PEP 逐工具校验 | REQ-MKT-008；M-03 |
| MKT-F20 | 自动化订阅申请（AutomationSubscription） | 业务负责人、审批人 | 后台 P16 | 触发/模板/池标签/并发配额/输出/失败/复核策略；审批 kind=`market-automation-subscribe` | REQ-MKT-007/008；M-04/M-05 |
| MKT-F21 | 事件任务运行与高风险复核 | 系统、复核人、运维 | 后台 P18/P19 + DSH D05 | 触发器→Task(mode=EVENT)→调度；高风险进入 `AWAITING_REVIEW`，PDP 判定、PEP 阻断；复核通过才生效 | REQ-MKT-008/010；M-06 |
| MKT-F22 | 执行池与调度策略 | 平台运维 | 后台 P17 | 池/标签绑定、兼容矩阵、负载/优先级/并发、容量与排队；不绑定单客户端 | REQ-FLT-003/004；M-04 |
| MKT-F23 | 撤权/停用即时终止 | 授权管理员、订阅负责人、SEC | 后台 P15/P16 + DSH | 新任务拒绝；运行中任务立即终止（安全点结束、partial 标记、已完成事实不改写）；审计 | REQ-MKT-009；M-07 |
| MKT-F24 | 授权/订阅/池/复核管理视图 | 管理员、审计员 | P15～P19 | 能力裁剪、状态、有效期、执行环境约束、审计下钻 | REQ-MKT-010；M-02～M-06 |

## 9. 新增业务规则（PR-25～PR-33）

| 规则 | 内容 | 追溯 |
|---|---|---|
| PR-25 | Session 授权主体必须是组织岗位；人员通过岗位归属继承；离岗/岗位失效即失去访问 | M-02；REQ-SEC-001 |
| PR-26 | 授权能力必须为 RolePackage 声明范围的子集，可减少不可增加；审批绑定裁剪后 manifest digest；运行期逐工具调用校验 | M-02；REQ-SEC-002 |
| PR-27 | Session 不产生 per-user 安装；必须有池级部署/可用性证据与 Release 验签；DSH 资源必须已注册 | M-03；REQ-MKT-008 |
| PR-28 | 只有已注册且合规的 DSH 资源可拉取企业 Agent 市场清单；未注册资源不返回条目、不泄露目录 | M-03；REQ-SEC-003 |
| PR-29 | Event 订阅绑定执行池/标签，不绑定单客户端；按负载/兼容/优先级调度；无容量按策略排队并告警，禁止静默丢弃 | M-04；REQ-FLT-003/004 |
| PR-30 | 审批 kind 分离：`market-listing-review` / `market-agent-grant` / `market-automation-subscribe`；职责分离、时效、nonce 复用 SEC | M-05；REQ-SEC-004 |
| PR-31 | 高风险自动化由 PDP 判定、PEP 阻断；未复核通过不得产生外部副作用；复核/驳回/超时均审计 | M-06；REQ-SEC-004/008 |
| PR-32 | 撤权/停用后运行中任务立即终止：拒绝新工具调用、安全点结束、标记 partial、已完成事实不改写；外部副作用补偿按策略 | M-07；REQ-MKT-009 |
| PR-33 | Session/Event 均固定岗位版本；新版本需新授权/新订阅或新审批，禁止静默替换 | REQ-MKT-006 |

## 10. 审批 kind 与职责分离

| kind | 对象 | 审批要点 | 职责分离/守卫 |
|---|---|---|---|
| `market-listing-review` | ListingRevision | 元数据、证据、可见范围、风险、能力上限 | 发布方不得审核本人上架 |
| `market-agent-grant` | UsageGrant | 组织岗位、能力裁剪子集、数据范围、执行环境约束、长期有效性 | 申请人/审批人分离；能力越界拒绝 |
| `market-automation-subscribe` | AutomationSubscription | 触发器、任务模板、池/标签、并发配额、输出、失败/复核策略、数据范围 | 申请人与审批人分离；高风险必须配置复核；池/租户越权拒绝 |
| `market-install`（退役） | — | 由上述两类取代；历史数据迁移见 OQ-31 | 不再新建 |

## 11. 新增错误码（DSH/双模式）

| 错误码 | 含义 | 展示 |
|---|---|---|
| `MKT_DSH_RESOURCE_UNREGISTERED` | DSH 资源未注册/不合规 | DSH 显示“设备未注册，无法访问企业 Agent 市场”，不返回条目 |
| `MKT_GRANT_NOT_ACTIVE` | 授权未生效/已撤销/岗位失效 | 我的岗位不可用；启动任务禁用 + 原因 |
| `MKT_GRANT_CAPABILITY_EXCEEDED` | 请求能力超出授权子集 | 工具调用 DENY；审批表单拦截 |
| `MKT_NO_EXECUTION_ENVIRONMENT` | 无可用池/已注册资源 | 显示不可用，不伪造 ready |
| `MKT_SUBSCRIPTION_INACTIVE` | 订阅停用/过期 | 新任务拒绝；历史可查 |
| `MKT_POOL_NO_CAPACITY` | 池无容量 | 排队并告警；不静默丢弃 |
| `MKT_AUTOMATION_REVIEW_REQUIRED` | 高风险待复核 | TaskRun=AWAITING_REVIEW；结果不生效 |
| `MKT_TASK_TERMINATED` | 撤权/停用导致终止 | 显示“已终止/partial”，历史保留 |
| `MKT_INSTALL_DEPRECATED` | 使用已退役 market-install | 引导到 grant/subscribe |

## 12. 权限矩阵增补（DSH + 双模式）

| 能力 | 业务用户 | 审批人 | 运维 | 复核人 | 授权管理员 | 审计员 |
|---|---|---|---|---|---|---|
| DSH 市场浏览（注册资源） | ○（按组织岗位可见） | △ | △ | △ | △ | △ |
| 会话授权申请 | ○（本人岗位） | — | — | — | △ | — |
| 会话授权审批 | — | ○ | — | — | — | — |
| DSH 启动会话任务 | ○（Grant ACTIVE） | — | — | — | — | — |
| 自动化订阅申请/停用 | △（业务负责人） | — | △ | — | △ | — |
| 自动化订阅审批 | — | ○ | — | — | — | — |
| 执行池/调度策略 | — | — | ○ | — | — | — |
| 高风险结果复核 | — | △ | — | ○ | — | — |
| 撤权/即时终止 | — | — | △ | — | ○ | —（只读审计） |

> `○` 可操作，`△` 按数据范围/对象授权，`—` 无入口。真实授权以 SEC PEP 为准。

## 13. 会话资源下发/装载功能增补（Product Designer 提议，待 Human 确认）

> 详细流程与字段见 [session-resource-delivery](./session-resource-delivery.md)。

| ID | 功能 | 使用角色 | 页面/端 | 关键规则 |
|---|---|---|---|---|
| MKT-F25 | 创建会话（Session Create） | 业务用户 | DSH D03 / 后台监控 | 提交身份/租户/roleId/资源证明/会话参数；幂等；客户端不得指定任意版本 |
| MKT-F26 | 版本解析 | 系统 | 后台/DSH | **Grant 固定版本优先**；否则租户/池发布策略；禁止 latest；返回解析理由 |
| MKT-F27 | 类型化依赖解析 | 系统 | 后台 | Role/Skill/Tool/KB/Policy/Model/Memory/Runtime 分别解析；强制/可选；闭包/兼容/可用性 |
| MKT-F28 | 权限计算与 Session Manifest | 系统 | 后台/DSH | 有效能力子集、数据范围、ToolGrant 策略；Manifest 签名、租约、nonce、无 secret |
| MKT-F29 | 资源装载与 Ready 证据 | DSH | DSH D03 | 逐类型装载；签名 Ready 证据；强制项缺失不 Ready；EAAGP 校验后激活 Lease |
| MKT-F30 | Tool Gateway/本地执行分流 | 系统、DSH | DSH/后台 | GATEWAY/LOCAL/CONNECTOR；本地工具 ToolGrant + 本地 PEP + 证据回传 |
| MKT-F31 | 装载失败/降级/终止 | 系统、运维 | DSH/后台 | 强制项 fail-closed；可选降级显式记录；撤销/停用立即终止 |

## 14. 新增规则（PR-34～PR-44）

| 规则 | 内容 |
|---|---|
| PR-34 | 会话默认使用 Grant 固定版本；客户端不得指定任意未发布版本；禁止 latest |
| PR-35 | 资源按类型交付，禁止整包 ZIP；ReleaseManifest 只做索引，SessionManifest 做会话裁剪 |
| PR-36 | Tool/Policy/Runtime 缺失必须 fail-closed；强制/可选清单以 OQ-36 最终确认为准 |
| PR-37 | 所有资源版本以 digest 固定；会话内不得切换版本；缺失不得回退旧版本 |
| PR-38 | Manifest/Preset/Skill 不得含明文凭证；KB/Model 通过 secret broker + 短期 token |
| PR-39 | Tool 统一在 Gateway 注册与授权；执行模式 GATEWAY/LOCAL/CONNECTOR；本地执行必须本地 PEP |
| PR-40 | Ready 必须提供签名/可验证装载证据；EAAGP 校验通过后才激活 Lease |
| PR-41 | 本地工具必须绑定参数约束与数据外发策略；高风险逐次审批/仅受管设备 |
| PR-42 | 装载证据与 ToolGrant/本地执行记录必须审计；敏感参数只回传哈希（默认） |
| PR-43 | 装载失败不得部分启动后补装；可选资源降级必须显式展示并记录 |
| PR-44 | 撤销/停用使 Lease 失效并立即终止；离线到期 fail-closed |

## 15. 新增错误码（资源装载）

| 错误码 | 含义 |
|---|---|
| `MKT_SESSION_VERSION_UNRESOLVED` | 无法解析 Grant 固定版本/发布策略 |
| `MKT_RELEASE_MANIFEST_INVALID` | ReleaseManifest 签名/摘要/条目无效 |
| `MKT_RESOURCE_MISSING` | 强制资源缺失（Skill/Tool/Policy/Runtime 等） |
| `MKT_RESOURCE_DIGEST_MISMATCH` | 资源 digest 不符 |
| `MKT_TOOL_EXECUTOR_UNAVAILABLE` | 本地执行器缺失/版本不兼容 |
| `MKT_TOOL_GRANT_INVALID` | ToolGrant 过期/越权/参数越界 |
| `MKT_KB_CONNECTOR_UNAVAILABLE` | 知识库连接失败（强制时阻断） |
| `MKT_MODEL_PROFILE_UNAVAILABLE` | 模型配置/端点不可用 |
| `MKT_MEMORY_CONSENT_REQUIRED` | 未获得记忆使用同意 |
| `MKT_SESSION_LOAD_TIMEOUT` | 装载超时 |
| `MKT_READY_EVIDENCE_INVALID` | Ready 证据校验失败 |
| `MKT_SESSION_TERMINATED` | 租约失效/终止 |
