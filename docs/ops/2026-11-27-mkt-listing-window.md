# 受控 Listing 测试窗口执行记录（2026-11-27，P1-20）

## 1. 窗口边界与审批
- Human 批准：**一次有边界的测试变更**，仅临时开放 Listing 写 API；完成后必须关闭
- 变更项：`MARKET_LISTING_ENABLED=true`（仅此一项）
- 原始 `.env.prod` sha256：`ce03f489e39080313dbcc44b3d6ca27cb644c8458b323a670c8077076f9bfb0f`
- 备份：`/opt/eaagp/backups/env.prod.p1-20-window-20261127-111831`

## 2. 执行过程
| 时间（+08） | 步骤 | 结果 |
|---|---|---|
| 11:18:31 | 记录基线 + 备份 env | sha `ce03f489…` |
| 11:18:31 | 追加 `MARKET_LISTING_ENABLED=true`，仅重建 governance | 健康 200 |
| 11:18:53 | 创建 Listing `lst_3e73aa65652b469e`（tenant-a，publisher 00002018） | 201，`lrev_001` |
| 11:19:06 | 冻结 source（rolePackage/release/evaluation flags） | PUT 200 |
| 11:19:15 | 修正 `evaluationStatus=PASSED` 并提交 | **202** → status `IN_REVIEW`，`lrev_002` |
| 11:19:15 | SEC 审批创建 | `apr.mwyex4t1.e3dd016ab98947f6` **PENDING**（required=1，received=0） |
| 11:24 左右 | 撤回审批尝试（requester） | **409 `APPROVAL_WITHDRAWAL_DISABLED`**（SEC 撤权默认关闭） |
| 11:24 左右 | 关闭窗口：删除 `MARKET_LISTING_ENABLED`，重建 governance | **sha 恢复 `ce03f489…`（与基线一致）** |
| 11:24 左右 | 写 API 关闭验证（admin JWT） | **403 `FEATURE_DISABLED`** ✅ |

## 3. 结果
- ✅ 窗口按边界关闭；`.env.prod` 与基线**逐字节一致**；`healthz=200`
- ✅ 只创建 1 个 Listing（未发布）；无 Grant/Session 创建
- ⚠️ **场景 B 会话链阻塞于 SEC 审批控制**：
  - 审批 `PENDING`（requester=00002018）；SEC **SoD 禁止申请人自批**
  - 测试环境**无第二审批人身份**（SEC `sec.approval.decide` 权限）
  - 撤权开关 `sec.approval.withdraw` 默认关闭 → 无法由申请人撤回
  - 审批 24h 后自动过期（`expires_at=2026-11-28 03:19:15Z`）；Listing 保持 `IN_REVIEW`（未发布，无生产暴露）
- 结论：这是 **SEC 审批控制生效**，不是缺陷；需 Human 提供第二审批人或批准测试用审批身份

## 4. 排障/重跑
- 重跑窗口脚本：`deploy/p1-20-mkt-window-stage{1,2,3}.mjs`（容器内运行）
- 关闭步骤：删除 env 行 + `docker compose up -d --no-deps governance` + 403 验证
- 未删除 Listing/审批（作为证据；24h 自动过期）

## 5. NOT RUN
- Grant 创建（需 Listing PUBLISHED）
- E-01 会话、Manifest TOOL Entry 验证、工具调用
- 节点 QMS_MCP 启用（另行节点卡 0006）

## 6. 下一步（需 Human 决策）
1. 提供第二审批人（具备 `sec.approval.decide` 的测试账号）→ 完成 approve/publish/grant/session
2. 或授权一次“测试审批种子”变更（新增测试审批人/临时审批能力）——需另行批准与回滚
3. 节点卡 0006（QMS_MCP 开关）可先做：验证 RIT/注册；`tools/call` 仍需有效会话

## 10.2 场景 B 会话链（2026-11-27 11:30）
- Listing v2 `lst_8a21f8800cab432b`（PUBLISHED，capabilityManifest 含 QMS tool）→ SEC 审批（测试审批人种子，已清理）
- Grant `agr.mwyf5p77c73664ee1514` **ACTIVE**（tools=[tool.qms.search_quality_records@1.0.1]，subject pos.e37.quality）
- 会话 `ses.1795750040057.d7941bb6` **READY**，SessionManifest 200：TOOL Entry version=1.0.1、digest=`sha256:80039f36…`、delivery=GATEWAY
- 修复：RolePackage policies 缺 `policyVersion` 导致 ReleaseManifest POLICY Entry version=null（会话 MF_INVALID_ENTRY）→ 补 `policyVersion=1.0.0` 并重签 ReleaseManifest（`rmf.1795750030523.0c36bd1b`）
- 窗口：已关闭（`.env.prod` sha 恢复 `ce03f489…`，`MARKET_LISTING_ENABLED` 移除）；测试审批人 `test.approver.p1-20` 已删除（0 行）
- 遗留测试数据：2 个 PUBLISHED 测试 Listing（lst_3e73…/lst_8a21…）、Grant ACTIVE、Session READY（作为证据保留）
- 节点：任务卡 0006（`QMS_MCP_ENABLED=true`）已发布，待节点窗口 → 注册后真机 tools/call

## 10.3 节点 QMS MCP 注册成功 + TaskRun 阻塞发现（2026-11-27 11:40）
- 节点卡 0006 执行成功：`qms MCP registration enabled`、`QMS MCP endpoint probe ok: tools=1`、`mcp__qms__qms_search_quality_records_1fd2ccbc2400` 已注册；RIT source=rit；无 401/LEGACY。
- 尝试创建 Assignment `asg.1795750681335`（dsh.win.1 / role.qms-e2e / release rel.1795746714033）：
  - 节点回报 `state=drift`，`last_error="one DSH process cannot activate Assignments with different target Releases"`
  - 原因：节点已有 3 个旧 Assignment（`asg.e3.001`/`asg.e37.001`/`asg.p07.e2e1`，各自不同 Release），与 QMS Release 冲突
- 结论：真机 `tools/call` 前置 = 节点**单一目标 Release**收敛。需要二选一：
  1. 退役/删除旧测试 Assignment（controlled），使节点收敛到 `rel.1795746714033`；
  2. 把 QMS 工具并入既有 Release（重建 RolePackage/Release/Manifest/Listing/Grant/Session 链）
- 当前 TaskRun 未创建；`tool_invocations` 无 QMS 行（预期）

## 10.4 网关 QMS 白名单 + 真机调用进展（2026-11-27 12:02）
- Human 批准：`GATEWAY_MCP_ALLOW=erp:*,qms:*`（原 `erp:*`）；备份 `/opt/eaagp/backups/env.prod.gateway-qms-20261127-115753`；重启 governance 健康 200
- TaskRun `run.1795751900423`（session `ses.1795751406585.77c61748`/lease `lease.1795751406585.f7f7cff5`）→ 节点执行
- Agent 已调用 `mcp__qms__qms_search_quality_records_1fd2ccbc2400`：
  - 首次（配置前）：`denied by gateway policy`（`erp:*` 不含 qms）
  - 配置后：请求到达 `POST /api/v1/integrations/qms/mcp`（HTTP 200/202），但工具返回
    `TOOL_NOT_IN_ROLE_PACKAGE: QMS tool calls require a server-verified SessionManifest and a TaskRun (x-eaagp-session-id / x-eaagp-task-id)` `reasonCode=SESSION_REQUIRED`
  - 即 **sessionId/taskId 头未随 DSH MCP 客户端到达治理面**（node 任务上下文 env 注入未生效/未传）
- 结果：`tool_invocations` 仍 0；TaskRun `AWAITING_REVIEW`
- 结论：最后缺陷定位在 **node-agent QMS 任务上下文 env → DSH MCP headers**（P1-16/P1-19 联调），非治理面/工具链
- 待办：P1-21（node 侧修复 + 重新打包/升级）后重跑
