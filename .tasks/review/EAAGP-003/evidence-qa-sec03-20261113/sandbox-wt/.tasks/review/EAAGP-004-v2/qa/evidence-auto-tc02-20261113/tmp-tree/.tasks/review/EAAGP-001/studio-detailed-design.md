# EAAGP-001 专业 Studio 详细设计（可实施版本）

- 状态：**DRAFT**，待 Human／Manager／Full-stack 评审
- 基线架构：[architecture-design-package.md](architecture-design-package.md)
- 设计性质：详细功能设计，包含页面结构、交互流程、数据模型、API 规格和 AI 集成点
- 关键决策：
  - Schema/Ontology 复用 Connector 资产做数据库连接
  - 支持四种元数据来源：数据库反向生成、手动创建、外部导入、AI 生成
  - 四个 AI 辅助场景：智能映射、设计建议、术语匹配、错误诊断

---

## 0. 整体架构

### 0.1 分层设计

```
┌─────────────────────────────────────────────────────────────┐
│                    Console 前端层                            │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐       │
│  │ToolStudio│ │SkillStdio│ │SchemaStd │ │OntologySt│       │
│  └────┬─────┘ └────┬─────┘ └────┬─────┘ └────┬─────┘       │
│       │            │            │            │              │
│  ┌────┴────────────┴────────────┴────────────┴─────┐        │
│  │         Connector Studio（数据库连接管理）         │        │
│  └────────────────────┬────────────────────────────┘        │
│                       │                                      │
│  ┌────────────────────┴────────────────────────────┐        │
│  │         Knowledge Studio（知识资产管理）          │        │
│  └─────────────────────────────────────────────────┘        │
└─────────────────────────────────────────────────────────────┘
                          ↓ HTTP API
┌─────────────────────────────────────────────────────────────┐
│                    API Gateway 层                            │
│  /api/v1/studio/*  /api/v1/connectors/*  /api/v1/ai/*       │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│                    Service 层                                │
│  ┌──────────────────────────────────────────────────┐       │
│  │         Asset Service（通用资产管理）              │       │
│  │  - AssetDefinition CRUD                          │       │
│  │  - AssetDraft 乐观锁编辑                         │       │
│  │  - AssetVersion 不可变冻结                        │       │
│  │  - AssetDependency 依赖闭包                       │       │
│  │  - ShareGrant 跨租户授权                          │       │
│  └──────────────────────────────────────────────────┘       │
│                                                              │
│  ┌──────────────────────────────────────────────────┐       │
│  │         Connector Service（连接管理）              │       │
│  │  - 数据库连接配置（endpointRef/secretRef）         │       │
│  │  - 元数据抓取任务调度                             │       │
│  │  - 健康检查分层执行                               │       │
│  │  - 变更发现与提案生成                             │       │
│  └──────────────────────────────────────────────────┘       │
│                                                              │
│  ┌──────────────────────────────────────────────────┐       │
│  │         Professional Validator Service             │       │
│  │  - Tool Validator v1                             │       │
│  │  - Skill Validator v1                            │       │
│  │  - Schema Validator v1（含数据库元数据校验）       │       │
│  │  - Ontology Validator v1（含术语映射校验）         │       │
│  │  - Connector Validator v1                        │       │
│  │  - Knowledge Validator v1                        │       │
│  └──────────────────────────────────────────────────┘       │
│                                                              │
│  ┌──────────────────────────────────────────────────┐       │
│  │         AI Service（智能辅助）                     │       │
│  │  - Schema 生成器（需求文档 → Schema 草稿）        │       │
│  │  - 元数据映射器（数据库字段 → Schema 类型）        │       │
│  │  - Ontology 术语匹配器（字段 → 本体术语）          │       │
│  │  - 设计建议器（Schema 优化建议）                   │       │
│  │  - 错误诊断器（校验失败 → 修复方案）               │       │
│  └──────────────────────────────────────────────────┘       │
└─────────────────────────────────────────────────────────────┘
                          ↓
┌─────────────────────────────────────────────────────────────┐
│                    Data 层                                   │
│  PostgreSQL          Vault           External DBs            │
│  - assets            - secrets       - MySQL                 │
│  - asset_versions    - endpoints     - PostgreSQL            │
│  - connectors                        - Oracle                │
│  - metadata_snapshots                  - SQL Server          │
│  - ai_task_runs                                          │
└─────────────────────────────────────────────────────────────┘
```

### 0.2 Connector 复用机制

**核心设计**：Connector 资产作为数据库连接的统一入口，Schema/Ontology Studio 通过引用 Connector 获取元数据。

```typescript
// Connector 资产数据模型
type ConnectorAsset = {
  id: string                    // connector.db.production
  kind: 'Connector'
  name: string
  connectorType: 'database' | 'api' | 'service'
  
  // 连接配置（加密存储）
  endpointRef: string           // vault://connectors/{id}/endpoint
  secretRef: string             // vault://connectors/{id}/credentials
  
  // 数据库特有配置
  databaseConfig?: {
    type: 'mysql' | 'postgresql' | 'oracle' | 'sqlserver'
    host: string                // 通过 endpointRef 间接存储
    port: number
    database: string
    schema?: string             // 默认 schema
  }
  
  // 元数据抓取配置
  metadataConfig?: {
    autoSync: boolean
    syncIntervalMinutes: number
    includeTables: string[]     // 空数组表示全部
    excludeTables: string[]
    lastSyncAt?: string
    lastSyncDigest?: string
  }
  
  // 健康检查
  healthPolicy: {
    checkInterval: string       // '5m'
    timeoutMs: number
    requiredLayers: Array<'config' | 'connectivity' | 'auth' | 'capability' | 'live'>
  }
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

// Schema Studio 引用 Connector 的方式
type SchemaMetadataSource = {
  sourceType: 'connector' | 'manual' | 'import' | 'ai'
  
  // 当 sourceType = 'connector' 时
  connectorRef?: {
    connectorId: string         // connector.db.production
    connectorVersionId: string  // aver_xxx（精确版本）
    tables: string[]            // 选中的表名
    schemaFilter?: string       // 数据库 schema 过滤
  }
  
  // 当 sourceType = 'import' 时
  importFile?: {
    format: 'json-schema' | 'openapi' | 'graphql' | 'avro'
    fileName: string
    contentDigest: string
  }
  
  // 当 sourceType = 'ai' 时
  aiGeneration?: {
    taskId: string              // ai_task_runs.id
    promptDocumentId?: string   // 需求文档 ID
    modelVersion: string        // AI 模型版本
    confidence: number          // 0-1
  }
}
```

### 0.3 AI Service 集成架构

```typescript
// AI 任务统一模型
type AITaskRun = {
  id: string                    // ai_xxx
  taskType: 'schema-generation' | 'metadata-mapping' | 'ontology-matching' | 'design-suggestion' | 'error-diagnosis'
  
  // 输入
  input: {
    sourceType: string
    sourceRef: string           // 文档 ID / 连接器 ID / Schema ID
    context?: Record<string, unknown>
  }
  
  // 输出
  output: {
    result: unknown             // 生成的 Schema / 映射建议 / 诊断结果
    confidence: number          // 0-1
    alternatives?: unknown[]    // 备选方案
    explanation: string         // AI 解释
  }
  
  // 状态
  status: 'pending' | 'running' | 'completed' | 'failed'
  
  // 审计
  modelVersion: string
  promptTokens: number
  completionTokens: number
  latencyMs: number
  createdBy: string
  createdAt: string
  completedAt?: string
}

// AI API 端点
// POST /api/v1/ai/schema-generate
// POST /api/v1/ai/metadata-map
// POST /api/v1/ai/ontology-match
// POST /api/v1/ai/design-suggest
// POST /api/v1/ai/error-diagnose
// GET  /api/v1/ai/tasks/{taskId}
```

---

## 1. Connector Studio 详细设计

### 1.1 功能概述

Connector Studio 是**数据库连接管理的统一入口**，负责：
- 配置外部数据库连接（endpoint + credentials）
- 管理元数据抓取任务
- 执行分层健康检查
- 生成变更提案

### 1.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Connector Studio                                            │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - connector.db.production                            │   │
│  │ - connector.db.staging                               │   │
│  │ - connector.api.payment-gateway                      │   │
│  │ [+ 新建连接器]                                        │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 连接器详情                                            │   │
│  │                                                       │   │
│  │ [连接配置] [元数据抓取] [健康检查] [变更提案] [版本历史]│   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 1.3 连接配置 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  连接配置                                                    │
│                                                               │
│  基本信息                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 连接器名称: [connector.db.production            ]       │ │
│  │ 显示名称:   [生产数据库                            ]       │ │
│  │ 类型:       [数据库 ▼]                                   │ │
│  │ 负责人:     [张三                                  ]       │ │
│  │ 标签:       [production, mysql, core-business      ]       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  数据库配置                                                   │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 数据库类型: [MySQL ▼]                                    │ │
│  │ 主机:       [192.168.1.100                         ]       │ │
│  │ 端口:       [3306                                  ]       │ │
│  │ 数据库名:   [production_db                          ]       │ │
│  │ 默认Schema: [dbo                                 ]       │ │
│  │                                                          │ │
│  │ 认证信息（加密存储）                                      │ │
│  │ 用户名:     [admin                                 ]       │ │
│  │ 密码:       [••••••••••••••••                      ] [测试连接] │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  连接测试结果                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ✓ 连接成功                                               │ │
│  │ 延迟: 23ms                                               │ │
│  │ 数据库版本: MySQL 8.0.32                                 │ │
│  │ 可用表数量: 47                                           │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **填写连接信息**
   - 用户输入主机、端口、数据库名、用户名、密码
   - 前端实时验证格式（端口范围、主机名格式）
   - 密码字段使用 `type="password"`，不显示明文

2. **测试连接**
   - 点击 [测试连接] 按钮
   - 前端调用 `POST /api/v1/connectors/{id}/test-connection`
   - 后端尝试建立真实数据库连接
   - 返回连接结果（成功/失败、延迟、数据库版本）
   - 失败时显示详细错误信息（网络不通、认证失败、权限不足）

3. **保存草稿**
   - 点击 [保存草稿] 按钮
   - 前端调用 `PATCH /api/v1/assets/{id}/drafts/{draftId}`
   - 后端保存连接配置（密码加密后存入 Vault）
   - 返回更新后的 Draft（revision + 1）

4. **冻结版本**
   - 点击 [冻结版本] 按钮
   - 前端弹出确认对话框，要求输入版本号
   - 用户确认后调用 `POST /api/v1/assets/{id}/drafts/{draftId}/freeze`
   - 后端执行：
     - 校验连接配置完整性
     - 再次测试连接
     - 创建不可变 AssetVersion
     - 将 endpoint 和 credentials 写入 Vault
   - 返回 versionId 和 contentDigest

### 1.4 元数据抓取 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  元数据抓取                                                  │
│                                                               │
│  抓取配置                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 自动同步: [✓] 启用                                       │ │
│  │ 同步间隔: [每 6 小时 ▼]                                  │ │
│  │                                                          │ │
│  │ 表过滤:                                                  │ │
│  │ [✓] 包含所有表                                           │ │
│  │ [ ] 仅包含指定表: [users, orders, products...]          │ │
│  │ [ ] 排除指定表: [temp_*, log_*]                         │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  最近抓取记录                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 时间              | 状态   | 表数量 | 操作              │ │
│  │───────────────────|────────|--------|-------------------│ │
│  │ 2026-11-06 10:00  | ✓ 成功 | 47     | [查看] [对比]     │ │
│  │ 2026-11-06 04:00  | ✓ 成功 | 47     | [查看] [对比]     │ │
│  │ 2026-11-05 22:00  | ✗ 失败 | -      | [查看错误] [重试] │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  当前元数据快照                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 表名          | 字段数 | 主键      | 索引数 | 最后更新  │ │
│  │---------------|--------|-----------|--------|-----------│ │
│  │ users         | 12     | id        | 3      | 11-06     │ │
│  │ orders        | 18     | id        | 5      | 11-06     │ │
│  │ products      | 15     | id        | 4      | 11-06     │ │
│  │ ...           | ...    | ...       | ...    | ...       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [立即抓取] [导出元数据 JSON]                                 │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **配置抓取规则**
   - 用户设置自动同步开关、间隔、表过滤规则
   - 前端实时保存到 Draft（不触发版本冻结）

2. **手动触发抓取**
   - 点击 [立即抓取] 按钮
   - 前端调用 `POST /api/v1/connectors/{id}/metadata-sync`
   - 后端执行：
     - 使用 Connector 配置连接数据库
     - 查询 information_schema 获取表、字段、约束、索引
     - 计算元数据摘要（sourceDigest）
     - 创建 MetadataSnapshot 记录
   - 返回抓取结果（表数量、字段总数、耗时）

3. **查看元数据详情**
   - 点击 [查看] 按钮
   - 前端调用 `GET /api/v1/connectors/{id}/metadata-snapshots/{snapshotId}`
   - 显示完整的表结构信息（字段名、类型、约束、注释）

4. **对比元数据变化**
   - 点击 [对比] 按钮
   - 前端调用 `GET /api/v1/connectors/{id}/metadata-diff?from={snapshotId1}&to={snapshotId2}`
   - 显示两次快照的差异（新增表、删除表、字段变更）
   - 如有差异，提示用户创建变更提案

5. **导出元数据**
   - 点击 [导出元数据 JSON] 按钮
   - 前端下载当前元数据快照的 JSON 文件
   - 可用于 Schema Studio 导入

### 1.5 健康检查 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  健康检查                                                    │
│                                                               │
│  健康策略                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 检查间隔: [5 分钟 ▼]                                     │ │
│  │ 超时时间: [3000 ms]                                      │ │
│  │                                                          │ │
│  │ 必检层级:                                                │ │
│  │ [✓] 配置完整性 (config)                                  │ │
│  │ [✓] 网络连通性 (connectivity)                            │ │
│  │ [✓] 认证有效性 (auth)                                    │ │
│  │ [ ] 能力声明 (capability)                                │ │
│  │ [ ] 真实调用 (live) ⚠️ 危险操作                          │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  当前健康状态                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 层级          | 状态   | 延迟   | 最后检查 | 证据       │ │
│  │---------------|--------|--------|----------|------------│ │
│  │ config        | ✓ 健康 | -      | 10:05    | [查看]     │ │
│  │ connectivity  | ✓ 健康 | 23ms   | 10:05    | [查看]     │ │
│  │ auth          | ✓ 健康 | 45ms   | 10:05    | [查看]     │ │
│  │ capability    | ⚠ 降级 | 120ms  | 10:05    | [查看]     │ │
│  │ live          | - 未检 | -      | -        | -          │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  健康历史（最近 24 小时）                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ [健康趋势图：折线图显示各层级的延迟和成功率]             │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [立即检查] [检查全部层级（含 live）]                         │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **配置健康策略**
   - 用户设置检查间隔、超时时间、必检层级
   - 注意：勾选 "live" 层级时弹出警告（会执行真实数据库查询）
   - 保存到 Draft

2. **查看当前健康状态**
   - 前端定时轮询 `GET /api/v1/connectors/{id}/health-snapshots`
   - 显示最近一次检查结果
   - 点击 [查看] 查看证据详情（连接日志、查询结果）

3. **手动触发检查**
   - 点击 [立即检查] 按钮
   - 前端调用 `POST /api/v1/connectors/{id}/health-check`
   - 后端按层级顺序执行检查（config → connectivity → auth）
   - 返回各层级状态

4. **执行 live 层级检查**
   - 点击 [检查全部层级（含 live）] 按钮
   - 前端弹出确认对话框：
     ```
     ⚠️ 警告：即将执行真实数据库查询
     这将在生产数据库上执行 SELECT 1，可能影响性能。
     确认继续？
     ```
   - 用户确认后调用 `POST /api/v1/connectors/{id}/health-check?includeLive=true`
   - 后端执行真实查询，记录延迟和结果

5. **查看健康历史**
   - 前端调用 `GET /api/v1/connectors/{id}/health-history?hours=24`
   - 显示折线图（各层级的延迟和成功率）
   - 支持缩放、悬停查看详情

### 1.6 变更提案 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  变更提案                                                    │
│                                                               │
│  待评审提案                                                   │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 提案 ID       | 发现时间 | 风险等级 | 状态   | 操作     │ │
│  │---------------|----------|----------|--------|----------│ │
│  │ prop_001      | 11-06    | 🟡 中    | 待评审 | [评审]   │ │
│  │ prop_002      | 11-05    | 🟢 低    | 待评审 | [评审]   │ │
│  │ prop_003      | 11-04    | 🔴 高    | 已拒绝 | [查看]   │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  提案详情（prop_001）                                         │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 变更类型: 表结构变更                                     │ │
│  │ 影响表:   orders                                         │ │
│  │                                                          │ │
│  │ 变更内容:                                                │ │
│  │ - 新增字段: discount_amount DECIMAL(10,2)               │ │
│  │ - 修改字段: status ENUM 新增 'refunded'                 │ │
│  │                                                          │ │
│  │ 兼容性评估: ⚠️ 部分兼容                                  │ │
│  │ - 新增字段为可选，向后兼容                               │ │
│  │ - ENUM 扩展需确认下游是否支持新值                        │ │
│  │                                                          │ │
│  │ 风险 delta: 🟡 中等                                      │ │
│  │ - 涉及金额字段，需财务团队确认                           │ │
│  │ - ENUM 扩展可能影响现有查询                              │ │
│  │                                                          │ │
│  │ 建议操作:                                                │ │
│  │ [✓ 批准并创建新 Draft] [✗ 拒绝] [⏸ 暂缓]               │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  历史提案                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ [显示已批准/已拒绝/已实施的提案列表]                     │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **查看待评审提案**
   - 前端调用 `GET /api/v1/connectors/{id}/change-proposals?status=pending`
   - 显示提案列表（按风险等级排序）

2. **评审提案**
   - 点击 [评审] 按钮
   - 前端调用 `GET /api/v1/connectors/{id}/change-proposals/{proposalId}`
   - 显示提案详情（变更内容、兼容性评估、风险 delta）
   - 用户选择操作：
     - **批准**：调用 `POST /api/v1/connectors/{id}/change-proposals/{proposalId}/approve`
       - 后端创建新 Draft，包含变更后的元数据
       - 用户需重新冻结版本
     - **拒绝**：调用 `POST /api/v1/connectors/{id}/change-proposals/{proposalId}/reject`
       - 后端记录拒绝原因
       - 提案状态变为 rejected
     - **暂缓**：调用 `POST /api/v1/connectors/{id}/change-proposals/{proposalId}/defer`
       - 提案保持 pending 状态，但标记为暂缓

3. **查看历史提案**
   - 前端调用 `GET /api/v1/connectors/{id}/change-proposals?status=approved,rejected,implemented`
   - 显示历史提案列表
   - 支持按时间、风险等级筛选

### 1.7 API 规格

```typescript
// Connector 资产管理
POST   /api/v1/assets                          // 创建连接器资产
GET    /api/v1/assets/{id}                      // 获取连接器详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 连接测试
POST   /api/v1/connectors/{id}/test-connection  // 测试数据库连接
// Request: 无（使用当前 Draft 配置）
// Response: { success: boolean, latencyMs: number, databaseVersion: string, tableCount: number }

// 元数据抓取
POST   /api/v1/connectors/{id}/metadata-sync    // 触发元数据抓取
// Request: { force: boolean }
// Response: { snapshotId: string, tableCount: number, fieldCount: number, durationMs: number }

GET    /api/v1/connectors/{id}/metadata-snapshots  // 获取快照列表
// Response: { items: MetadataSnapshot[] }

GET    /api/v1/connectors/{id}/metadata-snapshots/{snapshotId}  // 获取快照详情
// Response: MetadataSnapshot

GET    /api/v1/connectors/{id}/metadata-diff?from={snapshotId1}&to={snapshotId2}  // 对比快照
// Response: { added: TableDiff[], removed: TableDiff[], modified: TableDiff[] }

// 健康检查
POST   /api/v1/connectors/{id}/health-check     // 触发健康检查
// Request: { includeLive: boolean }
// Response: { snapshots: HealthSnapshot[] }

GET    /api/v1/connectors/{id}/health-snapshots  // 获取最近健康快照
// Response: { items: HealthSnapshot[] }

GET    /api/v1/connectors/{id}/health-history?hours={hours}  // 获取健康历史
// Response: { timeline: HealthTimelinePoint[] }

// 变更提案
GET    /api/v1/connectors/{id}/change-proposals?status={status}  // 获取提案列表
// Response: { items: ChangeProposal[] }

GET    /api/v1/connectors/{id}/change-proposals/{proposalId}  // 获取提案详情
// Response: ChangeProposal

POST   /api/v1/connectors/{id}/change-proposals/{proposalId}/approve  // 批准提案
// Request: { reason?: string }
// Response: { draftId: string, message: string }

POST   /api/v1/connectors/{id}/change-proposals/{proposalId}/reject  // 拒绝提案
// Request: { reason: string }
// Response: { message: string }

POST   /api/v1/connectors/{id}/change-proposals/{proposalId}/defer  // 暂缓提案
// Request: { reason?: string }
// Response: { message: string }
```

### 1.8 数据模型

```typescript
// 数据库表
type MetadataSnapshot = {
  id: string                    // snap_xxx
  connectorVersionId: string
  checkedAt: string
  sourceDigest: string          // SHA-256(元数据内容)
  
  tables: TableMetadata[]
  
  status: 'completed' | 'failed'
  errorMessage?: string
  durationMs: number
  
  createdBy: string
  createdAt: string
}

type TableMetadata = {
  tableName: string
  tableType: 'TABLE' | 'VIEW'
  columns: ColumnMetadata[]
  primaryKeys: string[]
  foreignKeys: ForeignKeyMetadata[]
  indexes: IndexMetadata[]
  rowCount?: number
  createdAt?: string
  updatedAt?: string
  comment?: string
}

type ColumnMetadata = {
  columnName: string
  dataType: string              // VARCHAR, INT, DECIMAL, etc.
  maxLength?: number
  precision?: number
  scale?: number
  isNullable: boolean
  defaultValue?: string
  isPrimaryKey: boolean
  isAutoIncrement: boolean
  comment?: string
}

type ForeignKeyMetadata = {
  constraintName: string
  columnName: string
  referencedTable: string
  referencedColumn: string
  onDelete: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION'
  onUpdate: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION'
}

type IndexMetadata = {
  indexName: string
  columns: string[]
  isUnique: boolean
  indexType: 'BTREE' | 'HASH' | 'FULLTEXT'
}

type HealthSnapshot = {
  id: string
  connectorVersionId: string
  checkedAt: string
  
  layer: 'config' | 'connectivity' | 'auth' | 'capability' | 'live'
  status: 'healthy' | 'degraded' | 'unhealthy'
  latencyMs?: number
  errorCode?: string
  errorMessage?: string
  
  evidenceRef: string           // 证据文件路径或日志 ID
  
  createdBy: string             // 系统或用户
  createdAt: string
}

type ChangeProposal = {
  id: string                    // prop_xxx
  discoveryRunId: string
  connectorVersionId: string
  
  changeType: 'table-added' | 'table-removed' | 'column-added' | 'column-removed' | 'column-modified' | 'constraint-changed'
  affectedTables: string[]
  
  beforeDigest: string
  afterDigest: string
  
  changeDetails: {
    added?: TableMetadata[]
    removed?: TableMetadata[]
    modified?: ColumnDiff[]
  }
  
  compatibilityResult: 'compatible' | 'partially-compatible' | 'incompatible'
  compatibilityNotes: string[]
  
  riskDelta: 'low' | 'medium' | 'high'
  riskNotes: string[]
  
  reviewStatus: 'pending' | 'approved' | 'rejected' | 'deferred'
  reviewedBy?: string
  reviewedAt?: string
  reviewReason?: string
  
  createdDraftId?: string       // 批准后创建的 Draft
  
  createdAt: string
  updatedAt: string
}
```

---

## 2. Schema Studio 详细设计

### 2.1 功能概述

Schema Studio 是**数据模型定义的管理工作台**，支持四种元数据来源：
1. 从 Connector 反向生成（数据库 → Schema）
2. 手动创建（空白 → Schema）
3. 导入外部文件（JSON Schema / OpenAPI / GraphQL → Schema）
4. AI 辅助生成（需求文档 → Schema）

### 2.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Schema Studio                                               │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - schema.user-profile                                │   │
│  │ - schema.order                                       │   │
│  │ - schema.product                                     │   │
│  │ [+ 新建 Schema]                                       │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Schema 详情                                           │   │
│  │                                                       │   │
│  │ [元数据来源] [可视化编辑] [JSON 编辑] [校验] [版本]   │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 2.3 元数据来源 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  元数据来源                                                  │
│                                                               │
│  选择来源方式                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ○ 从数据库反向生成（推荐）                               │ │
│  │ ○ 手动创建空白 Schema                                    │ │
│  │ ○ 导入外部定义文件                                       │ │
│  │ ○ AI 辅助生成                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 从数据库反向生成                                          │ │
│  │                                                          │ │
│  │ 选择连接器:                                               │ │
│  │ [connector.db.production ▼]  [版本: v1.2.0]             │ │
│  │                                                          │ │
│  │ 选择表:                                                   │ │
│  │ [✓] users                                                │ │
│  │ [✓] orders                                               │ │
│  │ [✓] products                                             │ │
│  │ [ ] temp_logs                                            │ │
│  │ ...                                                      │ │
│  │                                                          │ │
│  │ 映射规则:                                                 │ │
│  │ 表名 → Schema 名称: [users → UserProfile]               │ │
│  │ 字段类型映射:                                             │ │
│  │   INT → integer                                          │ │
│  │   VARCHAR → string                                       │ │
│  │   DECIMAL → number                                       │ │
│  │   DATETIME → string (format: date-time)                 │ │
│  │                                                          │ │
│  │ [预览映射结果]                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  映射预览                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 数据库表: users                                          │ │
│  │ ↓                                                        │ │
│  │ Schema: UserProfile                                      │ │
│  │ {                                                        │ │
│  │   "type": "object",                                      │ │
│  │   "properties": {                                        │ │
│  │     "id": { "type": "integer", "description": "主键" }, │ │
│  │     "username": { "type": "string", "maxLength": 50 },  │ │
│  │     "email": { "type": "string", "format": "email" },   │ │
│  │     "created_at": { "type": "string", "format": "date-time" } │
│  │   },                                                     │ │
│  │   "required": ["id", "username", "email"]               │ │
│  │ }                                                        │ │
│  │                                                          │ │
│  │ [✓ 确认并导入] [✗ 取消] [✎ 调整映射规则]                │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **选择来源方式**
   - 用户选择一种方式（默认推荐"从数据库反向生成"）
   - 页面动态切换为对应的配置表单

2. **从数据库反向生成**
   - 用户选择 Connector（下拉列表显示可用的 Connector 资产）
   - 前端调用 `GET /api/v1/connectors/{connectorId}/metadata-snapshots/latest`
   - 显示可用的表列表（来自最新元数据快照）
   - 用户勾选要导入的表
   - 配置映射规则（表名 → Schema 名称、字段类型映射）
   - 点击 [预览映射结果]
   - 前端调用 `POST /api/v1/studio/schema/preview-mapping`
   - 显示生成的 JSON Schema 预览
   - 用户确认后点击 [✓ 确认并导入]
   - 前端调用 `POST /api/v1/studio/schema/import-from-connector`
   - 后端创建 Schema Draft，内容填充为生成的 JSON Schema

3. **手动创建空白 Schema**
   - 用户点击 [手动创建空白 Schema]
   - 页面切换到 JSON 编辑 Tab
   - 显示空白 JSON Schema 模板
   - 用户手动编辑

4. **导入外部定义文件**
   - 用户点击 [导入外部定义文件]
   - 显示文件上传区域
   - 用户选择文件格式（JSON Schema / OpenAPI / GraphQL / Avro）
   - 用户上传文件
   - 前端调用 `POST /api/v1/studio/schema/import-file`
   - 后端解析文件，转换为 JSON Schema
   - 显示转换结果预览
   - 用户确认后创建 Draft

5. **AI 辅助生成**
   - 用户点击 [AI 辅助生成]
   - 显示需求文档上传区域
   - 用户上传需求文档（PDF / Word / Markdown）
   - 用户输入补充说明（可选）
   - 点击 [开始生成]
   - 前端调用 `POST /api/v1/ai/schema-generate`
   - 后端创建 AI 任务，返回 taskId
   - 前端轮询任务状态 `GET /api/v1/ai/tasks/{taskId}`
   - 任务完成后显示生成的 Schema 草稿
   - 用户可编辑调整
   - 确认后创建 Draft

### 2.4 可视化编辑 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  可视化编辑                                                  │
│                                                               │
│  Schema 名称: [UserProfile                          ]        │
│  描述:       [用户资料数据结构                        ]        │
│                                                               │
│  字段定义                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 字段名      | 类型     | 必填 | 约束        | 操作     │ │
│  │-------------|----------|------|--------------|----------│ │
│  │ id          | integer  | ✓    | 主键         | [编辑][删除] │ │
│  │ username    | string   | ✓    | maxLength:50 | [编辑][删除] │ │
│  │ email       | string   | ✓    | format:email | [编辑][删除] │ │
│  │ age         | integer  |      | min:0, max:150 | [编辑][删除] │ │
│  │ created_at  | string   | ✓    | format:date-time | [编辑][删除] │ │
│  │ [+ 添加字段]                                             │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  嵌套对象                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ address (object)                                        │ │
│  │ ├─ street (string, required)                           │ │
│  │ ├─ city (string, required)                             │ │
│  │ └─ zipCode (string, pattern: ^\d{6}$)                  │ │
│  │ [+ 添加嵌套对象]                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  数组字段                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ tags (array of string)                                  │ │
│  │ [+ 添加数组字段]                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  实时校验                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ✓ Schema 语法正确                                       │ │
│  │ ✓ 所有必填字段已定义                                    │ │
│  │ ⚠ 建议为 age 字段添加 description                      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **添加字段**
   - 点击 [+ 添加字段] 按钮
   - 弹出字段编辑对话框
   - 用户填写：字段名、类型、是否必填、约束（maxLength、min、max、pattern 等）
   - 点击 [确定]
   - 前端实时更新可视化表格和 JSON Schema

2. **编辑字段**
   - 点击 [编辑] 按钮
   - 弹出字段编辑对话框（预填当前值）
   - 用户修改后点击 [确定]
   - 前端实时更新

3. **删除字段**
   - 点击 [删除] 按钮
   - 弹出确认对话框
   - 用户确认后前端删除字段

4. **添加嵌套对象**
   - 点击 [+ 添加嵌套对象] 按钮
   - 弹出对象编辑对话框
   - 用户填写对象名、描述
   - 在对象内继续添加字段
   - 支持多层嵌套

5. **添加数组字段**
   - 点击 [+ 添加数组字段] 按钮
   - 弹出数组编辑对话框
   - 用户填写字段名、元素类型
   - 可配置数组约束（minItems、maxItems、uniqueItems）

6. **实时校验**
   - 每次编辑后，前端自动校验 Schema 语法
   - 显示校验结果（错误、警告、建议）
   - 错误时阻止保存，警告和建议可忽略

### 2.5 JSON 编辑 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  JSON 编辑                                                   │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ {                                                       │ │
│  │   "$schema": "https://json-schema.org/draft/2020-12/schema", │ │
│  │   "type": "object",                                     │ │
│  │   "properties": {                                       │ │
│  │     "id": {                                             │ │
│  │       "type": "integer",                                │ │
│  │       "description": "主键"                             │ │
│  │     },                                                  │ │
│  │     "username": {                                       │ │
│  │       "type": "string",                                 │ │
│  │       "maxLength": 50                                   │ │
│  │     },                                                  │ │
│  │     "email": {                                          │ │
│  │       "type": "string",                                 │ │
│  │       "format": "email"                                 │ │
│  │     }                                                   │ │
│  │   },                                                    │ │
│  │   "required": ["id", "username", "email"]              │ │
│  │ }                                                       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  语法检查                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ✓ JSON 语法正确                                         │ │
│  │ ✓ 符合 JSON Schema 2020-12 规范                         │ │
│  │ 行 12, 列 5: 建议添加 description                       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [格式化] [验证 Schema] [同步到可视化编辑]                   │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **编辑 JSON**
   - 用户在文本编辑器中直接修改 JSON Schema
   - 前端实时检查 JSON 语法
   - 语法错误时显示红色下划线和错误提示

2. **格式化**
   - 点击 [格式化] 按钮
   - 前端自动缩进和对齐 JSON

3. **验证 Schema**
   - 点击 [验证 Schema] 按钮
   - 前端调用 `POST /api/v1/studio/schema/validate`
   - 后端检查：
     - JSON Schema 语法
     - 类型定义完整性
     - 约束合理性
   - 返回验证结果

4. **同步到可视化编辑**
   - 点击 [同步到可视化编辑] 按钮
   - 前端将 JSON 解析为可视化结构
   - 切换到可视化编辑 Tab

### 2.6 校验 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  校验                                                        │
│                                                               │
│  校验配置                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 校验器版本: [Schema Validator v1.2 ▼]                   │ │
│  │ 校验模式:                                               │ │
│  │ [✓] 语法检查                                            │ │
│  │ [✓] 类型完整性                                          │ │
│  │ [✓] 约束合理性                                          │ │
│  │ [✓] 与数据库元数据一致性（如适用）                       │ │
│  │ [ ] 与 Ontology 术语映射一致性（如适用）                 │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  校验结果                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 校验时间: 2026-11-06 10:30:45                           │ │
│  │ 校验器: Schema Validator v1.2                           │ │
│  │ 状态: ✗ 失败                                            │ │
│  │                                                          │ │
│  │ 错误 (2):                                               │ │
│  │ ├─ 行 15: 字段 "age" 缺少 description                 │ │
│  │ └─ 行 23: 字段 "email" 的 format 应为 "email"         │ │
│  │                                                          │ │
│  │ 警告 (1):                                               │ │
│  │ └─ 行 30: 建议为 "created_at" 添加 readOnly 标记      │ │
│  │                                                          │ │
│  │ [AI 诊断] [修复建议]                                    │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  校验历史                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 时间              | 状态   | 错误 | 警告 | 操作        │ │
│  │───────────────────|--------|------|------|-------------│ │
│  │ 2026-11-06 10:30  | ✗ 失败 | 2    | 1    | [查看]      │ │
│  │ 2026-11-06 09:15  | ✓ 通过 | 0    | 0    | [查看]      │ │
│  │ 2026-11-05 16:20  | ✗ 失败 | 3    | 2    | [查看]      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **配置校验规则**
   - 用户选择校验器版本
   - 勾选要执行的校验项
   - 保存到 Draft

2. **运行校验**
   - 点击 [运行校验] 按钮（在操作栏）
   - 前端调用 `POST /api/v1/studio/drafts/{draftId}/validate`
   - 后端执行选定的校验规则
   - 返回校验结果（错误、警告、建议）

3. **AI 诊断**
   - 点击 [AI 诊断] 按钮
   - 前端调用 `POST /api/v1/ai/error-diagnose`
   - 后端将校验错误发送给 AI
   - AI 返回：
     - 错误原因解释
     - 修复建议
     - 相关文档链接
   - 显示在对话框中

4. **应用修复建议**
   - 点击 [修复建议] 按钮
   - 显示 AI 推荐的修复方案
   - 用户选择要应用的修复
   - 前端自动修改 JSON Schema
   - 重新运行校验

5. **查看校验历史**
   - 前端调用 `GET /api/v1/studio/drafts/{draftId}/validations`
   - 显示历史校验记录
   - 点击 [查看] 查看详细信息

### 2.7 AI 辅助功能集成

**场景 1：元数据抓取后的智能映射**

```typescript
// 用户操作：从数据库导入表结构
// 触发时机：用户在"元数据来源" Tab 点击 [预览映射结果]

// 前端调用
POST /api/v1/ai/metadata-map
{
  "connectorId": "connector.db.production",
  "tables": ["users", "orders"],
  "mappingRules": {
    "tableNamePattern": "camelCase",
    "fieldNamePattern": "camelCase",
    "typeMapping": {
      "INT": "integer",
      "VARCHAR": "string",
      "DECIMAL": "number"
    }
  }
}

// 后端处理
1. 从 Connector 获取元数据快照
2. 提取指定表的结构
3. 调用 AI 服务：
   - 输入：表结构 + 映射规则
   - AI 分析字段语义（如 "created_at" → "创建时间"）
   - AI 生成 description
   - AI 推荐约束（如 "email" → format: "email"）
4. 返回映射结果

// 响应
{
  "mappings": [
    {
      "tableName": "users",
      "schemaName": "UserProfile",
      "fields": [
        {
          "columnName": "id",
          "fieldName": "id",
          "type": "integer",
          "description": "用户唯一标识",
          "constraints": { "primaryKey": true }
        },
        {
          "columnName": "email",
          "fieldName": "email",
          "type": "string",
          "description": "用户邮箱地址",
          "constraints": { "format": "email", "maxLength": 255 }
        }
      ]
    }
  ],
  "confidence": 0.92,
  "aiExplanation": "基于字段命名和数据库注释，AI 推荐以下映射..."
}
```

**场景 2：Schema 设计建议**

```typescript
// 用户操作：在可视化编辑或 JSON 编辑后
// 触发时机：用户点击 [AI 设计建议] 按钮

// 前端调用
POST /api/v1/ai/design-suggest
{
  "schemaId": "schema.user-profile",
  "draftId": "draft_xxx",
  "schemaContent": { /* 当前 Schema */ }
}

// 后端处理
1. 获取当前 Schema 草稿内容
2. 调用 AI 服务：
   - 输入：Schema 结构
   - AI 分析：
     - 字段命名规范性
     - 类型选择合理性
     - 约束完整性
     - 是否缺少 description
     - 是否有冗余字段
     - 是否符合最佳实践
3. 返回建议列表

// 响应
{
  "suggestions": [
    {
      "type": "missing-description",
      "severity": "warning",
      "path": "$.properties.age",
      "message": "字段 'age' 缺少 description",
      "fix": "添加 \"description\": \"用户年龄\""
    },
    {
      "type": "naming-convention",
      "severity": "info",
      "path": "$.properties.created_at",
      "message": "字段名 'created_at' 使用下划线命名，建议改为驼峰式 'createdAt'",
      "fix": "重命名为 'createdAt'"
    },
    {
      "type": "constraint-recommendation",
      "severity": "suggestion",
      "path": "$.properties.email",
      "message": "建议为 email 字段添加 maxLength 约束",
      "fix": "添加 \"maxLength\": 255"
    }
  ],
  "overallScore": 85,
  "aiExplanation": "Schema 整体设计良好，但有 3 处可优化..."
}
```

### 2.8 API 规格

```typescript
// Schema 资产管理
POST   /api/v1/assets                          // 创建 Schema 资产
GET    /api/v1/assets/{id}                      // 获取 Schema 详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 元数据导入
POST   /api/v1/studio/schema/import-from-connector  // 从 Connector 导入
// Request: { connectorId: string, connectorVersionId: string, tables: string[], mappingRules: MappingRules }
// Response: { draftId: string, generatedSchema: JsonSchema, mappingReport: MappingReport }

POST   /api/v1/studio/schema/import-file       // 导入外部文件
// Request: { format: 'json-schema' | 'openapi' | 'graphql' | 'avro', fileContent: string }
// Response: { draftId: string, convertedSchema: JsonSchema, conversionNotes: string[] }

POST   /api/v1/studio/schema/preview-mapping   // 预览映射结果
// Request: { connectorId: string, tables: string[], mappingRules: MappingRules }
// Response: { preview: JsonSchema, mappingDetails: MappingDetail[] }

// 校验
POST   /api/v1/studio/drafts/{draftId}/validate  // 运行校验
// Request: { validatorVersion: string, checks: string[] }
// Response: { validationId: string, status: 'passed' | 'failed', errors: ValidationError[], warnings: ValidationWarning[] }

GET    /api/v1/studio/drafts/{draftId}/validations  // 获取校验历史
// Response: { items: ValidationRun[] }

// AI 辅助
POST   /api/v1/ai/schema-generate              // AI 生成 Schema
// Request: { documentId: string, additionalContext?: string }
// Response: { taskId: string }

POST   /api/v1/ai/metadata-map                 // AI 智能映射
// Request: { connectorId: string, tables: string[], mappingRules: MappingRules }
// Response: { mappings: TableMapping[], confidence: number, aiExplanation: string }

POST   /api/v1/ai/design-suggest               // AI 设计建议
// Request: { schemaContent: JsonSchema }
// Response: { suggestions: DesignSuggestion[], overallScore: number, aiExplanation: string }

POST   /api/v1/ai/error-diagnose               // AI 错误诊断
// Request: { validationErrors: ValidationError[], schemaContent: JsonSchema }
// Response: { diagnoses: ErrorDiagnosis[], fixSuggestions: FixSuggestion[] }

GET    /api/v1/ai/tasks/{taskId}               // 获取 AI 任务状态
// Response: { taskId: string, status: 'pending' | 'running' | 'completed' | 'failed', result?: unknown }
```

### 2.9 数据模型

```typescript
type SchemaAsset = {
  id: string                    // schema.user-profile
  kind: 'Schema'
  name: string
  
  // Schema 特有字段
  schemaDialect: 'json-schema-2020-12' | 'json-schema-draft-07'
  rootUri?: string              // Schema 的官方 URI
  
  // 元数据来源
  metadataSource: SchemaMetadataSource
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

type SchemaMetadataSource = {
  sourceType: 'connector' | 'manual' | 'import' | 'ai'
  
  connectorRef?: {
    connectorId: string
    connectorVersionId: string
    tables: string[]
    schemaFilter?: string
  }
  
  importFile?: {
    format: 'json-schema' | 'openapi' | 'graphql' | 'avro'
    fileName: string
    contentDigest: string
  }
  
  aiGeneration?: {
    taskId: string
    promptDocumentId?: string
    modelVersion: string
    confidence: number
  }
}

type ValidationRun = {
  id: string                    // val_xxx
  draftId: string
  validatorVersion: string
  
  checks: string[]              // 执行的校验项
  
  status: 'passed' | 'failed'
  errors: ValidationError[]
  warnings: ValidationWarning[]
  suggestions: ValidationSuggestion[]
  
  durationMs: number
  createdBy: string
  createdAt: string
}

type ValidationError = {
  path: string                  // JSON Path
  code: string                  // 错误代码
  message: string
  severity: 'error'
  context?: Record<string, unknown>
}

type ValidationWarning = {
  path: string
  code: string
  message: string
  severity: 'warning'
}

type ValidationSuggestion = {
  path: string
  code: string
  message: string
  severity: 'suggestion'
  fix?: string
}
```

---

## 3. Ontology Studio 详细设计

### 3.1 功能概述

Ontology Studio 是**本体模型管理的工作台**，负责：
- 定义领域对象和关系
- 管理术语映射（Schema 字段 → Ontology 术语）
- 支持从 Schema 自动生成 Ontology 草稿
- AI 辅助术语匹配

### 3.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Ontology Studio                                             │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - ontology.manufacturing                             │   │
│  │ - ontology.supply-chain                              │   │
│  │ - ontology.finance                                   │   │
│  │ [+ 新建本体]                                          │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Ontology 详情                                         │   │
│  │                                                       │   │
│  │ [对象类型] [关系定义] [术语映射] [校验] [版本]        │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 3.3 对象类型 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  对象类型                                                    │
│                                                               │
│  ┌─────────────────────────────┐  ┌───────────────────────┐ │
│  │ 对象类型列表                │  │ 对象详情              │ │
│  │                             │  │                       │ │
│  │ [BusinessObject]           │  │ 名称: BusinessObject  │ │
│  │ [User]                      │  │ URI: domain:BusinessObject │ │
│  │ [Order]                     │  │ 描述: 业务对象基类    │ │
│  │ [Product]                   │  │                       │ │
│  │ [+ 新建对象类型]            │  │ 属性:                 │ │
│  │                             │  │ - id (string, required) │ │
│  │                             │  │ - name (string)       │ │
│  │                             │  │ - createdAt (datetime) │ │
│  │                             │  │ [+ 添加属性]          │ │
│  │                             │  │                       │ │
│  │                             │  │ 关系:                 │ │
│  │                             │  │ - hasOrder → Order    │ │
│  │                             │  │ - ownsProduct → Product │ │
│  │                             │  │ [+ 添加关系]          │ │
│  │                             │  │                       │ │
│  │                             │  │ [保存] [删除]         │ │
│  │                             │  └───────────────────────┘ │
│  └─────────────────────────────┘                            │
│                                                               │
│  可视化关系图                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ [SVG 关系图：显示对象类型之间的关系]                    │ │
│  │                                                          │ │
│  │   BusinessObject ──hasOrder──→ Order                    │ │
│  │        │                          │                     │ │
│  │        │                          │                     │ │
│  │        └──ownsProduct──→ Product  └──contains──→ OrderItem │ │
│  │                                                          │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **新建对象类型**
   - 点击 [+ 新建对象类型] 按钮
   - 弹出对话框：
     - 名称：[输入框]
     - URI：[自动生成 domain:{Name}]
     - 描述：[文本框]
     - 父对象：[下拉选择，可选]
   - 点击 [确定]
   - 前端在左侧列表添加新对象
   - 右侧显示详情编辑区

2. **编辑对象属性**
   - 点击 [+ 添加属性] 按钮
   - 弹出属性编辑对话框：
     - 属性名：[输入框]
     - 类型：[下拉选择：string / integer / number / boolean / datetime / object / array]
     - 是否必填：[复选框]
     - 约束：[根据类型动态显示：maxLength、min、max、pattern 等]
     - 描述：[文本框]
   - 点击 [确定]
   - 前端更新属性列表

3. **编辑对象关系**
   - 点击 [+ 添加关系] 按钮
   - 弹出关系编辑对话框：
     - 关系名：[输入框]
     - 目标对象：[下拉选择]
     - 基数：[下拉选择：1:1 / 1:N / N:1 / N:M]
     - 是否必填：[复选框]
     - 描述：[文本框]
   - 点击 [确定]
   - 前端更新关系列表和可视化图

4. **查看可视化关系图**
   - 前端使用 SVG 渲染对象类型之间的关系
   - 支持缩放、拖拽
   - 点击节点高亮相关关系

### 3.4 术语映射 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  术语映射                                                    │
│                                                               │
│  映射来源                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 选择 Schema: [schema.user-profile ▼]  [版本: v1.0.0]   │ │
│  │                                                          │ │
│  │ [从 Schema 导入字段] [AI 自动匹配]                      │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  映射列表                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ Schema 字段       | Ontology 术语     | 关系   | 置信度 | 状态   │ │
│  │-------------------|-------------------|--------|--------|--------│ │
│  │ id                | BusinessObject.id | exactMatch | 1.0    | ✓ 已确认 │ │
│  │ username          | User.name         | exactMatch | 0.95   | ✓ 已确认 │ │
│  │ email             | User.emailAddress | closeMatch | 0.88   | ⏳ 待评审 │ │
│  │ age               | ?                 | -        | -      | ✗ 未映射 │ │
│  │ [+ 手动映射]                                             │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  AI 匹配建议                                                  │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ Schema 字段: email                                       │ │
│  │ ↓                                                        │ │
│  │ 推荐术语: User.emailAddress                             │ │
│  │ 关系类型: closeMatch                                    │ │
│  │ 置信度: 0.88                                            │ │
│  │ 理由: "email" 字段与 "emailAddress" 术语语义相近，但   │ │
│  │       命名不完全一致                                     │ │
│  │                                                          │ │
│  │ [✓ 接受] [✗ 拒绝] [✎ 修改后接受]                       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  映射统计                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 总字段数: 12                                             │ │
│  │ 已映射: 10 (83%)                                        │ │
│  │ 待评审: 2                                                │ │
│  │ 未映射: 2                                                │ │
│  │ 平均置信度: 0.91                                         │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **从 Schema 导入字段**
   - 选择 Schema 资产
   - 点击 [从 Schema 导入字段] 按钮
   - 前端调用 `GET /api/v1/assets/{schemaId}/versions/{versionId}/content`
   - 提取所有字段
   - 显示在映射列表中（状态为"未映射"）

2. **AI 自动匹配**
   - 点击 [AI 自动匹配] 按钮
   - 前端调用 `POST /api/v1/ai/ontology-match`
   - 后端将 Schema 字段和 Ontology 术语发送给 AI
   - AI 分析语义相似度，推荐匹配
   - 返回匹配建议（字段 → 术语、关系类型、置信度、理由）
   - 显示在"AI 匹配建议"区域
   - 用户逐条评审：
     - [✓ 接受]：创建映射记录
     - [✗ 拒绝]：标记为不匹配
     - [✎ 修改后接受]：调整术语或关系类型后接受

3. **手动映射**
   - 点击 [+ 手动映射] 按钮
   - 弹出映射编辑对话框：
     - Schema 字段：[下拉选择]
     - Ontology 术语：[下拉选择或输入新术语]
     - 关系类型：[下拉选择：exactMatch / closeMatch / relatedMatch]
     - 置信度：[滑块 0-1]
     - 证据：[文本框，说明映射理由]
   - 点击 [确定]
   - 创建映射记录

4. **评审映射**
   - 在映射列表中点击"待评审"的映射
   - 显示映射详情和 AI 建议
   - 用户选择：
     - [✓ 确认]：状态变为"已确认"
     - [✗ 拒绝]：状态变为"已拒绝"
     - [↩ 重置]：状态变为"待评审"

5. **查看映射统计**
   - 前端实时计算并显示统计数据
   - 包括：总字段数、已映射数、待评审数、未映射数、平均置信度

### 3.5 AI 辅助功能集成

**场景：Ontology 术语自动匹配**

```typescript
// 用户操作：点击 [AI 自动匹配] 按钮
// 触发时机：用户已导入 Schema 字段

// 前端调用
POST /api/v1/ai/ontology-match
{
  "schemaId": "schema.user-profile",
  "schemaVersionId": "av_xxx",
  "ontologyId": "ontology.manufacturing",
  "ontologyVersionId": "draft_yyy",
  "fields": [
    { "name": "id", "type": "integer", "description": "主键" },
    { "name": "username", "type": "string", "description": "用户名" },
    { "name": "email", "type": "string", "description": "邮箱" }
  ],
  "terms": [
    { "uri": "domain:BusinessObject.id", "label": "ID", "definition": "唯一标识符" },
    { "uri": "domain:User.name", "label": "名称", "definition": "用户名称" },
    { "uri": "domain:User.emailAddress", "label": "邮箱地址", "definition": "用户邮箱" }
  ]
}

// 后端处理
1. 获取 Schema 字段列表
2. 获取 Ontology 术语列表
3. 调用 AI 服务：
   - 输入：字段 + 术语
   - AI 分析：
     - 字段名与术语标签的文本相似度
     - 字段类型与术语数据类型的兼容性
     - 字段描述与术语定义的语义相似度
     - 上下文关系（如 "email" 和 "emailAddress"）
   - AI 输出：匹配建议列表
4. 返回匹配结果

// 响应
{
  "matches": [
    {
      "field": "id",
      "term": "domain:BusinessObject.id",
      "relationType": "exactMatch",
      "confidence": 1.0,
      "reasoning": "字段名和术语标签完全一致，类型兼容"
    },
    {
      "field": "username",
      "term": "domain:User.name",
      "relationType": "exactMatch",
      "confidence": 0.95,
      "reasoning": "字段名 'username' 与术语 'name' 语义相近，在用户上下文中可视为精确匹配"
    },
    {
      "field": "email",
      "term": "domain:User.emailAddress",
      "relationType": "closeMatch",
      "confidence": 0.88,
      "reasoning": "字段名 'email' 与术语 'emailAddress' 命名不一致，但语义相同"
    }
  ],
  "unmatchedFields": ["age"],
  "unmatchedTerms": ["domain:Order.totalAmount"],
  "overallConfidence": 0.94
}
```

### 3.6 API 规格

```typescript
// Ontology 资产管理
POST   /api/v1/assets                          // 创建 Ontology 资产
GET    /api/v1/assets/{id}                      // 获取 Ontology 详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 对象类型管理
POST   /api/v1/studio/ontology/{draftId}/object-types  // 创建对象类型
// Request: { name: string, uri: string, description: string, parentTypeId?: string }
// Response: { objectTypeId: string }

PUT    /api/v1/studio/ontology/{draftId}/object-types/{objectTypeId}  // 更新对象类型
// Request: { name?: string, description?: string, properties?: Property[], relations?: Relation[] }
// Response: { updated: boolean }

DELETE /api/v1/studio/ontology/{draftId}/object-types/{objectTypeId}  // 删除对象类型
// Response: { deleted: boolean }

// 术语映射
POST   /api/v1/studio/ontology/{draftId}/mappings  // 创建映射
// Request: { schemaFieldId: string, ontologyTermUri: string, relationType: 'exactMatch' | 'closeMatch' | 'relatedMatch', confidence: number, evidence: string }
// Response: { mappingId: string }

PUT    /api/v1/studio/ontology/{draftId}/mappings/{mappingId}  // 更新映射
// Request: { relationType?: string, confidence?: number, reviewStatus?: 'pending' | 'confirmed' | 'rejected' }
// Response: { updated: boolean }

GET    /api/v1/studio/ontology/{draftId}/mappings  // 获取映射列表
// Response: { items: OntologyMapping[] }

// AI 辅助
POST   /api/v1/ai/ontology-match                 // AI 术语匹配
// Request: { schemaId: string, schemaVersionId: string, ontologyId: string, ontologyVersionId: string, fields: SchemaField[], terms: OntologyTerm[] }
// Response: { matches: TermMatch[], unmatchedFields: string[], unmatchedTerms: string[], overallConfidence: number }

// 校验
POST   /api/v1/studio/drafts/{draftId}/validate  // 运行校验
// Request: { validatorVersion: string, checks: string[] }
// Response: { validationId: string, status: 'passed' | 'failed', errors: ValidationError[], warnings: ValidationWarning[] }
```

### 3.7 数据模型

```typescript
type OntologyAsset = {
  id: string                    // ontology.manufacturing
  kind: 'Ontology'
  name: string
  
  // Ontology 特有字段
  baseUri: string               // domain:
  ontologyDialect: 'owl-2' | 'rdfs' | 'custom'
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

type ObjectType = {
  id: string
  draftId: string
  
  name: string
  uri: string                   // domain:BusinessObject
  description: string
  
  parentTypeId?: string         // 继承自哪个对象类型
  
  properties: Property[]
  relations: Relation[]
  
  createdBy: string
  createdAt: string
  updatedAt: string
}

type Property = {
  name: string
  dataType: 'string' | 'integer' | 'number' | 'boolean' | 'datetime' | 'object' | 'array'
  isRequired: boolean
  constraints?: {
    maxLength?: number
    minLength?: number
    minimum?: number
    maximum?: number
    pattern?: string
    enum?: string[]
  }
  description?: string
}

type Relation = {
  name: string
  targetObjectTypeId: string
  cardinality: '1:1' | '1:N' | 'N:1' | 'N:M'
  isRequired: boolean
  description?: string
}

type OntologyTerm = {
  id: string
  ontologyVersionId: string
  
  stableUri: string             // domain:User.emailAddress
  termVersionId: string
  
  label: string                 // 邮箱地址
  definition: string            // 用户的电子邮箱地址
  status: 'active' | 'deprecated'
  replacedByTermVersionId?: string
  
  dataType?: string             // 对应的数据类型
  
  createdBy: string
  createdAt: string
}

type OntologyMapping = {
  id: string
  draftId: string
  
  schemaFieldPath: string       // $.properties.email
  ontologyTermUri: string       // domain:User.emailAddress
  
  relationType: 'exactMatch' | 'closeMatch' | 'relatedMatch'
  confidence: number            // 0-1
  
  reviewStatus: 'pending' | 'confirmed' | 'rejected'
  reviewedBy?: string
  reviewedAt?: string
  
  evidence?: string             // 映射理由
  
  createdBy: string
  createdAt: string
  updatedAt: string
}
```

---

## 4. Tool Studio 详细设计

### 4.1 功能概述

Tool Studio 是**外部工具/函数资产的管理工作台**，负责：
- 定义工具的运行时绑定（runtimeToolName）
- 配置输入输出 Schema（JSON Schema 2020-12）
- 管理风险级别和超时设置
- 固定夹具测试（不调用真实外部系统）
- 与 Connector 集成（工具通过 Connector 访问外部系统）

### 4.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Tool Studio                                                 │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - tool.read-file                                     │   │
│  │ - tool.query-database                                │   │
│  │ - tool.send-email                                    │   │
│  │ [+ 新建工具]                                          │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Tool 详情                                             │   │
│  │                                                       │   │
│  │ [运行契约] [输入输出Schema] [连接器绑定] [固定测试] [校验]│   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 4.3 运行契约 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  运行契约                                                    │
│                                                               │
│  基本信息                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 工具名称: [tool.read-file                        ]       │ │
│  │ 显示名称: [读取文件工具                            ]       │ │
│  │ 运行时名称: [readFile                            ]       │ │
│  │ 描述:     [读取指定路径的文件内容                  ]       │ │
│  │ 负责人:   [李四                                    ]       │ │
│  │ 标签:     [file, read, utility                     ]       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  运行时配置                                                   │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 风险级别: [只读 ▼]                                       │ │
│  │   ○ 只读 (read-only)                                    │ │
│  │   ○ 受控写入 (managed-write)                            │ │
│  │   ○ 仅推荐 (recommend-only)                             │ │
│  │                                                          │ │
│  │ 超时时间: [10000] 毫秒                                   │ │
│  │ 重试次数: [3]                                            │ │
│  │ 并发限制: [10]                                           │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  副作用声明                                                   │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 该工具是否会：                                           │ │
│  │ [ ] 修改文件系统                                        │ │
│  │ [ ] 调用外部 API                                        │ │
│  │ [ ] 写入数据库                                          │ │
│  │ [ ] 发送消息/邮件                                       │ │
│  │ [✓] 无副作用                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  依赖声明                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 该工具依赖以下资产：                                     │ │
│  │ - connector.file-system @ v1.0.0                        │ │
│  │ - schema.file-path @ v2.1.0                             │ │
│  │ [+ 添加依赖]                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **配置运行时名称**
   - 用户输入 `runtimeToolName`（如 `readFile`）
   - 前端验证命名规范（驼峰式、不包含特殊字符）
   - 运行时名称用于 Skill 调用时的标识

2. **设置风险级别**
   - 用户选择风险级别：
     - **只读**：不修改任何外部状态
     - **受控写入**：可能修改外部状态，但有严格限制
     - **仅推荐**：只返回建议，不执行实际操作
   - 风险级别影响后续的审批流程和权限控制

3. **声明副作用**
   - 用户勾选工具可能的副作用
   - 副作用信息用于：
     - 安全审计
     - 运行时监控
     - 权限评估

4. **添加依赖**
   - 点击 [+ 添加依赖] 按钮
   - 弹出依赖选择对话框：
     - 资产类型：[Connector / Schema / Ontology / Tool]
     - 资产 ID：[下拉选择]
     - 版本：[精确版本号]
     - 依赖类型：[hard / soft]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/dependencies`
   - 后端校验依赖版本是否存在且有效

### 4.4 输入输出 Schema Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  输入输出 Schema                                             │
│                                                               │
│  输入 Schema (Input)                                         │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ {                                                       │ │
│  │   "type": "object",                                     │ │
│  │   "properties": {                                       │ │
│  │     "filePath": {                                       │ │
│  │       "type": "string",                                 │ │
│  │       "description": "文件路径"                         │ │
│  │     },                                                  │ │
│  │     "encoding": {                                       │ │
│  │       "type": "string",                                 │ │
│  │       "enum": ["utf-8", "gbk", "ascii"],               │ │
│  │       "default": "utf-8"                                │ │
│  │     }                                                   │ │
│  │   },                                                    │ │
│  │   "required": ["filePath"]                             │ │
│  │ }                                                       │ │
│  └─────────────────────────────────────────────────────────┘ │
│  [可视化编辑] [JSON 编辑] [验证 Schema]                      │
│                                                               │
│  输出 Schema (Output)                                        │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ {                                                       │ │
│  │   "type": "object",                                     │ │
│  │   "properties": {                                       │ │
│  │     "content": {                                        │ │
│  │       "type": "string",                                 │ │
│  │       "description": "文件内容"                         │ │
│  │     },                                                  │ │
│  │     "size": {                                           │ │
│  │       "type": "integer",                                │ │
│  │       "description": "文件大小（字节）"                 │ │
│  │     },                                                  │ │
│  │     "lastModified": {                                   │ │
│  │       "type": "string",                                 │ │
│  │       "format": "date-time"                             │ │
│  │     }                                                   │ │
│  │   },                                                    │ │
│  │   "required": ["content", "size"]                      │ │
│  │ }                                                       │ │
│  └─────────────────────────────────────────────────────────┘ │
│  [可视化编辑] [JSON 编辑] [验证 Schema]                      │
│                                                               │
│  Schema 兼容性检查                                           │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ✓ 输入 Schema 语法正确                                  │ │
│  │ ✓ 输出 Schema 语法正确                                  │ │
│  │ ✓ 与依赖的 Schema 资产兼容                              │ │
│  │ ⚠ 建议为输出字段添加更多 description                   │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **编辑输入 Schema**
   - 用户选择编辑模式：[可视化编辑] 或 [JSON 编辑]
   - **可视化编辑**：
     - 显示字段列表（字段名、类型、是否必填、约束）
     - 点击 [+ 添加字段] 添加新字段
     - 点击 [编辑] 修改字段属性
     - 点击 [删除] 移除字段
     - 支持嵌套对象和数组类型
   - **JSON 编辑**：
     - 显示 JSON Schema 代码编辑器
     - 用户直接编辑 JSON
     - 实时语法检查
   - 两种模式双向同步

2. **编辑输出 Schema**
   - 与输入 Schema 编辑方式相同
   - 输出 Schema 定义工具返回的数据结构

3. **验证 Schema**
   - 点击 [验证 Schema] 按钮
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/validate-schema`
   - 后端检查：
     - JSON Schema 语法正确性
     - 类型定义完整性
     - 与依赖 Schema 资产的兼容性
   - 返回验证结果

4. **AI 辅助生成 Schema**
   - 点击 [AI 生成] 按钮（在 Schema 编辑器右上角）
   - 弹出对话框：
     - 输入工具描述：[文本框]
     - 输入示例输入：[文本框]
     - 输入示例输出：[文本框]
   - 点击 [生成]
   - 前端调用 `POST /api/v1/ai/tool-schema-generate`
   - AI 根据描述和示例生成 Schema 草稿
   - 用户可编辑调整

### 4.5 连接器绑定 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  连接器绑定                                                  │
│                                                               │
│  该工具需要通过以下连接器访问外部系统：                       │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 连接器 1                                                │ │
│  │ 连接器: [connector.database.production ▼]              │ │
│  │ 版本:   [v1.2.0 ▼]                                      │ │
│  │ 用途:   [查询用户数据表                            ]       │ │
│  │                                                          │ │
│  │ 调用配置:                                                │ │
│  │ - 操作类型: [SELECT ▼]                                  │ │
│  │ - 目标表:   [users ▼]                                   │ │
│  │ - 超时:     [5000 ms]                                   │ │
│  │ - 重试:     [2 次]                                       │ │
│  │                                                          │ │
│  │ [测试连接] [删除]                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 连接器 2                                                │ │
│  │ 连接器: [connector.api.email-service ▼]                │ │
│  │ 版本:   [v2.0.1 ▼]                                      │ │
│  │ 用途:   [发送通知邮件                              ]       │ │
│  │                                                          │ │
│  │ 调用配置:                                                │ │
│  │ - 端点:     [/send-email ▼]                             │ │
│  │ - 方法:     [POST ▼]                                    │ │
│  │ - 超时:     [10000 ms]                                  │ │
│  │ - 重试:     [3 次]                                       │ │
│  │                                                          │ │
│  │ [测试连接] [删除]                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [+ 添加连接器绑定]                                          │
│                                                               │
│  连接测试历史                                                │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 时间              | 连接器          | 状态   | 延迟    │ │
│  │───────────────────|-----------------|--------|---------│ │
│  │ 2026-11-06 10:30  | database.prod   | ✓ 成功 | 23ms   │ │
│  │ 2026-11-06 10:30  | api.email       | ✓ 成功 | 156ms  │ │
│  │ 2026-11-06 09:15  | database.prod   | ✗ 失败 | -      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **添加连接器绑定**
   - 点击 [+ 添加连接器绑定] 按钮
   - 弹出绑定配置对话框：
     - 选择连接器：[下拉列表，显示可用的 Connector 资产]
     - 选择版本：[下拉列表，显示该连接器的所有版本]
     - 用途说明：[文本框]
     - 调用配置：
       - 操作类型/端点：[根据连接器类型动态显示]
       - 超时时间：[数字输入]
       - 重试次数：[数字输入]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/connector-bindings`
   - 后端校验：
     - 连接器版本是否存在
     - 当前租户是否有权使用该连接器（ShareGrant）
     - 调用配置是否合理

2. **测试连接**
   - 点击 [测试连接] 按钮
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/connector-bindings/{bindingId}/test`
   - 后端执行：
     - 使用连接器配置建立连接
     - 执行一个简单的测试操作（如 SELECT 1）
     - 记录延迟和结果
   - 返回测试结果

3. **查看测试历史**
   - 前端调用 `GET /api/v1/studio/tool/{draftId}/connector-bindings/test-history`
   - 显示历史测试记录
   - 支持按连接器、时间筛选

### 4.6 固定测试 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  固定测试                                                    │
│                                                               │
│  测试夹具                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 夹具名称: [正常文件读取                            ]       │ │
│  │ 夹具版本: [v1.0]                                        │ │
│  │                                                          │ │
│  │ 固定输入:                                                │ │
│  │ {                                                       │ │
│  │   "filePath": "/tmp/test.txt",                         │ │
│  │   "encoding": "utf-8"                                   │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 期望输出:                                                │ │
│  │ {                                                       │ │
│  │   "content": "Hello, World!",                          │ │
│  │   "size": 13,                                           │ │
│  │   "lastModified": "2026-11-06T10:00:00Z"              │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 期望行为:                                                │ │
│  │ [✓] 不调用真实外部系统                                  │ │
│  │ [✓] 返回固定输出                                        │ │
│  │ [✓] 验证输入 Schema                                     │ │
│  │ [✓] 验证输出 Schema                                     │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [运行测试] [保存夹具] [+ 新建夹具]                          │
│                                                               │
│  测试结果                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 测试 ID: test_001                                       │ │
│  │ 状态: ✓ 通过                                            │ │
│  │ 耗时: 12ms                                              │ │
│  │                                                          │ │
│  │ 实际输出:                                                │ │
│  │ {                                                       │ │
│  │   "content": "Hello, World!",                          │ │
│  │   "size": 13,                                           │ │
│  │   "lastModified": "2026-11-06T10:00:00Z"              │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 校验结果:                                                │ │
│  │ ✓ 输入 Schema 校验通过                                  │ │
│  │ ✓ 输出 Schema 校验通过                                  │ │
│  │ ✓ 未调用外部系统                                        │ │
│  │ ✓ 输出与期望一致                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  测试历史                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 时间              | 夹具名称        | 状态   | 耗时    │ │
│  │───────────────────|-----------------|--------|---------│ │
│  │ 2026-11-06 10:30  | 正常文件读取    | ✓ 通过 | 12ms   │ │
│  │ 2026-11-06 10:15  | 文件不存在      | ✓ 通过 | 8ms    │ │
│  │ 2026-11-06 09:45  | 编码转换        | ✗ 失败 | 15ms   │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **创建测试夹具**
   - 点击 [+ 新建夹具] 按钮
   - 弹出夹具编辑对话框：
     - 夹具名称：[文本框]
     - 夹具版本：[文本框]
     - 固定输入：[JSON 编辑器]
     - 期望输出：[JSON 编辑器]
     - 期望行为：[复选框列表]
   - 点击 [保存]
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/test-fixtures`
   - 后端保存夹具配置

2. **运行测试**
   - 选择测试夹具
   - 点击 [运行测试] 按钮
   - 前端调用 `POST /api/v1/studio/tool/{draftId}/tests`
   - 后端执行：
     - 加载夹具的固定输入
     - 校验输入 Schema
     - **不调用真实外部系统**，直接返回固定输出
     - 校验输出 Schema
     - 比较实际输出与期望输出
   - 返回测试结果

3. **查看测试结果**
   - 显示测试 ID、状态、耗时
   - 显示实际输出
   - 显示校验结果（输入 Schema、输出 Schema、外部系统调用、输出一致性）

4. **查看测试历史**
   - 前端调用 `GET /api/v1/studio/tool/{draftId}/tests`
   - 显示历史测试记录
   - 点击某条记录查看详情

### 4.7 API 规格

```typescript
// Tool 资产管理
POST   /api/v1/assets                          // 创建 Tool 资产
GET    /api/v1/assets/{id}                      // 获取 Tool 详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 依赖管理
POST   /api/v1/studio/tool/{draftId}/dependencies  // 添加依赖
// Request: { assetId: string, versionId: string, relationType: 'hard' | 'soft' }
// Response: { dependencyId: string }

DELETE /api/v1/studio/tool/{draftId}/dependencies/{dependencyId}  // 删除依赖
// Response: { deleted: boolean }

// 连接器绑定
POST   /api/v1/studio/tool/{draftId}/connector-bindings  // 添加连接器绑定
// Request: { connectorId: string, connectorVersionId: string, purpose: string, callConfig: CallConfig }
// Response: { bindingId: string }

PUT    /api/v1/studio/tool/{draftId}/connector-bindings/{bindingId}  // 更新绑定
// Request: { callConfig?: CallConfig }
// Response: { updated: boolean }

DELETE /api/v1/studio/tool/{draftId}/connector-bindings/{bindingId}  // 删除绑定
// Response: { deleted: boolean }

POST   /api/v1/studio/tool/{draftId}/connector-bindings/{bindingId}/test  // 测试连接
// Response: { success: boolean, latencyMs: number, errorMessage?: string }

GET    /api/v1/studio/tool/{draftId}/connector-bindings/test-history  // 测试历史
// Response: { items: TestHistoryItem[] }

// 测试夹具
POST   /api/v1/studio/tool/{draftId}/test-fixtures  // 创建夹具
// Request: { name: string, version: string, fixedInput: unknown, expectedOutput: unknown, expectedBehaviors: string[] }
// Response: { fixtureId: string }

GET    /api/v1/studio/tool/{draftId}/test-fixtures  // 获取夹具列表
// Response: { items: TestFixture[] }

POST   /api/v1/studio/tool/{draftId}/tests  // 运行测试
// Request: { fixtureId: string }
// Response: { testId: string, status: 'passed' | 'failed', actualOutput: unknown, validationResults: ValidationResult[], durationMs: number }

GET    /api/v1/studio/tool/{draftId}/tests  // 获取测试历史
// Response: { items: TestRun[] }

// Schema 验证
POST   /api/v1/studio/tool/{draftId}/validate-schema  // 验证输入输出 Schema
// Request: { inputSchema: JsonSchema, outputSchema: JsonSchema }
// Response: { valid: boolean, errors: ValidationError[], warnings: ValidationWarning[] }

// AI 辅助
POST   /api/v1/ai/tool-schema-generate  // AI 生成 Schema
// Request: { toolDescription: string, exampleInput?: unknown, exampleOutput?: unknown }
// Response: { inputSchema: JsonSchema, outputSchema: JsonSchema, explanation: string }
```

### 4.8 数据模型

```typescript
type ToolAsset = {
  id: string                    // tool.read-file
  kind: 'Tool'
  name: string
  
  // Tool 特有字段
  runtimeToolName: string       // readFile（Skill 调用时使用）
  description: string
  
  inputSchema: JsonSchema
  outputSchema: JsonSchema
  
  riskLevel: 'read-only' | 'managed-write' | 'recommend-only'
  timeoutMs: number
  retryCount: number
  concurrencyLimit: number
  
  sideEffects: {
    modifiesFileSystem: boolean
    callsExternalAPI: boolean
    writesToDatabase: boolean
    sendsMessages: boolean
    other: string[]
  }
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

type ToolDependency = {
  id: string
  draftId: string
  
  assetId: string               // 依赖的资产 ID
  versionId: string             // 精确版本
  relationType: 'hard' | 'soft'
  
  createdBy: string
  createdAt: string
}

type ConnectorBinding = {
  id: string
  draftId: string
  
  connectorId: string
  connectorVersionId: string
  
  purpose: string               // 用途说明
  
  callConfig: {
    operationType?: string      // SELECT / INSERT / POST / GET 等
    endpoint?: string           // API 端点
    targetTable?: string        // 数据库表
    timeoutMs: number
    retryCount: number
  }
  
  createdBy: string
  createdAt: string
}

type TestFixture = {
  id: string
  draftId: string
  
  name: string
  version: string
  
  fixedInput: unknown
  expectedOutput: unknown
  
  expectedBehaviors: string[]   // ['no-external-call', 'schema-validation', ...]
  
  createdBy: string
  createdAt: string
}

type ToolTestRun = {
  id: string                    // test_xxx
  draftId: string
  fixtureId: string
  
  status: 'passed' | 'failed'
  
  actualOutput: unknown
  
  validationResults: {
    inputSchemaValid: boolean
    outputSchemaValid: boolean
    noExternalSystemCalled: boolean
    outputMatchesExpected: boolean
  }
  
  durationMs: number
  
  createdBy: string
  createdAt: string
}
```

---

## 5. Skill Studio 详细设计

### 5.1 功能概述

Skill Studio 是**智能技能资产的管理工作台**，负责：
- 编写 Skill 指令（SKILL.md 格式）
- 定义触发条件和使用场景
- 配置依赖的 Tool、Schema、Ontology 资产
- 固定回归测试（不调用真实模型）
- AI 辅助生成指令草稿

### 5.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Skill Studio                                                │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - skill.root-cause-analysis                          │   │
│  │ - skill.code-review                                  │   │
│  │ - skill.data-validation                              │   │
│  │ [+ 新建技能]                                          │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Skill 详情                                            │   │
│  │                                                       │   │
│  │ [指令正文] [触发条件] [资产依赖] [固定回归] [校验]    │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 5.3 指令正文 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  指令正文                                                    │
│                                                               │
│  基本信息                                                     │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 技能名称: [skill.root-cause-analysis             ]       │ │
│  │ 显示名称: [根因分析技能                            ]       │ │
│  │ 描述:     [分析系统故障的根本原因                  ]       │ │
│  │ 负责人:   [王五                                    ]       │ │
│  │ 标签:     [diagnosis, root-cause, troubleshooting  ]       │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  SKILL.md 编辑器                                             │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ # 目标                                                  │ │
│  │ 分析系统故障的根本原因，提供可执行的修复建议。          │ │
│  │                                                          │ │
│  │ # 执行步骤                                              │ │
│  │ 1. 收集故障现象和日志                                   │ │
│  │ 2. 使用 tool.read-log 读取相关日志                      │ │
│  │ 3. 使用 tool.query-metrics 查询指标数据                 │ │
│  │ 4. 分析日志和指标，识别异常模式                         │ │
│  │ 5. 使用 schema.fault-report 生成故障报告                │ │
│  │ 6. 提供根因分析和修复建议                               │ │
│  │                                                          │ │
│  │ # 输出约束                                              │ │
│  │ - 必须包含故障时间线                                    │ │
│  │ - 必须列出至少 3 个可能的根因                           │ │
│  │ - 每个根因必须附带证据                                  │ │
│  │ - 修复建议必须可执行                                    │ │
│  │ - 禁止使用模糊表述（如"可能"、"也许"）                │ │
│  │                                                          │ │
│  │ # 资产依赖                                              │ │
│  │ - tool.read-log @ v1.2.0                                │ │
│  │ - tool.query-metrics @ v2.0.1                           │ │
│  │ - schema.fault-report @ v1.0.0                          │ │
│  └─────────────────────────────────────────────────────────┘ │
│  [AI 生成] [AI 优化] [验证语法]                              │
│                                                               │
│  输出 Schema                                                 │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ {                                                       │ │
│  │   "type": "object",                                     │ │
│  │   "properties": {                                       │ │
│  │     "timeline": {                                       │ │
│  │       "type": "array",                                  │ │
│  │       "items": { "type": "string", "format": "date-time" } │ │
│  │     },                                                  │ │
│  │     "rootCauses": {                                     │ │
│  │       "type": "array",                                  │ │
│  │       "items": {                                        │ │
│  │         "type": "object",                               │ │
│  │         "properties": {                                 │ │
│  │           "cause": { "type": "string" },               │ │
│  │           "evidence": { "type": "string" },            │ │
│  │           "confidence": { "type": "number", "min": 0, "max": 1 } │ │
│  │         }                                               │ │
│  │       }                                                 │ │
│  │     },                                                  │ │
│  │     "recommendations": {                                │ │
│  │       "type": "array",                                  │ │
│  │       "items": { "type": "string" }                    │ │
│  │     }                                                   │ │
│  │   },                                                    │ │
│  │   "required": ["timeline", "rootCauses", "recommendations"] │ │
│  │ }                                                       │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **编辑 SKILL.md**
   - 用户在 Markdown 编辑器中编写 Skill 指令
   - 前端实时检查语法（标题层级、列表格式）
   - 支持代码高亮和预览

2. **AI 生成指令**
   - 点击 [AI 生成] 按钮
   - 弹出对话框：
     - 技能目标：[文本框]
     - 输入示例：[文本框]
     - 期望输出：[文本框]
   - 点击 [生成]
   - 前端调用 `POST /api/v1/ai/skill-generate`
   - AI 生成 SKILL.md 草稿
   - 用户可编辑调整

3. **AI 优化指令**
   - 点击 [AI 优化] 按钮
   - 前端调用 `POST /api/v1/ai/skill-optimize`
   - AI 分析当前指令，提供优化建议：
     - 步骤是否清晰
     - 是否有遗漏
     - 输出约束是否完整
     - 是否使用了模糊表述
   - 显示优化后的版本
   - 用户选择是否采纳

4. **验证语法**
   - 点击 [验证语法] 按钮
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/validate-syntax`
   - 后端检查：
     - Markdown 语法正确性
     - 标题层级结构
     - 列表格式
     - 代码块闭合
   - 返回验证结果

5. **定义输出 Schema**
   - 用户在 JSON 编辑器中定义输出 Schema
   - Schema 必须符合 JSON Schema 2020-12 规范
   - 前端实时检查语法

### 5.4 触发条件 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  触发条件                                                    │
│                                                               │
│  触发场景                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 该技能在以下场景下被触发：                               │ │
│  │                                                          │ │
│  │ [场景 1]                                                │ │
│  │ 名称:     [系统故障诊断                            ]       │ │
│  │ 触发词:   [故障, 异常, 错误, 问题                  ]       │ │
│  │ 优先级:   [高 ▼]                                        │ │
│  │ [删除]                                                  │ │
│  │                                                          │ │
│  │ [场景 2]                                                │ │
│  │ 名称:     [性能问题排查                            ]       │ │
│  │ 触发词:   [性能, 慢, 延迟, 超时                    ]       │ │
│  │ 优先级:   [中 ▼]                                        │ │
│  │ [删除]                                                  │ │
│  │                                                          │ │
│  │ [+ 添加场景]                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  前置条件                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 触发该技能前必须满足：                                   │ │
│  │                                                          │ │
│  │ [✓] 用户具有 skill.execute 权限                         │ │
│  │ [✓] 所有依赖资产状态为 active                           │ │
│  │ [✓] 输入数据符合 inputSchema                            │ │
│  │ [ ] 当前时间在允许范围内（如工作时间）                   │ │
│  │ [ ] 其他自定义条件                                      │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  互斥规则                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 该技能与以下技能互斥（不能同时触发）：                   │ │
│  │                                                          │ │
│  │ - skill.quick-diagnosis（快速诊断）                     │ │
│  │   理由: 两者都用于故障诊断，但深度不同                  │ │
│  │                                                          │ │
│  │ [+ 添加互斥技能]                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **添加触发场景**
   - 点击 [+ 添加场景] 按钮
   - 弹出场景编辑对话框：
     - 场景名称：[文本框]
     - 触发词：[逗号分隔的关键词]
     - 优先级：[下拉选择：高 / 中 / 低]
     - 场景描述：[文本框]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/trigger-scenarios`

2. **配置前置条件**
   - 用户勾选必须满足的条件
   - 自定义条件需要编写条件表达式

3. **设置互斥规则**
   - 点击 [+ 添加互斥技能] 按钮
   - 弹出技能选择对话框：
     - 选择技能：[下拉列表]
     - 互斥理由：[文本框]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/mutex-rules`

### 5.5 资产依赖 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  资产依赖                                                    │
│                                                               │
│  依赖列表                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 资产类型 | 资产 ID                  | 版本   | 关系   │ 操作 │ │
│  │----------|--------------------------|--------|--------|------│ │
│  │ Tool     | tool.read-log            | v1.2.0 | hard   │ [查看][删除] │ │
│  │ Tool     | tool.query-metrics       | v2.0.1 | hard   │ [查看][删除] │ │
│  │ Schema   | schema.fault-report      | v1.0.0 | hard   │ [查看][删除] │ │
│  │ Ontology | ontology.manufacturing   | v1.1.0 | soft   │ [查看][删除] │ │
│  │ Connector| connector.db.production  | v1.2.0 | soft   │ [查看][删除] │ │
│  │ [+ 添加依赖]                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  依赖闭包检查                                                │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ ✓ 所有依赖资产版本存在                                  │ │
│  │ ✓ 当前租户有权使用所有依赖                              │ │
│  │ ✓ 依赖图无循环                                          │ │
│  │ ✓ 所有依赖状态为 active                                 │ │
│  │                                                          │ │
│  │ 依赖深度: 3 层                                          │ │
│  │ 总依赖数: 12 个资产                                     │ │
│  │                                                          │ │
│  │ [查看依赖图] [重新检查]                                 │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  依赖使用说明                                                │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ tool.read-log:                                          │ │
│  │   用途: 读取系统日志文件                                │ │
│  │   调用时机: 步骤 2                                      │ │
│  │   输入: { filePath: string, lines: number }            │ │
│  │   输出: { content: string }                            │ │
│  │                                                          │ │
│  │ tool.query-metrics:                                     │ │
│  │   用途: 查询系统指标数据                                │ │
│  │   调用时机: 步骤 3                                      │ │
│  │   输入: { metricName: string, timeRange: string }      │ │
│  │   输出: { dataPoints: Array<{timestamp, value}> }      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **添加依赖**
   - 点击 [+ 添加依赖] 按钮
   - 弹出依赖选择对话框：
     - 资产类型：[下拉选择：Tool / Schema / Ontology / Connector / Skill]
     - 资产 ID：[搜索框 + 下拉列表]
     - 版本：[下拉列表，显示该资产的所有版本]
     - 关系类型：[下拉选择：hard / soft]
     - 使用说明：[文本框，说明如何在 Skill 中使用该依赖]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/dependencies`
   - 后端校验：
     - 资产版本是否存在
     - 当前租户是否有权使用（ShareGrant）
     - 是否形成循环依赖

2. **查看依赖闭包**
   - 点击 [查看依赖图] 按钮
   - 前端调用 `GET /api/v1/studio/skill/{draftId}/dependency-closure`
   - 显示完整的依赖图（包括间接依赖）
   - 支持可视化展示（节点 + 边）

3. **重新检查依赖**
   - 点击 [重新检查] 按钮
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/check-dependencies`
   - 后端检查：
     - 所有依赖版本是否存在
     - 当前租户是否有权使用
     - 依赖图是否有循环
     - 所有依赖状态是否为 active
   - 返回检查结果

### 5.6 固定回归 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  固定回归                                                    │
│                                                               │
│  回归测试夹具                                                │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 夹具名称: [正常故障诊断                            ]       │ │
│  │ 夹具版本: [v1.0]                                        │ │
│  │                                                          │ │
│  │ 固定输入:                                                │ │
│  │ {                                                       │ │
│  │   "faultDescription": "系统响应时间超过 5 秒",          │ │
│  │   "startTime": "2026-11-06T10:00:00Z",                │ │
│  │   "endTime": "2026-11-06T10:30:00Z"                    │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 期望输出:                                                │ │
│  │ {                                                       │ │
│  │   "timeline": [                                        │ │
│  │     "2026-11-06T10:05:00Z - CPU 使用率飙升",          │ │
│  │     "2026-11-06T10:10:00Z - 数据库连接池耗尽"         │ │
│  │   ],                                                   │ │
│  │   "rootCauses": [                                      │ │
│  │     {                                                  │ │
│  │       "cause": "数据库连接池配置过小",                 │ │
│  │       "evidence": "日志显示连接等待时间超过 3 秒",     │ │
│  │       "confidence": 0.92                               │ │
│  │     }                                                  │ │
│  │   ],                                                   │ │
│  │   "recommendations": [                                 │ │
│  │     "增加数据库连接池大小到 50",                       │ │
│  │     "优化慢查询"                                       │ │
│  │   ]                                                    │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 禁止内容:                                                │ │
│  │ - 模糊表述（如"可能"、"也许"、"不确定"）              │ │
│  │ - 无证据的结论                                          │ │
│  │ - 不可执行的建议                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [运行回归] [保存夹具] [+ 新建夹具]                          │
│                                                               │
│  回归结果                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 测试 ID: regression_001                                 │ │
│  │ 状态: ✓ 通过                                            │ │
│  │ 耗时: 234ms                                             │ │
│  │                                                          │ │
│  │ 实际输出:                                                │ │
│  │ {                                                       │ │
│  │   "timeline": [...],                                   │ │
│  │   "rootCauses": [...],                                 │ │
│  │   "recommendations": [...]                             │ │
│  │ }                                                       │ │
│  │                                                          │ │
│  │ 校验结果:                                                │ │
│  │ ✓ 输出符合 outputSchema                                 │ │
│  │ ✓ 未调用真实模型                                        │ │
│  │ ✓ 未包含禁止内容                                        │ │
│  │ ✓ 输出与期望一致                                        │ │
│  │                                                          │ │
│  │ 质量评分: 92 / 100                                      │ │
│  │ - 结构完整性: 100%                                      │ │
│  │ - 证据充分性: 85%                                       │ │
│  │ - 建议可执行性: 90%                                     │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  回归历史                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 时间              | 夹具名称        | 状态   | 评分    │ │
│  │───────────────────|-----------------|--------|---------│ │
│  │ 2026-11-06 10:30  | 正常故障诊断    | ✓ 通过 | 92     │ │
│  │ 2026-11-06 09:15  | 复杂故障场景    | ✗ 失败 | 68     │ │
│  │ 2026-11-05 16:20  | 性能问题排查    | ✓ 通过 | 88     │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **创建回归夹具**
   - 点击 [+ 新建夹具] 按钮
   - 弹出夹具编辑对话框：
     - 夹具名称：[文本框]
     - 夹具版本：[文本框]
     - 固定输入：[JSON 编辑器]
     - 期望输出：[JSON 编辑器]
     - 禁止内容：[文本框，每行一项]
   - 点击 [保存]
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/regression-fixtures`

2. **运行回归测试**
   - 选择测试夹具
   - 点击 [运行回归] 按钮
   - 前端调用 `POST /api/v1/studio/skill/{draftId}/regression-tests`
   - 后端执行：
     - 加载夹具的固定输入
     - **不调用真实模型**，使用固定输出或规则引擎生成输出
     - 校验输出是否符合 outputSchema
     - 检查是否包含禁止内容
     - 比较实际输出与期望输出
     - 计算质量评分
   - 返回测试结果

3. **查看回归结果**
   - 显示测试 ID、状态、耗时
   - 显示实际输出
   - 显示校验结果（Schema 校验、模型调用检查、禁止内容检查、输出一致性）
   - 显示质量评分（结构完整性、证据充分性、建议可执行性）

4. **查看回归历史**
   - 前端调用 `GET /api/v1/studio/skill/{draftId}/regression-tests`
   - 显示历史回归记录
   - 支持按夹具名称、状态筛选

### 5.7 AI 辅助功能集成

**场景 1：Skill 指令生成**

```typescript
// 用户操作：点击 [AI 生成] 按钮
// 触发时机：用户在指令正文 Tab

// 前端调用
POST /api/v1/ai/skill-generate
{
  "skillName": "根因分析技能",
  "objective": "分析系统故障的根本原因，提供可执行的修复建议",
  "exampleInput": {
    "faultDescription": "系统响应时间超过 5 秒",
    "startTime": "2026-11-06T10:00:00Z",
    "endTime": "2026-11-06T10:30:00Z"
  },
  "exampleOutput": {
    "timeline": ["2026-11-06T10:05:00Z - CPU 使用率飙升"],
    "rootCauses": [{
      "cause": "数据库连接池配置过小",
      "evidence": "日志显示连接等待时间超过 3 秒",
      "confidence": 0.92
    }],
    "recommendations": ["增加数据库连接池大小到 50"]
  }
}

// 后端处理
1. 接收技能名称、目标、输入输出示例
2. 调用 AI 服务：
   - 输入：技能描述 + 示例
   - AI 生成：
     - SKILL.md 指令正文
     - 触发场景建议
     - 输出 Schema 草稿
3. 返回生成结果

// 响应
{
  "skillMarkdown": "# 目标\n分析系统故障的根本原因...\n\n# 执行步骤\n1. 收集故障现象...",
  "triggerScenarios": [
    {
      "name": "系统故障诊断",
      "keywords": ["故障", "异常", "错误"],
      "priority": "high"
    }
  ],
  "outputSchema": {
    "type": "object",
    "properties": {
      "timeline": { "type": "array", "items": { "type": "string" } },
      "rootCauses": { ... },
      "recommendations": { ... }
    }
  },
  "explanation": "基于您提供的目标和示例，AI 生成了以下 Skill 指令..."
}
```

**场景 2：Skill 指令优化**

```typescript
// 用户操作：点击 [AI 优化] 按钮
// 触发时机：用户已编写 SKILL.md

// 前端调用
POST /api/v1/ai/skill-optimize
{
  "skillId": "skill.root-cause-analysis",
  "draftId": "draft_xxx",
  "currentMarkdown": "# 目标\n分析系统故障...",
  "outputSchema": { /* 当前 Schema */ }
}

// 后端处理
1. 获取当前 SKILL.md 内容
2. 调用 AI 服务：
   - 输入：当前指令 + 输出 Schema
   - AI 分析：
     - 步骤是否清晰完整
     - 是否有遗漏的关键步骤
     - 输出约束是否充分
     - 是否使用了模糊表述
     - 是否符合最佳实践
3. 返回优化建议

// 响应
{
  "optimizedMarkdown": "# 目标\n分析系统故障的根本原因...\n\n# 执行步骤\n1. 收集故障现象和日志\n2. 使用 tool.read-log 读取相关日志\n...",
  "suggestions": [
    {
      "type": "missing-step",
      "severity": "warning",
      "message": "缺少'验证数据完整性'步骤",
      "fix": "在执行步骤 3 后添加数据验证步骤"
    },
    {
      "type": "vague-language",
      "severity": "info",
      "path": "line 15",
      "message": "使用了模糊表述'可能'",
      "fix": "改为'根据日志分析，根因为...'"
    }
  ],
  "overallScore": 85,
  "explanation": "当前指令整体清晰，但有 2 处可优化..."
}
```

### 5.8 API 规格

```typescript
// Skill 资产管理
POST   /api/v1/assets                          // 创建 Skill 资产
GET    /api/v1/assets/{id}                      // 获取 Skill 详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 触发场景
POST   /api/v1/studio/skill/{draftId}/trigger-scenarios  // 添加场景
// Request: { name: string, keywords: string[], priority: 'high' | 'medium' | 'low', description?: string }
// Response: { scenarioId: string }

PUT    /api/v1/studio/skill/{draftId}/trigger-scenarios/{scenarioId}  // 更新场景
// Request: { name?: string, keywords?: string[], priority?: string }
// Response: { updated: boolean }

DELETE /api/v1/studio/skill/{draftId}/trigger-scenarios/{scenarioId}  // 删除场景
// Response: { deleted: boolean }

// 依赖管理
POST   /api/v1/studio/skill/{draftId}/dependencies  // 添加依赖
// Request: { assetId: string, versionId: string, relationType: 'hard' | 'soft', usageDescription: string }
// Response: { dependencyId: string }

DELETE /api/v1/studio/skill/{draftId}/dependencies/{dependencyId}  // 删除依赖
// Response: { deleted: boolean }

GET    /api/v1/studio/skill/{draftId}/dependency-closure  // 获取依赖闭包
// Response: { nodes: DependencyNode[], edges: DependencyEdge[], closureDigest: string }

POST   /api/v1/studio/skill/{draftId}/check-dependencies  // 检查依赖
// Response: { valid: boolean, errors: DependencyError[], warnings: DependencyWarning[] }

// 语法验证
POST   /api/v1/studio/skill/{draftId}/validate-syntax  // 验证 SKILL.md 语法
// Request: { markdown: string }
// Response: { valid: boolean, errors: SyntaxError[], warnings: SyntaxWarning[] }

// 回归测试
POST   /api/v1/studio/skill/{draftId}/regression-fixtures  // 创建夹具
// Request: { name: string, version: string, fixedInput: unknown, expectedOutput: unknown, forbiddenStrings: string[] }
// Response: { fixtureId: string }

GET    /api/v1/studio/skill/{draftId}/regression-fixtures  // 获取夹具列表
// Response: { items: RegressionFixture[] }

POST   /api/v1/studio/skill/{draftId}/regression-tests  // 运行回归
// Request: { fixtureId: string }
// Response: { testId: string, status: 'passed' | 'failed', actualOutput: unknown, validationResults: ValidationResult[], qualityScore: number, durationMs: number }

GET    /api/v1/studio/skill/{draftId}/regression-tests  // 获取回归历史
// Response: { items: RegressionTestRun[] }

// AI 辅助
POST   /api/v1/ai/skill-generate                 // AI 生成 Skill
// Request: { skillName: string, objective: string, exampleInput?: unknown, exampleOutput?: unknown }
// Response: { skillMarkdown: string, triggerScenarios: TriggerScenario[], outputSchema: JsonSchema, explanation: string }

POST   /api/v1/ai/skill-optimize                 // AI 优化 Skill
// Request: { skillId: string, draftId: string, currentMarkdown: string, outputSchema: JsonSchema }
// Response: { optimizedMarkdown: string, suggestions: OptimizationSuggestion[], overallScore: number, explanation: string }
```

### 5.9 数据模型

```typescript
type SkillAsset = {
  id: string                    // skill.root-cause-analysis
  kind: 'Skill'
  name: string
  
  // Skill 特有字段
  description: string
  skillMarkdown: string         // SKILL.md 内容
  
  outputSchema: JsonSchema
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

type TriggerScenario = {
  id: string
  draftId: string
  
  name: string
  keywords: string[]
  priority: 'high' | 'medium' | 'low'
  description?: string
  
  createdBy: string
  createdAt: string
}

type SkillDependency = {
  id: string
  draftId: string
  
  assetId: string
  versionId: string
  relationType: 'hard' | 'soft'
  
  usageDescription: string      // 如何在 Skill 中使用该依赖
  
  createdBy: string
  createdAt: string
}

type RegressionFixture = {
  id: string
  draftId: string
  
  name: string
  version: string
  
  fixedInput: unknown
  expectedOutput: unknown
  
  forbiddenStrings: string[]    // 禁止出现的内容
  
  createdBy: string
  createdAt: string
}

type RegressionTestRun = {
  id: string                    // regression_xxx
  draftId: string
  fixtureId: string
  
  status: 'passed' | 'failed'
  
  actualOutput: unknown
  
  validationResults: {
    outputSchemaValid: boolean
    noModelCalled: boolean
    noForbiddenContent: boolean
    outputMatchesExpected: boolean
  }
  
  qualityScore: number          // 0-100
  
  durationMs: number
  
  createdBy: string
  createdAt: string
}
```

---

## 6. Knowledge Studio 详细设计

### 6.1 功能概述

Knowledge Studio 是**企业知识资产的管理工作台**，负责：
- 导入和管理知识文档（PDF、Word、Markdown、网页）
- 文档解析和分块（chunking）
- 知识快照管理（版本化）
- ACL 权限控制（角色 + 作用域）
- 知识检索和搜索

### 6.2 页面结构

```
┌─────────────────────────────────────────────────────────────┐
│  Knowledge Studio                                            │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ 资产浏览器                                            │   │
│  │ - knowledge.manufacturing-handbook                    │   │
│  │ - knowledge.troubleshooting-guide                    │   │
│  │ - knowledge.api-documentation                        │   │
│  │ [+ 新建知识库]                                        │   │
│  └──────────────────────────────────────────────────────┘   │
│                                                              │
│  ┌──────────────────────────────────────────────────────┐   │
│  │ Knowledge 详情                                        │   │
│  │                                                       │   │
│  │ [文档管理] [解析配置] [知识快照] [权限控制] [检索测试]│   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ Tab 内容区                                       │  │   │
│  │ │                                                  │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  │                                                       │   │
│  │ ┌─────────────────────────────────────────────────┐  │   │
│  │ │ 操作栏：[保存草稿] [运行校验] [冻结版本]         │  │   │
│  │ └─────────────────────────────────────────────────┘  │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### 6.3 文档管理 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  文档管理                                                    │
│                                                               │
│  文档列表                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 文档 ID       | 标题              | 类型   | 大小   | 操作     │ │
│  │---------------|-------------------|--------|--------|----------│ │
│  │ doc_001       | 制造流程手册      | PDF    | 2.3MB  | [查看][编辑][删除] │ │
│  │ doc_002       | 故障排查指南      | MD     | 45KB   | [查看][编辑][删除] │ │
│  │ doc_003       | API 文档          | HTML   | 128KB  | [查看][编辑][删除] │ │
│  │ doc_004       | 设备维护记录      | DOCX   | 1.2MB  | [查看][编辑][删除] │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [+ 上传文档] [+ 从 URL 导入] [+ 批量导入]                   │
│                                                               │
│  文档详情（doc_001）                                          │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 标题:       [制造流程手册                          ]       │ │
│  │ 来源 URI:   [file:///docs/manufacturing-handbook.pdf]    │ │
│  │ 文档类型:   [PDF ▼]                                      │ │
│  │ 文件大小:   2.3 MB                                       │ │
│  │ 上传时间:   2026-11-06 10:00:00                         │ │
│  │ 内容摘要:   本手册详细介绍了制造流程的各个步骤...       │ │
│  │                                                          │ │
│  │ 元数据:                                                  │ │
│  │ - 作者: 张三                                            │ │
│  │ - 部门: 生产部                                          │ │
│  │ - 版本: v2.1                                            │ │
│  │ - 标签: manufacturing, process, handbook                │ │
│  │                                                          │ │
│  │ [预览文档] [重新解析] [查看分块结果]                     │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  分块统计                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 总分块数: 47                                             │ │
│  │ 平均块大小: 512 字符                                    │ │
│  │ 最大块大小: 892 字符                                    │ │
│  │ 最小块大小: 128 字符                                    │ │
│  │                                                          │ │
│  │ 分块质量:                                                │ │
│  │ ✓ 所有块包含完整句子                                    │ │
│  │ ✓ 无空块                                                │ │
│  │ ⚠ 3 个块超过 800 字符，建议进一步拆分                   │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **上传文档**
   - 点击 [+ 上传文档] 按钮
   - 弹出上传对话框：
     - 选择文件：[文件选择器，支持 PDF / Word / Markdown / HTML / TXT]
     - 文档标题：[文本框]
     - 文档标签：[标签输入框]
     - 元数据：[键值对编辑器]
   - 点击 [上传]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/documents`
   - 后端：
     - 保存文件到对象存储
     - 创建 Document 记录
     - 触发异步解析任务

2. **从 URL 导入**
   - 点击 [+ 从 URL 导入] 按钮
   - 弹出导入对话框：
     - URL：[文本框]
     - 抓取深度：[数字输入，0 = 仅当前页，1 = 包含子链接]
     - 选择器：[CSS 选择器，用于提取正文内容]
   - 点击 [导入]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/import-url`
   - 后端：
     - 抓取网页内容
     - 使用选择器提取正文
     - 转换为 Markdown
     - 创建 Document 记录

3. **批量导入**
   - 点击 [+ 批量导入] 按钮
   - 弹出批量导入对话框：
     - 选择文件夹：[文件夹选择器]
     - 文件类型过滤：[复选框：PDF / Word / Markdown / HTML]
     - 递归扫描：[复选框]
   - 点击 [导入]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/batch-import`
   - 后端批量处理文件

4. **查看文档详情**
   - 点击文档行的 [查看] 按钮
   - 显示文档详情面板：
     - 基本信息（标题、来源、类型、大小、时间）
     - 内容摘要（前 200 字符）
     - 元数据（键值对）
     - 分块统计

5. **预览文档**
   - 点击 [预览文档] 按钮
   - 前端调用 `GET /api/v1/studio/knowledge/{draftId}/documents/{documentId}/preview`
   - 显示文档内容（PDF 渲染、Markdown 渲染、HTML 渲染）

6. **重新解析**
   - 点击 [重新解析] 按钮
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/documents/{documentId}/reparse`
   - 后端重新执行解析和分块

7. **查看分块结果**
   - 点击 [查看分块结果] 按钮
   - 前端调用 `GET /api/v1/studio/knowledge/{draftId}/documents/{documentId}/chunks`
   - 显示分块列表（块 ID、内容、大小、位置）

### 6.4 解析配置 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  解析配置                                                    │
│                                                               │
│  解析器选择                                                  │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 默认解析器: [通用文本解析器 v1.2 ▼]                     │ │
│  │                                                          │ │
│  │ 按文件类型配置:                                          │ │
│  │ PDF:    [PDF 专用解析器 v2.0 ▼]                         │ │
│  │ Word:   [Office 解析器 v1.5 ▼]                          │ │
│  │ Markdown: [Markdown 解析器 v1.0 ▼]                      │ │
│  │ HTML:   [HTML 解析器 v1.3 ▼]                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  分块策略                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 分块方式: [按段落 ▼]                                    │ │
│  │   ○ 按段落（推荐）                                      │ │
│  │   ○ 按固定长度                                          │ │
│  │   ○ 按标题层级                                          │ │
│  │   ○ 自定义规则                                          │ │
│  │                                                          │ │
│  │ 块大小配置:                                              │ │
│  │ 目标大小: [512] 字符                                    │ │
│  │ 最大大小: [800] 字符                                    │ │
│  │ 最小大小: [100] 字符                                    │ │
│  │ 重叠大小: [50] 字符                                     │ │
│  │                                                          │ │
│  │ 高级选项:                                                │ │
│  │ [✓] 保持句子完整性                                      │ │
│  │ [✓] 保留标题上下文                                      │ │
│  │ [ ] 去除空白行                                          │ │
│  │ [ ] 去除特殊字符                                        │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  元数据提取                                                  │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 自动提取以下元数据:                                      │ │
│  │ [✓] 标题（从文档属性或第一行）                          │ │
│  │ [✓] 作者（从文档属性）                                  │ │
│  │ [✓] 创建时间（从文档属性）                              │ │
│  │ [✓] 关键词（从文档属性或内容分析）                      │ │
│  │ [ ] 摘要（AI 生成）                                     │ │
│  │ [ ] 章节结构（从标题层级）                              │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [保存配置] [重置为默认] [测试解析]                          │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **选择解析器**
   - 用户为不同文件类型选择解析器
   - 解析器版本影响解析质量和速度

2. **配置分块策略**
   - 用户选择分块方式（按段落、按固定长度、按标题层级、自定义）
   - 配置块大小参数（目标、最大、最小、重叠）
   - 勾选高级选项

3. **配置元数据提取**
   - 用户勾选要自动提取的元数据字段
   - 注意：摘要生成需要调用 AI，会增加解析时间

4. **保存配置**
   - 点击 [保存配置] 按钮
   - 前端调用 `PATCH /api/v1/studio/knowledge/{draftId}/parser-config`
   - 后端保存配置到 Draft

5. **测试解析**
   - 点击 [测试解析] 按钮
   - 弹出测试对话框：
     - 选择测试文档：[下拉列表]
     - 或上传测试文件：[文件选择器]
   - 点击 [开始测试]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/test-parser`
   - 后端使用当前配置解析测试文档
   - 返回解析结果（分块列表、元数据、耗时）

### 6.5 知识快照 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  知识快照                                                    │
│                                                               │
│  快照列表                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 快照 ID     | 版本   | 文档数 | 分块数 | 状态   | 时间       │ 操作 │ │
│  │-------------|--------|--------|--------|--------|------------|------│ │
│  │ snap_003    | v1.2.0 | 12     | 487    | ✓ 已冻结 | 11-06 10:00 | [查看][对比][回滚] │ │
│  │ snap_002    | v1.1.0 | 10     | 423    | ✓ 已冻结 | 11-05 15:30 | [查看][对比][回滚] │ │
│  │ snap_001    | v1.0.0 | 8      | 356    | ✓ 已冻结 | 11-04 09:00 | [查看][对比][回滚] │ │
│  │ draft       | -      | 12     | 487    | ⏳ 草稿   | -          | [创建快照] │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  快照详情（snap_003）                                         │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 快照 ID:     snap_003                                    │ │
│  │ 版本号:      v1.2.0                                      │ │
│  │ 创建时间:    2026-11-06 10:00:00                         │ │
│  │ 创建人:      张三                                        │ │
│  │ 内容摘要:    sha256:abc123...                            │ │
│  │                                                          │ │
│  │ 包含文档:                                                │ │
│  │ - doc_001: 制造流程手册 (47 块)                         │ │
│  │ - doc_002: 故障排查指南 (23 块)                         │ │
│  │ - doc_003: API 文档 (89 块)                             │ │
│  │ - ...                                                    │ │
│  │                                                          │ │
│  │ 分块统计:                                                │ │
│  │ 总分块数: 487                                            │ │
│  │ 平均块大小: 512 字符                                    │ │
│  │ 总字符数: 249,344                                        │ │
│  │                                                          │ │
│  │ [导出快照] [查看分块详情]                                │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  快照对比                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 对比: [snap_003 ▼] vs [snap_002 ▼]                     │ │
│  │                                                          │ │
│  │ 差异统计:                                                │ │
│  │ - 新增文档: 2 个                                         │ │
│  │ - 删除文档: 0 个                                         │ │
│  │ - 修改文档: 3 个                                         │ │
│  │ - 新增分块: 64 个                                        │ │
│  │ - 删除分块: 12 个                                        │ │
│  │ - 修改分块: 28 个                                        │ │
│  │                                                          │ │
│  │ [查看详细差异]                                           │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **创建快照**
   - 点击 [创建快照] 按钮
   - 弹出快照创建对话框：
     - 版本号：[文本框，如 v1.2.0]
     - 版本说明：[文本框]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/snapshots`
   - 后端：
     - 冻结当前所有文档和分块
     - 计算内容摘要（contentDigest）
     - 创建 Snapshot 记录
     - 返回快照 ID

2. **查看快照详情**
   - 点击快照行的 [查看] 按钮
   - 显示快照详情面板：
     - 基本信息（ID、版本号、时间、创建人）
     - 包含文档列表
     - 分块统计
     - 内容摘要

3. **对比快照**
   - 点击快照行的 [对比] 按钮
   - 弹出对比对话框：
     - 选择对比快照：[下拉列表]
   - 点击 [开始对比]
   - 前端调用 `GET /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/diff?compare={compareSnapshotId}`
   - 后端计算两个快照的差异
   - 显示差异统计和详细差异

4. **回滚到快照**
   - 点击快照行的 [回滚] 按钮
   - 弹出确认对话框：
     ```
     ⚠️ 警告：即将回滚到快照 snap_002
     当前草稿的所有修改将丢失，恢复到 snap_002 的状态。
     确认继续？
     ```
   - 用户确认后调用 `POST /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/rollback`
   - 后端：
     - 加载快照内容
     - 替换当前 Draft 的文档和分块
     - 创建回滚记录

5. **导出快照**
   - 点击 [导出快照] 按钮
   - 前端调用 `GET /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/export`
   - 后端生成导出文件（JSON 格式，包含所有文档和分块）
   - 前端下载文件

### 6.6 权限控制 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  权限控制                                                    │
│                                                               │
│  ACL 规则                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 角色         | 作用域              | 权限   | 操作     │ │
│  │--------------|---------------------|--------|----------│ │
│  │ admin        | *                   | 全部   | [编辑][删除] │ │
│  │ editor       | knowledge.*         | 读写   | [编辑][删除] │ │
│  │ reader       | knowledge.public.*  | 只读   | [编辑][删除] │ │
│  │ auditor      | knowledge.finance.* | 只读   | [编辑][删除] │ │
│  │ [+ 添加规则]                                            │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  文档级权限                                                  │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 文档 ID     | 标题              | 继承 ACL | 自定义权限     │ 操作 │ │
│  │-------------|-------------------|----------|----------------|------│ │
│  │ doc_001     | 制造流程手册      | ✓        | -              | [自定义] │ │
│  │ doc_002     | 故障排查指南      | ✓        | -              | [自定义] │ │
│  │ doc_003     | 财务审计报告      | ✗        | auditor: 只读  | [编辑][恢复继承] │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  权限测试                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 测试用户: [user123 ▼]                                   │ │
│  │ 测试文档: [doc_003 ▼]                                   │ │
│  │ 测试操作: [读取 ▼]                                      │ │
│  │                                                          │ │
│  │ [测试权限]                                              │ │
│  │                                                          │ │
│  │ 测试结果:                                                │ │
│  │ ✓ 用户 user123 具有角色 auditor                         │ │
│  │ ✓ 角色 auditor 对文档 doc_003 具有只读权限              │ │
│  │ ✓ 允许执行读取操作                                      │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **添加 ACL 规则**
   - 点击 [+ 添加规则] 按钮
   - 弹出规则编辑对话框：
     - 角色：[文本框或下拉选择]
     - 作用域：[文本框，支持通配符 *]
     - 权限：[下拉选择：只读 / 读写 / 全部]
     - 说明：[文本框]
   - 点击 [确定]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/acl-rules`

2. **编辑 ACL 规则**
   - 点击规则行的 [编辑] 按钮
   - 弹出规则编辑对话框（预填当前值）
   - 修改后点击 [确定]
   - 前端调用 `PUT /api/v1/studio/knowledge/{draftId}/acl-rules/{ruleId}`

3. **删除 ACL 规则**
   - 点击规则行的 [删除] 按钮
   - 弹出确认对话框
   - 用户确认后调用 `DELETE /api/v1/studio/knowledge/{draftId}/acl-rules/{ruleId}`

4. **设置文档级权限**
   - 点击文档行的 [自定义] 按钮
   - 弹出文档权限编辑对话框：
     - 取消继承：[复选框]
     - 自定义权限：[权限列表编辑器]
   - 点击 [保存]
   - 前端调用 `PUT /api/v1/studio/knowledge/{draftId}/documents/{documentId}/acl`

5. **测试权限**
   - 选择测试用户、测试文档、测试操作
   - 点击 [测试权限] 按钮
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/test-permission`
   - 后端模拟权限检查
   - 返回测试结果（允许/拒绝、理由）

### 6.7 检索测试 Tab

**页面布局**：

```
┌─────────────────────────────────────────────────────────────┐
│  检索测试                                                    │
│                                                               │
│  检索配置                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 查询:     [制造流程中的质量检验步骤              ]       │ │
│  │ 检索模式: [语义检索 ▼]                                  │ │
│  │   ○ 关键词检索                                          │ │
│  │   ○ 语义检索（推荐）                                    │ │
│  │   ○ 混合检索                                            │ │
│  │                                                          │ │
│  │ 结果数量: [10]                                          │ │
│  │ 最小相关度: [0.7]                                       │ │
│  │                                                          │ │
│  │ 过滤条件:                                                │ │
│  │ 文档类型: [全部 ▼]                                      │ │
│  │ 标签:     [manufacturing, quality]                      │ │
│  │ 时间范围: [最近 30 天 ▼]                                │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  [执行检索] [保存查询] [+ 新建查询]                          │
│                                                               │
│  检索结果                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 找到 8 个相关分块（耗时 234ms）                         │ │
│  │                                                          │ │
│  │ 结果 1 (相关度: 0.95)                                   │ │
│  │ 文档: 制造流程手册 (doc_001)                            │ │
│  │ 分块: chunk_023                                         │ │
│  │ 内容: 质量检验是制造流程中的关键步骤。在每个生产环节... │ │
│  │ [查看上下文] [复制] [标记为不相关]                      │ │
│  │                                                          │ │
│  │ 结果 2 (相关度: 0.89)                                   │ │
│  │ 文档: 故障排查指南 (doc_002)                            │ │
│  │ 分块: chunk_045                                         │ │
│  │ 内容: 当质量问题出现时，首先需要检查检验步骤是否...    │ │
│  │ [查看上下文] [复制] [标记为不相关]                      │ │
│  │                                                          │ │
│  │ ...                                                      │ │
│  └─────────────────────────────────────────────────────────┘ │
│                                                               │
│  检索统计                                                    │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │ 总查询次数: 127                                          │ │
│  │ 平均结果数: 8.3                                          │ │
│  │ 平均相关度: 0.82                                         │ │
│  │ 平均耗时: 256ms                                          │ │
│  │                                                          │ │
│  │ [查看详细统计] [导出检索日志]                            │ │
│  └─────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

**交互流程**：

1. **执行检索**
   - 用户输入查询、选择检索模式、配置过滤条件
   - 点击 [执行检索] 按钮
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/search`
   - 后端：
     - 根据检索模式选择检索算法
     - 执行检索
     - 应用 ACL 过滤（只返回用户有权访问的文档）
     - 计算相关度评分
     - 返回结果列表
   - 显示检索结果

2. **查看结果上下文**
   - 点击结果行的 [查看上下文] 按钮
   - 弹出上下文查看器：
     - 显示当前分块及其前后各 2 个分块
     - 高亮当前分块
     - 显示文档标题和位置信息

3. **复制结果**
   - 点击结果行的 [复制] 按钮
   - 前端将分块内容复制到剪贴板

4. **标记为不相关**
   - 点击结果行的 [标记为不相关] 按钮
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/search/{searchId}/feedback`
   - 后端记录反馈（用于优化检索算法）

5. **保存查询**
   - 点击 [保存查询] 按钮
   - 弹出查询保存对话框：
     - 查询名称：[文本框]
     - 查询描述：[文本框]
   - 点击 [保存]
   - 前端调用 `POST /api/v1/studio/knowledge/{draftId}/saved-queries`

6. **查看检索统计**
   - 点击 [查看详细统计] 按钮
   - 前端调用 `GET /api/v1/studio/knowledge/{draftId}/search-statistics`
   - 显示统计图表（查询次数趋势、结果分布、相关度分布、耗时分布）

### 6.8 AI 辅助功能集成

**场景：AI 生成文档摘要**

```typescript
// 用户操作：在解析配置 Tab 勾选"摘要（AI 生成）"
// 触发时机：文档解析时

// 后端处理
1. 解析文档，提取分块
2. 对每个文档调用 AI 生成摘要：
   POST /api/v1/ai/document-summarize
   {
     "documentId": "doc_001",
     "content": "文档全文内容...",
     "maxLength": 200
   }
3. AI 返回摘要
4. 将摘要存储为文档元数据

// 响应
{
  "summary": "本手册详细介绍了制造流程的各个步骤，包括原材料准备、加工、装配、质量检验和包装。重点强调了质量检验的关键控制点和常见问题的排查方法。",
  "confidence": 0.92
}
```

**场景：AI 智能问答**

```typescript
// 用户操作：在检索测试 Tab 输入问题
// 触发时机：用户选择"AI 问答"模式

// 前端调用
POST /api/v1/ai/knowledge-qa
{
  "draftId": "draft_xxx",
  "question": "制造流程中的质量检验步骤是什么？",
  "context": {
    "searchResults": [/* 检索结果 */]
  }
}

// 后端处理
1. 先执行检索，获取相关分块
2. 将问题和检索结果发送给 AI
3. AI 基于检索结果生成答案
4. 返回答案和引用来源

// 响应
{
  "answer": "根据制造流程手册，质量检验包括以下步骤：\n1. 原材料入库检验\n2. 生产过程巡检\n3. 成品终检\n4. 抽样检测",
  "sources": [
    {
      "documentId": "doc_001",
      "chunkId": "chunk_023",
      "relevance": 0.95
    }
  ],
  "confidence": 0.88
}
```

### 6.9 API 规格

```typescript
// Knowledge 资产管理
POST   /api/v1/assets                          // 创建 Knowledge 资产
GET    /api/v1/assets/{id}                      // 获取 Knowledge 详情
PATCH  /api/v1/assets/{id}/drafts/{draftId}     // 更新草稿
POST   /api/v1/assets/{id}/drafts/{draftId}/freeze  // 冻结版本

// 文档管理
POST   /api/v1/studio/knowledge/{draftId}/documents  // 上传文档
// Request: multipart/form-data { file: File, title: string, tags: string[], metadata: Record<string, unknown> }
// Response: { documentId: string, parseStatus: 'pending' | 'completed' | 'failed' }

POST   /api/v1/studio/knowledge/{draftId}/import-url  // 从 URL 导入
// Request: { url: string, depth: number, selector?: string }
// Response: { documentId: string, parseStatus: string }

POST   /api/v1/studio/knowledge/{draftId}/batch-import  // 批量导入
// Request: multipart/form-data { files: File[], metadata?: Record<string, unknown> }
// Response: { documentIds: string[], parseStatus: string }

GET    /api/v1/studio/knowledge/{draftId}/documents  // 获取文档列表
// Response: { items: KnowledgeDocument[] }

GET    /api/v1/studio/knowledge/{draftId}/documents/{documentId}  // 获取文档详情
// Response: KnowledgeDocument

PUT    /api/v1/studio/knowledge/{draftId}/documents/{documentId}  // 更新文档
// Request: { title?: string, tags?: string[], metadata?: Record<string, unknown> }
// Response: { updated: boolean }

DELETE /api/v1/studio/knowledge/{draftId}/documents/{documentId}  // 删除文档
// Response: { deleted: boolean }

GET    /api/v1/studio/knowledge/{draftId}/documents/{documentId}/preview  // 预览文档
// Response: { content: string, contentType: string }

GET    /api/v1/studio/knowledge/{draftId}/documents/{documentId}/chunks  // 获取分块
// Response: { items: DocumentChunk[] }

POST   /api/v1/studio/knowledge/{draftId}/documents/{documentId}/reparse  // 重新解析
// Response: { parseStatus: string }

// 解析配置
GET    /api/v1/studio/knowledge/{draftId}/parser-config  // 获取解析配置
// Response: ParserConfig

PATCH  /api/v1/studio/knowledge/{draftId}/parser-config  // 更新解析配置
// Request: Partial<ParserConfig>
// Response: { updated: boolean }

POST   /api/v1/studio/knowledge/{draftId}/test-parser  // 测试解析
// Request: { documentId?: string, testFile?: File }
// Response: { chunks: DocumentChunk[], metadata: Record<string, unknown>, durationMs: number }

// 知识快照
POST   /api/v1/studio/knowledge/{draftId}/snapshots  // 创建快照
// Request: { version: string, description?: string }
// Response: { snapshotId: string, contentDigest: string }

GET    /api/v1/studio/knowledge/{draftId}/snapshots  // 获取快照列表
// Response: { items: KnowledgeSnapshot[] }

GET    /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}  // 获取快照详情
// Response: KnowledgeSnapshot

GET    /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/diff?compare={compareSnapshotId}  // 对比快照
// Response: { added: DocumentDiff[], removed: DocumentDiff[], modified: DocumentDiff[] }

POST   /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/rollback  // 回滚到快照
// Response: { rolledBack: boolean }

GET    /api/v1/studio/knowledge/{draftId}/snapshots/{snapshotId}/export  // 导出快照
// Response: file download

// ACL 权限
GET    /api/v1/studio/knowledge/{draftId}/acl-rules  // 获取 ACL 规则
// Response: { items: ACLRule[] }

POST   /api/v1/studio/knowledge/{draftId}/acl-rules  // 添加 ACL 规则
// Request: { role: string, scope: string, permissions: string[], description?: string }
// Response: { ruleId: string }

PUT    /api/v1/studio/knowledge/{draftId}/acl-rules/{ruleId}  // 更新 ACL 规则
// Request: Partial<ACLRule>
// Response: { updated: boolean }

DELETE /api/v1/studio/knowledge/{draftId}/acl-rules/{ruleId}  // 删除 ACL 规则
// Response: { deleted: boolean }

PUT    /api/v1/studio/knowledge/{draftId}/documents/{documentId}/acl  // 设置文档级权限
// Request: { inheritParent: boolean, customRules?: ACLRule[] }
// Response: { updated: boolean }

POST   /api/v1/studio/knowledge/{draftId}/test-permission  // 测试权限
// Request: { userId: string, documentId: string, action: 'read' | 'write' | 'admin' }
// Response: { allowed: boolean, reason: string }

// 检索
POST   /api/v1/studio/knowledge/{draftId}/search  // 执行检索
// Request: { query: string, mode: 'keyword' | 'semantic' | 'hybrid', limit: number, minRelevance: number, filters?: SearchFilters }
// Response: { searchId: string, results: SearchResult[], totalHits: number, durationMs: number }

POST   /api/v1/studio/knowledge/{draftId}/search/{searchId}/feedback  // 检索反馈
// Request: { resultId: string, feedback: 'relevant' | 'not-relevant' }
// Response: { recorded: boolean }

GET    /api/v1/studio/knowledge/{draftId}/saved-queries  // 获取保存的查询
// Response: { items: SavedQuery[] }

POST   /api/v1/studio/knowledge/{draftId}/saved-queries  // 保存查询
// Request: { name: string, description?: string, query: string, mode: string, filters?: SearchFilters }
// Response: { queryId: string }

GET    /api/v1/studio/knowledge/{draftId}/search-statistics  // 获取检索统计
// Response: SearchStatistics

// AI 辅助
POST   /api/v1/ai/document-summarize  // AI 生成文档摘要
// Request: { documentId: string, content: string, maxLength?: number }
// Response: { summary: string, confidence: number }

POST   /api/v1/ai/knowledge-qa  // AI 智能问答
// Request: { draftId: string, question: string, context?: { searchResults?: SearchResult[] } }
// Response: { answer: string, sources: Array<{ documentId: string, chunkId: string, relevance: number }>, confidence: number }
```

### 6.10 数据模型

```typescript
type KnowledgeAsset = {
  id: string                    // knowledge.manufacturing-handbook
  kind: 'Knowledge'
  name: string
  
  // Knowledge 特有字段
  description: string
  parserVersion: string         // 解析器版本
  
  // 资产通用字段
  tenantId: string
  owner: string
  status: 'draft' | 'active' | 'deprecated'
  currentVersion: string | null
  tags: string[]
  createdAt: string
  updatedAt: string
}

type KnowledgeDocument = {
  id: string                    // doc_xxx
  draftId: string
  
  title: string
  sourceUri: string             // 来源 URI（文件路径或 URL）
  sourceGeneration: string      // 来源版本
  
  contentDigest: string         // 内容摘要
  
  fileType: 'pdf' | 'word' | 'markdown' | 'html' | 'txt'
  fileSize: number              // 字节
  
  metadata: Record<string, unknown>  // 元数据（作者、部门、标签等）
  
  acl?: {
    inheritParent: boolean
    customRules?: ACLRule[]
  }
  
  parseStatus: 'pending' | 'parsing' | 'completed' | 'failed'
  parseError?: string
  
  createdBy: string
  createdAt: string
  updatedAt: string
}

type DocumentChunk = {
  id: string                    // chunk_xxx
  documentId: string
  
  chunkIndex: number            // 块序号
  
  content: string               // 块内容
  contentDigest: string         // 块内容摘要
  
  sourceUri: string             // 来源 URI
  locator: {
    parserVersion: string
    chunk: number
    startOffset?: number
    endOffset?: number
  }
  
  metadata?: Record<string, unknown>  // 块级元数据
  
  createdAt: string
}

type KnowledgeSnapshot = {
  id: string                    // snap_xxx
  draftId: string
  
  version: string               // 版本号（如 v1.2.0）
  description?: string
  
  sourceGeneration: string      // 来源版本
  contentDigest: string         // 快照内容摘要
  
  documentCount: number
  chunkCount: number
  
  status: 'draft' | 'frozen'
  
  createdBy: string
  createdAt: string
}

type ACLRule = {
  id: string
  draftId: string
  
  role: string                  // 角色名称
  scope: string                 // 作用域（支持通配符）
  permissions: string[]         // 权限列表（read / write / admin）
  
  description?: string
  
  createdBy: string
  createdAt: string
  updatedAt: string
}

type SearchRun = {
  id: string                    // search_xxx
  draftId: string
  
  query: string
  mode: 'keyword' | 'semantic' | 'hybrid'
  
  filters?: {
    documentTypes?: string[]
    tags?: string[]
    timeRange?: string
    customFilters?: Record<string, unknown>
  }
  
  results: SearchResult[]
  totalHits: number
  deniedCount: number           // 因权限被过滤的结果数
  
  durationMs: number
  
  createdBy: string
  createdAt: string
}

type SearchResult = {
  id: string
  searchRunId: string
  
  chunkId: string
  documentId: string
  
  content: string
  contentDigest: string
  
  relevance: number             // 0-1
  
  locator: {
    parserVersion: string
    chunk: number
  }
  
  sourceUri: string
  
  feedback?: 'relevant' | 'not-relevant'
}

type SavedQuery = {
  id: string
  draftId: string
  
  name: string
  description?: string
  
  query: string
  mode: string
  filters?: Record<string, unknown>
  
  createdBy: string
  createdAt: string
}

type ParserConfig = {
  draftId: string
  
  defaultParser: string
  
  parserByFileType: {
    pdf?: string
    word?: string
    markdown?: string
    html?: string
  }
  
  chunkingStrategy: {
    type: 'paragraph' | 'fixed-length' | 'heading-based' | 'custom'
    targetSize: number
    maxSize: number
    minSize: number
    overlapSize: number
    keepSentenceIntegrity: boolean
    preserveHeadingContext: boolean
    removeEmptyLines: boolean
    removeSpecialCharacters: boolean
  }
  
  metadataExtraction: {
    extractTitle: boolean
    extractAuthor: boolean
    extractCreatedAt: boolean
    extractKeywords: boolean
    generateSummary: boolean
    extractStructure: boolean
  }
}
```

---

## 附录 A：AI Service 技术选型

### A.1 模型选择

| 场景 | 推荐模型 | 理由 |
|------|----------|------|
| Schema 生成 | GPT-4 / Claude 3 | 需要理解业务需求，生成结构化输出 |
| 元数据映射 | GPT-3.5 / Claude 3 Haiku | 任务相对简单，注重速度和成本 |
| 术语匹配 | GPT-3.5 / Claude 3 Haiku | 语义相似度计算，中等复杂度 |
| 设计建议 | GPT-4 / Claude 3 | 需要深入理解 Schema 设计原则 |
| 错误诊断 | GPT-4 / Claude 3 | 需要分析复杂错误场景 |
| Skill 生成 | GPT-4 / Claude 3 | 需要理解业务逻辑，生成结构化指令 |
| Skill 优化 | GPT-4 / Claude 3 | 需要分析指令质量，提供改进建议 |
| 文档摘要 | GPT-3.5 / Claude 3 Haiku | 文本总结任务，中等复杂度 |
| 知识问答 | GPT-4 / Claude 3 | 需要理解问题，综合多个来源生成答案 |

### A.2 Prompt 工程

```typescript
// Schema 生成 Prompt 模板
const schemaGenerationPrompt = `
你是一位数据建模专家。请根据以下业务需求文档生成 JSON Schema。

业务需求：
{documentContent}

要求：
1. 使用 JSON Schema 2020-12 规范
2. 为每个字段添加 description
3. 合理设置类型和约束
4. 识别必填字段
5. 如果涉及嵌套对象，请展开定义

输出格式：
{
  "schema": { /* JSON Schema */ },
  "explanation": "设计理由说明"
}
`;

// 元数据映射 Prompt 模板
const metadataMappingPrompt = `
你是一位数据集成专家。请将以下数据库表结构映射为 JSON Schema。

数据库表：
{tableMetadata}

映射规则：
{mappingRules}

要求：
1. 表名转换为 Schema 名称（使用驼峰命名）
2. 字段名转换为属性名（使用驼峰命名）
3. 数据类型按规则映射
4. 根据字段名和注释推断 description
5. 识别主键、外键和约束

输出格式：
{
  "mappings": [ /* 映射结果 */ ],
  "confidence": 0.95,
  "explanation": "映射理由说明"
}
`;

// Skill 生成 Prompt 模板
const skillGenerationPrompt = `
你是一位 AI 技能设计专家。请根据以下需求生成 Skill 指令。

技能名称：{skillName}
技能目标：{objective}
输入示例：{exampleInput}
输出示例：{exampleOutput}

要求：
1. 使用 Markdown 格式编写 SKILL.md
2. 包含明确的目标、执行步骤和输出约束
3. 步骤必须具体、可执行
4. 输出约束必须明确、可验证
5. 避免使用模糊表述

输出格式：
{
  "skillMarkdown": "# 目标\n...\n\n# 执行步骤\n...\n\n# 输出约束\n...",
  "triggerScenarios": [
    {
      "name": "场景名称",
      "keywords": ["关键词1", "关键词2"],
      "priority": "high"
    }
  ],
  "outputSchema": { /* JSON Schema */ },
  "explanation": "设计理由说明"
}
`;

// 文档摘要 Prompt 模板
const documentSummarizePrompt = `
你是一位文档分析专家。请为以下文档生成简洁的摘要。

文档内容：
{documentContent}

要求：
1. 摘要长度不超过 {maxLength} 字符
2. 提取文档的核心主题和关键信息
3. 使用清晰、简洁的语言
4. 保留重要的数字、日期和专有名词

输出格式：
{
  "summary": "文档摘要内容...",
  "confidence": 0.92
}
`;

// 知识问答 Prompt 模板
const knowledgeQAPrompt = `
你是一位知识助手。请基于以下检索结果回答用户问题。

用户问题：{question}

检索结果：
{searchResults}

要求：
1. 答案必须基于检索结果，不要编造信息
2. 如果检索结果不足以回答问题，请明确说明
3. 引用来源时标注文档 ID 和分块 ID
4. 使用清晰、结构化的语言

输出格式：
{
  "answer": "答案内容...",
  "sources": [
    {
      "documentId": "doc_xxx",
      "chunkId": "chunk_xxx",
      "relevance": 0.95
    }
  ],
  "confidence": 0.88
}
`;
```

### A.3 成本控制

- 使用缓存：相同输入不重复调用 AI
- 批量处理：多个字段/术语一次性发送
- 降级策略：AI 失败时使用规则引擎
- 监控用量：记录每次调用的 token 消耗
- 模型分级：简单任务使用小模型（GPT-3.5），复杂任务使用大模型（GPT-4）

---

## 附录 B：数据库 Migration 清单

### B.1 Connector 相关表

```sql
-- 连接器元数据快照
CREATE TABLE connector_metadata_snapshots (
  id VARCHAR(64) PRIMARY KEY,
  connector_version_id VARCHAR(64) NOT NULL,
  checked_at TIMESTAMP NOT NULL,
  source_digest VARCHAR(128) NOT NULL,
  tables_json JSONB NOT NULL,
  status VARCHAR(32) NOT NULL,
  error_message TEXT,
  duration_ms INTEGER,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_connector_metadata_snapshots_version ON connector_metadata_snapshots(connector_version_id);
CREATE INDEX idx_connector_metadata_snapshots_checked ON connector_metadata_snapshots(checked_at);

-- 连接器健康快照
CREATE TABLE connector_health_snapshots (
  id VARCHAR(64) PRIMARY KEY,
  connector_version_id VARCHAR(64) NOT NULL,
  checked_at TIMESTAMP NOT NULL,
  layer VARCHAR(32) NOT NULL,
  status VARCHAR(32) NOT NULL,
  latency_ms INTEGER,
  error_code VARCHAR(64),
  error_message TEXT,
  evidence_ref VARCHAR(256),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_connector_health_snapshots_version ON connector_health_snapshots(connector_version_id);
CREATE INDEX idx_connector_health_snapshots_checked ON connector_health_snapshots(checked_at);

-- 连接器变更提案
CREATE TABLE connector_change_proposals (
  id VARCHAR(64) PRIMARY KEY,
  discovery_run_id VARCHAR(64) NOT NULL,
  connector_version_id VARCHAR(64) NOT NULL,
  change_type VARCHAR(64) NOT NULL,
  affected_tables_json JSONB,
  before_digest VARCHAR(128),
  after_digest VARCHAR(128),
  change_details_json JSONB,
  compatibility_result VARCHAR(32),
  compatibility_notes_json JSONB,
  risk_delta VARCHAR(32),
  risk_notes_json JSONB,
  review_status VARCHAR(32) NOT NULL,
  reviewed_by VARCHAR(128),
  reviewed_at TIMESTAMP,
  review_reason TEXT,
  created_draft_id VARCHAR(64),
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_connector_change_proposals_version ON connector_change_proposals(connector_version_id);
CREATE INDEX idx_connector_change_proposals_status ON connector_change_proposals(review_status);
```

### B.2 Schema 相关表

```sql
-- Schema 元数据来源
ALTER TABLE asset_drafts ADD COLUMN metadata_source_json JSONB;

-- Schema 校验运行
CREATE TABLE schema_validation_runs (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  validator_version VARCHAR(64) NOT NULL,
  checks_json JSONB,
  status VARCHAR(32) NOT NULL,
  errors_json JSONB,
  warnings_json JSONB,
  suggestions_json JSONB,
  duration_ms INTEGER,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_schema_validation_runs_draft ON schema_validation_runs(draft_id);
CREATE INDEX idx_schema_validation_runs_created ON schema_validation_runs(created_at);
```

### B.3 Ontology 相关表

```sql
-- 本体对象类型
CREATE TABLE ontology_object_types (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  name VARCHAR(256) NOT NULL,
  uri VARCHAR(512) NOT NULL,
  description TEXT,
  parent_type_id VARCHAR(64),
  properties_json JSONB,
  relations_json JSONB,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ontology_object_types_draft ON ontology_object_types(draft_id);
CREATE INDEX idx_ontology_object_types_uri ON ontology_object_types(uri);

-- 本体术语
CREATE TABLE ontology_terms (
  id VARCHAR(64) PRIMARY KEY,
  ontology_version_id VARCHAR(64) NOT NULL,
  stable_uri VARCHAR(512) NOT NULL,
  term_version_id VARCHAR(64) NOT NULL,
  label VARCHAR(256) NOT NULL,
  definition TEXT,
  status VARCHAR(32) NOT NULL,
  replaced_by_term_version_id VARCHAR(64),
  data_type VARCHAR(64),
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ontology_terms_ontology ON ontology_terms(ontology_version_id);
CREATE INDEX idx_ontology_terms_uri ON ontology_terms(stable_uri);

-- 本体映射
CREATE TABLE ontology_mappings (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  schema_field_path VARCHAR(512) NOT NULL,
  ontology_term_uri VARCHAR(512) NOT NULL,
  relation_type VARCHAR(32) NOT NULL,
  confidence DECIMAL(3, 2),
  review_status VARCHAR(32) NOT NULL,
  reviewed_by VARCHAR(128),
  reviewed_at TIMESTAMP,
  evidence TEXT,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_ontology_mappings_draft ON ontology_mappings(draft_id);
CREATE INDEX idx_ontology_mappings_status ON ontology_mappings(review_status);
```

### B.4 Tool 相关表

```sql
-- 工具依赖
CREATE TABLE tool_dependencies (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  asset_id VARCHAR(256) NOT NULL,
  version_id VARCHAR(64) NOT NULL,
  relation_type VARCHAR(32) NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tool_dependencies_draft ON tool_dependencies(draft_id);

-- 工具连接器绑定
CREATE TABLE tool_connector_bindings (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  connector_id VARCHAR(256) NOT NULL,
  connector_version_id VARCHAR(64) NOT NULL,
  purpose TEXT,
  call_config_json JSONB,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tool_connector_bindings_draft ON tool_connector_bindings(draft_id);

-- 工具测试夹具
CREATE TABLE tool_test_fixtures (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  name VARCHAR(256) NOT NULL,
  version VARCHAR(64) NOT NULL,
  fixed_input_json JSONB,
  expected_output_json JSONB,
  expected_behaviors_json JSONB,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tool_test_fixtures_draft ON tool_test_fixtures(draft_id);

-- 工具测试运行
CREATE TABLE tool_test_runs (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  fixture_id VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  actual_output_json JSONB,
  validation_results_json JSONB,
  duration_ms INTEGER,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tool_test_runs_draft ON tool_test_runs(draft_id);
CREATE INDEX idx_tool_test_runs_fixture ON tool_test_runs(fixture_id);
```

### B.5 Skill 相关表

```sql
-- 技能触发场景
CREATE TABLE skill_trigger_scenarios (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  name VARCHAR(256) NOT NULL,
  keywords_json JSONB,
  priority VARCHAR(32) NOT NULL,
  description TEXT,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_skill_trigger_scenarios_draft ON skill_trigger_scenarios(draft_id);

-- 技能依赖
CREATE TABLE skill_dependencies (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  asset_id VARCHAR(256) NOT NULL,
  version_id VARCHAR(64) NOT NULL,
  relation_type VARCHAR(32) NOT NULL,
  usage_description TEXT,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_skill_dependencies_draft ON skill_dependencies(draft_id);

-- 技能回归测试夹具
CREATE TABLE skill_regression_fixtures (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  name VARCHAR(256) NOT NULL,
  version VARCHAR(64) NOT NULL,
  fixed_input_json JSONB,
  expected_output_json JSONB,
  forbidden_strings_json JSONB,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_skill_regression_fixtures_draft ON skill_regression_fixtures(draft_id);

-- 技能回归测试运行
CREATE TABLE skill_regression_test_runs (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  fixture_id VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  actual_output_json JSONB,
  validation_results_json JSONB,
  quality_score INTEGER,
  duration_ms INTEGER,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_skill_regression_test_runs_draft ON skill_regression_test_runs(draft_id);
CREATE INDEX idx_skill_regression_test_runs_fixture ON skill_regression_test_runs(fixture_id);
```

### B.6 Knowledge 相关表

```sql
-- 知识文档
CREATE TABLE knowledge_documents (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  title VARCHAR(512) NOT NULL,
  source_uri VARCHAR(1024) NOT NULL,
  source_generation VARCHAR(64) NOT NULL,
  content_digest VARCHAR(128) NOT NULL,
  file_type VARCHAR(32) NOT NULL,
  file_size INTEGER NOT NULL,
  metadata_json JSONB,
  acl_json JSONB,
  parse_status VARCHAR(32) NOT NULL,
  parse_error TEXT,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_documents_draft ON knowledge_documents(draft_id);
CREATE INDEX idx_knowledge_documents_parse_status ON knowledge_documents(parse_status);

-- 文档分块
CREATE TABLE document_chunks (
  id VARCHAR(64) PRIMARY KEY,
  document_id VARCHAR(64) NOT NULL,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_digest VARCHAR(128) NOT NULL,
  source_uri VARCHAR(1024) NOT NULL,
  locator_json JSONB NOT NULL,
  metadata_json JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_document_chunks_document ON document_chunks(document_id);
CREATE INDEX idx_document_chunks_index ON document_chunks(chunk_index);

-- 知识快照
CREATE TABLE knowledge_snapshots (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  version VARCHAR(64) NOT NULL,
  description TEXT,
  source_generation VARCHAR(64) NOT NULL,
  content_digest VARCHAR(128) NOT NULL,
  document_count INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  status VARCHAR(32) NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_snapshots_draft ON knowledge_snapshots(draft_id);
CREATE INDEX idx_knowledge_snapshots_version ON knowledge_snapshots(version);

-- ACL 规则
CREATE TABLE knowledge_acl_rules (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  role VARCHAR(128) NOT NULL,
  scope VARCHAR(512) NOT NULL,
  permissions_json JSONB NOT NULL,
  description TEXT,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_acl_rules_draft ON knowledge_acl_rules(draft_id);
CREATE INDEX idx_knowledge_acl_rules_role ON knowledge_acl_rules(role);

-- 检索运行
CREATE TABLE knowledge_search_runs (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  query TEXT NOT NULL,
  mode VARCHAR(32) NOT NULL,
  filters_json JSONB,
  results_json JSONB,
  total_hits INTEGER NOT NULL,
  denied_count INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_search_runs_draft ON knowledge_search_runs(draft_id);
CREATE INDEX idx_knowledge_search_runs_created ON knowledge_search_runs(created_at);

-- 保存的查询
CREATE TABLE knowledge_saved_queries (
  id VARCHAR(64) PRIMARY KEY,
  draft_id VARCHAR(64) NOT NULL,
  name VARCHAR(256) NOT NULL,
  description TEXT,
  query TEXT NOT NULL,
  mode VARCHAR(32) NOT NULL,
  filters_json JSONB,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_saved_queries_draft ON knowledge_saved_queries(draft_id);

-- 解析配置
CREATE TABLE knowledge_parser_configs (
  draft_id VARCHAR(64) PRIMARY KEY,
  default_parser VARCHAR(128) NOT NULL,
  parser_by_file_type_json JSONB,
  chunking_strategy_json JSONB NOT NULL,
  metadata_extraction_json JSONB NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
```

### B.7 AI 任务表

```sql
-- AI 任务运行记录
CREATE TABLE ai_task_runs (
  id VARCHAR(64) PRIMARY KEY,
  task_type VARCHAR(64) NOT NULL,
  input_json JSONB NOT NULL,
  output_json JSONB,
  status VARCHAR(32) NOT NULL,
  model_version VARCHAR(64) NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  latency_ms INTEGER,
  created_by VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMP
);

CREATE INDEX idx_ai_task_runs_type ON ai_task_runs(task_type);
CREATE INDEX idx_ai_task_runs_status ON ai_task_runs(status);
CREATE INDEX idx_ai_task_runs_created ON ai_task_runs(created_at);
```

---

## 附录 C：前端组件清单

### C.1 通用组件

```typescript
// 资产浏览器
<AssetBrowser
  kind="Connector" | "Schema" | "Ontology" | "Tool" | "Skill" | "Knowledge"
  assets={assets}
  activeAsset={activeAsset}
  drafts={drafts}
  activeDraft={activeDraft}
  onAsset={setAssetId}
  onDraft={setDraftId}
  onCreateAsset={createAsset}
  onCreateDraft={createDraft}
  busy={busy}
/>

// 状态标签
<StatusTag value="draft" | "active" | "deprecated" | "passed" | "failed" />

// 校验证据展示
<ValidationEvidence runs={validationRuns} />

// Studio 边界提示
<StudioBoundary>
  本工作区的校验和证据由服务端持久化，不依赖前端状态。
</StudioBoundary>
```

### C.2 Connector Studio 组件

```typescript
// 连接配置表单
<ConnectionConfigForm
  config={connectorConfig}
  onChange={setConnectorConfig}
  onTest={testConnection}
  testResult={testResult}
/>

// 元数据抓取配置
<MetadataSyncConfig
  config={metadataConfig}
  onChange={setMetadataConfig}
  onSync={triggerMetadataSync}
  snapshots={snapshots}
/>

// 健康检查面板
<HealthCheckPanel
  policy={healthPolicy}
  onChange={setHealthPolicy}
  snapshots={healthSnapshots}
  onCheck={runHealthCheck}
/>

// 变更提案列表
<ChangeProposalList
  proposals={proposals}
  onReview={reviewProposal}
/>
```

### C.3 Schema Studio 组件

```typescript
// 元数据来源选择器
<MetadataSourceSelector
  sourceType={sourceType}
  onSourceTypeChange={setSourceType}
  connectors={connectors}
  onConnectorSelect={selectConnector}
  onFileUpload={uploadFile}
  onAIGenerate={generateSchema}
/>

// 可视化 Schema 编辑器
<VisualSchemaEditor
  schema={schema}
  onChange={setSchema}
  validationErrors={validationErrors}
/>

// JSON Schema 编辑器
<JsonSchemaEditor
  value={schemaJson}
  onChange={setSchemaJson}
  onValidate={validateSchema}
  validationErrors={validationErrors}
/>

// 校验结果面板
<ValidationResultPanel
  validation={validation}
  onAIDiagnose={diagnoseErrors}
  onApplyFix={applyFix}
/>
```

### C.4 Ontology Studio 组件

```typescript
// 对象类型列表
<ObjectTypeList
  objectTypes={objectTypes}
  selectedTypeId={selectedTypeId}
  onSelect={selectObjectType}
  onCreate={createObjectType}
/>

// 对象类型详情编辑器
<ObjectTypeDetail
  objectType={objectType}
  onChange={setObjectType}
  onSave={saveObjectType}
  onDelete={deleteObjectType}
/>

// 可视化关系图
<RelationGraph
  objectTypes={objectTypes}
  relations={relations}
/>

// 术语映射表格
<TermMappingTable
  mappings={mappings}
  onMappingChange={updateMapping}
  onCreateMapping={createMapping}
/>

// AI 匹配建议面板
<AIMatchingSuggestions
  suggestions={suggestions}
  onAccept={acceptSuggestion}
  onReject={rejectSuggestion}
/>
```

### C.5 Tool Studio 组件

```typescript
// 运行契约表单
<RuntimeContractForm
  tool={tool}
  onChange={setTool}
/>

// 输入输出 Schema 编辑器
<SchemaEditor
  inputSchema={inputSchema}
  outputSchema={outputSchema}
  onInputChange={setInputSchema}
  onOutputChange={setOutputSchema}
  onValidate={validateSchemas}
/>

// 连接器绑定管理
<ConnectorBindingManager
  bindings={bindings}
  connectors={connectors}
  onAdd={addBinding}
  onRemove={removeBinding}
  onTest={testBinding}
/>

// 固定测试面板
<FixtureTestPanel
  fixtures={fixtures}
  onRun={runTest}
  results={testResults}
/>
```

### C.6 Skill Studio 组件

```typescript
// SKILL.md 编辑器
<SkillMarkdownEditor
  markdown={markdown}
  onChange={setMarkdown}
  onValidate={validateSyntax}
  onAIGenerate={generateSkill}
  onAIOptimize={optimizeSkill}
/>

// 触发场景管理
<TriggerScenarioManager
  scenarios={scenarios}
  onAdd={addScenario}
  onEdit={editScenario}
  onRemove={removeScenario}
/>

// 资产依赖管理
<AssetDependencyManager
  dependencies={dependencies}
  onAdd={addDependency}
  onRemove={removeDependency}
  onCheck={checkDependencies}
/>

// 固定回归面板
<RegressionTestPanel
  fixtures={fixtures}
  onRun={runRegression}
  results={regressionResults}
/>
```

### C.7 Knowledge Studio 组件

```typescript
// 文档管理器
<DocumentManager
  documents={documents}
  onUpload={uploadDocument}
  onImport={importDocument}
  onBatchImport={batchImport}
  onDelete={deleteDocument}
/>

// 解析配置表单
<ParserConfigForm
  config={parserConfig}
  onChange={setParserConfig}
  onTest={testParser}
/>

// 知识快照列表
<SnapshotList
  snapshots={snapshots}
  onCreate={createSnapshot}
  onView={viewSnapshot}
  onCompare={compareSnapshots}
  onRollback={rollbackSnapshot}
/>

// ACL 规则管理
<ACLRuleManager
  rules={aclRules}
  onAdd={addRule}
  onEdit={editRule}
  onRemove={removeRule}
  onTest={testPermission}
/>

// 检索测试面板
<SearchTestPanel
  onSearch={executeSearch}
  results={searchResults}
  statistics={searchStatistics}
/>
```

---

## 附录 D：测试场景

### D.1 Connector Studio 测试

```typescript
test('从数据库抓取元数据并生成变更提案', async () => {
  // 1. 创建 Connector Draft
  const connector = await createConnectorDraft({
    connectorType: 'database',
    databaseConfig: { type: 'mysql', host: 'localhost', port: 3306, database: 'test' }
  });
  
  // 2. 触发元数据抓取
  const snapshot = await triggerMetadataSync(connector.id);
  expect(snapshot.tables).toHaveLength(5);
  
  // 3. 模拟数据库变更（添加新表）
  await executeSQL('CREATE TABLE new_table (id INT PRIMARY KEY)');
  
  // 4. 再次抓取元数据
  const snapshot2 = await triggerMetadataSync(connector.id);
  expect(snapshot2.tables).toHaveLength(6);
  
  // 5. 对比快照差异
  const diff = await compareMetadataSnapshots(snapshot.id, snapshot2.id);
  expect(diff.added).toHaveLength(1);
  expect(diff.added[0].tableName).toBe('new_table');
  
  // 6. 验证生成变更提案
  const proposals = await getChangeProposals(connector.id);
  expect(proposals).toHaveLength(1);
  expect(proposals[0].changeType).toBe('table-added');
  expect(proposals[0].riskDelta).toBe('low');
  
  // 7. 批准提案
  const approved = await approveProposal(proposals[0].id);
  expect(approved.createdDraftId).toBeDefined();
});
```

### D.2 Schema Studio 测试

```typescript
test('从 Connector 导入元数据并生成 Schema', async () => {
  // 1. 创建 Connector 并抓取元数据
  const connector = await createConnectorWithMetadata();
  
  // 2. 创建 Schema Draft
  const schema = await createSchemaDraft();
  
  // 3. 从 Connector 导入
  const imported = await importFromConnector(schema.draftId, {
    connectorId: connector.id,
    connectorVersionId: connector.currentVersion,
    tables: ['users', 'orders'],
    mappingRules: {
      tableNamePattern: 'camelCase',
      fieldNamePattern: 'camelCase',
      typeMapping: {
        INT: 'integer',
        VARCHAR: 'string',
        DECIMAL: 'number'
      }
    }
  });
  
  // 4. 验证生成的 Schema
  expect(imported.generatedSchema.properties).toBeDefined();
  expect(imported.generatedSchema.properties.users).toBeDefined();
  expect(imported.generatedSchema.properties.orders).toBeDefined();
  
  // 5. 使用 AI 优化映射
  const optimized = await aiMetadataMap(schema.draftId, {
    connectorId: connector.id,
    tables: ['users', 'orders'],
    mappingRules: imported.mappingRules
  });
  
  // 6. 验证 AI 优化结果
  expect(optimized.confidence).toBeGreaterThan(0.8);
  expect(optimized.mappings[0].description).toBeDefined();
  
  // 7. 确认并保存
  await confirmImport(schema.draftId, optimized.mappings);
  
  // 8. 运行校验
  const validation = await validateSchema(schema.draftId);
  expect(validation.status).toBe('passed');
  
  // 9. 冻结版本
  const version = await freezeVersion(schema.draftId, '1.0.0');
  expect(version.lifecycleStatus).toBe('ACTIVE');
});
```

### D.3 Ontology Studio 测试

```typescript
test('从 Schema 生成 Ontology 并使用 AI 匹配术语', async () => {
  // 1. 创建 Schema 资产
  const schema = await createSchemaAsset({
    properties: {
      id: { type: 'integer', description: '主键' },
      username: { type: 'string', description: '用户名' },
      email: { type: 'string', description: '邮箱' }
    }
  });
  
  // 2. 创建 Ontology Draft
  const ontology = await createOntologyDraft();
  
  // 3. 从 Schema 导入字段
  await importSchemaFields(ontology.draftId, schema.id);
  
  // 4. 使用 AI 匹配术语
  const matches = await aiOntologyMatch(ontology.draftId, {
    schemaId: schema.id,
    schemaVersionId: schema.currentVersion
  });
  
  // 5. 验证匹配结果
  expect(matches.matches).toHaveLength(3);
  expect(matches.matches[0].relationType).toBe('exactMatch');
  expect(matches.matches[0].confidence).toBeGreaterThan(0.9);
  
  // 6. 接受所有匹配
  for (const match of matches.matches) {
    await acceptMapping(ontology.draftId, match.id);
  }
  
  // 7. 运行校验
  const validation = await validateOntology(ontology.draftId);
  expect(validation.status).toBe('passed');
  
  // 8. 冻结版本
  const version = await freezeVersion(ontology.draftId, '1.0.0');
  expect(version.lifecycleStatus).toBe('ACTIVE');
});
```

### D.4 Tool Studio 测试

```typescript
test('创建 Tool 并运行固定测试', async () => {
  // 1. 创建 Tool Draft
  const tool = await createToolDraft({
    runtimeToolName: 'readFile',
    description: '读取文件内容',
    riskLevel: 'read-only',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string' },
        encoding: { type: 'string', default: 'utf-8' }
      },
      required: ['filePath']
    },
    outputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        size: { type: 'integer' }
      },
      required: ['content', 'size']
    }
  });
  
  // 2. 添加 Connector 绑定
  const connector = await createConnectorAsset();
  await addConnectorBinding(tool.draftId, {
    connectorId: connector.id,
    connectorVersionId: connector.currentVersion,
    purpose: '访问文件系统',
    callConfig: {
      operationType: 'read',
      timeoutMs: 5000,
      retryCount: 2
    }
  });
  
  // 3. 创建测试夹具
  const fixture = await createTestFixture(tool.draftId, {
    name: '正常文件读取',
    version: 'v1.0',
    fixedInput: {
      filePath: '/tmp/test.txt',
      encoding: 'utf-8'
    },
    expectedOutput: {
      content: 'Hello, World!',
      size: 13
    },
    expectedBehaviors: ['no-external-call', 'schema-validation']
  });
  
  // 4. 运行测试
  const testResult = await runToolTest(tool.draftId, fixture.id);
  
  // 5. 验证测试结果
  expect(testResult.status).toBe('passed');
  expect(testResult.validationResults.inputSchemaValid).toBe(true);
  expect(testResult.validationResults.outputSchemaValid).toBe(true);
  expect(testResult.validationResults.noExternalSystemCalled).toBe(true);
  expect(testResult.validationResults.outputMatchesExpected).toBe(true);
  
  // 6. 运行校验
  const validation = await validateTool(tool.draftId);
  expect(validation.status).toBe('passed');
  
  // 7. 冻结版本
  const version = await freezeVersion(tool.draftId, '1.0.0');
  expect(version.lifecycleStatus).toBe('ACTIVE');
});
```

### D.5 Skill Studio 测试

```typescript
test('创建 Skill 并运行固定回归', async () => {
  // 1. 创建 Skill Draft
  const skill = await createSkillDraft({
    name: '根因分析技能',
    description: '分析系统故障的根本原因',
    skillMarkdown: `
# 目标
分析系统故障的根本原因，提供可执行的修复建议。

# 执行步骤
1. 收集故障现象和日志
2. 使用 tool.read-log 读取相关日志
3. 使用 tool.query-metrics 查询指标数据
4. 分析日志和指标，识别异常模式
5. 生成故障报告

# 输出约束
- 必须包含故障时间线
- 必须列出至少 3 个可能的根因
- 每个根因必须附带证据
- 修复建议必须可执行
    `,
    outputSchema: {
      type: 'object',
      properties: {
        timeline: { type: 'array', items: { type: 'string' } },
        rootCauses: { type: 'array', items: { type: 'object' } },
        recommendations: { type: 'array', items: { type: 'string' } }
      },
      required: ['timeline', 'rootCauses', 'recommendations']
    }
  });
  
  // 2. 添加触发场景
  await addTriggerScenario(skill.draftId, {
    name: '系统故障诊断',
    keywords: ['故障', '异常', '错误', '问题'],
    priority: 'high'
  });
  
  // 3. 添加依赖
  const tool1 = await createToolAsset();
  const tool2 = await createToolAsset();
  const schema = await createSchemaAsset();
  
  await addSkillDependency(skill.draftId, {
    assetId: tool1.id,
    versionId: tool1.currentVersion,
    relationType: 'hard',
    usageDescription: '读取系统日志'
  });
  
  await addSkillDependency(skill.draftId, {
    assetId: tool2.id,
    versionId: tool2.currentVersion,
    relationType: 'hard',
    usageDescription: '查询指标数据'
  });
  
  await addSkillDependency(skill.draftId, {
    assetId: schema.id,
    versionId: schema.currentVersion,
    relationType: 'hard',
    usageDescription: '故障报告格式'
  });
  
  // 4. 创建回归夹具
  const fixture = await createRegressionFixture(skill.draftId, {
    name: '正常故障诊断',
    version: 'v1.0',
    fixedInput: {
      faultDescription: '系统响应时间超过 5 秒',
      startTime: '2026-11-06T10:00:00Z',
      endTime: '2026-11-06T10:30:00Z'
    },
    expectedOutput: {
      timeline: ['2026-11-06T10:05:00Z - CPU 使用率飙升'],
      rootCauses: [{
        cause: '数据库连接池配置过小',
        evidence: '日志显示连接等待时间超过 3 秒',
        confidence: 0.92
      }],
      recommendations: ['增加数据库连接池大小到 50']
    },
    forbiddenStrings: ['可能', '也许', '不确定']
  });
  
  // 5. 运行回归测试
  const regressionResult = await runRegressionTest(skill.draftId, fixture.id);
  
  // 6. 验证回归结果
  expect(regressionResult.status).toBe('passed');
  expect(regressionResult.validationResults.outputSchemaValid).toBe(true);
  expect(regressionResult.validationResults.noModelCalled).toBe(true);
  expect(regressionResult.validationResults.noForbiddenContent).toBe(true);
  expect(regressionResult.qualityScore).toBeGreaterThan(80);
  
  // 7. 运行校验
  const validation = await validateSkill(skill.draftId);
  expect(validation.status).toBe('passed');
  
  // 8. 冻结版本
  const version = await freezeVersion(skill.draftId, '1.0.0');
  expect(version.lifecycleStatus).toBe('ACTIVE');
});
```

### D.6 Knowledge Studio 测试

```typescript
test('上传文档并执行知识检索', async () => {
  // 1. 创建 Knowledge Draft
  const knowledge = await createKnowledgeDraft({
    name: '制造流程知识库',
    description: '包含制造流程相关的文档和知识'
  });
  
  // 2. 配置解析器
  await updateParserConfig(knowledge.draftId, {
    defaultParser: 'general-text-parser-v1.2',
    chunkingStrategy: {
      type: 'paragraph',
      targetSize: 512,
      maxSize: 800,
      minSize: 100,
      overlapSize: 50,
      keepSentenceIntegrity: true,
      preserveHeadingContext: true
    },
    metadataExtraction: {
      extractTitle: true,
      extractAuthor: true,
      extractCreatedAt: true,
      extractKeywords: true,
      generateSummary: false
    }
  });
  
  // 3. 上传文档
  const doc1 = await uploadDocument(knowledge.draftId, {
    file: new File(['文档内容...'], 'manual.pdf', { type: 'application/pdf' }),
    title: '制造流程手册',
    tags: ['manufacturing', 'process'],
    metadata: { author: '张三', department: '生产部' }
  });
  
  // 4. 等待解析完成
  await waitForParseComplete(doc1.id);
  
  // 5. 验证分块结果
  const chunks = await getDocumentChunks(doc1.id);
  expect(chunks.length).toBeGreaterThan(0);
  expect(chunks[0].content).toBeDefined();
  
  // 6. 创建知识快照
  const snapshot = await createSnapshot(knowledge.draftId, {
    version: 'v1.0.0',
    description: '初始版本'
  });
  
  // 7. 执行检索
  const searchResult = await executeSearch(knowledge.draftId, {
    query: '制造流程中的质量检验步骤',
    mode: 'semantic',
    limit: 10,
    minRelevance: 0.7
  });
  
  // 8. 验证检索结果
  expect(searchResult.results.length).toBeGreaterThan(0);
  expect(searchResult.results[0].relevance).toBeGreaterThan(0.7);
  expect(searchResult.results[0].content).toContain('质量检验');
  
  // 9. 提供反馈
  await provideSearchFeedback(searchResult.id, {
    resultId: searchResult.results[0].id,
    feedback: 'relevant'
  });
  
  // 10. 运行校验
  const validation = await validateKnowledge(knowledge.draftId);
  expect(validation.status).toBe('passed');
  
  // 11. 冻结版本
  const version = await freezeVersion(knowledge.draftId, '1.0.0');
  expect(version.lifecycleStatus).toBe('ACTIVE');
});
```

---

## 附录 E：实施路线图

### E.1 阶段 1：基础设施（2 周）

- [ ] 创建所有数据库表（Migration）
- [ ] 实现 Connector Service 基础 CRUD
- [ ] 实现 Asset Service 通用资产管理
- [ ] 搭建前端框架和通用组件

### E.2 阶段 2：Connector Studio（2 周）

- [ ] 实现连接配置和测试
- [ ] 实现元数据抓取和快照管理
- [ ] 实现健康检查和变更提案
- [ ] 前端 Connector Studio 完整实现

### E.3 阶段 3：Schema Studio（2 周）

- [ ] 实现元数据来源选择器
- [ ] 实现从 Connector 导入
- [ ] 实现可视化和 JSON 编辑器
- [ ] 实现校验和 AI 辅助
- [ ] 前端 Schema Studio 完整实现

### E.4 阶段 4：Ontology Studio（2 周）

- [ ] 实现对象类型管理
- [ ] 实现术语映射
- [ ] 实现 AI 术语匹配
- [ ] 前端 Ontology Studio 完整实现

### E.5 阶段 5：Tool Studio（1 周）

- [ ] 实现运行契约配置
- [ ] 实现输入输出 Schema 编辑
- [ ] 实现 Connector 绑定
- [ ] 实现固定测试
- [ ] 前端 Tool Studio 完整实现

### E.6 阶段 6：Skill Studio（1 周）

- [ ] 实现 SKILL.md 编辑器
- [ ] 实现触发场景和依赖管理
- [ ] 实现固定回归测试
- [ ] 实现 AI 生成和优化
- [ ] 前端 Skill Studio 完整实现

### E.7 阶段 7：Knowledge Studio（2 周）

- [ ] 实现文档上传和解析
- [ ] 实现分块和快照管理
- [ ] 实现 ACL 权限控制
- [ ] 实现检索和 AI 问答
- [ ] 前端 Knowledge Studio 完整实现

### E.8 阶段 8：AI Service 集成（1 周）

- [ ] 实现 AI 任务管理
- [ ] 集成 AI 模型（GPT-4 / Claude 3）
- [ ] 实现 Prompt 工程
- [ ] 实现成本控制和监控

### E.9 阶段 9：集成测试和优化（1 周）

- [ ] 端到端测试
- [ ] 性能优化
- [ ] 安全审计
- [ ] 文档完善

**总计：14 周**

---

## 附录 F：风险与缓解

### F.1 技术风险

| 风险 | 影响 | 概率 | 缓解措施 |
|------|------|------|----------|
| AI 模型调用失败 | 高 | 中 | 实现降级策略，AI 失败时使用规则引擎 |
| 数据库连接超时 | 高 | 中 | 实现重试机制和超时控制 |
| 元数据抓取不一致 | 中 | 高 | 使用 contentDigest 校验一致性 |
| 前端性能问题 | 中 | 中 | 实现虚拟滚动和懒加载 |
| 权限绕过 | 高 | 低 | 服务端强制校验 ACL，不依赖前端 |

### F.2 业务风险

| 风险 | 影响 | 概率 | 缓解措施 |
|------|------|------|----------|
| 用户需求变更 | 高 | 高 | 采用敏捷开发，每 2 周迭代 |
| 数据迁移失败 | 高 | 中 | 实现回滚机制和备份策略 |
| 用户培训不足 | 中 | 高 | 提供详细文档和培训视频 |
| 合规性问题 | 高 | 低 | 提前进行安全审计和合规检查 |

---

## 附录 G：验收标准

### G.1 功能验收

- [ ] 所有 6 个 Studio 的核心功能可用
- [ ] Connector 可以成功连接数据库并抓取元数据
- [ ] Schema 可以从 Connector 导入并生成 JSON Schema
- [ ] Ontology 可以从 Schema 生成并匹配术语
- [ ] Tool 可以配置运行契约并运行固定测试
- [ ] Skill 可以编写指令并运行固定回归
- [ ] Knowledge 可以上传文档并执行检索

### G.2 性能验收

- [ ] 页面加载时间 < 2 秒
- [ ] API 响应时间 < 500ms（95th percentile）
- [ ] 元数据抓取时间 < 30 秒（100 张表）
- [ ] 检索响应时间 < 1 秒（10000 个分块）
- [ ] AI 任务完成时间 < 10 秒

### G.3 安全验收

- [ ] 所有 API 需要认证和授权
- [ ] 敏感数据（密码、密钥）加密存储
- [ ] ACL 权限控制有效
- [ ] 无 SQL 注入、XSS 等安全漏洞
- [ ] 审计日志完整

### G.4 质量验收

- [ ] 单元测试覆盖率 > 80%
- [ ] 端到端测试通过率 100%
- [ ] 无 P0/P1 级别 Bug
- [ ] 代码审查通过
- [ ] 文档完整

---

## 总结

本详细设计文档涵盖了 EAAGP-001 数字资产中心的 6 个专业 Studio：

1. **Connector Studio**：数据库连接管理、元数据抓取、健康检查、变更提案
2. **Schema Studio**：四种元数据来源、可视化和 JSON 编辑、AI 辅助生成和映射
3. **Ontology Studio**：对象类型管理、术语映射、AI 自动匹配
4. **Tool Studio**：运行契约、输入输出 Schema、Connector 绑定、固定测试
5. **Skill Studio**：SKILL.md 编辑、触发场景、依赖管理、固定回归、AI 生成和优化
6. **Knowledge Studio**：文档管理、解析配置、知识快照、ACL 权限、检索测试、AI 问答

每个 Studio 都包含：
- 详细的页面布局和交互流程
- 完整的 API 规格和数据模型
- AI 辅助功能集成点
- 数据库 Migration 脚本
- 前端组件清单
- 测试场景

设计遵循以下原则：
- **可实施性**：每个功能都有具体的实现方案
- **一致性**：统一的资产模型和 API 规范
- **安全性**：严格的权限控制和审计
- **可扩展性**：模块化设计，易于添加新功能
- **用户体验**：直观的界面和流畅的交互

总计需要 14 周实施时间，包括 8 个开发阶段。