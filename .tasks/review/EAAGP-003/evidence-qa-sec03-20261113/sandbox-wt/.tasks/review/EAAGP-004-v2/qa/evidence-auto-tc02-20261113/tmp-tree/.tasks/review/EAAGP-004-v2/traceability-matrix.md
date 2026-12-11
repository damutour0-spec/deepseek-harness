# Traceability Matrix — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：DRAFT（待 Human 评审点一/三）
- 用途：证明每条需求/规则/异常都有页面、交互、状态与 Demo 落点，可在阶段四联合校验与阶段六验收中逐条复查。
- 编号约定：`BRB-Rn` = BRB §7 第 n 条；`BRB-En` = BRB §8 异常表第 n 行；`BRB-An` = BRB §9 第 n 条；`BRB-Dn` = BRB §2 决策。
- 页面见 [IA](./information-architecture.md)，功能见 [Functional Spec](./functional-spec.md)，状态见 [UI State Matrix](./ui-state-matrix.md)，API 见 [Design Handoff](./design-handoff.md)。

## 1. REQ-MKT-001～010 主矩阵

| 需求 | 目标要求（摘要） | BRB 规则/异常 | 功能 | 页面 | UI 落点 | API（建议） | 状态覆盖 | Demo 步 | 验证方式（设计阶段） |
|---|---|---|---|---|---|---|---|---|---|
| REQ-MKT-001 | 上架来源绑定可治理岗位包与精确版本；不满足条件不能上架 | BRB-R1、BRB-E1、BRB-D1 | F03/F04 | P05 | 来源候选表、不可选原因、提交二次校验 | MKT-API-04/05 | S-L/S-E/S-D/S-X/S-S | 1 | 原型：不合格来源禁用 + 原因；自检 1 |
| REQ-MKT-002 | 上架内容完整；缺失不能发布；已发布修改生成新 Revision | BRB-R2、BRB-R3 | F04/F05 | P04/P05/P02 | 必填校验、完整性清单、修订历史、只读 digest | MKT-API-05/06/07 | S-N/S-E/S-X/S-C | 1/2/8 | 原型：必填校验、修订列表；自检 1/2 |
| REQ-MKT-003 | 明确生命周期与职责分离；非法流转拒绝；下架不删历史 | BRB-R3、BRB-E8 | F05/F06/F13 | P04/P06/P07/P02 | 状态筛选、职责分离禁用、下架确认 | MKT-API-07/08/09/18 | S-N/S-E/S-D/S-C/S-404 | 2/10 | 原型：切发布方看决策禁用；下架→404、历史保留；自检 2/10 |
| REQ-MKT-004 | 目录检索；只看到有权条目；筛选/空/失败/无权限真实；不泄露隐藏详情 | BRB-R2、BRB-E2 | F01/F02 | P01/P02 | 筛选、计数、空/错误/403/统一 404 | MKT-API-01/02 | S-N/S-E/S-L/S-X/S-D/S-404/S-U | 3 | 原型：筛选、空状态、404；自检 3 |
| REQ-MKT-005 | 详情展示固定版本/digest/依赖/兼容/评估证据/权限与数据风险；不伪装安全 | BRB-R2、BRB-E1 | F02 | P02 | 证据卡、能力条、风险/数据范围、stale/未知 | MKT-API-02/03 | S-N/S-L/S-X/S-D/S-S/S-U | 4 | 原型：证据区、stale 截图；自检 3/4 |
| REQ-MKT-006 | 固定不可变来源；新版本需新评估/审批/决策；禁止 latest 静默替换 | BRB-R4、BRB-D1 | F07/F11 | P02/P03/P13 | 版本只读、无自动升级开关、升级需新申请 | MKT-API-10/12/16 | S-N/S-C/S-D | 8 | 原型：版本绑定、升级路径；自检 5/7 |
| REQ-MKT-007 | 申请绑定申请人/租户/版本/目标/范围/用途/payloadHash；幂等；参数变化旧审批失效 | BRB-E3、BRB-E4 | F07/F08 | P03/P10/P11 | 固定绑定、幂等提示、409 面板、失效横幅 | MKT-API-10/11/12 | S-N/S-L/S-X/S-D/S-C/S-S/S-U | 5/6 | 原型：重复提交、冲突、自审禁用；自检 5/6 |
| REQ-MKT-008 | 安装复用 Release/Assignment；无合格 Release/兼容实例不能部署；受理与 ready 分开 | BRB-R5、BRB-E5、BRB-E6 | F09/F10 | P09/P12/P13 | 双轨状态、UNKNOWN、对账、兼容性禁用 | MKT-API-14/15/16 | S-N/S-E/S-X/S-D/S-C/S-U | 7 | 原型：UNKNOWN/ready 截图；自检 7 |
| REQ-MKT-009 | 可见/可申请/可安装/可执行不同权限；撤权影响后续不改历史 | BRB-R6、BRB-E7 | F10/F12/F15 | P02/P12/P13 | 四能力条、撤权确认、DENY 原因 | MKT-API-16/17 | S-N/S-D/S-C/S-U | 9 | 原型：能力分离、撤权后禁用；自检 9 |
| REQ-MKT-010 | 全链审计；导出再授权并记录 | BRB-R7、BRB-D3 | F14 | P14 | 审计筛选、详情、导出再授权 | MKT-API-19/20 | S-N/S-E/S-L/S-X/S-D/S-C/S-S/S-U | 全链 | 原型：审计页、导出弹窗；自检 6/9 |

## 2. BRB 异常 → 页面/状态 → 原型验证

| 异常 | 期望行为 | 页面 | 状态矩阵 | 原型操作 | 结果 |
|---|---|---|---|---|---|
| BRB-E1 来源未冻结/闭包/评估 stale | 拒绝上架并给原因 | P05/P02 | S-S/S-D/S-X | 编辑器选 `rel_stale`/`rel_open` 或切 stale | 禁用 + 原因；提交不产生 Listing |
| BRB-E2 隐藏条目直接访问 | 统一 404，计数/分页不含 | P02/P01 | S-404/S-E | “模拟外部链接访问”/直链 | 统一 404 |
| BRB-E3 同键异载荷 | 409，不产生第二次副作用 | P03 | S-C | 改数据范围后再次提交 | 409 面板；申请数不变 |
| BRB-E4 审批过期/参数变化 | 旧审批失效，需新审批 | P11/P09 | S-C/S-S | 审批页冲突状态 / 修改申请 | 失效横幅；安装禁用 |
| BRB-E5 无合格 Release/兼容实例 | 拒绝部署 | P03/P09 | S-C/S-D | 选择不兼容实例 / 安装失败态 | 目标禁用或错误码 |
| BRB-E6 安装后未 ready | 显示处理中/UNKNOWN，不伪造 ready | P12/P13 | S-U | 开始安装后观察；演示回执前 | UNKNOWN，无绿色 ready |
| BRB-E7 撤权后 | 后续 DENY；历史按权限可查 | P02/P09/P13 | S-D/S-C | 管理员撤权 → 业务用户申请 | 申请禁用；历史保留 |
| BRB-E8 下架后 | 目录隐藏；历史保留 | P01/P04/P02 | S-404/S-N | 下架 → 目录/直链/历史安装 | 隐藏 + 404 + 历史可查 |

## 3. BRB §9 验收目标

| BRB 验收 | 设计证据 | 备注 |
|---|---|---|
| BRB-A1 每步可独立走查 + 反例 | [business-flow](./business-flow.md) §3/§5（DEMO-01～12）、[interactive-prototype](./interactive-prototype.md) §3.2 | 原型可逐步跳转；反例含自审、来源不合格、幂等/409、UNKNOWN、撤权、下架 |
| BRB-A2 可回查真实治理对象 | [design-handoff](./design-handoff.md) §2；每页证据区显示 ID+digest | 设计层完成；真实回查需实施后 E1～E3 |
| BRB-A3 越权/并发/撤权/下架/UNKNOWN 有明确表现 | [ui-state-matrix](./ui-state-matrix.md) | 8 类状态 + 404/部分降级 |
| BRB-A4 不伪造 ready、不用静态卡片冒充 | 原型可交互；ready 仅由演示回执触发并标注；[interactive-prototype](./interactive-prototype.md) §5 | 自检 12/12 PASS；真实后端 NOT RUN |
| BRB-A5 证据分级、未执行标 NOT RUN | [deliverable-index](./deliverable-index.md) §4 | 本阶段仅设计交付，不产生运行证据 |

## 4. 其他需求域映射

| 需求 | 关联点 | 本设计落点 |
|---|---|---|
| REQ-UI-001 | 工作区/导航/信息架构 | IA §1～§4；新增「Agent 市场」组与 7 个二级入口 |
| REQ-UI-002 | 加载/空/失败/无权限/降级/异步中 | UI State Matrix 全矩阵；每个页面 8 状态 |
| REQ-UI-003 | 防重复、统一筛选/游标/刷新、危险操作影响范围 | Interaction Spec IX-02/05；P03 幂等、P04/P02 下架/撤权确认 |
| REQ-UI-004 | 精确版本/依赖/digest/评估审批/Desired/Observed/回执/时间线 | P02 证据区、P09 时间线、P13 双轨状态 |
| REQ-UI-006 | 状态/错误/指标/门禁可访问可解释 | 状态三重编码、错误码+requestId、UNKNOWN 解释 |
| REQ-UI-007 | 正式页面接真实后端与权限 | 本阶段为原型；design-handoff §4 列出复用与缺口；实施需 E1～E3 |
| REQ-SEC-002 | 授权组合/跨租户默认拒绝 | 能力投影、目标实例同租户、统一 404 |
| REQ-SEC-004 | 审批绑定 payload/范围/时效/nonce；参数变化失效 | P03/P11、PR-20、S-C/S-S |
| REQ-SEC-008 | 审计覆盖与导出再授权 | P14、PR-15/24 |
| REQ-RBR-002 | 岗位包固定版本/闭包 | P05 来源资格、P02 证据 |
| REQ-RBR-005 | 评估绑定 artifact/digest/gate | P02 评估证据、P05 来源候选 |
| REQ-RBR-006 | 审批固定产物/评估/范围/风险 | P11 固定事实、PR-20 |
| REQ-RBR-007 | Release 状态机 | P13 业务轨道（Release 交付） |
| REQ-FLT-003 | Assignment 固定岗位/Release/策略 | P12/P13 双轨 |
| REQ-FLT-004 | Desired/Observed 与 ready 语义 | P13 ready 判定、UNKNOWN |
| REQ-FLT-005 | 节点验签/幂等/旧版本保留 | P13 证据（不在界面展开，技术域负责） |

## 5. 页面覆盖检查（14 页 × 8 状态）

| 页面 | N | E | L | X | D | C | S | U |
|---|---|---|---|---|---|---|---|---|
| P01 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P02 | ✓ | ✓(404) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P03 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P04 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P05 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P06 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P07 | ✓ | ✓(404) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P08 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P09 | ✓ | ✓(404) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P10 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P11 | ✓ | ✓(404) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| P12 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | N/A | ✓ |
| P13 | ✓ | ✓(404) | ✓ | ✓ | ✓ | ✓ | N/A | ✓ |
| P14 | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

> P12/P13 的 `S-S` 不适用：安装事实不存在“评估过期”语义；心跳过期/无回执归入 `S-U`（见 [ui-state-matrix](./ui-state-matrix.md) §3.7）。

## 6. 功能覆盖检查

| 功能 | 页面 | 交互规格 | 状态 | 原型 | Demo |
|---|---|---|---|---|---|
| MKT-F01 发现 | P01 | §3 | 8 状态 | 可运行 | 3 |
| MKT-F02 详情 | P02 | §4 | 8 状态 | 可运行 | 4 |
| MKT-F03 来源选择 | P05 | §5 | 资格/禁用 | 可运行 | 1 |
| MKT-F04 元数据/修订 | P04/P05 | §5 | 校验/冲突 | 可运行 | 1/8 |
| MKT-F05 提交审核 | P05 | §5 | 冲突/权限 | 可运行 | 1 |
| MKT-F06 审核 | P06/P07 | §6 | 8 状态 | 可运行 | 2 |
| MKT-F07 申请 | P03/P08 | §7 | 幂等/冲突 | 可运行 | 5 |
| MKT-F08 审批 | P10/P11 | §9 | 8 状态 | 可运行 | 6 |
| MKT-F09 安装受理 | P09/P13 | §8/§10 | UNKNOWN | 可运行 | 7 |
| MKT-F10 ready 投影/对账 | P12/P13 | §10 | UNKNOWN | 可运行 | 7 |
| MKT-F11 升级 | P05/P02/P03/P13 | §5/§8/§10 | 冲突/失效 | 可运行 | 8 |
| MKT-F12 撤权 | P02/P13 | §4 | DENY/历史 | 可运行 | 9 |
| MKT-F13 下架 | P04/P02 | §4 | 404/历史 | 可运行 | 10 |
| MKT-F14 审计 | P14 | §11 | 8 状态 | 可运行 | 全链 |
| MKT-F15 能力投影 | 全局 | §2 | 权限 | 可运行 | 全链 |
| MKT-F16 状态/错误 | 全局 | §1 | 8 状态 | 可运行 | 全链 |

## 7. 未覆盖项与说明（NOT RUN）

| 项 | 状态 | 原因/下一步 |
|---|---|---|
| 真实后端联调、持久化、迁移 | NOT RUN | 阶段二只做设计；需 Task Order + 阶段六实施 |
| 真实 SEC PEP / 职责分离执行 | NOT RUN | 设计定义期望行为；需阶段三权限矩阵与阶段四校验 |
| 真实节点 ready / 心跳 / 对账 | NOT RUN | 原型演示回执明确标注；需 FLT 实机联调（E2/E3） |
| 多用户并发、幂等存储 | NOT RUN | 原型为单会话；需 E2 并发测试 |
| 真实 ShareGrant 撤权接口 | NOT RUN | C-04 未关闭（OQ-01） |
| 企业微信/企业 CA/生产部署 | NOT RUN | 不在本设计范围 |
| 移动端/窄屏完整适配 | NOT RUN | 原型桌面优先；阶段四按控制台响应式规范补 |
| Human 业务与体验评审 | PENDING | 本文件提交后由 Human 评审三个评审点 |

## 8. 2026-11-11 双模式调整追溯

> 依据 Human 决策 M-01～M-07；详见 [product-mode-integration](./product-mode-integration.md)。

| 决策 | 功能 | 页面 | 状态 | API（建议） | 验证方式 |
|---|---|---|---|---|---|
| M-01 两类都做 | F17～F24 | D01～D05、P15～P19 | S-REG/S-NOENV/S-QUEUE/S-AWAIT/S-TERM | §9.2 双模式 API | 双线 Demo（待原型更新） |
| M-02 能力裁剪/组织岗位/长期 | F18、F24、PR-25/26 | P15、D01/D02/D04 | S-GRANT-REVOKED | grants API | 裁剪越界拒绝；离岗失效；撤销即时终止 |
| M-03 无 per-user 安装 + DSH 门禁 | F17/F19、PR-27/28 | D01/D02/D03、P15 | S-REG/S-NOENV | DSH listings/tasks + resource gate | 未注册资源无目录；无环境不可启动 |
| M-04 池/标签绑定 | F20/F22、PR-29 | P16/P17/P18 | S-QUEUE | subscriptions/pools API | 池调度、无容量排队 |
| M-05 审批 kind 分开 | F18/F20/F24、PR-30 | P15/P16/P10/P11 | 冲突/失效 | approvals（3 kind） | 职责分离、参数变化失效 |
| M-06 高风险复核 | F21、PR-31 | P19、D05 | S-AWAIT | review-tasks API | 未复核不生效；复核审计 |
| M-07 立即终止 | F23、PR-32 | P15/P16/P18、D03/D05 | S-TERM | revoke/stop/terminate | 运行中任务终止、partial、历史保留 |

### 8.1 REQ-MKT 覆盖增补

| 需求 | 新增覆盖点 |
|---|---|
| REQ-MKT-004 | DSH 市场注册资源门禁、组织岗位可见范围 |
| REQ-MKT-005 | DSH 详情摘要与证据深链；能力上限展示 |
| REQ-MKT-006 | Session/Event 均固定版本；升级需新授权/订阅 |
| REQ-MKT-007 | 两类申请与三类审批 kind；能力裁剪/数据范围绑定 |
| REQ-MKT-008 | Session 池级可用性；Event 后台 Task→DSH 调度；复核与终止 |
| REQ-MKT-009 | Grant 撤销即时终止；能力子集运行期 PEP |
| REQ-MKT-010 | 授权/订阅/调度/复核/终止全链审计 |

### 8.2 未覆盖/Demo 待更新

- 原 10 步 Demo 只覆盖 Event/部署参考；Session 线、Event 触发/调度/复核/终止尚未进入原型。
- 原型/高保真/线框的 DSH 端与 P15～P19 待更新；本表不宣称已覆盖，状态见 [product-mode-integration](./product-mode-integration.md) §10。

## 9. 2026-11-11 会话资源下发/装载追溯

| 决策/需求 | 功能 | 页面/状态 | API/对象 | 验证方式 |
|---|---|---|---|---|
| Grant 固定版本 | F26、PR-34 | DSH D03a、S-MANIFEST-READY | SessionManifest.resolvedVersion | 版本解析理由；禁止 latest |
| 强制资源 fail-closed | F27/F29/F31、PR-36/43 | S-LOAD-FAILED | Ready 门禁、强制项清单 | Tool/Policy/Runtime 缺失不 Ready |
| 类型化交付 | F27/F28、PR-35 | 装载清单 | ReleaseManifest.entries.delivery | 无 ZIP；分类型状态 |
| Tool Gateway/本地执行 | F30、PR-39/41 | DSH 会话、P20 | ToolRegistry/ToolGrant/本地证据 | 本地执行器缺失失败；ToolGrant 越权 DENY |
| KB/Model 凭证 | F27/F29、PR-38 | 装载清单 | secretRef/短期 token | Manifest 无 secret；凭证不回显 |
| Ready 证据 | F29/F31、PR-40/42 | S-SESSION-READY | Ready 证据 schema | 签名/digest/PEP 校验 |
| 立即终止 | F31、PR-44 | S-TERM | SessionLease/Terminate | 撤销后终止与 partial |
| 能力裁剪 | F28、M-02 | S-MANIFEST-READY | Grant/SessionManifest.authorization | 装载只含子集；越界 DENY |

### 9.1 未覆盖（NOT RUN）

- SessionManifest/Ready/ToolGrant 的真实签名验签、防重放、时钟偏差：需阶段三实现与阶段六 E2/E3。
- 本地执行器/受管设备、KB connector、Model 端点、Memory 同意：需真实环境联调。
- 原型/高保真尚未覆盖装载页与管理端工具注册页。
