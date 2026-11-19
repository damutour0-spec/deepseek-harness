# 页面清单与信息架构（T4-SEC · pd-sec · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；按 Human 评审修订，设计基线未冻结。
- 修订依据：[revision-task.md](./revision-task.md)、[10-system-position-and-design-rationale.md](./10-system-position-and-design-rationale.md)、[OQ 闭环 §6（2026-11-12）](../OQ-closure-and-parallel-plan.md)
- 范围：授权管理、审批（四类 kind，含批量撤权）、身份与主体、密钥/信任库、撤权联动、Action 注册表、安全审计关联。
- 说明：路由为**建议**；数据/API 映射见 [06-design-handoff.md](./06-design-handoff.md)，数据模型见 [12-data-model-and-authority-contract.md](./12-data-model-and-authority-contract.md)。

## 0. 结构原则（回应"保留 8 页结构"）

- **保留 P01–P08 八个核心页及其职责**，不推翻重做；页面内部的筛选/链路/回执/风险区按修订项增强。
- 新增 **P09 身份与主体、P10 Action 注册表、P11 安全审计关联** 三个治理视图（只读/关联为主），以及 **P12 批量撤权** 独立流程页。
- 批量撤权**不复用 M01 单条撤销确认模态**；M01 继续只服务单条撤销。
- 八个核心页 + 四个新增视图，页面总数 12；导航按"治理链路"组织。

## 1. 产品面与权威边界

| 产品面 | 本设计覆盖 | 不覆盖 |
|---|---|---|
| 管理后台 · 治理中心·安全与审批 | SEC 六类治理能力（身份主体、策略引用、授权决策、凭证信任、运行时安全状态、审计证据） | MKT 上架/申请向导、AUTO 订阅创建、RUN 运行监控、FLT 资源注册、DELIV 装载、GW 工具注册 |
| DSH 客户端 | 仅引用"撤销后立即失效"语义，不做页面 | DSH 市场、我的岗位、会话/终止 UI |

**权威边界（v2 修订核心）**

| 层 | 权威 | 页面如何表达 |
|---|---|---|
| MKT | Grant 事实、激活/撤销回执 | 只读投影 + MKT 回执字段；SEC 不直接改 Grant |
| RUN / GW / DSH | Lease/ToolGrant 失效、epoch、fencing、终止、partial/补偿 | 只读运行投影 + 证据缺失标记；SEC 只发命令/重试请求 |
| SEC | 审批/Decision、批量撤权审批、Principal Registry、Action/kind、密钥/信任锚、审计证据 | 权威写入口（仅审批/撤销命令/密钥轮换等 SEC 职责） |
| PDP | Policy Decision | 仅引用 policyVersion，不在 SEC 页面重算 |
| PEP | 执行拦截与 fencing 证据 | 只读展示执行/拦截证据 |

## 2. 角色与权限矩阵（提案 Action，PROPOSED_NOT_REGISTERED）

| 角色（演示） | 页面可见性 | 关键动作 | 提案 Action |
|---|---|---|---|
| 授权管理员 周敏 | 身份与主体、授权管理、审批中心（只读）、撤权联动、密钥（只读）、Action 注册表、审计关联 | 单条撤销、发起批量撤权申请、查看主体关联 | `mkt.grant.revoke`、`mkt.grant.bulk-revoke.request`、`sec.principal.read` |
| 授权审批人 刘建国 | 审批中心（授权/批量）、授权管理/撤权联动只读 | 审批授权、审批批量撤权（职责分离） | `mkt.grant.approve`、`sec.revocation.approve` |
| 订阅审批人 王芳 | 审批中心（订阅）、其余只读 | 审批订阅 | `mkt.automation.approve` |
| 上架审核人 赵磊 | 审批中心（上架）、其余只读 | 审批上架 | `mkt.listing.review` |
| 安全管理员 陈钥 | 身份与主体、密钥与信任库、Action 注册表、审计关联 | 密钥轮换、验签、查看同步异常 | `sec.key.read/manage/verify`、`sec.principal.read`、`sec.action.read` |
| 平台运维 王涛 | 撤权联动、身份同步异常只读 | 对账、重试终止推送 | `sec.revocation.read`、`mkt.grant.bulk-revoke.request`、`mkt.session.terminate` |
| 审计员 林审 | 全部只读（含身份/审计关联） | 关联检索、证据查看 | `sec.audit.read`、`sec.principal.read`、`sec.action.read` |
| 业务用户 肖宇 | 无治理中心权限 | 无；深链统一 403/404 | 仅 MKT 目录权限 |

规则：
1. 导航按能力过滤，**隐藏不是授权**；深链仍由 PEP 判定且不泄露对象存在性。
2. 审批按 kind 分权；批量撤权必须"申请人 ≠ 审批人"（Human 决策 OQ-SEC-05/08）。
3. 审计员只读，不自动获得业务原文/导出权限。
4. Principal Registry 只做治理视图，**不维护企业主数据**；同步异常可发起"重新同步（演示）"，但主数据权威在企业身份。

## 3. 导航结构（v2）

```text
EAAGP 控制台
└── 治理中心 · 安全与审批（SEC）
    ├── 身份与主体          P09（Principal Registry）
    ├── 授权管理            P01 / P02（+ 批量撤权入口 P12）
    ├── 审批中心            P05 / P06（四类 kind + 激活回执）
    ├── 撤权联动            P03 / P04（fencing / 风险 / 补偿）
    ├── 密钥与信任库        P07 / P08（正常轮换 vs 紧急吊销）
    ├── 治理资产
    │   ├── Action 注册表   P10（只读）
    │   └── 安全审计关联    P11（关联检索）
    └── （MKT 工作区只保留申请向导 + 我的申请状态，审批/授权链接到 SEC）
```

- Human 决策 OQ-SEC-02：SEC 页面归**治理中心·安全与审批**；MKT 不重复建审批/授权页，只保留申请向导与我的申请状态。
- 二级顺序：身份主体 → 授权 → 审批 → 撤权 → 凭证 → 治理资产/审计，对应"主体是谁、被授什么、是否允许、是否失效、凭证是否可信、如何追溯"。
- 角标：待审批、同步异常、进行中撤权批次、验签失败；仅在角色有对应只读能力时显示。
- 批量撤权不占导航项：从 P01「发起批量撤权」/P05 审批进入。

## 4. 页面清单（12 页 + M01）

| ID | 页面 | 建议路由 | 目的 | 主要用户 | 关联对象 | 主要需求/修订 |
|---|---|---|---|---|---|---|
| **P09** | 身份与主体 | `/governance/principals` | Principal 查询/来源/有效状态/关联 Grant·Lease·任务/同步异常；不维护主数据 | 授权管理员、安全管理员、审计员 | Principal、OrgPosition、Grant、Lease、TaskRun | R01、OQ-28 |
| **P01** | 授权管理 | `/governance/grants` | 授权列表 + 组织/岗位/状态/人员归属/到期/来源/创建人筛选；岗位↔人员下钻；批量撤权入口 | 授权管理员、审计员 | UsageGrant、Principal | R09、R03 |
| **P02** | 授权详情 | `/governance/grants/:grantId` | 固定版本/能力/环境/运行；完整授权链 Grant→Approval→Decision→Session→ToolGrant；生命周期时间线 | 授权管理员、审计员 | Grant、Approval、Session、ToolGrant | R10、P3 |
| **M01** | 单条撤销确认（模态） | P02 内 | 单条撤销影响预览 + 原因 + 二次确认（**只服务单条**） | 授权管理员 | Grant、Wave | R03/R04 |
| **P12** | 批量撤权（申请/执行） | `/governance/bulk-revocations`、`/:bulkId` | 选择目标 Grant/岗位、影响快照、提交 `market-grant-bulk-revoke` 审批；审批后批量执行与逐 Grant 结果 | 授权管理员（申请）、批量审批人 | BulkRevocation、Approval、Wave、GrantResult | R02、OQ-SEC-05/08 |
| **P05** | 审批中心 | `/governance/approvals` | 四类 kind 队列/历史；审批前后差异入口；不手工创建审批 | 四类审批人、审计员 | Approval | R05、P3 |
| **P06** | 审批详情 | `/governance/approvals/:approvalId` | kind 专属 payload + 服务端 Hash 校验 + SoD/nonce + 决策 + 激活回执 + 风险变化 | 四类审批人 | Approval、Grant、ActivationReceipt、BulkRevocation | R06、R12、P3 |
| **P03** | 撤权联动看板 | `/governance/revocations` | 批次列表 + 责任模块 + 异常分类 + 风险等级 + 进度 | 授权管理员、运维、审计员 | RevocationWave、BulkRevocation | R03、R11、P3 |
| **P04** | 撤权联动详情 | `/governance/revocations/:waveId` | 四阶段 + fencing/epoch + 会话明细 + 风险处理 + 未完成原因 + 补偿结果与关闭条件；重试终止与补偿分离 | 运维、审计员、授权管理员 | Wave、Session、Lease、ToolGrant、Compensation | R04、R11、P3 |
| **P07** | 密钥与信任库 | `/governance/keys` | 5 类 purpose 密钥/信任锚/验签事件；未实现 purpose 禁用操作；依赖关系/信任链 | 安全管理员、审计员 | Key、TrustAnchor、VerifyEvent | R13、R14、P3 |
| **P08** | 密钥详情与轮换 | `/governance/keys/:keyId` | 公钥指纹、purpose 隔离、正常轮换（重叠窗口）与紧急吊销（NOT RUN）两套生命周期 | 安全管理员 | Key、TrustAnchor | R13、R14 |
| **P10** | Action 注册表 | `/governance/actions` | 只读：名称/模块/资源类型/动作/风险/版本/注册状态/可用角色/是否需审批/废弃 | 安全管理员、审计员、审批人 | Action | R07、C-01 |
| **P11** | 安全审计关联 | `/governance/audit-links` | Principal→Approval→Grant→Session→ToolGrant→Revocation→Termination 关联检索 | 审计员、安全管理员 | AuditEvent、全链路对象 | R08 |
| **U01** | 原型自检 | `?selftest=1` | 浏览器内逻辑自检（修订后扩展） | 设计评审者 | — | 设计质量门禁 |

## 5. 页面关系

```mermaid
flowchart LR
    P09[P09 身份与主体] -->|principalId / 岗位| P01[P01 授权管理]
    P09 -->|主体有效性| P11[P11 安全审计关联]
    P01 -->|grantId| P02[P02 授权详情]
    P01 -->|批量选择| P12[P12 批量撤权]
    P02 -->|单条撤销| M01[M01 撤销确认]
    M01 -->|waveId| P04[P04 联动详情]
    P02 -->|approvalId| P06[P06 审批详情]
    P05[P05 审批中心] -->|approvalId| P06
    P12 -->|bulkRevocationId| P06
    P06 -->|激活回执| P02
    P06 -->|批量通过| P12
    P12 -->|执行结果| P03[P03 撤权联动看板]
    P03 -->|waveId| P04
    P02 -->|keyId 证据| P08[P08 密钥详情]
    P07[P07 密钥与信任库] -->|keyId| P08
    P10[P10 Action 注册表] -->|action/kind| P05
    P11 -->|关联链| P02
```

## 6. 关键对象与状态

### 6.1 Principal（新增）

| 状态 | 表达 | 含义 |
|---|---|---|
| ACTIVE | 绿「有效」 | 主体可用、租户匹配、来源同步正常 |
| DISABLED | 灰「已停用」 | 岗位/用户停用；不能新建会话，已有 Grant 需撤销 |
| LEFT | 红「已离职」 | 失去岗位归属；触发批量撤销评估 |
| UNKNOWN | 琥珀「同步未知」 | 来源不可达/回执缺失；不显示为有效 |
| ORPHANED | 红「归属缺失」 | 岗位/人员映射缺失，需治理处置 |

同步异常：`STALE` / `MISSING_POSITION` / `MEMBER_MISMATCH` / `DIGEST_MISMATCH` / `SOURCE_UNAVAILABLE`。

### 6.2 Approval（四类 kind）

```text
PENDING → APPROVED / REJECTED / EXPIRED / INVALIDATED
APPROVED → ACTIVATION_PENDING → ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED
```

- 四类：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`、**`market-grant-bulk-revoke`（新增）**。
- `market-install` 退役，仅历史只读。
- SEC Decision 与 MKT 激活回执分开显示（R06）。

### 6.3 BulkRevocation（新增）

```text
DRAFT → PENDING_APPROVAL → APPROVED → EXECUTING → PARTIALLY_SUCCEEDED / SUCCEEDED / FAILED
PENDING_APPROVAL → REJECTED / INVALIDATED（impactSnapshot 变化）
```

逐 Grant 结果：`REVOKED` / `FAILED` / `SKIPPED` / `CONFLICT`；部分失败不回滚已成功项。

### 6.4 UsageGrant / RevocationWave / Key

- Grant 状态沿用 v1（DRAFT/PENDING_APPROVAL/ACTIVE/REJECTED/REVOKED/EXPIRED/SUPERSEDED），新增**跨模块激活状态**（ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED）。
- Wave 状态沿用（IN_PROGRESS / CLOSED / CLOSED_WITH_PARTIAL / CLOSED_WITH_UNCERTAIN），增加**责任模块/异常分类/关闭条件**。
- Key：正常轮换 `ACTIVE→ROTATING→RETIRED`；紧急吊销 `ACTIVE→REVOKE_PENDING→REVOKED`（**NOT RUN，仅设计定义**）。

## 7. 跨页面数据传递

| 来源 → 目标 | 传递键 | 说明 |
|---|---|---|
| P09 → P01 | `principalId` / `orgPositionId` | 按主体下钻授权 |
| P01 → P02 | `grantId` | 详情 |
| P01 → P12 | 选中 `grantIds[]` / `orgPositionIds[]` | 批量撤权草稿（进入 P12 申请） |
| P02/P12 → P06 | `approvalId` | 授权/批量撤权审批 |
| P06 → P02 | `grantId` + activationReceipt | 激活后回查 |
| P06 → P12 | `bulkRevocationId` | 批量审批通过后执行 |
| P12/P03 → P04 | `waveId` / `bulkRevocationId` | 联动/执行明细 |
| P02/P04 → P08 | `keyId` | 签名证据回查 |
| P09/P11 → P11 | `traceId` / 对象 ID | 审计关联链 |
| P10 → P05 | `action/kind` | 注册表对照审批 kind |

## 8. 操作路径长度（修订后）

| 任务 | 路径 | 点击次数 |
|---|---|---|
| 查某岗位主体与关联授权 | 身份与主体 → 详情 → 关联 Grant | 3 |
| 单条撤销 | 授权列表 → 详情 → 撤销 → 确认 | 4 |
| 批量撤权 | 授权列表勾选 → 批量撤权申请 → 提交 → 审批 → 执行结果 | 5 |
| 审批授权/订阅/上架 | 审批中心 → 详情 → 通过/驳回 | 3 |
| 查看激活回执 | 审批详情（已通过）→ 激活回执面板 | 2 |
| 密钥正常轮换 | 密钥库 → 详情 → 轮换 → 确认 | 4 |
| 审计关联检索 | 安全审计关联 → 输入 ID → 链条 | 2 |

## 9. Human 五项决策同步（2026-11-12）

| 决策 | 落点 |
|---|---|
| OQ-SEC-02 导航归 SEC（治理中心·安全与审批） | §3 导航、MKT 入口边界 |
| OQ-SEC-03 扩展 `approvals`，`approval` 退役/合并 | §6.2、Handoff §6、数据模型 §3 |
| OQ-28 SEC/企业身份权威 + MKT 只读投影 | P09、P01 岗位列、批量撤权 |
| OQ-SEC-05/08 单条可撤销、批量需二次审批 | M01 vs P12、P06 批量 kind |
| OQ-SEC-06 目标态 5 类 purpose，仅 Release 已实现 | P07/P08 禁用未实现操作与标注 |

## 10. 开放问题（本轮剩余）

| ID | 问题 | 状态 |
|---|---|---|
| OQ-SEC-07 | 终止证据/补偿队列归属（SEC 聚合读模型 vs RUN 提供） | OPEN（Architect + RUN + SEC） |
| OQ-SEC-09 | `market-install` 历史审批只读映射范围 | OPEN（Manager + SEC；OQ-31 已建议） |
| OQ-SEC-10 | 审计导出再授权入口 | OPEN（本模块不含导出页） |
| OQ-SEC-14 | 批量撤权 impactSnapshot 变化后的重审批阈值 | OPEN（Architect/SEC，建议任何增加即重审） |
| OQ-SEC-15 | `revocationEpoch`/fencing 在 DSH 本地缓存的持久化与防回滚 | OPEN（Architect/SEC，建议签名时间戳+单调持久化） |

> 2026-11-11/12 已确认的 OQ-28/29/30/33/37/38/42 与五项 SEC 决策不再列为 OPEN；技术契约细节（API/表/字段）由 Architect 联合检查。

## 11. 2026-11-13 增量（TC-PD-SEC-01）

- **P05 审批中心**新增子视图「资源吊销（双人复核）」：REQUESTED/TTL/break-glass/事件号/影响/审批（申请人禁用）；**不新增第 5 类 approvals kind**（S-C：专用 `sec_resource_revocation`，二期并入）。
- **P11 安全审计关联**新增 `link_type=SECURITY_INCIDENT`：按 `securityIncidentId`/`externalIncidentRef` 检索，聚合 request→approve→execute→cascade；break-glass 缺 24h 复核显式标“证据缺失”。
- **R-05 202**：发起吊销返回 202 REQUESTED，资源状态不变；页面不得显示“已吊销”。
- **break-glass**：必须带 `sec-inc-YYYYMMDD-NNNN`（可快速建号）；立即执行；24h 内另一主体补复核，逾期 `BREAK_GLASS_REVIEW_PENDING`。
- 详细线框/流程/状态/HANDOFF 见 [13-resource-revocation-and-incident-design.md](./13-resource-revocation-and-incident-design.md)。
