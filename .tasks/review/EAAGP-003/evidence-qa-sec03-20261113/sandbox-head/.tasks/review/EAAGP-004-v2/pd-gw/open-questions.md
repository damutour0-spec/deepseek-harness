# GW 模块开放问题（Open Questions）

- 文档状态：DRAFT / PROPOSED；以下为设计侧识别、需 Human/Architect/SEC 确认的问题，**不是已批准结论**。
- 影响分级：Blocker = 影响设计冻结/实施；Major = 影响页面行为或 API；Minor = 文案/细节。

| ID | 问题 | 背景/依据 | 设计当前处理 | 备选 | 建议 | 决策人 | 影响 |
|---|---|---|---|---|---|---|---|
| OQ-GW-01 | 高风险工具激活是否需要 SEC 审批？ | ToolRegistry 有 riskClass/approvalPolicy，但 Architect 契约未定义“注册/激活”审批流；当前设计仅权限 + 二次确认 + 审计 | P-GW-02 激活 HIGH 工具需二次确认并写审计；不声称有审批 | A. 仅权限+二次确认；B. HIGH 激活需 SEC 审批；C. 注册与激活分离审批 | A 一期，B 若安全要求 | Human + SEC | Major（激活流程/页面） |
| OQ-GW-02 | 执行器健康的数据来源、心跳阈值与 UNKNOWN 判定 | Architect 契约定义 UNKNOWN 概念，但 P21 资源/执行器 API 与阈值未冻结 | UI 展示最后心跳/版本/原因，UNKNOWN 不按健康；阈值不写死 | A. FLT 资源心跳 + executor 自报；B. 独立 health 服务；C. 轮询探测 | 需 Architect 定契约与阈值 | Architect | Blocker（健康页/状态） |
| OQ-GW-03 | ToolGrant 的撤销归属与是否允许管理后台手动续签 | ToolGrant 由会话 READY 后签发；契约允许按需单工具续签，但未定义管理后台角色 | 管理后台只读 + 安全管理员撤销；不提供手工签发/续签 | A. 仅撤销，续签由会话；B. 允许管理员续签；C. 仅只读 | A 一期 | SEC + Architect | Major（Grant 页） |
| OQ-GW-04 | 证据原文/参数/结果的可见性与导出权限 | 契约默认哈希；原文/导出需再授权，但具体角色与审计未定义 | 默认哈希；导出需再授权并提示 AUDIT_EXPORTED；原文按钮未实现 | A. 审计员+安全管理员可申请原文；B. 任何人需二次审批；C. 永不展示原文 | A + 审计 | SEC + Human | Major（证据页/合规） |
| OQ-GW-05 | ToolRegistry 与 Tool Studio/AssetVersion 的编辑边界 | `runtimeToolName` 单一来源是 AssetVersion；Registry 建议以 assetVersionId 关联，避免两套真相 | 详情显示资产版本引用；编辑在 Registry 仅治理字段；未设计注册向导 | A. Registry 编辑治理字段，schema 跳 Tool Studio；B. Registry 全量编辑；C. 只读 Registry | A | Architect + 工具管理员 | Major（注册流程） |
| OQ-GW-06 | LOCAL 高风险工具的“受管设备/专用 worker”如何判定与展示 | OQ-37/38 未定；契约建议受管设备/专用 worker | UI 在风险提示说明限制；未做资源标签过滤 | A. 按 DSHResource 标签/合规判定；B. 专用 worker 白名单；C. 仅审批 | A | Human + SEC | Major（工具详情/健康） |
| OQ-GW-07 | 命名空间冲突、schemaDigest 不一致、并发保存的错误展示 | 契约有 `TOOL_NAMESPACE_CONFLICT` 与 canonical digest 要求；UI 未接真实校验 | 详情/编辑器设计冲突提示与阻断；原型以提示演示 | A. 字段级错误 + 冲突对象；B. 仅全局错误 | A | Architect | Major（编辑器） |
| OQ-GW-08 | GATEWAY 端点/CONNECTOR 的健康指标与 SLA | 契约只给状态枚举；无指标定义 | 执行器页展示状态/心跳/容量/原因；不展示未定义指标 | A. 延迟/错误率/重连；B. 仅状态 | 需 Architect 定义 | Architect + 运维 | Minor/Major（健康页） |
| OQ-GW-09 | 工具注册/停用/吊销的审批与职责分离 | 当前设计按权限直接操作；高风险吊销可能需安全审批 | 二次确认 + 审计；不声称审批 | A. 仅权限；B. 高风险吊销审批；C. 全部审批 | A 一期 | Human + SEC | Major（操作流程） |
| OQ-GW-10 | 证据链缺口时的处置（阻断导出/告警/只读） | 契约要求链哈希防篡改，但缺口处置未定义 | 设计为红色告警；是否阻断导出待定 | A. 阻断导出+告警；B. 仅告警；C. 自动隔离 | A | SEC | Major（证据页） |

## 依赖的 Architect/上游问题

- OQ-37（本地工具允许范围/执行器形态）、OQ-38（参数约束/证据粒度/离线）、OQ-40（Model/数据外发）、OQ-42（签名密钥）在 `EAAGP-004-v2/open-questions.md` 中仍 OPEN；本模块 UI 已按“未决时 fail-closed、展示 UNKNOWN”设计。
- TG-13（Tool 实现归属）为 Architect 建议，需 ADR 审批后冻结；本设计按建议展示三模式，但不把归属写成已批准事实。

## 处理原则

1. 未决项不阻塞“设计评审”，但 Blocker 项需在 Human 冻结设计基线前关闭。
2. 涉及真实权限/签名/证据的显示，一律以服务端/契约返回为准，不在前端推断。
3. 不修改 SEC 注册表、生产代码或上游契约；Action 标 `PROPOSED_NOT_REGISTERED`。
