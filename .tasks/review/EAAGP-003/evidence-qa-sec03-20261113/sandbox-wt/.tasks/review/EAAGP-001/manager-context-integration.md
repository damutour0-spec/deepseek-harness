# Manager 集成任务上下文（T4-1 共享文件合并）

- 角色：Manager Agent（集成协调）
- 启动时间：P4 阶段（等 Developer A/B/C/D 全部完成 P1-P3）
- 分支建议：`feat/eaagp001-integration`（从 main 新建）

---

## 你的职责

负责所有 Studio 的**共享文件集成**，包括：
- 合并 6 个 Studio 的路由注册到 `server/src/index.ts`
- 合并 6 个 Studio 的页面注册到 `console/src/App.tsx`
- 统一共享类型到 `governance/src/v1.ts`
- 注册 Migration 到 `governance/db/migrations.mjs`
- 解决合并冲突，确保 `npm test` 全绿

---

## 前置条件

**必须确认以下任务全部完成并通过验收：**

| 任务 | 负责人 | 验收标准 |
|------|--------|----------|
| T0-1 数据库 Migration | Developer A | `npx prisma migrate dev` 成功 |
| T0-2 共享前端组件库 | Developer B | Storybook 可预览 |
| T0-3 共享后端服务层 | Developer A | 集成测试通过 |
| T1-1 Connector 后端 | Developer A | 单元测试 ≥ 80%，Demo 通过 |
| T1-2 Connector 前端 | Developer B | E2E 全流程通过 |
| T1-3 Schema 后端 | Developer A | 4 种来源全流程测试 |
| T1-4 Schema 前端 | Developer B | 双模式编辑器同步 |
| T2-1 Ontology 后端 | Developer C | URI 唯一性、循环检测测试 |
| T2-2 Ontology 前端 | Developer C | D3.js 关系图可交互 |
| T2-3 Tool 后端 | Developer D | Fixture 测试不发起真实调用 |
| T2-4 Tool 前端 | Developer D | Schema 双模式同步 |
| T3-1 Skill 后端 | Developer C | SKILL.md 解析、依赖闭包测试 |
| T3-2 Skill 前端 | Developer C | Markdown 编辑→预览同步 |
| T3-3 Knowledge 后端 | Developer D | 检索性能 < 500ms |
| T3-4 Knowledge 前端 | Developer D | 文件上传、检索高亮 |

---

## 集成任务清单

### 1. 后端路由合并

**目标文件**：`server/src/index.ts`

**操作**：
```typescript
// 在各 Developer 的路由文件基础上，统一注册
import { connectorRoutes } from './routes/connector';
import { schemaRoutes } from './routes/schema';
import { ontologyRoutes } from './routes/ontology';
import { toolRoutes } from './routes/tool';
import { skillRoutes } from './routes/skill';
import { knowledgeRoutes } from './routes/knowledge';

// 注册顺序（按依赖关系）
app.use('/api/v1/studio/connector', connectorRoutes);
app.use('/api/v1/studio/schema', schemaRoutes);
app.use('/api/v1/studio/ontology', ontologyRoutes);
app.use('/api/v1/studio/tool', toolRoutes);
app.use('/api/v1/studio/skill', skillRoutes);
app.use('/api/v1/studio/knowledge', knowledgeRoutes);
```

**检查点**：
- [ ] 路由前缀无冲突
- [ ] 中间件顺序正确（auth → validation → controller）
- [ ] 错误处理统一走 `errorHandler.ts`

---

### 2. 前端页面注册

**目标文件**：`console/src/App.tsx`

**操作**：
```typescript
// 在各 Developer 的页面组件基础上，统一注册
import { ConnectorStudio } from './components/studios/connector/ConnectorStudio';
import { SchemaStudio } from './components/studios/schema/SchemaStudio';
import { OntologyStudio } from './components/studios/ontology/OntologyStudio';
import { ToolStudio } from './components/studios/tool/ToolStudio';
import { SkillStudio } from './components/studios/skill/SkillStudio';
import { KnowledgeStudio } from './components/studios/knowledge/KnowledgeStudio';

// 路由配置
const routes = [
  { path: '/studio/connector', element: <ConnectorStudio /> },
  { path: '/studio/schema', element: <SchemaStudio /> },
  { path: '/studio/ontology', element: <OntologyStudio /> },
  { path: '/studio/tool', element: <ToolStudio /> },
  { path: '/studio/skill', element: <SkillStudio /> },
  { path: '/studio/knowledge', element: <KnowledgeStudio /> },
];
```

**检查点**：
- [ ] 路由路径无冲突
- [ ] 导航菜单正确渲染 6 个入口
- [ ] 懒加载配置（React.lazy + Suspense）

---

### 3. 共享类型统一

**目标文件**：`governance/src/v1.ts`

**操作**：
```typescript
// 从各 Studio 的 types 文件中提取共享类型
export type {
  // 通用资产类型
  AssetBase,
  AssetDraft,
  AssetVersion,
  
  // Connector
  ConnectorAsset,
  ConnectorDraft,
  ConnectionConfig,
  
  // Schema
  SchemaAsset,
  SchemaDraft,
  SchemaField,
  
  // Ontology
  OntologyAsset,
  OntologyDraft,
  ObjectType,
  Property,
  Relation,
  
  // Tool
  ToolAsset,
  ToolDraft,
  ToolDependency,
  ConnectorBinding,
  
  // Skill
  SkillAsset,
  SkillDraft,
  TriggerScenario,
  SkillDependency,
  
  // Knowledge
  KnowledgeAsset,
  KnowledgeDraft,
  KnowledgeDocument,
  DocumentChunk,
  
  // 通用枚举
  AssetStatus,
  DraftStatus,
  VersionStatus,
} from './types';
```

**检查点**：
- [ ] 类型命名无冲突
- [ ] 导出路径正确
- [ ] 各 Studio 引用统一走 `v1.ts`

---

### 4. Migration 注册

**目标文件**：`governance/db/migrations.mjs`

**操作**：
```javascript
// 按依赖顺序注册 Migration
export const migrations = [
  // 基础表（T0-1 Developer A 创建）
  '20261106000001_create_asset_base',
  '20261106000002_create_asset_draft',
  '20261106000003_create_asset_version',
  
  // Studio 专用表（按依赖顺序）
  '20261106000010_create_connector_tables',      // T1-1
  '20261106000020_create_schema_tables',          // T1-3
  '20261106000030_create_ontology_tables',        // T2-1
  '20261106000040_create_tool_tables',            // T2-3
  '20261106000050_create_skill_tables',           // T3-1
  '20261106000060_create_knowledge_tables',       // T3-3
  
  // 索引和扩展
  '20261106000070_create_pgvector_extension',     // Knowledge 检索
  '20261106000080_create_zhparser_extension',     // 中文分词
  '20261106000090_create_gin_indexes',            // JSONB + 全文检索
];
```

**检查点**：
- [ ] Migration 顺序正确（基础表 → 专用表 → 索引）
- [ ] 每个 Migration 可独立回滚
- [ ] `npx prisma migrate deploy` 在生产环境成功

---

### 5. 共享服务层整合

**目标文件**：`server/src/services/assetService.ts`

**操作**：
```typescript
// 确保各 Studio 的 Service 正确调用共享服务
import { AssetService } from './assetService';
import { ValidationService } from './validationService';
import { AIService } from './aiService';

// 各 Studio Service 构造函数注入
class ConnectorService {
  constructor(
    private assetService: AssetService,
    private validationService: ValidationService,
    private aiService: AIService
  ) {}
}

// 其他 Studio 同理
```

**检查点**：
- [ ] 依赖注入正确
- [ ] 共享服务方法签名一致
- [ ] 错误处理统一

---

## 集成流程

### Step 1：创建集成分支

```bash
git checkout main
git pull origin main
git checkout -b feat/eaagp001-integration
```

### Step 2：逐个合并 Developer 分支

**顺序**（按依赖关系）：
1. Developer A 的 P0 分支（T0-1 + T0-3）
2. Developer B 的 P0 分支（T0-2）
3. Developer A 的 P1 后端分支（T1-1 + T1-3）
4. Developer B 的 P1 前端分支（T1-2 + T1-4）
5. Developer C 的 P2 分支（T2-1 + T2-2 + T3-1 + T3-2）
6. Developer D 的 P2 分支（T2-3 + T2-4 + T3-3 + T3-4）

**每个合并后**：
```bash
# 解决冲突（如果有）
git mergetool

# 运行测试
npm test

# 如果失败，修复后再继续
```

### Step 3：执行共享文件修改

按上述 1-5 节修改：
- `server/src/index.ts`
- `console/src/App.tsx`
- `governance/src/v1.ts`
- `governance/db/migrations.mjs`

### Step 4：全量测试

```bash
# 后端测试
npm run test:core

# 前端测试
npm run test:ui

# E2E 测试
npm run test:e2e

# 构建检查
npm run build
```

### Step 5：提交集成 PR

```bash
git add .
git commit -m "chore: integrate all 6 studios (T4-1)

- Merge routes from Developer A/B/C/D
- Register shared types in v1.ts
- Register migrations in migrations.mjs
- All tests passing"

git push origin feat/eaagp001-integration
```

---

## 冲突解决原则

1. **共享文件冲突**：以最新提交为准，手动合并逻辑
2. **类型定义冲突**：统一命名，删除重复
3. **路由冲突**：检查路径前缀，确保无重叠
4. **Migration 冲突**：按时间戳排序，确保顺序正确

---

## 验收标准

- [ ] `npm test` 全绿（后端 + 前端 + E2E）
- [ ] `npm run build` 成功
- [ ] 6 个 Studio 页面均可访问（`/studio/connector`、`/studio/schema` 等）
- [ ] 跨 Studio API 调用正常（如 Schema 调用 Connector 的连接测试）
- [ ] Migration 可重复执行（幂等性）
- [ ] 无 TypeScript 编译错误
- [ ] 无 ESLint 警告

---

## 回滚方案

如果集成失败：
```bash
# 回退到集成前的 main
git checkout main
git reset --hard origin/main

# 通知各 Developer 修复问题后重新提交
```

---

## 协作

- **集成前**：确认各 Developer 已提交 Task Completion Report
- **集成中**：如遇问题，立即通知对应 Developer 修复
- **集成后**：通知 QA Agent 开始 T4-2 端到端测试

---

## 关键文件清单

| 文件 | 修改内容 | 负责人 |
|------|----------|--------|
| `server/src/index.ts` | 注册 6 个 Studio 路由 | Manager |
| `console/src/App.tsx` | 注册 6 个 Studio 页面 | Manager |
| `governance/src/v1.ts` | 统一导出共享类型 | Manager |
| `governance/db/migrations.mjs` | 注册全部 Migration | Manager |
| `server/src/services/assetService.ts` | 整合共享服务 | Manager + Developer A |

---

## 时间预估

- 合并分支 + 解决冲突：0.5 天
- 修改共享文件：0.5 天
- 全量测试 + 修复：0.5 天
- **总计：1.5 天**（预留 1 天 buffer）
