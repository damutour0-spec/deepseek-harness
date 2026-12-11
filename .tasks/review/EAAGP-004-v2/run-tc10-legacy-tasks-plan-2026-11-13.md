# TC-RUN-10 只读方案：旧 `/tasks` 接口补授权或一期下线

- 编写：RUN，2026-11-13（Asia/Shanghai，UTC+8）
- 状态：只读方案，新建本文件。未改任何代码（含 `governance/src/tasks.ts`、`governance/test/run-legacy-resume.test.mjs`）；未 git add / commit / push。
- 来源：QA 对 TC-RUN-09b 的非阻断注记并入本卡，由 Manager 下达方案。
- 行号以本次实读工作区为准（`tasks.ts` 已含 TC-RUN-09b 的 `/resume` 409）。

## 1. 现状

`registerTasks` 在 `governance/src/index.ts:118` 挂到治理面根应用，**无 URL 前缀**，路由即 `/tasks*`。旧模块 `governance/src/tasks.ts` 现有 5 条：

| 方法 | 路径 | 位置 | 行为 |
|---|---|---|---|
| POST | `/tasks` | `:13-21` | 创建，写入 `task` 表（无租户列） |
| GET | `/tasks` | `:25-33` | 列表；SQL 为 `SELECT * FROM task WHERE 1=1`，仅可选 `status` / `instanceId` |
| POST | `/tasks/:id/pause` | `:62-63` | 一律 409；形状为扁平 `{ error: 'PAUSE_NOT_SUPPORTED', message }` |
| POST | `/tasks/:id/resume` | `:66-70` | TC-RUN-09b：一律 409，不查库；形状为 `{ error: { code, message } }`（与 `fleet-v1.ts:507` 一致） |
| POST | `/tasks/:id/archive` | `:73-75` | `transition(..., 'archived')`（`:46-58`），按 id 查改，无租户条件 |

**鉴权钩子：**

- 全局 `onRequest`（`index.ts:67-102`）：`PUBLIC_PREFIXES`（`:66`）只有 `/healthz`、`/admin`、`/auth/wecom/login`、`/auth/wecom/callback`，**不含** `/tasks`。生产下匿名无证书/无 Bearer → 401 `{ error: 'unauthorized' }`（`:87-88`）。`AUTH_DISABLED=true` 时直接放行并写成 dev admin（`:69`）。该钩子只填充 `req.auth`，**不做租户过滤或对象级授权**。
- `fleet-v1.ts:27-30` 的 `preHandler` 在路径不以 `/api/v1/` 开头时直接 `return`，因此 `tenantScope` / `authorizeTask` **不会**落到旧 `/tasks`。
- `tasks.ts` 自身无 `requireUser`、`tenantScope`、`authorize*` 调用。

**缺口（具体位置）：** `GET /tasks`（`:28`）无租户条件，任一已认证调用者可列出全部任务。`POST /tasks`（`:17-19`）与 `/archive`（`:46-47,53-55`）同样不校验租户或对象归属。`task` 表（`governance/db/schema.sql:163-172`）无 `tenant_id`，租户只可能经 `instance_id` 关联旧表 `instance.tenant`（`:66-68`）。`authorizeTask`（`fleet-auth.ts:106-114`）查的是 `task_run` ⋈ `runtime_instance` ⋈ `node`，**不能直接套在旧 `task` 上**。

## 2. 调用方排查

检索范围：governance、node-agent、`console/`、`web-legacy/`、scripts、文档、测试、`.tasks`；排除 `/api/v1/task-runs`、`/automation/tasks`、`/dsh/tasks`、`/api/v1/ai/tasks`。

**生产代码（运行时调用）：**

- 无 node-agent、新 `console/`、governance/scripts 或顶层 scripts 调用。
- 唯一仍打旧 API 的客户端是 `web-legacy/`（package 名 `@mfg/console`）：`src/pages/Tasks.tsx:8,19` 列表/创建，`:21-23` 暂停/恢复/归档；`vite.config.ts:9` 把 `/tasks` 代理到治理面。`src/App.tsx:40,122` 是前端页面路由 `/tasks`，不是 API 定义。
- 治理面只在 `index.ts:22,118` 注册模块，没有其它内部调用方。

**测试：** `governance/test/task-pause-409.test.mjs:5,12`（旧 `/pause`）；`governance/test/run-legacy-resume.test.mjs:88-106`（创建 + `/resume` 409，不经过全局 `onRequest`）。

**文档（非运行时调用）：** `docs/architecture/技术方案.md:233` 将 `/tasks` 列为 M2-4 生命周期（含暂停/恢复/归档）；`governance/README.md:69` 提及 `src/tasks.ts`。`docs/architecture/企业Agent平台详细方案设计-v3.1.md:1045-1051` 写的是另一套 `POST /tasks` + `/tasks/{taskId}/runs` 契约，不是本模块的调用点。`.tasks` 下多处只引用 `tasks.ts` 状态机或已 SUPERSEDED 的 `/dsh/tasks`，与本接口无关。

## 3. 方案 A：给旧接口补租户过滤和对象级授权

- **改动面：** `tasks.ts` 的 GET / POST / archive（pause/resume 已不查库，可不查对象，但仍应先过身份钩子）。新增 `authorizeLegacyTask`：按 `task.instance_id = instance.instance_id` 取 `instance.tenant`，再复用 `fleet-auth.ts` 的 `tenantScope` / `assertRowAccess` 思路（不能直接调用 `authorizeTask` / `authorizeInstance`，后两者绑定 `task_run` / `runtime_instance`）。列表改为 `WHERE instance.tenant = ANY(tenantScope(...))`；创建先 `requireUser` 并校验目标 instance 属于调用方租户。
- **风险：** `instance_id` 可能与 `runtime_instance` 混用，JOIN 对不上会误 404；双 API 长期并存；已认证跨租户列表泄漏会立刻变成回归用例，web-legacy 必须带有效身份与租户。
- **工作量：** 约 1–2 人日（含动态端口测试与 web-legacy 联通确认）。

## 4. 方案 B：一期下线旧接口，统一返回 410 或 409

- **改动面：** 五条路由都不查库、不改状态，统一返回错误；可删除或停用 `transition()`。更新或下线 `web-legacy` 任务页；测试改为断言下线码；文档标明已退役。
- **前提：** Manager 确认 `web-legacy` 任务页不是生产控制台；node-agent / 新控制台无调用（本次排查已确认）；有替代入口（现行 `/api/v1/task-runs`）。
- **410 还是 409：** 建议 **410 `DEPRECATED_ENDPOINT`**。理由：整段接口撤回，不是资源状态冲突；与契约里 G-09 `/dsh/tasks` 退役「窗口内 410」（`p8-session-entry.md:45,253`）一致。409 `PAUSE_NOT_SUPPORTED` 只适合「接口仍在、但不支持暂停/恢复」，不宜扩到 GET/创建/归档。

## 5. 推荐

**推荐方案 B（一期下线，410）。** 现行执行模型已是 `/api/v1/task-runs`；node-agent 与新 `console/` 无旧路径调用；唯一客户端是 `web-legacy` 原型页。GET `/tasks` 对任意已认证用户存在跨租户列表泄漏，补授权（A）还要维持一套已停用暂停的平行状态机，成本高于下线。若 Manager 认定一期仍要保住 `web-legacy` 任务页，则必须先做 A 的 GET/POST/archive（安全项），再另排下线。

## 6. 一并要做的三项（QA 非阻断注记）

| 项 | 方案 A 下怎么落地 | 方案 B 下怎么落地 |
|---|---|---|
| (1) 全局鉴权钩子用例：匿名 401、已认证 409 | 用带 `index.ts` `onRequest` 的应用测 `/pause`、`/resume`：未认证 401；已认证（且 `AUTH_DISABLED` 未开）到路由后 409。GET/POST/archive 匿名同样 401，已认证再走租户授权 | 同样先过全局钩子：匿名 401；已认证再返回 410（若采用本方案推荐）。不要只测裸 `registerTasks` |
| (2) 旧 `/pause` 错误形状改为 `{ error: { code, message } }` | 与 `/resume` / `fleet-v1.ts:507` 对齐，语义仍是 409 `PAUSE_NOT_SUPPORTED` | 若五条都改 410，则 `/pause` 一并改成 410 + 统一形状，不再单独保留扁平 409 |
| (3) 清理已不可达的 paused/running 状态表和注释 | `/pause`、`/resume` 不再调用 `transition`；删除 `TRANSITIONS` 中 `paused`/`running`（`:38-39`）及文件头 `:3-4` 的暂停/恢复叙述；未使用的 `VALID_STATUS`（`:9`）一并清理。保留 `archived`（以及仍被 archive 当作来源的状态名） | 路由不再进入状态机，可删除 `TRANSITIONS`、`transition()`、`VALID_STATUS` 及过时状态机注释 |

后续实施约束：先备份目标文件（不覆盖已有 `.bak*`）；测试用 Embedded Postgres 动态端口（`net.createServer().listen(0)`）；自测通过后送 QA 独立复验；**不 commit / 不 push / 不 git add**，等 Manager 授权再单独提交。不改本方案未点名的其它模块文件。

## 7. 需要 Manager 裁定的点

1. 采用 A 还是 B（RUN 推荐 B + 410）。
2. 若选 B：统一 410 `DEPRECATED_ENDPOINT`，还是继续用 409（不推荐把 `PAUSE_NOT_SUPPORTED` 扩到全部动词）。
3. `web-legacy` 任务页如何处置：同期下线或改挂 `/api/v1/task-runs`，还是一期必须保留（若保留则应先做 A）。
4. 若 B 不能立刻落地，跨租户 `GET /tasks` 泄漏是否接受延迟；RUN 建议不能延迟，至少先做 A 的列表/创建/归档。
5. 匿名访问 `/pause`、`/resume` 的生产口径：维持全局钩子的 **401**，已认证再 **409**（与「先鉴权、后业务码」一致，需在测试中覆盖）；还是改成 fleet 注释里的「未认证也一律 409、避免探测」（这两条路由本来就不查库，409 也不泄露存在性，但与全局 401 习惯不一致）。
