# QA 复验报告：AUTO G2（断言修改正当性）与 S4（admin 无跨租户放行）

- 卡片：EAAGP-004-v2 / TC-AUTO-01 D-14 跟进项 G2、S4（G2 断言修改经 li 批准；S4 为 li 16:44 在 Manager 聊天中确认）
- 执行：QA 模块，只读独立复验。本轮即正式的 G2 补验。
- 时间：2026-11-13 17:08–17:17（Asia/Shanghai）
- 环境：li 的 Windows 电脑，`E:\work\deepseek harness\governance`，Node v24.19.0，PowerShell
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-auto-g2-s4-20261113/`

## 0. 结论

| 项 | 结论 | 一句话 |
|---|---|---|
| **G2** | **PASS** | 断言修改正当：原断言因 FLT 源头过滤（`shouldSyncDerivedState`）已不可能满足；新断言更严格。变异验证中，新断言能抓到旧断言漏掉的“FLT 过滤被删”缺陷；回退被拒的审计仍由进程内 G2 用例断言。附一条**提交约束**（§2.5），不影响本轮结论。 |
| **S4** | **PASS** | 用 file:line 逐条核实：生产代码中 admin 没有跨租户放行，按 key 的 SQL 都带 `tenant_id`（唯一例外是只读的拒绝日志查询，见 §3.1）。3 条新测试确实断言了 AUTO 声称的全部内容。探针补测：跨租户 404 与对象不存在的 404 响应体逐字节一致。 |

通过数：tsc exit 0；`automation-dispatch` 27/27；全量 174/174；并行 4 个文件全部通过（27/8/15/10），PG 端口各不相同，无 ECONNRESET。

## 1. 基线（17:08:09）

- HEAD：`0b5624fa2e2567fd49ec30e42037306490c6c770`（`docs(governance): 决策日志 §9 Manager 追加记录…`）
- 本轮相关文件均未提交（`git status` 为 M）：`src/automation/dispatch.ts`、`src/flt-tool-events.ts`、`test/automation-dispatch.test.mjs`、`db/migrations.mjs` 等。完整列表见 `00-baseline.txt`。

| 文件 | SHA256 |
|---|---|
| `src/automation/dispatch.ts` | `9E3B894F653E35A8BE11C7A3B69D5058145418CE479AF7F9E7BD4ED96B804301` |
| `src/automation/dispatch.ts.bak-20261113-auto-s4` | `9E3B894F653E35A8BE11C7A3B69D5058145418CE479AF7F9E7BD4ED96B804301`（**与现文件一致**） |
| `test/automation-dispatch.test.mjs` | `D98EE105A9222E068084B2F27B7F15873969C72B6B78AD922D5A1856FCD550C1` |
| `test/automation-dispatch.test.mjs.bak-20261113-auto-g2` | `2BE3AAF0638C33B1EC66D9935DFF78FF6AB59768A24B87710FDE457D64F85F40` |
| `test/automation-dispatch.test.mjs.bak-20261113-auto-s4` | `058E637E6196C159389E19646B00FA6D7A700EC424BCED3297190D2A765A2F60` |
| `src/flt-tool-events.ts` | `8CDAD0A7A480A41223C063E3CEF383DA6ECE3640E4DC931F42866EA64D7510AD` |

- 复验结束时（17:16）重新计算以上哈希，结果不变。HEAD 不变。`governance` 的 `git status` 中，本 QA 没有新增任何条目；期间新增的 5 条都在 `.tasks/review/EAAGP-003/` 下，来自其他代理的文档任务。
- diff 规模（`git diff --no-index --stat`）：g2 备份到 s4 备份 9+/4-（G2 改动）；s4 备份到现文件 134+/1-（S4 改动）。
- mtime：`dispatch.ts` 和 `.bak-20261113-auto-s4` 都是 15:20:16；测试文件 16:54:57；`flt-tool-events.ts` 15:42:30（晚于 g2 备份的 15:22:36，见 §2.1）。

## 2. G2：断言修改是否正当

### 2.1 改了什么（diff g2 备份 → s4 备份，测试「G2：乱序事件（新调用只有 FINISHED）不把 INVOKED 改回可重试」）

- 删除：`assert.ok(audits.some((a) => a.result === 'REJECTED_REGRESSION' && a.to === 'NOT_INVOKED'), '回退被拒须写审计')`（原第 452 行附近）。
- 新增，现文件行号：
  - `test/automation-dispatch.test.mjs:450`：在 b 事件之前取整行快照 `beforeB`（`SELECT *`）。
  - `:457`：`assert.deepEqual(row.rows[0], beforeB.rows[0])`，比较整行（包括 `updated_at`）。
  - `:459-462`：`tool_state_synced` 审计**恰好**是 `[APPLIED NOT_INVOKED→INVOKED_RESULT_UNKNOWN, APPLIED INVOKED_RESULT_UNKNOWN→INVOKED]`。
- 前置断言保留：`:454` FLT 推导仍为 `NOT_INVOKED`；`:456` `tool_state === 'INVOKED'`；`:465-466` 重试返回 409 `DISPATCH_TOOL_INVOKED`。

为什么旧断言不能再满足：
- `src/flt-tool-events.ts:43-48` 新增了 `shouldSyncDerivedState`：本次运行已有事件、但推导结果是 `NOT_INVOKED` 时返回 false。
- `:110` 只有它为 true 时才调用 `syncToolState`。
- b 调用只有 FINISHED，`deriveToolState`（`:38`）推出 `NOT_INVOKED`，且 `lastEvent` 非空，所以根本不会下发给 AUTO，AUTO 也就无从写 `REJECTED_REGRESSION`。
- 这个过滤是 FLT 侧未提交的改动（`git diff HEAD` 显示 `shouldSyncDerivedState` 整段为新增；文件 mtime 15:42:30，晚于 g2 备份 15:22:36）。所以旧断言失败是上游设计改变造成的，不是 AUTO 代码退化。

### 2.2 AUTO 侧单调守卫确认（`src/automation/dispatch.ts`）

- `:153-166` `toolStateTransition`：rank 下降判为 `REGRESSION`。
- `:464-468` `syncToolStateForTaskRun` 遇到回退：不更新，写审计 `tool_state_synced{result:'REJECTED_REGRESSION', source:'FLT_TOOL_EVENT'}`，返回 `TOOL_STATE_REGRESSION`。
- `:472-484` 带条件 UPDATE（`${TOOL_STATE_RANK_SQL} < $6`），保证并发下也不回退。`:485-496` 并发落空时重新判定，若属回退同样写 `REJECTED_REGRESSION`。
- `:631-662` HTTP `/tool-state`：回退返回 409 `TOOL_STATE_REGRESSION`（`:647-648`），条件 UPDATE 落空也返回 409（`:661-662`）。

### 2.3 其他两条测试确实覆盖了回退

- 「G1：HTTP /tool-state 只进不退…」`test/automation-dispatch.test.mjs:364-386`：`:370-375` 对 `NOT_INVOKED`、`INVOKED_RESULT_UNKNOWN` 两种回退，断言 409、`error==='TOOL_STATE_REGRESSION'`、`current==='INVOKED'`；`:379-380` 记录不变。
  - 注：HTTP 路径的回退**不写** `REJECTED_REGRESSION` 审计（`setToolState` 直接抛 409）。G1 断言的是 409 和 `tool_state_set` 只有 1 条（`:381-385`），没有断言回退审计。这与 AUTO 的说法（G1 管 409，进程内 G2 管审计）一致。
- 「G2：进程内 syncToolStateForTaskRun 返回值契约 + 审计」`:409-432`：`:418-421` 对 `NOT_INVOKED`、`INVOKED_RESULT_UNKNOWN` 断言返回 `{applied:false, reason:'TOOL_STATE_REGRESSION', current:'INVOKED', attempted}`；`:428-431` 审计恰好是 `[s1 APPLIED, s2 APPLIED, s4 REJECTED_REGRESSION, s5 REJECTED_REGRESSION]`。
- 「G2：并发同步也不回退」`:434-441` 覆盖条件 UPDATE。

### 2.4 反向验证：在 QA 自己的副本里注入缺陷（被验文件未改动）

探针：`evidence…/probe/probe.mjs`。变异体是 QA 自己的副本，import 改成指向原模块的绝对路径：
- `flt-m0.ts`：对照组，只改 import。
- `flt-m1.ts`：删除 `shouldSyncDerivedState` 中的 NOT_INVOKED 过滤。
- `flt-m2.ts` + `dispatch-m2.ts`：在 M1 基础上，再把 AUTO 的 `toolStateTransition` 回退判定改成 ADVANCE，并去掉两处 rank 条件。

每个变异体按 G2 原场景重放（a STARTED → a FINISHED → b 只有 FINISHED），逐条记录断言结果（`probe/probe-result.json`，`05-probe.log`，17:13:50–17:14:08）：

| 断言 | M0 对照 | M1 FLT 过滤被删 | M2 过滤和 AUTO 守卫都被删 |
|---|---|---|---|
| 前置：FLT 推导 NOT_INVOKED | PASS | PASS | PASS |
| `tool_state==='INVOKED'` | PASS | PASS | **FAIL**（变成 NOT_INVOKED） |
| 新：整行 deepEqual（含 updated_at） | PASS | PASS | **FAIL** |
| **新：恰好两条 APPLIED** | PASS | **FAIL**（多出 `REJECTED_REGRESSION INVOKED→NOT_INVOKED`） | **FAIL**（多出 `APPLIED INVOKED→NOT_INVOKED`） |
| 旧：存在 REJECTED_REGRESSION→NOT_INVOKED | **FAIL** | PASS | **FAIL** |
| 重试 409 DISPATCH_TOOL_INVOKED | PASS | PASS | **FAIL** |

由此可得：
1. 对现有代码（M0），旧断言必然失败，新断言通过。修改断言是必要的。
2. 「恰好两条 APPLIED」在代码回退时会失败，无论回退发生在 FLT 侧（M1）还是 AUTO 侧（M2）。M1 正是旧断言**抓不到**的缺陷，所以新断言在 FLT 路径上比旧断言更严格，不是削弱。
3. 新断言放弃的只是“FLT 路径上必须写 REJECTED_REGRESSION”。这一点在新设计下本来就不应发生；AUTO 侧写回退审计由 §2.3 的进程内 G2 用例断言（直接调用回退，`:430`）。**判定：修改正当，没有为了变绿而削弱断言。**

### 2.5 G2 附注

- **提交约束（必须遵守）**：新的 G2 断言依赖 FLT 未提交的 `shouldSyncDerivedState`（`src/flt-tool-events.ts:43-48,110`）。如果单独提交 AUTO 的测试改动、而不带 FLT 这段，在 HEAD 上「恰好两条 APPLIED」会因多出一条 `REJECTED_REGRESSION` 而失败（这正是 M1 的情形）。所以 AUTO 测试改动必须和 FLT 改动同批提交，或在其之后提交。
- 新发现（非阻断）：FLT 路径**仍会**产生回退尝试，只是不再针对 NOT_INVOKED。探针：已 INVOKED 后，新调用 c 只有 STARTED，FLT 推导为 `INVOKED_RESULT_UNKNOWN`，照常下发；AUTO 拒绝并写 `REJECTED_REGRESSION INVOKED→INVOKED_RESULT_UNKNOWN`，`tool_state` 保持 INVOKED（`probe-result.json` 的 `g2_flt_unknown_after_invoked`）。行为正确，但没有一条测试经 FLT HTTP 路径覆盖它。新测试第 451 行的注释“FLT 已在源头不再下发”只适用于 NOT_INVOKED。建议作为补测项（低优先级，可由 FLT 或 AUTO 补一条 HTTP 路径用例），不开阻断卡。
- `shouldSyncDerivedState` 在全量测试中没有独立单测（`test/*.test.mjs` 中只有 automation-dispatch 用到 `REJECTED_REGRESSION`）。目前唯一能抓到它被删的就是新的 G2 断言（M1）。

## 3. S4：admin 没有跨租户放行

### 3.1 生产代码 file:line 核实

租户来源：
- `src/automation/dispatch.ts:15` 只 import 了 `singleTenant`。
- `:116-129` `tenantFor` 只调用 `singleTenant(req, req.query.tenantId)`；请求体里的 `tenantId` 不参与。
- `src/fleet-auth.ts:32-53` `tenantScope`：SSO 用户只认 `auth.tenantIds`，选择器不在成员租户内时 `TENANT_ACCESS_DENIED`（`:51`），成员为空时 `TENANT_MEMBERSHIP_REQUIRED`（`:50`）。`:55-62` `singleTenant`。`fleet-auth.ts` 中**没有** `admin` 字样，不存在按角色放行的分支。
- `dispatch.ts:85-96` `requireAutomation`：admin 只用于通过角色检查（与 automation-operator 等价），不影响租户。

按 key 或按租户的 SQL 逐条核对（全部带 `tenant_id`）：

| 位置 | 语句 | 租户条件来源 |
|---|---|---|
| `:205-211` markDeadLetter UPDATE | `WHERE dispatch_key=$1 AND tenant_id=$5` | 已按租户取出的 row.tenant_id |
| `:242-248` create INSERT | `tenant_id=$2`，`ON CONFLICT (tenant_id, dispatch_key)` | tenantFor（`:219`） |
| `:265` create 查重 | `WHERE dispatch_key=$1 AND tenant_id=$2` | 同上 |
| `:277` dispatchNow `SELECT … FOR UPDATE` | `dispatch_key=$1 AND tenant_id=$2` | tenantFor（`:273`） |
| `:287-292` / `:293-300` / `:302` | UPDATE、attempt INSERT（`tenant_id=$8`）、SELECT 都带 tenant | 同上 |
| `:326` ttl-sweep SELECT，`:334-378` 五处 UPDATE | 都带 `tenant_id=$n` | tenantFor（`:316`） |
| `:396-405` applyPoolState UPDATE | `tenant_id=$4`（缺失时 `:394` 返回 400） | 调用方传入（内部函数，没有 HTTP 路由） |
| `:448-451` sync SELECT | `(run_id=$1 OR task_id=$1) AND tenant_id=$2` | FLT 已认证实例的 tenant（`flt-tool-events.ts:85,112`）；为空时 `:441` 返回 null |
| `:472-484` / `:487` / `:498-503` | UPDATE、SELECT、attempt UPDATE 都带 tenant | 同上 |
| `:538` retry SELECT，`:554-558` INSERT，`:560-565` UPDATE | 都带 tenant | tenantFor（`:533`） |
| `:586` replay SELECT，`:602-606` INSERT，`:608-614` UPDATE | 都带 tenant | tenantFor（`:582`） |
| `:642` tool-state SELECT，`:656-659` UPDATE | 都带 tenant | tenantFor（`:633`） |
| `:686` list | `WHERE tenant_id=$1` | tenantFor（`:685`） |

- 唯一例外：`:133-136` `dispatchNotFound` 执行 `SELECT tenant_id … WHERE dispatch_key=$1 AND tenant_id<>$2`。这是**有意的只读跨租户查询**，只用于判断要不要写 authz_log；结果不返回给调用方，响应一律是 `:143` 的 404。
- 路由（`:680-705`）：没有单条 GET 路由，与 AUTO 说法一致。`:701-704` `dead-letter/close` 只做角色检查，对任何 key 固定返回 409，不碰数据库、不解析租户，不泄露信息。
- 404 的顺序：replay 和 tool-state 都先按租户查 row，再校验 reason（`:588→589`，`:644→645`），所以跨租户且无理由时也返回 404，不会通过 400 暴露对象是否存在。
- 说法核实结论：**属实**。D-14 S4 本轮只补了测试，`dispatch.ts` 与 `.bak-20261113-auto-s4` 哈希一致。

### 3.2 3 条新测试是否真的断言了全部内容

现文件 `test/automation-dispatch.test.mjs`：
- `:546-566` `startAdminApp`：`roles:['admin']`，`tenantIds:[tenant-a]`；`:552` `listen({port:0})`，测试用真实 HTTP `fetch`。
- 测试 (1) `:568-612`：
  - `:580-583` 列表 200，只含本租户，不含别租户的 key。
  - `:585-594` dispatch、retry、replay、tool-state 四个操作都断言 404 且 `error==='DISPATCH_NOT_FOUND'`。
  - `:595-596` 别租户的整行 deepEqual，没有变化。
  - `:597-601` authz_log 恰好 4 条，action 依次为 dispatch/retry/replay/tool-state。
  - `:602-607` 每条都断言 `decision='DENY'`、`reason='TENANT_MISMATCH'`、`callerTenant=tenant-a`、`actualTenants=[tenant-b]`。✔
- 测试 (2) `:614-641`：
  - `:617-624` 列表和创建都带 `?tenantId=tenant-b`，断言 403 `TENANT_ACCESS_DENIED`。
  - `:625-626` 没有写入数据库。
  - `:627-630` authz_log 恰好是 list、create 两条。
  - `:631-637` 断言 DENY、TENANT_MISMATCH、`requestedTenant`、`memberTenants`。✔
- 测试 (3) `:643-667`：创建（显式带本租户选择器）200，dispatch 200，tool-state 200 且 `applied`，列表 200 且能看到这条；`:661` 审计 actor 为 `u.admin`；`:662-663` 没有拒绝记录。✔
  - 缺口（备注）：没有 admin 的 retry、replay 正例。角色检查对 admin 和 automation-operator 是同一个列表（`:85`），operator 的 retry、replay 正例已有其他测试覆盖，风险低。
- 动态端口：`:16` `TEST_PG_PORT_AUTO_DISPATCH ?? 0`，`:17-22` `freePort`，`:54` 为 0 时取空闲端口。✔ 本轮实测端口：单跑 61603，全量 62408–62413 之一，并行 49421。

### 3.3 探针补测（`probe-result.json` 的 `s4`，原始代码）

- **跨租户 404 与不存在的 404 一致**：对 dispatch、retry、replay、replay（无理由）、tool-state、tool-state（无理由）6 种调用，状态码与响应体都是 `404 {"error":"DISPATCH_NOT_FOUND","message":"派发记录不存在"}`，`identical=true`。不存在的对象不写 authz_log（0 条）；跨租户每次写 1 条 DENY/TENANT_MISMATCH。唯一的可观测差异是服务端多一次查询和一次日志写入（时序侧信道，属理论风险，可忽略）。
- **选择器被拒时 authz_log 记什么**：list、create、ttl-sweep，以及按 key 的 dispatch 带 `?tenantId=tenant-b`，都返回 403 `TENANT_ACCESS_DENIED`。authz_log 的 `reason` 也是 **`TENANT_MISMATCH`**（与路径跨租户相同），只能靠字段区分：选择器被拒是 `requestedTenant/memberTenants`，路径跨租户是 `callerTenant/actualTenants`。resource 为 `automation_dispatch:*`；按 key 的情况为 `automation_dispatch:<key>`。这与 SEC-02 已记录的出入一致，建议在 SEC-03 统一原因码时一并处理，不阻断本轮。按 key 加选择器时，在查对象之前就返回 403，与 key 是否存在无关，不构成存在性探测。
- 请求体自报 `tenantId=tenant-b` 被忽略，记录落在 tenant-a。
- admin 的 `tenantIds=[]` 时，列表返回 403 `TENANT_MEMBERSHIP_REQUIRED`。admin 角色本身不带来任何租户。

### 3.4 S4 附注

- `fleet-auth.ts:15` `AUTH_DISABLED==='true'` 时 `tenantScope` 直接采信选择器（`:33`）。这是环境级的开发开关，S4 结论以开启认证为前提，建议在部署检查里确认生产环境不设此变量（既有设计，不开卡）。
- ttl-sweep 不在 S4 的 3 条测试内。探针证实 admin 带外租户选择器时返回 403；既有的「ttl-sweep 只扫描本租户」覆盖 operator。

## 4. 命令与结果摘要

| # | 命令 | 时间（Asia/Shanghai） | 结果 | 证据 |
|---|---|---|---|---|
| 1 | HEAD、status、SHA256 | 17:08:09 | 见 §1 | `00-baseline.txt` |
| 2 | `node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json` | 17:08:34–17:08:36 | exit 0，无输出 | `01-tsc.log` |
| 3 | `node --import tsx --test test/automation-dispatch.test.mjs` | 17:08:36–17:08:51 | tests 27 / pass 27 / fail 0，exit 0 | `02-auto.log` |
| 4 | `node --import tsx --test test/*.test.mjs` | 17:11:02–17:12:45 | tests 174 / pass 174 / fail 0，exit 0，duration 102.9s；无 ECONNRESET/EADDRINUSE | `03-full.log` |
| 5 | 并行：automation-dispatch、flt-auto-toolstate、sec-resource-revocation、market-listing 四个进程同时启动 | 17:14:26–17:15:20 | 27/27、8/8、15/15、10/10；PG 端口 49421/49422/49423/49424 各不相同；ECONNRESET/EADDRINUSE 0 | `04-parallel-*.log`，`04-parallel-meta.txt` |
| 6 | QA 探针（G2 变异体 + S4 补测） | 17:13:50–17:14:08 | exit 0，见 §2.4、§3.3 | `05-probe.log`，`probe/` |

- 数量说明：全量 174 = SEC F1–F3 复验后的 171 + S4 新增 3 条；`automation-dispatch` 27 = G2 阶段的 24 + S4 新增 3 条。与预期一致。
- 全量日志中 PG 端口为 62408–62413（动态）以及 55441、55461（其他测试的固定端口），没有冲突。
- 日志编码：`02-auto.log` 是在设置控制台 UTF-8 之前跑的，中文测试名有乱码（统计行和数字不受影响）；之后的日志都设置了 `[Console]::OutputEncoding=UTF8`，中文正常。

## 5. AUTO 自报日志核对（`C:\Users\刘国良\`）

| 文件 | mtime | 自报 | 日志实际 | 核对 |
|---|---|---|---|---|
| `auto-d14-g2-tsc.log` | 16:44:44 | exit 0 | 0 字节（tsc 成功时无输出，日志里没有 exit code） | 无法从日志确认；QA 已复跑，exit 0 |
| `auto-d14-g2-auto.log` | 16:45:02 | — | tests 24 / pass 24 | 符合（当时还没有 S4 的 3 条） |
| `auto-d14-g2-full.log` | 16:51:46 | 163 条、153 通过、10 条 MKT 失败 | tests 163 / pass 153 / fail 10；失败为 `not ok 96–105`，全在 market-listing | 符合。该时段（16:49–16:50）有他人提交，且 `.pgdata-test-market-listing-1120` 创建于 16:49:52 并残留。本轮 market-listing 在全量和并行中都是 10/10 |
| `auto-d14-s4-tsc.log` | 16:55:10 | exit 0 | 0 字节 | 同上，QA 复跑 exit 0 |
| `auto-d14-s4-auto.log` | 16:55:29 | 27/27 | tests 27 / pass 27 | 符合 |
| `auto-d14-s4-full.log` | 16:57:16 | 174/174 | tests 174 / pass 174 / fail 0 | 符合 |

S4 的三份日志都晚于测试文件最后修改时间（16:54:57），对应的是最终版本。

## 6. `.pgdata-test-auto-dispatch-*` 目录（只记录，不删除）

复验前（17:08）和复验后（17:16）都是 4 个，名单和时间不变。本 QA 的运行没有留下任何新目录：本轮的 21772、全量、并行和探针目录都在测试结束时被 `persistent:false` 自动清理。

| 目录 | 创建 | 最后写入 | 时间相关性（推断，不作归属结论） |
|---|---|---|---|
| `.pgdata-test-auto-dispatch-1560` | 15:23:07 | 15:23:32 | 接近 AUTO D-14 首轮 `auto-d14-auto-after.log`（15:24:41） |
| `.pgdata-test-auto-dispatch-26592` | 15:47:07 | 15:47:10 | 与同一秒的一批 flt/manifest/market/run 目录同属某次 15:47 的全量运行 |
| `.pgdata-test-auto-dispatch-26504` | 16:45:03 | 16:45:05 | 与 16:45:03 那批目录同时，吻合 SEC 自报的改前全量（16:45–16:47） |
| `.pgdata-test-auto-dispatch-2072` | 16:52:32 | 16:54:13 | 吻合 SEC 自报的改后全量（16:52–16:54），该时段测试文件也正在被修改 |

QA 自建的探针 PG 目录 `probe/pgdata-qa-probe-31524` 已随探针结束自动清理（17:14 确认不存在）。`probe/` 下的变异体副本和探针脚本作为证据保留。

## 7. 新发现与建议（都不阻断本轮）

1. **提交约束**（G2）：AUTO 测试改动必须与 FLT 的 `shouldSyncDerivedState` 同批提交或在其之后提交（§2.5）。建议 Manager 在提交拆分时写明。
2. FLT 路径的 `INVOKED → INVOKED_RESULT_UNKNOWN` 回退尝试仍会发生并被正确拒绝、审计，但缺一条 HTTP 路径测试。`shouldSyncDerivedState` 也没有独立单测。建议低优先级补测卡（FLT/AUTO）。
3. 选择器被拒和路径跨租户在 authz_log 中的 `reason` 都是 `TENANT_MISMATCH`，只能靠字段区分（§3.3）。并入 SEC-03 原因码统一，不单独开卡。
4. HTTP `/tool-state` 的回退只返回 409，不写回退审计（只有 FLT/进程内路径写 `REJECTED_REGRESSION`）。如果审计要求“人工回退尝试也留痕”，需另行决策，本轮不开卡。
5. S4 测试 (3) 没有 admin 的 retry、replay 正例；ttl-sweep 不在 S4 测试内（探针已补证）。备注即可。
6. `AUTH_DISABLED=true` 会绕过租户校验（既有开发开关），建议纳入部署检查清单。

## 8. 合规声明

- 没有修改任何被验文件（复验前后哈希一致），没有覆盖已有文件，没有删除备份，没有删除 4 个归属不明的 pgdata 目录。
- 没有 commit，没有 push。没有操作 docker、`node-agent/resident.mjs`、`src/skill-studio.ts`。
- 新建的文件只有本报告和证据目录 `evidence-auto-g2-s4-20261113/`（日志、探针、变异体副本）。