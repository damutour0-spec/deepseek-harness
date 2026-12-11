# TC-RUN-10 交付说明（2026-11-13）

Manager 已裁定走方案 B：一期下线全部旧 `/tasks`，统一返回 410 `DEPRECATED_ENDPOINT`。本卡只改文档与下列文件，**未 commit、未 push、未 git add**。未改 `governance/src/index.ts`（路由注册与全局 `onRequest` 保持原样，鉴权钩子仍先执行），未改 `web-legacy/src/pages/Tasks.tsx`。

TC-RUN-09b 对旧 `POST /tasks/:id/resume` 的 **409 `PAUSE_NOT_SUPPORTED` 口径已被本卡的 410 `DEPRECATED_ENDPOINT` 取代**（09b 已在本地提交 `390e113`）。

## 1. 改动文件与行号

### `governance/src/tasks.ts`

- 备份：`governance/src/tasks.ts.bak-20261113-run10`
- SHA256：`d10d09f12f7cc2d27b5f2cae3ab3238576e0642abd35b2cd1785a3df481e553b`（1211 字节，UTF-8 无 BOM，LF）
- 备份 SHA256：`4a054bb76fb9405d19d49a4232b1b3d46909349893739859b79f8b724a677726`
- `:9-18` `gone()`：不查库、不读 body、不改状态，统一 `410`，错误体为 `{ error: { code: 'DEPRECATED_ENDPOINT', message: '旧 /tasks 接口已下线，请改用 /api/v1/task-runs', requestId } }`。`requestId` 取 `req.id`，形状对齐网关等既有 `{error:{code,message,requestId}}` 写法（G-09 `/dsh/tasks` 的 410 仅在设计文档约定，源码中尚无实现可抄）。
- `:20-27` 五条旧路由全部走 `gone()`：`POST /tasks`、`GET /tasks`、`POST /tasks/:id/pause`、`POST /tasks/:id/resume`、`POST /tasks/:id/archive`。
- 已清理不可达的 `VALID_STATUS`、`TRANSITIONS`（含 paused/running）、`transition()` 及过时暂停/恢复注释。`registerTasks(app, _pool)` 签名保留，`index.ts:118` 无需改动。

### 测试

- `governance/test/task-pause-409.test.mjs`（`:5` 起）：断言 410 与上述错误体（含 `requestId`），且不查库。
  - SHA256：`218570e8d545867ec9dd924002306399e48f0665978a11a0d999dfad5bfc605e`
  - 备份：`governance/test/task-pause-409.test.mjs.bak-20261113-run10`（SHA256 `f5356ab9ec507a7ce2b5e4876504b421042d2cc92129292f446a69f328b01520`）
- `governance/test/run-legacy-resume.test.mjs`（`:98` 起）：改用 SQL 预置任务（不再走已下线的 `POST /tasks`）；任意调用者一律 410；不查库、不改状态。
  - SHA256：`61c4739b30a5ded98318d20a7ec9fe5c239159dda65ae99223c1f1d53191a624`
  - 备份：`governance/test/run-legacy-resume.test.mjs.bak-20261113-run10`（SHA256 `9b4eba3898ad156e25b839ca10b0822cf9bf08fd51778efca1c6c9a3a43eb806`）
- 新文件 `governance/test/run-legacy-tasks-410.test.mjs`（文件原不存在，无需改名）
  - SHA256：`31fd638936055f29ecee368193e14763e86808754ee3b4698f5448d41470b2a6`
  - `:47-80` 挂载与 `governance/src/index.ts:66-102` 对齐的全局 `onRequest`（`verifyToken` + 用户/角色/租户查询；`AUTH_DISABLED=false`）。
  - `:167` SQL 预置 `task.run10.seed`（`pending`）。
  - `:196` 匿名请求五条旧路由均返回 401 `unauthorized`，状态不变，不查 `task` 表。
  - `:209` 已认证（`issueToken('alice')` + `Authorization: Bearer`）五条旧路由均返回 410，状态仍为 `pending`，不查 `task` 表。
  - Embedded Postgres 使用动态端口。

### 文档（只在文末追加，不改原有内容）

- `governance/README.md`
  - 备份：`governance/README.md.bak-20261113-run10`
  - 追加前 SHA256：`9d96497d8cdfbb4be55d55f09c9f1473d95ac9fabb997e5ecf7987fbd12f417d`（与备份一致）
  - 追加刚完成时 SHA256：`20e44add6d5c168094586f2bb7a02f3e36b901100bb3254a5b3b42b51298189c`（7122 字节；当时校验：备份是新文件前缀，`prefixOk=True`，无 BOM，LF）
  - 当前工作区 SHA256：`fc3cea1265951bd77c177891e37e893f42e557e4de30d58edd7264ef852dba59`（8278 字节）。追加完成后，其它在途改动在文中插入了 TC-AUTO-02b 错误码条目，因此**当前文件不再以本次备份为前缀**；下线注仍在文末 `:100`，AUTO 插入内容未改。注内按任务要求写明原条目在 `README:69`（追加当时 M2-4 勾选项的行号；AUTO 插入后该勾选项现位于 `:73`）。
- `docs/architecture/技术方案.md`
  - 备份：`docs/architecture/技术方案.md.bak-20261113-run10`
  - 追加前 SHA256：`5bc82b02081678691146f7e4fa4a887e8ebe2d56917aa70b1fddbc4e0d314ce0`（与备份一致）
  - 追加后 SHA256：`dbcf30b14fac357515860b2bc636e0ac03a3947c4649ca131f7c675181340ebf`（18589 字节；`prefixOk=True`，无 BOM，LF）
  - 下线注在 `:300`，注明原条目在 `技术方案:233`。

## 2. 测试数字

全部门禁与回归均 **EXIT 0**。证据目录：`.tasks/review/EAAGP-004-v2/run-evidence-20261113/run10-*.log`。

| 项 | 日志 | 结果 |
| --- | --- | --- |
| governance `tsc --noEmit` | `run10-gov-tsc.log` | 0 错误 |
| `test/task-pause-409.test.mjs` | `run10-task-pause-409-test.log` | 1/1 通过 |
| `test/run-legacy-resume.test.mjs` | `run10-legacy-resume-test.log` | 1/1 通过 |
| `test/run-legacy-tasks-410.test.mjs` | `run10-legacy-tasks-410-test.log` | 2/2 通过 |
| `test/run-tenant-termination.test.mjs` | `run10-run-tenant-termination-test.log` | 11/11 通过 |
| governance 全量（`--test-concurrency=1`，29 个文件） | `run10-gov-test.log` | **256/256 通过**，fail 0 |
| node-agent 全量 | `run10-node-agent-test.log` | **51/51 通过**，fail 0 |

全量中**没有非 RUN 的失败**（亦无任何失败项可列）。`run-tenant-termination` 中「`/resume` 返回 409 `PAUSE_NOT_SUPPORTED`」一条针对的是 `/api/v1/task-runs/:id/resume`（fleet-v1），不是已下线的旧 `/tasks/:id/resume`，仍通过。

## 3. 已知影响

- **`web-legacy/src/pages/Tasks.tsx` 会收到 410**：该页仍调用旧 `/tasks`（列表/创建/归档/暂停/恢复）。本卡按裁定不改该文件；原型 Tasks 页将无法再列出或创建旧任务，需后续改走 `/api/v1/task-runs` 或下线该页。
- 匿名调用者在挂了全局 `onRequest` 的生产入口上先得到 **401**，不会落到 410；已认证调用者得到 410。
- 旧 `/pause` 原先扁平 `{error,message}` 形状已随下线一并改为与其它路由相同的嵌套 `{error:{code,message,requestId}}`。

## 4. 约束落实情况

先备份（后缀 `.bak-20261113-run10`，已有备份不覆盖）、测试用动态端口、证据已落盘、不 commit / 不 push / 不 git add。工作区上述文件目前为未暂存变更（`M` / `??`），`git diff --cached` 为空。
