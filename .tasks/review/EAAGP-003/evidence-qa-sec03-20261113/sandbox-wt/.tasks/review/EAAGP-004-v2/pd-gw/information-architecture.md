# GW 模块页面清单与信息架构（Tool Gateway UI/UX）

- 文档状态：**DRAFT / PROPOSED**（设计提案；未经 Human 冻结，不构成实施授权）
- 任务：T4-GW（Tool Gateway、ToolGrant、三执行模式）
- 主责：Product Designer Agent（pd-gw 槽位）
- 依据：[T4-GW Task Order](../../../approved/T4-GW/task-order.md)、[Tool 三执行模式/ToolGrant/本地 PEP 契约](../architect/tool-execution-modes.md)、[详细方案设计 v3.2](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md) §3.12/§9.6、[设计协作规范](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md)
- 边界：只做 UI/UX 设计；不写生产代码、不 commit/push、不修改其他模块/Architect/PD 文件。基线须 Human 冻结后才进入开发。

## 1. 模块定位

Tool Gateway 的治理界面，回答四个问题：

1. **有哪些工具、以什么模式执行**（GATEWAY / LOCAL / CONNECTOR）。
2. **能不能安全调用**：风险分级、参数约束、执行器/连接器健康、ToolGrant 是否有效。
3. **谁在什么会话/资源上调用过**：ToolGrant 状态、调用证据链。
4. **出了问题怎么处置**：停用/吊销工具、撤销 Grant、按模式回滚（关闭 LOCAL，仅 GATEWAY）。

不负责：工具实现、schema 编写（Tool Studio/资产中心负责）、Session 创建（DSH 发起）、ToolGrant 自动签发（会话 READY 后由 GW 签发）。

## 2. 使用角色

| 角色 | 核心操作 | 可见范围 |
|---|---|---|
| 工具管理员 | 注册/编辑工具版本、校验、激活、停用、吊销 | 工具注册表、执行器信息（只读） |
| 平台运维 | 查看执行器/连接器/Gateway 健康；禁用 LOCAL 模式；资源与版本诊断 | 执行器健康、工具只读、证据只读 |
| 安全管理员 | 风险分级与审批策略、撤销高风险 Grant、查看拒绝证据 | 全部工具的治理字段与证据（敏感原文另授权） |
| 审计员 | 查看调用证据链、导出（再授权） | 证据与 Grant（只读） |
| 只读观察者 | 浏览注册表与健康 | 只读 |

> 权限由 SEC PEP 判定；菜单隐藏不是授权。页面所有高风险操作必须二次确认并写审计。

## 3. 导航与页面清单

在现有控制台新增一级工作区「**工具网关**（TOOL GATEWAY）」，位于「资产中心」之后、「运行中心」之前（工具是资产与运行之间的执行入口）。

| 页面 ID | 页面 | 建议路由（不绑定 API） | 主要功能 | 角色 |
|---|---|---|---|---|
| P-GW-00 | 工具网关总览 | `/tool-gateway` | 三模式工具数、高风险、执行器健康、活跃 Grant、待处理证据、最近告警 | 全部 |
| P-GW-01 | 工具注册表 | `/tool-gateway/registry` | 搜索/筛选（模式/风险/状态/数据等级）、列表、批量状态、注册入口 | 工具管理员、安全、审计（只读） |
| P-GW-02 | 工具详情与注册编辑器 | `/tool-gateway/registry/:toolId/:version` | 概览、执行模式与执行器、Schema/digest、风险与数据等级、参数约束、补偿/离线/审批策略、校验与激活、版本历史 | 工具管理员、安全（治理字段） |
| P-GW-03 | 执行器与连接器健康 | `/tool-gateway/executors` | LOCAL 执行器、CONNECTOR 连接器、GATEWAY 端点；版本/digest/资源/心跳/容量/UNKNOWN/失败诊断 | 平台运维、安全 |
| P-GW-04 | ToolGrant 监视 | `/tool-gateway/grants` | Grant 列表/详情：session/resource/tool/schema/TTL/次数/撤销代次/验签状态；撤销 | 安全、审计、工具管理员（只读） |
| P-GW-05 | 调用证据与审计 | `/tool-gateway/evidence` | 调用证据（ALLOW/DENY/TIMEOUT/TERMINATED）、参数/结果哈希、sideEffect、证据链、回传状态、导出 | 审计、安全、运维（只读） |

页面数：**6**（含 1 个详情/编辑器）。

## 4. 页面层级

```text
工具网关（一级）
├── P-GW-00 工具网关总览
├── P-GW-01 工具注册表
│     └── P-GW-02 工具详情与注册编辑器
├── P-GW-03 执行器与连接器健康
├── P-GW-04 ToolGrant 监视
│     └── （详情抽屉/页）Grant 详情
└── P-GW-05 调用证据与审计
      └── （详情弹窗）证据详情
```

导航规则：
- 详情页不新开一级入口，使用面包屑返回并保留筛选。
- 从工具详情可下钻「使用该工具的执行器」「该工具的 Grant」「该工具的最近证据」。
- 从执行器健康可反查「加载了哪些工具」；从 Grant 可跳会话、资源、工具。
- 所有深链由 PEP 判定；无权时统一 403，不泄露对象细节。

## 5. 各页面信息结构（优先级从上到下）

### P-GW-00 总览

```text
[筛选：租户/环境/时间范围] [刷新]
[指标条] 工具总数（按模式）/ 高风险工具 / 执行器健康 / 活跃 Grant / 待回传证据
[风险与异常] 高风险工具无参数约束、执行器 UNKNOWN、Grant 验签失败、证据链缺口、命名空间冲突
[模式分布] GATEWAY / LOCAL / CONNECTOR 卡片（数量、健康、最近失败）
[最近变更] 注册/激活/停用/吊销工具；最近拒绝调用
```

### P-GW-01 工具注册表

```text
[搜索 toolId/runtimeToolName/所有者] [模式 v] [风险 v] [状态 v] [数据等级 v] [清空]
[结果摘要：N 个工具 · 版本数 · 高风险 M · 数据更新时间]
┌ 工具 / 版本 ┬ 执行模式 ┬ 风险 ┬ 执行器/连接器 ┬ 参数约束 ┬ 状态 ┬ 所有者 ┬ 最近变更 ┬ 操作 ┐
│ 行内：toolId + runtimeToolName（mono）、版本、schemaDigest 短摘要                          │
└────────────────────────────────────────────────────────────────────────────────────────────┘
[注册工具]（工具管理员）
[空状态] 无符合条件工具 + 清空筛选 / 注册
```

信息优先级：**模式 + 风险 + 约束是否完整 + 状态** 先于描述；高风险/无约束必须一眼可见。

### P-GW-02 工具详情与注册编辑器

```text
[面包屑 工具注册表 / tool.x / v2.1.0] [状态 ACTIVE] [风险 HIGH] [模式 LOCAL]
[操作] 编辑草稿 / 校验 / 激活 / 停用 / 吊销（按权限）
[Tabs] 概览 │ 执行与约束 │ 风险与数据 │ 版本与证据
概览：toolId/version/runtimeToolName/namespace/schemaDigest/owner/资产版本引用/最近变更
执行与约束：executionMode（三选一，激活后不可改）→ executorRef/connectorRef；paramConstraints（JSON Schema、路径/命令白名单、拒绝模式、maxBytes/timeout、工作目录、环境变量）；compensation；offlinePolicy
风险与数据：riskClass、dataClassification、approvalPolicy、dataFlowPolicy、高风险提示（仅受管设备/逐次审批）
版本与证据：版本列表（DRAFT/ACTIVE/DEPRECATED/REVOKED）、与 Tool Studio 资产版本的关联、最近证据摘要
[高风险激活] 二次确认：列出生效影响、执行器范围、审批策略；确认后校验通过才 ACTIVE
```

编辑器规则（产品层）：
- `executionMode` 与 `runtimeToolName/namespace` 绑定；激活后不可原地改，必须新版本。
- 高风险工具若无 `paramConstraints` 或 `approvalPolicy=NEVER`，不允许激活（服务端也会拒绝）。
- `schemaDigest` 只读，由 canonical JSON Schema 计算；与注册时不一致 → 冲突。
- 一个 `runtimeToolName` 只能对应一个工具/版本；冲突显示明确错误码。
- 保存草稿允许不完整；激活需要完整性校验通过。

### P-GW-03 执行器与连接器健康

```text
[类型 v] [状态 v] [环境 v] [刷新]
[摘要] HEALTHY / DEGRADED / UNKNOWN / UNREACHABLE
┌ 执行器/连接器 ┬ 类型 ┬ 版本/digest ┬ 关联资源 ┬ 已加载工具 ┬ 心跳 ┬ 容量 ┬ 状态 ┬ 诊断 ┐
│ LOCAL: dsh-exec 3.0.1 / executor.quality-worker ...                                     │
│ CONNECTOR: connector.mes / mTLS 状态 / 工具数 ...                                       │
│ GATEWAY: gw-prod-01 / 端点版本 / 失败率 ...                                             │
└─────────────────────────────────────────────────────────────────────────────────────────┘
[详情抽屉] 版本、资源列表、加载工具、最近错误码、UNKNOWN 原因与最后一次心跳、重试/禁用 LOCAL（运维）
```

### P-GW-04 ToolGrant 监视

```text
[状态 v] [模式 v] [工具] [会话] [资源] [刷新]
┌ Grant ID ┬ 会话/任务 ┬ 工具/版本 ┬ 模式 ┬ 资源 ┬ 数据范围 ┬ 次数 ┬ TTL/到期 ┬ 撤销代次 ┬ 状态 ┬ 操作 ┐
│ tg_...   │ ses_...   │ local.excel_export │ LOCAL │ dshres... │ QMS-READ │ 3/20 │ 4m12s │ 42 │ ACTIVE │ 详情/撤销 │
└─────────────────────────────────────────────────────────────────────────────────────────────────────────┘
详情：绑定字段（session/resource/tool/schema/paramConstraintsDigest/policyVersion/audience）、验签结果、次数、到期、撤销原因、关联证据
[撤销] 二次确认：立即拒绝后续调用、下发 revocationEpoch、运行中调用按终止策略处理
```

### P-GW-05 调用证据与审计

```text
[决策 v] [工具] [会话/资源] [时间范围] [回传状态 v]
┌ 时间 ┬ 工具/版本 ┬ 模式 ┬ 会话/任务 ┬ 资源 ┬ 决策/拒绝原因 ┬ 参数哈希 ┬ 结果哈希 ┬ sideEffect ┬ 证据链 ┬ 回传 ┬ 操作 ┐
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
[详情] 证据字段、签名/链哈希、参数与结果（默认哈希；敏感原文需再授权）、补偿建议
[导出] 再授权 + 记录 AUDIT_EXPORTED（MKT/SEC 审计）
```

## 6. 与既有控制台模块的关系

| 模块 | 关系 | 边界 |
|---|---|---|
| 资产中心 / Tool Studio | 工具资产（AssetVersion、schema）的创作与冻结 | GW 不复制工具资产；ToolRegistry 通过 `assetVersionId` 关联，`runtimeToolName` 单一来源仍是不可变 AssetVersion |
| 任务、岗位与发布 | RolePackage 编译时读取 `runtimeToolName` 生成 toolAllow | GW 不改变编译逻辑；模式/约束在 Registry 治理 |
| 运行中心 / Assignment / TaskRun | 调用发生在任务执行中 | GW 只展示 Grant/证据，不直接调度 TaskRun |
| SEC / 审计 | 权限、审批、审计事实 | GW 页面不存授权结论；所有动作由 PEP 判定并审计 |

> 单一事实来源：工具身份以 AssetVersion + ToolRegistry 关联为准；执行模式/约束/风险以 ToolRegistry 版本为准；ToolGrant/证据以 GW 为准；本设计不新增第二套工具定义。

## 7. 跨页面数据传递

| 来源 | 目标 | 传递 | 规则 |
|---|---|---|---|
| 总览指标 | 注册表/执行器/Grant/证据 | 筛选条件（模式/风险/状态） | URL query 保留，返回恢复 |
| 注册表行 | 工具详情 | `toolId` + `toolVersion` | 详情读取固定版本；版本切换需显式选择 |
| 工具详情 | 执行器/证据 | `toolId` 过滤 | 只读下钻 |
| 执行器行 | 工具列表 | `executorRef` 过滤 | 展示加载工具与版本 |
| Grant 行 | 会话/资源/工具/证据 | `sessionId`/`resourceId`/`toolId` | 无权限统一 403；敏感字段遮罩 |
| 证据行 | 工具/Grant/会话 | `toolGrantId`/`sessionId` | 证据链可前后跳转 |

## 8. 全局元素

- 顶栏：租户/环境（决定数据范围）、当前身份、全局刷新、数据更新时间。
- 状态表达：颜色 + 文本 + 图标；模式用固定缩写与全称（GATEWAY / LOCAL / CONNECTOR）。
- 风险：LOW/MEDIUM/HIGH；HIGH 用红色 + 文本“高风险”，不仅靠颜色。
- 敏感信息：`schemaDigest/argsHash/resultHash` 用等宽小字；原文默认遮罩，需再授权。
- 所有写操作：影响范围预览 + 二次确认 + 成功/失败审计提示。

## 9. 响应式与密度

- 主设计宽度 1440px；1280px 起表格可横向滚动，不隐藏状态/风险列。
- 详情页右侧摘要栏在 < 1200px 时移到主列下方。
- 表格行高紧凑（控制台密度），但状态与风险字段保持可读。

## 10. 追溯

| 任务/契约 | 页面/功能 |
|---|---|
| T4-GW AC-1 ToolGrant 短 TTL | P-GW-04 列表/详情（TTL、次数、到期） |
| T4-GW AC-2 本地工具参数约束 | P-GW-02 参数约束；P-GW-03 执行器；P-GW-05 拒绝证据 |
| T4-GW AC-3 GATEWAY 审计完整 | P-GW-05 证据链/回传状态 |
| DD-26 三模式 + ToolGrant + 本地 PEP | P-GW-01/02/03/04/05 |
| ADR-12 / tool-execution-modes §1–§8 | P-GW-02/03/04/05 |
| 详细方案 v3.2 §9.6 P20 工具注册表 | P-GW-01/02 |
| 详细方案 v3.2 P21 资源/执行器 | P-GW-03 |
| 详细方案 v3.2 P22 会话证据 | P-GW-05 |

> 后续人工评审重点：页面结构（6 页是否合理、入口是否清晰）、高保真（三模式/约束/健康是否一眼可辨）、交互（激活/撤销/UNKNOWN 是否安全明确）。
