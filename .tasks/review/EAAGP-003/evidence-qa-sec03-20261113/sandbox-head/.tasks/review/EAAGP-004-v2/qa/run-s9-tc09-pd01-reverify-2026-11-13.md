# QA 复验报告：TC-RUN-09 / PD-RUN-01 / S9（2026-11-13）

- 角色：QA 模块（独立复验，只读）
- 仓库：用户电脑 DESKTOP-FM5A8SQ（machineId `3b877906-21a8-49af-920d-7f5f5d63f5aa`）`E:\work\deepseek harness`
- 分支：`feat/eaagp001-ontology-skill`
- HEAD（复验时记录，未 commit、未改分支）：`d036658ece15ed2d89fda11900c4d40ba1b9a189`
- Node：`C:\Program Files\nodejs\node.exe` **v24.19.0**（PATH 已将该目录置于最前）
- 时间：Asia/Shanghai（UTC+8）
- 规则：全程只读，不修改被验代码，不 git commit / push / checkout / stash / reset；本报告为新建文件，未覆盖既有报告或旧截图

## 结论一览

| 卡片 | 结论 | 说明 |
|---|---|---|
| TC-RUN-09 | **PASS** | `POST /api/v1/task-runs/:id/resume` 对匿名、已认证同租户、跨租户、未知 id 一律 409 `PAUSE_NOT_SUPPORTED`；实现不查库、不迁状态 |
| PD-RUN-01 | **PASS**（由先前「有条件通过」**改判为通过**） | 对照 `acceptance-2026-11-13.md` §6 的有条件理由，用 `recapture-20261113/` 新图复核；旧图与旧 `SHA256SUMS.txt` 仍在、未被覆盖 |
| S9（租户过滤 + 端口稳定性） | **暂缓最终判定** | **不含**本轮「404 与身份契约」后续改动。端口稳定性数字保留，且注明为改 404 之前的复跑。最终复验待 RUN 明确说「这轮后续改动已完成」后再做 |

工作区同时存在 AUTO、MKT 等未提交文件。下列数字只描述本次实际跑到的结果，不把其他模块的成败计入这三张卡，也不采信 RUN 自称的 148/148、51/51。

---

## 1. TC-RUN-09：`POST /api/v1/task-runs/:id/resume`

### 1.1 结论

**PASS。**

口径（Manager）：resume 统一 409 `PAUSE_NOT_SUPPORTED`；匿名、同租户、跨租户、未知 id 结果一致，不迁状态、不查库。已认证场景一并核对。

### 1.2 实现：不查库、不迁状态

对照备份 `governance/src/fleet-v1.ts.bak-20261113-run` 与当前 `governance/src/fleet-v1.ts`。

当前实现（`fleet-v1.ts:502-507`）：

- 502–504：`/pause`、`/paused` 已是 409 `PAUSE_NOT_SUPPORTED`
- 505–507：注释写明「/resume 与 /pause 同口径……不进入状态迁移、不查库，未认证与已认证请求一律 409 `PAUSE_NOT_SUPPORTED`，避免借 /resume 探测对象是否存在」
- 507：`app.post('/api/v1/task-runs/:id/resume', async (_req, reply) => fail(reply, 409, 'PAUSE_NOT_SUPPORTED', ...))`
  - 处理函数参数为 `_req`，未读取 params/body，未调用 `pool.query`，未调用 `transitionTaskRun`
  - 直接 `fail(...)` 返回 409

备份同一位置仍为状态迁移（备份约第 505 行）：

```text
app.post('/api/v1/task-runs/:id/resume', wrapRun((req) => transitionTaskRun(req.params.id, 'RESUMING', (req.body as any)?.checkpointRef)));
```

`preHandler`（`fleet-v1.ts:27-84`）也不会在 /resume 上查库：

- 第 70 行授权正则只覆盖 `dispatch|start|complete|fail|cancel|cancelled|archive`
- **不含** `pause`、`paused`、`resume`
- 因此 /resume 不会走 `authorizeTask` / `requireUser`，匿名与已认证都落到第 507 行的统一 409，不因身份或对象是否存在而分叉

### 1.3 用例：五个身份场景

`governance/test/run-tenant-termination.test.mjs:198-218`（文件最后一项）：

| 标签 | 身份头 | 目标 id | 期望 |
|---|---|---|---|
| `anonymous` | `anonymous`（`x-anonymous: 1`，不设 `req.auth`） | 已存在的 `run.resume` | 409 `PAUSE_NOT_SUPPORTED` |
| `same-tenant` | `ownerA`（已认证、同租户） | `run.resume` | 同上 |
| `cross-tenant` | `adminB`（已认证、跨租户） | `run.resume` | 同上 |
| `anonymous-unknown` | 匿名 | `run.does-not-exist` | 同上 |
| `same-tenant-unknown` | `ownerA`（已认证） | `run.does-not-exist` | 同上 |

测试在调用 /resume 前记录 `loadStatus('run.resume')`，五次请求后断言状态不变（第 201、217 行）：`/resume must not transition the run`。

「已认证」由 `same-tenant`、`cross-tenant`、`same-tenant-unknown` 覆盖，不是单独再列一项。未另测节点证书 / 服务身份；按当前实现，这两类同样不会进入 `preHandler` 授权，也会落到第 507 行 409。不因此降级。

该用例已包含在下方「改 404 之前」的本文件独立复跑中，当时 6/6 通过（其中第 6 项即本用例）。

---

## 2. PD-RUN-01：截图重拍与改判

### 2.1 先前结论（对照基准）

先前对该卡的「有条件通过」见：

- `.tasks/review/EAAGP-004-v2/decisions/acceptance-2026-11-13.md` §6 第 180 行：  
  **TC-PD-RUN-01** 仍为「有条件通过」。理由：复核相关截图已于 11-13 重截；**01、03–06、08–10、12–18、26–35 仍为 11-12 版本，未确认是否需重截**。
- 同文件更早记录（第 37、111 行）也是同一口径：交互说明已去暂停、原因仅 MANUAL/SAFETY_POLICY，但截图未全部确认与 H-12/H-13 一致。
- 新图目录 README（`pd-run/assets/recapture-20261113/README.md`）开篇也引用了该「有条件通过」理由。

本次只看 `recapture-20261113/`（含 `role-reviewer/`），不改旧图、不改这些文件。

### 2.2 旧图未被覆盖（独立核实）

| 项 | 核实结果 |
|---|---|
| 旧清单 | `pd-run/assets/SHA256SUMS.txt` 仍在；mtime `2026-11-13 11:23:09`（Asia/Shanghai）；35 条 |
| 新清单 | `recapture-20261113/SHA256SUMS.txt` 是另建文件；mtime `2026-11-13 15:32:20`（Asia/Shanghai）；35 条 |
| 旧 35 张 PNG | 仍在 `pd-run/assets/`，**35/35 哈希与旧清单一致**（证明内容未被覆盖） |
| 新 35 张 PNG | 均在 `recapture-20261113/`，**35/35 哈希与新清单一致** |
| 新旧对照 | **23 张逐字节相同，12 张不同**，与 README 声明一致 |

12 张哈希不同：`01, 03, 04, 05, 06, 16, 22, 23, 24, 25, 30, 35`。

与旧图相同的 23 张：`02, 07–15, 17–21, 26–29, 31–34`（含第 18 张终止弹窗）。  
即 acceptance 点名的「08–10、12–15、17–18、26–29、31–34」与当前原型本来就一致；真正需要新证据的是 A 类 01/03–06/16/30/35，以及需按角色解释的 22–25。

### 2.3 A 类 7 张：H-13「结果未投递」文案（目视）

已目视 `recapture-20261113/` 中下列新图（不看旧图顶替）：

| 图号 | 目视结论 |
|---|---|
| 01、03、04、05、06 | 顶部 KPI「待复核」副文案为 **「结果未投递 ReviewHold」**，不是「副作用已阻断、结果未生效」。列表操作只有「查看 / 终止」（失败页为「查看 / AUTO 重试」），无暂停入口 |
| 16 | 横幅与摘要均为 **「执行已完成、结果未投递」**；时间线有「结果投递闸门」。不是「被阻断动作从未执行」。状态为 `TERMINATED (REVIEW_REJECTED)` |
| 30 | 空状态下，「待复核」KPI 副文案仍为 **「结果未投递 ReviewHold」** |
| 35 | 标题为「RUN 原型自检」，大号结果 **「24/24 原型自检结果」**。S1 检查项为 **「待复核是结果投递前闸门：执行已完成、结果未投递且 ReviewHold」**，结果 PASS。可见行 S1–S21 均为 PASS |

### 2.4 图 18：无暂停、原因、安全点、宽限

`18-terminate-confirm.png` 与旧 `assets/18-terminate-confirm.png` 哈希相同（已属当前原型）。仍按要求目视：

- 弹窗标题「终止 TaskRun（不可撤销）」；底部只有 **「取消 / 确认终止」**，无暂停 / 继续
- 页头操作是「刷新 / 查审计证据 / 终止...」，无暂停入口
- 原因标签写明 **「终止原因（人工只许 MANUAL / SAFETY_POLICY）」**
- **「实际安全点（只读，人工不选）」**，无 SP radio
- 文案：**「超过 grace（默认 10s）未达安全点：系统自动升级 SP3，结果将是 TERMINATED_UNCERTAIN」**
- 系统级原因另有只读区（由来源写入，人工不可选）

说明：截图里原因下拉处于收起状态（「请选择终止原因...」），选项列表未展开。约束已写在标签上，并与自检项 S3/S4 表述一致。不因此维持「有条件」。

页脚（01/03 等监控图）可见「RUN 不再提供执行暂停」一类说明，与「任何入口都不能发起暂停」一致。

### 2.5 图 22–25：请对 `role-reviewer/` 版本

独立哈希：

- `role-reviewer/22–25` **与 11-13 旧 `assets/22–25` 逐字节相同**（`rrEqualsOld=true`）
- 默认角色重拍的 22–25 与旧图不同（角色投影，顶栏为「运行运维」）
- `role-reviewer/11、19–21` 与旧图不同，属复核人顶栏投影，不是 H-13 文案回归（本次重点已按要求请对 22–25）

目视请对（同一业务画面，差别主要在角色与决策区是否可操作）：

| 图 | 默认角色（运行运维） | `role-reviewer/`（复核人） |
|---|---|---|
| 22 待决策 | 「通过并投递」禁用；顶栏「运行运维」 | 按钮可用（深色）；顶栏「复核人」。横幅均为「结果未投递：执行已完成……ReviewHold 已释放执行槽位/Lease」 |
| 23 SLA 升级 | 按钮禁用；顶栏运维 | 按钮可用；顶栏复核人。横幅均为 SLA 超时已升级、结果不投递、不自动通过/驳回 |
| 24 已取消 | 两侧按钮均禁用（任务已 CANCELLED）；差别在顶栏角色 | 横幅均为来源停止、结果未投递、不记为复核人驳回 |
| 25 冲突 | 两侧按钮均禁用；横幅「已被李工……处理（APPROVED）。你的决策未提交，未曾盖他人决策。」决策区锁定。差别在顶栏角色 | 与旧 11-13 复核人图哈希相同 |

### 2.6 原型自检 24/24（只读核对，未改文件、未重跑浏览器）

未重新执行 Edge headless，只核对已保存证据：

- `selftest-dom.html`：`<title>EAAGP RUN 原型自检 · 24/24 PASS</title>`；`<body ... data-selftest="SELFTEST_RESULT 24/24">`；隐藏节点 `#selftest-summary` 文本为 `SELFTEST_RESULT 24/24`
- 脚本中 `add(` 检查项 **24** 个；第一项即为「待复核是结果投递前闸门：执行已完成、结果未投递且 ReviewHold」
- `35-selftest.png` 页眉为 24/24，可见的 S1–S21 均为 PASS

残留说明（不构成维持「有条件通过」的理由）：

- `35-selftest.png` 为一屏 1440×960，**S22–S24 行在折线以下未入画**；24/24 由页标题、DOM 标记与 24 个 `add(` 项补证
- `selftest-dom.html` 直接按 UTF-8 阅读时中文呈乱码（Windows/GBK 转码痕迹），用 gb18030 回转后可读；以截图目视为准
- 未在本轮重新跑一遍原型自检脚本

### 2.7 改判决定

**把先前的「有条件通过」改判为通过（PASS）。**

理由：有条件通过的核心缺口是「01、03–06、08–10、12–18、26–35 仍可能是 11-12 旧文案、未确认是否与 H-13 一致」。本次核实：

1. 旧文件与旧清单仍在，新文件是另建的，没有覆盖旧图；
2. 其中本就与当前原型一致的图（含 18）已用哈希证明；
3. 真正不一致的 A 类 7 张新图，目视已是 H-13「结果未投递」文案；
4. 图 18 满足无暂停入口、人工原因仅 MANUAL/SAFETY_POLICY、安全点只读、宽限 10s；
5. 22–25 以 `role-reviewer/`（及与之逐字节相同的 11-13 旧图）为准，角色投影差异已核对。

核对过的图号：`01, 03, 04, 05, 06, 16, 18, 30, 35`（A 类 + 终止弹窗 + 自检），以及 `22, 23, 24, 25` 的默认角色版与 `role-reviewer/` 版。

---

## 3. S9：暂缓最终判定

### 3.1 口径（必须遵守）

Manager 于本次更新：RUN 还在按已入账口径改 **404 与身份契约**。S9 **不要按当前代码出最终结论**。

因此：

- 本报告 **不含** 这轮「404 与身份契约」后续改动；
- **最终复验待 RUN 改完后再做**（需 RUN 明确说「这轮后续改动已完成」）；
- 下面端口稳定性数字可以保留，且必须注明是 **改 404 之前** 的复跑。

### 3.2 端口稳定性（改 404 之前，可保留）

**同意「端口冲突、断言无误」这一原因判断**（仅针对稳定性修复本身，不是 S9 租户契约的最终结论）。

证据（备份 `governance/test/run-tenant-termination.test.mjs.bak-20261113-s9fix` vs 当前文件，`git diff --no-index` **只看到端口分配变化，断言主体未改**）：

- 备份第 15 行附近：`const PORT = Number(process.env.TEST_PG_PORT_RUN_TENANT ?? 55473);`（固定默认 55473）
- 当前第 6、14、57–68 行：`import { createServer } from 'node:net'`；`let PORT`；`before` 中若未设 `TEST_PG_PORT_RUN_TENANT` 则 `createServer().listen(0, '127.0.0.1')` 动态取空闲端口，再交给 Embedded Postgres
- 与 `governance/test/flt-tool-cancel.test.mjs:5,17,42-50` 的 `listen(0, '127.0.0.1')` 写法对齐；本文件额外保留环境变量覆盖

本文件六项用例标题与断言（跨租户拒绝且状态不变、无成员资格拒绝、未知 id 404、同租户 D3 链、事务内钉租户、/resume 409）相对备份未见改动。

独立复跑（改 404 之前，Asia/Shanghai）：

| # | 命令 | 时间 | 退出码 | 结果 |
|---|---|---|---|---|
| 1 | 在 `governance` 目录：`$env:TEST_PG_PORT_RUN_TENANT=58731`；`& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/run-tenant-termination.test.mjs` | 开始 15:44:58，结束约 15:45:31 | **0** | **# tests 6 / # pass 6 / # fail 0**。日志可见 Embedded Postgres **listening on 127.0.0.1, port 58731**。日志：`.tasks/review/EAAGP-004-v2/qa/evidence-s9-reverify-20261113/s9-isolated-test.log` |
| 2 | `& 'C:\Program Files\nodejs\node.exe' .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit`（governance） | 开始 15:45:42，结束约 15:45:44 | **0** | 无诊断输出，**tsc 0 错误** |
| 3 | governance 全量 `test/*.test.mjs` | 15:47:06 曾启动 | **未完成** | 启动前确认仓库已无其他 `test/*.test.mjs` 占用。跑了约数秒后命令被中断，日志不完整（`evidence-s9-reverify-20261113/governance-full-tests.log` 仅开头若干用例），**不以该日志计全量数字**。按最新口径不再为出 S9 最终结论而重跑全量 |
| 4 | node-agent `test/*.test.mjs` | — | **未跑** | 全量未完成，且 S9 最终判定已暂缓 |

并发情况（供记录）：15:42 左右曾有其他进程占用 governance 全量（PID 19344，`test/*.test.mjs`）以及 `market-listing`、`sec-resource-revocation` 单测。当时未并行开第二套全量。15:46:43 再查已空闲，随后才启动第 3 项，但该项被中断。

### 3.3 当前实现快照（非正式最终结论，仅备案）

以下是改 404 之前工作树的只读核对，**不能当作 S9 最终判定**：

- `POST .../termination-request` 实现于 `governance/src/task-run-review.ts`（备份 `task-run-review.ts.bak-20261113-run`）
- HTTP 入口约 922–949 行：先 `authorizeTask`，拒绝时写 `authz_log`（`allowed=false`，`data_scope` 为错误码），再抛原错误；通过后 `requestTermination(..., allowedTenantIds: tenantScope(req))`
- **跨租户当前为 403 `TENANT_ACCESS_DENIED`**：`fleet-auth.ts` `authorizeTask`（106–114 行）对象存在则 `assertRowAccess` → `tenantScope(req, tenantId)` → 第 51 行 403；内部 `requestTermination` 在 684–693 行事务内再钉一次，不匹配同样 403。测试第 126–147 行按 403 断言，且 run / 复核任务状态不变、`authz_log.allowed=false`
- 无成员资格：403 `TENANT_MEMBERSHIP_REQUIRED`（`fleet-auth.ts:50`；测试 149–157 行）
- 未知 id：404 `RUN_NOT_FOUND`（`authorizeTask` 第 111 行在授权前返回，错误信息为 `task run not found`，测试 160–168 行断言不按租户分叉；审计码为 `RUN_NOT_FOUND`）
- 同租户：测试 171–180 行仍走 D3 链 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`

与已入账 AUTO S6「路径跨租户 404」是否对齐，**仍待 SEC / RUN 后续契约改动**。按 Manager 口径：即使维持 403，也不单独把整张 S9 或其他卡打成 FAIL；本次更是暂缓 S9 最终结论，等待改 404 完成后再复验。

### 3.4 待 RUN 通知后的工作

1. 确认后续改动已完成且仍未 commit（或按其指示的范围）；
2. 再只读核对 404 / 身份契约与测试是否一致；
3. 在无并发占用时独立复跑本文件、tsc、governance 全量、node-agent；
4. 另写或追加 S9 最终结论（PASS / 有条件 PASS / FAIL），并写明「已包含这轮 404 与身份契约改动」。

---

## 4. 问题项与限制

1. **S9 最终结论未出**：按 Manager 最新口径暂缓；本报告不含后续契约改动。
2. governance 全量与 node-agent 本次**没有**独立完整数字；不引用 RUN 自称的 148/148、51/51。
3. PD-RUN-01 的 `35-selftest.png` 未露出 S22–S24 行；已用 DOM 的 24/24 标记补证，未重跑浏览器自检。
4. 图 18 原因下拉未展开，选项列表本身未入画。
5. 未把 AUTO / MKT 等其他未提交改动计入这三张卡的通过与否。
