# Business Requirement Brief — EAAGP-004 Enterprise Agent Marketplace（EAAGP-HAS 重做 v2）

- 文档状态：DRAFT（阶段一：业务需求理解；待 Human 确认后交 Product Designer）
- 任务：EAAGP-004-v2（按 EAAGP-HAS 六阶段重做，替代旧 Architect 设计包）
- 需求域：MKT（REQ-MKT-001～010）
- 阶段一负责人：Manager Agent
- 下游：Product Designer Agent（阶段二：产品方案与 UI/UX 设计）
- 依据：[EAAGP-HAS 设计协作规范](../../../docs/collaboration/06-DESIGN-COLLABORATION.md)、[REQ-MKT 需求基线](../../../docs/requirements/REQ-MKT-enterprise-agent-marketplace.md)

## 1. 业务目标

建设企业内部的 Agent／数字岗位目录与受控分发入口：发布方展示经过治理的岗位能力；使用方在授权范围内发现、评估和申请获取；全程复用 EAAGP 已有的精确版本、评估、审批、Release、Assignment 和审计链。

Marketplace 是治理能力的**展示与分发入口**，不是绕过治理的代码上传站，也不是第二套资产/发布体系。

## 2. 已确认决策（Human 2026-11-10）

| # | 决策项 | 结论 |
|---|---|---|
| 1 | 首期上架对象 | **受控投影 Listing + ListingRevision**：只引用 RolePackage／Release／EvaluationRun 的 ID 与 digest，不复制资产 |
| 2 | 一期可见范围 | **单租户内部目录**；跨租户只读共享留二期（按 H-SEC-02：只读 + 90 天） |
| 3 | 上架审核 | **复用 SEC 审批链**（`kind=market-listing-review`），职责分离由 SEC PEP 保证 |
| 4 | 首期 Demo | **全链路**：上架→审核→发现→详情→申请→审批→安装→Assignment ready→升级→撤权→下架 |
| 5 | 旧设计包 | 归档为参考，按 EAAGP-HAS 六阶段**重做** |

## 3. 用户角色

| 角色 | 核心操作 |
|---|---|
| 发布方／岗位负责人 | 从已发布 RolePackage 创建上架草稿、维护展示元数据、提交审核 |
| Marketplace 审核方 | 检查元数据/证据/可见范围/风险声明，上架、驳回或下架 |
| 业务用户／租户管理员 | 搜索、查看、比较固定版本，提交获取/安装申请 |
| 审批人／发布人员 | 复用现有权限与审批链，审批目标范围，经 Assignment 受控部署 |
| 审计员 | 查看上架/申请/审批/获取/安装/下架事实，不默认获得敏感原文 |

## 4. 业务范围（一期）

**范围内**：上架（Listing／Revision）、审核、目录发现、详情证据、获取申请、审批、安装快照、升级、撤权、下架、全链审计。

**范围外**：公开互联网市场、计费分账、开发者分账、任意代码上传执行、第二套资产/Secret 存储、静默自动升级、跨租户共享（二期）、评价反馈（二期）。

## 5. 业务对象模型（初稿）

| 对象 | 归属 | 职责 |
|---|---|---|
| **Listing** | MKT（新增） | 引用源 RolePackage/Release/Evaluation + 生命周期 + 可见范围 |
| **ListingRevision** | MKT（新增） | 不可变展示元数据（标题/说明/场景/截图/owner/支持/许可/风险/数据范围） |
| **AcquisitionRequest** | MKT（新增） | 申请（intent=ACQUIRE/UPGRADE，绑定版本/目标/数据范围/payloadHash） |
| **InstallSnapshot** | MKT（新增） | 固定安装快照（引用 Release + 目标实例 + 来源证明） |
| RolePackage / PackageRelease / EvaluationRun | RBR（复用） | 权威来源与评估 |
| ApprovalRequest / Decision / Execution | SEC（复用） | 审批与执行 |
| Assignment / Desired / Observed | Fleet（复用） | 部署与 ready 权威 |

## 6. 核心业务流程（全链路 Demo 故事线）

> **2026-11-11 修订**：本节 10 步为 **Event/部署参考链**；一期已确认两类任务模式（M-01），Demo 需拆为 **Session 线**（授权→DSH 启动→会话→终止）与 **Event 线**（订阅→调度→自动 Task→复核→终止），共享上架/审核。具体拆见 [product-mode-integration](./product-mode-integration.md) 与 [session-resource-delivery](./session-resource-delivery.md)。

案例：**质量部「质量异常分析岗位 v1.2」**（rpkg_001 → rel_001 → evr_001 PASSED）由生产部获取。

1. **上架**：质量部从 rel_001 创建 Listing 草稿（引用 rpkg_001 digest / rel_001 / evr_001），维护标题/场景/截图/风险/数据范围。
2. **审核**：审核人（非发布方）检查元数据与证据 → 通过 → Listing=PUBLISHED。
3. **发现**：生产部在目录按「质量」筛选，只看到本租户可见条目。
4. **详情**：展示固定 rpkg_001 digest、evr_001 PASSED、兼容性、数据范围 QMS-READ。
5. **申请**：提交 acq_001（intent=ACQUIRE，pin lrev_002，payloadHash）。
6. **审批**：生产部审批人通过（SEC apr_001；Session 用 `market-agent-grant`，Event 用 `market-automation-subscribe`；`market-install` 退役；职责分离）。
7. **安装**：生成 snap_001 → 调用 RBR rel_001 → Fleet Assignment；受理 ≠ ready。
8. **升级**：质量部发布 v1.3（新包/新评估）→ 新 ListingRevision → 生产部 intent=UPGRADE → 新审批 → 新快照。
9. **撤权**：撤销 ShareGrant → 后续申请/执行 DENY；历史安装与审计保留。
10. **下架**：Listing=UNLISTED → 目录隐藏；历史安装/运行/审计可授权查询。

## 7. 业务规则与约束

1. 上架来源必须绑定**已冻结、依赖闭合、评估合格**的 RolePackage；未达标一律拒绝上架。
2. 展示元数据只存 Listing；权威只在 RBR/AST，MKT 不复制资产。
3. 已发布内容修改 → 新 ListingRevision，历史不可原地改写。
4. 新版本必须新评估、新审批、新获取/升级决策，禁止 `latest` 静默替换。
5. 安装复用 Release/Assignment，不直接写节点产物；受理、审批、Desired、Observed、ready 分开。
6. 可见／可申请／可安装／可执行是不同权限；撤权/停用后新任务拒绝，**运行中任务立即终止**（安全点、partial 标记），已完成事实不改写。
7. 审计覆盖上架、审核、敏感查看、申请、审批、获取、安装、升级、下架；导出再次授权。

## 8. 异常场景

| 场景 | 期望行为 |
|---|---|
| 来源未冻结/依赖不闭合/评估 stale | 拒绝上架，返回明确原因 |
| 隐藏条目被直接访问 | 与不存在统一 404，不泄露存在性；计数/分页不含隐藏项 |
| 同键异载荷 | 409，不产生第二次业务副作用 |
| 审批过期/参数或范围变化 | 旧审批失效，需新审批 |
| 安装无合格 Release/兼容实例 | 拒绝部署 |
| 安装后未 ready | 显示处理中/UNKNOWN，不伪造 ready |
| 撤权后 | 后续申请/执行 DENY；历史按权限可查 |
| 下架后 | 目录隐藏；历史安装/运行/审计保留 |

## 9. 初版验收目标

1. 10 步 Demo 每步可独立走查，含正常与至少一个反例。
2. 关键结论可回查真实治理对象（RolePackage/Release/Evaluation/Approval/Assignment）。
3. 未授权、越权、并发、撤权、下架、UNKNOWN 均有明确拒绝或降级表现。
4. 不伪造 ready，不用 Mock/静态卡片冒充真实安装。
5. 证据按 E0~E3 分级，未执行项标 NOT RUN。

## 10. 交 Product Designer 细化的内容（阶段二输入）

- 页面信息架构、菜单与导航、页面清单
- Wireframe、高保真 UI、可交互原型
- 页面状态矩阵（正常/空/加载/错误/无权限/冲突/stale/UNKNOWN）
- Interaction Specification、Design Handoff（页面—数据—API 映射）
- 业务规则到 UI 的追溯矩阵

## 11. 边界

- 复用 EAAGP-001/002/003 已冻结跨域契约（C-01～C-07 已 PASS）。
- 不修改 SEC 注册表、共享契约、Migration 入口。
- 本轮只做设计，不启动实施编码；实施须另建 Task Order 并经 Human 批准。
