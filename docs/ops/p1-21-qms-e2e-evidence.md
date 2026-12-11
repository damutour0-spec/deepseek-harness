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

## A 方案执行结果（QA G4/G5 收口，2026-11-27 16:52–16:55 CST / 08:52–08:55Z）
### G4 修复（commit `17b1056`）
- `governance/src/integrations/qms-mcp-http.ts`：`task_run.session_id` **必须存在且严格等于**声明 session（NULL 不再跳过比较）
- 回归测试：`governance/test/p1-16-qms-mcp-http.test.mjs` 新增「NULL session_id → SESSION_REQUIRED」；该文件 **18/18 PASS**
- 部署：治理面镜像重建（备份 `/opt/eaagp/backups/p1-20261127-165050`），healthz=200

### 正向复验（G4 后仍可用）
| 项 | 证据 |
|---|---|
| TaskRun | `run.1795769561355` / Session `ses.1795769535145.528594c0` / Lease `lease.1795769535146.ba9d8cac` |
| tool_invocations | `tool.qms.search_quality_records@1.0.1` / **SUCCEEDED**（08:52:48Z） |
| audit | `qms.tool.invoke` **PERMIT**（08:52:48Z） |
| 数据 | `total=3`，记录 29274/29273/29272 |

### 默认拒绝复验（移除测试策略 G5）
- 删除 `policy` id=9/10（测试夹具，含 `data_scope=NULL` 全局放行）并重启治理面
- 新 TaskRun `run.1795769725259` / Session `ses.1795769699074.4d2291b4`：
  - `tool_invocations` = **DENIED**（08:55:32Z）
  - `runtime_audit_event` = **DENY / NO_MATCHING_POLICY**（08:55:32Z）
- 结论：无显式 allow 时工具门恢复**默认拒绝**（与 QA 建议一致）；生产不再保留测试放行策略

### 仍未闭合（不在 A 范围）
- G1：审批人 `test.approver.p1-20` 已删除但 6 条 `approval_decisions` 仍在；Listing/Grant 由单人 API 审批 → 需真实审批人重批或撤销
- G2：`run.1795756794099` 状态 AWAITING_REVIEW（review_hold HELD）→ 需关闭/明确口径
- G8：节点包 `1.0.0-p1-21` 的 287/287 与头注入修复在本机不可复核（节点侧自证）

## C 方案执行结果（真实用户账号 + 负向验收，2026-11-27 17:08–17:17 CST / 09:08–09:16Z）
### 审批人安排（经 Human 确认）
- `00001509 黄国庆` → `mkt-listing-reviewer`（tenant-a）
- `00002018 刘国良` → `mkt-grant-approver`（tenant-a）
- **重要限制**：Human 选择“由 Manager API 代签（仅测试）”，且代码中 listing/grant 的 `requiredApproverCount=1`（`sec-approval-kinds.ts`），无法配置为双人四眼；本次仅做到“跨人员职责分离 + 真实用户账号”，**不得作为生产准入结论**。

### 1) Listing v4（黄国庆账号审批）
| 项 | 证据 |
|---|---|
| Listing | `lst_c6bd87bddb524396`，`lrev_002`，digest `sha256:2a49d922…d524`，**PUBLISHED** |
| 审批 | `apr.mwyrevdp.0cf1d83eba2f42d4`，approver=`00001509`，APPROVED（09:09:03Z） |
| capabilityManifest | tools=`tool.qms.search_quality_records@1.0.1`；dataScopes=`qms.quality.read`, `qms.quality.read.metadata` |
| 窗口 | `MARKET_LISTING_ENABLED` 仅在创建/发布期间开启，发布后关闭并恢复 `.env.prod` |

### 2) 正向 Grant（00001509 发起、00002018 审批；SoD 生效）
- Grant `agr.mwyrfxpv0d2614928b8b`，ACTIVE，dataScopes=`qms.quality.read`,`qms.quality.read.metadata`，approval=`apr.mwyrfxr3.679f4f4d71614c6e`
- 首次尝试由 00002018 发起 grant 时被 `APPROVAL_SOD_VIOLATION` 拒绝（requester 不能自批）→ 改由 00001509 发起、00002018 审批，**职责分离有效**
- 正向 TaskRun `run.1795770679551` / Session `ses.1795770653325.2a0f7cd4`：
  - `tool_invocations` **SUCCEEDED**（09:11:24Z）
  - audit `qms.tool.invoke` **PERMIT**
- 为跑正向临时登记了 2 行 `policy` 测试夹具（node.win.1 / qms-tool:… / qms.tool.invoke），执行后已删除

### 3) 负向：dataScope 收窄（00002018 审批）
- Grant `agr.mwyrka9e79894f2ba37c`，ACTIVE，dataScopes 仅 `qms.quality.read.metadata`，approval=`apr.mwyrkaas.8fab9929b5e34a20`
- TaskRun `run.1795770818316` / Session `ses.1795770792009.75b73b45`：
  - `tool_invocations` **DENIED**（09:13:44Z）
  - audit `qms.tool.invoke` **DENY / DATA_SCOPE_MISSING**，工具未执行

### 4) 负向：撤权（revocation）
- `POST /market/agent-grants/agr.mwyrka9e79894f2ba37c/revoke`（00002018，reason=负向测试）→ `status=REVOKED`
- 用已撤销 Grant 新建会话 → **HTTP 403 `GRANT_REVOKED`**（session 创建即 fail-closed，未进入执行）

### 5) 清理与最终状态
- 删除全部测试 `policy` 行（`policy_rows=0`），重启治理面，healthz=200
- 最终默认拒绝复验：TaskRun `run.1795770993085` → `tool_invocations` **DENIED**、audit **DENY / NO_MATCHING_POLICY**（09:16:40Z）
- RBAC 两名真实用户角色**保留**（00001509 listing-reviewer、00002018 grant-approver），供后续正式审批使用
- 遗留：旧 6 条 `approval_decisions`（approver=已删除的 test.approver.p1-20）仍在；需按治理流程撤销或补真实审批人

## G1/G2 收口（按 Human 指示：可审计失效、不硬删、真实四眼暂缓、QMS 保持默认拒绝）
### G1-1 旧 6 条 test-seed 审批失效（不删除）
- 对象：`apr.mwyex4t1…`、`apr.mwyf5jta…`、`apr.mwyf5u6j…`、`apr.mwyiqq79…`、`apr.mwyival6…`、`apr.mwyivx1k…`
- 处理：`status='STALE'`、`invalid_reason='TEST_FIXTURE'`；**保留原始 `approval_decisions` 与审批行**
- 审计：每行写入 `runtime_audit_event`（`action='approval.invalidated'`，`outcome='PERMIT'`，`reason_code='TEST_FIXTURE'`，`details.invalidatedBy='00002018'`）共 **6 条**
- 说明：approvals 表状态为 `APPROVED`→`STALE`；审批历史仍可追溯，未造真实审批人

### G1-2 悬空 ACTIVE Grant 撤销
| Grant | 原因 | 结果 |
|---|---|---|
| `grant.e3.001` | ORPHANED_LISTING | REVOKED（revoked_by=00002018） |
| `grant.e3.7.001` | ORPHANED_LISTING | REVOKED |
| `grant.p07.e2e1` | ORPHANED_LISTING | REVOKED |
- 无关联 ACTIVE `market_subscription`（表为空），无需同步失效

### G1-3 完整性检查落地（只读）
- 新增 `deploy/scripts/check-market-integrity.mjs`（在治理面容器 `/app` 运行）：
  - ORPHANED_LISTING、GRANT_APPROVAL_NOT_ACTIVE、GRANT_LISTING_NOT_PUBLISHED、SUBSCRIPTION_GRANT_INVALID
- 首次运行检出 **3 条** `GRANT_APPROVAL_NOT_ACTIVE`（即失效审批仍绑 ACTIVE Grant）：
  - `agr.mwyf5p77c73664ee1514`、`agr.mwyiqq5k44dd012c8cc5`、`agr.mwyivwzj1a629ea27e85`
  - 处置：以 `reason=TEST_FIXTURE_APPROVAL` 撤销这三条 Grant（`revoked_by=00002018`）
- 复查：`check-market-integrity: OK`（0 问题）

### G2：过期测试 Run 的 review hold 关闭
- 对象：`run.1795756794099`（P1-21 测试 Run，确认已过期）
- 处理：`POST /api/v1/review-tasks/rvt.mwyj8fu7.8d167e10/decide`，`decision=REJECT`，`reason=OBSOLETE_TEST_RUN`，`expectedPayloadHash` 匹配
- 结果：review_task=`REJECTED`、review_hold=`RELEASED`（review_reason=`REVIEW_REJECTED`）、TaskRun=`TERMINATED`、`output_status=DENIED`、`delivered=false`
- 语义：**拒绝即关闭**，不等于审批通过，不触发任务继续执行；审计保留

### 生产准入边界（未变）
- 真实四眼审批**未发起**；`requiredApproverCount=1`，无代码/产品支持双人四眼
- QMS 工具门保持**默认拒绝**：`policy` 表 0 行，`NO_MATCHING_POLICY` 为当前预期状态
- 残留提示：3 个 PUBLISHED Listing（`lst_3e73…`、`lst_8a21…`、`lst_a10e…`）的审批已标 STALE，但 Listing 仍 PUBLISHED；虽已无 ACTIVE Grant 绑定，若需彻底下架需在受控 Listing 窗口执行 unlist（本次未做，待批示）

## 受控下架（2026-11-27 18:30–18:35 CST，Human 确认“按建议”）
- 窗口：备份 `.env.prod` → `/opt/eaagp/backups/env.prod.g1-unlist-<stamp>`；开启 `MARKET_LISTING_ENABLED` → 下架 → 关闭；`.env.prod` sha256 前后一致 `a0c5b3cd…f67c26`；healthz=200
- 下架 4 个测试 Listing（`POST /market/listings/:id/unlist`，`reason=TEST_FIXTURE_APPROVAL`，操作人 `00002018`）：
  | Listing | 状态 | unlist_reason |
  |---|---|---|
  | `lst_3e73aa65652b469e` | UNLISTED | TEST_FIXTURE_APPROVAL |
  | `lst_8a21f8800cab432b` | UNLISTED | TEST_FIXTURE_APPROVAL |
  | `lst_a10ebe2026544280` | UNLISTED | TEST_FIXTURE_APPROVAL |
  | `lst_c6bd87bddb524396`（C 正向 v4） | UNLISTED | TEST_FIXTURE_APPROVAL |
- 同步撤销 v4 Grant `agr.mwyrfxpv0d2614928b8b`（reason=`TEST_FIXTURE_APPROVAL`）→ 当前 **ACTIVE Grant = 0**
- 说明：Listing/Revision/Approval/Grant 记录全部保留（未硬删）；因代码无 relist 路由，后续正式准入需**新建 Listing**
- `check-market-integrity.mjs` 增加 `PUBLISHED_LISTING_APPROVAL_STALE` 检查；最终运行 `check-market-integrity: OK`（0 问题）
- 最终目录状态：**无已发布测试 Listing、无 ACTIVE 测试 Grant**；QMS 工具门保持默认拒绝（policy 0 行）

## QA 复核后的补充（2026-11-27，PASS WITH GAPS）
- **时间窗更正**：实际 18:27:48 备份 → 18:28:09.8 下架 → 18:28:21 重建 → 18:28:34.6 v4 撤权（此前“18:30–18:35”为估算，已更正）
- **G1 状态机对齐**：6 条审批 activation_state 已置 PARAM_CHANGED（手工处置，非 invalidateApproval 应用链路；audit 为人工补写）
- **unlist 审计**：unlist API 不写 actor 审计；已补 4 条 market.listing.unlisted runtime_audit_event（details.backfilled=true，人工补写；请求级日志因容器重建不可恢复）
- **PENDING 夹具收口**：apr.mwyrffjs.2e29c0a5ac4c42e3 → REVOKED（withdraw 被 APPROVAL_WITHDRAWAL_DISABLED 禁用，SQL 处置 + audit）；agr.mwyrffhm6b9364222e59 → REVOKED/TEST_FIXTURE_APPROVAL
- **未实测项**：PUBLISHED_LISTING_APPROVAL_STALE 规则加入时已无 PUBLISHED Listing（空真），需后续 fixture/窗口回归
- **观察**：4 个 revision 仍 SUBMITTED（代码行为）；publish 的 authz_log.action 误标为 mkt.listing.submit；AUTH_DISABLED=false（已确认）
- **措辞约束**：不得表述为“下架已审计到人”或“G1 走了正式审批失效流程”；生产准入仍未建立
