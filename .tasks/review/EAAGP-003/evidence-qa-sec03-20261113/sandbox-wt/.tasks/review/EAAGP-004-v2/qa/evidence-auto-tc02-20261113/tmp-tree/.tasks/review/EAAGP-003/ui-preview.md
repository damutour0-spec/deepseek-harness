# EAAGP-003 权限与审计静态界面预览及交互走查

![权限与审计六工作区静态预览](./ui-preview.png)

> `proposed` 静态设计图，不是已交付生产页面；未连接企业 SSO、CA、Connector、SOC／WORM。图中字段与[机读 Schema](./data-contracts.schema.json)对应。

## 1. 六个工作区与字段对应

| 工作区 | 正常状态字段 | 异常／空状态 | 主交互与后端 Action |
|---|---|---|---|
| A 身份与权限 | `subjectId`、`kind`、`selectedTenantId`、roles、`statusVersion／membershipVersion／roleVersion`、authn.strength、policyDigest | 无 tenantIds＝待分配；撤权后 DENY；版本不明＝AUTHORIZATION_UNAVAILABLE | 选择租户→查看对象 scope→模拟 `ast.asset.read`→提交角色变更／撤权；`sec.membership.manage／sec.role.grant／sec.policy.publish` |
| B 审批与 RBR 轮次 | approvalId、canonical Action、round、rbrRoundId、payloadHash、Decision、expiresAt、nonceHash 状态、Execution／receipt | 自审、STALE、REPLAYED、PAYLOAD_MISMATCH、REVOKED；quorum 不足 | 查看 canonical diff→批准→执行；修改参数只能新建 Round／Request；`rbr.release.approve／sec.approval.decide／sec.approval.consume` |
| C 租约与恢复 | leaseId、nodeId、assignmentId、contentDigest、allowedActions、dataScope、quota、epoch、TTL、sequence | R3 无离线入口；过期／超配额／epoch 不符；缺 sequence→QUARANTINED | 签发→撤销→查看撤权窗口→恢复对账→隔离；`sec.lease.issue／revoke／read` |
| D 审计与导出 | eventHash、checkpointId、externalAnchorRef、decisionId、traceId、ExportJob.filterHash／manifestDigest／destination／status | 本地链篡改、缺 WORM 锚点、raw／export 拒绝、READY 后撤权→REVOKED | metadata 查询→raw 申请→导出→下载／投递；每阶段 `sec.audit.*`＋`sec.egress.invoke` 再授权 |
| E 无权限与拒绝原因 | safe reasonCode、requestId、decisionId、policyDigest、支持操作 | 401 登录；403 无成员／无 Action；404 防枚举；503 授权不可用 | 同租户无 Action、跨租户 ID、Action 别名歧义分别走查；直接 API 必须同 Decision |
| F 外部结果 UNKNOWN | executionId、approvalId、state=UNKNOWN、reconciliationState=PENDING、businessReceiptRef=null、payloadHash | 超时不显示成功；仍未知保持 UNKNOWN；已写／未写追加核实结果 | 主按钮“查询业务回执”，不是“重试写操作”；补偿必须新审批；`run.tool.invoke` 结果事件 |

## 2. 可执行交互案例

### UI-01 角色撤权与缓存

1. 管理员在 A 区选择 `tenant_a / user_a`，移除 `role_executor` 并确认影响范围。
2. 后端同一事务更新 RoleAssignment、roleVersion、未消费审批、Outbox、Audit；界面显示新版本。
3. user_a 用旧页面直接调用 `run.task.create`：后端重新 PDP，返回 403；A 区显示 `ACTION_DENIED / requestId`，旧缓存不得放行。
4. 切换 tenant_b：详情返回统一 404，界面不显示“tenant_b 确有该对象”。

### UI-02 RBR 轮次与审批后修改

1. B 区 Round 1 显示 Release、Artifact、evaluation、selector 和 payloadHash；审批人非同 requester／builder。
2. 批准后 manager 修改 selector，系统不编辑原申请，而创建 Round 2＋新 ApprovalRequest／nonce，Round 1 标 SUPERSEDED／STALE。
3. 用户仍点击 Round 1“执行”，后端重算 hash 并返回 409，Execution 计数保持 0。
4. 两个执行请求竞争同一 nonce，B 区只出现一条 Execution；另一个显示 APPROVAL_REPLAYED。

### UI-03 租约恢复缺口

1. C 区仅允许选择白名单 `kcx.knowledge.search`；选择 R3 时无“签发离线租约”按钮，直接 API 同样拒绝。
2. 节点断网执行一次，usedRuns／sequence 本地持久增加；超配额第二次不执行。
3. 恢复上传 sequence 1、3，缺 2；中心显示 QUARANTINED、停止新租约和 `LEASE_RECONCILIATION_REQUIRED`，不能自动补成成功。
4. 页面固定显示“离线无法即时撤权；最晚受 TTL／配额约束”，不显示“撤销即刻对所有离线节点生效”。

### UI-04 审计导出二次授权

1. D 区普通 auditor 可看 metadata，raw／export 控件无权限并显示对应 Action；直接 API 同样拒绝。
2. exporter 申请 metadata-only 导出，生成 READY 后由管理员撤销 export 权限。
3. 旧下载链接再次请求，后端重读当前版本，Job→REVOKED，显示 ACTION_DENIED；拒绝下载本身新增审计。
4. 若含 raw，则同时检查 raw＋export；目的地变化需重新 egress 授权，不能沿用旧 manifest。

### UI-05 外部 UNKNOWN

1. F 区分行显示“审批通过／资格已消费／外部结果未知”，避免一个绿色“成功”覆盖三种事实。
2. 用户点击“查询业务回执”，系统按 executionId 查询，不再次调用写 Connector。
3. 回执仍不可得时保持 UNKNOWN；确认已写或未写后追加 RECONCILED 事件，原 UNKNOWN 历史不消失。
4. 需要反向补偿时跳转新申请，携带原 executionId 作为关联，而非复用 nonce／幂等键。

## 3. 通用视觉和可访问性要求

- PERMIT／SUCCEEDED 使用绿色，DENY／REVOKED／QUARANTINED 使用红色，PENDING／UNKNOWN 使用琥珀色；颜色旁必须有文字与图标，不只靠颜色。
- hash 默认截断显示但可复制完整值；nonce、秘密、token、Cookie 永不显示明文。
- 所有时间带 UTC／时区，所有版本可查看 diff；列表空状态区分“无数据”“无权限”“授权服务不可用”。
- 按钮权限只是投影；每个 UI 允许／拒绝案例都必须有直接 API 反例。
- 开发模式、测试 CA、模拟 OAuth 与企业身份在页头显示环境标签，不得作为 E3 证据。

## 4. 本轮验证边界

静态图由 `render-ui-preview.py` 可复现生成；浏览器交互、可访问性自动检查、企业身份和真实外部结果均 `NOT RUN`。
