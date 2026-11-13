# QA 复验报告：TC-RUN-10 旧 `/tasks` 一律 410 `DEPRECATED_ENDPOINT`（D-16，只读，未提交）

- 复验时间：2026-11-13 18:30–18:43（Asia/Shanghai，UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 复验开始时 HEAD：`bec2b40`（`feat(gw): TC-GW-FE-01 ...`）。复验期间另有两笔不涉及本卡文件的提交：`0e18fa5`（18:37:18，GW P1-01/P1-02）、`64ed781`（18:39:49，FLT 文档更正注与 QA 报告）。写本报告时 HEAD 为 `64ed781`。`git diff bec2b40..64ed781 -- governance/src/tasks.ts governance/src/index.ts governance/test/task-pause-409.test.mjs governance/test/run-legacy-resume.test.mjs governance/README.md docs/architecture/技术方案.md` 为空。
- TC-RUN-09b 已提交于 `390e113`（18:04:19 +0800，`fix(run): TC-RUN-09b legacy /tasks/:id/resume returns 409 PAUSE_NOT_SUPPORTED`），是当前 HEAD 的祖先。
- 交付说明：`.tasks/review/EAAGP-004-v2/run-tc10-delivery-2026-11-13.md`（6364 字节，SHA256 `AEC1809F85B8FBF17D9A035502EA8D9414FB2C8D68D3F61AA13BE20B430CA486`，UTF-8 无 BOM，LF）
- 本卡工作区文件均未 `git add` / 未 commit / 未 push；`git diff --cached` 为空。
- decision-log：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md`（SHA256 `8575B8381DE8F70DD055D2BBD7A85B2B003D8E4CEE66A737B17145BAE1547A26`）
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 首位）。日志 UTF-8，不用 shell 重定向。未就地跑仓库机读校验脚本。未改被验代码、备份或 docker。未删除任何非 QA 创建的 `.pgdata-test-*`（含 `.pgdata-test-auto-dispatch-*`）。
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-run10-20261113/`（含 `logs/`、`mutants/`、辅助脚本）。临时树已在拆 junction 并确认仓库 `governance/node_modules` 仍在后删除。

## 0. 结论：**有条件 PASS**

实现、测试、文档追加和变异检查均与交付说明一致，独立临时树与工作区全量回归通过。唯一条件：

- **方案 B（一期下线全部旧 `/tasks`，统一 410）在 decision-log 中尚未落账。** `:297`（18:03）原文仍是「开 TC-RUN-10（…先方案 A 补授权 / B 一期下线，**待 Manager 裁定**）」。其后「18:12–18:16」一节（`:302-320`）未补记选定方案 B。交付说明写「Manager 已裁定走方案 B」，**仅 RUN 转述**。Manager 将方案 B（及「本卡不改 `Tasks.tsx` / `index.ts`」）补记进 decision-log 后，本条件即可解除。

代码与测试本身无阻断缺陷。未 commit。

## 1. 交付说明与备份核验

交付说明列出的 SHA256、字节数、编码全部实测相符；测试备份与当时 HEAD 的 git blob 一致；`tasks.ts` 备份与 `bec2b40`（及之后未改该文件的 `64ed781`）的 `HEAD:governance/src/tasks.ts` blob 一致（`git hash-object` = `git rev-parse`，均为 `5931c68b…`；内容 SHA256 `4A054BB76FB9405D19D49A4232B1B3D46909349893739859B79F8B724A677726`，3703 字节）。

| 文件 | 角色 | 字节 | SHA256 | BOM | CR |
| --- | --- | --- | --- | --- | --- |
| `governance/src/tasks.ts` | 现文件 | 1211 | `D10D09F12F7CC2D27B5F2CAE3AB3238576E0642ABD35B2CD1785A3DF481E553B` | 无 | 无 |
| `governance/src/tasks.ts.bak-20261113-run10` | 备份 = 改前 HEAD | 3703 | `4A054BB76FB9405D19D49A4232B1B3D46909349893739859B79F8B724A677726` | 无 | 无 |
| `governance/test/task-pause-409.test.mjs` | 现文件 | 1145 | `218570E8D545867EC9DD924002306399E48F0665978A11A0D999DFAD5BFC605E` | 无 | 无 |
| `…task-pause-409.test.mjs.bak-20261113-run10` | 备份 = HEAD | 854 | `F5356AB9EC507A7CE2B5E4876504B421042D2CC92129292F446A69F328B01520` | 无 | 无 |
| `governance/test/run-legacy-resume.test.mjs` | 现文件 | 4741 | `61C4739B30A5DED98318D20A7EC9FE5C239159DDA65AE99223C1F1D53191A624` | 无 | 无 |
| `…run-legacy-resume.test.mjs.bak-20261113-run10` | 备份 = HEAD | 4622 | `9B4EBA3898AD156E25B839CA10B0822CF9BF08FD51778EFCA1C6C9A3A43EB806` | 无 | 无 |
| `governance/test/run-legacy-tasks-410.test.mjs` | 新建 | 9509 | `31FD638936055F29ECEE368193E14763E86808754EE3B4698F5448D41470B2A6` | 无 | 无 |
| `docs/architecture/技术方案.md` | 现文件 | 18589 | `DBCF30B14FAC357515860B2BC636E0AC03A3947C4649CA131F7C675181340EBF` | 无 | 无 |
| `docs/architecture/技术方案.md.bak-20261113-run10` | 备份 = HEAD | 18390 | `5BC82B02081678691146F7E4FA4A887E8EBE2D56917AA70B1FDDDBC4E0D314CE0` | 无 | 无 |
| `governance/README.md` | 现文件（多模块） | 8278 | `FC3CEA1265951BD77C177891E37E893F42E557E4DE30D58EDD7264EF852DBA59` | 无 | 无 |
| `governance/README.md.bak-20261113-run10` | RUN 追加前 | 6930 | `9D96497D8CDFBB4BE55D55F09C9F1473D95AC9FABB997E5ECF7987FBD12F417D` | 无 | 无 |
| `governance/README.md.bak-20261113-auto-tc02b` | RUN 追加后 / AUTO 插入前 | 7122 | `20E44ADD6D5C168094586F2BB7A02F3E36B901100BB3254A5B3B42B51298189C` | 无 | 无 |
| `governance/README.md.bak-20261113-gw02b` | = HEAD README | 5432 | `19B301F59A7BF19DA499924621F6DF996A93943E4BCE7C7178149EBAB57C6764` | 无 | 无 |

`git -c core.autocrlf=false diff --numstat HEAD -- governance/src/tasks.ts` 为 `20 70`。`governance/src/index.ts` 相对 HEAD 无差异。

## 2. `tasks.ts` 与鉴权顺序

HEAD（备份）中旧 `/tasks` 共五条，本卡全部改为走 `gone()`，没有遗漏或多出来的路由：

1. `POST /tasks`
2. `GET /tasks`
3. `POST /tasks/:id/pause`
4. `POST /tasks/:id/resume`
5. `POST /tasks/:id/archive`

`gone()` 在 `:9-18`：不引用 `_pool`、不读 `req.body` / `req.params`、不写状态，直接 `reply.code(410).send({ error: { code: 'DEPRECATED_ENDPOINT', message: '旧 /tasks 接口已下线，请改用 /api/v1/task-runs', requestId } })`。`requestId` 取 `String(req.id ?? '')`。`registerTasks(app, _pool)` 签名保留，`index.ts:118` 无需改动，实测也未改。

全局 `onRequest` 仍在 `index.ts:66-102`（`PUBLIC_PREFIXES` 不含 `/tasks`），模块挂载在其后（`:104-125`）。生产入口上匿名请求先被 `:88` 拦成 401 `{ error: 'unauthorized' }`，不会落到 410。已认证请求才到达 `gone()`。这一顺序由未改的 `index.ts` 保证，并由新测试 `run-legacy-tasks-410.test.mjs` 按 `:66-102` 对齐挂载钩子后覆盖。

错误体形状与网关拒绝路径一致：`gateway.ts:311-313` 为 `{ error: { code, message, requestId } }`，`requestId` 来自 `:66-68` 的 `requestIdOf`（`String(req?.id ?? req?.requestId ?? 'gateway')`）。本卡 `gone()` 只取 `req.id`，缺省为 `''` 而不是 `'gateway'`。Fastify 会设置 `req.id`，新测试断言 `requestId` 为非空字符串；此项只作记录，不作为条件。

`DEPRECATED_ENDPOINT` 已在 `governance/README.md:100` 与 `docs/architecture/技术方案.md:300` 的下线注中登记。仓库没有另外的错误码总表可再挂一条。

已清理的符号：`VALID_STATUS`、`TRANSITIONS`、`transition()`。在 `governance`、`node-agent`、`web-legacy`、`bundles`、`docs`、`console` 中检索，生产代码不再引用这些符号（唯一命中 `transition(` 的是 `console/.../TaskPackageStudio.tsx` 的发布状态机，与旧 `task` 表无关）。`fleet-v1.ts:503-507` 的 `/api/v1/task-runs/:id/pause|paused|resume` 仍返回 409 `PAUSE_NOT_SUPPORTED`，不在本卡下线范围；`run-tenant-termination.test.mjs` 对该新路径的 409 断言仍通过。

## 3. 前端 / 调用方影响

- **`web-legacy/src/pages/Tasks.tsx:8,19,21-23` 仍调用旧 `/tasks`（列表 / 创建 / 暂停 / 恢复 / 归档）。** `App.tsx:40,122` 的页面路径 `/tasks` 与 `vite.config.ts:9` 的代理也会打到这些接口。本卡未改该页。交付说明已写明「按裁定不改」；该裁定同样 **仅 RUN 转述**。这是已知断裂：原型 Tasks 页将收到 401（未登录）或 410（已登录），不再能列出或创建旧任务。建议后续单独开卡改走 `/api/v1/task-runs` 或下线该页，不阻断本卡。
- `node-agent`、`bundles` 中没有对旧 `/tasks` API 的调用。
- `docs/architecture/企业Agent平台详细方案设计-v3.1.md` 中的 `POST /tasks/{taskId}/runs` 等是另一套设计路径，不在本卡范围。

## 4. 测试改动与覆盖

### 4.1 `task-pause-409.test.mjs`

相对 HEAD：断言从 409、扁平 `{ error: 'PAUSE_NOT_SUPPORTED' }` 改为 410、嵌套 `{ error: { code, message, requestId } }`，并新增「不查库」、忽略 body。仍是直接调用处理函数（不挂全局钩子），用于锁定 `gone()` 本身，合理。文件名仍含 `409`，建议后续改名，非阻断。

### 4.2 `run-legacy-resume.test.mjs`

相对 HEAD：不再用已下线的 `POST /tasks` 预置数据，改为 SQL `INSERT`；五个调用者场景保留，断言改为 410 与完整错误体（含非空 `requestId`）；仍断言不查库、pending/paused 状态不变。该文件本身仍不挂鉴权钩子，「任意调用者一律 410」测的是处理函数；生产 401/410 分工由新测试覆盖。改动合理。

### 4.3 新建 `run-legacy-tasks-410.test.mjs`

- 动态端口（或 `TEST_PG_PORT_RUN_LEGACY_TASKS_410`）。
- `makeApp` 的 `onRequest` 与 `index.ts:66-102` 对齐（`AUTH_DISABLED=false`；`verifyToken` + 用户/角色/租户查询）。
- `ROUTES`（`:18-24`）覆盖全部五条旧路由。
- 匿名：五条均 401 `unauthorized`，预置 `task.run10.seed` 仍为 `pending`，不查 `task` 表。
- 已认证（`issueToken('alice')` + Bearer）：五条均 410 `DEPRECATED_ENDPOINT`，状态仍为 `pending`，不查 `task` 表。
- 这补上了 QA 在 TC-RUN-09b 报告建议 1 中提出的「挂全局 onRequest，断言匿名 401、已认证 4xx」。

其它 `governance/test/*.test.mjs` 不再请求旧 `/tasks`（除上述三文件外，只有 `run-tenant-termination` 仍测 `/api/v1/task-runs/:id/resume` 的 409）。

## 5. 文档

### 5.1 `docs/architecture/技术方案.md`

相对 HEAD 仅 `+2`。备份与 HEAD 字节级一致；现文件以备份为前缀（`prefixOk=true`），无 BOM、无 CR。文末追加下线注，位于 `:300`，指向原条目 `技术方案:233`（功能全景表中 `| 任务 | … | /tasks | … |` 一行）。内容正确，可随本卡提交。

### 5.2 `governance/README.md`（整份单独提交，不做 RUN-only patch）

按 Manager 要求：本报告只做 hunk 归属与哈希记录，不生成 RUN-only patch。核对时刻（写报告前复测）README SHA256 为 `FC3CEA1265951BD77C177891E37E893F42E557E4DE30D58EDD7264EF852DBA59`（8278 字节，UTF-8 无 BOM，LF）。相对 HEAD 只有三处追加、无删除，归属如下：

1. **GW**（`bak-gw02b`/`HEAD` 5432 字节 → `bak-run10` 6930 字节，追加 1498 字节）：在清单结束后追加「## 测试」及「全量必须加 `--test-concurrency=1`」说明（现 `:75-98`）。
2. **RUN-10**（`bak-run10` → `bak-auto-tc02b` 7122 字节，追加 192 字节，`prefixOk=true`）：文末下线注（现 `:100`）。原文为「旧 `/tasks` 系列接口已下线，统一返回 410 `DEPRECATED_ENDPOINT`，请改用 `/api/v1/task-runs`。原条目见本文件 README:69。」追加当时 M2-4 勾选项确在第 69 行；AUTO 插入 4 行后该勾选项现位于 `:73`，下线注未改行号。交付说明已写明。下线注内容正确。
3. **AUTO-02b**（`bak-auto-tc02b` → 现文件）：在 AUTO 节 `tool_state` 段落后、`## 启动` 前插入 4 行错误码登记（现 `:42-45`，754 字节）。现文件在 `## 启动` 之后的后缀与 `bak-auto-tc02b` 逐字节相同。

提交清单中 README 标注「由 Manager 整份单独提交」。建议在 RUN-10 与 AUTO-02b 均复验通过后，由 QA 再做一次整份核对（本报告不替代那一次）。

## 6. 对 TC-RUN-09b 建议卡的影响

对照 `.tasks/review/EAAGP-004-v2/qa/run-09b-legacy-resume-reverify-2026-11-13.md`（SHA256 `61CBAE1276B91C732FAB2A889D7372EFC720A4781819227CC37280AD420BD01A`，当时结论 PASS）§6 五条建议：

| # | 09b 建议 | 本卡之后 |
| --- | --- | --- |
| 1 | 测试未挂鉴权钩子；建议补「匿名 401、已认证 409」 | **已解决（口径改为 410）**：新测试覆盖匿名 401、已认证 410。 |
| 2 | legacy `/pause` 扁平错误体与 `/resume` 嵌套体不一致 | **已解决**：五条路由均走 `gone()`，统一嵌套 `{error:{code,message,requestId}}`。原 409 口径被 410 取代。 |
| 3 | 文件头、`VALID_STATUS`、`TRANSITIONS.running` 等死代码 | **已解决**：状态表、`transition()` 及过时注释已清理。 |
| 4 | TC-RUN-09b 当时在 `.tasks` 中无书面卡片 | **仍是历史文档缺口**，不因本卡重开；09b 行为已随 `390e113` 提交，并被本卡 410 取代。 |
| 5 | 旧 `/tasks` 无租户过滤与对象级授权 | **已由本卡下线解决**（GET/POST 不再查库）。这正是 decision-log `:297` 开 TC-RUN-10 的原因。前端仍调用旧接口，见 §3。 |

09b 对「legacy `/resume` 返回 409 `PAUSE_NOT_SUPPORTED`」的验收结论被本卡有意取代，不再作为现行口径。

## 7. 独立复跑与变异

跑测试前查询 `Win32_Process`，当时工作区上仍有 GW 全量（`--test-concurrency=1`，约 18:27 起）及另一条 TAP 全量（约 18:31 起）。每约 60 秒复查，18:37:30 仅剩 `resident.mjs` / `node-agent.mjs` 常驻进程后开始。临时树：`git -c core.autocrlf=false archive`（`bec2b40`）+ 仅覆盖本卡四个代码/测试文件 + `governance/node_modules` junction。Windows `tar` 对若干中文文档路径报 `Invalid empty pathname`，`governance` / `node-agent` / `bundles` 等测试所需路径完整。结束后 `cmd /c rmdir` 拆除 junction，确认仓库 `governance/node_modules` 与 `typescript/bin/tsc` 仍在，再删除临时树。PG 数据目录落在证据目录的临时树内。

临时树结果（时间均为 Asia/Shanghai）：

| 项 | 日志 | 时间 | 结果 |
| --- | --- | --- | --- |
| `tsc --noEmit` | `logs/01-tsc.txt` | 18:38:00–18:38:01 | exit 0 |
| `test/task-pause-409.test.mjs` | `logs/02-task-pause-409.txt` | 18:38:01–18:38:02 | 1/1，fail 0 |
| `test/run-legacy-resume.test.mjs` | `logs/03-run-legacy-resume.txt` | 18:38:02–18:38:20 | 1/1，fail 0 |
| `test/run-legacy-tasks-410.test.mjs` | `logs/04-run-legacy-tasks-410.txt` | 18:38:20–18:38:38 | 2/2，fail 0 |
| `test/run-tenant-termination.test.mjs` | `logs/05-run-tenant-termination.txt` | 18:38:38–18:39:00 | 11/11，fail 0（含 `/api/v1/task-runs/:id/resume` 仍为 409） |
| node-agent `node --test test/*.test.mjs`（10 个文件） | `logs/06-node-agent.txt` | 18:39:00–18:39:02 | 51/51，fail 0 |

变异（改的是临时树副本，测完已按原字节恢复，仓库未被修改）：

| 变异 | 做法 | 结果 |
| --- | --- | --- |
| mA 恢复一条旧行为 | 仅把 `POST /tasks/:id/resume` 改回 09b 的 409 `PAUSE_NOT_SUPPORTED` 嵌套体 | **应变红，已变红**：`logs/07-mutant-mA-resume-409.txt`，exit 1，`1 fail`，`409 !== 410`（`匿名-pending`） |
| mB 去掉鉴权顺序 | 在 410 测试的 `onRequest` 开头对 `/tasks` 直接 `return`，模拟钩子不拦旧路由 | **应变红，已变红**：`logs/08-mutant-mB-skip-auth.txt`，exit 1；匿名用例 `410 !== 401`（`GET /tasks` 落到了 `DEPRECATED_ENDPOINT`）；已认证 410 用例仍通过 |

## 8. 工作区全量与 RUN 自测日志

工作区全量（脏树，含其它模块未提交改动；`--test-concurrency=1`；29 个 `*.test.mjs`）于 18:40:00–18:43:32（Asia/Shanghai）执行：`tests 261 / pass 261 / fail 0`，exit 0，`duration_ms 211475.6804`。日志：`logs/09-workspace-full.txt`，文件清单：`logs/09-workspace-full.filelist.txt`。

与 RUN 自测「256/256」的差异：RUN 全量日志 `run-evidence-20261113/run10-gov-test.log` 时间为 18:26 前后，当时尚无随后写入工作区的 AUTO-02b 新增 5 条（AUTO 自述 37/37、全量 261/261）。本轮 261 = 256 + 5，与此相符，不是回归失败。

已核对 RUN 自测日志（均 EXIT 0，无 BOM；时间均为 Asia/Shanghai）：

| 日志 | 结果 |
| --- | --- |
| `run10-gov-tsc.log`（18:19:18） | exit 0 |
| `run10-task-pause-409-test.log`（18:19:09） | 1/1 |
| `run10-legacy-resume-test.log`（18:19:38） | 1/1 |
| `run10-legacy-tasks-410-test.log`（18:20:06） | 2/2 |
| `run10-run-tenant-termination-test.log`（18:20:28） | 11/11 |
| `run10-gov-test.log`（18:26:19） | 256/256，29 个文件，`--test-concurrency=1`，duration 341900 ms |
| `run10-node-agent-test.log`（18:26:29） | 51/51 |

## 9. 非阻断备注

1. `task-pause-409.test.mjs` 文件名仍带 409，与现行 410 口径不符，建议改名。
2. `gone()` 的 `requestId` 缺省与网关 `requestIdOf` 不完全相同，见 §2。
3. README 下线注仍写 `README:69`，AUTO 插入后 M2-4 在 `:73`，见 §5.2。
4. 原型 `Tasks.tsx` 将因 410/401 断裂，见 §3；是否「本卡不改前端」目前仅 RUN 转述。

## 10. 可提交文件清单（QA 不执行 commit）

| 文件 | SHA256 | 说明 |
| --- | --- | --- |
| `governance/src/tasks.ts` | `D10D09F12F7CC2D27B5F2CAE3AB3238576E0642ABD35B2CD1785A3DF481E553B` | 本卡实现 |
| `governance/test/task-pause-409.test.mjs` | `218570E8D545867EC9DD924002306399E48F0665978A11A0D999DFAD5BFC605E` | 本卡测试 |
| `governance/test/run-legacy-resume.test.mjs` | `61C4739B30A5DED98318D20A7EC9FE5C239159DDA65AE99223C1F1D53191A624` | 本卡测试 |
| `governance/test/run-legacy-tasks-410.test.mjs` | `31FD638936055F29ECEE368193E14763E86808754EE3B4698F5448D41470B2A6` | 新建 |
| `docs/architecture/技术方案.md` | `DBCF30B14FAC357515860B2BC636E0AC03A3947C4649CA131F7C675181340EBF` | 仅文末追加下线注，可随本卡 |
| `governance/README.md` | `FC3CEA1265951BD77C177891E37E893F42E557E4DE30D58EDD7264EF852DBA59` | **由 Manager 整份单独提交**（含 GW / RUN-10 / AUTO-02b 三处追加） |
| `.tasks/review/EAAGP-004-v2/run-tc10-delivery-2026-11-13.md` | `AEC1809F85B8FBF17D9A035502EA8D9414FB2C8D68D3F61AA13BE20B430CA486` | 交付说明，是否纳入由 Manager 决定 |

不要提交备份（`.bak-20261113-run10` 等）、`*.log`、或证据目录。本报告是否随 QA 批次提交由 Manager 决定。条件解除前，建议先补记 decision-log 再提交代码。
