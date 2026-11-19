# 截图证据 — FLT 模块

- 文档状态：`proposed`（待 Human 评审点二）
- 来源：可交互原型 [`prototype/flt-prototype.html`](./prototype/flt-prototype.html) 的**实机渲染**（Microsoft Edge Headless，`--headless=new`，1440×900，DPR=1）
- 目录：[`assets/`](./assets/)
- **证据边界**：截图为演示数据的原型渲染，**不是**后端联调、真实 mTLS、真实验签或验收证据；不能据此声明 AC-1/AC-2/AC-3 已通过（实现后需 E2 测试）。

## 1. 截图清单（26 张）

| # | 文件 | 对应页面 | 状态/场景 | 该图能证明什么（原型层面） |
|---|---|---|---|---|
| 1 | [01-pools.png](./assets/01-pools.png) | FLT-P01 | 正常 N | 池列表主数字 `dispatchableNow / 逻辑上限`；成员/可调度列；**成员理论槽位（共享）**；跨池不可相加 |
| 2 | [02-pools-empty.png](./assets/02-pools-empty.png) | FLT-P01 | 空 E | 空数据以解释 + 下一步呈现，不显示为“0 个”指标 |
| 3 | [03-pools-loading.png](./assets/03-pools-loading.png) | FLT-P01 | 加载 L | 骨架屏与最终布局一致；不显示旧值 |
| 4 | [04-pool-detail.png](./assets/04-pool-detail.png) | FLT-P02 | 概览 | B4 三层口径：`dispatchableNow`、本池运行/逻辑上限、成员理论槽位、公式与 asOf；成员摘要含 slots/全局运行/会话预留/freeGlobal |
| 5 | [05-pool-detail-draining.png](./assets/05-pool-detail-draining.png) | FLT-P02 | DRAINING + stale | 排空中状态与成员健康 STALE 同时表达，不互相掩盖 |
| 6 | [06-pool-members.png](./assets/06-pool-members.png) | FLT-P03 | 全部候选 | `member`/`eligible` 分层、C1–C9 与 `CAND_*` 原因码；过滤 全部/仅成员/仅可调度/成员但不可调度 |
| 7 | [07-pool-members-excluded.png](./assets/07-pool-members-excluded.png) | FLT-P03 | 成员但不可调度 | node-01b `member=true, eligible=false`（`CAND_ACCEPT_NEW_TASKS_FALSE`），证明“成员 ≠ 可调度” |
| 8 | [08-pool-wizard.png](./assets/08-pool-wizard.png) | FLT-P04 | 步骤 1 | 6 步向导、池不绑定客户端的说明 |
| 9 | [09-pool-preview.png](./assets/09-pool-preview.png) | FLT-P04 | 步骤 6 预检 | 提交前预检：允许保存但明确“无候选 / 可能超卖”告警 |
| 10 | [10-resources.png](./assets/10-resources.png) | FLT-P05 | 正常 N | 注册/证明/健康/容量/接单分列；PENDING 与 REVOKED 可见但不可接单 |
| 11 | [11-resources-gate-empty.png](./assets/11-resources-gate-empty.png) | FLT-P05 | 空 E（门禁语义） | 未注册资源不可见：空态解释 PR-28，不泄露隐藏资源数量 |
| 12 | [12-resource-detail.png](./assets/12-resource-detail.png) | FLT-P06 | 正常 N | 门禁 5 项判定、身份绑定、证明证据、复证历史、操作区；**「匹配的池」动态派生反查** |
| 13 | [13-resource-attestation-expired.png](./assets/13-resource-attestation-expired.png) | FLT-P06 | 时效性过期（B7） | `TIMELINESS_EXPIRY`：只阻断新任务、不主动终止、Lease TTL 300s；证明分类/信任根/`sessionLeases[]` 交叉校验可见 |
| 14 | [14-resource-unreachable.png](./assets/14-resource-unreachable.png) | FLT-P06 | UNREACHABLE U | 心跳 >3×15s：不接新任务、容量为最后已知值、drift 可见；按**时效性**处理（不主动终止运行中） |
| 15 | [15-register-step1.png](./assets/15-register-step1.png) | FLT-P07 | 步骤 1 | enrollment token 一次性/短时效；令牌掩码，不展示明文 |
| 16 | [16-register-challenge-error.png](./assets/16-register-challenge-error.png) | FLT-P07 | 挑战失败 X | 401 `SHR_CHALLENGE_EXPIRED`、requestId、重新获取 challenge |
| 17 | [17-lifecycle.png](./assets/17-lifecycle.png) | FLT-P08 | 正常 N（B7/B8） | 证明分类 VALID、吊销申请卡（202 REQUESTED/事件号/SoD/break-glass）、sessionLease 交叉校验、危险操作改“发起吊销请求（202）” |
| 18 | [18-lifecycle-revoke-confirm.png](./assets/18-lifecycle-revoke-confirm.png) | FLT-P08 | 吊销申请（B8） | 202 REQUESTED 不立即生效；`securityIncidentId` 必填、原因类别、break-glass、SoD 提示；无直接“已吊销” |
| 19 | [19-health.png](./assets/19-health.png) | FLT-P09 | 正常 N | 四条事实统计 + **L3 去重全局容量摘要**（fleetSlots/Running/Free/sessionReserved）+ 逐池 `dispatchableNow`/排队/理论槽位 |
| 20 | [20-health-no-capacity.png](./assets/20-health-no-capacity.png) | FLT-P09 | 无容量 C | 逻辑上限仍余 12，但成员资源槽位满 → `dispatchableNow=0`、排队 11；不静默丢弃 |
| 21 | [21-gate-denied-events.png](./assets/21-gate-denied-events.png) | FLT-P10 | 正常 N | 门禁链 + AC-1 空列表/403 样例 + 拒绝事件含 requestId/审计 |
| 22 | [22-denied-403.png](./assets/22-denied-403.png) | FLT-P01 | 无权限 D | 业务用户 403：不泄露池数量/名称，提供身份切换（演示） |
| 23 | [23-error.png](./assets/23-error.png) | FLT-P01 | 错误 X | 读取失败不伪装为空；错误码 + requestId + 重试 |
| 24 | [24-selftest.png](./assets/24-selftest.png) | FLT-P11 | 原型自检 | 25/25 原型逻辑 PASS；明确“不是后端/验收证据” |
| 25 | [25-resource-compliance.png](./assets/25-resource-compliance.png) | FLT-P06 | 合规声明 | 合规 informational 标注（H-F 采纳，不升硬门禁）；资源头/ Tab/表格三处标记 |
| 26 | [26-resource-tool-events.png](./assets/26-resource-tool-events.png) | FLT-P06 | 工具事件（TC-FLT-01/02） | 最后工具状态 `INVOKED_RESULT_UNKNOWN`（仅 STARTED、强杀/失联）；事件列表；节点容量 300MB/16≈4.8GB；取消请求 service.sec + SAFETY_POLICY |

> **2026-11-13 实测落地（TC-FLT-01/02 + 容量）**：新增 26；重渲染 12/13/14/19/20/25。工具事件三态、取消服务身份、节点容量约束可见。

> **2026-11-12 二轮定点返工（FLT-R1～R5）重渲染 12 张**：01/04/05/12/13/14/15/16/17/18/19/20。
> - B7：P06/P08 拆分 `SECURITY_FAILURE`（立即终止）/ `TIMELINESS_EXPIRY`（只阻断新任务 + Lease TTL），资源详情增加证明分类与运行影响。
> - B8：P08 吊销改为 **202 REQUESTED**（事件号必填 + SEC 双人复核/SoD + break-glass 24h），无直接“已吊销”。
> - P11/N9：P01/P02/P09 排队列显示 PAUSED 冻结 TTL、DRAINING/CLOSED 排队项 REJECTED；运行中不终止。
> - A5：P06 心跳卡增加 `sessionLeases[]` 只读交叉校验；N4：P06/P07 标注信任根归 SEC。

> **2026-11-12 首轮返工（B4/D5/P06）重渲染**：01/04/05/06/07/08/09/12/13/14/19/20 + 新增 25，共 **13 张**；总截图 **26 张**。
> - B4：P01/P02/P04 主数字 `dispatchableNow`、「成员理论槽位（共享）」、跨池不可相加；P09 新增 L3 去重全局容量摘要（fleetSlots/fleetRunning/fleetFree/sessionReserved）。
> - D5：P03 改 `member`/`eligible` 双列与 `CAND_*` 原因码；过滤改为 全部/仅成员/仅可调度/成员但不可调度。
> - P06：合规 Tab 与资源头标 `informational`（H-F），新增 25 号证据。

## 2. 复现命令

截图由 Edge Headless 渲染本目录原型（无外部依赖、无网络）。可直接运行可复现脚本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File `
  .tasks/review/EAAGP-004-v2/pd-flt/prototype/render-screenshots.ps1
```

脚本源码：[`prototype/render-screenshots.ps1`](./prototype/render-screenshots.ps1)。单张示例：

```powershell
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$html = (Resolve-Path ".tasks/review/EAAGP-004-v2/pd-flt/prototype/flt-prototype.html").Path
$uri  = ([System.Uri]$html).AbsoluteUri
& $edge --headless=new --disable-gpu --hide-scrollbars --window-size=1440,900 `
  --force-device-scale-factor=1 --virtual-time-budget=2500 `
  --screenshot=".tasks/review/EAAGP-004-v2/pd-flt/assets/01-pools.png" "$uri?shot=01-pools"
```

- `?shot=<slug>` 为截图模式：隐藏演示条与状态面板，按 slug 预置页面/状态/角色。
- 全部 25 个 slug 见原型内 `SHOTS` 映射，或上表文件名（去掉 `.png` 即 slug）。
- 直接打开原型（不带 `shot`）时显示演示条与「状态模拟」面板，可手工切换 8 类状态 + 无容量 + 4 种身份。

## 3. 证据使用规范

1. 引用截图时必须同时给文件名与页面 ID，例如：`FLT-P06 证明过期（13-…png）`。
2. 不得把截图内容表述为“系统已实现/验收通过”；截图只证明**设计意图与原型交互**。
3. 若后续实现与截图不一致，以冻结后的设计基线 + 变更记录为准，不得静默改图。
4. 26 张截图均为 1440×900；未做 1024px 以下响应式截图（`NOT RUN`，见 [open-questions](./open-questions.md)）。
