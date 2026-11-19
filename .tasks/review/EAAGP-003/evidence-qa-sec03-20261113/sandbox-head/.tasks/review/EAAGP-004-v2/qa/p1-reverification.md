# EAAGP-004-v2 · RUN / GW / SEC P1 修复独立复验（QA P1 复验）

- 复验范围：P1-1、P1-2、P1-3、P1-4、P1-6、P2-1、TC-RUN-03 重放，以及隔离专项（`permission-pep/index.js`、`cordis.patch.yml`、`fleet-v1.ts`）
- QA 角色：独立 QA（P1 复验，只读；未修改生产代码 / Migration / Task Order，未 commit/push）
- 复验时间：2026-11-13 11:51–12:07（Asia/Shanghai）
- 运行环境：Windows 11；项目 node `C:\Program Files\nodejs\node.exe` **v24.19.0**（PATH 前置），未使用 PATH 上的其他 node
- 代码基线：`feat/eaagp001-ontology-skill` @ `b65b7849e44a5987822241bf86b5e9efe07c8a08`；工作树含未提交改动（无 staged）
- 对照基准：[run-gw-sec-acceptance.md](run-gw-sec-acceptance.md)（上一轮 FAIL 报告）
- 快照：关键文件 mtime 为 11:28–11:48，均早于本轮复验开始（11:51）；本轮测试/探针期间未观察到关键文件再变更（复验结束 12:07）

> 本报告只记录实际执行/实际复现的结果；未执行项标 `NOT RUN`，未验证项保留为风险。未伪造通过。

---

## 1. 总体结论

**FAIL —— 当前工作树仍不可合入（但 P1 修复主体已基本闭环）。**

| # | 验收项 | 判定 | 一句话结论 |
|---|---|---|---|
| 1 | GW P1-1 IPv4-mapped SSRF | **PASS** | 4 个 mapped 探针均 `EGRESS_PRIVATE_NETWORK_DENIED`；URL 形式同样被拒 |
| 2 | GW P1-2 Docker runtime 含 config | **PASS** | `Dockerfile:15` 已有 `COPY --from=build /app/config ./config`；runtime 模拟可读到 lock |
| 3 | SEC P1-3 过期审批持久化 EXPIRED | **PASS** | 真实 embedded PG：410 后 DB `status='EXPIRED'`（非 REQUESTED） |
| 4 | SEC P1-4 `visibleTools` 不含触发器 | **PASS** | `visibleTools=["read","write"]`，三类触发工具同时进入 `restrict.deny` |
| 5 | RUN P1-6 取消/进程测试与 `/start` 清理 | **FAIL（部分通过）** | cancellation 5 项与 `/start` 清理 PASS；`process-tree` 的“CI 可用 fake SDK”用例实际拉起真实 `dsh`，干净 CI 会超时失败 |
| 6 | RUN P2-1 legacy `/tasks/:id/pause` | **PASS** | 独立探针 409 + `PAUSE_NOT_SUPPORTED` |
| 7 | TC-RUN-03 重放 | **PASS** | `task-run-review.test.mjs` **11/11 PASS**，全量 100/100 |
| 8 | 隔离检查 | **FAIL** | `cordis.patch.yml` 仍 `guardWrites:false`；`permission-pep/index.js` 基本干净；`fleet-v1.ts` 内容属 RUN 范围但依赖未跟踪文件 |

**可合入性：否。** 阻断项只剩 2 个具体且可修的点：

1. **P1-6**：`process-tree.test.mjs` 的 fake DSH 注入在模块加载后设置，实际 spawn 的是真实 `dsh`；无 `config.env`、无 `dsh` 的 CI 环境会 120s 超时失败（本地该用例是靠 gitignored 的 `node-agent/config.env` 指向真实 dsh 才通过）。
2. **隔离**：`bundles/permission-pep/cordis.patch.yml` 的 `guardWrites: false` 仍在，会关闭写操作硬门禁，且不属 stop-flag/forbidden-trigger 范围。

---

## 2. 必做命令（项目 node 实跑）

| # | 命令（实际执行） | 结果 | 证据 |
|---|---|---|---|
| 1 | `cd governance; node --import tsx --test test/*.test.mjs` | **PASS：tests 100 / pass 100 / fail 0 / skipped 0**（35.0s） | [governance-full-tests.log](evidence-p1/governance-full-tests.log) |
| 2 | `cd node-agent; node --test test/*.test.mjs` | **PASS：tests 38 / pass 38 / fail 0 / skipped 0**（7.0s，本机） | [node-agent-tests.log](evidence-p1/node-agent-tests.log) |
| 3 | `cd governance; node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **PASS：exit 0，无输出** | [tsc-noemit.log](evidence-p1/tsc-noemit.log) |
| 4 | `cd governance; node --import tsx --test test/task-run-review.test.mjs` | **PASS：11/11**（TC-RUN-03 单独重放） | [tc-run-03-replay.log](evidence-p1/tc-run-03-replay.log) |
| 5 | `git diff --cached --stat` | 空（无 staged，符合“未 commit”要求） | 本文记录 |
| 6 | `git diff --check` | **FAIL（仅文档 P3）**：`docs/architecture/企业Agent平台详细方案设计-v3.1.md:1962 new blank line at EOF` | 本文记录 |

> 说明：第 1/2/3 项均使用 `C:\Program Files\nodejs\node.exe` v24.19.0，并在执行前把 `C:\Program Files\nodejs` 前置到 PATH。
>
> **重要限定**：第 2 项的 38/38 中，“两个 taskKey”用例只在“本机存在 `node-agent/config.env`（其中 `DSH_CLI` 指向本机 dsh）”的条件下通过；该文件被 `.gitignore:36` 忽略、CI 不会存在，详见 §3.5 的 CI 条件模拟。

---

## 3. 逐项复验

### 3.1 GW P1-1 · IPv4-mapped IPv6 SSRF —— **PASS**

**实现**：[gateway-policy.ts:83-106](../../../../governance/src/gateway-policy.ts#L83-L106) 新增 `ipv4MappedToIpv4()`；[gateway-policy.ts:208-212](../../../../governance/src/gateway-policy.ts#L208-L212) 在 `isPrivateHost()` 中先归一化再匹配 `PRIVATE_IPV4_PATTERNS`。

**独立探针**（`egress.default=allow, allow=['*']`，即最宽松策略）：

```text
::ffff:7f00:1     -> isPrivate=true  allowed=false reason=EGRESS_PRIVATE_NETWORK_DENIED
::ffff:ac10:1     -> isPrivate=true  allowed=false reason=EGRESS_PRIVATE_NETWORK_DENIED
::ffff:a00:1      -> isPrivate=true  allowed=false reason=EGRESS_PRIVATE_NETWORK_DENIED
::ffff:a9fe:a9fe  -> isPrivate=true  allowed=false reason=EGRESS_PRIVATE_NETWORK_DENIED
http://[::ffff:169.254.169.254]/latest/meta-data/ -> allowed=false reason=EGRESS_PRIVATE_NETWORK_DENIED
::ffff:8.8.8.8    -> isPrivate=false（公网 mapped 不误判）
```

证据：[probe-static.log](evidence-p1/probe-static.log)；测试侧 [gateway-policy.test.mjs:47-66](../../../../governance/test/gateway-policy.test.mjs#L47-L66) 也覆盖同一组地址。

**判定：PASS。** 上一轮 P1-1 的 4 个探针全部由 bypass 变为拒绝。

**残留风险（P3，不阻断）**：IPv4-compatible 写法 `::127.0.0.1` 被 WHATWG 归一化为 `::7f00:1`，既不匹配 mapped 正则、也不在私网表内，在 `allow=['*']` 下仍 `allowed=true`。该地址段已废弃（RFC 4291），常规内核不会把它翻译成 IPv4 回环；但若追求“所有 IPv4 兼容写法一律拒绝”，建议后续把 `::/96` 非 mapped 段也纳入拒绝或显式文档化。

### 3.2 GW P1-2 · Docker runtime stage 复制 config —— **PASS**

**实现**：[Dockerfile:15](../../../../governance/Dockerfile#L15) 已存在：

```dockerfile
COPY --from=build /app/config ./config
```

**独立验证**：

1. `docker build --check -f governance/Dockerfile governance` → `Check complete, no warnings found.`（Docker 29.9.2，daemon 可用）；
2. 模拟 runtime stage（只复制 `dist/` + `config/`，与 Dockerfile 行为一致）后加载编译产物：
   - 有 `config/`：`loadDshVersionLock()` 返回 `{"lockedVersion":"0.2.2-rc.1",...}`；
   - 无 `config/`（旧缺陷基线）：`DSH_VERSION_LOCK_UNREADABLE:...config/dsh-version.lock:ENOENT`。

证据：[docker-p1-2.log](evidence-p1/docker-p1-2.log)。

**判定：PASS。** `dsh-version-policy` 默认路径 `../config/dsh-version.lock` 在 runtime 布局下可读。

**NOT RUN**：真实 `docker build` / `docker run`（需要 `npm ci` 联网与构建时间）；本轮只做 Dockerfile 静态检查 + runtime 布局模拟。合入 CI 前建议补一次真实镜像启动。

### 3.3 SEC P1-3 · 过期审批 410 后持久化 `EXPIRED` —— **PASS**

**实现**：[sec-resource-revocation.ts:236-242](../../../../governance/src/sec-resource-revocation.ts#L236-L242) 在过期分支先 `UPDATE ... status='EXPIRED'` 再 `COMMIT`，然后才 `throw 410`；[sec-resource-revocation.ts:260-261](../../../../governance/src/sec-resource-revocation.ts#L260-L261) 的 `ROLLBACK` 由 `committed` 标志跳过。

**独立探针（真实 embedded PostgreSQL 18.4，独立脚本，不复用测试）**：

```text
created revocation rvk.… status=REQUESTED
decide threw status=410 code=REVOCATION_REQUEST_EXPIRED
persisted status after 410 = EXPIRED
PASS SEC P1-3 EXPIRED persistence
```

证据：[probe-expired-db.log](evidence-p1/probe-expired-db.log)；测试侧 [sec-resource-revocation.test.mjs:125-139](../../../../governance/test/sec-resource-revocation.test.mjs#L125-L139) 也断言 410 后查询为 `EXPIRED`。

**判定：PASS。** 上一轮的事务回滚缺陷已修复。

### 3.4 SEC P1-4 · `visibleTools` 不含 schedule / tool-schedule / webhook —— **PASS**

**实现**：
- [index.js:53-57](../../../../bundles/permission-pep/index.js#L53-L57)：`FORBIDDEN_TRIGGER_TOOLS` 合并进 `tools.restrict({ deny })`，模型侧不可见；
- [index.js:98-101](../../../../bundles/permission-pep/index.js#L98-L101)：`visibleTools` 额外做 `filter(!isForbiddenTriggerTool)` 兜底；
- [index.js:60-96](../../../../bundles/permission-pep/index.js#L60-L96)：guard 无条件安装，仍对三类工具返回拒绝原因。

**独立探针**（mock 5 个 schema：`read/write/schedule/tool-schedule/webhook`）：

```text
visibleTools=["read","write"]
restrict.deny=["schedule","tool-schedule","webhook"]
guards=1；三类 schedule/tool-schedule/webhook 均 "blocked by node security baseline"
PASS SEC P1-4 visibleTools
```

证据：[probe-static.log](evidence-p1/probe-static.log)；测试侧 [dsh-trigger-guard.test.mjs:36-64](../../../../node-agent/test/dsh-trigger-guard.test.mjs#L36-L64) 断言 `activation.data.visibleTools === ['read']`。

**判定：PASS。** 上一轮 P1-4 的“仍暴露触发器”已闭环。

### 3.5 RUN P1-6 · 取消/进程测试平台无关、不 skip；`/start` 失败清理 —— **FAIL（部分通过）**

#### 通过部分

| 子项 | 结论 | 证据 |
|---|---|---|
| `cancellation.test.mjs` 存在且覆盖取消链 | **PASS** | 5 个测试：`CANCEL_REQUESTED → SP1 flag → 超时 close`、无进程直接确认、`pollCancellations`、`/start` 失败清理、并行 limit 去重（[cancellation.test.mjs:14-91](../../../../node-agent/test/cancellation.test.mjs#L14-L91)） |
| `/start` 失败 `activeControllers` 清理 | **PASS** | [node-agent.mjs:693-697](../../../../node-agent/node-agent.mjs#L693-L697) 返回前进入 `finally`；[node-agent.mjs:709-714](../../../../node-agent/node-agent.mjs#L709-L714) 无条件 `activeControllers.delete` + `clearTaskStopFlag`。独立探针：`controllerLeaked=false stopFlagLeaked=false`（[probe-static.log](evidence-p1/probe-static.log)） |
| 不 skip | **PASS（字面）** | `node-agent/test/*.test.mjs` 无 `skip` / `todo`（全量 38/38，`skipped 0`） |
| 进程树 kill 平台分支 | **PASS（代码）** | Windows `taskkill /T /F`；POSIX 递归 `ps -eo pid=,ppid=` + `SIGKILL`（[node-agent.mjs:60-84](../../../../node-agent/node-agent.mjs#L60-L84)） |

#### 失败部分：`process-tree.test.mjs` 的“CI 可用 fake SDK”实际未使用 fake

**根因**：
- [node-agent.mjs:18-26](../../../../node-agent/node-agent.mjs#L18-L26) 在模块加载时自动读取同目录 `config.env` 注入 `process.env`；
- [node-agent.mjs:37](../../../../node-agent/node-agent.mjs#L37) `const DSH_CLI = process.env.DSH_CLI ?? 'dsh'` 在 **import 时固化**；
- [process-tree.test.mjs:76-77](../../../../node-agent/test/process-tree.test.mjs#L76-L77) 在 **import 之后** 才 `process.env.DSH_CLI = launcher`，对已固化的常量无效。

**本机证据 1（NODE_DEBUG=child_process）**：实际 spawn 的命令是真实 DSH，而传给子进程的 `DSH_CLI` 才是 fake：

```text
'""C:\\Users\\…\\DeepSeek Harness\\resources\\runtime\\cli\\bin\\dsh.cmd" --profile sdk"'
DSH_CLI: 'C:\\Users\\…\\Temp\\fake-dsh-…\\fake-dsh.cmd'
```

证据：[fake-dsh-seam-trace.log](evidence-p1/fake-dsh-seam-trace.log)。本机之所以“通过”，是因为 gitignored 的 `node-agent/config.env` 把 `DSH_CLI` 指到了本机真实 dsh。

**本机证据 2（CI 条件模拟）**：把 `node-agent.mjs` 及其依赖与 `process-tree.test.mjs` 复制到无 `config.env` 的临时目录，PATH 不含 dsh（等价于 ubuntu-latest + 现有 workflow）：

```text
✖ TC-RUN-09: 两个 taskKey 对应两个不同 DSH 进程（CI 可用 fake SDK） (120016.7ms)
  'test timed out after 120000ms'
ℹ tests 1 / pass 0 / fail 0 / cancelled 1
```

证据：[ci-sim-2task.log](evidence-p1/ci-sim-2task.log)。

**CI 事实**：`.github/workflows/regression.yml` 只 `npm ci` governance/console，不安装 dsh；根 `npm test` → `scripts/regression.mjs` 第 30 行显式执行 `node-agent: npm test`。因此当前 CI 会在该用例上红（超时/失败），而不是被 skip 掩盖。

**判定：P1-6 FAIL。** 取消链与 `/start` 清理已修好，但“关键进程测试平台无关/CI 可执行”的目标未达成——本地 38/38 不能代表 CI。建议：把 CLI 解析改为调用时读取（或在模块初始化前通过 env 注入），并保留 fake launcher 路径断言；随后在无 dsh 环境复跑验证。

### 3.6 RUN P2-1 · legacy `/tasks/:id/pause` → 409 `PAUSE_NOT_SUPPORTED` —— **PASS**

**实现**：[tasks.ts:61-64](../../../../governance/src/tasks.ts#L61-L64) 已改为直接 `reply.code(409).send({ error: 'PAUSE_NOT_SUPPORTED', ... })`。

**独立探针**：

```text
status=409 body={"error":"PAUSE_NOT_SUPPORTED","message":"task pause is not supported; stop and re-run instead"}
PASS RUN P2-1 legacy pause 409
```

证据：[probe-static.log](evidence-p1/probe-static.log)；测试 [task-pause-409.test.mjs](../../../../governance/test/task-pause-409.test.mjs) PASS（全量 100 内）。

**判定：PASS。**

**非阻断备注**：
- 响应体形状与 fleet 路由的 `{ error: { code } }` 不一致（legacy 为 `{ error: 'PAUSE_NOT_SUPPORTED' }`）；客户端若统一解析会多一处分支。
- `governance/db/schema.sql:167` 的 legacy `task.status` 注释仍写 `pending|running|paused|completed|failed|archived`；入口已 409，但状态枚举/注释未同步（P3）。

### 3.7 TC-RUN-03 重放 · `task-run-review.test.mjs` —— **PASS 11/11**

单独重放：

```text
ℹ tests 11 / pass 11 / fail 0 / skipped 0
```

11 个用例全部通过（PDP 低/高风险、C3 状态表、ReviewHold、槽位可重调度、审批幂等、拒绝、订阅停止、人工终止白名单、低风险直投、过期不自动批准、复核队列）。

**判定：PASS。** 全量 governance 100/100 也包含这 11 项。

---

## 4. 隔离检查（专项）

### 4.1 `bundles/permission-pep/index.js` —— **PASS（有需登记的行为变更）**

`git diff` 的全部 hunk 归属：

| hunk | 归属 | 判定 |
|---|---|---|
| 顶部注释 + `existsSync`/`join` import | stop-flag 支撑 | 范围内 |
| `FORBIDDEN_TRIGGER_TOOLS` / `isForbiddenTriggerTool` | forbidden-trigger | 范围内 |
| `stopFlagDir` / `stopFlagFor` / stop 检查 / deny 事件 | SP1 stop-flag | 范围内 |
| `effectiveDeny` 合并进 `filter.deny` | P1-4 forbidden-trigger 可见性 | 范围内（SEC） |
| guard 无条件安装 + 局部 `guardWrites` | 让 forbidden-trigger 在 `guardWrites:false` 时仍生效 | 语义必要，需显式登记 |
| `visibleTools` 过滤 | P1-4 | 范围内（SEC） |
| `agent/status` 注释移位并改为“可能先于 preset 绑定触发，WeakSet 保证只装一次” | 修正上一轮错误注释 | 已修正，判定可接受 |

上一轮的“`agent/status` 注释不实”已修复：当前注释与 [index.js:111-116](../../../../bundles/permission-pep/index.js#L111-L116) 的实际行为一致（`agent/status` 对任意 agent 调用 `activateAgent`，由 `activatedAgents` 去重）。

**判定：PASS。** 未发现 stop-flag / forbidden-trigger / P1-4 之外的业务改动。无条件 guard 安装是必要行为变更，建议在提交说明/SEC 变更记录中登记。

### 4.2 `bundles/permission-pep/cordis.patch.yml` —— **FAIL**

文件仍为：

```yaml
guardWrites: false   # 第 7 行
```

- 与 stop-flag/forbidden-trigger 无直接关系，**关闭写操作硬门禁**；
- 独立探针：`guardWrites=true → writeDenied=true`；`guardWrites=false → writeDenied=false`（write 放行），而 forbidden-trigger 仍拒绝（[probe-guardwrites.log](evidence-p1/probe-guardwrites.log)）；
- 另一任务 `.tasks/approved/T4-ASSET/task-order.md:77` 已把这处 `guardWrites=false` 记录为“他任务未提交改动”，说明它不属于本轮 RUN/GW/SEC 变更。

**判定：FAIL。** 合入前应恢复 `true`（或由该配置的真实所有者显式登记并单独评审）。`preset-pmc-planning/cordis.patch.yml` 自身为 `guardWrites: true`，不能抵消 bundle 默认配置的回归。

### 4.3 `governance/src/fleet-v1.ts` —— **PASS（附提交完整性要求）**

diff 共 9 个 hunk，内容全部属于本轮 RUN 范围：

| 内容 | 归属 |
|---|---|
| `outputTarget` 冻结 + `task_run.output_target` 写入 | TC-RUN-03 |
| `/complete` 禁止绕过投递闸门 | TC-RUN-03 |
| `TASKRUN_TRANSITIONS` 外置 + 槽位容量（AWAITING_REVIEW 不占槽） | TC-RUN-03 |
| `/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED` | TC-RUN-04 / P2-1 |
| import `task-run-state.ts`、`result-delivery-pdp.ts` | TC-RUN-03 编译依赖 |

未发现 GW/SEC 或无关业务模块被混入。

**注意（提交完整性）**：`governance/src/task-run-state.ts`、`governance/src/result-delivery-pdp.ts` 仍是 `??`（untracked）。若只提交 `fleet-v1.ts`，`tsc` 会因缺依赖失败；两者必须与 `fleet-v1.ts` 同批提交。另 `bundles/preset-pmc-planning/cordis.patch.yml` 新增 `presetId: pmc-planning` 仍需归属说明（与本轮三项隔离检查无关，列为备注）。

---

## 5. NOT RUN / 未覆盖

1. **真实 `docker build` / `docker run`**：未执行；仅 Dockerfile 静态检查 + runtime 布局模拟。
2. **Linux/POSIX 进程树 kill**：本机为 Windows，POSIX 分支只做只读代码检查，未在 Linux 实跑。
3. **真实 DSH 端到端 per-session stop flag**：未在真实 DSH 上验证“节点写 `<taskId>.stop` → PEP 读到同一 sessionId → 拒绝工具调用”；本轮只验证了 PEP 单元行为与取消链测试缝。
4. **真实 egress proxy / 防火墙 / DNS rebinding 二次校验**：属 TC-GW-02，未运行。
5. **真实 PostgreSQL 写 `authz_log`**：不在本轮 P1 范围。
6. **SEC 批准后的执行/级联/REVOKED、`CANCELLED`、`expectedRevision`**：本轮未要求，未复验。

---

## 6. 问题清单（按严重度）

### P1（阻断合入）

**P1-6（剩余）· `process-tree.test.mjs` 的 fake DSH 注入失效，CI 会红。**
- 证据：[node-agent.mjs:18-26](../../../../node-agent/node-agent.mjs#L18-L26)、[node-agent.mjs:37](../../../../node-agent/node-agent.mjs#L37)、[process-tree.test.mjs:76-77](../../../../node-agent/test/process-tree.test.mjs#L76-L77)、[fake-dsh-seam-trace.log](evidence-p1/fake-dsh-seam-trace.log)、[ci-sim-2task.log](evidence-p1/ci-sim-2task.log)。
- 影响：该用例本地通过依赖 gitignored 的 `config.env` 指向真实 dsh；`ubuntu-latest` 无 `dsh`，该用例 120s 超时，根 `npm test` 失败，无法合入。
- 建议：`ensureDsh` 改为调用时解析 CLI（如 `const cli = process.env.DSH_CLI ?? 'dsh'` 移入函数），或提供显式 `taskProcess.ensure(key, { cli })` 测试缝；在无 `dsh` 的 PATH 下复跑该用例并保留断言。

**隔离 · `cordis.patch.yml` `guardWrites:false`。**
- 证据：[cordis.patch.yml:7](../../../../bundles/permission-pep/cordis.patch.yml#L7)、[probe-guardwrites.log](evidence-p1/probe-guardwrites.log)。
- 影响：关闭写操作硬门禁，安全相关回归，且不属 stop-flag/forbidden-trigger 范围。
- 建议：恢复 `true`；若确需关闭，由该配置所有者单独评审/提交并写清理由。

### P2（应在合入前处理或明确接受）

1. **`fleet-v1.ts` 依赖的 `task-run-state.ts` / `result-delivery-pdp.ts` 未跟踪**：必须同批提交，否则编译失败。
2. **P1-6 的“无 dsh 时 CI 行为”无回归保护**：修复 fake 注入后建议在 CI 中显式断言“fake launcher 被使用”（如检查 spawn 参数）。
3. **`process-tree.test.mjs` 的 POSIX 分支未在 Linux 实跑**：建议 CI matrix 或至少一次 Linux 手工验证。

### P3（清理 / 一致性）

1. legacy `/tasks/:id/pause` 响应体形状与 fleet 不一致（`{error:'…'}` vs `{error:{code}}`）。
2. `db/schema.sql:167` 仍写 `paused` 状态注释；入口已 409，状态枚举未同步。
3. `git diff --check` 仍有 1 处既有文档 EOF 空行（`docs/architecture/企业Agent平台详细方案设计-v3.1.md:1962`）。
4. IPv4-compatible `::127.0.0.1`（归一化为 `::7f00:1`）未纳入私网拒绝，属废弃地址段，建议补测或文档化。
5. `bundles/preset-pmc-planning/cordis.patch.yml` 新增 `presetId` 仍需归属说明。
6. （已核对，无需整改）`bundles/permission-pep/README.md:22` 已把 T-4 明确限定为“全局 flag 实验、per-session 未端到端实测”，上一轮 P3 表述问题已修正。

---

## 7. 可合入性与建议

**不可合入（FAIL）。**

必须完成：

1. **P1-6**：修复 fake DSH 注入（调用时解析 CLI），并在“无 `config.env`、PATH 无 `dsh`”的环境证明 `process-tree.test.mjs` 全绿；保留 `activeControllers` / stop-flag 清理断言。
2. **隔离**：把 `cordis.patch.yml` 的 `guardWrites` 恢复为 `true`（或走单独评审/提交）。
3. **提交完整性**：`fleet-v1.ts` 与 `task-run-state.ts`、`result-delivery-pdp.ts`、`task-run-review.test.mjs` 同批提交；不要把 `migration-v31-skill-manifest.sql` 等并行任务文件混入本轮。

完成后的复验命令（建议）：

```powershell
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
cd 'E:\work\deepseek harness\governance'
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
node --import tsx --test test/*.test.mjs

cd 'E:\work\deepseek harness\node-agent'
node --test test/*.test.mjs
# 追加：去掉 config.env / 从 PATH 移除 dsh 后复跑，确认 fake SDK 用例仍绿
```

**其余 P1 修复（GW P1-1/P1-2、SEC P1-3/P1-4、RUN P2-1、TC-RUN-03）已达到验收标准，可在上述两项闭环后合并。**

---

## 8. 证据索引

| 证据 | 内容 |
|---|---|
| [governance-full-tests.log](evidence-p1/governance-full-tests.log) | governance 全量 100 tests / 100 pass / 0 skipped |
| [node-agent-tests.log](evidence-p1/node-agent-tests.log) | node-agent 38 tests / 38 pass / 0 skipped（本机） |
| [tsc-noemit.log](evidence-p1/tsc-noemit.log) | `tsc --noEmit` exit 0 |
| [tc-run-03-replay.log](evidence-p1/tc-run-03-replay.log) | `task-run-review.test.mjs` 11/11 |
| [probe-static.log](evidence-p1/probe-static.log) | SSRF mapped 探针、visibleTools、legacy 409、`/start` 清理（4/4 PASS） |
| [probe-expired-db.log](evidence-p1/probe-expired-db.log) | 真实 embedded PG：410 后 `EXPIRED` |
| [probe-guardwrites.log](evidence-p1/probe-guardwrites.log) | `guardWrites:false` 时 write 放行（隔离回归） |
| [docker-p1-2.log](evidence-p1/docker-p1-2.log) | Dockerfile runtime 行、`docker build --check`、runtime 布局模拟 |
| [fake-dsh-seam-trace.log](evidence-p1/fake-dsh-seam-trace.log) | NODE_DEBUG 显示实际 spawn 真实 dsh，fake 仅进入子进程 env |
| [ci-sim-2task.log](evidence-p1/ci-sim-2task.log) | 无 config.env / 无 dsh 条件下 2-task 用例 120s 超时 |

> 探针脚本：`.tmp/qa-p1-probes/{probe-static,probe-expired-db,probe-guardwrites}.mjs`（QA 只读产物）。证据日志均来自本轮实际执行；`*.log` 被根 `.gitignore` 忽略，故放在 QA 证据目录内并以 Markdown 引用。

---

**QA 声明**：本报告记录的结果均由本轮实际命令/探针产生；未执行的标 `NOT RUN`。未修改生产代码、Migration、Task Order，未 commit/push，未伪造通过。
