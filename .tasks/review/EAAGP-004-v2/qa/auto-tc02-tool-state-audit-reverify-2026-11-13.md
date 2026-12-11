# TC-AUTO-02 只读复验报告（HTTP /tool-state 回退审计）

- 卡片：TC-AUTO-02（Manager 低优先级跟进卡）
- 复验日期：2026-11-13（Asia/Shanghai，UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- HEAD：`d6004710fef50ad1264b4fa4ac6321e740b1d62d`（短哈希 `d600471`）
- HEAD 提交：`test(auto): TC-AUTO-01 D-14 / G2 / S4 测试`，提交时间 2026-11-13 17:24:00 +08:00（Asia/Shanghai）
- Node：`C:\Program Files\nodejs\node.exe` v24.19.0（PATH 首位）
- 送验方：AUTO模块；依据上轮 QA 报告 `.tasks/review/EAAGP-004-v2/qa/auto-g2-s4-reverify-2026-11-13.md` §7
- 本报告：`.tasks/review/EAAGP-004-v2/qa/auto-tc02-tool-state-audit-reverify-2026-11-13.md`
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-auto-tc02-20261113/`

## 0. 结论

**PASS**

| 项 | 结论 |
| --- | --- |
| 范围 | AUTO 只改了声称的两文件；备份等于 HEAD；测试文件只在末尾追加（前缀字节一致） |
| 行为 | HTTP `/tool-state` 回退在同一事务提交 `tool_state_synced` / `REJECTED_REGRESSION` 审计，派发记录不变，响应仍为 409 `TOOL_STATE_REGRESSION`；审计写失败 fail-closed 为 500 `TOOL_STATE_AUDIT_FAILED` 并回滚，状态不被改 |
| 测试 | 5 条新用例有效；变异检查中去掉审计写入或 fail-closed 映射后对应用例变红；两文件在不含其他未提交改动的临时树上可单独成立 |
| 实测（工作区） | `tsc --noEmit` exit 0；AUTO 32/32；全量 28 个测试文件 254/254，无 EADDRINUSE/ECONNRESET |

提交建议（不阻断本轮结论）见 §7。

## 1. 基线与文件完整性

静态审查始于 2026-11-13 17:43:50 +08:00（Asia/Shanghai）。`git status` 工作区有大量其他模块未提交改动；与本卡相关、且相对 HEAD 变更的只有：

| 文件 | 相对备份 / HEAD 的 numstat（`git -c core.autocrlf=false diff --no-index`） |
| --- | --- |
| `governance/src/automation/dispatch.ts` | +25 / −3（与 AUTO 声称一致） |
| `governance/test/automation-dispatch.test.mjs` | +179 / −0（与 AUTO 声称一致；只追加） |

说明：`git diff --stat HEAD` 曾显示 dispatch.ts +28/−3，是 `core.autocrlf` 警告下的统计偏差。以 `autocrlf=false --no-index` 为准。

`governance/db/migrations.mjs` 有未提交 +1 行（注册 `migration-v31-skill-manifest.sql`），文件时间与内容均非本卡、非 AUTO。临时树验证未带入该行。

### 1.1 SHA256（全长）与备份对照

| 文件 | SHA256 | 字节 | 编码 |
| --- | --- | --- | --- |
| `dispatch.ts`（工作区现文件） | `046974BC9024595D39B8AAB63404DE546793E2893B071498A78951C554BDF085` | 39781 | UTF-8 无 BOM，纯 LF（727 行） |
| `dispatch.ts.bak-20261113-auto-tc02` | `9E3B894F653E35A8BE11C7A3B69D5058145418CE479AF7F9E7BD4ED96B804301` | 38324 | 同上（705 行） |
| `dispatch.ts.bak-20261113-auto-s4` | `9E3B894F653E35A8BE11C7A3B69D5058145418CE479AF7F9E7BD4ED96B804301` | 38324 | 与 tc02 备份、上轮 G2+S4 报告记录的现文件哈希完全相同 |
| `automation-dispatch.test.mjs`（现文件） | `4B325F3DA47D4EDA5B29F970DB471C07B21D9EE81FC00AB596C88F0B18289AA9` | 51682 | UTF-8 无 BOM，纯 LF（846 行） |
| `automation-dispatch.test.mjs.bak-20261113-auto-tc02` | `D98EE105A9222E068084B2F27B7F15873969C72B6B78AD922D5A1856FCD550C1` | 39730 | 同上（667 行） |

`git hash-object`：tc02 备份与 HEAD blob 一致（dispatch `4375d086b543658bd659fec36f05b8adebbd3ffd`，测试 `902982276e877a3e19da897d3bf88cb939a7dc43`）。即 **tc02 备份就是已提交的 HEAD / S4 版本**，与上轮 QA「`dispatch.ts` 与 `.bak-20261113-auto-s4` 同为 `9E3B894F…6B804301`」的记录衔接正确。mtime：两份 dispatch 备份均为 2026-11-13 15:20:16；现 dispatch.ts 17:26:14；测试备份 16:54:57，现文件 17:27:28。

测试文件：现文件前 39730 字节与备份逐字节相同，确认只在末尾追加 179 行（自第 669 行注释起）。追加起点周围为原 S4 用例的 `});` 之后。

复验结束时两文件 SHA256 与审查开始时相同，工作区被验代码未被改写。

## 2. 代码审查（`setToolState`）

改动全部落在 `governance/src/automation/dispatch.ts` 的 `setToolState`（`:631-700`），新增内部函数 `rejectRegression`（`:653-665`）。`requireReason` / `principalOf` / `tenantFor` / `audit` / `toolStateTransition` 未改。

### 2.1 事务边界与「回滚」含义

- 回退路径（`:667-670` 与并发 0 行路径 `:681-683`）在已 `BEGIN` 且 `SELECT … FOR UPDATE` 的同一事务里调用 `audit` → `enqueueOutbox`（`outbox.ts:18` `INSERT INTO outbox_events`），**不** `UPDATE` 派发记录。
- 审计成功后 `:662-664` 先 `COMMIT`（`committed = true`），再抛 409 `TOOL_STATE_REGRESSION`。外层 `:694-696` 因已提交而不 `ROLLBACK`。因此审计不是另开一条连接的「独立事务」，而是「只含审计、不含状态变更」的同一事务提交。
- 审计失败（`:659-660`）在 `COMMIT` 之前抛 500 `TOOL_STATE_AUDIT_FAILED`；外层 `committed === false`，执行 `ROLLBACK`。这里的「回滚」回滚的是未提交的 outbox 插入（以及行锁），**不是**把已改的 `tool_state` 改回去——该路径从未改状态。
- 成功推进路径仍写 `tool_state_set`（`:685-687`），与本卡无关的既有行为。

### 2.2 字段口径（与进程内 sync 对比）

HTTP 拒绝审计（`:655-658`）：

`audit(client, { …row, tool_state: current }, 'tool_state_synced', { eventId: null, taskRunId: row.run_id ?? row.task_id ?? null, from, to, result: 'REJECTED_REGRESSION', source: 'MANUAL', actor: principalOf(req), reason })`

进程内 `syncToolStateForTaskRun`（`:466-468`）同事件名、同 `result=REJECTED_REGRESSION`，差异仅为设计内约定：`source` 为 `FLT_TOOL_EVENT`（相对 `MANUAL`），无 `actor`/`reason`，`eventId` 为 FLT 事件 id。测试 `:735` 断言 HTTP 审计键集 = sync 键集 ∪ `{actor, reason}`。租户字段来自行上的 `row.tenant_id`（`:198`），不是请求体。

### 2.3 主体、理由、租户

- `actor`：`principalOf(req)`（`:98-101`）取 `auth.userId ?? serviceId ?? nodeId ?? 'anonymous'`，不取请求体。
- `reason`：`requireReason(input)`（`:147-151`，既有 S3）取请求体 `reason`，`trim` 后必填，否则 400 `REASON_REQUIRED`，长度截断为 500，无其它内容约束。本卡未放宽、也未收紧。
- 租户：`tenantFor` → `singleTenant`（`:116-128`、`:631-633`），只认认证上下文；查询串 `?tenantId=` 仅作选择器；请求体 `tenantId` 忽略。SQL 全程带 `tenant_id=$2`。对象不存在走 `dispatchNotFound`（404，必要时写 `authz_log`）。

### 2.4 并发 0 行路径

`:681-683`：条件 `UPDATE` 命中 0 行时再 `SELECT tool_state`，一律走 `rejectRegression`（409 + 回退审计）。与进程内 sync（`:485-496`）不同：sync 会按当前值重新判定，可能得到 `NO_CHANGE` 而不写 `REJECTED_REGRESSION`。因本函数已持有 `FOR UPDATE`，在现实现下 0 行几乎不会发生（防御性代码）。若行在锁下消失（实际不应发生），会回退到 `row.tool_state` 仍报 409，而不是 404。不构成对「不存在 vs 回退」主路径的破坏：主路径缺失记录已在 `:645` 返回 404。本卡测试未覆盖 0 行分支。

### 2.5 新增错误码与 fail-closed 合理性

`TOOL_STATE_AUDIT_FAILED`（500）为本卡新增 HTTP 错误码。仓库内无独立错误码登记簿收录该码；`governance/TC-AUTO-01-completion.md:57` 只记载了进程内的 `TOOL_STATE_SYNC_AUDIT_FAILED`。注释写「同 sync」并不完全准确：sync 在回归审计失败时会落入总 `catch`，可能被记成 `TOOL_STATE_SYNC_FAILED` / `TOOL_STATE_SYNC_AUDIT_FAILED`（把预期拒绝误标成同步失败）。HTTP 路径用更窄的码，是更精确的做法。

与 GW 的对照（`gateway.ts:89`）：

- GW **允许**写入：`authz_log` 失败 fail-closed，返回 **503**，规则不落库。
- GW **拒绝**：日志写失败仍返回原来的拒绝，不改写为 5xx。
- 本卡把「回退被拒」（业务上的拒绝）在审计失败时改写成 500。因此：**合法的 409 在 outbox 不可用时会变成 500**。状态仍然不回退，客户端若按 5xx 重试，重试同一非法回退仍然安全，只是会继续 500，直到 outbox 恢复。这与 GW 拒绝路径不一致，状态码也不是 503。

评估：就「人工回退尝试必须留痕，不能静默 409」而言，fail-closed 合理，且有对应用例；安全效果（状态单调）成立。不一致处属于口径与可观测性，建议登记错误码并与 GW/SEC 对齐状态码与拒绝路径策略，不阻断本轮。

### 2.6 `AUTH_DISABLED`

`setToolState` 本身不读取该开关。`requireAutomation` 仍要求 `req.auth` 且角色为 `admin` / `automation-operator`。生产入口 `index.ts:69` 在 `AUTH_DISABLED==='true'` 时注入 `{ userId: 'dev', roles: ['admin'] }`（无 `tenantIds`）；`fleet-auth.ts:15,33,57` 此时采信选择器，否则租户为 `default`；`actor` 为 `dev`。这是既有开发开关（`production-config.ts` 已禁止生产开启），本卡未改变，测试也未覆盖。

## 3. 测试有效性与和建议的对应

新增 5 条，全部使用动态端口（`listen({ port: 0 })` 或进程内调用）：

| 用例 | 行号 | 覆盖 | 判定 |
| --- | --- | --- | --- |
| TC-AUTO-02(a) HTTP 409 + 审计 | `:696-740` | 响应键 `attempted/current/error/message` 不变；记录 `deepEqual` 不变；审计字段含 `actor`/`reason`/`source=MANUAL`/`eventId=null`/`taskRunId`；与 sync 键集对比 | 有效 |
| TC-AUTO-02(a) 审计失败 fail-closed | `:742-764` | 拦截 `INSERT INTO outbox_events`；断言 500 `TOOL_STATE_AUDIT_FAILED`、行不变、无 `REJECTED_REGRESSION` 落库 | 有效（走函数而非 HTTP 包装，足以覆盖该分支） |
| TC-AUTO-02(b) FLT HTTP 端到端 | `:766-804` | INVOKED 后再只发 STARTED → FLT 推导 UNKNOWN 并下发；AUTO 拒绝回退；审计三条 APPLIED/APPLIED/REJECTED_REGRESSION；`tool_state_sync_failed_at` 为空；retry 409 `DISPATCH_TOOL_INVOKED` | 有效（覆盖上轮建议 2） |
| TC-AUTO-02(c) `shouldSyncDerivedState` | `:806-815` | 对 `flt-tool-events.ts:44-48` 的 null / 无事件 NOT_INVOKED / 已有事件 NOT_INVOKED / UNKNOWN·COMPLETED·FAILED 分支 | 有效。未单列 `INVOKED`（函数对其返回 true），不阻断 |
| TC-AUTO-02(d) admin 本租户 retry/replay | `:817-846` | retry 200、replay 缺 reason 400、带 reason 200，actor 为 `u.admin`，无拒绝日志 | 有效（覆盖上轮建议 5） |

上轮 §7 建议编号与本卡交付的对应：AUTO 自称「第 1、3、4 条」，实际实现的是 **2、4、5**（外加 fail-closed）。第 1 条是提交约束，第 3 条是 SEC-03 原因码统一，均不在本卡代码范围内。归属偏差不影响结论。

未覆盖：0 行并发路径、`AUTH_DISABLED`、错误码登记。

### 3.1 临时树可单独成立

用 `git archive` HEAD zip 解压到证据目录 `tmp-tree/`（不使用 `git worktree` / `stash`），只拷入上述两份工作区文件，`migrations.mjs` 保持 HEAD（无 skill-manifest 行），`node_modules` 为指向工作区 `governance/node_modules` 的 junction。

| 命令 | 时间（Asia/Shanghai） | 结果 | 日志 |
| --- | --- | --- | --- |
| `tsc --noEmit` | 17:48:44–17:48:45 | exit 0 | `tmp-tree-tsc.log` |
| `node --import tsx --test --test-reporter=tap test/automation-dispatch.test.mjs` | 17:48:58–17:49:17 | tests 32 / pass 32 / fail 0，exit 0，duration 18781 ms | `tmp-tree-auto.log` |

两文件不含其他未提交改动即可成立。

### 3.2 变异检查（只改临时树，未改工作区）

工作区 `dispatch.ts` 在变异全程保持 `046974BC…BDF085`。

**变异 1**：去掉 `rejectRegression` 中的审计写入，直接抛 409。2026-11-13 18:06:58–18:08:47，`mutation1-drop-audit.log`：tests 32 / pass 30 / fail 2 / exit 1。

- 用例 `:696`（日志 not ok 28）在 `:716` `assert.equal(audits.length, 1)` 失败，`0 !== 1`（确认该用例抓住「未写审计」）。
- 用例 `:742`（not ok 29）在 `:759` 失败：期望 `TOOL_STATE_AUDIT_FAILED`，实际捕获 `tool_state 只进不退：INVOKED → NOT_INVOKED 被拒绝`（409）。
- (b)(c)(d) 仍通过。

**变异 2**：保留审计写入，去掉 fail-closed 到 `TOOL_STATE_AUDIT_FAILED` 的映射（审计失败抛出原始错误）。18:09:09–18:09:29，`mutation2-drop-failclosed.log`：tests 32 / pass 31 / fail 1 / exit 1。

- 用例 `:696`（ok 28）通过（正常路径审计仍在）。
- 用例 `:742`（not ok 29）在 `:759` 失败，捕获原始 `Error: outbox down`，而不是 500 `TOOL_STATE_AUDIT_FAILED`。

结论：两条 (a) 用例都能在对应缺陷下变红，不是空转断言。变异结束后临时树 `dispatch.ts` 已恢复为工作区哈希。

（过程插曲：17:50 首次变异因 PowerShell 重定向管道死锁、且工作区同时有其他代理的全量套件，测试被卡住；只终止了本 QA 的临时树进程 26652/24888 及其 postgres，并删除临时树内自建目录 `.pgdata-test-auto-dispatch-24888`。未动工作区代码、备份、以及其他人的 `.pgdata-test-*`。之后改用证据目录内 `run-logged.cjs` 写 UTF-8 日志。）

## 4. 工作区实测

跑测试前用 `Get-CimInstance Win32_Process` 检查：17:43 与 17:48 时无其他 `--test`/`tsc`（不含 `resident.mjs` / `node-agent.mjs`）。17:50 起工作区出现其他代理的全量套件（GW P1-01 等，含固定端口 `skill-manifest-pg` 所用 55441 的潜在争用）。按约束每 60 秒复查，18:06:50 空闲后再跑变异重试与正式实测。正式跑之前 55441 空闲。

PG 数据目录：测试代码将目录硬编码为 `governance/.pgdata-test-auto-dispatch-${pid}`（相对 cwd，不走含中文用户名的系统 temp，initdb 可完成）。未修改测试。正式跑前快照 54 个已有 `.pgdata-test-*`；跑后仍为同一批 54 个，**无 QA 新增残留**。未删除任何既有目录（含全部 `.pgdata-test-auto-dispatch-*`，现为 5 个：1560、2072、22928、26504、26592；AUTO 提到的 4 个以外，22928 的 mtime 为 17:30:59，非本 QA 创建）。

| 步骤 | 时间（Asia/Shanghai） | 命令 | 结果 | 日志 |
| --- | --- | --- | --- | --- |
| 类型检查 | 18:09:45–18:09:47 | `node …/tsc.js --noEmit`（cwd=`governance`） | **exit_code=0**，stdout/stderr 空 | `official-tsc.log` |
| AUTO 用例 | 18:09:47–18:11:32 | `node --import tsx --test --test-reporter=tap test/automation-dispatch.test.mjs` | **tests 32 / pass 32 / fail 0，exit 0**，duration 104483 ms | `official-auto.log` |
| 全量 | 18:11:44–18:14:19 | `node --import tsx --test --test-reporter=tap test/*.test.mjs`（28 个文件） | **tests 254 / pass 254 / fail 0，exit 0**，duration 155373 ms；日志中无 `not ok`、EADDRINUSE、ECONNRESET | `official-full.log` |

AUTO 自测曾报全量 193/195，2 条失败在 `skill-manifest-pg.test.mjs` 固定端口 55441 被占。本轮空闲后全量 254/254（含该文件）。条数大于 193，是因为工作区此后还加入了其他模块未提交测试（如 `gateway-rules-authz`、`run-legacy-resume` 等），不是本卡测试被重复计算。正式 AUTO 耗时 104 s（空闲临时树为 19 s），属同期 IO 残留，未造成失败。

结束时无本 QA 遗留的 node `--test`/`tsc` 或自建 PG 目录。工作区两文件哈希未变。

## 5. 合规声明

- 只读复验：未修改被验代码与备份，未 commit / push，未使用 `git worktree` / `stash`。
- 未操作 docker / compose，未改 `node-agent/resident.mjs`、`governance/src/skill-studio.ts`。
- 未删除任何非本 QA 创建的 `.pgdata-test-*`。仅删除临时树内自建的 `.pgdata-test-auto-dispatch-24888`。
- 新建文件仅本报告与证据目录（日志、`tmp-tree/`、`run-logged.cjs`、`dispatch.ts.pristine`、快照）。报告 UTF-8 无 BOM、LF，一次写成。
- 日志由 `run-logged.cjs` / .NET `UTF8Encoding(false)` 写入，未使用 PowerShell `>` 重定向。

## 6. 与上轮建议的实现核对（摘要）

| 上轮 §7 | 本卡 |
| --- | --- |
| 2. FLT HTTP：INVOKED 后仅 STARTED → UNKNOWN 被拒；`shouldSyncDerivedState` 单测 | 已由 (b)(c) 覆盖，行为与代码一致 |
| 4. HTTP `/tool-state` 回退应否写审计 | 已实现并测试；字段与进程内一致并加 `actor`/`reason` |
| 5. admin 本租户 retry/replay 正例 | 已由 (d) 覆盖 |

## 7. 提交建议（不阻断）

1. 在 `TC-AUTO-01-completion.md` 或后续错误码清单中登记 `TOOL_STATE_AUDIT_FAILED`（500），并写明：outbox 不可用时，本应 409 的回退拒绝会变为 500，状态仍不回退。
2. 与 GW/SEC 对齐「拒绝路径审计写失败」的口径（保留原 409，或统一用 503，而不是 500）。若维持现状，请在接口说明中写清，避免客户端把 500 当成可恢复的内部错误而掩盖「回退被拒」。
3. 可选：为 0 行并发路径补一条测试；或与 sync 一样先重判定再决定是否写 `REJECTED_REGRESSION`。
4. 提交本卡时不要夹带 `migrations.mjs` 的 skill-manifest 行及其他模块未提交改动。两文件可以单独提交（临时树已验证）。
