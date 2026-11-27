# EAAGP 二期 P1 场景 B 收口报告（2026-11-27）

- 状态：**技术验证完成（PASS WITH GAPS）；生产未准入（NOT ADMITTED）**
- 分支：`feat/eaagp001-ontology-skill`（HEAD 以最终提交为准，见 §7）
- 依据：Human 决策 D-A/D-B/D-D…D-J；P1 Task Order；P1-20/P1-21 执行记录
- 验收人：QA 独立复核（只读）`d571d1a3`；结论 **PASS WITH GAPS**

## 1. 场景 B 技术结果（真机）
| 项 | 证据 |
|---|---|
| TaskRun | `run.1795756794099`（Session `ses.1795756767956.f1c85e2e`） |
| ToolRun | `tool_invocations` = `tool.qms.search_quality_records@1.0.1` **SUCCEEDED** |
| 审计 | `runtime_audit_event` `qms.tool.invoke` **PERMIT** |
| 真实数据 | QMS MySQL 返回 `total=3`：29274 宽度不良 / 29273 划伤 / 29272 位置度偏大 |
| 失败链（旁证） | `SESSION_REQUIRED`×5 → `GRANT_CAPABILITY_MISSING`×2 → `DATA_SCOPE_MISSING`×1 → `NO_MATCHING_POLICY`×4 → `PERMIT` |

## 2. 修复链
1. 节点 P1-21：任务级 patch 显式 session/task 头；上下文缺失 fail-closed（node pkg `1.0.0-p1-21`，卡 0007，287/287 测试）
2. 治理面 `loadQmsSessionContext` 查询不存在的 `task_run.tenant_id`（42703）→ `SESSION_REQUIRED`；修复 commit `36c8a20`
3. Grant 能力需 ref 字符串；tools/dataScopes 与 Listing capabilityManifest 对齐（Listing v3/v4）
4. PDP 显式 allow 策略（测试夹具，已删除）→ PERMIT
5. QA 发现 G4：`task_run.session_id` 为 NULL 时归属可伪造；修复 commit `17b1056`（必须非空且严格相等）+ 回归用例

## 3. C 方案（真实用户账号 + 负向验收）
| 项 | 证据 |
|---|---|
| Listing v4 | `lst_c6bd87bddb524396`（审批 `00001509`，API 代签） |
| 正向 Grant | `agr.mwyrfxpv0d2614928b8b`（00001509 发起、00002018 审批；SoD 拒绝自批） |
| 正向 TaskRun | `run.1795770679551` → SUCCEEDED / PERMIT |
| dataScope 收窄 | Grant `agr.mwyrka9e79894f2ba37c` → `run.1795770818316` **DENY / DATA_SCOPE_MISSING** |
| 撤权 | 撤销上述 Grant → 新会话 **403 GRANT_REVOKED** |
| 最终默认拒绝 | 移除策略 + 重启 → `run.1795770993085` **DENY / NO_MATCHING_POLICY** |

## 4. G1/G2/目录收口
- 6 条 test-seed 审批 → `STALE` + `invalid_reason=TEST_FIXTURE`；原始 `approval_decisions` 保留；写入 6 条 `approval.invalidated` 审计
- 3 条悬空 Grant → REVOKED / `ORPHANED_LISTING`
- 3 条夹具 Grant → REVOKED / `TEST_FIXTURE_APPROVAL`
- 4 个测试 Listing → **UNLISTED** / `TEST_FIXTURE_APPROVAL`；v4 Grant 同步 REVOKED
- PENDING 夹具 `agr.mwyrffhm…`/`apr.mwyrffjs…` → 已收口（withdraw 被 feature flag 禁用，SQL 置 REVOKED + audit）
- G2：`run.1795756794099` review_task `REJECTED`（`OBSOLETE_TEST_RUN`）、hold `RELEASED`、TaskRun `TERMINATED`/`DENIED`/`delivered=false`，无继续执行
- 完整性巡检：`deploy/scripts/check-market-integrity.mjs` → **OK（0 问题）**
- 最终：`ACTIVE Grant=0`、`PUBLISHED Listing=0`、`policy=0`、QMS 工具门默认拒绝

## 5. QA 复核结论（PASS WITH GAPS）与已知残留
**PASS**：11 项功能断言全部成立；无残留授权路径。

**GAPS（已处置或登记）**
| 编号 | 问题 | 处置 |
|---|---|---|
| P1-1 | Listing unlist 无 `unlisted_by`/审计事件，操作人不可独立验证 | 已补 4 条 `market.listing.unlisted` 审计（`details.backfilled=true`，人工补写）；代码修复列入后续 |
| P1-2 | 6 条审批失效未走应用 `invalidateApproval`，`activation_state` 仍 ACTIVATION_PENDING | 已将 `activation_state` 对齐 `PARAM_CHANGED`；明确为手工处置、非应用链路 |
| P2-1 | PENDING 夹具残留 | 已 SQL 置 REVOKED + audit（withdraw 被禁用） |
| P2-2 | 文档时间窗偏差 | 已在证据文档更正为 18:27:48–18:28:35 CST |
| P2-3 | `PUBLISHED_LISTING_APPROVAL_STALE` 规则未被真实命中 | 登记为后续回归用例/窗口验证项 |

**P3 观察（非本次缺陷）**：revision 仍 `SUBMITTED`（代码如此）；publish 的 `authz_log.action` 误标为 `mkt.listing.submit`；`AUTH_DISABLED=false`（已确认）。

## 6. 生产准入边界（明确 NOT ADMITTED）
- 真实四眼审批**未实现**：`sec-approval-kinds.ts` 中 listing/grant `requiredApproverCount=1`；本次审批为 Manager API 代签（即使使用真实用户账号），**不得作为生产准入**
- QMS 工具门保持**默认拒绝**；`policy` 表为空
- 正式启用前置：产品定义四眼语义 → 代码支持 `requiredApproverCount=2` + 异主体校验 → 新建 Listing 并按治理流程登记策略 → Gateway/PEP 执行检查 → 正向/拒绝/跨租户/无身份/审计验证
- 本次所有 Grant/Listing/Approval 记录保留（未硬删），可追溯；Listing 已 UNLISTED，代码无 relist 路由，后续需**新建 Listing**

## 7. 交付与证据
- 代码/文档提交：`455efb6`、`343eaa9`、`a24ec6b`、`3d18b5e`、`36c8a20`、`17b1056`、`e8f81f6`、`99c5775`、`f4b8152`、`3b37d68`、`ec91bac`、`e9c3f52`（以远端分支为准）
- 证据文档：`docs/ops/p1-21-qms-e2e-evidence.md`
- 完整性脚本：`deploy/scripts/check-market-integrity.mjs`
- 复现脚本：`deploy/p1-21-*.mjs`
- QA 报告：本文件 §5 摘要（原始报告由 QA 子代理提交）
- 节点卡：`docs/ops/node-task-0007-qms-context-p1-21.md`（已执行，报告 SUCCESS）

## 8. 结论
- **场景 B 技术链路：PASS（真机证据成立）**
- **生产准入：NOT ADMITTED（等待四眼机制 + 正式策略登记）**
- **历史测试数据：已可审计收口（无 ACTIVE 测试 Grant、无 PUBLISHED 测试 Listing、无放行策略）**
- 建议下一步：QA 归档本报告；产品/架构排期四眼机制与 Listing 审计缺口（P1-1/P1-2/P2-3）；按正式流程重新创建 Listing 与策略
