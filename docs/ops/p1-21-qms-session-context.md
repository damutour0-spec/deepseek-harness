# P1-21 节点 QMS TaskRun 会话上下文修复

## 现象（P1-20 真机）
- TaskRun `run.1795751900423`（session `ses.1795751406585.77c61748`）执行时，Agent 调用 `mcp__qms__qms_search_quality_records_1fd2ccbc2400`
- 网关已放行（`GATEWAY_MCP_ALLOW=erp:*,qms:*`），请求到达 `POST /api/v1/integrations/qms/mcp`
- 返回：
  ```
  TOOL_NOT_IN_ROLE_PACKAGE: QMS tool calls require a server-verified SessionManifest and a TaskRun
  (x-eaagp-session-id / x-eaagp-task-id)   reasonCode=SESSION_REQUIRED
  ```
- 治理面 DB 核实：该 TaskRun 的 `session_id` **非空**；问题在节点侧请求头未带上引用

## 根因
1. 节点 `ensureDsh` 之前只把 `x-eaagp-session-id/task-id` 写成 DSH patch 的 `__jsExpr`（依赖子进程 env）
2. 真机上 DSH 加载器求值链正常（Authorization 同对象表达式可用），但会话/任务值来源不可靠：
   - `task.session_id` 可能缺失/为空（历史任务、不同绑定路径）
   - 一旦为空，patch 头为空串 → 治理面 fail-closed `SESSION_REQUIRED`
3. 节点没有“缺失即不注册”的 fail-closed 路径，结果是 Agent 仍能调用工具但必然失败

## 修复（node-agent，P1-21）
1. **上下文解析** `node-agent/qms-task-context.mjs`
   - 优先级：`task.session_id` → `task.market_session_id` → `task.sessionId`
   - 缺失时回查 `GET /task-runs?runtimeInstanceId=...` 取该 TaskRun 行
   - 最后回退：节点仅跟踪到**唯一**未停止 Lease 会话（多会话 → 判歧义，不猜）
   - 解析不出 → `complete=false` + 可解释原因（`SESSION_ID_UNAVAILABLE`/`AMBIGUOUS_LEASE_SESSIONS`）
2. **任务级 patch** `node-agent/qms-task-patch.mjs`
   - 上下文完整：在 base `cordis.patch.yml` 上把 `x-eaagp-session-id`/`x-eaagp-task-id` 写成**显式值**（token 仍走 env，不落盘），生成 `cordis.patch.<taskKey>.yml`（0600）
   - 上下文缺失：**整行移除** `qms-mcp-client` 与 `qms-mcp-tool-scope`（工具不注册，绝不发无归属请求）
   - DSH 子进程退出时清理任务级 patch
3. **接线** `node-agent.mjs`
   - `executeTask` 先解析 QMS 上下文；`ensureDsh` 使用 `qmsContext` 生成任务级 patch 并以其 `args` 启动 DSH
   - 缺失时 WARN（可解释），不使整个 TaskRun 失败
4. **env 标记** `qms-mcp.mjs`：新增 `QMS_MCP_CONTEXT_MISSING`（缺项名，不含值），供排障/测试

## 测试（2026-11-27）
- 新增：`node-agent/test/qms-task-context.test.mjs`、`qms-task-patch.test.mjs`
- QMS 相关：`qms-task-context` + `qms-task-patch` + `qms-mcp-config` = **24/24 PASS**
- node-agent 全量：**287/287 PASS**（`node --test --test-concurrency=1`）
- 打包：`node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-21`（含新文件 allowlist）

## 节点升级步骤
1. 发布包 `eaagp-node-pkg-1.0.0-p1-21.zip` + 卡 0007
2. 节点下载 → 备份 → 停 resident → 解包复制 payload（保留 config/resident.env）→ 启动
3. 验证日志：QMS 上下文完整（sessionId/taskId）；无 `QMS 上下文缺失` WARN
4. 重跑 TaskRun：期望 `tool_invocations.tool_version_id=tool.qms.search_quality_records@1.0.1`、`qms.tool.invoke` PERMIT、3 条真实记录

## 回滚
- 节点包：回退到 `1.0.0-p1-19` 包并重启 resident（保留 config）
- 代码：revert 本提交（node-agent 3 文件 + 2 新模块 + 测试 + 打包 allowlist + package.json）

## 8. 根因证据附录（可复现 / 代码定位）

### 8.1 `__jsExpr` 在 DSH 子进程求值（env 方案本身可用）
- `@deepseek-ai/cordis-plugin-loader`（随 DSH 打包，位于 `app.asar/dsh/node_modules/…`）在 Loader 上挂
  `internal/config` 钩子：`interpolate(fiber.ctx, config)`；`src/config/utils.ts` 的实现是
  `evaluate = new Function('ctx','expr','with (ctx){ return eval(expr) }')`。Loader 只存在于 **DSH 进程**，
  node-agent 只写 JSON patch、从不 import Loader ⇒ 求值发生在子进程，`process.env` 即子进程 env。
- 可复现证据：`node-agent/test/erp-mcp.e2e.test.mjs`（真实 `dsh --profile sdk` + mock MCP）断言 mock 收到的
  每个请求 `authorization === "Bearer <env token>"`，而 patch 里的 Authorization 正是
  `{__jsExpr:'`Bearer ${process.env.ERP_MCP_TOKEN}`'}`、token 只在 DSH 子进程 env。本机执行通过（~2.3s）。
- 反证：`@deepseek-ai/dsh-mcp-client` 的 config schema 是 `headers: z.dict(String)`；若 `{__jsExpr}` 未先求值，
  配置校验会失败、插件不装载、`mcp__qms__*` 工具不存在。真机工具可调用 ⇒ 插值先于校验且成功。

### 8.2 治理面判定（空 sessionId ⇒ SESSION_REQUIRED）
`governance/src/integrations/qms-mcp-http.ts`：
- `requestContextClaims` 读 `x-eaagp-session-id` / `x-eaagp-task-id`（其次 `params._meta`）；
- `loadQmsSessionContext`：`const sessionId = readString(input.sessionId); if (!sessionId) return null;`
- `if (!session) → TOOL_NOT_IN_ROLE_PACKAGE + reasonCode: SESSION_REQUIRED`（与真机错误逐字一致）。
- 注：会话行存在但租户/Manifest/TaskRun 绑定不一致时同样返回 null（同一错误码），所以「头没到」与
  「头到了但绑定不符」在错误码上不可区分——这决定了下面 8.4 的残余不确定性。

### 8.3 `task_run.session_id` 的写入条件
`governance/src/fleet-v1.ts`：`POST /api/v1/task-runs` 只有在 `LEASE_ENFORCEMENT` 为 enforce（默认；仅显式
`shadow` 降级）**且**同时提供 `leaseId` + `marketSessionId` 时才写 `session_id`；列查询为
`SELECT t.* FROM task_run t`。旧节点只把它映射为 `QMS_MCP_SESSION_ID`（`executeTask` → `qmsMcpTaskContextEnv`），
没有任何回查/回退。

### 8.4 残余不确定性（重跑即可定论）
- 任务卡记录的治理面 DB 核实结论是「该 TaskRun 的 `session_id` 非空」。若成立，则 8.2 的空头只能来自
  旧节点包（1.0.0-p1-19 之前的部署/运行态）或运行期 env 未注入，P1-21 的任务级 patch **绕过了 env 传递**，
  因此两种情形都被覆盖。
- 新包在每次任务 spawn 前必打一行可解释日志：
  - 完整：`TaskRun <id> QMS 上下文完整：sessionId=ses.xxx source=task.session_id taskId=run.yyy`
  - 缺失：`TaskRun <id> QMS 上下文缺失（sessionId） <reason>；已尝试 task→task_run_query→lease_tracked；本次不注册 QMS 工具（fail-closed，不发送无归属请求）`
- 若升级后仍出现 `SESSION_REQUIRED`，请先用上面这行日志判断是「节点没解析到」还是「头到了但绑定不符」
  （后者应查 session/lease/tenant 与 `task_run.session_id` 是否一致），再决定下一步；不要凭错误码直接改治理面。

## 9. 本次交付证据（2026-11-27）
- 提交：`455efb6`（代码+测试）、`343eaa9`（节点卡 0007）
- 测试：`node --test test/*.test.mjs` ⇒ **tests 287 / pass 287 / fail 0**
- 打包：`deploy/dist/eaagp-node-pkg-1.0.0-p1-21.zip`
  - sha256 `0537316ac23e5aac2e40fc49362de9a18a2607f78e950636c1433200dcd31eda`（200032 B，72 payload files）
  - `verify-node-pkg`：`verify-node-pkg: PASS`（14 项检查全 PASS，0 secret findings）
- NOT RUN：真机节点升级后的 QMS `tools/call` 复测（需 Manager 执行卡 0007 后再跑 TaskRun）。
