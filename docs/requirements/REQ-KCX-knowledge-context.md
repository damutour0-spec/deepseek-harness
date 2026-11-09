# REQ-KCX：知识与企业上下文

- 文档状态：draft（v3.1 结构化拆分基线）
- 来源：详细设计 v3.1 §3.2、§14 AC-23–24
- 依赖：AST 精确版本、SEC 数据权限、RUN TaskRun 快照

## 目标

治理现有知识设施和企业上下文，使知识检索可授权、版本可固定、引用可追溯，运行上下文按明确顺序和预算注入，同时避免默认保存敏感原文。

## 需求与验收

| ID | 目标要求 | 最低验收条件 |
|---|---|---|
| REQ-KCX-001 | KnowledgeSource 映射现有知识库、搜索、图谱或文档系统 | 来源、owner、环境和权限版本可查看；不默认重建已有设施 |
| REQ-KCX-002 | KnowledgeSnapshot 固定内容或索引代次、查询策略和权限版本，岗位只引用已验证快照 | 外部无法保证历史读取时明确标记不可回放；知识更新不静默改变已发布 RolePackage |
| REQ-KCX-003 | 检索同时应用知识 ACL 和用户/岗位 ABAC，并保留引用定位 | 无权限内容不出现在结果中，拒绝有审计；结果含文档、段落、位置、快照、查询策略和 traceId |
| REQ-KCX-004 | 区分稳定、工作、实时和运行上下文及其权威来源 | 实时变化不错误生成稳定 AssetVersion；工作/实时内容按版本、时效和权限读取 |
| REQ-KCX-005 | ContextProvider 提供 describe、checkAccess、resolve 契约 | 请求包含主体、TaskRun、数据范围、Section 和预算；Provider 不返回明文秘密、不绕过源权限 |
| REQ-KCX-006 | 按企业→领域→岗位→工作→实时/运行组合，低优先级不得覆盖安全合规规则 | 冲突和超预算按规则阻断或裁剪；保存实际 Section、原因、Token 估算/用量和来源 |
| REQ-KCX-007 | 每次 TaskRun 保存 ContextSnapshot 引用、稳定版本、工作版本、实时 contextHash 和时效 | 默认不保存全部敏感原文；快照能解释当次注入事实并受独立权限保护 |

## 边界

只有现有设施不能满足解析、分段或向量检索时才补充 ingestion 和 pgvector。Token 估算、固定预览和模拟 Provider 不冒充外部系统真实调用或模型质量验证。
