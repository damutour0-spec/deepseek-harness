# TC-AUTO-02b / TC-AUTO-02c 只读复验报告（并发 409 补 current 字段）

- 卡片：TC-AUTO-02b（并发 0 行路径）+ TC-AUTO-02c（并发回退 409 补 `current`，与非并发路径键集合一致）
- 复验日期：2026-11-13（Asia/Shanghai，UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- 当前 HEAD：`64ed781aaad9ff9d5c96afa3401a24a27fab4212`（短哈希 `64ed781`）
- HEAD 提交：`docs(flt): TC-FLT doc correction notes, evidence logs, QA reports`
- 任务预期 HEAD 为 `0e18fa5`：该提交是当前 HEAD 的祖先；`dispatch.ts` 与 `automation-dispatch.test.mjs` 在 `0e18fa5` 与 `64ed781` 之间无差异（与已提交的 `d600471` / TC-AUTO-01 基线相同）
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 首位）
- 送验方：AUTO模块（自报 SHA256 与自测 37/37、全量 261/261；本轮逐项独立核对，未采信其日志）
- 本报告：`.tasks/review/EAAGP-004-v2/qa/auto-tc02b-02c-reverify-2026-11-13.md`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-auto-tc02b-02c-20261113/`
- 上轮相关：`.tasks/review/EAAGP-004-v2/qa/auto-tc02-tool-state-audit-reverify-2026-11-13.md`（TC-AUTO-02 PASS）；02b 静态结论见下文 §2

## 0. 结论

**PASS**

| 项 | 结论 |
| --- | --- |
| SHA256 与增量 | 工作区两文件及 README 的 SHA256 与 AUTO 自报全长一致；相对 `.bak-20261113-auto-tc02c` 的 02c 增量就是 dispatch.ts +2/−1、测试文件 +12，无其它改动 |
| 02b 三条静态结论 | 在 02c 代码上仍然成立：少改的 3 行只是 `startListenApp` 的 `db` 参数；retry/0 行路径仍在同一 `FOR UPDATE` 事务里；404 响应不泄露跨租户是否存在 |
| `current` 来源 | 取自同一事务、同一 `client`、带 `tenant_id=$2` 的重读行 `curRow.tool_state`，不会把其他租户的状态写进响应 |
| 实测（临时树） | `tsc --noEmit` exit 0；AUTO 37/37；HEAD+两文件隔离全量 24 个测试文件 219/219（`--test-concurrency=1`），均 exit 0 |
| 变异 | 在证据副本上去掉 `current`、或改成错误值 `NOT_INVOKED` 后，新断言均变红（exit 1，1 fail / 0 pass） |
| 提交范围 | 建议只提交上述两文件；`migrations.mjs` 的 `migration-v31-skill-manifest.sql` 注册行与 `governance/README.md` 均不在本卡提交范围 |

未 commit，未改被验工作区代码。复验结束时两文件 SHA256 与审查开始时相同。

## 1. 基线、SHA256 与增量

静态审查与实测窗口：2026-11-13 18:39:58–18:48:04 +08:00（Asia/Shanghai）。开始前工作区有大量其他模块未提交改动。等待 RUN-10 在工作区 `governance` 内的全量进程（pid 23432 等，18:40:00–18:43:32）结束后才启动本轮测试，避免嵌入式 PG 抢跑。本轮测试全部在临时树进行，未在仓库原地跑校验脚本。

备份命名与以往一致：`.bak-20261113-auto-tc02c` 是 02c **之前**（即 02b 终态）的副本，不是 02c 之后。

### 1.1 SHA256（全长）

| 文件 | SHA256 | 字节 | 编码 |
| --- | --- | --- | --- |
| `governance/src/automation/dispatch.ts`（工作区现文件） | `FDE3968968D1D4358B42958B244B88F70E192268951521218CDEC19A8EBAAE52` | 41918 | UTF-8 无 BOM，纯 LF（765 行） |
| `dispatch.ts.bak-20261113-auto-tc02c`（02b 终态） | `AA520BF0ED1C1DF09F29B498F831FAEE1B5E8FDEB092BCED12DBBC14952E97FF` | 41801 | 同上（764 行） |
| `dispatch.ts.bak-20261113-auto-tc02b`（02 终态，上轮 TC-AUTO-02 报告中的现文件） | `046974BC9024595D39B8AAB63404DE546793E2893B071498A78951C554BDF085` | 39781 | 同上（727 行） |
| `governance/test/automation-dispatch.test.mjs`（工作区现文件） | `9BC7EC4403E26537D0B500775D516A78DA37427DF92378BE3F76C7CC840A0129` | 61919 | UTF-8 无 BOM，纯 LF（1041 行） |
| `automation-dispatch.test.mjs.bak-20261113-auto-tc02c` | `6840E2ABDFDDAD47A3A2D40CB3B394F756063A056E151F34819F3A63061C785B` | 61124 | 同上（1029 行） |
| `automation-dispatch.test.mjs.bak-20261113-auto-tc02b` | `4B325F3DA47D4EDA5B29F970DB471C07B21D9EE81FC00AB596C88F0B18289AA9` | 51682 | 同上（846 行） |
| `governance/README.md`（工作区，本卡不提交） | `FC3CEA1265951BD77C177891E37E893F42E557E4DE30D58EDD7264EF852DBA59` | 8278 | UTF-8 无 BOM，纯 LF（100 行） |
| `governance/db/migrations.mjs`（工作区，本卡不提交） | `B733A26F894F68BE76E64EB7228B2C91D80640CB84C5E0466D15AFB82287F463` | 1230 | UTF-8 无 BOM，纯 LF（34 行） |

AUTO 自报的 `dispatch.ts` `FDE39689…8EBAAE52`、测试文件 `9BC7EC44…840A0129`、README `FC3CEA12…852DBA59` 均与现文件全长一致。

`git -c core.autocrlf=false hash-object`：HEAD 的 `dispatch.ts` / 测试文件 blob 与 `.bak-20261113-auto-tc02`（即已提交的 TC-AUTO-01 / S4 版本）相同（`4375d086…` / `90298227…`）。`git diff 0e18fa5 HEAD --` 这两文件为空。

### 1.2 02c 增量（相对 `.bak-20261113-auto-tc02c`）

`git -c core.autocrlf=false diff --no-index`（证据：`diff-02c-dispatch.ts.diff`、`diff-02c-test.mjs.diff`）：

- `dispatch.ts`：**+2 / −1**，只改 `setToolState` 并发回退分支一处。`:713-717`（备份行号 `:713`，现文件 `:715-717`）由

  `await rejectRegression(String(curRow.tool_state), 'tool_state 已被并发推进，拒绝回退', { attempted: toolState });`

  改为注释 + `{ current: curRow.tool_state, attempted: toolState }`。与 AUTO 声称完全一致。

- 测试文件：**+12 / −0**，只动「TC-AUTO-02b 并发：…当前已推进更远 → 409…」这一条（现文件 `:953-991`）：增加 `let raced`、把响应存下来，并追加断言：`raced.current === row.tool_state === 'INVOKED'`；再走一条非并发回退，断言两条路径 409 键集合 `deepEqual`，且等于 `['attempted', 'current', 'error', 'message']`。未改其它用例。

### 1.3 完整 02b+02c（相对 02 终态 / 相对 HEAD）

| 对照 | dispatch.ts | 测试文件 |
| --- | --- | --- |
| 相对 `.bak-20261113-auto-tc02b`（02 终态，上轮已 PASS） | +47 / −9 | +198 / −3 |
| 相对 HEAD（含已 PASS 的 TC-AUTO-02 + 02b + 02c） | +69 / −9 | +374 / −0 |

02c 改的是 02b 新加的那一行 details，所以 02b+02c 合在一起相对 02 终态是 +47/−9，而不是 02b 的 +46/−9 再简单加上 +2/−1。

相对 HEAD 的完整 diff 见证据 `diff-vs-HEAD-dispatch-and-test.diff`。工作区另外还有 `governance/README.md` +31 与 `governance/db/migrations.mjs` +1，均不属于本卡，见 §5。

## 2. 代码审查与上轮三条静态结论

`setToolState` 现位于 `dispatch.ts:648-738`。02c 只改并发 `REGRESSION` 分支的 details 对象（`:715-717`），未改事务边界、SQL、租户过滤或 404 口径。

### 2.1 「测试少掉的 3 行只是 startListenApp 的 db 参数，没有削弱测试」——仍然成立

02b 相对 02 终态，把既有助手

```
async function startListenApp()
registerAutomationDispatch(srv, pool)
registerFltToolEvents(srv, pool)
```

改成（现文件 `:671`、`:678-679`）

```
async function startListenApp(db = pool)
registerAutomationDispatch(srv, db)
registerFltToolEvents(srv, db)
```

正好 3 行。这是为了把 `racingPool` / 故障注入池传进 HTTP 服务，02b 的并发与 500 信封用例都依赖它。默认参数仍是 `pool`，原 TC-AUTO-02 用例继续 `startListenApp()`，行为不变。02c 的 +12 行未再改这 3 行（`bak-tc02c` 与现文件该函数逐字相同）。

### 2.2 「retry/0 行路径还在同一个 FOR UPDATE 事务里」——仍然成立

- `:659` `BEGIN`，`:660` `SELECT * … WHERE dispatch_key=$1 AND tenant_id=$2 FOR UPDATE`，之后条件 `UPDATE`（`:693-697`）与 0 行循环（`:705-721`）都走同一个 `client`。
- 循环内重读（`:706`）同样是该 `client` 上的 `SELECT … dispatch_key=$1 AND tenant_id=$2`（未再写 `FOR UPDATE`，但行锁已在 `:660` 持有）。`racingPool`（测试 `:856-876`）的 hook 也是在**同一** `real` 连接上先 `setBy` 再让本次 `UPDATE` 落空，用以模拟「锁内已见的并发推进」。
- `rejectRegression`（`:670-682`）在该事务里写审计，成功则 `COMMIT` 再抛 409；失败则在 `COMMIT` 前抛 500，外层 `:732-734` 因 `committed === false` 而 `ROLLBACK`。重试一次再落空的 `TOOL_STATE_CONFLICT`（`:719`）同样尚未提交，随后回滚。02c 未改变这条路径。

### 2.3 「404 不泄露跨租户是否存在」——仍然成立

- 主路径记录不存在（`:662`）仍走 `dispatchNotFound`（`:146-157`）：若其它租户有同 `dispatch_key`，只在服务端 `authz_log` 记 `actualTenants`，对外一律 `404 DISPATCH_NOT_FOUND` / 文案「派发记录不存在」，无 details。
- 0 行后再读不到行（`:708`）直接抛同一 `404`、同一文案、无 details，不查其它租户。公开响应与主路径相同，不会多透露「是否存在于别的租户」。
- `tenantFor`（`:130-143`）只认认证上下文，请求体 `tenantId` 忽略。SQL 全程带本租户 `tenant_id`。跨租户对象在 `:660` 就取不到行，进不到 02c 的 `current` 赋值。

### 2.4 `current` 是否同一事务重读？会不会泄露其它租户状态？

会取同一事务里重读的行，不会泄露其它租户状态。

- `:706-717`：`curRow` 来自本事务 `client`、条件为 `dispatch_key=$1 AND tenant_id=$2` 的 `SELECT`；`current: curRow.tool_state` 与 `rejectRegression` 的审计 `from`/`tool_state` 用的是同一个值。
- 非并发回退（`:685-687`）本来就是 `{ current: row.tool_state, attempted: toolState }`。02c 让并发回退 details 与之对齐。`fail`（`:186-187`）把 details 展开进扁平错误体 `{ error, message, …details }`，因此键集合为 `attempted/current/error/message`。
- `current` 只会是**调用方本租户**那一行的 `tool_state`（本卡场景下为并发推进后的 `INVOKED`）。既没有按其它 `tenant_id` 查询，也不会把 `authz_log` 里的 `actualTenants` 放进 409 响应。

## 3. 临时树实测

用 `git -c core.autocrlf=false archive` 打 `64ed781` zip，解压到证据目录 `tmp-tree/`（不用 worktree / stash），只覆盖拷入上述两份工作区文件；`migrations.mjs` 与 `README.md` 保持 HEAD（临时树中 `migrations.mjs` SHA256 `78B441D0…B6D7F8B5`，无 `migration-v31-skill-manifest.sql` 行；README SHA256 `19B301F5…B57C6764`）。`governance/node_modules` 为指向工作区同名目录的 junction。PG 数据目录为测试进程 cwd 下的 `.pgdata-test-auto-dispatch-${pid}`，落在证据目录内的临时树中，不用系统 temp（路径含中文用户名）。`persistent: false`，进程退出后该目录被组件清理。未删除仓库里既有的 `.pgdata-test-*`（尤其 `.pgdata-test-auto-dispatch-*`）。

覆盖拷入后临时树两文件哈希与工作区一致。命令经 `run-logged.cjs` 写 UTF-8 日志，不用 shell `>` 重定向。

| 命令 | 时间（Asia/Shanghai） | 结果 | 日志 SHA256 |
| --- | --- | --- | --- |
| `node node_modules\typescript\bin\tsc --noEmit` | 18:43:44–18:43:46 | exit 0，无 stdout/stderr | `tmp-tree-tsc.log` `B7506D8E…5AA5F0B9`（312 字节） |
| `node --import tsx --test --test-reporter=tap --test-concurrency=1 test/automation-dispatch.test.mjs` | 18:43:50–18:44:21 | tests 37 / pass 37 / fail 0，exit 0，duration 31331 ms。含 02c 断言的用例为 ok 35 | `tmp-tree-auto.log` `9F79A795…407462C3`（11788 字节） |
| 同上，24 个 HEAD 测试文件全量 `--test-concurrency=1` | 18:44:29–18:46:59 | tests 219 / pass 219 / fail 0，exit 0，duration 150380 ms | `tmp-tree-full.log` `99168310…FE910BA3`（71784 字节）；文件清单 `tmp-tree-full.filelist.txt` |

关于 AUTO 自报全量 **261/261**：那是脏工作区（另有未提交/未跟踪的 `gw02-egress-proxy`、`market-listing`、`run-legacy-tasks-410`、`skill-manifest`、`skill-manifest-pg`，以及已跟踪但工作区有改动的 `run-legacy-resume`、`task-pause-409` 等）。本轮按 D-16 在「HEAD + 本卡两文件、不含 skill-manifest 注册行」的隔离树上复跑，得到 **24 文件 / 219/219**。这不能用来否定 AUTO 在脏树上的 261，但足以证明 02b+02c 两文件在已提交基线上可单独成立。未使用 `C:\Users\刘国良\auto-tc02c-*.log`。

## 4. 变异检查（只改临时树 / 证据副本，未改工作区）

工作区 `dispatch.ts` 在变异全程保持 `FDE39689…8EBAAE52`。临时树改的是 `:717` 的 details，测完立即用 `dispatch.ts.pristine` 恢复，恢复后哈希仍为该值。过滤用例：`--test-name-pattern 当前已推进更远`。

**变异 1**：details 改回 `{ attempted: toolState }`（去掉 `current`）。18:47:19–18:47:40，exit 1，tests 1 / pass 0 / fail 1。断言失败在测试 `:971`：`assert.equal(raced.current, row.tool_state)`，actual `undefined`，expected `'INVOKED'`。日志 `mutation1-drop-current.log` SHA256 `1A8775A0…A2BCFDFA`。

**变异 2**：details 改为 `{ current: 'NOT_INVOKED', attempted: toolState }`。18:47:40–18:48:04，exit 1，tests 1 / pass 0 / fail 1。同一 `:971` 行，actual `'NOT_INVOKED'`，expected `'INVOKED'`。日志 `mutation2-wrong-current.log` SHA256 `D91382C5…84370FDF`。

新断言能抓住「缺字段」和「字段值与重读/落库不一致」两类回归，有效。

## 5. 提交范围

- **应提交（本卡）**：`governance/src/automation/dispatch.ts`、`governance/test/automation-dispatch.test.mjs`（02 + 02b + 02c 未提交增量；若 02 已单独提交则本卡为相对 02 的 02b+02c）。
- **不应提交**：
  - `governance/db/migrations.mjs` 相对 HEAD 仅 +1 行，在 `'migration-p2-tool-dependencies.sql'` 之后插入 `'migration-v31-skill-manifest.sql'`（证据 `diff-vs-HEAD-migrations.mjs.diff`）。临时树验证未带入该行。AUTO 亦声明提交范围不含此行。
  - `governance/README.md`（现 SHA256 `FC3CEA12…852DBA59`，相对 HEAD +31 行）。02c 未改 README（无对应 02c 备份，现哈希与 AUTO 自报「未改」一致）。由 Manager 后续做整文件核对后整体提交，不在本卡。

## 6. 建议（不阻断本轮结论）

1. 提交时只暂存 §5 列出的两个文件，避免把 `migrations.mjs` 或 README 混入。
2. AUTO 对外引用全量数字时，请写明是「脏工作区 29 个测试文件 / 261」还是「HEAD 跟踪 24 个测试文件 + 本卡测试 / 219」；命令需带 `--test-concurrency=1`。
3. 仓库 `governance` 下在本轮结束时 `.pgdata-test-*` 由 55 增至 56，新增 `.pgdata-test-gateway-round2-28064`。该前缀不是本轮临时树用例创建的（更像此前工作区全量或其它模块残留），本轮未删除任何既有 `.pgdata-test-*`。

未 commit。结论可交 AUTO 与 Manager。
