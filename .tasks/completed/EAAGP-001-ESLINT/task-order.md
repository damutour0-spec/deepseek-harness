# EAAGP-001-ESLINT：console 31 个 ESLint error 复核

**任务类型**: 代码质量复核（遗留清单 EAAGP-001-dev-d-eslint-fixes 重新派发）
**执行人**: Full-stack Developer（Grok）
**基线**: `feat/eaagp001-ontology-skill` @ `9292f166d26df6751ab253422f17222f66f9dc45`
**验收命令**: 在 `console/` 目录、Node 24 下运行 `npm run lint`，输出 `0 errors`（warnings 允许保留）

## 范围

旧清单声称的 31 个 error：

- `console/src/components/studios/knowledge/KnowledgeStudio.tsx`（18 个 `@typescript-eslint/no-explicit-any`）
- `console/src/components/platform/KnowledgeStudioPage.tsx`（11 个 `@typescript-eslint/no-explicit-any`）
- `console/src/components/studios/tool/ToolStudio.tsx`（2 个 `no-unused-vars`：`SideEffects`、`ToolRuntimeConfig`，旧清单记为 commit `ac9c64f` 已修）

约束：用已有类型替换 `any`；不删规则、不加 `eslint-disable`；不削弱既有测试；不改清单外的源码。

## 结论

这 31 个 error 已在基线提交 `d53c9bd9173cb0ee66f5ae7d2369cb490eca996c`（父提交 `ac9c64f`，信息 `fix(studio): resolve ESLint no-explicit-any errors in Tool/Knowledge studios`）中替换为 `types.ts` 与局部接口。该提交是当前 `feat/eaagp001-ontology-skill` 的祖先。

2026-12-04 在 Node v24.19.0 上复跑 `npm run lint`：**0 errors，11 warnings**。本次不改 console 源码。证据见 `fix-evidence.md`。
