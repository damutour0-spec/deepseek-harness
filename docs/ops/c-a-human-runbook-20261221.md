# C-A 人工审批/会话到位后的执行 Runbook（2026-12-21）

> 依据：Owner 2026-12-21 批准 C-A（tenant-a + 测试资产/身份 + 真实 Listing/Grant/撤销/访问验证）。
> **2026-12-21 14:16 CST 市场写窗口已开**：`MARKET_LISTING_ENABLED=true`、`MARKET_GRANT_ENABLED=true`（见 `docs/ops/c-a-market-window-20261221.md`）；尚未创建 Listing/Grant（需刘/黄/郑人工操作）。

## 0. 当前前置（必须先满足）
| 前置 | 现状 | 需要 |
|---|---|---|
| 市场写开关 | ✅ **已开**（2026-12-21 14:16 CST）；`MARKET_LISTING_ENABLED=true`、`MARKET_GRANT_ENABLED=true` | 用完按 `c-a-market-window-20261221.md` 关闭；不长期开着 |
| 人类会话 | Agent 无 admin/审批会话；需企业微信 OAuth | 刘/黄/郑用**企业微信客户端**登录 `https://eaagp.lcetron.com:4433/console/` |
| 测试租户 | `tenant-a`（唯一） | Owner 已按推荐确认 |
| 测试资产 | 见步骤 A；建议使用固定夹具 `TEST_FIXTURE_FOUR_EYE_20261201`（含 QMS 工具） | 发布/审批 |
| 节点 | `node.win.1` 在线；`node-ui-verify-01` 离线 | 用 `node.win.1`（生产节点）需 Owner 明确；或起测试节点 |
| 跨租户负向 | 仅 tenant-a，无 tenant-b | Owner 指定第二测试租户/夹具，或**书面豁免** |
| QMS 真实工具 | 固定夹具有 `tool.qms.search_quality_records@1.0.1` | 确认 QMS 环境可用/受控窗口 |

## 1. 人员与账号
| 账号 | 角色 | 用途 |
|---|---|---|
| 刘国良 `00002018` | admin + mkt-grant-approver | 发布/提交、申请/授权 |
| 黄国庆 `00001509` | admin + mkt-listing-reviewer | 第一审批人 |
| 郑茂 `10043051` | mkt-listing-reviewer + mkt-grant-approver | 第二审批人（与黄不同人） |

> 四眼：审批人不能是申请人/发布人；同一审批不能同人重复。

## 2. 步骤 A：发布测试 Listing（推荐固定夹具页）
> **2026-12-21 14:40 现场注意**：刘已创建 `lst_f2dccae28a12430c`（IN_REVIEW，approval `apr.mxww9l1y.424c8e3f1b1a4c03` 已 2/2 APPROVED），但离开夹具页后丢失 listingId，页面无法按 ID 恢复；**该 listing 暂不发布**。需重新创建并保持页面不离开；旧 listing 后续 unlist/清理。
> 操作要点：刘保持夹具页；黄/郑用各自设备/会话在 SEC 双票审批；刘只点页面「刷新」不要点左侧导航/重置；审批 2/2 后按钮才可用。

1. 刘登录控制台 → 左侧「任务、岗位与发布」→ **「Listing 固定夹具」**
2. 点 **创建夹具 Listing** → 生成 `TEST_FIXTURE_FOUR_EYE_20261201`（含 `tool.qms.search_quality_records`）
3. 点 **提交审核** → 生成 approval（记录 listingId / revisionNo / approvalId）
4. 黄、郑分别进入 **「SEC 双票审批」**，对同一 approval 各投 **APPROVE**（必须两名不同审批人，且不是刘）
5. 审批 `APPROVED` 后，刘回到 **「Listing 固定夹具」** 点 **发布 Listing**
6. 记录：listingId、revisionNo、revisionDigest、approvalId、发布结果

> 备选：`lst_0a10a613a61b4420` 已是 IN_REVIEW、approval `apr.mx41brqz…` PENDING；但控制台只有固定夹具页有发布按钮，通用 Listing 发布需 API，不推荐作为纯 UI 路径。`lst_3e73…` 是 UNLISTED 且 approval STALE，需重新提交，步骤更多。

## 3. 步骤 B：申请/批准/激活 Grant
1. 刘（或授权申请人）→「能力申请」→ 选择刚发布的 Listing + 精确 revision
2. 主体选 **`pos.e37.quality`**（质量异常分析岗）；能力子集只选测试所需（QMS 工具、知识）
3. 创建申请 → **提交审批**：同事务创建 Grant（`PENDING_APPROVAL`）+ SEC approval
4. 黄、郑在「SEC 双票审批」对 Grant approval 各投 APPROVE（不同人、非申请人）
5. 审批 `APPROVED` 后，到 **「UsageGrant 使用权」** 点 **消费审批事实并激活**，Grant 变 `ACTIVE`
6. 记录：applicationId、grantId、approvalId、approval payloadHash、Grant 状态

## 4. 步骤 C：真实 Session / QMS 工具（B 线执行）
1. 用 `node.win.1`（或经批准测试节点）与 `pos.e37.quality` 对应主体建立 Session/装载
2. 调用 `tool.qms.search_quality_records`（经 gateway/PDP/PEP）
3. 采集：Decision/Policy ID、Grant epoch、Lease、Session、工具结果、审计、无 5xx/未授权 200

## 5. 步骤 D：负向与撤销
| 负向 | 做法 | 期望 |
|---|---|---|
| 无权限主体 | 用另一岗位/Grant 外主体访问 | DENY/403；不产生越权数据 |
| 撤销后访问 | 在「UsageGrant 使用权」填理由撤销 Grant | 新调用 DENY；旧 ALLOW 不重放；会话/租约按策略终止 |
| 跨租户 | **无 tenant-b，当前 NOT RUN** | 需 Owner 第二租户或书面豁免；不得假称 PASS |

## 6. 清理
- 撤销测试 Grant；unlist 测试 Listing（或保留必要证据）；记录审计
- 关闭 `MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` 窗口（恢复原状）
- 不改历史 TaskRun/Release/Decision；不删审计

## 7. 证据包
- Approval/Grant/Application IDs、Listing/Revision digest
- Decision/Policy/epoch/Lease/Session/QMS 结果
- 负向请求/响应、审计行、撤销前后对比
- 开关窗口起止、操作人/时间、清理结果
- 未执行项标 NOT RUN（尤其跨租户如豁免）

## 8. 当前结论
**C-A 仍 BLOCKED**：即使人工会话到位，**市场写开关未开**（需要 Owner 单独批准生产 env 变更）；另有跨租户/测试节点/QMS 环境待确认。未执行任何写入。
