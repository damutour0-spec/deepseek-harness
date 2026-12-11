# EAAGP-001 实施任务安排

- 日期：2026-11-06
- 状态：**READY FOR ASSIGNMENT**
- 设计基线：commit `22e466e`（6 个 Studio 原子级设计 + 前后端开发规范全部完成）
- 设计文档目录：`.tasks/review/EAAGP-001/`

---

## 0. 总览

| 阶段 | 任务数 | 预计工期 | 前置条件 |
|------|--------|----------|----------|
| P0 基础设施 | 3 | 2-3 天 | 无 |
| P1 Connector + Schema Studio | 4 | 5-7 天 | P0 |
| P2 Ontology + Tool Studio | 4 | 5-7 天 | P1 |
| P3 Skill + Knowledge Studio | 4 | 5-7 天 | P2（Skill）/ P1（Knowledge） |
| P4 集成与验收 | 3 | 3-5 天 | P1-P3 |

总计 **18 个任务**，关键路径约 **4-5 周**。

---

## 1. P0：基础设施（无外部依赖，可立即开始）

### T0-1 数据库 Migration 框架与共享 Schema（PostgreSQL）

- **目标**：建立 Prisma schema 中资产通用表 + 6 Studio 专用表的基础结构
- **数据库**：PostgreSQL（利用 JSONB、数组、全文检索等特性）
- **输入**：[architecture-design-package.md](architecture-design-package.md) §数据模型、各 atomic-design 的 Types 章节
- **交付物**：
  - `governance/db/prisma/schema.prisma` 新增 model：AssetBase、AssetDraft、AssetVersion + Connector/Schema/Ontology/Tool/Skill/Knowledge 专用表
  - `governance/db/migrations/` 对应 migration 文件
  - `governance/db/migrations.mjs` 注册
- **PostgreSQL 专项设计**：
  - `metadata` 字段使用 `JsonB` 类型（支持 JSON Path 查询）
  - `tags` 字段使用 `String[]` 数组类型（支持 `@>` 包含查询）
  - `permissions` 字段使用 `String[]` 数组类型
  - Knowledge 文档内容使用 `tsvector` + `tsquery` 建立 GIN 索引（全文检索）
  - 快照 `contentDigest` 使用 SHA-256，建唯一索引
  - ACL 规则 `scope` 支持通配符（应用层实现，非 SQL LIKE）
- **验收**：`npx prisma migrate dev` 成功；`npx prisma db push` 幂等；单元测试确认表结构；JSONB 查询性能测试
- **预计**：1 天
- **注意**：只建 expand migration，不改已有表；历史数据兼容策略写入 migration 注释

### T0-2 共享前端组件库

- **目标**：提取 6 个 Studio 共用的 UI 组件
- **输入**：[frontend-dev-spec.md](frontend-dev-spec.md) §共享组件
- **交付物**：
  - `console/src/components/studios/shared/AssetBrowser.tsx`
  - `console/src/components/studios/shared/PageHeading.tsx`
  - `console/src/components/studios/shared/Metrics.tsx`
  - `console/src/components/studios/shared/StudioActions.tsx`
  - `console/src/components/studios/shared/ValidationPanel.tsx`
  - `console/src/components/studios/shared/StatusTag.tsx`
  - `console/src/components/studios/shared/StudioBoundary.tsx`
- **验收**：Storybook 可预览；单元测试覆盖 Props 渲染
- **预计**：0.5 天

### T0-3 共享后端服务层

- **目标**：实现资产通用服务（CRUD、版本、校验、审计）
- **输入**：[backend-dev-spec.md](backend-dev-spec.md) §services
- **交付物**：
  - `server/src/services/assetService.ts` — 资产通用 CRUD + 租户隔离
  - `server/src/services/validationService.ts` — 通用校验引擎
  - `server/src/services/aiService.ts` — AI 服务调用封装（统一接口，各 Studio 传不同 prompt）
  - `server/src/middleware/auth.ts` — 身份与权限中间件
  - `server/src/middleware/errorHandler.ts` — 统一错误处理
  - `server/src/repositories/baseRepository.ts` — 基础仓储
- **验收**：集成测试覆盖 CRUD + 权限拒绝审计；AI 服务 mock 测试
- **预计**：1 天

---

## 2. P1：Connector Studio + Schema Studio

> 设计文档：[connector-studio-atomic-design.md](connector-studio-atomic-design.md)、[schema-studio-atomic-design.md](schema-studio-atomic-design.md)

### T1-1 Connector Studio 后端

- **目标**：实现 Connector 全部 API 端点
- **交付物**：
  - `server/src/controllers/connectorController.ts`
  - `server/src/services/connectorService.ts`
  - `server/src/services/healthCheckService.ts`
  - `server/src/repositories/connectorRepository.ts`
  - `server/src/models/connector.ts`
  - 路由注册 `server/src/routes/connector.ts`
- **API 端点**（详见 connector-studio-atomic-design.md §4）：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/connector/{draftId}`
  - 连接测试: `POST /api/v1/studio/connector/{draftId}/test-connection`
  - 元数据抓取: `POST /api/v1/studio/connector/{draftId}/fetch-metadata`
  - 健康检查: `GET /api/v1/studio/connector/{draftId}/health`
  - 变更提案: `GET/POST/PUT/DELETE /api/v1/studio/connector/{draftId}/proposals/...`
  - 版本历史: `GET /api/v1/studio/connector/{draftId}/versions`
- **验收**：
  - 单元测试覆盖率 ≥ 80%
  - 集成测试：创建→测试连接→抓取元数据→提案→采纳→冻结→版本查询 全流程
  - Demo 脚本：用 MySQL 夹具演示完整链路
- **预计**：2 天
- **负责目录**：`server/src/{controllers,services,repositories,models,routes}/connector*`
- **禁止修改**：`server/src/v1.ts`、`server/src/asset-production.ts`（共享文件由 Manager 集成）

### T1-2 Connector Studio 前端

- **目标**：实现 Connector 全部 UI 组件
- **交付物**：
  - `console/src/components/studios/connector/` 下全部组件（见组件树）
  - `console/src/components/studios/connector/store/connectorStore.ts`
  - `console/src/components/studios/connector/api/connectorApi.ts`
  - `console/src/components/studios/connector/hooks/useConnector.ts`
  - `console/src/components/studios/connector/types/connector.ts`
- **验收**：
  - 5 个 Tab 均可交互渲染
  - Store 单元测试（Zustand action 覆盖）
  - E2E：浏览器中完成创建→配置→测试→抓取→提案→冻结
- **预计**：2 天

### T1-3 Schema Studio 后端

- **目标**：实现 Schema 全部 API 端点
- **前置**：T1-1 完成（Schema 复用 Connector 做数据库连接）
- **交付物**：
  - `server/src/controllers/schemaController.ts`
  - `server/src/services/schemaService.ts`
  - `server/src/services/metadataService.ts`
  - `server/src/repositories/schemaRepository.ts`
  - `server/src/models/schema.ts`
  - `server/src/routes/schema.ts`
- **API 端点**（详见 schema-studio-atomic-design.md §4）：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/schema/{draftId}`
  - 数据库导入: `POST /api/v1/studio/schema/{draftId}/import-from-database`
  - 文件导入: `POST /api/v1/studio/schema/{draftId}/import-from-file`
  - AI 生成: `POST /api/v1/ai/schema-generate`
  - 校验: `POST /api/v1/studio/schema/{draftId}/validate`
  - 版本: `GET /api/v1/studio/schema/{draftId}/versions`
  - Diff: `GET /api/v1/studio/schema/{draftId}/versions/diff`
- **验收**：
  - 单元测试覆盖率 ≥ 80%
  - 集成测试：4 种来源（数据库/手动/文件/AI）→ 校验 → 冻结 → diff
  - Demo 脚本：从 Connector 绑定的 MySQL 反向生成 Schema
- **预计**：2 天

### T1-4 Schema Studio 前端

- **目标**：实现 Schema 全部 UI 组件
- **交付物**：
  - `console/src/components/studios/schema/` 下全部组件
  - Store + API + Hooks + Types
  - Monaco JSON Editor 集成
- **验收**：
  - 5 个 Tab 均可交互
  - 可视化编辑器 ↔ JSON 编辑器双向同步
  - E2E：数据库导入 → 可视化编辑 → JSON 校验 → 冻结
- **预计**：2 天

---

## 3. P2：Ontology Studio + Tool Studio

> 设计文档：[ontology-studio-atomic-design.md](ontology-studio-atomic-design.md)、[tool-studio-atomic-design.md](tool-studio-atomic-design.md)

### T2-1 Ontology Studio 后端

- **前置**：T1-3（Ontology 依赖 Schema 的 termVersion 契约）
- **交付物**：
  - `server/src/controllers/ontologyController.ts`
  - `server/src/services/ontologyService.ts`
  - `server/src/repositories/ontologyRepository.ts`
  - `server/src/models/ontology.ts`
  - `server/src/routes/ontology.ts`
- **API 端点**：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/ontology/{draftId}`
  - 对象类型: `GET/POST/PUT/DELETE /api/v1/studio/ontology/{draftId}/object-types/...`
  - 术语映射: `GET/POST/PUT/DELETE /api/v1/studio/ontology/{draftId}/mappings/...`
  - AI 匹配: `POST /api/v1/ai/ontology-match`
  - 校验: `POST /api/v1/studio/ontology/{draftId}/validate`
  - 统计: `GET /api/v1/studio/ontology/{draftId}/statistics`
- **验收**：URI 唯一性、循环继承检测、关系目标验证 均有测试
- **预计**：2 天

### T2-2 Ontology Studio 前端

- **交付物**：
  - `console/src/components/studios/ontology/` 下全部组件
  - D3.js 关系图可视化（RelationGraph 组件）
  - Store + API + Hooks + Types
- **验收**：关系图可交互（拖拽、缩放、高亮路径）；映射统计面板正确渲染
- **预计**：2 天

### T2-3 Tool Studio 后端

- **前置**：T1-1（Tool 依赖 Connector 做运行时绑定）
- **交付物**：
  - `server/src/controllers/toolController.ts`
  - `server/src/services/toolService.ts`
  - `server/src/repositories/toolRepository.ts`
  - `server/src/models/tool.ts`
  - `server/src/routes/tool.ts`
- **API 端点**：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/tool/{draftId}`
  - I/O Schema: `GET/PUT /api/v1/studio/tool/{draftId}/io-schema`
  - Connector 绑定: `GET/POST/PUT/DELETE /api/v1/studio/tool/{draftId}/connector-binding/...`
  - Fixture 测试: `POST /api/v1/studio/tool/{draftId}/test`
  - AI Schema 生成: `POST /api/v1/ai/tool-schema-generate`
  - 校验: `POST /api/v1/studio/tool/{draftId}/validate`
- **验收**：Fixture 测试不发起真实外部调用（mock Connector）；风险等级校验
- **预计**：2 天

### T2-4 Tool Studio 前端

- **交付物**：
  - `console/src/components/studios/tool/` 下全部组件
  - Schema 可视化编辑器（双模式：visual ↔ JSON）
  - Store + API + Hooks + Types
- **验收**：5 个 Tab 均可交互；Connector 绑定选择器与 Tool 依赖图正确渲染
- **预计**：2 天

---

## 4. P3：Skill Studio + Knowledge Studio

> 设计文档：[skill-studio-atomic-design.md](skill-studio-atomic-design.md)、[knowledge-studio-atomic-design.md](knowledge-studio-atomic-design.md)

### T3-1 Skill Studio 后端

- **前置**：T2-3 + T1-3（Skill 依赖 Tool/Schema）
- **交付物**：
  - `server/src/controllers/skillController.ts`
  - `server/src/services/skillService.ts`
  - `server/src/repositories/skillRepository.ts`
  - `server/src/models/skill.ts`
  - `server/src/routes/skill.ts`
- **API 端点**：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/skill/{draftId}`
  - 触发场景: `GET/POST/PUT/DELETE /api/v1/studio/skill/{draftId}/triggers/...`
  - 依赖闭包: `GET /api/v1/studio/skill/{draftId}/dependency-closure`
  - AI 生成: `POST /api/v1/ai/skill-generate`
  - AI 优化: `POST /api/v1/ai/skill-optimize`
  - 回归测试: `POST /api/v1/studio/skill/{draftId}/regression`
  - 校验: `POST /api/v1/studio/skill/{draftId}/validate`
- **验收**：SKILL.md 语法解析、依赖闭包检查、互斥规则验证 均有测试
- **预计**：2 天

### T3-2 Skill Studio 前端

- **交付物**：
  - `console/src/components/studios/skill/` 下全部组件
  - Markdown 编辑器（Monaco + 预览双模式）
  - Store + API + Hooks + Types
- **验收**：5 个 Tab 均可交互；Markdown 编辑→预览实时同步；依赖闭包可视化
- **预计**：2 天

### T3-3 Knowledge Studio 后端

- **前置**：T0-1（Knowledge 相对独立，仅需基础 Schema）
- **交付物**：
  - `server/src/controllers/knowledgeController.ts`
  - `server/src/services/knowledgeService.ts`
  - `server/src/services/parserService.ts`（文档解析 + 分块）
  - `server/src/services/searchService.ts`（检索引擎，使用 PostgreSQL 全文检索）
  - `server/src/repositories/knowledgeRepository.ts`
  - `server/src/models/knowledge.ts`
  - `server/src/routes/knowledge.ts`
- **PostgreSQL 检索实现**：
  - 关键词模式：使用 `to_tsvector('chinese', content)` + `to_tsquery('chinese', query)`
  - 语义模式：调用 AI 服务生成 embedding，使用 `pgvector` 扩展 + cosine 相似度
  - 混合模式：加权组合关键词得分 + 语义得分
  - 分块表建立 GIN 索引加速检索
- **API 端点**：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/knowledge/{draftId}`
  - 文档: `POST/GET/DELETE /api/v1/studio/knowledge/{draftId}/documents/...`
  - 解析配置: `GET/PUT /api/v1/studio/knowledge/{draftId}/parser-config`
  - 快照: `POST/GET/DELETE /api/v1/studio/knowledge/{draftId}/snapshots/...`
  - 快照导出: `GET .../snapshots/{snapshotId}/export`
  - ACL: `GET/POST/PUT/DELETE /api/v1/studio/knowledge/{draftId}/acl-rules/...`
  - 权限测试: `POST /api/v1/studio/knowledge/{draftId}/test-permission`
  - 检索: `POST /api/v1/studio/knowledge/{draftId}/search`
  - 检索反馈: `POST .../search/{searchId}/feedback`
  - 统计: `GET /api/v1/studio/knowledge/{draftId}/search-statistics`
  - AI 摘要: `POST /api/v1/ai/document-summarize`
  - AI 问答: `POST /api/v1/ai/knowledge-qa`
- **验收**：文档上传→解析→分块→快照→检索→ACL 过滤 全流程测试；检索性能测试（1000 文档 < 500ms）
- **预计**：3 天

### T3-4 Knowledge Studio 前端

- **交付物**：
  - `console/src/components/studios/knowledge/` 下全部组件
  - 文件上传（拖拽）+ 分块预览
  - 快照 Diff 查看器
  - ACL 规则管理界面
  - 检索测试面板（关键词/语义/混合模式）
  - Store + API + Hooks + Types
- **验收**：5 个 Tab 均可交互；文件上传进度正确；检索结果高亮
- **预计**：2 天

---

## 5. P4：集成与验收

### T4-1 共享文件集成

- **目标**：按 implementation-slices.md §3 串行合并共享文件
- **负责人**：Manager Agent
- **操作**：
  1. 各 Studio 路由注册到 `server/src/index.ts`
  2. 各 Studio 页面注册到 `console/src/App.tsx`
  3. 共享类型统一到 `governance/src/v1.ts`
  4. Migration 注册到 `governance/db/migrations.mjs`
- **验收**：`npm test` 全绿；启动无报错；6 个 Studio 页面均可访问
- **预计**：1 天

### T4-2 端到端集成测试

- **目标**：跨 Studio 场景 E2E 测试
- **测试场景**：
  1. Connector 连接数据库 → Schema 反向导入 → Ontology 术语绑定 → Tool 运行时绑定 → Skill 引用 Tool → Knowledge 文档引用 Schema
  2. 全链路冻结 → 版本对比 → 依赖影响分析
  3. 权限：租户 A 创建 → 共享给租户 B → 撤权 → 验证拒绝审计
  4. AI 辅助：Schema 生成 → Ontology 匹配 → Skill 生成 → Knowledge 摘要
- **验收**：所有场景 PASS，证据写入 acceptance-plan.md
- **预计**：2 天

### T4-3 文档与 Demo 准备

- **目标**：用户文档和演示脚本
- **交付物**：
  - 每个 Studio 的 Demo 脚本（参照 implementation-slices.md 格式）
  - API 文档（Swagger/OpenAPI 自动生成）
  - 前端组件 Storybook 更新
  - 部署文档更新
- **预计**：1 天

---

## 6. 任务依赖图

```
T0-1 ──→ T0-2
  │  ╲
  │   T0-3
  │
  ├──→ T1-1 ──→ T1-2
  │      │
  │      ├──→ T1-3 ──→ T1-4
  │      │       │
  │      │       ├──→ T2-1 ──→ T2-2
  │      │       │
  │      ├──→ T2-3 ──→ T2-4
  │      │       │
  │      │       ├──→ T3-1 ──→ T3-2
  │      │
  ├──→ T3-3 ──→ T3-4
  │
  └──→ T4-1 (等 T1-T3 全部完成)
         │
         T4-2
         │
         T4-3
```

**关键路径**：T0-1 → T0-3 → T1-1 → T1-3 → T2-1 → T3-1 → T4-1 → T4-2 → T4-3

---

## 7. 分配建议

| 任务组 | 建议角色 | 并行度 |
|--------|----------|--------|
| T0-1, T0-3 | Full-stack Developer A（后端优先） | 可并行 |
| T0-2 | Frontend Developer B | 与 T0-1/3 并行 |
| T1-1 + T1-2 | Developer A + Developer B | 后端先行 0.5 天，前端跟进 |
| T1-3 + T1-4 | Developer A + Developer B | 同上 |
| T2-1 + T2-2 | Developer C + Developer D | Ontology 前后端 |
| T2-3 + T2-4 | Developer A + Developer B | Tool 前后端（与 Ontology 并行） |
| T3-1 + T3-2 | Developer C + Developer D | Skill 前后端 |
| T3-3 + T3-4 | Developer A + Developer B | Knowledge 前后端（与 Skill 并行） |
| T4-1 | Manager Agent | 集成协调 |
| T4-2 | QA Agent | 独立验收 |
| T4-3 | Developer B + QA | 文档与 Demo |

**最大并行度**：4 个 Developer 同时工作（P2/P3 阶段）

---

## 8. 门禁与约束

1. **每个任务开始前**：确认前置任务已合并到主分支且 `npm test` 通过
2. **每个任务完成后**：Developer 自测 → 提交 Task Completion Report → QA 独立验收
3. **共享文件修改**：必须经 Manager 批准，不得并行修改同一文件
4. **跨 Studio API 调用**：通过版本化契约，不得直连其他 Studio 内部实现
5. **AI 服务**：统一走 `aiService.ts`，各 Studio 不独立调用外部 AI
6. **测试证据**：每个验收条件必须有可重复的测试命令和输出截图/日志
7. **禁止事项**：不做无关重构、不升级依赖、不格式化非本片文件
8. **PostgreSQL 扩展**：
   - `pgvector`：Knowledge Studio 语义检索（embedding 向量相似度）
   - `zhparser` 或 `pg_jieba`：中文分词（全文检索）
   - Migration 中必须包含 `CREATE EXTENSION IF NOT EXISTS` 语句

---

## 9. 风险与缓解

| 风险 | 影响 | 缓解 |
|------|------|------|
| D3.js 关系图性能（Ontology） | T2-2 延期 | 限制节点数 ≤ 500；超出降级为列表 |
| 文档解析大文件超时（Knowledge） | T3-3 不稳定 | 流式解析 + 分块上传 + 超时重试 |
| AI 服务响应慢 | 多个 Studio 阻塞 | 异步轮询模式；前端 loading 状态 |
| 共享文件冲突 | P4 集成失败 | 严格串行合并；每个 Studio 独立分支 |
| Fixture 测试环境依赖 | T2-3 不可测 | 全部 mock；不依赖真实数据库/外部服务 |
| PostgreSQL 扩展安装失败 | T3-3 检索不可用 | Docker 镜像预装 pgvector + zhparser；CI 验证 |
| 中文分词准确率不足 | T3-3 检索质量差 | 提供自定义词典配置；支持切换分词器 |
| JSONB 查询性能退化 | T0-1 后所有 Studio | 大字段建立 GIN 索引；定期 VACUUM ANALYZE |
