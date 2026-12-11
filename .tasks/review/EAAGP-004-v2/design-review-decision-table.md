# MKT/AUTO/RUN 评审 + Architect H 项 表决表（2026-11-12）

- 用途：Human 逐项表决；结论栏留空，未预填任何「已接受/已确认」。
- 来源：`pd-mkt/09-mkt-design-review.md`、`pd-auto/pd-auto-design-review-v2.md`、`pd-run/pd-run-design-review.md`、`architect/contract-rework/b4-b7-b8/README.md`。
- 规则：每项必须给「接受 / 修改 / 拒绝」；空白不算通过。

## A. 页面归属

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| A1 | MKT-06/08/11/12 是否全归 SEC，MKT 只留只读+深链？ | A 全归 SEC（推荐）/ B 部分留 MKT | A | ☐接受 ☐修改 ☐拒绝 |
| A2 | 订阅页面：MKT 做申请/详情，AUTO 做调度/配额子区？ | A（推荐）/ B 归 AUTO / C 归 MKT | A | ☐接受 ☐修改 ☐拒绝 |
| A3 | P14 市场审计 → SEC 实现、MKT 深链？ | A（推荐）/ B MKT 自建 | A | ☐接受 ☐修改 ☐拒绝 |
| A4 | AUTO 是否保留独立页面？ | A 只保留调度队列/健康（推荐）/ B 独立 / C 完全无入口 | A | ☐接受 ☐修改 ☐拒绝 |
| A5 | Lease 权威 → DELIV 建、RUN 只读？ | A（推荐）/ B RUN 建 | A | ☐接受 ☐修改 ☐拒绝 |
| A6 | P18/P19 → RUN，AUTO 改深链？ | A（推荐）/ B 归 AUTO | A | ☐接受 ☐修改 ☐拒绝 |

## B. Session 申请入口

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| B1 | Session 授权由谁在哪申请？ | A 业务用户在 DSH 申请（推荐）/ B 仅管理员控制台 / C 两者都可 | A | ☐接受 ☐修改 ☐拒绝 |
| B2 | 多岗位会话归属？ | A 启动时选岗位、绑定单一（推荐）/ B 多岗位共享 / C 不绑定 | A | ☐接受 ☐修改 ☐拒绝 |

## C. 状态模型

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| C1 | 审批通过≠生效（activation 四态） | A 接入 effectiveState（推荐）/ B 保持审批即生效 | A | ☐接受 ☐修改 ☐拒绝 |
| C2 | AWAITING_REVIEW 位置 | A 结果生效前复核（推荐）/ B 执行前闸门 / C 两者都要 | A | ☐接受 ☐修改 ☐拒绝 |
| C3 | 终止过程态 | A 完整状态链（推荐）/ B 即时终态 | A | ☐接受 ☐修改 ☐拒绝 |

## D. 终止/撤权语义

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| D1 | 安全点默认 | A SP1（推荐）/ B SP2 | A | ☐接受 ☐修改 ☐拒绝 |
| D2 | 人工终止可选安全点？ | A 不允许、固定 SP1（推荐）/ B 允许 | A | ☐接受 ☐修改 ☐拒绝 |
| D3 | 停用订阅时 AWAITING_REVIEW 运行 | A 暂停待复核（推荐）/ B 自动拒绝 / C 作废 | A | ☐接受 ☐修改 ☐拒绝 |

## E. 版本/升级

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| E1 | Listing 下架后已 ACTIVE 订阅 | A 继续运行、仅禁新申请（推荐）/ B 暂停 / C 停用 | A | ☐接受 ☐修改 ☐拒绝 |
| E2 | 编辑 ACTIVE 订阅期间旧 revision | A 旧继续、驳回回旧（推荐）/ B 立即切新 / C 冻结 | A | ☐接受 ☐修改 ☐拒绝 |

## F. DSH 门禁/会话入口

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| F1 | 列表失败语义 | A 200 空（推荐）/ B 403 整页 | A | ☐接受 ☐修改 ☐拒绝 |
| F2 | 会话启动入口 | A DELIV `POST /sessions`（推荐）/ B G-09 `POST /dsh/tasks` | A | ☐接受 ☐修改 ☐拒绝 |

## G. 其他产品决策

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| G1 | 控制台手动触发 | A 一期不开放、P1（推荐）/ B 开放 | A | ☐接受 ☐修改 ☐拒绝 |
| G2 | P0 优先级准入（OQ-A04） | A 一期不开放、P1（推荐）/ B 开放 | A | ☐接受 ☐修改 ☐拒绝 |
| G3 | 重试/死信重放/取消排队 Owner | A AUTO（派发层，推荐）/ B RUN | A | ☐接受 ☐修改 ☐拒绝 |
| G4 | AUTO 值班角色人员/权限 | 待定 | — | ☐接受 ☐修改 ☐拒绝 |
| G5 | Event 能力裁剪 + 订阅主体字段 | A 适用裁剪 + 需业务负责人（推荐）/ B 不裁剪 | A | ☐接受 ☐修改 ☐拒绝 |
| G6 | "成功"标签 | A 不设独立标签、用状态筛选（推荐）/ B 设 | A | ☐接受 ☐修改 ☐拒绝 |

## H. Architect 新增（B7/B8）

| # | 问题 | 选项 | 推荐 | 结论 |
|---|---|---|---|---|
| **H-A** | 证明「时效性过期」是否算 M-07「停用」？ | A 算（立即终止）/ **B 不算（Lease TTL）** / C 分级 | **B** | ☐A ☐B ☐C |
| H-B | 熔断「暂停自动终止」+ SEC 值班 SLA ≤15min？ | A 接受 + SLA（推荐）/ B 不接受 | A | ☐接受 ☐修改 ☐拒绝 |
| H-C | `suspend` 允许「维护不终止」？ | A 不允许、走资源级停止接单（推荐）/ B 允许 | A | ☐接受 ☐修改 ☐拒绝 |
| H-D | 证明 TTL 默认值 | A 12h 建议值（推荐）/ B 其他 | A | ☐接受 ☐修改 ☐拒绝 |
| H-E | 吊销 break-glass + 24h 复核 | A 允许、留痕（推荐）/ B 不允许 | A | ☐接受 ☐修改 ☐拒绝 |
| H-F | 合规声明升硬门禁（OQ-FLT-14） | A 保持 informational（推荐）/ B 升硬门禁 | A | ☐接受 ☐修改 ☐拒绝 |

## S. SEC 侧（**冻结前必须**，S-A、S-C 须冻结前定）

| # | 问题 | 推荐（Human 修正版） |
|---|---|---|
| S-A | 平台 CA vs 企业 CA | **一期平台 CA；企业 CA 走 import（二期）**；每租户同时只有一个生效 `ENROLLMENT_CA.source` |
| S-B | 验签模式 | **M1 集中判定 + 本地快照兜底**（快照仅判 PASS、带 TTL；吊销靠广播；SEC 不可用 → UNKNOWN fail-closed） |
| S-C | 双人复核 | **专用 `sec_resource_revocation`**（理由：一期改动小）；P05 加资源吊销视图、P11 加 `SECURITY_INCIDENT` 链；二期并入 approvals；**R-05 200→202** |
| S-D | 事件编号 | SEC 生成 `sec-inc-YYYYMMDD-NNNN`（唯一键 `tenantId+id`）；保留 `externalIncidentRef`；补 break-glass 快速建号 |
| S-E | Action 登记 | 列明 7 个（含 `mkt.resource.suspend/revoke.request`、`sec.resource.revoke.approve/breakglass`、`sec.ca.manage` 等）；request≠approve 同一 Principal |
| S-F | 建议值 | 策略值 90d/60d/7d + **新增** 吊销请求 TTL 15min、break-glass 24h；**仅 CRL/信任锚频率可压测定** |

---

## 签批

- 决策人：____________________
- 日期：____________________
- 意见：____________________

> 全部「接受」后：更新决策记录 → 分派 MKT/AUTO/RUN 返工 + F-37/F-38 回写 → 二轮联合校验 → Human 三评审点。
