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
