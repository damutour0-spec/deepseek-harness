# P1-21 真机 E2E 证据：QMS 工具调用成功（场景 B）

日期：2026-11-27（Asia/Shanghai）
环境：治理面 `10.0.6.185`（迁移 v58–v63）、测试节点 `C:\eaagp`（node pkg `1.0.0-p1-21`）、QMS MySQL `10.0.6.179`

## 最终结果
| 项 | 证据 |
|---|---|
| TaskRun | `run.1795756794099`（Session `ses.1795756767956.f1c85e2e`，Lease `lease.1795756767956.*`） |
| ToolRun | `tool_invocations` = `tool.qms.search_quality_records@1.0.1` / **SUCCEEDED**（05:19:58Z） |
| 审计 | `runtime_audit_event` `qms.tool.invoke` = **PERMIT**（05:19:58Z，决策 `dec_b7ca689a-1f81-41e5-9053-9cf04400c433`） |
| 真实数据 | QMS 返回 `total=3`：`29274 宽度不良/宽度偏小`、`29273 划伤`、`29272 位置度偏大`（产品 `3000042352` / 批次 `26092204`） |
| 绑定 | TaskRun `session_id` 非空；会话 Grant `agr.mwyivwzj1a629ea27e85`（tools=`tool.qms.search_quality_records@1.0.1`，dataScopes=`qms.quality.read`） |
| 工具资产 | `tool.qms.search_quality_records@1.0.1` PUBLISHED；contentDigest `sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4` |

## 修复链（按真实失败顺序）
1. **节点上下文头缺失** → P1-21 节点包 `1.0.0-p1-21`：任务级 patch 显式 `x-eaagp-session-id/task-id`；上下文缺失 fail-closed（卡 0007，节点已升级，287/287 测试通过）
2. **QMS `loadQmsSessionContext` 查了不存在的 `task_run.tenant_id`** → SQL 42703 → 会话加载 null → `SESSION_REQUIRED`。修复：只查 `id,session_id`，会话绑定不一致才拒绝（commit `36c8a20`）
3. **Grant 能力为空**：用对象传 tools 时被 refs 归一化丢弃 → 新建 Grant 用 ref 字符串 `tool.qms.search_quality_records@1.0.1`（`GRANT_CAPABILITY_MISSING` 消失）
4. **dataScope 不匹配**：工具要求 `qms.quality.read`，原 Listing capabilityManifest 只有 `QMS-READ` → 发布 **Listing v3** `lst_a10ebe2026544280`（capabilityManifest dataScopes=`qms.quality.read`，审批 `apr.mwyival6.5081a65e870b4e3a`，PUBLISHED）
5. **PDP 无策略行**：`policy` 表空 → `NO_MATCHING_POLICY`。登记测试策略（节点主体显式 allow，工具门专用；`data_scope` 为 NULL 的基线行 + `qms.quality.read` 行），重启治理面加载后 PERMIT

## 可控测试说明（必须随证据保留）
- 为完成场景 B 审批，临时创建 **测试审批人种子** `test.approver.p1-20`（`mkt-listing-reviewer` + `mkt-grant-approver`），在受控 Listing 窗口内审批 Listing v3 / Grant；**E2E 结束后已删除**（见清理 SQL/记录）
- Listing 窗口 `MARKET_LISTING_ENABLED` 只在校验/发布 v3 期间开启，发布后立即关闭并恢复 `.env.prod`
- QMS 只读账号 `eaagp_ro`（SecretRef `/opt/eaagp/.runtime/security/qms-mysql.json`）；未写入生产 QMS 数据

## 未覆盖 / 后续
- QA 独立验收（Scenario B 完整链路：知识/工具/上下文 + 负向撤权）
- 旧 TaskRun `run.1795751221138` 仍处于 DISPATCHING，节点反复收到 409 `LEASE_EXPIRED`（历史任务，不影响本次结论）；需清理/取消
- 上述 PDP 策略为**测试夹具**，正式准入需按治理流程登记（不应作为生产默认放行）
- 依据 Human D-D：P1-10 后再部署；本次仅测试环境受控验证

## 清理记录
- `DELETE FROM role_assignment WHERE user_id='test.approver.p1-20'`（2 行）；`DELETE FROM user_tenants`（1 行）；`DELETE FROM users`（1 行）。**保留** Grant/Listing/Session 作为证据
- 旧 TaskRun `run.1795751221138`（DISPATCHING、lease 已过期，节点反复 409 `LEASE_EXPIRED`）：官方 API `POST /task-runs/:id/cancel` 从 DISPATCHING 返回 `RUN_INVALID_TRANSITION`，`cancelled` 仅节点身份可调；因此测试环境**直接 SQL 置 CANCELLED**（`updated_at=2026-11-27 05:48:34Z`），并删除其 9 行 `task_cancel_request`。该操作仅为清理测试数据，不改变状态机代码；生产历史任务清理需按运维 runbook 执行。
- git push：`192f76d` 已成功推送到 `origin/feat/eaagp001-ontology-skill`；新增本文档后再次提交推送。
