# 高保真 UI（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 上位：[02-wireframe.md](./02-wireframe.md)、[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)
- 高保真来源：可交互原型 [`prototype/sec-console.html`](./prototype/sec-console.html) 的 Chrome Headless 实际截图（1440×900）。
- 视觉基线：EAAGP 控制台 Token/密度；SEC 作为治理中心的一部分。
- **说明**：截图数据、审批、批量执行、激活回执、fencing、密钥轮换均为设计演示，不代表后端事实。

## 1. 视觉规范（v2 增量）

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 侧栏、主按钮、标题 |
| `--accent` | `#0f766e` | 链接、生效中、通过 |
| 语义色 | 绿 `#047857` / 琥珀 `#b45309` / 红 `#b91c1c` / 蓝 `#1d4ed8` | 成功/待处理/危险/处理中 |
| kind 标签 | teal/purple/blue/**red** | GRANT / SUBSCRIBE / LISTING / **BULK** |
| 字体 | Inter/PingFang SC/Microsoft YaHei 13px | 与控制台一致 |
| 等宽 | JetBrains Mono/Consolas | ID/digest/keyId/时间 |
| 圆角/阴影 | 3px / 仅模态与抽屉 | 信息密度优先 |

**v2 新增视觉原则**

1. **跨模块状态分层**：审批、激活、Grant、凭证、终止分列显示，不折叠成一个绿色徽标。
2. **责任模块可见**：撤权页显示 MKT/RUN/GW/DSH/SEC 责任标签与异常分类。
3. **Hash 服务端字段**：P06 显示原始/期望/当前/结果/失效原因，标注"前端只展示"。
4. **目标能力禁用**：未实现 purpose 用琥珀"目标能力，尚未开放"+禁用按钮，不用可点击的假操作。
5. **身份异常可见**：UNKNOWN/ORPHANED 用琥珀/红 + 异常原因，不显示为 ACTIVE。
6. **批量与单条分离**：批量撤权是独立页面/审批；M01 只做单条，避免危险动作混淆。

## 2. 授权管理（P01/P02/M01）

### 2.1 P01 授权管理 · 正常

![P01 授权管理](assets/01-grant-list.png)

- 筛选扩展为组织/岗位、岗位状态、人员归属、到期、来源、创建人；行内可下钻主体详情（R09）。
- 状态/激活分列：`状态` pill + `激活状态` sub-pill（ACTIVATION_PENDING/RECEIPT_LOST），避免"审批通过=生效"误读。
- 顶部动作改为「发起批量撤权」（R02）；撤销语义条区分单条/批量与三层权威。

### 2.2 P02 授权详情 · 正常

![P02 授权详情](assets/02-grant-detail.png)

- 新增「授权链」卡：Grant → Approval → Decision → Activation → Session → ToolGrant（R10），缺环/回执丢失显式标 UNKNOWN。
- 审批卡增加"激活状态"；RECEIPT_LOST 时顶部红色横幅，不显示已生效。
- 危险区说明单条可直接执行、批量需二次审批。

### 2.3 M01 单条撤销影响确认

![M01 单条撤销](assets/03-grant-revoke-impact.png)

- 影响预览（会话/Lease/ToolGrant）+ 原因必填 + 勾选确认；只服务单条，**不复用**于批量撤权。

### 2.4 状态与拒绝

| 空 | 加载 | 错误 | 无权限 | STALE |
|---|---|---|---|---|
| ![空](assets/04-grant-list-empty.png) | ![加载](assets/05-grant-list-loading.png) | ![错误](assets/06-grant-list-error.png) | ![无权限](assets/07-grant-list-denied.png) | ![STALE](assets/08-grant-list-stale.png) |

- 无权限：导航过滤 + 403 不泄露；加载统计/表格骨架；错误给业务解释与 requestId。

## 3. 撤权联动（P03/P04）

### 3.1 P03 联动看板

![P03 撤权联动](assets/09-revocation-board.png)

- 新增责任模块/异常分类/风险列（R03/R11）；批次显示 epoch 变化与责任归属。
- 说明卡改为：三层责任可见、fencing 先于终止、UNKNOWN 不显示成功。

### 3.2 P04 联动详情 · fencing

![P04 fencing](assets/14-revocation-fencing.png)

- 新增「撤权 fencing 与执行顺序」卡：epoch 43→44、fencing 下发/本地 PEP 应用/在途调用/离线模式/证据（R04）。
- 顺序：凭证失效（MKT 回执 + epoch/fencing）→ 终止推送 → 安全点回证；先显示凭证失效再显示终止中。

### 3.3 P04 联动详情 · 风险处理

![P04 风险](assets/15-revocation-risk.png)

- 新增风险处理卡：影响对象、未完成原因、风险等级、责任归属、后续处理、关闭条件（R11）。
- 重试终止推送与补偿决策分离；补偿结果/关闭状态单独列。

### 3.4 partial / UNKNOWN

| partial | UNKNOWN |
|---|---|
| ![partial](assets/12-revocation-detail.png) | ![UNKNOWN](assets/13-revocation-detail-unknown.png) |

- UNKNOWN 红色横幅 + 缺失证据 + 人工补偿；不显示绿色成功。

## 4. 审批（P05/P06）

### 4.1 P05 审批中心

![P05 审批中心](assets/16-approval-queue.png)

- 四类 kind Tab（授权/订阅/上架/批量撤权）；风险变化/审批前后差异在行内提示（P3）。
- 统计含"激活回执异常"（RECEIPT_LOST/ACTIVATION_FAILED）。

### 4.2 P06 授权审批 · 校验与 Hash

![P06 授权审批](assets/19-approval-grant.png)

- 决策前 7 项校验；Hash 面板改为服务端五字段（原始/期望/当前/结果/失效原因），前端只展示（R12）。
- 右侧决策区只含通过/驳回；通过后等待激活回执。

### 4.3 payloadHash 失效 / 职责分离

| INVALIDATED | SoD 失败 |
|---|---|
| ![INVALIDATED](assets/20-approval-grant-mismatch.png) | ![SoD](assets/21-approval-grant-sod.png) |

- INVALIDATED 显示 Hash MISMATCH + 失效原因；SoD 失败禁用决策，不笼统报 403。

### 4.4 订阅 / 上架 kind

| SUBSCRIBE | LISTING |
|---|---|
| ![SUBSCRIBE](assets/22-approval-subscribe.png) | ![LISTING](assets/23-approval-listing.png) |

- 字段与通过后动作按 kind 渲染；上架审核通过后 Listing PUBLISHED、不下发安装。

### 4.5 已决策回执

![P06 决策回执](assets/24-approval-decided.png)

- 决策回执 + nonce 已消费 + 决策时校验快照；不提供再次决策。

### 4.6 跨模块激活回执 RECEIPT_LOST

![P06 激活回执丢失](assets/30-activation-receipt.png)

- APPROVED + ACTIVATION_PENDING/RECEIPT_LOST 分开展示；显示回执 ID/状态/MKT 状态/最后查询/失败原因（R06）。
- 提供"按 approvalId 查询回执（幂等）"；查询到 ACTIVE 前保持 UNKNOWN。

### 4.7 批量撤权审批 kind

![P06 批量撤权审批](assets/31-bulk-approval.png)

- 目标 Grant 集合、组织岗位、原因、impactSnapshot、执行方式、关闭条件；二次审批（申请人≠审批人）。
- 校验含"目标均 ACTIVE"与"impactSnapshot 未变化"；通过后进入批量执行。

## 5. 身份与主体（P09）· 新增

### 5.1 主体列表

![P09 主体列表](assets/32-principal-list.png)

- Principal 查询/来源/有效状态/同步状态/关联计数；同步异常角标；只读治理视图，不维护主数据（R01）。

### 5.2 主体详情

![P09 主体详情](assets/33-principal-detail.png)

- 身份来源/版本/digest、岗位归属、成员数、有效期、同步异常与处置；关联 Grant/Lease/ToolGrant/任务。

### 5.3 同步异常 / 归属缺失

| UNKNOWN（来源不可用） | ORPHANED（归属缺失） |
|---|---|
| ![同步异常](assets/34-principal-sync-exception.png) | ![归属缺失](assets/35-principal-orphaned.png) |

- 异常不显示为 ACTIVE；重新同步只刷新治理视图，不修改企业主数据。

## 6. 批量撤权（P12）· 新增

### 6.1 申请

![P12 批量撤权申请](assets/36-bulk-request.png)

- 选择 ACTIVE Grant/组织岗位、影响快照（Grant/会话/Lease/ToolGrant/风险/digest）、原因、二次审批提示（R02）。
- 明确不复用 M01；提交后进入审批中心。

### 6.2 逐 Grant 执行结果

![P12 执行结果](assets/37-bulk-execution.png)

- 汇总（成功/失败/跳过/冲突）+ 逐项结果（REVOKED/FAILED/SKIPPED/回执/waveId/重试）+ 关闭条件。
- 部分失败不回滚已成功项；重试逐项进行。

## 7. 治理资产（P10/P11）· 新增

### 7.1 Action 注册表（只读）

![P10 Action 注册表](assets/38-action-registry.png)

- 名称/模块/资源类型/动作/风险/版本/注册状态/角色/是否需审批/废弃（R07）。
- 全部标 PROPOSED_NOT_REGISTERED；`market-install` DEPRECATED；无注册写入口。

### 7.2 安全审计关联

![P11 审计关联](assets/39-audit-links.png)

- 按 ID/traceId 检索；链路 Principal→Approval→Decision→Grant→Activation→Session→ToolGrant→Revocation→Termination。
- 缺环显式"证据缺失"，不推断（R08）；导出不在本页。

## 8. 密钥与信任库（P07/P08）

### 8.1 总览 + 信任链

![P07 密钥总览](assets/41-keys-overview.png)

- 5 类 purpose、实现状态（已实现/目标能力）、信任锚、验签事件、信任链可视化（P3）。
- 顶部横幅如实说明仅 Release 已实现。

### 8.2 正常轮换

![P08 正常轮换](assets/43-key-detail.png)

- 公钥指纹/信任域/依赖关系/验签自检；正常轮换 ACTIVE→ROTATING→RETIRED。

### 8.3 轮换确认

![P08 轮换模态](assets/45-key-rotate.png)

- 新 keyId 预览、重叠窗口、同步计划勾选；旧钥窗口内仍受信。

### 8.4 目标能力禁用 / 紧急吊销分离

| 未实现 purpose 禁用 | 紧急吊销 NOT RUN |
|---|---|
| ![目标能力](assets/46-key-target-disabled.png) | ![紧急吊销](assets/47-key-emergency.png) |

- P08 禁用轮换/验签并标注"目标能力，尚未开放"（R13）。
- 正常轮换与紧急吊销两套生命周期；紧急吊销仅设计定义，NOT RUN（R14）。

### 8.5 状态

| 空 | UNKNOWN |
|---|---|
| ![空](assets/42-keys-empty.png) | ![unknown](assets/44-key-detail-unknown.png) |

## 9. 原型自检

![U01 自检](assets/48-selftest.png)

- 32 项 PASS：撤销幂等/新任务 DENY/历史不改写、SoD、payloadHash、nonce、审批不直接激活、四类 kind、能力子集、密钥轮换、验签 FAIL/UNKNOWN、Principal 异常、批量撤权 SoD/影响快照/逐项结果、激活 RECEIPT_LOST、fencing、Action 注册表、审计缺环、目标能力禁用、13×8 状态渲染。
- 页脚明确：不连接后端、不执行真实密码学、不是 QA/验收。

## 10. 检查与限制

| 检查 | 结果 |
|---|---|
| 截图 | 48/48，1440×900；运行时错误 0；横向溢出 0 |
| 自检 | 32/32 PASS |
| 目视 | 关键约 20 张（含新增页/弹窗/异常态）；其余依赖脚本检查，未逐张目视 |
| 状态编码 | 文本+颜色+符号，非仅颜色 |
| 演示标注 | 顶部、页脚、模态/按钮均有 |
| 真实密码学/后端 | NOT RUN |

**限制**：digest 为确定性演示值；刷新即重置（`?shot=` 可复现）；字体差异 1–2px；未覆盖移动端；审计导出未含。

## 11. 资源吊销与安全事件（TC-PD-SEC-01 增量）

### 11.1 P05 资源吊销视图

![P05 资源吊销视图](assets/25-resource-revocation-view.png)

- P05 新增「资源吊销（双人复核）」子视图：REQUESTED/TTL/影响/事件号/break-glass/24h 复核待办一屏可见。
- 行内审批按钮对**申请人禁用**并显示「申请人不可审批」；break-glass 行的「事后复核」对执行人禁用。
- 状态不使用“已吊销”绿色；REQUESTED 明确“202 已受理，资源未吊销”。

### 11.2 R-05 202 REQUESTED

![202 REQUESTED](assets/26-resource-202.png)

- 提交吊销只显示 **202 REQUESTED** + requestId/payloadHash/expiresAt（15min TTL）+ 资源状态 ACTIVE（未改变）。
- 文案明确“审批通过前不得显示已吊销”；审批/撤回入口保留。

### 11.3 双人复核 SoD

![资源吊销 SoD](assets/27-resource-sod.png)

- 当前身份=申请人时审批按钮禁用并提示 `SOD_VIOLATION`；另一主体才可审批（S-E）。

### 11.4 发起吊销与 break-glass

| 发起吊销（二次确认） | break-glass（24h 补复核） |
|---|---|
| ![发起吊销](assets/28-resource-request-modal.png) | ![break-glass](assets/29-resource-breakglass.png) |

- 发起吊销：目标/事件号/外部 SOC 引用/原因/影响摘要 + 勾选确认；提交返回 202。
- break-glass：必须带 `sec-inc-…`（可快速建号）；立即吊销并级联；24h 内另一主体补复核，逾期 `BREAK_GLASS_REVIEW_PENDING`。

### 11.5 P11 SECURITY_INCIDENT 关联链

![P11 事件关联链](assets/40-audit-incident-chain.png)

- 按 `securityIncidentId`/`externalIncidentRef` 检索；链路含 REQUESTED→APPROVED→EXECUTED→Lease/ToolGrant→Termination；break-glass 链缺 24h 复核显式标注“证据缺失”。
