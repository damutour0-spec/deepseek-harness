# EAAGP-001 ESLint 修复任务 — Developer D

**任务类型**: 代码质量修复（非功能缺陷）
**门禁影响**: `npm run test:ui` / `node scripts/regression.mjs` 的 console lint 步骤因本清单错误而失败
**截止日期**: Manager 集成验收前
**验收命令**: 在 `console/` 目录运行 `npm run lint`，输出 `0 errors`（warnings 允许保留）

## 背景

T4-1 集成后执行全量回归，TypeScript 编译与后端测试全部通过，但 ESLint 仍有 31 个 error，全部位于你负责的 Tool / Knowledge 前端文件。这些是 `@typescript-eslint/no-explicit-any` 与 `no-unused-vars` 规则违规，需要以精确类型替换 `any`。

可参考的类型定义：
- `console/src/components/studios/tool/types.ts`（ToolContract / TestRun / ValidationResult / ConnectorBinding / AvailableConnector / TestFixture / JsonSchema / RiskLevel）
- `console/src/components/studios/knowledge/types.ts`（KnowledgeDocument / KnowledgeSnapshot / ACLRule / ParserConfig / SearchMode / SearchStatistics）
- API 返回类型见对应 `toolApi.ts` / `knowledgeApi.ts`，多数已是泛型 `get<T>()`，调用处无需再断言

## 错误清单

### 1. console/src/components/studios/knowledge/KnowledgeStudio.tsx（18 errors）

| 行:列 | 规则 |
|---|---|
| 133:20 | no-explicit-any |
| 133:36 | no-explicit-any |
| 135:57 | no-explicit-any |
| 136:73 | no-explicit-any |
| 243:59 | no-explicit-any |
| 247:48 | no-explicit-any |
| 260:51 | no-explicit-any |
| 310:47 | no-explicit-any |
| 327:65 | no-explicit-any |
| 328:64 | no-explicit-any |
| 334:48 | no-explicit-any |
| 418:82 | no-explicit-any |
| 427:48 | no-explicit-any |
| 509:44 | no-explicit-any |
| 527:15 | no-explicit-any |
| 528:15 | no-explicit-any |
| 529:20 | no-explicit-any |
| 529:36 | no-explicit-any |

### 2. console/src/components/platform/KnowledgeStudioPage.tsx（11 errors）

| 行:列 | 规则 |
|---|---|
| 298:53 | no-explicit-any |
| 299:12 | no-explicit-any |
| 344:47 | no-explicit-any |
| 344:91 | no-explicit-any |
| 362:47 | no-explicit-any |
| 383:29 | no-explicit-any |
| 388:48 | no-explicit-any |
| 492:48 | no-explicit-any |
| 597:42 | no-explicit-any |
| 615:46 | no-explicit-any |
| 700:44 | no-explicit-any |

### 3. console/src/components/studios/tool/ToolStudio.tsx（0 errors 待验证 + 2 warnings）

以下 2 个 unused-vars error 已由集成方在 commit ac9c64f 中修复，拉取最新分支后确认：

| 行:列 | 规则 | 状态 |
|---|---|---|
| 9:41 | no-unused-vars ('SideEffects') | 已修复 |
| 9:54 | no-unused-vars ('ToolRuntimeConfig') | 已修复 |
| 34:6 | react-hooks/exhaustive-deps | warning，可保留 |
| 38:6 | react-hooks/exhaustive-deps | warning，可保留 |

## 修复要求

1. 拉取最新 `feat/eaagp001-ontology-skill` 分支后再修改，避免与 ac9c64f 冲突。
2. 用具体 interface 或 `Record<string, unknown>` 替换 `any`；优先复用 types.ts 已有定义，不要新建重复类型。
3. 不改变运行时行为，纯类型层面修改；如遇类型确实无法确定（如动态 JSON），用 `unknown` + 类型守卫。
4. 仅修改上表所列文件，不要顺带重构无关代码。
5. 完成后运行：
   ```
   cd console && npm run lint && npm run build
   ```
   两者均需通过。

## 接口影响

无。仅类型标注变化，不涉及 API、数据库或事件契约。

## 回滚方式

单分支提交，`git revert` 即可。

## 证据要求

Task Completion Report 需附：
- 修复前后 `npm run lint` 输出对比
- `npm run build` 通过截图或日志
- 修改文件列表与 diff 摘要
