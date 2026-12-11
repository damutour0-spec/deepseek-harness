# Developer B 任务上下文（前端主责）

- 角色：Full-stack Developer（前端优先）
- 启动时间：P0 阶段立即开始（T0-2），后续与 Developer A 串行配合
- 分支建议：`feat/eaagp001-frontend-p0-p1`

---

## 你的职责

负责所有 Studio 的**前端实现**，包括：
- 共享组件库（AssetBrowser、PageHeading、Metrics 等）
- 6 个 Studio 的组件树、Store、API 层、Hooks、Types
- Monaco Editor 集成、D3.js 可视化、Markdown 编辑器

---

## 任务清单

### P0 基础设施（立即开始）

**T0-2 共享前端组件库**
- 预计：0.5 天
- 交付：
  - `console/src/components/studios/shared/AssetBrowser.tsx`
  - `console/src/components/studios/shared/PageHeading.tsx`
  - `console/src/components/studios/shared/Metrics.tsx`
  - `console/src/components/studios/shared/StudioActions.tsx`
  - `console/src/components/studios/shared/ValidationPanel.tsx`
  - `console/src/components/studios/shared/StatusTag.tsx`
  - `console/src/components/studios/shared/StudioBoundary.tsx`
- 验收：Storybook 可预览；单元测试覆盖 Props 渲染
- 参考：[frontend-dev-spec.md](frontend-dev-spec.md) §共享组件

### P1 Connector + Schema 前端

**T1-2 Connector Studio 前端**
- 前置：T0-2 + T1-1 后端 API 就绪（与 Developer A 协调）
- 预计：2 天
- 交付：
  - `console/src/components/studios/connector/` 全部组件
  - `store/connectorStore.ts`（Zustand + immer）
  - `api/connectorApi.ts`（React Query）
  - `hooks/useConnector.ts`
  - `types/connector.ts`
- 组件树：见 [connector-studio-atomic-design.md](connector-studio-atomic-design.md) §1
- 验收：5 个 Tab 均可交互；Store 单元测试；E2E 全流程

**T1-4 Schema Studio 前端**
- 前置：T1-3 后端 API 就绪
- 预计：2 天
- 交付：`console/src/components/studios/schema/` 全部组件
- 重点：
  - Monaco JSON Editor 集成（双向同步）
  - 可视化字段编辑器（嵌套对象、数组）
  - AI 生成对话框
- 验收：5 个 Tab 均可交互；可视化 ↔ JSON 双向同步

### P2 Ontology + Tool 前端

**T2-2 Ontology Studio 前端**
- 前置：T2-1 后端 API 就绪
- 预计：2 天
- 交付：`console/src/components/studios/ontology/` 全部组件
- 重点：
  - **D3.js 关系图可视化**（RelationGraph 组件）
  - 节点拖拽、缩放、高亮路径
  - 映射统计面板
- 验收：关系图可交互（≤ 500 节点）；统计面板正确渲染
- 风险：D3.js 性能，超出节点数降级为列表

**T2-4 Tool Studio 前端**
- 前置：T2-3 后端 API 就绪
- 预计：2 天
- 交付：`console/src/components/studios/tool/` 全部组件
- 重点：
  - Schema 可视化编辑器（双模式：visual ↔ JSON）
  - Connector 绑定选择器
  - Tool 依赖图可视化
- 验收：5 个 Tab 均可交互；双模式编辑器同步

### P3 Skill + Knowledge 前端

**T3-2 Skill Studio 前端**
- 前置：T3-1 后端 API 就绪
- 预计：2 天
- 交付：`console/src/components/studios/skill/` 全部组件
- 重点：
  - **Markdown 编辑器**（Monaco + 预览双模式）
  - SKILL.md 语法高亮
  - 依赖闭包可视化
  - 回归测试质量评分面板
- 验收：5 个 Tab 均可交互；Markdown 编辑→预览实时同步

**T3-4 Knowledge Studio 前端**
- 前置：T3-3 后端 API 就绪
- 预计：2 天
- 交付：`console/src/components/studios/knowledge/` 全部组件
- 重点：
  - **文件上传**（拖拽 + 进度条）
  - 分块预览面板
  - 快照 Diff 查看器
  - ACL 规则管理界面
  - 检索测试面板（关键词/语义/混合模式切换）
  - 检索结果高亮
- 验收：5 个 Tab 均可交互；文件上传进度正确；检索结果高亮

---

## 必读文档

1. [frontend-dev-spec.md](frontend-dev-spec.md) — 项目结构、组件规范、状态管理
2. 各 Studio 原子级设计文档的 §1（组件树）和 §2（组件详细设计）章节
3. [implementation-slices.md](implementation-slices.md) — 精确文件边界

---

## 技术栈要点

- **React 18** + **TypeScript**
- **Ant Design 5**（UI 组件库）
- **Zustand + immer**（状态管理）
- **React Query**（API 层）
- **Monaco Editor**（JSON/Markdown 编辑）
- **D3.js**（关系图可视化）

---

## 约束

- **禁止修改**：`console/src/App.tsx`、`console/src/api.ts`（共享文件由 Manager 集成）
- **共享组件**：优先复用 `shared/` 下已有组件，不重复造轮子
- **响应式**：所有组件必须支持 1280px+ 屏幕宽度
- **无障碍**：表单控件必须有 `label` 或 `aria-label`

---

## 协作

- T0-2 与 Developer A（T0-1/T0-3）并行
- T1-2 需等 Developer A 完成 T1-1 后端 API
- T1-4 需等 Developer A 完成 T1-3 后端 API
- 每个任务完成后提交 Task Completion Report 给 Manager

---

## 并行机会

当 Developer A 在做后端时，你可以：
- 提前搭建组件骨架（不依赖 API 的部分）
- 编写 Store 单元测试（mock API）
- 准备 Storybook 故事
- 优化共享组件
