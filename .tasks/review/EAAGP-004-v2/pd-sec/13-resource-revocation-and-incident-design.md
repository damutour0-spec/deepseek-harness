# 资源吊销与安全事件关联设计（TC-PD-SEC-01）

- 文档状态：**DRAFT / PROPOSED（2026-11-13）**；Human 决策 S-C/S-D/S-E 已定，**设计基线未冻结**。
- 任务卡：`decisions/task-cards-2026-11-13.md` → **TC-SEC-02 / TC-PD-SEC-01**
- 依据：`architect/contract-rework/final-round/s-sec-decisions.md`（S-A～S-F + R-05 202）、`p7-trust-root-sec.md`（节点信任根归 SEC）、`s-sec-decisions.md` §2.9–§2.12、`flt-read-apis-r09-r21.md` §15.2、`adopted-decisions.md` §6
- 范围：**P05 资源吊销视图、P11 `SECURITY_INCIDENT` 关联链、双人复核、break-glass + 24h 复核、R-05 202 REQUESTED**。这是 SEC 现有设计的**增量**，不改动 P01–P12 其他页面。
- 不做：不写生产代码/Migration/SEC 注册表；不实现 CA/证书/双人表；不改 FLT/Architect 文件。

## 1. 设计目标（一句话）

把"资源吊销"从**一次点击直接 REVOKED**，改成**可审计的双人复核流程**：请求返回 **202 REQUESTED（资源状态不变）** → 另一主体审批 → 才执行吊销并级联；紧急场景允许 **break-glass 先执行**，但必须带安全事件号并在 **24h 内补复核**；所有动作通过 **`SECURITY_INCIDENT`** 关联到同一事件链（P11）。

## 2. 与现有页面的关系

| 页面 | 增量 |
|---|---|
| **P05 审批中心** | 新增「资源吊销」视图（Tab 或二级入口）：REQUESTED 列表、TTL、事件号、break-glass、影响摘要、审批入口；**不新增第 5 类 `approvals` kind**（S-C：专用 `sec_resource_revocation`，二期并入 approvals） |
| **P11 安全审计关联** | 新增 `link_type=SECURITY_INCIDENT` 关联链：按 `securityIncidentId` 或 `externalIncidentRef` 检索，聚合 request/approve/break-glass/执行/级联 |
| **P08 资源详情（FLT）** | R-05 按钮文案改为「发起吊销（需二次确认）」；提交后展示 202 REQUESTED，不显示"已吊销"（跨模块约束，由 pd-flt 消费本规格） |
| **P03/P04** | 审批通过/break-glass 执行后的级联仍走撤权联动（revocationEpoch/Lease/ToolGrant/终止）；P05 只负责请求/审批，不重复展示终止明细 |

## 3. 角色与权限（S-E 7 Action）

| 动作 | Action | 允许主体 | 说明 |
|---|---|---|---|
| 暂停资源 | `mkt.resource.suspend` | 平台运维 / 安全响应 | 立即生效；`reasonClass=SECURITY` 时运行中按 ADR-14 终止 |
| 发起吊销请求 | `mkt.resource.revoke.request` | 平台运维 / 安全响应 | 返回 **202 REQUESTED**；资源状态不变 |
| 审批吊销 | `sec.resource.revoke.approve` | SEC 审批人/安全负责人 | **不得与 request 同一 Principal** |
| break-glass 立即吊销 | `sec.resource.revoke.breakglass` | SEC 安全值班 | 必须先建/引用安全事件号；24h 内补复核；**建议不与事后复核同人** |
| 管理 CA/信任根 | `sec.ca.manage` | 安全管理员 | 本设计只引用，不展开 CA 管理页 |
| 资源管理 | `mkt.resource.manage` | 平台运维 | 注册/暂停/恢复/轮换等 |
| 审计读取 | `sec.audit.read` | 审计员 | P11 关联链只读 |

**SoD 规则**：`request` 与 `approve` 不能同一 Principal；`break-glass` 与事后 `approve` 建议分离（同人 → `SOD_VIOLATION`）。该规则由 PDP 配置登记（S-E），UI 在决策前显式检查并禁用按钮。

## 4. 状态与 R-05 202 语义

### 4.1 吊销请求状态（`sec_resource_revocation`）

```text
[*] → REQUESTED (202, 资源状态不变, TTL 15min)
REQUESTED → APPROVED（另一主体审批通过）→ 执行吊销 + 级联 → REVOKED
REQUESTED → REJECTED（审批驳回）
REQUESTED → EXPIRED（TTL 15min 到期，自动失效）
REQUESTED → CANCELLED（申请人撤回）
BREAK_GLASS → EXECUTED（立即吊销 + 级联）→ 24h 内 POST_REVIEWED
                                      └ 超 24h → BREAK_GLASS_REVIEW_PENDING（告警）
```

| 状态 | 页面表达 | 允许操作 |
|---|---|---|
| REQUESTED | 琥珀「待审批」+ TTL 倒计时 + 202 回执信息 | 审批（非申请人）、驳回、撤回 |
| APPROVED | 蓝「已批准·执行中」 | 查看执行/级联 |
| REJECTED / EXPIRED / CANCELLED | 灰/红 | 只读；重新发起 |
| BREAK_GLASS / EXECUTED | 红「break-glass 已执行」+ `sec-inc-…` + 24h 倒计时 | 事后复核（不同主体） |
| POST_REVIEWED | 绿「已补复核」 | 只读 |
| BREAK_GLASS_REVIEW_PENDING | 红「24h 未补复核」 | 立即复核/升级告警 |

### 4.2 R-05 `202 REQUESTED` 的界面状态（关键验收点）

请求提交后**不得**出现「已吊销 / REVOKED」绿色状态。界面必须显示：

- HTTP **202** + `status: "REQUESTED"`（而非 200 直接改状态）；
- `revocationRequestId`、`payloadHash`、`expiresAt`（TTL 15min）、资源当前状态（不变）；
- 文案：「吊销请求已受理，等待二次审批；资源尚未吊销」；
- 操作：查看请求、撤回、等待审批；
- 若审批通过：再显示「已批准 → 执行吊销 → 级联中 → REVOKED」，不提前显示。

## 5. 线框

### 5.1 P05 审批中心 · 资源吊销视图

```text
E ┌ 面包屑：治理中心 / 审批中心 / 资源吊销 ───────────────────────────────────────────────────┐
  │ 页头：[资源吊销]                                      [刷新] [安全事件号规则]           │
  ├ ① 视图切换：[审批待办] [资源吊销]（当前）                                             │
  ├ ② 统计：REQUESTED（待审批）│ 即将过期（<5min）│ break-glass 待复核 │ 已执行/已拒绝       │
  ├ ③ 筛选：[状态 v] [原因 v] [事件号/资源ID 搜索] [TTL v] [查询] [清除]                    │
  ├ ④ 表：请求/资源 │ 原因/事件号 │ 申请人 │ 影响摘要 │ TTL │ 状态 │ 操作 ─────────────────┤
  │     ├ 行：rvk.… + resourceId │ SECURITY/… + sec-inc-… + externalRef │ 申请人+Principal │
  │     │      影响：Lease/ToolGrant/运行会话 │ 14:32 剩余 │ REQUESTED │ [审批]（申请人禁用）│
  │     ├ break-glass 行：红色「BREAK_GLASS」+ 24h 倒计时 + [事后复核]（不同主体）        │
  │     └ 空/加载/错误/无权限整区替换；REQUESTED 不得显示为 REVOKED                         │
  ├ ⑤ 页脚：request≠approve；break-glass 必须带事件号；TTL 15min；二期并入 approvals          │
  └───────────────────────────────────────────────────────────────────────────────────────────┘
```

### 5.2 P05 · 发起吊销请求（R-05，202）

```text
        ┌ 发起吊销（需二次确认） ─────────────────────────────────────────────── [✕] ┐
        │ 目标：dsh-res.0194 · plant-shanghai-quality-01 · 当前状态 ACTIVE            │
        │ ⚠ 吊销将影响 2 个运行会话 / 3 Lease / 4 ToolGrant；需二次审批                │
        │ 安全事件号 *：[sec-inc-20261113-0007 v]（或 [break-glass 建号]）             │
        │ 外部事件引用（SOC）：[INC-2026-1113-77]（可选）                             │
        │ 原因 *：[证书泄露/失控/安全事件/策略要求 v]  备注：[…]                      │
        │ 影响摘要：[Lease 3 · ToolGrant 4 · 会话 2 · 影响资源 1]                     │
        │ [✓] 我确认这只是吊销请求，资源在二次审批通过前保持不变                        │
        │                                        [取消] [提交吊销请求（202）]          │
        └──────────────────────────────────────────────────────────────────────────────┘
提交后：
        ┌ 202 REQUESTED · 已受理，尚未吊销 ────────────────────────────────────── [✕] ┐
        │ revocationRequestId：rvk.01HQ…   status：REQUESTED                          │
        │ payloadHash：sha256:…           expiresAt：2026-11-13 10:32（15min TTL）     │
        │ 资源状态：ACTIVE（未改变）      审批人：需另一主体（申请人不可审批）           │
        │ [查看请求] [撤回] [关闭]                                                      │
        └──────────────────────────────────────────────────────────────────────────────┘
```

### 5.3 P05 · break-glass 立即吊销 + 24h 复核

```text
        ┌ break-glass 立即吊销（紧急） ───────────────────────────────────────── [✕] ┐
        │ 适用：证书泄露/失控/活跃攻击；必须有安全事件号（可快速建号）                  │
        │ [创建事件号（BREAK_GLASS）] → sec-inc-20261113-0008（立即返回）              │
        │ 目标/原因/影响摘要（只读，来自资源详情）                                      │
        │ ⚠ 将立即吊销并级联（Lease/ToolGrant/运行中会话终止）；24h 内必须补复核       │
        │ [✓] 我确认这是 break-glass，已带事件号；事后由另一主体复核                    │
        │                                        [取消] [立即吊销（break-glass）]       │
        └──────────────────────────────────────────────────────────────────────────────┘
执行后行状态：BREAK_GLASS · sec-inc-… · 24h 倒计时 · [事后复核]（同人禁用）
超 24h：红色「BREAK_GLASS_REVIEW_PENDING」+ 告警；资源保持 REVOKED，不自动恢复。
```

### 5.4 P11 安全审计关联 · `SECURITY_INCIDENT` 链

```text
E ┌ 面包屑：治理中心 / 安全审计关联 ─────────────────────────────────────────────────────────┐
  │ 页头：[安全审计关联]                                          [刷新] [关联规则]          │
  ├ 检索：[securityIncidentId / externalIncidentRef / resourceId / traceId] [检索] [清除]     │
  ├ ① 事件摘要：sec-inc-20261113-0007 · SECURITY_INCIDENT · 风险 HIGH · 资源 1 · 状态 已执行  │
  ├ ② 关联链（点击节点展开证据）：                                                             │
  │    SECURITY_INCIDENT → RESOURCE_REVOKE_REQUESTED → RESOURCE_REVOKE_APPROVED →             │
  │    RESOURCE_REVOKE_EXECUTED → LEASE/TOOLGRANT 失效 → SESSION TERMINATION                    │
  │    （break-glass：SECURITY_INCIDENT → BREAK_GLASS_EXECUTED → POST_REVIEW_PENDING → REVIEWED）│
  ├ ③ 链路节点：类型/对象 ID/状态/时间/actor/证据 digest；缺环红色「证据缺失」                  │
  ├ ④ 页脚：只读；缺环不推断；导出不在本页（OQ-SEC-10）                                        │
  └───────────────────────────────────────────────────────────────────────────────────────────┘
```

## 6. 流程图

### 6.1 常规双人复核（R-05 202）

```mermaid
sequenceDiagram
    autonumber
    participant OPS as 平台运维/安全响应
    participant FLT as FLT 资源 API
    participant SEC as SEC 资源吊销
    participant AP as SEC 审批人(另一主体)
    participant RUN as RUN/GW/DSH
    OPS->>FLT: POST /dsh/resources/{id}/revoke（expectedRevision/reason/confirmResourceId/incidentId）
    FLT->>SEC: 创建 sec_resource_revocation（REQUESTED）
    SEC-->>OPS: **202** {revocationRequestId,payloadHash,expiresAt,status:"REQUESTED"}
    Note over OPS,FLT: 资源状态不变；TTL 15min；页面不得显示已吊销
    AP->>SEC: 审批通过（approve）
    SEC->>SEC: SoD 校验：request 主体 ≠ approve 主体；事件号存在
    SEC->>FLT: 批准执行
    FLT->>RUN: 资源 REVOKED + 级联（Lease/ToolGrant/epoch/终止）
    RUN-->>SEC: 执行/终止证据
    SEC-->>AP: 状态 REVOKED + 证据链
```

### 6.2 break-glass + 24h 复核

```mermaid
flowchart TB
    A["紧急事件（证书泄露/失控）"] --> B["创建/引用安全事件号<br/>sec-inc-YYYYMMDD-NNNN（可 break-glass 快速建号）"]
    B --> C["break-glass 立即吊销<br/>sec.resource.revoke.breakglass"]
    C --> D["资源 REVOKED + 级联（Lease/ToolGrant/epoch/终止）"]
    D --> E["审计：BREAK_GLASS_EXECUTED + link SECURITY_INCIDENT"]
    E --> F{"24h 内另一主体补复核?"}
    F -->|是| G["POST_REVIEWED（留痕；不自动恢复）"]
    F -->|否| H["BREAK_GLASS_REVIEW_PENDING（告警/升级）"]
```

### 6.3 事件号与关联链

```mermaid
flowchart LR
    I["sec-inc-YYYYMMDD-NNNN<br/>唯一键 tenantId+id"] --> R["RESOURCE_REVOKE_REQUESTED"]
    I --> A["RESOURCE_REVOKE_APPROVED"]
    I --> X["RESOURCE_REVOKE_EXECUTED / BREAK_GLASS_EXECUTED"]
    I --> P["BREAK_GLASS_POST_REVIEW"]
    I --> L["Lease/ToolGrant 失效"]
    I --> T["SESSION TERMINATION"]
    I --> G["P11 关联链<br/>link_type=SECURITY_INCIDENT"]
    I -. "externalIncidentRef（SOC）" .-> S["外部 SOC 工单"]
```

## 7. 交互规则与验收映射

| 规则 | UI 行为 | 验收 |
|---|---|---|
| R-05 202 | 提交后显示 REQUESTED + 202 回执；资源状态不变；不显示 REVOKED | 页面无“已吊销”绿色状态；显示 requestId/hash/expiresAt |
| 双人复核 | 申请人行内「审批」禁用并提示 SoD；API 同人 → `SOD_VIOLATION` | request 与 approve 不能同一主体 |
| TTL 15min | REQUESTED 行倒计时；过期自动 EXPIRED，审批按钮禁用 | 过期后不可审批/执行 |
| break-glass | 必须带事件号（可快速建号）；立即执行；行显示 24h 倒计时与事后复核 | 24h 未复核 → `BREAK_GLASS_REVIEW_PENDING` |
| 事件号 | P05 行显示 `sec-inc-…` + externalIncidentRef；P11 可按其检索 | 唯一键 tenantId+id；缺号 → `SECURITY_INCIDENT_REQUIRED` |
| 关联链 | P11 聚合 request/approve/execute/lease/toolgrant/termination | 缺环标"证据缺失"，不推断 |
| 暂停 vs 吊销 | suspend 立即生效（200 可保持）；revoke 202 REQUESTED | 两者状态/文案不混用 |
| 二期迁移 | 页面标注"二期并入 approvals"；不新增第 5 类 kind | 不伪造 `market-resource-revoke` kind |

## 8. 页面/状态矩阵（增量）

| 状态 | P05 资源吊销 | P11 事件链 |
|---|---|---|
| 正常 | 列表/统计/TTL/操作 | 摘要+关联链 |
| 空 | 无吊销请求（≠无权限） | 无匹配事件（≠无权限） |
| 加载 | 表格/统计骨架 | 链路骨架 |
| 错误 | 503 + requestId + 重试 | 503 + requestId + 重试 |
| 无权限 | 403 `sec.approval.read`，不泄露资源 | 403 `sec.audit.read` |
| 冲突 | 已被他人审批/已过期/TTL 到期 → 刷新 | 事件链追加 → 刷新 |
| stale | TTL/审批投影 stale 标注 | 审计延迟标注 |
| UNKNOWN | 执行回执未知（REQUESTED 不等于执行） | 缺环/未回传证据 |
| SoD | 申请人审批按钮禁用 + `SOD_VIOLATION` | — |
| break-glass 超时 | `BREAK_GLASS_REVIEW_PENDING` 红色 | 链路缺复核节点 |

## 9. 数据/API 与 Handoff 增量

| 对象/动作 | API（建议） | 说明 |
|---|---|---|
| 发起吊销（R-05） | `POST /api/v1/market/dsh/resources/{id}/revoke` | **202** `{revocationRequestId,payloadHash,expiresAt,status:"REQUESTED"}`；资源状态不变；TTL 15min |
| 暂停（对照） | `POST /api/v1/market/dsh/resources/{id}/suspend` | 200 立即生效；security 原因运行中按 ADR-14 终止 |
| 审批吊销 | `POST /api/v1/sec/resource-revocations/{id}/decide` | 双人/SoD/事件号校验；通过后执行+级联 |
| 列表/详情 | `GET /api/v1/sec/resource-revocations?status&resourceId&incidentId`、`GET .../{id}` | P05 视图 |
| break-glass 建号 | `POST /api/v1/sec/security-incidents`（`mode=BREAK_GLASS`） | 立即返回 `sec-inc-…`；紧急也必须带号 |
| 事件关联链 | `GET /api/v1/sec/audit-links?incidentId|externalIncidentRef&cursor` | P11；`link_type=SECURITY_INCIDENT` |
| 错误码 | `DUAL_CONTROL_REQUIRED`/`SOD_VIOLATION`/`SECURITY_INCIDENT_REQUIRED`/`SECURITY_INCIDENT_SEQ_EXHAUSTED`/`FLT_*` 同义 | UI 映射见 §10 |

字段（读模型）：`revocationRequestId`、`resourceId`、`expectedRevision`、`reasonClass`、`securityIncidentId`、`externalIncidentRef`、`requestedBy`、`requestedAt`、`expiresAt`、`status`、`payloadHash`、`impact{leases,toolGrants,sessions}`、`approvedBy`、`breakGlass{by,at,postReviewDeadline,postReviewBy,postReviewStatus}`、`cascade{epoch,terminationIds}`。

## 10. 错误码 → UI

| 错误码 | 页面 | UI |
|---|---|---|
| `DUAL_CONTROL_REQUIRED` | P05 审批 | “需另一主体审批”；按钮禁用/提示 |
| `SOD_VIOLATION` | P05 | “申请人不得审批自己的请求”；按钮禁用 |
| `SECURITY_INCIDENT_REQUIRED` | 发起/break-glass | 必须选择/创建事件号；提交禁用 |
| `SECURITY_INCIDENT_SEQ_EXHAUSTED` | break-glass 建号 | 409；提示联系 SEC/次日重试；不截断/复用 |
| `REVOCATION_REQUEST_EXPIRED` | P05 | TTL 到期，审批禁用；可重新发起 |
| `BREAK_GLASS_REVIEW_PENDING` | P05/P11 | 红色提示 24h 未复核；升级告警 |
| `FLT_DUAL_CONTROL_REQUIRED` / `FLT_SOD_VIOLATION` / `FLT_SECURITY_INCIDENT_REQUIRED` | FLT/P05 | 与 SEC 同义映射；文案一致 |

## 11. 验收标准（设计级）

1. P05 资源吊销视图有线框/状态/操作；申请人无法审批自己的请求（禁用 + 文案）。
2. R-05 提交后显示 **202 REQUESTED**，资源状态不变；无“已吊销”绿色状态；显示 requestId/payloadHash/expiresAt。
3. break-glass 必须先有事件号（可快速建号）；执行后行显示 24h 倒计时与事后复核入口；超时红色待办。
4. P11 可按 `securityIncidentId`/`externalIncidentRef` 检索，链路包含 request/approve/execute/cascade，缺环显式标注。
5. 事件号格式 `sec-inc-YYYYMMDD-NNNN`、唯一键 `tenantId+id`、保留 externalIncidentRef。
6. 页面明确“二期并入 approvals”，不新增第 5 类 kind。

## 12. 实现状态（2026-11-13 更新）

- **已实现（SEC 侧后端）**：`governance/db/migration-v31-sec-resource-revocation.sql`（`sec_resource_revocation`、`sec_resource_revocation_decision`、`sec_security_incident_seq`、`sec_security_incident`）；`governance/src/sec-resource-revocation.ts`（R-05 202、双人审批、break-glass+24h、事件号、列表/详情）；已注册 `registerSecResourceRevocation`。
- **已验证**：嵌入 PostgreSQL 测试 7/7 PASS（202 REQUESTED、request≠approve、SoD、过期、break-glass+24h、事件号序列、DB CHECK）。
- **QA P1-3 已修复**：过期判定 UPDATE `EXPIRED` 后先 COMMIT 再抛 410；测试断言 410 后 GET `status=EXPIRED`（不再回滚为 REQUESTED）。
- **仍 NOT RUN**：真实 FLT 资源吊销/级联执行、生产 DSH 联动、生产部署验收；未 commit/push。
- 设计线框/流程图本文件 §5/§6 仍为 UI 基线；实现与本设计对齐。
