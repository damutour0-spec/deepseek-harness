# EAAGP-004-v2 · 终验报告（QA Final Acceptance）

- 角色：QA Agent（终验，独立复跑 + 独立探针）
- 验收范围：#4 四卡（TC-AUTO-01 / TC-FLT-01 / TC-FLT-02 / TC-GW-02）＋ #2/#6/#7 修复 ＋ 全量与隔离门禁
- 时间：2026-11-13 12:57–13:05（Asia/Shanghai）
- 运行环境：Windows 11；项目 node `C:\Program Files\nodejs\node.exe` **v24.19.0**（每次执行前将 `C:\Program Files\nodejs` 前置到 PATH，未使用其他 node）
- 代码基线：`feat/eaagp001-ontology-skill` @ `b65b7849e44a5987822241bf86b5e9efe07c8a08`；工作树未提交（54 modified / 66 untracked，**0 staged**）；本轮未修改任何生产代码、Migration 或 Task Order，未 commit/push
- 快照：本轮检查的关键文件 mtime 为 12:40:46–12:54:48，均早于首次测试 12:57:54；全部测试与探针期间未观察到关键文件再变更
- 证据目录：[`qa/evidence-v2/`](evidence-v2/)；探针脚本：`.tmp/qa-final-v2/probes/`（`.tmp/` 被 git 忽略）

> 本报告只记录实际执行/实际复现的结果；未执行项标 `NOT RUN`，未验证项保留为风险。未伪造通过。

---

## 1. 总体结论

**PASS —— 本轮验收范围内可提交（代码级）；但部署层网络强制与真实 DSH MCP 端到端仍为 `NOT RUN`，不得声称已验收。**

| # | 验收项 | 判定 | 结论 |
|---|---|---|---|
| 1 | TC-AUTO-01 派发键去重 / TTL / 重试分类 / 死信不可关闭 | **PASS** | 8/8 测试 + 独立探针 AUTO 8 项全 PASS；重复派发不建第二个 TaskRun；仅 NOT_INVOKED 可重试 |
| 2 | TC-FLT-01 工具事件 WAL 先落盘 / ≤1s 上报 / replay / 三态 | **PASS** | 节点 6/6 + 治理 5/5；独立探针验证“capture 返回即已落盘”、上报延迟 2.9ms、重启按 sequence 重放、三态推导 |
| 3 | TC-FLT-02 cancel reason / requestedBy / idempotencyKey / 服务身份 mTLS | **PASS** | 5/5 测试 + 应用级探针取消 6 项全 PASS + **真实 HTTPS/mTLS（测试 CA）5/5**；`SERVICE_PRINCIPALS` 指纹映射生效，自报身份无效 |
| 4 | TC-GW-02 DNS rebinding 二次校验 / egress-proxy / MCP 强制 hook | **PASS（代码与配置侧）** | `evaluateEgressWithDns` 7 类 DNS 场景 + MCP hook 5 类场景全绿；`deploy/egress-proxy/` 为 PROPOSED 配置，真实代理/防火墙 `NOT RUN` |
| 5 | #2 `sensitiveContextActive` → `sensitiveContextTasks` Set | **PASS** | 全仓 `sensitiveContextActive` 残留 **0**；`add/has/delete` 生命周期完整 |
| 6 | #6 fake DSH 隔离复跑（无 config.env、PATH 无 dsh、保留 System32） | **PASS** | 隔离副本 `process-tree.test.mjs` **4/4**；spawn trace 证明实际启动 `fake-dsh.cmd`（非真实 dsh） |
| 7 | #7 `fleet-v1.ts` WHITELIST / L70 / L72 | **PASS** | WHITELIST 已移除 `pauseTask`/`resumeTask`（保留 `cancelTask`）；L70 正则无 `pause|paused|resume`；L72 列表无 `paused` |
| 8 | governance 全量 | **PASS** | **118 / 118** pass，0 fail / 0 skipped（57.1s，exit 0） |
| 9 | node-agent 全量 | **PASS** | **51 / 51** pass，0 fail / 0 skipped（1.8s，exit 0） |
| 10 | `tsc --noEmit` | **PASS** | exit 0，无输出 |
| 11 | 隔离检查（PEP / cordis.patch.yml / fleet-v1.ts） | **PASS** | `guardWrites: true` 已恢复；`fleet-v1.ts` 无 GW/SEC/AUTO/FLT 无关模块；PEP 改动可逐 hunk 归属 |

**可提交性：是（代码级）。** 无阻断项。合入时须按 §8 的提交完整性要求同批提交未跟踪依赖文件，并把 §7 的 NOT RUN 项写进 PR/提交说明。

---

## 2. 必做命令（项目 node 实跑）

| # | 命令（实际执行） | 结果 | 证据 |
|---|---|---|---|
| 1 | `cd governance; node --import tsx --test test/*.test.mjs` | **tests 118 / pass 118 / fail 0 / skipped 0**，exit 0 | [governance-full-tests.log](evidence-v2/governance-full-tests.log) |
| 2 | `cd node-agent; node --test test/*.test.mjs` | **tests 51 / pass 51 / fail 0 / skipped 0**，exit 0 | [node-agent-full-tests.log](evidence-v2/node-agent-full-tests.log) |
| 3 | `cd governance; node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0，无输出** | [tsc-noemit.log](evidence-v2/tsc-noemit.log) |
| 4 | 隔离副本 `node --test test/process-tree.test.mjs`（无 config.env；PATH=`nodejs;System32;Windows;Wbem;PowerShell`，`Get-Command dsh` 为空） | **4 / 4 pass**（1.64s） | [process-tree-isolated.log](evidence-v2/process-tree-isolated.log) |
| 5 | 同上 + `NODE_DEBUG=child_process`（证明 fake launcher 被实际 spawn） | 实际命令 `""C:\ProgramData\dsh-fake-*\fake-dsh.cmd" --profile sdk"` | [process-tree-isolated-spawn-trace.log](evidence-v2/process-tree-isolated-spawn-trace.log) |
| 6 | 卡片级 scoped（governance 4 个文件） | automation **8/8**、flt-tool-cancel **5/5**、gateway-policy **7/7**、gateway-enforcement **12/12** | [governance-scoped-cards.log](evidence-v2/governance-scoped-cards.log) |
| 7 | 卡片级 scoped（node-agent 3 个文件） | tool-events **6/6**、mcp-gateway-guard **7/7**、process-tree **4/4** | [node-agent-scoped-cards.log](evidence-v2/node-agent-scoped-cards.log) |
| 8 | `git diff --cached --stat` | 空（无 staged） | 本文记录 |
| 9 | `git diff --check` | 仅 1 处既有文档 P3：`docs/architecture/企业Agent平台详细方案设计-v3.1.md:1962: new blank line at EOF`（不在本轮范围） | 本文记录 |

> 所有命令均使用 `C:\Program Files\nodejs\node.exe` v24.19.0；全量命令与卡片级命令均独立执行，未复用上一轮日志。

---

## 3. 逐项验收

### 3.1 TC-AUTO-01 · 派发表硬规则 —— **PASS**

**实现**：
- [dispatch.ts](../../../../governance/src/automation/dispatch.ts)：`createDispatch`（`ON CONFLICT (dispatch_key) DO NOTHING` → `DUPLICATE`）、`dispatchNow`（`FOR UPDATE` + 已建 TaskRun 幂等）、`sweepQueueTtl`（TTL + PAUSED 冻结 + DRAINING/CLOSED 拒绝）、`classifyRetry`（仅 `NOT_INVOKED` 可重试，`INVOKED`/`INVOKED_RESULT_UNKNOWN`/上限/池状态/TTL 均拒绝）、`retryDispatch`/`replayDeadLetter`（同 dispatchKey、`attempt_no+1`、新建 attempt + 新 TaskRun）、`/dead-letter/close` 固定 409。
- [migration-v31-automation-dispatch.sql](../../../../governance/db/migration-v31-automation-dispatch.sql)：`market_trigger_dispatch`（dispatch_key PK、TTL 冻结字段、tool_state/result_verification、死信字段）与 `market_dispatch_attempt`（attempt_key PK、`UNIQUE(dispatch_key, attempt_no)`、run_kind CHECK）。
- [automation-dispatch.test.mjs](../../../../governance/test/automation-dispatch.test.mjs)：**8/8 PASS**。

**独立探针**（真实 embedded PostgreSQL 18.4；独立建库、独立断言，不复用测试文件）：

```text
PASS 派发键去重：同键第二次为 duplicate，且只建 1 个 TaskRun
PASS TTL：QUEUED 超时 → REJECTED(EVT_QUEUE_TTL_EXCEEDED)
PASS TTL：PAUSED 冻结（40min 仍 QUEUED）
PASS 重试分类：INVOKED 不可重试并进死信
PASS 重试：仅 NOT_INVOKED 可重试（attempt_no+1 且新建 TaskRun）
PASS 重试上限：attempt_no=4 不可重试
PASS 结果待核实：永不重试/重放
PASS 死信不可关闭（409），仅可重放
PROBE-SUMMARY pass=14 fail=0   # 同一探针脚本含 FLT-02 取消 6 项（见 §3.3），AUTO 部分为前 8 项
```

证据：[probe-auto-flt-cancel.log](evidence-v2/probe-auto-flt-cancel.log)。

**契约一致性**：
- 不复用/新建第二套 outbox：仅 `enqueueOutbox`（既有 outbox）；grep 未发现新 outbox 表/调度器；
- 不写 FLT 执行池表：`dispatch.ts` 无 `INSERT/UPDATE flt_*`；`applyPoolState` 只写派发侧副本；
- 死信内嵌在派发记录且无关闭入口（409 `DEAD_LETTER_NOT_CLOSABLE`）。

**判定：PASS。**

### 3.2 TC-FLT-01 · 工具事件实时上报与落盘 —— **PASS**

**实现**：
- [tool-events.mjs](../../../../node-agent/tool-events.mjs)：`capture()` 先 `outbox.enqueue()`（原子写盘）再 `flush()` 上报；`reporter-state` 记录 `sequence/prevEventHash` 并原子替换；`parseToolEvent` 解析 `tool/call`/`tool/result`，`resultCodeOf` 映射 SUCCESS/FAILED/TIMEOUT/TERMINATED/DENIED。
- [node-agent.mjs:359](../../../../node-agent/node-agent.mjs#L359)：每个 `session.event` 在到达时立即 `toolEvents().capture(...)`（不等任务结束）。
- [flt-tool-events.ts](../../../../governance/src/flt-tool-events.ts)：幂等 `eventId`、`sequence` 缺口 `gap:true`、`deriveToolState` 三态、节点/租户作用域只读查询；**append-only**（无 UPDATE/DELETE/DROP）。
- [migration-v31-resource-tool-events.sql](../../../../governance/db/migration-v31-resource-tool-events.sql)：事件表 + `task_cancel_request`。
- 测试：node `tool-events.test.mjs` **6/6**；governance `flt-tool-cancel.test.mjs` **5/5**。

**独立探针**（不使用测试文件）：

```text
PASS 三态：无事件 → NOT_INVOKED
PASS 三态：只有 STARTED（强杀/失联）→ INVOKED_RESULT_UNKNOWN
PASS 三态：STARTED+FINISHED SUCCESS → COMPLETED；TIMEOUT → FAILED
PASS 三态：最后一个调用只有 STARTED → INVOKED_RESULT_UNKNOWN（不被更早完成掩盖）
PASS WAL 先落盘：send 失败时 capture 返回时事件已在磁盘（pending=1）
OBS  上报延迟 = 2.9ms（<1000ms）
PASS ≤1s 上报：capture 后立即（同一事件循环内）发起 send
PASS 强杀后重放：重启 reporter 后按 sequence 补传 STARTED→FINISHED，且不重复
PASS 结果码映射与 tool/result 缺 callId 关联
```

证据：[probe-gw-events.log](evidence-v2/probe-gw-events.log)。

**判定：PASS。** “先落盘、≤1s 上报、replay、三态”四项均有独立复现。

### 3.3 TC-FLT-02 · 取消通道的服务身份 —— **PASS**

**实现**：
- [fleet-v1.ts:519-562](../../../../governance/src/fleet-v1.ts#L519-L562)：`/cancel` 强制 `reason ∈ {MANUAL, SAFETY_POLICY}`；服务身份只能用 `SAFETY_POLICY`；`requestedBy` 只能与认证主体一致（否则 403 `CANCEL_FORBIDDEN`）；落 `task_cancel_request` + `authz_log(action=task.cancel)`；`idempotencyKey` 命中返回 `duplicated:true`。
- [index.ts:70-80](../../../../governance/src/index.ts#L70-L80)：服务身份仅来自已验证 peer certificate 指纹 → `SERVICE_PRINCIPALS` 映射，且只接受 `sec` / `flt`；请求体/请求头不能自报。
- [migration-v31-resource-tool-events.sql:30-44](../../../../governance/db/migration-v31-resource-tool-events.sql#L30-L44)：`task_cancel_request`（含 `requested_by_type/requested_by_id/reason/via`、幂等唯一索引）。
- 测试：`flt-tool-cancel.test.mjs` **5/5**。

**独立探针 A（应用层身份注入，真实 PG）**：

```text
PASS 未认证取消被拒（401，preHandler 授权）
PASS 原因只允许 MANUAL/SAFETY_POLICY（缺省/系统原因均 400）
PASS 人工取消记录 requestedBy + reason + authz_log（幂等只 1 条）
PASS 服务身份不得用 MANUAL（400）
PASS 服务身份 SAFETY_POLICY 成功，via=mTLS(service.sec)
PASS requestedBy 不能自报他人（服务冒充人类 403）
```

**独立探针 B（真实 HTTPS + mTLS + 临时测试 CA + 独立 PG，生产入口 `src/index.ts`）**：

```text
OBS  svc-sec 证书 SHA-256 指纹 = 63:2D:7A:...:8F:6F
PASS SERVICE_PRINCIPALS：服务证书取消 SAFETY_POLICY → 200，requestedBy=SERVICE，via=mTLS
PASS SERVICE_PRINCIPALS：服务身份不得用 MANUAL（400）
PASS SERVICE_PRINCIPALS：请求体不能自报人类身份（403 CANCEL_FORBIDDEN）
PASS SERVICE_PRINCIPALS：未映射证书不被当成服务身份（401）
PASS 请求头/请求体自报服务身份无效（无客户端证书 → 401 unauthorized）
```

证据：[probe-auto-flt-cancel.log](evidence-v2/probe-auto-flt-cancel.log)、[probe-mtls-service-identity.log](evidence-v2/probe-mtls-service-identity.log)。

**限定**：使用仓库内脚本同级的**测试 CA**，不是企业 CA 验收；真实企业 CA/证书生命周期 `NOT RUN`。

**判定：PASS。**

### 3.4 TC-GW-02 · 部署层强制检查（DNS rebinding / MCP）—— **PASS（代码与配置侧）**

**实现**：
- [gateway-policy.ts:289-334](../../../../governance/src/gateway-policy.ts#L289-L334)：`evaluateEgressWithDns()` — 先域名/字面量判定；域名解析全部 A/AAAA，任一私网/回环/链路本地/元数据即拒绝（混合也拒绝）；解析失败/空结果拒绝；返回 `resolvedIps` + `pinnedIp`。
- [gateway.ts:124-178](../../../../governance/src/gateway.ts#L124-L178)：`/gateway/egress/check` 接 DNS 二次校验；允许/拒绝均写 `authz_log`，审计失败 fail-closed 503。
- [mcp-gateway-guard.js](../../../../bundles/permission-pep/mcp-gateway-guard.js)：`mcp__<server>__<tool>` 强制 POST `/gateway/mcp/check`；不可达/超时/非 2xx/`allowed!==true` 一律 deny。
- [permission-pep/index.js:108-118](../../../../bundles/permission-pep/index.js#L108-L118)：在 `tools/pre-execute` 安装 hook（默认强制，`enforce:false` 才关闭）。
- [deploy/egress-proxy/](../../../../deploy/egress-proxy/)：Squid 白名单 + 防火墙说明；[README-gateway-policy.md](../../../../deploy/README-gateway-policy.md) 明确 PROPOSED/NOT RUN。
- 测试：`gateway-policy.test.mjs` **7/7**、`gateway-enforcement.test.mjs` **12/12**、`mcp-gateway-guard.test.mjs` **7/7**。

**独立探针**（23/23 PASS）：

```text
PASS 域名解析到公网 IP → allow + pinnedIp
PASS 域名解析到云元数据 IP → EGRESS_DNS_PRIVATE_IP_DENIED
PASS 混合公网/私网结果 → fail-closed 拒绝
PASS 解析结果为 IPv4-mapped 私网 IPv6 → 拒绝
PASS DNS 解析失败 / 空结果 → fail-closed 拒绝
PASS 字面量私网/元数据地址不触发 DNS，直接拒绝
PASS 公网字面量：不解析 DNS，pinnedIp 即字面量
PASS 模拟 DNS rebinding：首次公网、二次私网 → 二次被拒且首次必须 pin 公网 IP
PASS MCP 名称解析与非 MCP 直通（不触发网络）
PASS MCP 允许：POST /gateway/mcp/check（含 token/server/tool/session）后放行
PASS MCP 网关拒绝 / 不可达 / 未配置 URL → 一律 deny（fail-closed）
PASS PEP 默认安装 tools/pre-execute；非 MCP 不触发网关；enforce:false 不安装
```

证据：[probe-gw-events.log](evidence-v2/probe-gw-events.log)。

**明确边界（NOT RUN）**：
- 真实 Squid/防火墙部署与“节点直连未授权域名失败”未实测（配置为 PROPOSED）；
- 真实 DNS rebinding 攻击、代理是否正确连接 `pinnedIp` 未实测；
- 真实 DSH MCP 客户端端到端未实测（PEP hook 单测通过）。
- 因此 TC-GW-02 的**部署层网络强制**不能标记为已验证，只能标记“代码/配置已就绪 + 待部署环境验收”。

**判定：PASS（代码与配置侧）；部署层网络强制 NOT RUN。**

---

## 4. #2 / #6 / #7 修复复验

### 4.1 #2 `sensitiveContextActive` → `sensitiveContextTasks` —— **PASS**

- 全仓 grep `sensitiveContextActive`：**0 命中**；
- [node-agent.mjs:140](../../../../node-agent/node-agent.mjs#L140) `const sensitiveContextTasks = new Set()`；
- 生命周期完整：[L695](../../../../node-agent/node-agent.mjs#L695) `add`（上下文投递解密后）、[L325](../../../../node-agent/node-agent.mjs#L325) `has`（stderr 抑制判断）、[L735](../../../../node-agent/node-agent.mjs#L735) `delete`（`finally` 清理，与 `activeControllers`/stop-flag 同批释放）。
- 证据：[isolation-checks.log](evidence-v2/isolation-checks.log)。

**判定：PASS。**

### 4.2 #6 fake DSH 隔离复跑 —— **PASS（4/4）**

**方法**：复制 `node-agent.mjs` + 4 个本地依赖 + `test/process-tree.test.mjs` 到 `.tmp/qa-final-v2/isolated-node-agent`（**无 `config.env`**）；PATH 仅保留 `C:\Program Files\nodejs;C:\Windows\System32;C:\Windows;...`，`Get-Command dsh` 为空、`cmd.exe` 存在。

```text
✔ 并发上限按 300MB/任务与节点硬上限 16 计算
✔ SP2 超宽限未退出时升级 SP3；grace 内退出不 kill
✔ 进程树 kill 无子进程残留（Windows taskkill / POSIX ps）
✔ 两个 taskKey 对应两个不同 DSH 进程（CI 可用 fake SDK） (259ms)
ℹ tests 4 / pass 4 / fail 0 / skipped 0
```

`NODE_DEBUG=child_process` 证明实际 spawn 的是 fake launcher（此前 P1-6 的真实 dsh 泄漏已修复）：

```text
args: [ 'C:\\WINDOWS\\system32\\cmd.exe', '/d', '/s', '/c',
        '""C:\\ProgramData\\dsh-fake-Gf6NMe\\fake-dsh.cmd" --profile sdk"' ]
```

**根因修复确认**：[node-agent.mjs:42](../../../../node-agent/node-agent.mjs#L42) `resolveDshCli = (env) => env.DSH_CLI ?? 'dsh'`，[L317](../../../../node-agent/node-agent.mjs#L317) 在**每次 spawn 时**解析（不再于 import 时固化）。

**判定：PASS。**

### 4.3 #7 `fleet-v1.ts` WHITELIST / 授权正则 —— **PASS**

```text
L13 const WHITELIST = [
L16   'cancelTask',
L70 } else if (/^\/api\/v1\/task-runs\/[^/]+\/(dispatch|start|complete|fail|cancel|cancelled|archive)$/.test(path)) {
```

- WHITELIST 无 `pauseTask` / `resumeTask`，保留 `cancelTask`；
- 授权正则无 `pause|paused|resume`；
- L72 节点专用动作列表 `['start','complete','fail','cancelled']` 无 `paused`；
- `/pause`、`/paused` 路由固定 409 `PAUSE_NOT_SUPPORTED`（探针确认，且未认证也拒绝）。

**判定：PASS。**

**遗留观察（P3，不阻断）**：`/resume` 路由仍注册但已从授权正则移除，`TASKRUN_TRANSITIONS.RESUMING = []` 使其无法改变任何状态；探针显示未认证调用可区分“存在/不存在”（409 vs 404），构成低价值 ID 枚举 oracle。建议后续删除该路由或恢复仅认证访问。

---

## 5. 全量门禁与隔离检查

### 5.1 全量

| 门禁 | 结果 |
|---|---|
| governance 全量 | **118 / 118 pass**，0 fail / 0 skipped（57.1s） |
| node-agent 全量 | **51 / 51 pass**，0 fail / 0 skipped（1.8s） |
| `tsc --noEmit` | **exit 0** |

### 5.2 隔离检查

| 检查项 | 结果 | 证据 |
|---|---|---|
| `bundles/permission-pep/index.js`：SP1 与 SEC-01 是否混入无关业务 | **PASS（需登记同批提交）**：全部 hunk 可归属 SP1（stop flag）、SEC-01（forbidden trigger + `visibleTools`）、GW-02（MCP hook）、P1-4（`visibleTools`/`effectiveDeny`）；未发现无关业务改动。三种策略以独立 `policy` 名（`sp1StopFlag`/`forbiddenTrigger`/`mcpGateway`）与独立注释区分，行为已分别探针验证 | [isolation-checks.log](evidence-v2/isolation-checks.log) |
| `bundles/permission-pep/cordis.patch.yml` `guardWrites` | **PASS**：`guardWrites: true`（且新增 `mcpGateway.enforce: true`）；`preset-pmc-planning` 同为 `true` | 同上 |
| `governance/src/fleet-v1.ts` 是否混入无关模块 | **PASS**：import 仅 tls/compiler/context-service/context-delivery/fleet-auth/task-run-state/result-delivery-pdp；grep 无 `gateway-policy|automation/|flt-tool-events|sec-resource|task-run-review|mcp-gateway|dispatchKey|market_trigger` | [isolation-checks-2.log](evidence-v2/isolation-checks-2.log) |
| `sensitiveContextActive` 残留 | **PASS**：0 命中 | [isolation-checks.log](evidence-v2/isolation-checks.log) |
| FLT 事件表 append-only | **PASS**：`flt-tool-events.ts` 无 UPDATE/DELETE/DROP/ALTER | [isolation-checks-2.log](evidence-v2/isolation-checks-2.log) |
| AUTO 不写 FLT 池 / 不建第二套 outbox | **PASS**：只用 `enqueueOutbox`；无 `flt_*` 写 | 同上 |
| `mcp-gateway-guard.js` 打包发布 | **PASS**：`package.json` `files` 已包含 | 同上 |

**判定：隔离检查 PASS。** 唯一需在提交说明登记的是 `permission-pep/index.js` 同时承载 SP1/SEC-01/GW-02 三任务改动，且 guard 改为“无条件安装 + `guardWrites` 仅控写门禁”这一语义变更（`cordis.patch.yml` 为 `true`，无写门禁回归）。

---

## 6. 关键文件快照

| 文件 | mtime |
|---|---|
| `governance/src/automation/dispatch.ts` | 2026-11-13 12:46:37 |
| `governance/src/flt-tool-events.ts` | 2026-11-13 12:45:27 |
| `governance/src/fleet-v1.ts` | 2026-11-13 12:46:09 |
| `governance/src/gateway-policy.ts` | 2026-11-13 12:45:11 |
| `governance/db/migration-v31-automation-dispatch.sql` | 2026-11-13 12:42:00 |
| `governance/db/migration-v31-resource-tool-events.sql` | 2026-11-13 12:43:57 |
| `node-agent/tool-events.mjs` | 2026-11-13 12:54:48 |
| `node-agent/node-agent.mjs` | 2026-11-13 12:51:56 |
| `bundles/permission-pep/index.js` | 2026-11-13 12:43:06 |
| `bundles/permission-pep/mcp-gateway-guard.js` | 2026-11-13 12:40:46 |
| `bundles/permission-pep/cordis.patch.yml` | 2026-11-13 12:46:04 |

均早于本轮首次执行（12:57:54），测试/探针期间未发生变化。

---

## 7. 遗留问题与 NOT RUN（诚实边界）

### 7.1 非阻断问题

| 级别 | 问题 | 证据 | 建议 |
|---|---|---|---|
| P2（集成缺口，已在完成报告声明 NOT RUN） | **FLT→AUTO 的 tool_state 未自动接线**：`deriveToolState` 输出 `COMPLETED/FAILED`，而派发表需要 `INVOKED`；仓库内无事件入库后自动调用 `/tool-state` 的代码。AUTO 的重试分类目前依赖人工/外部调用 `/tool-state` | grep 全仓：`setToolState` 仅由路由调用；[TC-AUTO-01-completion.md:41](../../../../governance/TC-AUTO-01-completion.md#L41) 已列 NOT RUN | 后续卡（或 TC-AUTO-01 追加项）补 FLT 事件 → 派发 `tool_state` 映射（`INVOKED`/`INVOKED_RESULT_UNKNOWN`）并加集成测试 |
| P3 | **AUTO 变更端点未按 tenant 过滤**：`GET /dispatches` 按 `tenant_id` 过滤，但 `/dispatch`、`/retry`、`/replay`、`/tool-state`、`/ttl-sweep` 仅做角色校验，不校验 dispatch 记录归属；`sweepQueueTtl` 会扫描全部租户 QUEUED 行 | [dispatch.ts:144-195](../../../../governance/src/automation/dispatch.ts#L144-L195)、[L240-315](../../../../governance/src/automation/dispatch.ts#L240-L315) | 若 `automation-operator` 为平台级角色则属预期，需在契约明确；否则按 `tenantOf(req)` 增加租户谓词 |
| P3 | `/resume` 未认证可达（无状态变更，但存在 404/409 枚举） | [fleet-v1.ts:505](../../../../governance/src/fleet-v1.ts#L505)；探针 OBS | 删除路由或恢复授权匹配 |
| P3 | `git diff --check`：`docs/architecture/企业Agent平台详细方案设计-v3.1.md:1962` EOF 空行（既有，非本轮改动） | 本文记录 | 由文档所有者清理 |
| 备注 | `permission-pep` 的 guard 改为无条件安装；`guardWrites:false` 时写操作仍放行、SP1/SEC-01 仍生效。当前 bundle 配置为 `true`，无回归 | [index.js:68-106](../../../../bundles/permission-pep/index.js#L68-L106) | 提交说明/SEC 变更记录显式登记该语义变更 |

### 7.2 NOT RUN

1. **TC-GW-02 部署层网络强制**：真实 Squid/防火墙/nftables 部署、“节点直连未授权域名失败”、“绕过检查直接调用 MCP 工具失败”均未在真实网络执行。
2. **真实 DNS rebinding 攻击 / 代理 `pinnedIp` 连接行为**：仅函数级 DNS 二次校验与审计验证。
3. **真实 DSH MCP 客户端端到端**：PEP hook 单测与 mock fetch 通过，未接真实 MCP 客户端。
4. **真实企业 CA mTLS**：仅临时测试 CA（与仓库 `scripts/mtls-live-check.mjs` 同级的隔离 CA）。
5. **Linux/POSIX 进程树 kill 分支**：本机 Windows，仅代码级检查（`ps -eo pid=,ppid=` + SIGKILL）。
6. **真实 Docker build/run**：未执行（本轮不涉及镜像验收）。
7. **AUTO 真实触发器/订阅审批链、自动重试 worker 定时驱动、E2 全链路、压测**：未执行。
8. **真实 DSH 端到端 per-session stop flag**：仅在 PEP 单元/探针层验证停止标志文件 → 拒绝调用。

> 以上各项均不影响本轮“四卡代码实现 + 全量/隔离门禁”的结论，但不得在提交说明或验收记录中写成已验证。

---

## 8. 提交完整性要求（合入前）

1. **未跟踪依赖必须同批提交**（否则 `tsc`/启动失败）：
   - `governance/src/automation/`（`dispatch.ts`）、`governance/src/flt-tool-events.ts`、`governance/src/gateway-policy.ts`、`governance/src/task-run-state.ts`、`governance/src/result-delivery-pdp.ts`；
   - `governance/db/migration-v31-automation-dispatch.sql`、`migration-v31-resource-tool-events.sql`（**已在** `migrations.mjs` 列表中，顺序为最后两项）；
   - `node-agent/tool-events.mjs`、`node-agent/test/*`（`tool-events`/`process-tree`/`mcp-gateway-guard`/`cancellation`/`pep-stop-flag`/`dsh-trigger-guard`）、`governance/test/*`（四卡测试）；
   - `bundles/permission-pep/mcp-gateway-guard.js`、`deploy/egress-proxy/`、`deploy/README-gateway-policy.md`、`deploy/gateway-policy.example.json`。
2. **不要混入并行任务文件**：`migration-v31-skill-manifest.sql`、`migration-v31-sec-resource-revocation.sql`、`migration-v31-review-hold.sql` 等若属其他任务，按其自身批次提交（`migrations.mjs` 已按依赖顺序统一登记，需 Owner 确认批次）。
3. **提交说明登记**：`permission-pep/index.js` 同时承载 SP1/SEC-01/GW-02；guard 无条件安装语义变更；TC-GW-02 网络强制仍 NOT RUN。
4. 提交前再跑一次：`governance` 全量、`node-agent` 全量、`tsc --noEmit`（命令见 §2）。

---

## 9. 证据索引

| 证据 | 内容 |
|---|---|
| [governance-full-tests.log](evidence-v2/governance-full-tests.log) | governance 全量 118 tests / 118 pass / 0 skipped |
| [node-agent-full-tests.log](evidence-v2/node-agent-full-tests.log) | node-agent 全量 51 / 51 pass / 0 skipped |
| [tsc-noemit.log](evidence-v2/tsc-noemit.log) | `tsc --noEmit` exit 0 |
| [governance-scoped-cards.log](evidence-v2/governance-scoped-cards.log) | 四卡治理侧 scoped：8/8、5/5、7/7、12/12 |
| [node-agent-scoped-cards.log](evidence-v2/node-agent-scoped-cards.log) | 四卡节点侧 scoped：6/6、7/7、4/4 |
| [process-tree-isolated.log](evidence-v2/process-tree-isolated.log) | 无 config.env / PATH 无 dsh 环境下 `process-tree.test.mjs` 4/4 |
| [process-tree-isolated-spawn-trace.log](evidence-v2/process-tree-isolated-spawn-trace.log) | NODE_DEBUG 证明实际 spawn `fake-dsh.cmd` |
| [probe-auto-flt-cancel.log](evidence-v2/probe-auto-flt-cancel.log) | 独立探针：AUTO 8 项 + FLT-02 6 项 = 14/14 |
| [probe-gw-events.log](evidence-v2/probe-gw-events.log) | 独立探针：GW DNS/MCP + PEP 接线 + FLT 三态/WAL/重放 = 23/23 |
| [probe-mtls-service-identity.log](evidence-v2/probe-mtls-service-identity.log) | 真实 HTTPS/mTLS + SERVICE_PRINCIPALS 测试 CA 5/5 |
| [isolation-checks.log](evidence-v2/isolation-checks.log) | sensitiveContext / cordis.patch / fleet imports / PEP 归属 |
| [isolation-checks-2.log](evidence-v2/isolation-checks-2.log) | WHITELIST / append-only / outbox / SERVICE_PRINCIPALS 静态 |

---

**QA 声明**：本报告记录的结果均由本轮实际命令/探针产生；未执行项已标 `NOT RUN`。未修改生产代码、Migration、Task Order，未 commit/push，未伪造通过。
