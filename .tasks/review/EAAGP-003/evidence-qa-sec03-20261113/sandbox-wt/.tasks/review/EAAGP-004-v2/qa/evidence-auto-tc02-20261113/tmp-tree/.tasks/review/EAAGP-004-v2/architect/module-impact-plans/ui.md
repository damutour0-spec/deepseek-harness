# 板块影响方案：UI（控制台 + DSH 消费面）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权；产品 UI 迭代已暂停，PD DRAFT 仅作输入**）
- 日期：2026-11-11
- 主责：Architect Agent（技术影响）；产品/交互主责：Product Designer；流程：Manager
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[information-architecture.md](../../information-architecture.md) §10 P15～P22、[design-handoff.md](../../design-handoff.md) §9、[tech-solution-v1.2-changes.md](../tech-solution-v1.2-changes.md) §6
- 基线：`console/`（治理面控制台）+ 独立 DSH 客户端（M-08：DSH 不是后台 tab）；PD 高保真/原型为 DRAFT

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| 控制台导航 | 扩展 | 新增 `marketplace` 分组（P01～P22），只做增量（design-handoff §6） |
| P15 授权管理 | 新增 | UsageGrant 列表/详情/裁剪/数据范围/环境约束/撤销/终止；审批状态 |
| P16 自动化订阅 | 新增 | 订阅/触发器/模板/池/配额/输出/失败/复核；停用/终止 |
| P17 执行池与调度策略 | 新增 | 池/标签/兼容/容量/策略/已注册资源 |
| P18 事件任务运行监控 | 新增 | 队列/运行/调度决策/复核/终止/证据 |
| P19 人工复核队列 | 新增 | 高风险待复核/通过/驳回/转会话/SLA |
| P20 工具注册表 | 新增 | executionMode/executor/风险/参数约束/schemaDigest |
| P21 资源与执行器 | 新增 | 资源注册/类型/版本/digest/健康/失败诊断 |
| P22 会话证据 | 新增 | Manifest/Ready/ToolGrant/本地执行证据/终止 |
| DSH 消费面 | 新增 | D01 市场（门禁）/D02 我的岗位/D03 启动会话/装载/D04 我的申请/D05 自动化/D06 通知 |
| 现有 P08～P13 | 降级 | legacy 安装线保留为 Event/池级部署参考，不在 Session 线一期出图（Manager C4 口径）；只读/隐藏由产品定 |
| 读模型/API | 新增 | 页面只调治理面 API；权限由服务端投影；不得前端推断 |

**关键判断**：UI 影响是"新增页面 + 新状态展示 + 新权限投影"，**不是重做现有页面**；Event 线与 P20～P22 高保真尚未由 PD 更新（DRAFT），技术方案只定数据/API/状态契约，不替代产品设计。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| UI-EXT-01 读模型契约 | Grant/Subscription/Pool/Run/Review/Resource/Evidence 读模型字段（design-handoff §9.1 增补） | proposed |
| UI-EXT-02 状态与错误映射 | 新状态（AWAITING_REVIEW/TERMINATION_*/DEGRADED/LOAD_FAILED/OFFLINE_HALTED）+ 错误码展示（含 requestId） | proposed |
| UI-EXT-03 权限投影 | 按钮/入口按服务端能力投影（`*_visible/requestable/manageable`），前端不存授权结论 | proposed |
| UI-EXT-04 异步与通知 | 轮询/SSE（终止/复核/装载进度）、requestId、重试/取消 | proposed |
| UI-EXT-05 DSH 门禁与资源状态 | D01/D02/D06 显示资源注册/证明状态、不可用原因；未注册不显示目录 | proposed |
| UI-EXT-06 证据展示 | digest/签名/Manifest/Ready/ToolGrant 摘要；敏感原文按权限（默认哈希） | proposed |

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action | 页面按钮依赖新 Action 注册；未注册前入口隐藏/置灰 | 不返工（消费方；注册由 SEC） |
| C-02 Principal/Decision | 页面显示组织岗位/决策依据；不改变 UI 架构 | 不返工（消费方） |
| C-03 审批 | 审批队列/详情复用现有审批 UI；新增 kind 标签 | 不返工 |
| C-04 ShareGrant | 授权面板区分 ShareGrant/UsageGrant；撤权影响提示 | 不返工（消费方） |
| C-05 幂等 | 提交单飞/幂等键/重复提交提示 | 不返工 |
| C-06 闭包/digest | 详情/证据展示 closure/digest；点击可回查 | 不返工 |
| C-07 Migration | UI 不涉及 | 不返工 |

**结论**：UI **不触发返工**；但页面依赖的 API/Action/状态必须先由 MKT/SEC 就绪，否则只能以 mock 展示（不得冒充真实）。产品侧 P15～P22 高保真与 Event 线原型仍待 PD 更新（产品迭代暂停中）。

## 4. 实施顺序与依赖

1. **UI-1**：共享读模型与错误/状态映射（与 S1 并行）。
2. **UI-2**：P01/P02/P04/P05/P06/P07（上架/审核/目录）——共享域。
3. **UI-3**：P15 授权 + D01/D02/D04（Session 授权与门禁）。
4. **UI-4**：P20 工具注册表 + P21/P22 资源/会话证据。
5. **UI-5**：P16/P17/P18/P19 + D05（Event 订阅/池/运行/复核）。
6. **UI-6**：P08～P13 legacy 只读/隐藏策略（产品决定）。

**依赖**：MKT API/读模型、SEC 审批/Action、FLT 资源状态、RUN 运行/终止状态、DSH 客户端窗口。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 前端展示状态与后端不一致 | 状态枚举单一来源（服务端契约）；页面只映射 | 回退到上一版状态映射 |
| 权限推断导致越权按钮 | 服务端能力投影；前端只做展示；PEP 二次校验 | 隐藏入口，服务端仍拒绝 |
| DSH 门禁导致"市场空白"被误解为故障 | 明确"资源未注册/未合规"提示（不列目录） | 保持空白 + 提示；不泄露条目 |
| P15～P22 高保真未定稿 | 技术契约先定，UI 按 DRAFT 迭代；不冻结页面细节 | 按产品迭代回退 |
| legacy 安装页与新双模式混淆 | 明确标识"legacy/Event 部署参考"或隐藏 | 保留只读，隐藏入口 |

## 6. 待 Human/SEC/PD 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| C4 | P08～P13 legacy 页面在控制台的去留（隐藏/只读/保留） | Manager + PD + Human |
| — | P15～P22 高保真与 Event 线原型何时补齐（产品迭代暂停中） | Manager + PD |
| — | DSH 客户端形态（独立窗口/Web/桌面）与发行方式 | Human + PD + DSH |
| OQ-32/33/34 | 触发类型/复核/容量在页面的呈现 | Human + Architect |
| — | 敏感证据原文展示权限 | SEC + Human |

## 7. NOT RUN

- 未修改 `console/`、`web/`、PD 文件、原型；未实现任何页面/读模型。
- 未做浏览器测试/可访问性/响应式验证；P15～P22 高保真与 Event 线原型尚未更新（产品 DRAFT）。
