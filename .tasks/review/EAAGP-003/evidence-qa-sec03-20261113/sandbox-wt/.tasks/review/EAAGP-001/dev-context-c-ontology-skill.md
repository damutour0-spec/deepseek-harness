# Developer C 任务上下文（Ontology + Skill 全栈）

- 角色：Full-stack Developer
- 启动时间：P2 阶段开始（等 Developer A 完成 T1-3）
- 分支建议：`feat/eaagp001-ontology-skill`

---

## 你的职责

负责 **Ontology Studio** 和 **Skill Studio** 的全栈实现（前后端），包括：
- Ontology 后端：对象类型、术语映射、AI 匹配、校验
- Ontology 前端：D3.js 关系图、映射统计面板
- Skill 后端：SKILL.md 解析、触发场景、依赖闭包、回归测试
- Skill 前端：Markdown 编辑器、依赖可视化、质量评分面板

---

## 任务清单

### P2 Ontology Studio（全栈）

**T2-1 Ontology Studio 后端**
- 前置：Developer A 完成 T1-3（Schema 后端）
- 预计：2 天
- 交付：
  - `server/src/controllers/ontologyController.ts`
  - `server/src/services/ontologyService.ts`
  - `server/src/repositories/ontologyRepository.ts`
  - `server/src/models/ontology.ts`
  - `server/src/routes/ontology.ts`
- API 端点：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/ontology/{draftId}`
  - 对象类型: `GET/POST/PUT/DELETE .../object-types/...`
  - 术语映射: `GET/POST/PUT/DELETE .../mappings/...`
  - AI 匹配: `POST /api/v1/ai/ontology-match`
  - 校验: `POST .../validate`
  - 统计: `GET .../statistics`
- 验收：
  - URI 唯一性检测
  - 循环继承检测（DFS/BFS 算法）
  - 关系目标验证
  - 单元测试 ≥ 80%
- 参考：[ontology-studio-atomic-design.md](ontology-studio-atomic-design.md) §3-4

**T2-2 Ontology Studio 前端**
- 前置：T2-1 后端 API 就绪（你自己完成）
- 预计：2 天
- 交付：
  - `console/src/components/studios/ontology/` 全部组件
  - `store/ontologyStore.ts`（Zustand + immer）
  - `api/ontologyApi.ts`（React Query）
  - `hooks/useOntology.ts`
  - `types/ontology.ts`
- 重点组件：
  - **RelationGraph**（D3.js 关系图可视化）
    - 节点拖拽、缩放
    - 高亮路径
    - 性能优化（≤ 500 节点）
  - **MappingStatistics**（映射统计面板）
  - **AIMatchPanel**（AI 匹配建议）
- 验收：
  - 4 个 Tab 均可交互
  - 关系图可操作（拖拽、缩放、高亮）
  - 统计面板正确渲染
- 参考：[ontology-studio-atomic-design.md](ontology-studio-atomic-design.md) §1-2

### P3 Skill Studio（全栈）

**T3-1 Skill Studio 后端**
- 前置：T2-3（Developer A 完成 Tool 后端）+ T1-3（Schema 后端）
- 预计：2 天
- 交付：
  - `server/src/controllers/skillController.ts`
  - `server/src/services/skillService.ts`
  - `server/src/repositories/skillRepository.ts`
  - `server/src/models/skill.ts`
  - `server/src/routes/skill.ts`
- API 端点：
  - CRUD: `GET/POST/PUT/DELETE /api/v1/studio/skill/{draftId}`
  - 触发场景: `GET/POST/PUT/DELETE .../triggers/...`
  - 依赖闭包: `GET .../dependency-closure`
  - AI 生成: `POST /api/v1/ai/skill-generate`
  - AI 优化: `POST /api/v1/ai/skill-optimize`
  - 回归测试: `POST .../regression`
  - 校验: `POST .../validate`
- 验收：
  - SKILL.md 语法解析（section 检测、code block 闭合）
  - 依赖闭包检查（拓扑排序算法）
  - 互斥规则验证
  - 单元测试 ≥ 80%
- 参考：[skill-studio-atomic-design.md](skill-studio-atomic-design.md) §3-4

**T3-2 Skill Studio 前端**
- 前置：T3-1 后端 API 就绪（你自己完成）
- 预计：2 天
- 交付：
  - `console/src/components/studios/skill/` 全部组件
  - `store/skillStore.ts`（Zustand + immer）
  - `api/skillApi.ts`（React Query）
  - `hooks/useSkill.ts`
  - `types/skill.ts`
- 重点组件：
  - **SkillMarkdownEditor**（Monaco + 预览双模式）
    - Markdown 语法高亮
    - 实时预览
    - 语法检查条
  - **DependencyClosurePanel**（依赖闭包可视化）
  - **RegressionRunner**（回归测试 + 质量评分）
- 验收：
  - 5 个 Tab 均可交互
  - Markdown 编辑→预览实时同步
  - 依赖闭包图正确渲染
- 参考：[skill-studio-atomic-design.md](skill-studio-atomic-design.md) §1-2

---

## 必读文档

1. [ontology-studio-atomic-design.md](ontology-studio-atomic-design.md) — 完整组件树、Store、API、Types
2. [skill-studio-atomic-design.md](skill-studio-atomic-design.md) — 完整组件树、Store、API、Types
3. [frontend-dev-spec.md](frontend-dev-spec.md) — 前端规范
4. [backend-dev-spec.md](backend-dev-spec.md) — 后端规范
5. [architecture-design-package.md](architecture-design-package.md) — 数据模型、API 契约

---

## 技术要点

### Ontology 关系图（D3.js）

```typescript
// 关键算法
- 节点布局：Force-directed graph（d3.forceSimulation）
- 循环检测：DFS 遍历，记录访问路径
- 性能优化：
  - 节点数 > 500 时降级为列表视图
  - 使用 Canvas 渲染（非 SVG）
  - 节流 zoom/drag 事件
```

### Skill 依赖闭包

```typescript
// 关键算法
- 拓扑排序：Kahn's algorithm（BFS）
- 循环依赖检测：DFS + 递归栈
- 闭包计算：从目标 Skill 出发，递归收集所有依赖
```

### SKILL.md 语法解析

```typescript
// 关键规则
- 必须包含 section：`## Objective`、`## Steps`、`## Output`
- Code block 必须闭合（``` 配对）
- 资产引用格式：`@asset:{kind}:{id}`
- 步骤计数：`### Step N:` 格式
```

---

## 约束

- **禁止修改**：共享文件（`v1.ts`、`App.tsx` 等）由 Manager 集成
- **跨 Studio 调用**：通过版本化契约，不直连其他 Studio 内部实现
- **AI 服务**：统一走 Developer A 实现的 `aiService.ts`
- **测试证据**：每个验收条件必须有可重复的测试命令和输出日志

---

## 协作

- P2 阶段与 Developer D（Tool Studio）并行
- P3 阶段与 Developer A（Knowledge 后端）并行
- T2-1 完成后通知 Developer B 可以开始 T2-2（如果需要前端协助）
- T3-1 完成后通知 Developer B 可以开始 T3-2（如果需要前端协助）

---

## 启动时机

**等待 Manager 通知**：当 Developer A 完成 T1-3（Schema 后端）后，Manager 会通知你开始 T2-1。

在此之前，你可以：
- 阅读 Ontology 和 Skill 的原子级设计文档
- 搭建组件骨架（不依赖 API 的部分）
- 准备 D3.js 和 Monaco Editor 的技术预研
- 编写 Store 单元测试（mock API）
