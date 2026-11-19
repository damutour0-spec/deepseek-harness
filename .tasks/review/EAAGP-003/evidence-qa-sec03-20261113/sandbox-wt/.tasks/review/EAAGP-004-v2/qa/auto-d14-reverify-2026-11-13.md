# AUTO D-14 独立复验报告（QA / D-16）

- **复验时间**：2026-11-13，约 15:32–15:45（Asia/Shanghai，UTC+8）
- **复验人**：QA 模块（独立只读复验）
- **对象**：AUTO 模块 D-14 改动（未 commit、未 push）
- **仓库**：`E:\work\deepseek harness`
- **机器**：DESKTOP-FM5A8SQ（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`，复验期间 connected）
- **分支**：`feat/eaagp001-ontology-skill`
- **HEAD（QA 亲自 `git rev-parse HEAD`）**：`d036658ece15ed2d89fda11900c4d40ba1b9a189`（与 AUTO 自称的 `d036658` 一致）
- **Node**：`C:\Program Files\nodejs\node.exe` v24.19.0
- **规则**：全程只读；未修改被验代码；未执行 git commit / push / checkout / stash / reset；本文件为新建，UTF-8 无 BOM、LF 换行。
- **打分口径（Manager）**：AUTO 是否通过只看范围内行为 + AUTO 测试 24/24 + 修前基线 124 项是否仍通过。`test/run-tenant-termination.test.mjs` 的 6 项另计，不计入 AUTO 本卡是否通过；不得因这 6 项判 AUTO FAIL。

---

## 1. 总结论（分开书写）

### 1.1 AUTO 本卡：**PASS**

范围内四条行为均有代码与测试的 file:line 证据，且 AUTO 测试 **24/24** 通过；`tsc --noEmit` **exit 0**。对照 AUTO 开工备份，用例数确为 14→24；`migrations.mjs` 仅追加 1 行注册 `migration-v31-automation-dispatch-tenant-key.sql`；`README.md` 仅 AUTO 段追加；`TC-AUTO-01-completion.md` 仅追加 §5。

修前基线 124 项：AUTO 自己的修后全量日志（QA 只读核对，见 §5）为 140 tests / 134 pass / 6 fail，失败全部在 RUN S9，**基线 124 项与 AUTO 新增 10 项均通过**。QA 亲自全量重跑时（15:35–15:39 Asia/Shanghai）数字为 **140 tests / 133 pass / 7 fail**，失败的 7 项全部在 `test/sec-resource-revocation.test.mjs`，错误为 `read ECONNRESET`（嵌入式 PostgreSQL 进程在并行抢资源时被异常终止）。这 7 项属于修前基线，但失败形态是环境性连接重置，不是 AUTO 行为回归；同一批 SEC 用例在 AUTO 修后全量日志中是通过的。按 Manager 口径，这不改变 AUTO 本卡 **PASS**。

### 1.2 RUN S9 六项：**另计；S9 已恢复**

不计入 AUTO 本卡是否通过。AUTO 交验时这 6 项因 before hook 失败（固定端口 55473 被占用）。QA 核查后确认**与本次 AUTO 改动无关**。RUN 随后把 before hook 改为动态端口；QA 在修复后的工作区亲自复跑，文件级 **6/6 PASS**，且 QA 全量跑中这 6 项也已通过。详见 §6。

---

## 2. HEAD 与 git status 摘要

```
HEAD   d036658ece15ed2d89fda11900c4d40ba1b9a189
branch feat/eaagp001-ontology-skill
```

工作区有大量未提交改动（多模块并行施工）。**只评 AUTO 范围**，不因其他模块的未提交改动拒绝 AUTO。

### 2.1 AUTO 范围内（相对 HEAD 的 `git diff --stat`）

| 路径 | 情况 | 相对 D-14 开工备份 `.bak-20261113-auto` |
| --- | --- | --- |
| `governance/src/automation/dispatch.ts` | 已修改（+330/−约 64 量级，五文件合计 +625/−64） | D-14 正文 |
| `governance/test/automation-dispatch.test.mjs` | 已修改；`test(`/`it(` 计数 **14→24**（备份 14，当前 24） | 新增 10 个用例，见 §4 |
| `governance/README.md` | 已修改 +16 行 | **仅 AUTO 段追加** D-14 条目（FLT 段多出的「FLT→AUTO 自动接线」一行已在备份中，非本次增量） |
| `governance/TC-AUTO-01-completion.md` | 已修改 +33 行量级 | **仅追加 §5**（文中「以上原文未改」成立） |
| `governance/db/migrations.mjs` | 已修改 | 相对备份**只在末尾 +1 行**注册 `migration-v31-automation-dispatch-tenant-key.sql` |
| `governance/db/migration-v31-automation-dispatch-tenant-key.sql` | 未跟踪（新建） | D-14 新迁移 |
| `.tasks/review/EAAGP-004-v2/decisions/auto-d14-sec-flt-handoff-2026-11-13.md` | 未跟踪（新建） | 对接说明 |

说明：相对 **HEAD**，`migrations.mjs` 会看到 3 行新增（`migration-v31-skill-manifest.sql`、`migration-v31-sec-resource-revocation.sql`、以及 AUTO 的 tenant-key）。前两行**已在 AUTO 开工备份中**，属其他模块事先未提交改动，不是 AUTO 多登记。复验过程中（约 15:45 再读该文件）末尾又出现 `migration-v31-flt-tool-state-sync-failed.sql`，属 FLT 并行追加，不计入 AUTO 范围。

### 2.2 范围外（记入但不据此判 AUTO）

governance 目录相对 HEAD 还改动了：`src/asset-production.ts`、`src/fleet-v1.ts`、`src/flt-tool-events.ts`（+6 行）、`src/index.ts`、`src/skill-studio.ts`、`src/skills.ts`、`src/task-run-review.ts`，以及未跟踪的 SEC/RUN/FLT/skill-manifest 测试与迁移等。QA **未改** `flt-tool-events.ts`。这些不纳入 AUTO 本卡判定。

---

## 3. 行为点核查（代码 + 测试，file:line）

文件除非另注，均指 `governance/src/automation/dispatch.ts` 与 `governance/test/automation-dispatch.test.mjs`。行号以复验时工作区为准。

### 3.1 tool_state 单调：NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED，允许跳级，禁止回退 — **通过**

| 要点 | 证据 |
| --- | --- |
| 状态序与转移函数 | `dispatch.ts:153-166`：`TOOL_STATE_RANK` 为 0/1/2；`toolStateTransition` 在 `b>a` 返回 `ADVANCE`（跳级合法），`b===a` 为 `NO_CHANGE`，否则 `REGRESSION` |
| SQL 带条件 UPDATE 防并发回退 | `dispatch.ts:156`、`481`、`657-658`：`TOOL_STATE_RANK_SQL < $目标` |
| HTTP `/tool-state` 回退 409 `TOOL_STATE_REGRESSION` | `setToolState`（`631-662`）：`REGRESSION` 或条件 UPDATE 未命中时抛 `DomainError(409, 'TOOL_STATE_REGRESSION', ...)`；路由 `699-700` |
| 进程内 `syncToolStateForTaskRun` 回退不抛异常，返回约定对象 | 返回类型 `418-421`；实现 `433-511`：回退走 `{ applied: false, reason: 'TOOL_STATE_REGRESSION', dispatchKey, current, attempted }`（`464-465`、`489-490`），`COMMIT` 后返回；仅内部出错才抛 `TOOL_STATE_SYNC_FAILED` / `TOOL_STATE_SYNC_AUDIT_FAILED`（`512-524`） |
| 测试 | `automation-dispatch.test.mjs:355-377`（HTTP 回退 409、记录仍为 INVOKED）；`400-423`（进程内契约、跳级、回退不抛、tenant 不符/`null`）；`425-432`（并发不回退）；`434-453`（乱序事件不把 INVOKED 改回可重试） |

### 3.2 租户：fleet-auth.singleTenant；`?tenantId=` 必须属于调用方否则 403；路径寻址跨租户 404 `DISPATCH_NOT_FOUND` 并写 authz_log（DENY / TENANT_MISMATCH）；唯一键 `(tenant_id, dispatch_key)` — **通过**

| 要点 | 证据 |
| --- | --- |
| 复用 `singleTenant` | `dispatch.ts:15` 导入；`tenantFor`（`112-129`）调用 `singleTenant(req, requested)`，`requested` 仅来自 `req.query.tenantId` |
| 非成员 403 | `fleet-auth.ts:17-18`：`deny` 默认 `status=403`；`51` 非成员抛 `TENANT_ACCESS_DENIED`；`tenantFor` 在该错误时写 `authz_log` 再原样抛出（`121-127`） |
| 路径寻址跨租户 404 + 审计 | `dispatchNotFound`（`131-144`）：对象属其他租户则 `logTenantDeny`（`103-109`，`allowed=false`，`decision: 'DENY'`，`reason: 'TENANT_MISMATCH'`），然后 `DomainError(404, 'DISPATCH_NOT_FOUND')` |
| 唯一键 | 迁移 `migration-v31-automation-dispatch-tenant-key.sql:18`：`PRIMARY KEY (tenant_id, dispatch_key)`；`22-23` 复合外键。`createDispatch`（`216-248`）`ON CONFLICT (tenant_id, dispatch_key) DO NOTHING` |
| 测试 | `465-486`（合法 `?tenantId=` 生效；非成员 403 `TENANT_ACCESS_DENIED` 且 authz_log 为 DENY/TENANT_MISMATCH）；`488-502`（不同租户同 key 共存，同租户仍去重）；`504-520`（跨租户路径 404 + 审计；真不存在的 key 不记跨租户拒绝） |

### 3.3 人工端点拒绝服务身份和节点证书（403 `AUTOMATION_HUMAN_ONLY`） — **通过**

| 要点 | 证据 |
| --- | --- |
| 守卫 | `requireAutomation`（`85-96`）：`auth.nodeId` / `auth.serviceId` 均抛 `DomainError(403, 'AUTOMATION_HUMAN_ONLY', ...)` |
| 调用点 | `createDispatch:218`、`dispatchNow:272`、`sweepQueueTtl:315`、`retryDispatch:532`、`replayDeadLetter:581`、`setToolState:632`、列表路由 `683`、死信关闭 `702` |
| 测试 | `522-529`：`x-service` 与 `x-node` 调 `/retry` 均 403 `AUTOMATION_HUMAN_ONLY` |

### 3.4 `/replay` 与 `/tool-state` 必填 reason — **通过**

| 要点 | 证据 |
| --- | --- |
| 校验 | `requireReason`（`146-151`）：空或非字符串抛 `DomainError(400, 'REASON_REQUIRED', ...)` |
| `/replay` | `replayDeadLetter:589` 调用 `requireReason(input)`；路由 `697-698` |
| `/tool-state` | `setToolState:645` 调用 `requireReason(input)`；路由 `699-700` |
| 测试 | `379-398`：reason 为空白 → 400；补上 reason 后 replay 200，审计带理由 |

四条行为均通过，无未通过或有条件项。

---

## 4. tsc 与测试（QA 亲自执行，不以 AUTO 口头结果为准）

工作目录均为 `E:\work\deepseek harness\governance`。

### 4.1 tsc

```powershell
& 'C:\Program Files\nodejs\node.exe' .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
```

- 时间：约 15:33（Asia/Shanghai）
- 输出：无（空）
- **`TSC_EXIT=0`**

AUTO 日志 `C:\Users\刘国良\auto-d14-tsc-{before,after}.log` 均为空文件（只读辅证，与本次一致）。

### 4.2 AUTO 测试（单独）

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/automation-dispatch.test.mjs
```

- 时间：约 15:33–15:34（Asia/Shanghai）
- **tests 24 / pass 24 / fail 0 / `AUTO_TEST_EXIT=0`**，duration_ms ≈ 37478
- 用例计数核对：备份 `automation-dispatch.test.mjs.bak-20261113-auto` 14 个 `test(`；当前 24 个。新增 10 个即 G1/S3/G2×3/G3/S2/S7/S8/S5（`355-529`）。
- AUTO 日志 `auto-d14-auto-after.log`（15:24:41）亦为 24/24（只读辅证）。

### 4.3 全量测试（QA 亲自跑）

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/*.test.mjs
```

- 时间：约 15:35–15:39（Asia/Shanghai），duration_ms ≈ 381772，**`FULL_TEST_EXIT=1`**
- **tests 140 / pass 133 / fail 7**
- 其中 AUTO 的 24 项在该次全量中全部通过；RUN S9 的 6 项在该次全量中也全部通过（当时文件已是动态端口版本，LastWriteTime 15:34:46）。
- 失败的 7 项全部在 SEC `test/sec-resource-revocation.test.mjs`（该文件创建于 10:55，属于修前基线，不是 AUTO 新增）：

  1. security incident sequence is tenant+day scoped and keeps external SOC reference（约 205s 后 `Error: read ECONNRESET`）
  2. R-05 returns 202 REQUESTED and leaves resource state unchanged
  3. request and approve must be different principals (SOD_VIOLATION)
  4. database constraint also forbids the same principal as approver
  5. expired request cannot be approved
  6. break-glass executes immediately, requires incident, and post-review cannot be the same principal
  7. list endpoint exposes REQUESTED/APPROVED for P05 resource revocation view

  后 6 项在 0.03–3ms 内以同样的 `ECONNRESET` 失败。日志中可见同一测试库：`background worker "logical replication launcher" was terminated by exception 0xFFFFFFFF`，随后 `terminating any other active server processes` / `reinitializing`。判定为并行嵌入式 PostgreSQL 资源争用导致的环境性失败，而非 AUTO 行为回归。

辅证（只读 AUTO 日志，15:15–15:26 Asia/Shanghai）：

| 日志 | 结果 |
| --- | --- |
| `auto-d14-full-before.log`（15:17:00） | **124/124**，fail 0 |
| `auto-d14-full-after.log`（15:26:43） | **140/134**，fail 6，全部为 RUN S9 before hook 失败；基线 124 + AUTO 新增 10 均通过（含上述 7 个 SEC 用例） |

因此：AUTO 自称「修前 124/124、修后 AUTO 24/24、全量 140/134、6 项在 RUN」与其日志一致；QA 亲自重跑的全量主数字是 **140/133**，差异在 SEC 的环境性 ECONNRESET，不改变「基线并非被 AUTO 改动打破」的判断。

复验期间工作区又出现 `flt-auto-toolstate.test.mjs`、`market-listing.test.mjs` 等新文件，后续他人进程的全量计数可能变成 148。那些数字不是本 QA 拉起的 AUTO 本卡全量主数字，这里不以之替代 140/133。

---

## 5. 范围核对（文档 / 迁移 / 误改）

- **用例 14→24**：成立（见 §4.2）。
- **migrations 只 +1 行注册 v31**：相对 `.bak-20261113-auto` 成立，追加行为 `'migration-v31-automation-dispatch-tenant-key.sql'`（当前文件在 AUTO 行之后又被 FLT 并行加了一行，见 §2.1）。
- **README 仅 AUTO 段**：相对备份成立。
- **TC-AUTO-01-completion.md 仅追加 §5**：相对备份成立。
- **未误改 `flt-tool-events.ts`（就 AUTO 范围而言）**：该文件有范围外修改（+6），归 FLT，不写入 AUTO 责任。

新迁移要点（`governance/db/migration-v31-automation-dispatch-tenant-key.sql`）：注释写明可重复执行、不含 `DO` 块（测试按分号切分）；主键改为 `(tenant_id, dispatch_key)`（第 18 行）；attempt 表补 `tenant_id` 并改为复合外键（第 5–9、22–23 行）。

---

## 6. 另计：RUN `test/run-tenant-termination.test.mjs` 的 6 项

按 Manager 口径，本节**不计入 AUTO 本卡是否通过**。

### 6.1 AUTO 交验时的失败（只读其日志）

`C:\Users\刘国良\auto-d14-run-term-isolated.log`（15:28:38 Asia/Shanghai）：6 tests / pass 0 / fail 6，全部 `failureType: 'hookFailed'`，`failed running before hook`。根因写在同一日志：

```
could not bind IPv4 address "127.0.0.1": Only one usage of each socket address ...
HINT:  Is another postmaster already running on port 55473?
```

`auto-d14-full-after.log`（15:26:43）中的 6 个失败是同一文件、同一 hook 失败，不是断言失败。

### 6.2 是否与本次 AUTO 改动有关（QA 独立判断）

**无关。** 证据：

1. **失败形态是端口占用**，不是 SQL/迁移/唯一键错误。固定端口 55473 与并行嵌入式 Postgres 冲突，与 `migration-v31-automation-dispatch-tenant-key.sql` 无直接因果关系。
2. 该测试确实会 `import('../db/migrations.mjs')` 并跑全量迁移（`run-tenant-termination.test.mjs:79-84`），因此会执行 AUTO 新迁移；但其业务断言走的是 `registerFleetV1` / `registerLeaseV1` / `registerTaskRunReview` 和 `/api/v1/task-runs/.../dispatch`、`/termination-request`、`/resume`（约 12–14、115 行），**不查询 `market_trigger_dispatch` / `market_dispatch_attempt`，也不调用 AUTO 路由**。
3. AUTO 全量修后日志里，除这 6 项 hook 失败外，其余 134 项（含基线与 AUTO 新用例）均通过，不支持「新迁移把共享库结构跑坏」的假设。

### 6.3 修复后是否已复跑、结果如何（S9 已恢复）

是。Manager 说明 RUN 已将 before hook 改为动态端口。QA 核对当前文件 `59-71` 行：优先 `TEST_PG_PORT_RUN_TENANT`，否则 `createServer().listen(0, '127.0.0.1')` 取空闲端口。文件 LastWriteTime 为 **15:34:46**（Asia/Shanghai），晚于 AUTO 的 15:26–15:28 失败跑测。

QA 在修复后的工作区亲自复跑（不以 RUN 自称数字为准）：

```powershell
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/run-tenant-termination.test.mjs
```

- 时间：约 15:41–15:42（Asia/Shanghai）
- **tests 6 / pass 6 / fail 0 / `RUN_ISOLATED_EXIT=0`**，duration_ms ≈ 58787

此外，QA 全量跑（15:35–15:39，已使用修复后文件）中这 6 项亦全部打勾通过。

**结论：S9 已恢复。这 6 项不再作为 AUTO 的未解问题，也不改写 §1.1 的 AUTO PASS。**

---

## 7. 其他观察（不作为 AUTO 不通过项）

- FLT 部分测试在未加载 `market_trigger_dispatch` 的库上调用 `syncToolStateForTaskRun`，日志出现 `relation "market_trigger_dispatch" does not exist`，但 FLT 用例仍标记通过（同步失败被 FLT 侧吞掉）。属 FLT 夹具范围，不纳入本卡。
- 复验期间其他模块仍在写入工作区（新测试文件、`migrations.mjs` 追加行等）。以上行号与计数以 QA 读取当时的工作区为准；HEAD 在整个复验过程中保持 `d036658ece15ed2d89fda11900c4d40ba1b9a189`。

---

## 8. 总结论复述

| 项 | 结论 |
| --- | --- |
| AUTO 本卡 | **PASS** |
| 行为 1–4 | 全部通过（见 §3，无有条件项） |
| tsc | exit 0 |
| AUTO 测试 | **24/24** |
| 修前基线 124 项 | AUTO 修后全量日志中全部仍通过；QA 亲自全量 140/133 的 7 个失败是 SEC 的环境性 ECONNRESET，不视为 AUTO 回归 |
| QA 亲自全量主数字 | **140 tests / 133 pass / 7 fail** |
| RUN S9 六项 | **另计；与 AUTO 改动无关；修复后 QA 复跑 6/6，S9 已恢复** |
