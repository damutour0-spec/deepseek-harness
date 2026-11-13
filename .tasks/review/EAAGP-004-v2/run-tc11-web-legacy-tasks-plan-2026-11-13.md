# TC-RUN-11 方案：web-legacy Tasks 页（2026-11-13，只读）

旧 `/tasks` 已由 TC-RUN-10 统一返回 410。本方案只讨论 `web-legacy` 任务页如何收口，不改代码。

## 1. 现状

`web-legacy/src/pages/Tasks.tsx` 经通用 `CrudPage` 调用旧接口（均走 `web-legacy/src/api.ts`，自动带 `Authorization: Bearer`）：

| 操作 | 位置 | 接口 | 字段 |
| --- | --- | --- | --- |
| 列表 | `:8` `listUrl` | `GET /tasks` | 列：`id`、`post`、`status`、`checkpoint_ref`（`:9-14`） |
| 创建 | `:19` + `:15-18` | `POST /tasks` | 表单 `instanceId`、`post`（必填）；`CrudPage` 把表单值原样 POST |
| 暂停 / 恢复 / 归档 | `:21-23` `actions` | `POST /tasks/:id/pause`、`/resume`、`/archive` | 空 body |

路由：`App.tsx:40` 侧栏「任务」→ `:122` `<Route path="/tasks" element={<Tasks />} />`。开发代理：`vite.config.ts:9` 将 `/tasks` 与 `:11` 的 `/api` 一起代理到 `http://localhost:3000`，`Accept: text/html` 的导航走 SPA fallback（`:21-24`）。

是否仍在构建/部署：**否，已弃用。** 包名仍是 `@mfg/console`（`web-legacy/package.json`），脚本仅有 `dev` / `build`（`tsc && vite build`）/ `preview`，**没有项目级测试**。根目录 `scripts/regression.mjs` 与 `.github/workflows/regression.yml` 只构建/检查新 `console/`，不触及 `web-legacy`。`README.md:24`、`docs/能力清单.md:14`、`docs/项目归档-2026-11-02.md:32` 均写明旧前端已弃用、仅作参考。新主前端是 `console/`（React 19），已有「Task / TaskRun」视图（`console/src/App.tsx:31`，`PlatformPage.tsx:43` → `RuntimePages.tsx` 的 `TasksPage`）。该视图是应用内状态切换，**没有独立 URL 深链接**。

## 2. 方案 X：改为调用 `/api/v1/task-runs`

新接口（`governance/src/fleet-v1.ts`，另有评审/终止在 `task-run-review.ts`）：

- `GET /api/v1/task-runs`（`:374-389`）：查询 `runtimeInstanceId` / `assignmentId` / `status` / `tenantId`；响应 `{ items, nextCursor }`，行是 `task_run`（`id` 为 `run.*`，`runtime_instance_id`、`assignment_id`、C3 `status` 如 `PENDING`/`RUNNING` 等），**没有**旧字段 `post`、`checkpoint_ref`。
- `POST /api/v1/task-runs`（`:264-373`）：必填 `input`，以及 `assignmentId`（或仅当该实例只有一个 Assignment 时可用 `runtimeInstanceId`）；可选 `contextComposition` / `outputTarget` 等。创建前 Assignment 必须就绪，还可能要求上下文投递密钥。返回一行 `task_run`。
- 动作：`/dispatch`、`/start`、`/complete`、`/fail`、`/cancel`（需原因与身份）、`/cancelled`、`/archive`（`:566`）；`/pause`、`/paused`、`/resume`（`:503-507`）**一律 409 `PAUSE_NOT_SUPPORTED`**。归档只允许从 `COMPLETED`/`FAILED`/`CANCELLED`/`TERMINATED`/`TERMINATED_UNCERTAIN` 转入（`task-run-state.ts:35`），不能像旧接口那样从 pending/running/paused 归档。

鉴权：全局 `index.ts` `onRequest` 校验 Bearer；`fleet-v1.ts:27-83` 的 `preHandler` 对 GET 列表做 `tenantScope`，对创建做 `requireUser` + `authorizeAssignment`/`authorizeInstance`，对 archive/cancel 做 `requireUser` + `authorizeTask`。`web-legacy/src/api.ts:4-6` **已经**会带 `Authorization: Bearer ${getToken()}`，改 URL 后鉴权方式可复用。`vite.config.ts:11` 已代理 `/api`。新 `console/src/api.ts` 目前未附加 Bearer（开发多半靠 `AUTH_DISABLED`），不要以其为范本。

字段对照与缺口：

- 列表：必须加 `listPath: (d) => d.items`，否则 `CrudPage:54` 在非数组时显示空表。列要改成 TaskRun 字段；`post` / `checkpoint_ref` **无对应**。
- 创建：**不是「没有路由」，而是形状完全不同。** 旧 `instanceId`+`post` 无法直接映射到 `assignmentId`+`input`，表单与前置条件（就绪 Assignment）都要重做。
- 归档：新接口有 `/archive`，但状态机更严，不能当作旧归档的等价物。
- 暂停/恢复：路由在，但已统一 409；页面若保留按钮只会失败。替代是「取消后重跑」（`/cancel`），这已超出当前 Tasks 页能力。

改动面：主要改 `Tasks.tsx`（URL、`listPath`、列、创建表单、去掉暂停/恢复、按终态限制归档）；一般不必改 `api.ts` / 代理。工作量约 **1～1.5 人日**（含联调）。测试：web-legacy **无页面测试**，只能 `npm run build`（`tsc && vite build`）+ 手工点过 `npm run dev`；不进入现有 CI。把已弃用原型接到 C3 任务模型，性价比低，且会与新 console 的 `TasksPage` 重复。

## 3. 方案 Y：把这一页标为已下线

做法：

1. `Tasks.tsx` 改为下线说明（旧 `/tasks` 已 410，请改用 `/api/v1/task-runs`），并指向新 console 运行中心的「Task / TaskRun」视图（无独立深链接，需在应用内切换；具体入口文案由 Manager 定）。
2. 从 `App.tsx:40` 侧栏移除或改为「已下线」灰项；`:122` 路由可保留为说明页，避免书签落到空白。
3. `vite.config.ts` 的 `/tasks` 代理：导航已走 SPA fallback；API 调用会 410。可保留（无功能影响）或删除（避免误把 API 代理当成仍可用）。不建议只拆代理却保留操作按钮。

改动面：`Tasks.tsx`、`App.tsx`，可选 `vite.config.ts`。约 **0.3 人日**。验证同样只用 `npm run build` + 手工打开 `/tasks` 与导航。不改治理面、不改新 console。

## 4. 推荐与待裁定

**推荐方案 Y。** 理由：web-legacy 文档与 CI 均已弃用，不再构建或部署；新 console 已承载 TaskRun 的创建、列表、派发、取消、终态归档；旧页字段与新 API 缺口大（创建形态、无 checkpoint、暂停/恢复 409）；该页现在打到旧接口就会 410，继续做 X 是在给废弃原型补一套不完整的 TaskRun UI。

请 Manager 裁定：

1. 确认走 Y 还是仍要做 X（例如必须暂时保住 web-legacy 任务页）。
2. 若 Y：侧栏是删除还是保留并标注下线；`/tasks` 路由是否留说明页；`/tasks` 代理是否删除；下线说明里如何描述新 console 入口。
3. 若仍选 X：是否去掉暂停/恢复、创建是否改成 `assignmentId`+`input`、归档是否仅对终态开放。
4. 实施约束（若下达）：先备份、不 commit / 不 push / 不 git add，送 QA 前只跑 web-legacy `build` 与手工验收。

## 5. 裁定与落地（2026-11-13）

Manager 已裁定采用 **方案 Y**。本轮只改 web-legacy 文档页与侧栏文案，未改 `vite.config.ts`、`index.ts`、governance、console/，未 commit / 未 push / 未 git add。

改动文件与行号：

- `web-legacy/src/pages/Tasks.tsx`：整页改为静态下线说明（`:1-18`）。导出名仍为默认导出 `Tasks()`，`App.tsx` 路由无需改动。页面不 import 任何 api/fetch 工具，也不发请求。说明中写明：旧 `/tasks` 一律返回 410 `DEPRECATED_ENDPOINT`（TC-RUN-10）；请改用新 console（仓库目录 `console/`，开发默认 `http://localhost:5173`）的「运行中心」→「Task / TaskRun」视图（源码视图 id `tasks`，`console/src/App.tsx:31`；组件 `TasksPage`，`console/src/components/platform/RuntimePages.tsx`，`data-view="tasks"`）。该视图没有独立 URL 深链接。
- `web-legacy/src/App.tsx:40`：侧栏入口保留，仅将文案由「任务」改为「任务（已下线）」。

已知项：`vite.config.ts` 的 `/tasks` 代理保留，无副作用，暂不改，以免和 GW 冲突（GW 正在 QA 复验）。

测试：

- web-legacy `tsc --noEmit`：EXIT 0，日志 `.tasks/review/EAAGP-004-v2/run-evidence-20261113/run11-web-legacy-tsc.log`
- `vite build`：EXIT 0，产物在 `web-legacy/dist/`（根目录 `.gitignore` 的 `dist/` 已忽略，未被 git 跟踪），日志 `run11-web-legacy-vite-build.log`
- `rg` 确认 `Tasks.tsx` 中 `/tasks` 仅出现在说明文字的 `<code>/tasks</code>`，无列表/创建/暂停/恢复/归档请求。
