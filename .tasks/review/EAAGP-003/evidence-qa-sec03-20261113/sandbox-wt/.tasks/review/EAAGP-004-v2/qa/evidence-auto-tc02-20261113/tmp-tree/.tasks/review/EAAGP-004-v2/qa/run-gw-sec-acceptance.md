# EAAGP-004-v2 · RUN / GW / SEC 独立 QA 验收报告

- 验收范围：TC-RUN-04、TC-RUN-09、TC-GW-01、TC-SEC-01、TC-SEC-02
- QA 角色：独立 QA（只读验收）
- 验收时间：2026-11-13 11:06–11:24（Asia/Shanghai）
- 运行环境：Windows 11 / `C:\Program Files\nodejs\node.exe` v24.19.0（**未使用 PATH 上的微信旧 node**）
- 代码基线：`feat/eaagp001-ontology-skill` @ `b65b7849e44a5987822241bf86b5e9efe07c8a08`，工作树含未提交改动
- 验收方式：只读代码 + 独立复跑测试 + 独立 HTTP/函数探针 + SQL/进程行为验证；未修改任何生产代码 / Migration / Task Order，未 commit/push。

> **快照警告（重要）**：QA 期间工作树被并行 Agent 持续修改：`governance/src/fleet-v1.ts` 11:15:38、`governance/src/task-run-state.ts` 11:17:14、`governance/test/task-run-review.test.mjs` 11:23:11、`node-agent/node-agent.mjs` 11:15:54。本报告结论基于 **2026-11-13 11:24 的只读快照**；合入前必须重新复跑。全量治理测试在 11:19 快照为 **88/96**，8 个失败全部来自并行新增的 TC-RUN-03 测试（不在本验收卡范围），但说明当前工作树**不是绿色状态**。

---

## 1. 总体结论

**FAIL —— 不可按当前工作树合入。**

| 模块 | 总体判定 | 摘要 |
|---|---|---|
| RUN（TC-RUN-04） | **PASS（TaskRun 范围）** | `/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED` 已独立复现；TaskRun 状态表已无 PAUSED；`pauseTask` 报错已改。**遗留：legacy `/tasks/:id/pause` 仍可发起暂停**（见 P2-1）。 |
| RUN（TC-RUN-09） | **FAIL（验收测试/隔离不足）** | 取消链、并行调度、并发上限代码已存在；但 `pollCancellations` / `requestTaskCancel` 无测试，并行启动无测试，CI 会跳过关键进程测试；且 `activeControllers` 在 `/start` 失败时泄漏（见 P1-6、P2-2、P2-3）。 |
| GW（TC-GW-01） | **FAIL** | 域名/MCP 默认拒绝与审计 fail-closed 测试 13/13 通过；但 **IPv4-mapped IPv6 私网/元数据地址可绕过 SSRF 防护**（P1-1），**Docker 运行镜像缺少 `config/dsh-version.lock`，网关启动即失败**（P1-2），GW 证据文件与实现不一致（P2-6）。 |
| SEC（TC-SEC-01） | **FAIL（部分通过）** | `dshSecurityPatch` 禁用 schedule/tool-schedule、PEP 拒绝三类工具均通过；但 **`visibleTools` 仍暴露 schedule/tool-schedule/webhook**（P1-4），升级断言未读取实际安装包插件清单（P2-4）。 |
| SEC（TC-SEC-02） | **FAIL（核心流程通过，TTL 语义失败）** | 双人复核、SOD（应用层 + DB 约束）、R-05 202、事件号均通过 7/7；但 **过期审批返回 410 后状态未持久化为 EXPIRED（事务回滚）**（P1-3），另有 CANCELLED/批准后级联/`expectedRevision` 未实现（P2-5）。 |
| 隔离检查 | **FAIL** | `permission-pep/index.js` 混入 `guardWrites` 重构与错误的 `agent/status` 注释；`cordis.patch.yml` 把 `guardWrites` 改为 `false`；`fleet-v1.ts` 混入 TC-RUN-03 改动并依赖未跟踪文件。 |
| Commit 状态 | **符合“未 commit”要求** | 所有范围内改动均未提交、无 staged；HEAD 仍为 `b65b784`。但工作树同时包含大量并行任务改动，隔离不干净。 |

**可合入性：否。** 至少需闭环 P1-1～P1-6，并完成隔离拆分与全量复跑后再提交 QA 复验。

### 1.1 卡级判定（速览）

| 卡 | 判定 | 关键原因 |
|---|---|---|
| TC-RUN-04（TaskRun / fleet-v1） | **PASS** | `/pause`、`/paused` 409 已独立复现；状态表无 PAUSED；`pauseTask` 明确报错 |
| TC-RUN-04（“任何入口”） | **FAIL** | legacy `/tasks/:id/pause` 仍可暂停（P2-1） |
| TC-RUN-09 | **FAIL** | 取消链/并行代码存在，但取消处理入口无测试、关键进程测试 CI skip、controller 泄漏（P1-6/P2-2/P2-3） |
| TC-GW-01 | **FAIL** | SSRF IPv4-mapped 绕过（P1-1）、Docker 运行镜像缺 lock（P1-2）、证据与实现不一致（P2-6） |
| TC-SEC-01 | **FAIL** | 禁用与 PEP 拒绝 PASS；`visibleTools` 仍暴露（P1-4）、升级断言未读安装清单（P2-4） |
| TC-SEC-02 | **FAIL** | 双人复核/SOD/R-05 202 PASS；TTL EXPIRED 不持久化（P1-3）、CANCELLED/级联/expectedRevision 未实现（P2-5） |
| 隔离（permission-pep） | **FAIL** | 混入 `agent/status` 错误注释与 `guardWrites:false`（P1-5） |
| Commit 状态 | **PASS（符合未提交预期）** | 无 staged、HEAD 未变；但工作树混有并行任务，隔离不干净 |

---

## 2. 独立复跑结果（实际命令 + 输出）

### 2.1 汇总

| # | 命令（实际执行） | 结果 | 输出摘要 / 证据 |
|---|---|---|---|
| 1 | `cd node-agent; & 'C:\Program Files\nodejs\node.exe' --test test/*.test.mjs` | **PASS** | `tests 33 / pass 33 / fail 0`，duration 7679ms；[node-agent-tests-final.log](evidence/node-agent-tests-final.log) |
| 2 | `cd governance; & 'C:\Program Files\nodejs\node.exe' --import tsx --test test/gateway-policy.test.mjs test/gateway-enforcement.test.mjs test/dsh-version-lock.test.mjs test/sec-resource-revocation.test.mjs test/dsh-sdk-adapter.test.mjs` | **PASS** | `tests 29 / pass 29 / fail 0`，duration 47146ms（gateway-policy 6 + gateway-enforcement 7 + dsh-version 5 + sec 7 + adapter 4）；[governance-scoped-tests-final.log](evidence/governance-scoped-tests-final.log) |
| 3 | `cd governance; & 'C:\Program Files\nodejs\node.exe' --import tsx --test test/*.test.mjs` | **FAIL（工作树不绿）** | `tests 96 / pass 88 / fail 8`；8 个失败全部在 `test/task-run-review.test.mjs`（TC-RUN-03，并行新增/仍在修改，不在本卡范围）；[governance-full-tests-final.log](evidence/governance-full-tests-final.log) |
| 4 | `cd governance; node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS** | exit 0；[tsc-noemit.log](evidence/tsc-noemit.log) |
| 5 | `node --check node-agent/node-agent.mjs`、`node --check bundles/permission-pep/index.js`、`node --check governance/scripts/assert-dsh-version.mjs` | **PASS** | 全部 exit 0 |
| 6 | `python .tasks/review/check-design-document-links.py` | **PASS** | 首次 `checkedLinks=2098 broken=0`；含本报告后 `checkedLinks=2200 broken=0`；[link-check.log](evidence/link-check.log) |
| 7 | `cd governance; node --import tsx scripts/assert-dsh-version.mjs`（无/匹配/不匹配三组） | **PASS（符合预期）** | lock=`0.2.2-rc.1`；无 env exit 0；`DSH_VERSION=0.2.2-rc.1` PASS exit 0；`0.2.1-rc.3` FAIL exit 1；[dsh-version-assert.log](evidence/dsh-version-assert.log) |
| 8 | `dsh.cmd --version` | **PASS** | 本机实际 DSH = **0.2.2-rc.1**，与 lock 一致 |
| 9 | `git diff --check` | **FAIL（轻微）** | 2 个本范围新空白行 + 1 个既有文档：`governance/.env.example:45`、`governance/src/gateway.ts:262`；[git-diff-check.log](evidence/git-diff-check.log) |

> 说明：`node-agent` 测试在 Windows 本机跑到了真实 DSH 进程（两个 taskKey 不同 PID）；但两项关键测试在 **CI（ubuntu-latest）会被 skip**（见 P2-3）。

### 2.2 独立探针（除测试外）

| 探针 | 结果 | 证据 |
|---|---|---|
| 直接注入 `POST /api/v1/task-runs/run.x/pause` 与 `/paused`（`AUTH_DISABLED=true`，fake pool） | 两条均 **409** `{"error":{"code":"PAUSE_NOT_SUPPORTED",...}}` | [pause-409.log](evidence/pause-409.log) |
| `gateway-policy` 私网/回环/元数据判定（`egress.default=allow`，验证 `allowPrivateNetwork:false` 是否强制拒绝） | `::ffff:7f00:1` / `::ffff:ac10:1` / `::ffff:a00:1` / `::ffff:a9fe:a9fe` 均 `private=false`，**allowed=true**；字面量 `::1`、`127.0.0.1`、整型/十六进制 IPv4 能被拒 | [ssrf-probe.log](evidence/ssrf-probe.log) |
| PEP 激活后 `visibleTools` 是否仍含禁止触发器（mock schemas 含 4 个工具） | `visibleTools=["read","schedule","tool-schedule","webhook"]`，`forbiddenStillVisible=true` | [visible-tools-probe.log](evidence/visible-tools-probe.log) |
| 用编译后的 `dist/dsh-version-policy.js` 模拟 Docker 运行镜像（只有 `dist/`，无 `config/`） | `ERROR DSH_VERSION_LOCK_UNREADABLE:.../config/dsh-version.lock:ENOENT` | [docker-lock-sim.log](evidence/docker-lock-sim.log) |
| 过期吊销请求：`expires_at` 置为过去后调用 `decideResourceRevocation` | 返回 410 `REVOCATION_REQUEST_EXPIRED`；随后查询 **status 仍为 `REQUESTED`**（不是 `EXPIRED`） | [sec-expired-probe.log](evidence/sec-expired-probe.log) |

---

## 3. RUN 逐项验收

### 3.1 TC-RUN-04 去掉暂停

| 子项 | 结论 | 证据 / 说明 |
|---|---|---|
| `/api/v1/task-runs/:id/pause` → 409 `PAUSE_NOT_SUPPORTED` | **PASS** | [fleet-v1.ts:505](../../../../governance/src/fleet-v1.ts#L505)；独立注入复现见 [pause-409.log](evidence/pause-409.log) |
| `/api/v1/task-runs/:id/paused` → 409 `PAUSE_NOT_SUPPORTED` | **PASS** | [fleet-v1.ts:506](../../../../governance/src/fleet-v1.ts#L506)；同上 |
| TaskRun 状态表去 PAUSED | **PASS** | 当前状态表已抽到 [task-run-state.ts](../../../../governance/src/task-run-state.ts)，表中无 `PAUSED`/`PAUSE_REQUESTED`；`fleet-v1.ts` 引用该表（[fleet-v1.ts:463](../../../../governance/src/fleet-v1.ts#L463)） |
| `pauseTask` 明确“不支持暂停” | **PASS** | [dsh-sdk-adapter.ts:318-319](../../../../governance/src/dsh-sdk-adapter.ts#L318-L319)；`dsh-sdk-adapter.test.mjs` 4/4 通过 |
| “任何入口都不能发起暂停” | **FAIL（范围判定）** | legacy `governance/src/tasks.ts` 仍注册 `POST /tasks/:id/pause`，并把 `task.status` 置为 `paused`（[tasks.ts:9](../../../../governance/src/tasks.ts#L9)、[tasks.ts:37-43](../../../../governance/src/tasks.ts#L37-L43)、[tasks.ts:62-66](../../../../governance/src/tasks.ts#L62-L66)）；`schema.sql` 的 `task.status` 注释也仍含 `paused`（[schema.sql:167](../../../../governance/db/schema.sql#L167)）。若 legacy `task` 模块明确不属于 TaskRun，请 Task Order/Manager 书面划线；否则不能声称“任何入口”。 |

**TC-RUN-04 判定：TaskRun/fleet-v1 范围 PASS；全平台“任何入口”不成立（P2-1）。**

### 3.2 TC-RUN-09 取消链路 / 并行 / 测试

| 子项 | 结论 | 证据 / 说明 |
|---|---|---|
| SP1 停止标志函数 + 目录隔离 | **PASS（代码）** | `STOP_FLAG_DIR`、`stopFlagPath`、`setTaskStopFlag`、`clearTaskStopFlag`（[node-agent.mjs:43-52](../../../../node-agent/node-agent.mjs#L43-L52)）；与 PEP 的 `[^A-Za-z0-9._-]` 清洗规则一致（[index.js:41-45](../../../../bundles/permission-pep/index.js#L41-L45)） |
| SP1 由取消请求触发（`pollCancellations` → `requestTaskCancel`） | **PASS（代码）** | [node-agent.mjs:603-641](../../../../node-agent/node-agent.mjs#L603-L641)；轮询 `GET /task-runs?...&status=CANCEL_REQUESTED`，设置标志，10s 后 SP2 |
| SP2→SP3（shutdown → grace → taskkill 整树） | **PASS（代码 + 单测）** | `terminateClient`（[node-agent.mjs:277-290](../../../../node-agent/node-agent.mjs#L277-L290)）；`process-tree.test.mjs` 用 stub 验证超宽限调用 kill |
| Windows 整树 kill | **PASS（本机）** | `killProcessTree` 用 `taskkill /T /F`（[node-agent.mjs:60-82](../../../../node-agent/node-agent.mjs#L60-L82)）；`process-tree.test.mjs` Windows 用例本机通过（1629ms） |
| 每任务独立 DSH 进程 | **PASS（本机）** | `rpcClients` 按 taskId（[node-agent.mjs:280-283](../../../../node-agent/node-agent.mjs#L280-L283)）；本机真实 DSH 两 taskKey 不同 PID 测试通过（5754ms） |
| 并行执行 + 并发上限 | **PASS（代码）/ PARTIAL（测试）** | `startTask` 不 await、按 `runningTasks.size` 限流（[node-agent.mjs:723-733](../../../../node-agent/node-agent.mjs#L723-L733)）；`computeTaskConcurrency` 纯函数 4 个断言通过；**没有“两个任务确实并行且不超过上限”的测试** |
| 取消链测试（`pollCancellations` / `requestTaskCancel`） | **FAIL（未测试）** | 全仓库 `node-agent/test/*.mjs` 无任何调用/覆盖；现有测试只覆盖停止标志、纯函数、stub/树 kill。TC-RUN-09 的核心“取消处理入口”没有验收测试 |
| CI 可执行性 | **FAIL** | `process-tree.test.mjs` 的 Windows 树测试 `skip: process.platform !== 'win32'`；两个 taskKey 的 DSH 测试依赖硬编码 `C:\Users\刘国良\.local\bin\dsh.cmd`，CI（ubuntu）必 skip（[process-tree.test.mjs:35](../../../../node-agent/test/process-tree.test.mjs#L35)、[process-tree.test.mjs:48](../../../../node-agent/test/process-tree.test.mjs#L48)） |
| `activeControllers` 清理 | **FAIL（P2）** | `activeControllers.set` 与 `clearTaskStopFlag` 在 [node-agent.mjs:645-647](../../../../node-agent/node-agent.mjs#L645-L647)，但 `/start` 的 `await` 在 `try/finally` 之外；若 `/start` 失败，`finally` 不会执行，controller 永久泄漏（`finally` 在 L693-698 才 delete） |

**TC-RUN-09 判定：代码主体已实现；验收测试与 CI 证据不足，P1-6/P2-2/P2-3 未闭环。**

### 3.3 PEP 停止标志

| 子项 | 结论 | 证据 |
|---|---|---|
| 每次工具调用前检查 `<sessionId>.stop`，存在则拒绝 | **PASS（单测）** | `process-tree` 同级的 [pep-stop-flag.test.mjs](../../../../node-agent/test/pep-stop-flag.test.mjs) 通过；PEP `guard` 见 [index.js:58-73](../../../../bundles/permission-pep/index.js#L58-L73) |
| 在途调用不被取消 | **PASS（语义）/ 未实测“在途”** | 代码只对后续调用返回 reason；测试名称写“allows in-flight completion”，但测试本身没有启动在途调用，只验证“无标志时 read 放行、有标志时 read 拒绝” |
| 真实 DSH 的 sessionId 与节点 taskId 一致 | **NOT RUN** | 节点用 `session/prompt { sessionId: task.id }`；PEP 用 `execution.agent.session.id`。T-4 实验用的是**全局 flag**，未验证 per-session 路径（见 [T-4 脚本](../decisions/evidence-2026-11-13/scripts/t4-stopflag.mjs) 与 [实验插件](../decisions/evidence-2026-11-13/scripts/stopflag-plugin/index.js)） |

---

## 4. GW（TC-GW-01）逐项验收

| 子项 | 结论 | 证据 / 说明 |
|---|---|---|
| 未授权域名拒绝 + 审计 | **PASS** | `gateway-policy.test.mjs` 6/6、`gateway-enforcement.test.mjs` 7/7；允许/拒绝均写 `authz_log` |
| MCP 未授权工具拒绝 + 审计 | **PASS** | 同上；支持 `server:tool` 与 `mcp__server__tool` |
| deny 优先、默认拒绝 | **PASS** | [gateway-policy.ts:188-210](../../../../governance/src/gateway-policy.ts#L188-L210)、[gateway-policy.ts:223-254](../../../../governance/src/gateway-policy.ts#L223-L254) |
| 审计写入失败 → 503 fail-closed | **PASS** | [gateway.ts:40-54](../../../../governance/src/gateway.ts#L40-L54)；测试覆盖 egress/MCP/version 三路径 |
| 私网/回环/云元数据强制拒绝 | **FAIL（P1）** | `normalizeHost` 对 `[::ffff:127.0.0.1]` 返回 WHATWG 规范化的 `::ffff:7f00:1`，而 `PRIVATE_HOST_PATTERNS` 只匹配字面 `::ffff:127.*` 等（[gateway-policy.ts:56-72](../../../../governance/src/gateway-policy.ts#L56-L72)、[gateway-policy.ts:170-172](../../../../governance/src/gateway-policy.ts#L170-L172)）。探针证明 `::ffff:ac10:1`、`::ffff:a00:1`、`::ffff:a9fe:a9fe` 均 `private=false`；在 `egress.default=allow`（或宽 allow 规则）下会被放行。证据：[ssrf-probe.log](evidence/ssrf-probe.log) |
| 策略文件加载 | **PARTIAL** | `loadGatewayPolicy` 支持 `GATEWAY_POLICY_FILE` 且解析失败抛错（fail-closed），但没有针对文件加载/非法文件的测试；env 列表加载有测试 |
| DSH 版本锁定（EXACT_LOCK） | **PASS** | lock=`0.2.2-rc.1`；5/5 测试 + 脚本三组断言 + 本机 `dsh --version` 一致；[dsh-version-assert.log](evidence/dsh-version-assert.log) |
| 版本锁定单一来源 | **PASS（代码）/ 文档不一致** | 代码/测试以 `governance/config/dsh-version.lock` 为准；但 [TC-GW-01-evidence.md](../gw/TC-GW-01-evidence.md) 仍写 `0.2.1-rc.3`，[deploy/README-gateway-policy.md:108](../../../../deploy/README-gateway-policy.md#L108) 也仍写旧锁；`governance/.env.example:44` 注释仍写 `0.2.1-rc.3` |
| Docker 运行镜像包含 lock | **FAIL（P1）** | 构建阶段 `COPY config ./config`（[Dockerfile:7](../../../../governance/Dockerfile#L7)），但最终运行阶段只 `COPY --from=build /app/dist ./dist` 与 `public`（[Dockerfile:12-16](../../../../governance/Dockerfile#L12-L16)），**没有 `COPY config`**。`dsh-version-policy.ts` 在 `registerGateway` 启动时加载 `../config/dsh-version.lock`（[gateway.ts:66-68](../../../../governance/src/gateway.ts#L66-L68)、[dsh-version-policy.ts:31-32](../../../../governance/src/dsh-version-policy.ts#L31-L32)），因此默认镜像启动即抛 `DSH_VERSION_LOCK_UNREADABLE`；模拟证据见 [docker-lock-sim.log](evidence/docker-lock-sim.log)。**GW 证据文件声称“复制 config/ 到运行镜像”与代码不符。** |
| 真实 egress proxy / 防火墙强制 | **NOT RUN** | 文档已标注；当前只是策略判定，不是网络沙箱 |
| DNS 解析后 IP 二次校验（防 rebinding） | **NOT RUN** | 文档已标注；需 TC-GW-02 |
| MCP 客户端强制接入 `/gateway/mcp/check` | **NOT RUN** | 仅提供网关端点；客户端强制属 TC-GW-02 |
| 真实 PostgreSQL 写 `authz_log` | **NOT RUN** | 路由测试用 fake pool，只验证 SQL 参数/状态码；未接真实 PG 跑审计写入 |

**TC-GW-01 判定：核心域名/MCP 策略 PASS；SSRF 私网防护、Docker 运行镜像、证据一致性 FAIL。**

---

## 5. SEC（TC-SEC-01 / TC-SEC-02）逐项验收

### 5.1 TC-SEC-01 禁用 DSH 自带触发

| 子项 | 结论 | 证据 / 说明 |
|---|---|---|
| `dshSecurityPatch` 禁用 `schedule` / `tool-schedule` | **PASS** | [node-agent.mjs:185-190](../../../../node-agent/node-agent.mjs#L185-L190)；`dsh-trigger-guard.test.mjs` 断言两行存在且 `disabled:true`；`artifact-contract.test.mjs` 已同步 5→7 行 |
| PEP 拒绝 `schedule` / `tool-schedule` / `webhook` 工具调用 | **PASS** | [index.js:22-27](../../../../bundles/permission-pep/index.js#L22-L27)、[index.js:74-82](../../../../bundles/permission-pep/index.js#L74-L82)；测试 3 个 deny 均通过 |
| 即使 `guardWrites:false` 也安装 guard | **PASS** | [index.js:56-58](../../../../bundles/permission-pep/index.js#L56-L58)；`dsh-trigger-guard.test.mjs` 以 `guardWrites:false` 验证 |
| `visibleTools` 不含三类触发器 | **FAIL（P1）** | PEP 只把禁止检查放进 `guard`，没有把三类工具加入 `restrict().deny`；`visibleTools` 仍来自完整 `tools.schemas(agent)`（[index.js:96-103](../../../../bundles/permission-pep/index.js#L96-L103)）。探针输出 `["read","schedule","tool-schedule","webhook"]`（[visible-tools-probe.log](evidence/visible-tools-probe.log)），不满足 pd-sec 14 的完成标准第 2 项“visibleTools 不含”。 |
| 升级断言读取实际 DSH 插件清单 | **FAIL（P2）** | `dsh-trigger-guard.test.mjs` 只断言**代码常量与 patch 行**，没有读取安装包/插件清单；DSH 升级若换包名或新增未列出的触发工具，CI 不会失败。pd-sec 14 要求“读取安装包插件清单，若出现且未被禁用/拒绝 → assert fail”（[14-dsh-version-lock-and-trigger-guard.md:63-66](../pd-sec/14-dsh-version-lock-and-trigger-guard.md)） |
| 版本锁定与 node-agent env 同步 | **PASS** | `config.env.example` / `resident.env.example` = `0.2.2-rc.1`；`dsh-version-lock.test.mjs` 与 `dsh-trigger-guard.test.mjs` 均断言 |
| 实际 DSH 版本 | **PASS** | 本机 `dsh --version` = `0.2.2-rc.1`，与 lock 一致 |

**TC-SEC-01 判定：禁用/PEP 兜底 PASS；可见性暴露与升级断言 FAIL。**

### 5.2 TC-SEC-02 资源吊销双人复核

| 子项 | 结论 | 证据 / 说明 |
|---|---|---|
| `sec_resource_revocation` 迁移 + 索引 + 状态约束 | **PASS** | [migration-v31-sec-resource-revocation.sql](../../../../governance/db/migration-v31-sec-resource-revocation.sql)；已加入 `migrations.mjs`；embedded PG 全量迁移跑通 |
| R-05 提交吊销 → 202 `REQUESTED`，资源状态不变，TTL 15min | **PASS** | [sec-resource-revocation.ts:349-371](../../../../governance/src/sec-resource-revocation.ts#L349-L371)；测试断言 202/`REQUESTED`/`UNCHANGED`/payloadHash/TTL |
| request 与 approve 不能同一主体（应用层） | **PASS** | [sec-resource-revocation.ts:239](../../../../governance/src/sec-resource-revocation.ts#L239)；测试 403 `SOD_VIOLATION` |
| request 与 approve 不能同一主体（DB 约束） | **PASS** | `sec_resource_revocation_sod` CHECK（migration）；测试用直接 INSERT 触发 23514 |
| break-glass 立即执行 + 事后复核 SOD | **PASS** | 202 `BREAK_GLASS_EXECUTED`；同人 post-review → 403；另一人 → `POST_REVIEWED` |
| 安全事件号 tenant+day 递增、external SOC ref | **PASS** | `nextSecurityIncidentNumber` 原子 upsert；测试 0001/0002/0004 |
| 过期请求不可审批 | **PASS（返回 410）** | 410 `REVOCATION_REQUEST_EXPIRED` |
| 过期后状态自动持久化为 `EXPIRED` | **FAIL（P1）** | 代码在事务内先 `UPDATE ... status='EXPIRED'`（[sec-resource-revocation.ts:236](../../../../governance/src/sec-resource-revocation.ts#L236)）紧接着 `throw`，catch 中 `ROLLBACK`（[sec-resource-revocation.ts:255-257](../../../../governance/src/sec-resource-revocation.ts#L255-L257)），EXPIRED 更新被回滚。独立探针：410 后查询仍为 `REQUESTED`（[sec-expired-probe.log](evidence/sec-expired-probe.log)）。P05 会长期显示“REQUESTED 已过期”，与设计 `REQUESTED → EXPIRED（自动失效）` 不符 |
| 审批通过后执行吊销/级联/REVOKED | **FAIL（超本卡但属 SEC 契约）** | 设计/契约要求 APPROVE 返回 202 并进入执行/级联/REVOKED（[s-sec-decisions.md:438-451](../architect/contract-rework/final-round/s-sec-decisions.md#L438-L451)）；当前 `decide` 仅置 `APPROVED` 并返回 200，无资源状态变更、无 cascade、无 Lease/ToolGrant 失效推送。若 TC-SEC-02 只验双人复核，可标“未实现/不属于本卡”；但**不能声称撤权链路已完成** |
| `CANCELLED`（申请人撤回） | **NOT IMPLEMENTED** | 设计状态含 REQUESTED→CANCELLED（[13-resource-revocation-and-incident-design.md:44-45](../pd-sec/13-resource-revocation-and-incident-design.md#L44-L45)）；代码/路由无 withdraw/cancel 入口 |
| `expectedRevision` 乐观并发校验 | **NOT ENFORCED** | 请求字段被保存（`expected_revision`），但未与资源当前 revision 比较，也无 409/412；设计请求含 `expectedRevision`，语义未落地 |
| P05 列表按 status/incident 过滤 | **PASS（status）/ 未测试 incident** | `listResourceRevocations` 支持 `status`/`resourceId`/`incidentId`；测试只覆盖 `status=REQUESTED` |
| P11 `SECURITY_INCIDENT` 关联链 | **PARTIAL** | 事件号存储 + 列表 `incidentId` 参数存在；没有关联链聚合端点/测试；按本卡“关联”可能足够，按 P11 设计不完整 |

**TC-SEC-02 判定：双人复核/SOD/R-05 202 PASS；TTL EXPIRED、CANCELLED、批准后级联、`expectedRevision` FAIL/未实现。**

---

## 6. 隔离检查（专项）

### 6.1 `bundles/permission-pep/index.js`（用户重点）

**结论：FAIL —— 不是“只含 stop-flag + forbidden-trigger hunk”。**

`git diff` 实际包含：

| hunk | 归属 | 判定 |
|---|---|---|
| 顶部注释 + `existsSync`/`join` import | stop-flag 支撑 | 可接受 |
| `FORBIDDEN_TRIGGER_TOOLS` / `isForbiddenTriggerTool` | TC-SEC-01 | 可接受 |
| `stopFlagDir` / `stopFlagFor` / stop 检查 / deny 事件 | TC-RUN-06 / SP1 | 可接受 |
| `guardWrites` 变量 + `tools.guard` 改为无条件安装、`if (!guardWrites) return undefined` | 为让 forbidden-trigger 在 `guardWrites:false` 时仍生效，**语义上必要**，但属于行为变更，应与 SEC 变更一起评审/提交 | 可解释但需显式登记 |
| 删除原 `agent/status` 兼容注释，新增“治理正确性：仅对绑定到目标 preset 的 agent 安装门禁” | **其他任务改动 / 与代码不符** | **FAIL** |

**`agent/status` 注释不实**：`activateAgent` 没有 presetId 校验，`ctx.on('agent/status', ...)` 对任何 agent 调用 `activateAgent`（[index.js:109-110](../../../../bundles/permission-pep/index.js#L109-L110)）。独立探针：`presetId:'role.target'` 下对 `session.id:'other-preset'` 的 agent 触发 `agent/status`，仍安装了 1 个 guard。该注释会误导后续维护者认为 fallback 已移除。TC-RUN-IMPL Task Order 与 task-cards §E 也明确要求先隔离此 diff。

### 6.2 `bundles/permission-pep/cordis.patch.yml`

**FAIL。** `guardWrites: true → false`（[cordis.patch.yml:7](../../../../bundles/permission-pep/cordis.patch.yml#L7)）与 stop-flag/forbidden-trigger 无直接关系，且会**关闭写操作硬门禁**；这是安全相关配置变更，不能混入本卡。独立探针也确认：`guardWrites:false` 时 `write` 返回 `undefined`（放行），只有 forbidden 工具被拒。

### 6.3 其他混入 / 噪音

| 文件 | 问题 | 判定 |
|---|---|---|
| `bundles/preset-pmc-planning/cordis.patch.yml` | 新增 `presetId: pmc-planning`（[L13](../../../../bundles/preset-pmc-planning/cordis.patch.yml#L13)），与 PEP 激活相关，但不是本卡 stop-flag/forbidden 范围 | 需归属说明 |
| `governance/src/fleet-v1.ts` | 混入 TC-RUN-03 的 outputTarget/result-delivery/容量/终止链改动，并 import 未跟踪的 `result-delivery-pdp.ts`、`task-run-state.ts`；若只提交 TC-RUN-04 改动会编译失败 | **FAIL（隔离）** |
| `governance/src/task-run-state.ts`、`governance/src/result-delivery-pdp.ts`、`governance/test/task-run-review.test.mjs` | 未跟踪；是当前 `fleet-v1.ts` 的编译依赖 | 必须与对应任务一起提交，或从本卡拆分 |
| `governance/db/migrations.mjs` | 同时加入 `migration-v31-skill-manifest.sql`（其他任务）与 SEC migration | 需按任务拆分 |
| `governance/src/gateway.ts` | 文件首行新增 BOM；末尾新增空行 | P3 清理 |
| `governance/.env.example` | 首行新增 BOM；末尾新增空行；`DSH_VERSION` 注释仍为 `0.2.1-rc.3` | P3 |
| `node-agent/resident.env.example` | 首行新增 BOM | P3 |
| `node-agent/node-agent.mjs` | 默认版本 0.2.1-rc.2 → 0.2.2-rc.1，与 SEC/GW lock 同步，属范围内的版本对齐；“每任务一进程”与取消链也是本卡范围 | 可接受，但需与 SEC/GW 版本决策一起提交 |
| `bundles/permission-pep/README.md` | SP1 文档本身可接受；但“已用实验插件验证（T-4）”把**全局 flag 实验**当作 per-session stop-flag 验证，属表述夸大 | P3 |

---

## 7. Commit / 工作树状态

- HEAD：`b65b7849e44a5987822241bf86b5e9efe07c8a08`（2026-11-10），与 QA 开始一致。
- `git diff --cached --stat`：空；无 staged。
- 范围内文件均为 `M` 或 `??`（uncommitted）：
  - `M`：`bundles/permission-pep/index.js`、`governance/src/fleet-v1.ts`、`governance/src/gateway.ts`、`node-agent/node-agent.mjs`、`governance/test/dsh-sdk-adapter.test.mjs` 等
  - `??`：`gateway-policy.ts`、`dsh-version-policy.ts`、`sec-resource-revocation.ts`、`task-run-state.ts`、`result-delivery-pdp.ts`、新 migration、新测试、`governance/config/dsh-version.lock` 等
- **结论：符合“应为未 commit”**；但工作树同时包含大量并行任务改动，**不满足“可独立提交”的隔离要求**。合入前必须按任务拆分。

---

## 8. 问题清单（按严重度）

### P1（阻断合入 / 必须在 QA 复验前修复）

**P1-1 GW：IPv4-mapped IPv6 私网/元数据地址绕过 SSRF 防护。**
- 证据：[gateway-policy.ts:56-72](../../../../governance/src/gateway-policy.ts#L56-L72) 的私有网段正则只覆盖字面 IPv4/部分 IPv6；WHATWG URL 会把 `[::ffff:127.0.0.1]` 规范化为 `::ffff:7f00:1`，把 `[::ffff:169.254.169.254]` 规范化为 `::ffff:a9fe:a9fe`，均不匹配。
- 复现：`egress.default=allow` 时上述地址 `isPrivateHost=false`、`evaluateEgress.allowed=true`（[ssrf-probe.log](evidence/ssrf-probe.log)）。
- 影响：`allowPrivateNetwork:false` 的“强制拒绝私网/元数据”承诺不成立；在默认允许或宽 allow 规则下可被用于 SSRF。
- 建议：先把 IPv4-mapped IPv6 归一化为 IPv4 再判定，或使用 `net.isIP` + 完整私网/保留网段库；补 `::ffff:127.0.0.1`、`::ffff:169.254.169.254`、`::ffff:10/172.16/192.168` 测试；若最终只依赖默认拒绝，也应改写文档/证据中的“强制拒绝”表述。

**P1-2 GW：Docker 运行镜像缺少 `config/dsh-version.lock`，网关默认启动失败。**
- 证据：[Dockerfile:7](../../../../governance/Dockerfile#L7) 只在 build stage `COPY config`；[Dockerfile:12-16](../../../../governance/Dockerfile#L12-L16) 的 runtime stage 只复制 `dist` / `public`；[dsh-version-policy.ts:31-32](../../../../governance/src/dsh-version-policy.ts#L31-L32) 默认从 `../config/dsh-version.lock` 读取；[gateway.ts:66-68](../../../../governance/src/gateway.ts#L66-L68) 在注册时立即加载。
- 复现：把 `dist/dsh-version-policy.js` 放到只有 `dist/` 的临时目录，加载即 `DSH_VERSION_LOCK_UNREADABLE:...ENOENT`（[docker-lock-sim.log](evidence/docker-lock-sim.log)）。
- 影响：除非生产显式设置 `DSH_VERSION_LOCK_FILE` 并挂载文件，否则镜像启动即失败；GW 证据中“复制 config/ 到运行镜像”的声明不成立。
- 建议：runtime stage 增加 `COPY --from=build /app/config ./config`，或在 compose/部署文档中强制 `DSH_VERSION_LOCK_FILE` 挂载并加启动断言；同步更新 GW 证据。

**P1-3 SEC：TTL 过期后状态未持久化为 `EXPIRED`（事务回滚）。**
- 证据：[sec-resource-revocation.ts:235-238](../../../../governance/src/sec-resource-revocation.ts#L235-L238) 先 UPDATE 再 throw；[sec-resource-revocation.ts:255-257](../../../../governance/src/sec-resource-revocation.ts#L255-L257) catch ROLLBACK。
- 复现：410 后查询 status 仍为 `REQUESTED`（[sec-expired-probe.log](evidence/sec-expired-probe.log)）。
- 影响：P05 长期显示过期 REQUESTED；依赖“自动 EXPIRED”的读模型/统计错误；与设计状态机不一致。
- 建议：在返回 410 前把 EXPIRED 更新单独提交（或在事务内 throw 前 COMMIT/使用 out-of-transaction update）；补“attempt approve after expiry → status=EXPIRED”断言。

**P1-4 SEC：`visibleTools` 仍暴露 schedule / tool-schedule / webhook。**
- 证据：[index.js:96-103](../../../../bundles/permission-pep/index.js#L96-L103) 从完整 `tools.schemas` 生成；禁止工具未加入 `restrict.deny`。
- 复现：mock 4 工具时 `visibleTools=["read","schedule","tool-schedule","webhook"]`（[visible-tools-probe.log](evidence/visible-tools-probe.log)）。
- 影响：不满足 pd-sec 14 完成标准第 2 项“visibleTools 不含”；节点仍向模型暴露触发能力（虽然 guard 会拒绝执行）。
- 建议：在 PEP 中把 `FORBIDDEN_TRIGGER_TOOLS` 合并进 `tools.restrict({ deny: ... })`（或单独 restrict），并断言 `visibleTools` 不含三类；同步更新 `dsh-trigger-guard.test.mjs`。

**P1-5 隔离：`permission-pep` 混入 `agent/status` 错误注释与 `guardWrites:false`。**
- 证据：[index.js:109-110](../../../../bundles/permission-pep/index.js#L109-L110) 注释声称“仅目标 preset”，实际 `agent/status` 对所有 agent 调 `activateAgent`；独立探针已复现非目标 preset 仍装 guard。
- 证据：[cordis.patch.yml:7](../../../../bundles/permission-pep/cordis.patch.yml#L7) `guardWrites:false` 关闭写门禁。
- 影响：违反本卡“只保留 stop-flag/forbidden 相关 diff”的合并前提；`guardWrites:false` 是安全相关回归。
- 建议：删除/修正 `agent/status` 注释（或真正加 presetId 判定）；把 `guardWrites:false` 拆出/恢复 `true`；只保留 stop-flag + forbidden-trigger + 必要的无条件 guard 安装。

**P1-6 RUN：TC-RUN-09 取消链与并行缺少验收测试，CI 关键用例 skip。**
- 证据：`node-agent/test/*.mjs` 无 `pollCancellations`/`requestTaskCancel` 调用；`process-tree.test.mjs` 的 Windows/真实 DSH 用例在 ubuntu CI 必 skip（[process-tree.test.mjs:35](../../../../node-agent/test/process-tree.test.mjs#L35)、[process-tree.test.mjs:48](../../../../node-agent/test/process-tree.test.mjs#L48)）。
- 影响：TC-RUN-09 的“收到取消 → SP1 → SP2 → SP3”“按并发上限并行”没有可重复验收证据；本地 33/33 不能代表 CI。
- 建议：导出/注入可测的取消控制器，增加“CANCEL_REQUESTED → 写 flag → 超时 close → kill”集成测试；用平台无关的进程树夹具（Windows 用 taskkill，Linux 用 ps）或 CI matrix；增加两个任务并行且不超过 limit 的测试。

### P2（应在合入前修复或明确接受）

**P2-1 RUN：legacy `/tasks/:id/pause` 仍可发起暂停。**
- [tasks.ts:62-66](../../../../governance/src/tasks.ts#L62-L66) 注册 `/tasks/:id/pause`，状态机允许 `pending/running → paused`（[tasks.ts:37-43](../../../../governance/src/tasks.ts#L37-L43)）。
- 若该模块确为 legacy 且不属 TaskRun，请 Manager 在 Task Order 中明确“不在本卡范围”；否则 TC-RUN-04 的“任何入口”不成立。

**P2-2 RUN：`activeControllers` 在 `/start` 失败时泄漏。**
- [node-agent.mjs:645-647](../../../../node-agent/node-agent.mjs#L645-L647)；`await api(start)` 在 `try` 之外，`finally`（L693-698）不会执行。建议把 `start` 移入 try 或在 catch 中清理。

**P2-3 RUN：进程隔离/超时/树 kill 的 CI 覆盖不足。**
- Windows 树测试 skip；真实 DSH 两进程测试依赖本机硬编码路径；`terminateClient` 只用 stub 验证“未退出→kill”，没有“grace 内退出→不 kill”的对照用例。
- 建议至少补“grace 内退出不 kill”和 POSIX 路径的单元/集成测试。

**P2-4 SEC：升级断言未读取安装包插件清单。**
- `dsh-trigger-guard.test.mjs` 只断言静态 `dshSecurityPatch` 行与常量；DSH 升级换包名/新增触发工具时不会失败。建议按 pd-sec 14 的完成标准读取实际安装清单或由 CI 提供插件清单断言。

**P2-5 SEC：批准后的执行/级联/REVOKED 与 `expectedRevision` 未实现。**
- `decideResourceRevocation` 只置 `APPROVED` 并返回 200；设计/契约要求 202 + 执行 + cascade（[s-sec-decisions.md:438-451](../architect/contract-rework/final-round/s-sec-decisions.md#L438-L451)）。若本卡只验“双人复核”，请在 Task Order 明确排除；否则不能声称 SEC 撤权链路完成。
- `expectedRevision` 只存不校验；`CANCELLED`（撤回）无入口。

**P2-6 GW：证据文件与实现不一致。**
- [TC-GW-01-evidence.md](../gw/TC-GW-01-evidence.md) 仍写 lock `0.2.1-rc.3`、node-agent 默认 `0.2.1-rc.2`、Dockerfile 复制 config 到运行镜像；当前实际为 lock `0.2.2-rc.1`、默认 `0.2.2-rc.1`、runtime stage 未复制 config。
- 影响：验收依据不可信；需按当前实现重写证据，并注明 0.2.2-rc.1 的实测范围。

**P2-7 全量测试不绿（并行任务）。**
- 2026-11-13 11:19 快照：96 tests / 88 pass / 8 fail，全部在 `governance/test/task-run-review.test.mjs`（TC-RUN-03，11:23 仍在修改）。虽不在本卡范围，但当前工作树不能整体合入；合入前必须全绿或明确拆分。

### P3（改进 / 清理）

1. `governance/src/gateway.ts` 首行 BOM、末尾空行；`governance/.env.example` 首行 BOM、末尾空行；`node-agent/resident.env.example` 首行 BOM。建议去掉非必要 BOM/空行。
2. `governance/scripts/assert-dsh-version.mjs:30` 错误信息写 `deploy/dsh-version.lock`，实际是 `governance/config/dsh-version.lock`。
3. `governance/.env.example:44`、`deploy/README-gateway-policy.md:108` 仍写 `0.2.1-rc.3`。
4. `bundles/permission-pep/README.md` 的 T-4 验证描述应限定为“全局 flag 实验”，不能等同于 per-session 生产 stop-flag。
5. `gateway-policy` 缺少策略文件加载/非法文件测试；`gateway-enforcement` 使用 fake pool，未接真实 PG 验证 `authz_log` 写入。
6. `sec-resource-revocation.test.mjs` 未覆盖 `incidentId` 过滤、`CANCELLED`、`EXPIRED` 状态持久化、批准后级联。
7. `process-tree.test.mjs` 的 “allows in-flight completion” 名称夸大，实际未构造在途调用。
8. `fleet-v1.ts` 的 `/resume` 仍存在但 `RESUMING: []`，实际永远 409；属死接口，建议删除或注明。

---

## 9. 剩余风险 / NOT RUN

1. **真实 DSH 端到端 SP1**：未在真实 DSH 上验证“节点写 `<taskId>.stop` → PEP 读到同一 sessionId → 拒绝工具调用”。T-4 只证明了全局 flag 的可行性。
2. **CI 进程测试**：ubuntu CI 会跳过 Windows 树 kill 与真实 DSH 两进程测试；本机 33/33 不能代表 CI。
3. **POSIX 整树 kill**：仅静态实现，未在 Linux 上测试；daemonize/setsid 脱离进程树的限制已写入注释。
4. **GW 真实网络强制**：egress proxy/防火墙、DNS rebinding 二次校验、MCP 客户端强制接入均为 NOT RUN（TC-GW-02）。
5. **GW 真实 PG 审计**：路由测试用 fake pool；未验证 `authz_log` 实际写入/失败场景（虽然 fail-closed 逻辑有单测）。
6. **SEC 批准后级联**：Lease/ToolGrant 失效、运行中会话终止、`REVOKED` 资源状态均未实现/未测（超出本卡或需 SEC 后续卡）。
7. **SEC CANCELLED / expectedRevision**：未实现/未校验。
8. **已有 PAUSED 数据**：状态表去 PAUSED 后，历史 `task_run.status='PAUSED'` 行没有迁移/重映射；升级后无法通过现有转换表完成/取消/归档（需数据迁移或兼容处理）。
9. **`CANCEL_REQUESTED` 只能从 `RUNNING` 进入**：DISPATCHING 任务无法被取消；若产品要求“派发后未启动也可取消”，需补转换。
10. **Docker 实际构建/启动**：未执行 `docker build`/`docker run`（本机未验证 Docker 可用）；P1-2 为静态路径 + 模拟验证。

---

## 10. 是否可合入 / 建议

**不可合入（FAIL）。**

合入前至少完成：

1. **GW**：修复 IPv4-mapped IPv6 私网判定；runtime Docker 镜像复制 lock（或强制挂载 `DSH_VERSION_LOCK_FILE` 并在启动时断言）；更新 GW 证据到 `0.2.2-rc.1` 与真实 Dockerfile 行为。
2. **SEC**：修复 EXPIRED 事务回滚；把 forbidden tools 从 `visibleTools` 移除（restrict deny）；补 EXPIRED 测试；明确 CANCELLED/级联/`expectedRevision` 是否在本卡范围。
3. **RUN**：补 `pollCancellations`/`requestTaskCancel` 与并行上限测试；修复 `/start` 失败时 controller 泄漏；让关键进程测试在 CI 可运行（或明确 CI 限制）。
4. **隔离**：从 `permission-pep/index.js` 删除错误的 `agent/status` 注释或真正加 presetId 判定；把 `cordis.patch.yml` 的 `guardWrites:false` 拆出/恢复；拆分 `fleet-v1.ts` 的 TC-RUN-03 改动与未跟踪依赖；不要把 `migration-v31-skill-manifest.sql` 混入 SEC 变更。
5. **提交**：按任务分别提交，包含 `governance/config/dsh-version.lock`、SEC migration、`task-run-state.ts`/`result-delivery-pdp.ts` 等被 import 的未跟踪文件；确保全量 `governance` + `node-agent` 测试在 CI 绿色。
6. **P2-1**：由 Manager 明确 legacy `/tasks/:id/pause` 是否在“任何入口”范围内；若在，删除/改 409。

完成上述后，QA 复验命令建议：

```powershell
cd 'E:\work\deepseek harness\node-agent'
& 'C:\Program Files\nodejs\node.exe' --test test/*.test.mjs

cd 'E:\work\deepseek harness\governance'
& 'C:\Program Files\nodejs\node.exe' node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/*.test.mjs
& 'C:\Program Files\nodejs\node.exe' --import tsx scripts/assert-dsh-version.mjs
```

并通过真实 Docker 构建/启动验证 lock 可读；通过真实 DSH 取消集成测试验证 per-session stop flag。

---

## 11. 证据索引

| 证据 | 内容 |
|---|---|
| [node-agent-tests-final.log](evidence/node-agent-tests-final.log) | node-agent 33/33（项目 node v24.19.0） |
| [governance-scoped-tests-final.log](evidence/governance-scoped-tests-final.log) | governance 范围 29/29 |
| [governance-full-tests-final.log](evidence/governance-full-tests-final.log) | governance 全量 96 tests / 88 pass / 8 fail（TC-RUN-03 并行测试） |
| [tsc-noemit.log](evidence/tsc-noemit.log) | `tsc --noEmit` exit 0 |
| [pause-409.log](evidence/pause-409.log) | `/pause`、`/paused` 独立注入 409 |
| [dsh-version-assert.log](evidence/dsh-version-assert.log) | lock / 匹配 / 不匹配三组断言 |
| [link-check.log](evidence/link-check.log) | 2200 links / 0 broken（含本报告） |
| [git-diff-check.log](evidence/git-diff-check.log) | `git diff --check`（2 个本范围空行 + 1 个既有文档） |
| [ssrf-probe.log](evidence/ssrf-probe.log) | IPv4-mapped IPv6 私网绕过复现 |
| [visible-tools-probe.log](evidence/visible-tools-probe.log) | forbidden 工具仍在 `visibleTools` |
| [docker-lock-sim.log](evidence/docker-lock-sim.log) | 模拟 Docker runtime 缺 lock 的启动错误 |
| [sec-expired-probe.log](evidence/sec-expired-probe.log) | 过期审批 410 后 status 仍 REQUESTED |

> 说明：上述日志为本地 QA 产物；根 `.gitignore` 第 26 行 `*.log` 会忽略它们，不会自动随代码提交。若需长期保留，请在提交前转存为 `.md`/`.txt`，或把关键日志作为 CI artifact 上传。

---

**QA 声明**：本报告只记录实际执行/实际复现的结果；未执行的标 `NOT RUN`，未验证的保留为风险。未修改生产代码，未 commit/push，未伪造通过。
