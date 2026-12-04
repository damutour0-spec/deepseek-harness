# EAAGP-001-ESLINT 验收证据

**日期**: 2026-12-04  
**工作区分支**: `eaagp-001-eslint`（复跑时 HEAD = `9292f166d26df6751ab253422f17222f66f9dc45`，与 `origin/feat/eaagp001-ontology-skill` 一致）  
**Node**: v24.19.0（`C:\Program Files\nodejs\node.exe`）  
**npm**: 11.17.0  
**依赖**: `console/` 下 `npm ci`（587 packages，postinstall patch-package 已打 esbuild@0.27.2）

本地 `eaagp-001-eslint` 原先停在 `1824527`。执行 `git fetch origin feat/eaagp001-ontology-skill` 后 fast-forward 到 `9292f166` 再复跑，避免对着过期树验收。

## 历史修复（lint 前）

旧清单 `.tasks/in-progress/EAAGP-001-dev-d-eslint-fixes.md` 记录 31 个 error。它们在进入当前基线之前已由下列提交处理，本任务没有再改这些文件：

| 提交 | 作用 |
|---|---|
| `ac9c64f74fc8a5312cd72678e803e387d1568de6` | `ToolStudio.tsx` 不再未使用导入 `SideEffects`、`ToolRuntimeConfig` |
| `d53c9bd9173cb0ee66f5ae7d2369cb490eca996c` | 用精确类型替换 Tool/Knowledge studio 的 `any` |

`d53c9bd` 改动的源码（相对父提交 `ac9c64f`）：

| 文件 | 变更 |
|---|---|
| `console/src/components/studios/knowledge/KnowledgeStudio.tsx` | 17 行类型替换。上传/重解析/URL 导入、解析测试、快照 diff、ACL 测试、检索改为 `KnowledgeDocument`、`ChunkStrategy`、`PermissionTestResult`、`SearchRun`、`SearchStatistics` 及局部结果接口 |
| `console/src/components/platform/KnowledgeStudioPage.tsx` | 同上来源的类型；`studioSave` 改为 `Promise<unknown>` |
| `console/src/components/platform/ToolStudioPage.tsx` | 夹具列改为 `useStudio` 的 `StudioTestRun`；连接器测试结果改为 `{ status, latencyMs, bindingId? }` |
| `console/src/components/platform/ConnectorStudioPage.tsx` | 健康检查/提案过滤改为 `unknown` 断言（该提交说明这是当时挡住 build 的既有类型问题） |

`d53c9bd` 提交说明中的自述验收：`npm run lint` 0 errors、11 warnings；`npm run build` 成功。

当前 `ToolStudio.tsx` 第 9 行导入为 `JsonSchema, ToolContract, RiskLevel, ConnectorBinding, AvailableConnector, TestFixture, TestRun, ValidationResult`，不含 `SideEffects` / `ToolRuntimeConfig`。

清单内两个文件当前都没有 `eslint-disable`，源码中也没有 `any`。

## 本次 lint（后）

命令：`cd console && npm run lint`（`node node_modules/eslint/bin/eslint.js .`）  
退出码：**0**  
结果：**0 errors，11 warnings**（全部是 `react-hooks/exhaustive-deps`，按任务保留）

```
console/src/components/platform/OntologyWorkspace.tsx
  84:9  warning  react-hooks/exhaustive-deps

console/src/components/studios/knowledge/KnowledgeStudio.tsx
  35:6  warning  react-hooks/exhaustive-deps

console/src/components/studios/knowledge/hooks/useKnowledge.ts
  53:6  warning  react-hooks/exhaustive-deps

console/src/components/studios/ontology/OntologyStudio.tsx
  33:6  warning  react-hooks/exhaustive-deps
  37:6  warning  react-hooks/exhaustive-deps

console/src/components/studios/schema/SchemaStudio.tsx
  31:6  warning  react-hooks/exhaustive-deps
  35:6  warning  react-hooks/exhaustive-deps

console/src/components/studios/skill/SkillStudio.tsx
  34:6  warning  react-hooks/exhaustive-deps
  38:6  warning  react-hooks/exhaustive-deps

console/src/components/studios/tool/ToolStudio.tsx
  34:6  warning  react-hooks/exhaustive-deps
  38:6  warning  react-hooks/exhaustive-deps

✖ 11 problems (0 errors, 11 warnings)
```

对照：旧清单 31 errors → 当前基线 0 errors。本次没有新增或删除 ESLint 规则，也没有在清单文件上加 `eslint-disable`。

基线上仍有两处更早的 disable，不在本次 31 error 的现行输出里，因此未改：

- `console/src/components/platform/KnowledgeStudio.tsx` 第 1 行文件级 `eslint-disable @typescript-eslint/no-explicit-any`（与 `studios/knowledge/KnowledgeStudio.tsx` 不是同一个文件）
- `console/src/components/platform/ToolStudioPage.tsx` 第 50 行 `eslint-disable-next-line`（`d53c9bd` 引入，包住 `setContent` 的 `any` 回调）

## 测试

命令：`cd console && npm test`（`vitest run`，Node v24.19.0）  
退出码：**0**  
结果：**Test Files 23 passed (23)，Tests 249 passed (249)**，耗时 5.24s（vitest v5.1.0，2026-12-04 10:05 本地时间）

没有修改测试，也没有跳过用例。

## build

命令：`cd console && npm run build`（`node scripts/build.mjs`，vite v7.3.0）  
退出码：**0**  
结果：1790 modules transformed，`built in 4.24s`。产物 `dist/assets/index-D5SYGi2o.js` 1,255.94 kB，附带既有的 chunk > 500 kB 提示，构建仍成功。

## 本次修改文件

只新增本目录两份说明，console 源码 diff 为空：

- `.tasks/in-progress/EAAGP-001-ESLINT/task-order.md`
- `.tasks/in-progress/EAAGP-001-ESLINT/fix-evidence.md`
