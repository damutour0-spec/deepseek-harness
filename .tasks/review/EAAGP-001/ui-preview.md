# 数字资产中心界面预览与走查脚本

- 状态：`OPTIMIZED`
- 优化变更：见 [design-optimization-report.md](design-optimization-report.md)

> 这是 `proposed` 静态设计预览，不是已实现的 Console 页面，也不是浏览器测试截图。

## 1. 页面结构与字段映射

### 1.1 资产目录页

| 区域 | 正常状态必须看到 | 异常状态必须看到 |
|---|---|---|
| 筛选栏 | canonicalKind 下拉、名称搜索、tags 多选、ownerId 选择、lifecycleStatus 切换 | 筛选无结果时显示空态文案，不显示错误 |
| 列表 | 名称、kind 图标、owner、版本数、最近更新、digest 前8位 | 加载骨架屏、失败带 requestId |
| 分页 | 服务端 cursor、limit 选择、总数 | 无更多数据时禁用下一页 |
| 权限 | 仅显示 filter 可见资产 | 无权限不等于空列表；跨租户不可见 |

**字段映射**：
- `canonicalKind` → 图标 + 类型标签（skill/prompt/tool/schema/ontology/context）
- `lifecycleStatus` → ACTIVE=绿色标签、DEPRECATED=灰色+删除线
- `contentDigest` → 前8位 + tooltip 显示完整 sha256
- `revision` → 不直接显示（内部乐观锁）

### 1.2 资产详情页

| 页签 | 正常状态 | 异常状态 |
|---|---|---|
| Overview | 定义元数据、owner、tags、source、license、创建时间 | 无权限页签不显示数据，显示统一"无权限"状态 |
| Versions | 版本列表（version、digest、status、deprecatedAt、replacedBy） | 加载失败带 requestId |
| Professional | Tool/Connector/Schema/Ontology 专业详情 | 专业类型不匹配时显示空态 |
| Dependencies | 依赖图（节点+边+关系类型） | 大图降级为列表视图 |
| References | 被引用列表（RolePackage/Artifact/Release/Assignment） | deprecated 版本显示警告 |
| Impact | 影响分析列表和创建入口 | 分析失败显示 partial/truncated 标记 |
| Shares | ShareGrant 列表（grantee、actions、expiresAt、revokedAt） | 已撤销显示灰色+撤销时间 |
| Audit | 审计事件列表（action、actor、decision、time） | 无审计权限显示安全子集 |
| Variants | Variant 列表（parentVersion、overlay diff、status） | 冲突状态高亮 |

### 1.3 冻结对话框

| 元素 | 内容 |
|---|---|
| 标题 | 冻结资产版本 |
| Draft Revision | 显示当前 revision（只读） |
| Idempotency Key | 自动生成，可复制 |
| 预览 | canonicalContent 预览 + contentDigest |
| 校验结果 | 秘密扫描状态、专业 validator 状态 |
| 确认按钮 | "冻结"（需 ast.version.freeze 权限） |
| 冲突处理 | 409 时显示 expectedRevision + "重取"按钮 |
| 成功后 | 显示 versionId + contentDigest + 跳转链接 |

### 1.4 Variant 冲突解决页

| 元素 | 内容 |
|---|---|
| 三方对比 | Base（parent 旧版）/ Parent（parent 新版）/ Overlay（Variant 修改） |
| 冲突路径 | 每个 path 独立显示，可逐一选择保留哪一方 |
| 禁改字段 | secret/runtimeBinding/permissions 显示为"不可修改"，红色标记 |
| Rebase 按钮 | "执行 Rebase"（需 revision 匹配） |
| 物化按钮 | "物化新版本"（需 rebase 完成后启用） |

### 1.5 影响分析页

| 元素 | 内容 |
|---|---|
| 分析 ID | analysisId（可复制） |
| 快照时间 | snapshotAt |
| 状态 | queued/running/succeeded/failed |
| 结果 | direct/indirect/runtime 分类列表 |
| 不完整标记 | partial=true 或 truncated=true 时显示黄色警告"分析不完整" |
| 安全结论 | safeToProceed=false 时禁止显示"全部安全" |
| 建议动作 | suggestReevaluate/suggestRebind/suggestUpgrade（只读，不自动执行） |
| 依赖摘要 | dependencySnapshotDigest（可复制） |

### 1.6 Candidate 详情页

| 元素 | 内容 |
|---|---|
| 来源 | sourceTaskRunId + sourceDigest |
| 门禁状态 | 五项 gates（sanitized/generalized/reviewed/regressed/sourceAuthorized） |
| 阻断原因 | 任一 gate=false 时显示具体阻断原因 |
| 评审时间线 | 追加式评审记录（reviewer、decision、reason、time） |
| 回归证据 | suiteDigest + environmentClass（E0/E1/E2）+ result |
| 主按钮 | "交接到资产草稿"（不是"发布生产"） |
| Handoff 结果 | 仅显示 assetDraftId，明确标注"仍需冻结和评估" |

### 1.7 共享管理页

| 元素 | 内容 |
|---|---|
| 创建表单 | granteeTenantId、actions 多选（仅 ast.version.read / ast.content.read）、expiresAt |
| 动作说明 | 每个 action 旁显示语义说明（"read 不隐含 consume"） |
| 有效期限制 | 超过 90 天显示警告 |
| 列表 | 所有 Grant（grantee、actions、状态、有效期） |
| 撤权按钮 | 已撤销显示灰色；有效 Grant 显示"撤销"按钮 |
| 撤权确认 | 二次确认对话框，显示影响范围 |

## 2. 七类状态覆盖

每个页面/组件必须实现并验收以下七类状态：

| 状态 | 表现 | 验收要点 |
|---|---|---|
| 加载 | 骨架屏/进度条 | 不重复提交请求 |
| 空 | 区分"无数据"和"筛选无结果" | 提供安全下一步（创建/清除筛选） |
| 失败 | 可理解错误 + requestId | 重试不造成重复副作用（幂等） |
| 无权限 | 统一"无权限"状态 | 不显示敏感数据，不与空态混淆 |
| 部分降级 | partial/truncated 明示 | 禁止全绿"全部安全" |
| 异步进度 | queued/running/succeeded/failed | analysisId/validationId 可恢复查询 |
| 冲突 | revision/rebase/幂等冲突 | 提供重取和解决路径，不覆盖他人修改 |

## 3. 人工走查脚本

1. 从目录选择一个 ACTIVE 版本，核对版本 ID 与完整 digest 可复制。
2. 打开冻结对话框，核对 revision、幂等键和权限拒绝文案。
3. 切换 Variant 冲突状态，确认不能一键覆盖父版本。
4. 切换影响分析 partial 状态，确认"安全"操作不可用。
5. 切换 Candidate 缺回归状态，确认只显示阻断，不显示生产发布。
6. 创建 ShareGrant，确认 actions 只能选择 ast.version.read 与 ast.content.read。
7. 撤销 ShareGrant，确认下一请求立即拒绝。
8. 查看审计页签，确认 action 使用 canonical `ast.*`。

实际浏览器交付后应按相同步骤重新录屏/断言；当前浏览器验证为 `NOT RUN`。

## 4. 可访问性

- 所有筛选、页签、冲突解决、评审和图节点可键盘访问
- 焦点顺序、标签和错误摘要明确
- 大图默认限制节点，提供表格/列表、分页和路径查看
- 不只依赖颜色表达兼容或风险

## 5. REBASE-001-003 注记（2026-12-04，A-1）

> 只追加。第 91、119、121 行保留。实施与走查以本节为准。

共享创建表单只展示并只提交 `ast.version.read` 与 `ast.content.read`。审计 action 使用注册表 canonical `ast.*`。走查第 6 步改为核对这两项，而不是四个旧名。UI 只负责展示允许申请的动作。API schema 拒绝枚举之外的动作。PEP 独立校验。UI 隐藏不是安全措施。API 校验不能替代 PEP。本节约不构成 FROZEN。

RS-2（2026-12-09）已把第 91、119、121 行改成本节口径。上文「行保留」只描述 Rebase 当时的快照。
