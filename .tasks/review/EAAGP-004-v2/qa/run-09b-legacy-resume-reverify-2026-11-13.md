# QA 复验报告：TC-RUN-09b legacy `POST /tasks/:id/resume` 统一 409（D-16 流程，未提交）

- 执行：QA 模块，独立只读复验
- 时间：2026-11-13 17:23–17:45（Asia/Shanghai）
- 环境：li 的 Windows 电脑，`E:\work\deepseek harness\governance`，Node v24.19.0，每条命令前执行 `chcp 65001` 并设置 `[Console]::OutputEncoding=UTF8`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-run09b-20261113/`

## 0. 结论：**PASS**

- 实现：`src/tasks.ts:68-70` 的处理函数不读 `req`、不查库、不改状态，直接返回 409。响应形状与 `fleet-v1.ts:507` 逐字段一致。
- 测试：新测试断言了状态不变和查询次数不变。QA 用 4 个变异副本反向验证，**全部能被新测试抓到**。
- 运行结果：tsc 0；新测试 1/1；`run-tenant-termination` 11/11；全量 195/195（比预期 175 多 20 条，原因已查明，都来自其他代理在复验期间新增的测试，见 §4）；node-agent 51/51；并行 3 个文件全部通过，PG 端口各不相同，没有 ECONNRESET。
- 有 5 条备注，都不阻断（§6）。最主要的一条：测试里的“四种调用者”只是不同的请求头，测试应用**没有任何鉴权钩子**，所以身份并没有真正被区分。在生产环境的完整请求链路中，匿名请求会先在全局 `onRequest` 被拦下返回 401，到不了这个处理函数。

## 1. 基线与文件核对

- 开始时（17:23:13）HEAD：`7f475c76a26d212632f898d8afec213c7df441f5`。
- 复验期间其他人提交了两次，结束时（17:45:02）HEAD：`d6004710fef50ad1264b4fa4ac6321e740b1d62d`：
  - `da4123a`（17:23:36，feat(flt)）
  - `d600471`（17:24:00，test(auto) D-14/G2/S4）
  - 两次提交都不涉及本卡文件。`src/tasks.ts` 仍是 M，`test/run-legacy-resume.test.mjs` 仍是 ??，**都没有提交**。
- SHA256，复验开始和结束时一致：

| 文件 | SHA256 | mtime |
|---|---|---|
| `src/tasks.ts` | `4A054BB76FB9405D19D49A4232B1B3D46909349893739859B79F8B724A677726` | 17:17:53 |
| `src/tasks.ts.bak-20261113-run09b` | `4209D71A61051283FFBDA31CAF4AE8939DE13221D078C42CECD221A3F2186AC5` | 11:31:59（保留了原 mtime） |
| `test/run-legacy-resume.test.mjs` | `9B4EBA3898AD156E25B839CA10B0822CF9BF08FD51778EFCA1C6C9A3A43EB806` | 17:18:03 |
| `src/fleet-v1.ts` | `150BAA84944F78DDB13C8B84730E573ACFA1D42331C75EB09FE3E8F8DDD67236` | 15:22:54 |
| `src/task-run-review.ts` | `A915067B3B53F7909E3D91C04C45F0B09B5247D1F68944BBE3C1A23432B99A9A` | 15:53:57 |

- 备份就是改动前的版本：备份的 `git hash-object` 为 `21ddcc0…`，与 `HEAD:governance/src/tasks.ts` 完全相同。
- `git diff --no-index` 备份 → 现文件：只有一个块 `@@ -63,10 +63,10 @@`，实际替换的是**第 66–69 行**（旧：注释“恢复”、路由头、取 `id`、`return transition(id, 'running', …)`；新：两行注释、路由头、`return reply.code(409)…`）。第 70 行 `});` 没变。RUN 说“66–70 行”，与此一致（多算了闭合行）。`git diff HEAD --stat -- src/tasks.ts` 为 4+/4-。
- `fleet-v1.ts` 和 `task-run-review.ts`：
  - 与 HEAD 相比都没有差异（不在 `git status` 中）。当前内容就是提交 `3b63a42`（16:49:29 +0800，“fix(run): TC-RUN-09 resume 统一 409、S9 终止入口租户口径…”）。
  - `fleet-v1.ts` 对 `.bak-20261113-run`：3+/1-，只在 `:505-507`（`/resume` 改为 `fail(reply, 409, 'PAUSE_NOT_SUPPORTED', …)`）。这一处已由 `qa/run-s9-tc09-pd01-reverify-2026-11-13.md`（15:50）§1 判 PASS。文件 mtime 15:22:54 早于该报告。
  - `task-run-review.ts` 对 `.bak-20261113-s9sec`：107+/26-，内容是 `requireTerminationPrincipal`、`authorizeTerminationTenant`、`writeAuthzLog` 等 S9 改动。这些已由 `qa/run-s9-sec-reverify-2026-11-13.md`（16:06，PASS）§1 覆盖。文件 mtime 15:53:57 早于该报告。
  - 结论：**两个文件只包含之前已验过的改动，本卡没有动它们。**

## 2. 代码审读

### 2.1 处理函数在任何鉴权和查库之前就返回

- `src/tasks.ts:68-70`：

```ts
app.post('/tasks/:id/resume', async (_req, reply) => {
  return reply.code(409).send({ error: { code: 'PAUSE_NOT_SUPPORTED', message: 'task pause/resume is not supported; stop and re-run instead' } });
});
```

  参数是 `_req`，不读 params 或 body，不调用 `pool.query`，也不调用 `transition`（`:46-59`）。`registerTasks`（`:11-77`）**没有注册任何 hook**，路由层面也就没有本模块的鉴权或查库。
- 进程级链路（`src/index.ts`）：
  - `:67-102` 全局 `onRequest` 对所有非公开路径生效（`:66` 公开前缀只有 healthz/admin/wecom 登录回调）。`/tasks/*` 不在其中。
  - 无 token 时 `:88` 直接返回 **401 `{error:'unauthorized'}`**。
  - 有 token 时，`:89-95` 会查 `users`、`role_assignment`、`user_tenants`。
  - `fleet-v1.ts` 的 `preHandler`（`:27-30`）只拦 `/api/v1/` 开头的路径，与 `/tasks` 无关。
  - 所以“不查库”严格来说指**处理函数本身**不查库。认证阶段的查库对所有接口都一样，与 `/api/v1/task-runs/:id/resume` 完全相同，不会因任务 id 是否存在而产生差异。

### 2.2 响应形状对照 `fleet-v1.ts:507`

| 项 | `tasks.ts:69` | `fleet-v1.ts:507`（经 `:20-22` 的 `fail()`） |
|---|---|---|
| 状态码 | 409 | 409 |
| 响应体 | `{ error: { code, message } }` | `{ error: { code: ecode, message } }` |
| code | `PAUSE_NOT_SUPPORTED` | `PAUSE_NOT_SUPPORTED` |
| message | `task pause/resume is not supported; stop and re-run instead` | 相同字符串 |

两边完全一致。注意：同一文件中 legacy `/tasks/:id/pause`（`tasks.ts:62-64`）仍是**扁平**形状 `{ error: 'PAUSE_NOT_SUPPORTED', message: 'task pause is not supported; …' }`，与 legacy resume 以及 fleet-v1 的 pause、resume 都不一致（见 §6 备注 2）。

### 2.3 没有别的路由还能恢复任务

用 `rg -n -i 'resume|paused|RESUMING' src`（排除 .bak）逐条排查：
- legacy `task` 表唯一的状态写入是 `tasks.ts:54`，在 `transition()` 里。`transition` 现在只被 `:75`（`/archive` → `archived`）调用。`TRANSITIONS.running = ['paused']`（`:39`）已经没有任何调用方，成了死表项（备注 3）。整个 `src` 中没有其他 `UPDATE task` 语句（`rg 'UPDATE task'` 只命中 `:54`）。
- `fleet-v1.ts:503-504` 的 `/pause`、`/paused` 和 `:507` 的 `/resume` 都返回 409。`task-run-state.ts:22-23`：`RUNNING` 允许来自 `RESUMING`，但 `RESUMING: []`，且 `src` 中没有任何地方再迁移到 `'RESUMING'`。
- `adapter.ts:53` 和 `dsh-sdk-adapter.ts:321` 的 `resumeTask` 是 DSH 会话接口，`src` 中没有调用方。
- `v1.ts:334-335` 的 `/api/v1/package-releases/:id/pause|resume` 属于发布对象（package_release），不是任务，不在本卡范围。
- `task-run-review.ts:564` 的 `RESUMED` 是复核门的状态，不是任务暂停后的恢复。

### 2.4 匿名请求返回 409 而不是 401，是否会泄露接口存在？对照契约

- 契约来源：
  - `project-plan-2026-11-13.md:83`（RUN 行）：“删除或统一返回 409 PAUSE_NOT_SUPPORTED，补测试｜未认证与已认证请求结果一致”。
  - `decisions/acceptance-2026-11-13.md:141` 的原问题是“/resume 已移出授权正则但仍注册（未认证可 404/409 枚举）”。
  - **D-16**（`decision-log-2026-11-13.md:187,267`）是流程决定（各批先过 QA 复验，再单独提交），不是行为契约。
  - `.tasks` 中**搜不到 `TC-RUN-09b` 字样**（备注 4）。
- 风险判断：
  - **生产环境**下，匿名请求在 `index.ts:88` 统一返回 401，任何非公开路径都一样，包括根本不存在的路由，所以不能用来判断这个接口是否存在，也碰不到处理函数。
  - 已认证请求一律 409，与任务 id 是否存在、属于哪个租户都无关，无法枚举对象。
  - 只有在 `AUTH_DISABLED=true`（`index.ts:69`，开发模式）或像新测试那样不挂全局钩子时，匿名请求才会得到 409。即便如此，暴露的也只是“这个路由已注册”，而 `/pause` 同样是这种情况。
  - 结论：**没有实质风险**，满足“避免借 /resume 探测对象是否存在”的目标。
- 契约字面：“未认证与已认证请求结果一致”在生产链路上并不成立（401 对 409）。但 `fleet-v1` 的 `/resume` 也是这样，已在 TC-RUN-09 被判 PASS；契约的本意是防止枚举，这一点已经满足，所以不改结论。

## 3. 测试是否可信：`test/run-legacy-resume.test.mjs`

- 结构：只有 1 个 `test(...)`（`:88-114`），在里面用 for 循环跑 5 个用例（`:98-110`）：
  - anonymous-pending
  - same-tenant-paused
  - cross-tenant-pending
  - anonymous-unknown
  - same-tenant-unknown
  
  每个用例都断言 409（`:107`）、`error.code`（`:108`）和 `error.message`（`:109`）。所以 1 条测试实际覆盖了 5 个场景，任一场景失败，整条测试就失败。
- 状态不变：`:93` 直接插入一条 paused 任务；`:94-95` 确认前提；`:111-112` 断言 pending 和 paused 两条任务的状态都没变。`loadStatus`（`:84-86`）直接用 `pool`，**不计入**查询次数。
- 查询次数：`makeApp`（`:21-32`）把只带 `query` 方法的计数包装对象传给 `registerTasks`。`:97` 记录基线，`:113` 断言没有变化。这样做可信，原因有三：
  - `tasks.ts` 只用到 `pool.query`（`:17`、`:32`、`:47`、`:53`）。
  - 如果被验代码改用 `pool.connect()`，包装对象没有这个方法，会抛 TypeError 导致 500，测试照样失败。
  - 计数器只统计经 `registerTasks` 发出的查询，测试自己的校验查询不会混进来。
- **局限（备注 1）**：
  - `makeApp` 没有挂任何 `onRequest` 或 auth 钩子，`x-anonymous`、`x-principal`、`x-tenants` 这些请求头根本没人读。五个“身份”对服务端来说是同一种请求，差别只在任务 id 和任务状态（pending、paused、不存在）。
  - 因为处理函数完全不读 `req`，“对任何身份一致”是由实现本身保证的，所以测试结论成立；但测试名和场景标签言过其实。
  - 测试里“匿名请求返回 409”也不代表生产行为（生产是 401，见 §2.4）。

### 3.1 反向验证（QA 变异副本，被验文件没有改动）

- 做法：把测试复制到 `mutants/run-legacy-resume.qa-copy.test.mjs`，只改了两处：
  - 依赖改为从 `governance/node_modules` 解析，`registerTasks` 按环境变量 `QA_TASKS_VARIANT` 加载证据目录中的副本。
  - PG 数据目录改到 `mutants/` 下。
  
  断言部分一字未改。`tasks.ts` 只有 type import，可以直接复制。

| 变异体 | 内容 | 结果 | 失败的断言 |
|---|---|---|---|
| control | 当前 `tasks.ts` 原样复制 | **1/1 通过**（证明这套复制环境可用） | — |
| mA-backup | 备份 `.bak-20261113-run09b` 的原行为：`transition(id,'running')` | **失败** | `anonymous-pending code`：pending 走旧逻辑返回 409 `{error:'invalid_transition'}`，状态码碰巧也是 409，被 `:108` 的 code 断言拦下 |
| mB-query | 正确返回 409，但先执行一次 `SELECT status FROM task` | **失败** | `:113` “/resume must not query the database”，actual 6、expected 1 |
| mC-flat | 改成扁平形状 `{error:'PAUSE_NOT_SUPPORTED'}` | **失败** | `:108` code 为 undefined |
| mD-silent-transition | 先静默执行 `transition(id,'running')`，再返回正确的 409 | **失败** | `:112` “paused task must not become running”，actual 'running' |

结论：新测试的形状、查询次数、状态不变三类断言都能独立发挥作用，**把 `tasks.ts` 恢复成备份行为时测试一定失败**。证据：`06-mutant-*.log`，`mutants/` 下的副本。变异运行时间为 17:38:42–17:43:36。

## 4. 运行结果（Asia/Shanghai）

| # | 命令 | 时间 | 结果 | 证据 |
|---|---|---|---|---|
| 1 | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | 17:25:02–17:25:04 | exit 0 | `01-tsc.log` |
| 2 | `node --import tsx --test test/run-legacy-resume.test.mjs` | 17:25:04–17:28:31 | tests 1 / pass 1 / fail 0 | `02-run-legacy-resume.log` |
| 3 | `node --import tsx --test test/run-tenant-termination.test.mjs` | 17:28:31–17:31:30 | tests 11 / pass 11 / fail 0 | `03-run-tenant-termination.log` |
| 4 | `node --import tsx --test test/*.test.mjs` | 17:31:30–17:37:45 | **tests 195 / pass 195 / fail 0**，无 ECONNRESET/EADDRINUSE | `04-full.log` |
| 5 | node-agent：`node --test test/*.test.mjs`（cwd `node-agent`） | 17:38:40–17:38:42 | tests 51 / pass 51 / fail 0 | `05-node-agent.log` |
| 6 | 变异副本 ×5 | 17:38:42–17:43:36 | 见 §3.1 | `06-mutant-*.log` |
| 7 | 并行：run-legacy-resume、run-tenant-termination、automation-dispatch | 17:43:51–17:44:51 | 1/1、11/11、32/32；PG 端口 62509/62511/62513 各不相同；ECONNRESET/EADDRINUSE 0；开跑时没有其他测试进程 | `07-parallel-*.log`，`07-parallel-meta.txt` |

- **全量为什么是 195 而不是 175**：复验期间其他代理改动了测试目录，175 + 15 + 5 = 195：
  - `test/gateway-rules-authz.test.mjs` 新增（17:23:47，未跟踪，15 个 `test(`）：+15。
  - `test/automation-dispatch.test.mjs` 在 17:27:28 被改（新增备份 `.bak-20261113-auto-tc02`；`test(` 从 27 个变成 32 个）：+5。
  - RUN 的 175（17:19–17:21）发生在这两处改动之前，与上次 QA 的 174 + 本卡新测试 1 条吻合。本卡的测试在 QA 全量中通过（`04-full.log` 中出现 `.pgdata-test-run-legacy-resume-27088`，以及 TC-RUN-09b 的 ✔ 行）。
- 运行偏慢（异常记录）：
  - 17:25–17:37 期间，机器上**还有其他代理的测试在跑**：17:26:25 起有一轮全量；17:27:47 起有 automation-dispatch（tap reporter）；17:29:07 起有 sec-resource-revocation；17:33:29 起又有一轮全量（PID 28048）。高峰时有 56–81 个 postgres 进程，还有一批 initdb 从 17:31 一直挂到 17:33。
  - 受此影响，第 2、3 项各花了约 3 分钟（主要卡在 initdb），全量用了 374.5 秒。都只是变慢，没有失败，没有端口冲突，也没有 ECONNRESET。
  - 第 7 项是在确认没有其他测试进程后才跑的。

## 5. RUN 自报日志核对（`.tasks/review/EAAGP-004-v2/run-evidence-20261113/`）

| 文件 | mtime | 自报 | 日志实际 | 核对 |
|---|---|---|---|---|
| `run09b-gov-tsc.log` | 17:18:16 | tsc 0 | `EXIT: 0`，无诊断输出 | 符合 |
| `run09b-legacy-resume-test.log` | 17:18:37 | 1/1 | tests 1 / pass 1 / fail 0，`EXIT: 0` | 符合 |
| `run09b-run-tenant-termination-test.log` | 17:19:00 | 11/11 | tests 11 / pass 11 / fail 0，`EXIT: 0` | 符合 |
| `run09b-gov-test.log` | 17:21:25 | 175/175 | tests 175 / pass 175 / fail 0，duration 139.1s，`EXIT: 0` | 符合 |

四份日志都晚于 `tasks.ts`（17:17:53）和新测试（17:18:03）的最后修改时间，对应的是被验版本。RUN 日志中的统计符号和中文有 GBK/UTF-8 乱码，不影响数字。RUN 没有提交 node-agent 日志，QA 复跑结果为 51/51，与基线一致。

## 6. 备注与新发现（都不阻断）

1. **测试身份是名义上的**：测试应用没有鉴权钩子，5 个场景的请求头没人读（§3）。结论靠实现不读 `req` 来保证。建议在测试名或注释中说明，或者补一条挂全局 `onRequest` 的用例，断言匿名 401、已认证 409。可以作为低优先级补测项。
2. **legacy pause 与 legacy resume 的形状不一致**：`tasks.ts:63` 的 `/tasks/:id/pause` 是扁平 `{error:'PAUSE_NOT_SUPPORTED', message:'task pause is not supported…'}`，而 `:69` 的 resume 是嵌套形状。fleet-v1 的 pause 和 resume（`:503-507`）都是嵌套形状。本卡按要求对齐了 `fleet-v1.ts:507`，这样做是对的；legacy pause 是 TC-RUN-04 时留下的（`test/task-pause-409.test.mjs` 覆盖了它）。建议 Manager 决定是否统一，不开阻断卡。
3. `tasks.ts:3` 的文件头注释（“paused ⇄ running”）、`:9` 的 `VALID_STATUS` 含 `paused`，以及 `:39` 的 `TRANSITIONS.running=['paused']`，都已经没有入口可达，是死代码和过时说明。建议顺手清理（不影响行为）。
4. **TC-RUN-09b 在 `.tasks` 中没有书面卡片**，用 `rg 'TC-RUN-09b|09b'` 只能找到代码注释。行为口径只能对照 `project-plan-2026-11-13.md:83` 和 `acceptance-2026-11-13.md:141`。建议 Manager 在决策日志或卡片中补录。
5. legacy `/tasks` 模块整体（`POST /tasks`、`GET /tasks`、`/archive`）没有租户过滤和对象级授权：`GET /tasks`（`:25-34`）会列出所有任务，`task` 表本身没有 tenant 列。这是 M2-4 遗留问题，**不在本卡范围**，但与“legacy 入口”主题相关，建议 SEC/RUN 评估是否下线或补鉴权，可以开一张非阻断卡。

## 7. `.pgdata` 残留（只记录，没有删除）

- 本 QA 运行创建的 PG 目录全部已自动清理：
  - 全量和单跑：`auto-dispatch-6592`、`flt-auto-toolstate-29464`、`flt-tool-30872`、`manifest-17836`、`run-legacy-resume-27088`、`run-legacy-resume-31388`、`run-review-14676`、`run-tenant-30512`、`run-tenant-800`、`sec-revocation-8748-36033e39`，经 `Test-Path` 确认都已不存在。
  - 变异副本和并行运行的目录也都不存在。`mutants/` 下只剩副本源文件。
- 复验开始时（17:23）共 29 个 `.pgdata-*`，结束时（17:45）共 41 个。新增的 12 个**都不是 QA 产生的**，来自同时段其他代理的测试运行：

| 目录 | 创建 → 最后写入 |
|---|---|
| `.pgdata-test-manifest-30940`、`.pgdata-test-run-review-8732` | 17:26:27 → 17:29（对应 17:26:25 起的那轮他人全量） |
| `.pgdata-test-{auto-dispatch-22928, flt-auto-toolstate-6088, flt-tool-6920, manifest-25816, market-listing-6852, run-legacy-resume-29932, run-review-30956, run-tenant-30264, sec-revocation-14124-44e78a00}` | 17:30:49–17:30:50 → 17:31（某轮他人全量被中断） |
| `.pgdata-test-manifest-10108` | 17:31:41 → 17:37:31 |

## 8. 合规声明

- 被验文件没有任何改动（开始和结束时哈希一致）。没有覆盖已有文件，没有删除备份，也没有删除任何不属于 QA 的 `.pgdata`。
- 没有 commit，没有 push。没有操作 docker、`resident.mjs`、`skill-studio.ts`。
- 新建的文件只有本报告和 `evidence-run09b-20261113/`（日志、变异副本、复制的测试）。