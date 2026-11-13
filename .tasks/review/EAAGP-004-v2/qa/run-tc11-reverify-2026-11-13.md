# QA 复验报告：TC-RUN-11 web-legacy Tasks 页方案 Y 落地（D-16，只读，未提交）

- 复验时间：2026-11-13 18:59–19:07（Asia/Shanghai，UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 复验开始时 HEAD：`815621d`（`815621d9d4fb6166dea29f23817a8e938ff6f971`，2026-11-13 18:58:10 +0800，`docs(run): README line-ref errata for RUN-10 note, QA review`）。写本报告时 HEAD 为 `8552b41`（`8552b412ec076deec9444208cce241c96aa91afa`，2026-11-13 18:59:48 +0800，`docs(decision-log): 补记 18:54–18:56 裁定（方案 C 扩到权限点路径、TC-GW-03、TC-RUN-11 方案 Y）及 QA 核对报告`）。`git diff 815621d..8552b41 -- web-legacy` 为空；该提交只改 decision-log 并新增 QA 核对短报告，不涉及本卡源文件。
- 裁定依据：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（31259 字节，SHA256 `81DB981B7ADEECFB2B52452D63D6CE91DE6CB10FAF5BA6FD763D473D7A005B88`，现已纳入 `8552b41`）`:339`（18:55）：TC-RUN-11 采用方案 Y；Tasks.tsx 改成静态下线说明页，不调用任何旧 `/tasks` 接口，引导用户改用新 console 的 Task / TaskRun 视图；侧栏入口保留，标注「（已下线）」；这次不改 `vite.config.ts`，`/tasks` 代理登记为已知项。
- 本卡工作区文件均未 `git add` / 未 commit / 未 push；`git diff --cached` 为空。
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 首位）。`chcp 65001`。日志 UTF-8 无 BOM、不用 shell `>` 重定向。未在仓库 `web-legacy/` 原地跑构建，未写仓库内 `dist`。未用 worktree / stash。`git` 一律带 `-c core.autocrlf=false`。未改被验文件、备份或 docker。
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-run11-20261113/`（含 `logs/`、`run-tsc-vite.mjs`、`web-legacy-head-815621d.zip`）。临时树在拆 junction 并确认仓库 `web-legacy/node_modules` 仍在后已删除。zip 文件名写 815621d，实际 `git archive` 时 HEAD 已是 `8552b41`，两者 `web-legacy` 内容相同。
- 构建前曾等待仓库内 `node --import tsx --test --test-concurrency=1 --test-reporter=tap test/*.test.mjs`（PID 27700，约 19:02:07 启动，19:06 前退出）结束；确认无其它 `tsc` / `vite` / `node --test` 后再跑本卡构建。

## 0. 结论：**PASS**

实现、方案文件追加、编码和隔离构建均与 RUN 自报及 decision-log 18:55 裁定一致。未发现阻断缺陷。未 commit。

## 1. SHA256、备份与相对 HEAD 的 diff

全部实测与 RUN 自报相符。两份源文件备份与 `815621d` / `8552b41` 的 `HEAD:` blob 逐字节相同。

| 文件 | 角色 | 字节 | SHA256 | BOM | CR | 行尾 |
| --- | --- | --- | --- | --- | --- | --- |
| `web-legacy/src/pages/Tasks.tsx` | 现文件 | 1016 | `2E3E243991953923BAC1B18B937155C517675CC115F1B113822E5929F81B83F1` | 无 | 无 | LF×18 |
| `web-legacy/src/pages/Tasks.tsx.bak-20261113-run11` | 备份 = HEAD | 993 | `AB51846B149C694CF90EDBA16389C5FD9EF996E574DD6458E0842DB479D96182` | 无 | 无 | LF×27 |
| `web-legacy/src/App.tsx` | 现文件 | 5544 | `6FBEB3C2286A10627108DAEF515B773210E5A2C537C1C4942989C5A967F52B7B` | 无 | 无 | LF×146 |
| `web-legacy/src/App.tsx.bak-20261113-run11` | 备份 = HEAD（备份文件名自行定位） | 5529 | `79F4C888A8D708A7995FB6D8E501B33408D0B669B6C0219356EEDF6AAB31E61D` | 无 | 无 | LF×146 |
| `.tasks/review/EAAGP-004-v2/run-tc11-web-legacy-tasks-plan-2026-11-13.md` | 现文件（末尾追加 §5） | 7967 | `2BA6826110BA0E401DF45077CB52B7DE1A9E3C11609582C988A3F81856029F62` | 无 | 无 | LF×74 |
| 同路径 `.bak-20261113-run11` | 追加前（现文件前缀） | 6384 | `D5630B722630915F03B7B749271EF79BCD71D98B0EDBAB6C303567C2C4CC6A45` | 无 | 无 | LF×57 |

`git -c core.autocrlf=false hash-object`：Tasks 备份 / HEAD blob 均为 `de5f6ce56853ed4e76af77e281c5d4954f76e85e`；App 备份 / HEAD blob 均为 `9a11f37a4843d2d369088bdee3e83552b4073aac`。用 `git show HEAD:…` 取出的字节与备份 `Buffer.compare` 相等。

`git -c core.autocrlf=false diff HEAD -- web-legacy/src/pages/Tasks.tsx`：整页由 27 行的 `CrudPage`（`listUrl` / `createEndpoint` / 暂停·恢复·归档均打旧 `/tasks`）改写为 18 行静态说明，无其它文件被这次 diff 带出。

`git -c core.autocrlf=false diff HEAD -- web-legacy/src/App.tsx` 只有一处，共 15 字节（「（已下线）」的 UTF-8）：

```
-  { path: '/tasks', label: '任务' },
+  { path: '/tasks', label: '任务（已下线）' },
```

对应 `App.tsx:40`。`App.tsx:13` 的 `import Tasks from './pages/Tasks'` 与 `App.tsx:122` 的 `<Route path="/tasks" element={<Tasks />} />` 均仍在，与备份 / HEAD 一致。文件总行数仍为 146。

工作区里 `web-legacy/vite.config.ts`、`web-legacy/src/pages/Gateway.tsx` 相对 HEAD 有修改，属于 GW 第二轮未提交改动，不在本卡范围。隔离树使用 `git archive HEAD:web-legacy` 后再只覆盖本卡两个源文件，未带上这两份 GW 文件。

## 2. 新 `Tasks.tsx` 不发请求，文案与裁定一致，无 XSS

`web-legacy/src/pages/Tasks.tsx:1-18` 为默认导出 `Tasks()`，只渲染静态 JSX：

- 不引用 `../api`、`../components/CrudPage`，不含 `fetch(`、`axios`、`XMLHttpRequest`、`useEffect`、`post(`、`get(`、`createEndpoint`、`listUrl`。
- `/tasks` 只出现在 `:6` 的说明文字 `<code>/tasks</code>`，没有 `/tasks/` 请求路径，也没有列表 / 创建 / 暂停 / 恢复 / 归档调用。
- `:6-7` 写明旧 `/tasks` 已于 2026-11-13 由 TC-RUN-10 下线，一律返回 410 `DEPRECATED_ENDPOINT`，本页为静态说明、不再请求任何接口。
- `:10-14` 引导改用新 console 的 Task / TaskRun 视图，入口为全局导航「运行中心」→ 二级导航「Task / TaskRun」。与裁定原文一致。

源码核对已复核，引用正确：

- `console/src/App.tsx:29-31`：分组 `id: 'runtime'`、label「运行中心」；子项 `{ id: 'tasks', label: 'Task / TaskRun' }` 在 `:31`。
- `console/src/components/platform/RuntimePages.tsx:154` 导出 `TasksPage`；`:185` 根节点 `data-view="tasks"`。
- 文案已说明该视图没有独立 URL 深链接，须在应用内切换。

XSS / 外链：无 `dangerouslySetInnerHTML`、`javascript:`、`eval(`、`innerHTML`、`document.write`，无用户可控输入。唯一外链是 `:11` 硬编码 `<a href="http://localhost:5173">http://localhost:5173</a>`（本地开发默认地址，非运行时拼接）。不构成 XSS。见文末建议。

## 3. 全库检索：其它文件对 `Tasks` / 旧 `/tasks` 的引用

在 `console`、`node-agent`、`web-legacy`、`governance/src` 的已跟踪源码中检索 `import Tasks`、`pages/Tasks`、`/tasks`（排除 `node_modules`、`dist`、`*.bak*`）。另对上述目录及 `governance/test` 的未跟踪源文件做了同样检索。

当前仍 import `Tasks` 页面组件的，只有 `web-legacy/src/App.tsx:13`。

当前源码中其它 `/tasks` 命中均不在本卡改动范围内，也不构成「另有客户端仍当旧 CRUD 页来用」：

- `governance/src/tasks.ts:22-26` 及 `governance/src/index.ts:22`：TC-RUN-10 已下线的五条旧路由，一律 410 `DEPRECATED_ENDPOINT`（已在先前复验通过并提交）。
- `governance/test/run-legacy-tasks-410.test.mjs`、`run-legacy-resume.test.mjs`、`task-pause-409.test.mjs`：对应 410 回归测试。
- `web-legacy/src/App.tsx:40,122`：前端路由与侧栏，见第 1 节。
- `web-legacy/src/pages/Tasks.tsx:6`：说明文字中的 `<code>/tasks</code>`。
- `web-legacy/vite.config.ts:9`：`API_PATHS` 中的 `/tasks` 代理。HEAD 与工作区均仍保留该项；按 18:55 裁定本卡不改，登记为已知项。工作区该文件另有 GW 追加的 `/gateway`、`/auth`，与本卡无关。

`console/`、`node-agent/` 源码没有旧 `/tasks` API 调用，也没有 import `web-legacy` 的 `Tasks` 页。历史 QA 变异副本与已过时的 TC-RUN-10 文档仍提到「Tasks.tsx 还在打旧接口」，那是本卡落地之前的状态，不以那些文档为当前事实。

## 4. 方案文件：只在末尾追加，内容与实现、裁定一致

`.tasks/review/EAAGP-004-v2/run-tc11-web-legacy-tasks-plan-2026-11-13.md`：UTF-8 无 BOM、LF、无 CR。前 6384 字节与 `.bak-20261113-run11`（SHA256 `D5630B72…6A45`，即 QA 先前审过的只读方案稿）逐字节相同；追加 1583 字节。备份 57 行（均 LF 结尾），现文件 74 行：第 58 行为空行，第 59–74 行为「## 5. 裁定与落地（2026-11-13）」。

第 5 节与实现、18:55 裁定一致：采用方案 Y；只改 Tasks 页与侧栏文案；未改 `vite.config.ts` / `index.ts` / governance / console；`Tasks.tsx:1-18` 静态说明且不发请求；`App.tsx:40` 文案改为「任务（已下线）」；`/tasks` 代理保留为已知项，以免和 GW 冲突。自测命令与日志路径也已写明。该方案文件此前 18:57:22 的版本即是这一份，Manager 已说明与代码一并提交。

## 5. 隔离树构建，并对照 RUN 自测日志

临时树：`git archive --format=zip HEAD:web-legacy` 解到证据目录下的 `tmp-web-legacy`，只覆盖工作区的 `src/pages/Tasks.tsx` 与 `src/App.tsx`。覆盖后这两文件 SHA256 与工作区相同；`vite.config.ts`、`src/pages/Gateway.tsx` 的 SHA256 与工作区不同、与 HEAD 相同（未带入 GW 未提交改动）。`node_modules` 用 `mklink /J` 指向 `E:\work\deepseek harness\web-legacy\node_modules`。

命令与结果（日志 UTF-8 无 BOM、LF）：

- `C:\Program Files\nodejs\node.exe node_modules\typescript\bin\tsc --noEmit`：EXIT 0，耗时 1024 ms。日志 `.tasks/review/EAAGP-004-v2/qa/evidence-run11-20261113/logs/qa-run11-web-legacy-tsc.log`（306 字节，SHA256 `3BE9E08F3BBDF4F952BF2FFEA9D617025FD6E950B8CBAA743DDA7C0347341F5D`）。开始于 2026-11-13 19:06:47 Asia/Shanghai（UTC+8）。
- `C:\Program Files\nodejs\node.exe node_modules\vite\bin\vite.js build`：EXIT 0，耗时 976 ms，产物写在临时树 `dist/`，未写仓库 `web-legacy/dist`。日志 `qa-run11-web-legacy-vite-build.log`（629 字节，SHA256 `D3D0335AE30B3427021CA31EBEACAF310BE938DC8B732F7EAE24BBFC79B0A716`）。开始于 2026-11-13 19:06:48 Asia/Shanghai（UTC+8）。输出摘要：

```
vite v5.4.21 building for production...
transforming...
✓ 63 modules transformed.
dist/index.html                   0.40 kB │ gzip:  0.31 kB
dist/assets/index-BdwzkHcB.css    2.42 kB │ gzip:  0.94 kB
dist/assets/index-Dqc3LHcV.js   205.76 kB │ gzip: 65.96 kB
✓ built in 563ms
```

临时树产物：`index.html` 415 字节（SHA256 `52CBB8E9C06080EFE80051C4961B315C967846050F97632FB71C8098C9CDBE4E`）；`index-BdwzkHcB.css` 2415 字节（SHA256 `A1A4887BE5735C9871723E964899243F9E14CAB7C045FD36BF9A8A4F9F9DD74B`）；`index-Dqc3LHcV.js` 208924 字节（SHA256 `9CA2F8518ADE1E91166C83A53153971AAB3EA64AC6002B555E7EE55EC0F90E96`）。

对照 RUN 自测日志（`.tasks/review/EAAGP-004-v2/run-evidence-20261113/`，均为 UTF-8 无 BOM、无 CR、EXIT 0）：

- `run11-web-legacy-tsc.log`（130 字节，SHA256 `95298B890F38AE299FED14A852B1FA95826DB4F67F3A1333BCB6C53279EC9799`）：命令相同，CWD 为仓库 `web-legacy`，EXIT 0。与 QA 隔离树结论一致。
- `run11-web-legacy-vite-build.log`（454 字节，SHA256 `57EBCC13949AD806A9194D99BE34BA1407BD53E5E2F43E6244C59EE1F1041680`）：同样 63 modules、vite 5.4.21、EXIT 0；CSS 文件名与体积相同；JS 为 `index-DSIfHLLC.js`（205.92 kB / gzip 66.01 kB），与 QA 隔离树的 `index-Dqc3LHcV.js`（205.76 kB / gzip 65.96 kB）不同。原因：RUN 在仓库 `web-legacy` 原地构建，当时工作区已包含 GW 未提交的 `vite.config.ts` 与 `Gateway.tsx`。仓库 `web-legacy/dist` 的 mtime 为 2026-11-13 18:56:53，对得上 RUN 日志，QA 未改写该目录。本卡验收以隔离树为准，两者均为 EXIT 0。见建议。

拆树：先 `cmd /c rmdir` 去掉 junction，确认 `E:\work\deepseek harness\web-legacy\node_modules` 仍在，再删除 `tmp-web-legacy`。

## 6. 可提交文件（不含备份与日志）

| 文件 | 字节 | SHA256 |
| --- | --- | --- |
| `web-legacy/src/pages/Tasks.tsx` | 1016 | `2E3E243991953923BAC1B18B937155C517675CC115F1B113822E5929F81B83F1` |
| `web-legacy/src/App.tsx` | 5544 | `6FBEB3C2286A10627108DAEF515B773210E5A2C537C1C4942989C5A967F52B7B` |
| `.tasks/review/EAAGP-004-v2/run-tc11-web-legacy-tasks-plan-2026-11-13.md` | 7967 | `2BA6826110BA0E401DF45077CB52B7DE1A9E3C11609582C988A3F81856029F62` |
| `.tasks/review/EAAGP-004-v2/qa/run-tc11-reverify-2026-11-13.md`（本报告） | 以落盘为准 | SHA256 见致 RUN / Manager 的回报，不写入正文以免自指 |

不要把 `vite.config.ts`、`Gateway.tsx`、备份或日志纳入本卡提交。decision-log 已在 `8552b41` 入库，无需再交。

## 7. 建议（不构成条件）

1. RUN 自测在仓库 `web-legacy` 原地执行，工作区当时含 GW 未提交改动，故 vite JS 产物哈希与隔离树不同。以后自测建议同样用 `git archive` 隔离树，只覆盖本卡文件。
2. `Tasks.tsx:11` 硬编码 `http://localhost:5173`。无 XSS 风险；若生产或实际 console 地址不同，说明文案可能过期。已写明须在应用内切换视图、无深链接，可接受。
3. `vite.config.ts:9` 的 `/tasks` 代理按裁定保留。本页已不再发 `/tasks` 请求，代理目前无页面侧副作用；待 GW 第二轮提交后再视情况清理，不必本卡处理。

未 commit。
