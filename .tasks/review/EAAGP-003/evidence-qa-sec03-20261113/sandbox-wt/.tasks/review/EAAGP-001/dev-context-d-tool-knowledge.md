# Developer D 任务上下文（Tool + Knowledge 全栈）

- 角色：Full-stack Developer
- 启动时间：P2 阶段开始（等 Developer A 完成 T1-1）
- 分支建议：`feat/eaagp001-tool-knowledge`

---

## 你的职责

负责 **Tool Studio** 和 **Knowledge Studio** 的全栈实现（前后端），包括：
- Tool 后端：I/O Schema、Connector 绑定、Fixture 测试、AI Schema 生成
- Tool 前端：Schema 可视化编辑器、Connector 选择器、依赖图
- Knowledge 后端：文档解析、分块、快照、ACL、检索（PostgreSQL 全文检索 + pgvector）
- Knowledge 前端：文件上传、分块预览、快照 Diff、检索测试面板

---

## 任务清单

### P2 Tool Studio（全栈）

**T2-3 Tool Studio 后端**
- 前置：Developer A 完成 T1-1（Connector 后端）
- 预计：2 天
- 交付：
  - `server/src/controllers/toolController.ts`
  - `server/src/services/toolService.ts`
  - `server/src/repositories/toolRepository.ts`
  - `server/src/models/tool.ts`
  - `server/src/routes/tool.ts`
- API 端点：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/tool/{draftId}`
  - I/O Schema: `GET/PUT .../io-schema`
  - Connector 绑定: `GET/POST/PUT/DELETE .../connector-binding/...`
  - Fixture 测试: `POST .../test`
  - AI Schema 生成: `POST /api/v1/ai/tool-schema-generate`
  - 校验: `POST .../validate`
- 验收：
  - Fixture 测试**不发起真实外部调用**（mock Connector）
  - 风险等级校验（read-only/managed-write/recommend-only）
  - JSON Schema 语法校验
  - 单元测试 ≥ 80%
- 参考：[tool-studio-atomic-design.md](tool-studio-atomic-design.md) §3-4

**T2-4 Tool Studio 前端**
- 前置：T2-3 后端 API 就绪（你自己完成）
- 预计：2 天
- 交付：
  - `console/src/components/studios/tool/` 全部组件
  - `store/toolStore.ts`（Zustand + immer）
  - `api/toolApi.ts`（React Query）
  - `hooks/useTool.ts`
  - `types/tool.ts`
- 重点组件：
  - **SchemaEditorPanel**（双模式：visual ↔ JSON）
    - 可视化字段编辑器
    - JSON Schema 编辑器（Monaco）
    - 双向同步
  - **AISchemaGenerator**（AI 生成对话框）
  - **ConnectorBindingSelector**（Connector 选择器）
  - **DependencyGraph**（Tool 依赖图可视化）
- 验收：
  - 5 个 Tab 均可交互
  - Schema 双模式编辑器同步
  - Connector 绑定选择器正确渲染
- 参考：[tool-studio-atomic-design.md](tool-studio-atomic-design.md) §1-2

### P3 Knowledge Studio（全栈）

**T3-3 Knowledge Studio 后端**
- 前置：Developer A 完成 T0-1（数据库 Migration）
- 预计：3 天
- 交付：
  - `server/src/controllers/knowledgeController.ts`
  - `server/src/services/knowledgeService.ts`
  - `server/src/services/parserService.ts`（文档解析 + 分块）
  - `server/src/services/searchService.ts`（检索引擎）
  - `server/src/repositories/knowledgeRepository.ts`
  - `server/src/models/knowledge.ts`
  - `server/src/routes/knowledge.ts`
- **PostgreSQL 检索实现**（重点）：
  ```typescript
  // 关键词模式
  to_tsvector('chinese', content) @@ to_tsquery('chinese', query)
  
  // 语义模式（pgvector）
  content_embedding vector(1536)
  ORDER BY content_embedding <=> $1  // cosine 距离
  
  // 混合模式
  0.7 * keyword_score + 0.3 * semantic_score
  ```
- API 端点：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/knowledge/{draftId}`
  - 文档: `POST/GET/DELETE .../documents/...`
  - 解析配置: `GET/PUT .../parser-config`
  - 快照: `POST/GET/DELETE .../snapshots/...`
  - 快照导出: `GET .../snapshots/{snapshotId}/export`
  - ACL: `GET/POST/PUT/DELETE .../acl-rules/...`
  - 权限测试: `POST .../test-permission`
  - 检索: `POST .../search`
  - 检索反馈: `POST .../search/{searchId}/feedback`
  - 统计: `GET .../search-statistics`
  - AI 摘要: `POST /api/v1/ai/document-summarize`
  - AI 问答: `POST /api/v1/ai/knowledge-qa`
- 验收：
  - 文档上传→解析→分块→快照→检索→ACL 过滤 全流程
  - **性能测试**：1000 文档 < 500ms
  - 中文分词准确率测试
- 参考：[knowledge-studio-atomic-design.md](knowledge-studio-atomic-design.md) §3-4

**T3-4 Knowledge Studio 前端**
- 前置：T3-3 后端 API 就绪（你自己完成）
- 预计：2 天
- 交付：
  - `console/src/components/studios/knowledge/` 全部组件
  - `store/knowledgeStore.ts`（Zustand + immer）
  - `api/knowledgeApi.ts`（React Query）
  - `hooks/useKnowledge.ts`
  - `types/knowledge.ts`
- 重点组件：
  - **UploadDocumentModal**（拖拽上传 + 进度条）
  - **DocumentDetailPanel**（分块统计 + 分块列表）
  - **SnapshotDiffModal**（快照对比）
  - **ACLRuleManager**（ACL 规则管理）
  - **SearchTestPanel**（检索测试）
    - 模式切换：关键词/语义/混合
    - 结果高亮
    - 相关性评分显示
    - 反馈按钮
- 验收：
  - 5 个 Tab 均可交互
  - 文件上传进度正确
  - 检索结果高亮
  - ACL 规则 CRUD
- 参考：[knowledge-studio-atomic-design.md](knowledge-studio-atomic-design.md) §1-2

---

## 必读文档

1. [tool-studio-atomic-design.md](tool-studio-atomic-design.md) — 完整组件树、Store、API、Types
2. [knowledge-studio-atomic-design.md](knowledge-studio-atomic-design.md) — 完整组件树、Store、API、Types
3. [frontend-dev-spec.md](frontend-dev-spec.md) — 前端规范
4. [backend-dev-spec.md](backend-dev-spec.md) — 后端规范
5. [architecture-design-package.md](architecture-design-package.md) — 数据模型、API 契约

---

## 技术要点

### Tool Fixture 测试（Mock）

```typescript
// 关键原则：不发起真实外部调用
- mock Connector 响应（使用预设 fixture）
- 验证 Tool I/O Schema 正确性
- 验证 SideEffects 标注（read-only/managed-write/recommend-only）
- 超时/错误场景测试
```

### Knowledge 文档解析

```typescript
// 解析流程
1. 文件上传（支持 PDF/Word/Markdown/HTML/TXT）
2. 提取纯文本（使用 pdf-parse、mammoth 等库）
3. 分块（按大小/段落/标题）
4. 计算 contentDigest（SHA-256）
5. 存储到 DocumentChunk 表
6. 建立 tsvector 索引（PostgreSQL 全文检索）
7. 生成 embedding（调用 AI 服务，存储到 pgvector）
```

### Knowledge 检索（PostgreSQL）

```typescript
// 关键词模式
SELECT *, ts_rank_cd(to_tsvector('chinese', content), query) AS rank
FROM document_chunks, to_tsquery('chinese', $1) AS query
WHERE to_tsvector('chinese', content) @@ query
ORDER BY rank DESC
LIMIT $2;

// 语义模式（pgvector）
SELECT *, 1 - (content_embedding <=> $1) AS similarity
FROM document_chunks
ORDER BY content_embedding <=> $1
LIMIT $2;

// 混合模式
SELECT *, 0.7 * keyword_rank + 0.3 * semantic_similarity AS score
FROM (
  -- 关键词结果
) k
FULL OUTER JOIN (
  -- 语义结果
) s ON k.chunk_id = s.chunk_id
ORDER BY score DESC;
```

### ACL 权限控制

```typescript
// 权限检查流程
1. 获取用户角色列表
2. 查询 ACL 规则（role + scope + permissions）
3. scope 支持通配符（应用层实现，非 SQL LIKE）
   - `knowledge:*` 匹配所有 knowledge 资产
   - `knowledge:doc123` 精确匹配
4. 检查用户是否有目标 action（read/write/admin）
5. 文档级权限优先于资产级权限（inheritParent: false 时）
```

---

## 约束

- **禁止修改**：共享文件（`v1.ts`、`App.tsx` 等）由 Manager 集成
- **跨 Studio 调用**：通过版本化契约，不直连其他 Studio 内部实现
- **AI 服务**：统一走 Developer A 实现的 `aiService.ts`
- **PostgreSQL 扩展**：必须使用 `pgvector` + `zhparser`，Migration 中包含 `CREATE EXTENSION IF NOT EXISTS`
- **测试证据**：每个验收条件必须有可重复的测试命令和输出日志

---

## 协作

- P2 阶段与 Developer C（Ontology Studio）并行
- P3 阶段与 Developer C（Skill Studio）并行
- T2-3 完成后通知 Developer B 可以开始 T2-4（如果需要前端协助）
- T3-3 完成后通知 Developer B 可以开始 T3-4（如果需要前端协助）

---

## 启动时机

**等待 Manager 通知**：当 Developer A 完成 T1-1（Connector 后端）后，Manager 会通知你开始 T2-3。

在此之前，你可以：
- 阅读 Tool 和 Knowledge 的原子级设计文档
- 搭建组件骨架（不依赖 API 的部分）
- 准备 PostgreSQL 全文检索和 pgvector 的技术预研
- 编写 Store 单元测试（mock API）
- 调研文档解析库（pdf-parse、mammoth 等）

---

## 风险提醒

| 风险 | 缓解措施 |
|------|----------|
| pgvector 安装失败 | Docker 镜像预装；CI 验证 |
| 中文分词准确率不足 | 提供自定义词典配置；支持切换分词器 |
| 大文件解析超时 | 流式解析 + 分块上传 + 超时重试 |
| 检索性能不达标 | 建立 GIN 索引；定期 VACUUM ANALYZE |
