# Developer A 任务上下文（后端主责）

- 角色：Full-stack Developer（后端优先）
- 启动时间：P0 阶段立即开始
- 分支建议：`feat/eaagp001-backend-p0-p1`

---

## 你的职责

负责所有 Studio 的**后端实现**，包括：
- 数据库 Migration（PostgreSQL）
- 共享服务层（assetService、validationService、aiService）
- 6 个 Studio 的 Controller / Service / Repository / Model / Route

---

## 任务清单

### P0 基础设施（立即开始）

**T0-1 数据库 Migration 框架与共享 Schema**
- 预计：1 天
- 交付：
  - `governance/db/prisma/schema.prisma` 新增全部 model
  - `governance/db/migrations/` migration 文件
  - `governance/db/migrations.mjs` 注册
- PostgreSQL 要点：
  - `metadata` → `JsonB`
  - `tags`/`permissions` → `String[]`
  - Knowledge 内容 → `tsvector` + GIN 索引
  - 必须扩展：`pgvector`、`zhparser`
- 验收：`npx prisma migrate dev` 成功；JSONB 查询性能测试

**T0-3 共享后端服务层**
- 预计：1 天
- 交付：
  - `server/src/services/assetService.ts`
  - `server/src/services/validationService.ts`
  - `server/src/services/aiService.ts`
  - `server/src/middleware/auth.ts`
  - `server/src/middleware/errorHandler.ts`
  - `server/src/repositories/baseRepository.ts`
- 验收：集成测试覆盖 CRUD + 权限拒绝审计

### P1 Connector + Schema 后端

**T1-1 Connector Studio 后端**
- 前置：T0-1, T0-3
- 预计：2 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/connector*`
- API 端点：见 [connector-studio-atomic-design.md](connector-studio-atomic-design.md) §4
- 验收：单元测试 ≥ 80%；集成测试全流程；Demo 脚本

**T1-3 Schema Studio 后端**
- 前置：T1-1
- 预计：2 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/schema*`
- API 端点：见 [schema-studio-atomic-design.md](schema-studio-atomic-design.md) §4
- 验收：4 种来源 → 校验 → 冻结 → diff 全流程测试

### P2 Ontology + Tool 后端

**T2-1 Ontology Studio 后端**
- 前置：T1-3
- 预计：2 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/ontology*`
- 验收：URI 唯一性、循环继承检测、关系目标验证

**T2-3 Tool Studio 后端**
- 前置：T1-1
- 预计：2 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/tool*`
- 验收：Fixture 测试不发起真实外部调用（mock Connector）

### P3 Skill + Knowledge 后端

**T3-1 Skill Studio 后端**
- 前置：T2-3, T1-3
- 预计：2 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/skill*`
- 验收：SKILL.md 语法解析、依赖闭包检查、互斥规则验证

**T3-3 Knowledge Studio 后端**
- 前置：T0-1
- 预计：3 天
- 交付：`server/src/{controllers,services,repositories,models,routes}/knowledge*`
- PostgreSQL 检索：
  - 关键词：`to_tsvector('chinese')` + `to_tsquery`
  - 语义：`pgvector` + cosine 相似度
  - 混合：加权组合
- 验收：文档上传→解析→分块→快照→检索→ACL 过滤；1000 文档 < 500ms

---

## 必读文档

1. [architecture-design-package.md](architecture-design-package.md) — 数据模型、API 契约
2. [backend-dev-spec.md](backend-dev-spec.md) — 项目结构、编码规范
3. 各 Studio 原子级设计文档的 §3（Store）和 §4（API）章节
4. [implementation-slices.md](implementation-slices.md) — 精确文件边界

---

## 约束

- **禁止修改**：`server/src/v1.ts`、`server/src/asset-production.ts`（共享文件由 Manager 集成）
- **跨 Studio 调用**：通过版本化契约，不直连其他 Studio 内部实现
- **AI 服务**：统一走 `aiService.ts`，不独立调用外部 AI
- **测试证据**：每个验收条件必须有可重复的测试命令和输出日志

---

## 协作

- T0-1/T0-3 与 Developer B（前端）并行
- T1-1 完成后通知 Developer B 开始 T1-2
- T1-3 完成后通知 Developer B 开始 T1-4
- 每个任务完成后提交 Task Completion Report 给 Manager

---

## 关键路径

你是关键路径上的核心角色：
```
T0-1 → T0-3 → T1-1 → T1-3 → T2-1 → T3-1 → T4-1（集成）
```

优先保证 T0-1 和 T0-3 的质量和进度。
