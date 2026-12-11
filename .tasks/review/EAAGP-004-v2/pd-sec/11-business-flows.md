# 业务流程（T4-SEC · v2 修订稿）

- 文档状态：**DRAFT / REVISED（2026-11-12）**；未冻结。
- 上游：[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)、[10-system-position-and-design-rationale.md](./10-system-position-and-design-rationale.md)
- 目的：把修订后的端到端流程、异常分支、责任模块与关闭条件写清，供 Human 评审与 Architect 联合检查。

## 1. 身份同步与异常处置（P09）

```mermaid
sequenceDiagram
    participant IDP as 企业身份/IdP
    participant SEC as SEC Principal Registry
    participant MKT as MKT 只读投影
    participant AP as SEC 撤权/审批

    IDP->>SEC: 用户/组织/岗位/在职状态同步（带 version/digest）
    SEC->>SEC: 生成 Principal（USER / ORG_POSITION）并记录来源/digest
    SEC-->>MKT: 只读岗位投影（Human 决策 OQ-28）
    alt 同步正常
        SEC->>AP: 主体有效（ACTIVE）
    else 同步异常
        SEC->>SEC: 标记 STALE / MISSING_POSITION / MEMBER_MISMATCH / DIGEST_MISMATCH / SOURCE_UNAVAILABLE
        SEC->>AP: 相关 Grant 不显示为"已确认有效"；按策略触发撤销评估
    end
    IDP->>SEC: 离职/调岗/岗位停用
    SEC->>AP: 批量撤销评估（命中岗位的 Grant）
```

- Principal Registry 只做治理视图，**不维护企业主数据**；异常可发起"重新同步（演示）"，主数据权威在 IdP。
- 同步异常不得被渲染为 `ACTIVE`；关联 Grant 仍可能存在，但显示"主体有效性未知/归属缺失"。

## 2. 授权申请 → 审批 → 激活回执（P05/P06/P02）

```text
业务模块创建审批（payloadHash/expiresAt）
→ SEC 校验（kind/payloadHash/时效/职责分离/nonce）
→ 决策 APPROVED / REJECTED / INVALIDATED / EXPIRED
→ 通过后：ACTIVATION_PENDING（等待 MKT 二次校验）
→ MKT 成功：ACTIVE + 激活回执；SEC 页面显示回执
→ MKT 失败：ACTIVATION_FAILED（版本/能力/环境/参数）
→ 回执超时：RECEIPT_LOST（按 approvalId 幂等查询，不显示已生效）
→ 参数变化：PARAM_CHANGED（旧审批失效，重新提交）
```

**异常分支**：

| 场景 | SEC 表现 | 下游 |
|---|---|---|
| payloadHash 不一致 | INVALIDATED，禁止决策 | Grant 回 DRAFT，重新提交 |
| 过期 | EXPIRED，按钮禁用 | 需新审批 |
| 申请人=决策人 | SoD 失败，按钮禁用 | 换审批人 |
| nonce 已消费 | 返回首次决策，无第二次副作用 | 幂等查询 |
| 激活回执丢失 | `RECEIPT_LOST` + "按 approvalId 查询" | 幂等重放不重复激活 |
| 激活失败 | `ACTIVATION_FAILED` + 原因 | 修正后重新审批 |
| 延迟 | `ACTIVATION_PENDING` + 超时提示 | 不提前显示 ACTIVE |

## 3. 单条撤销（M01 → P03/P04）

```text
P02 撤销 → M01 影响预览（会话/Lease/ToolGrant/原因）
→ 确认（原因必填 + 勾选）→ MKT revoke（幂等）
→ MKT 回执 Grant=REVOKED
→ RUN/GW：Lease/ToolGrant 失效 + revocationEpoch+1 + fencing
→ 推送终止 → 本地 PEP 拒新调用 → 安全点
→ TERMINATED / PARTIAL / UNCERTAIN + 证据
→ 关闭条件：MKT 回执 + epoch + 终态（或 partial+补偿责任）
```

**顺序硬约束**：授权失效（MKT 回执 + epoch/fencing）**先于**终止回执；页面先显示"凭证失效"再显示"终止中"。SEC 不先记录"已终止"。

## 4. 批量撤权审批与执行（P01 → P12 → P06 → P12/P03）

```mermaid
flowchart TB
    A["P01 勾选 ACTIVE Grants / 组织岗位<br/>或从主体关联发起"] --> B["P12 批量撤权申请<br/>targetGrantIds / orgPositionIds / reason / impactSnapshot"]
    B --> C["创建审批 kind=market-grant-bulk-revoke<br/>payloadHash 绑定 impactSnapshot"]
    C --> D["二次审批：申请人≠审批人<br/>校验影响快照/风险/SoD"]
    D -->|驳回| D1["REJECTED：不执行"]
    D -->|通过| E["批量执行任务（逐 Grant 幂等命令）"]
    E --> F["逐 Grant 结果：REVOKED / FAILED / SKIPPED / CONFLICT"]
    F --> G["为成功项关联撤权联动批次；失败项可重试/转人工"]
    G --> H["关闭条件：全部结果有回执 + 受影响会话终态<br/>+ partial/补偿责任明确"]
```

| 规则 | 说明 |
|---|---|
| 不复用 M01 | 批量是独立审批流程，有 payload/审批/执行任务/逐项结果 |
| 影响快照绑定 | 审批时 `impactSnapshot` 与执行时不一致 → 需重新审批（`BULK_IMPACT_CHANGED`） |
| 部分失败 | 不回滚已成功项；逐项重试，保留首次结果 |
| 租户级 | 同流程，但审批要求更严格（建议双人/安全负责人）；参数待 Architect/Human |
| 审计 | 申请、审批、逐项执行、失败重试、关闭全部留证 |

## 5. 密钥正常轮换（P07/P08）

```text
P08 → 轮换密钥…（仅已实现 purpose 可操作）
→ 预览新 keyId + 重叠窗口（3/7/14 天）+ 勾选"验证方同步计划"
→ 新钥进入信任库并开始签名（ACTIVE）
→ 旧钥 ROTATING（窗口内仍可验签）
→ 窗口结束 → RETIRED（历史证据仍可按原 keyId 验证）
```

- 未实现 purpose（MANIFEST/LEASE/TOOL_GRANT/READY）**禁用轮换/验签**，显示"目标能力，尚未开放"（SEC-R13）。
- 信任链：Release→Manifest→SessionManifest→Lease/ToolGrant→Ready，keyId 可回查信任锚。

## 6. 紧急吊销（P08，NOT RUN）

```text
ACTIVE → REVOKE_PENDING → REVOKED（设计定义，实现 NOT RUN）
```

- 与正常轮换分离：紧急吊销用于密钥泄露/失控，需更高权限 + 影响评估 + 审计；**本设计只画生命周期与 NOT RUN 标注**，不提供可执行入口。
- 吊销后验签失败关闭；历史证据仍可追溯（按原 keyId + 归档信任锚）。

## 7. 安全审计关联检索（P11）

```text
输入：principalId / approvalId / grantId / sessionId / toolGrantId / waveId
→ 关联链：Principal → Approval → Decision → Grant → Activation → Session → ToolGrant → Revocation → Termination
→ 缺环显示"证据缺失/未关联"；不推断、不补造
→ 只读；导出不在本页（OQ-SEC-10）
```

- 关联依据：tenantId、requestId/traceId、对象 ID、digest；跨模块对象以 ID 引用。
- 审计员只读；敏感原文需额外权限（本设计不展开）。

## 8. 跨模块状态组合（页面必须分开显示）

| 组合 | 页面表达 | 禁止 |
|---|---|---|
| SEC APPROVED / MKT ACTIVATION_PENDING | 审批通过 + 等待激活 | 显示"已授权" |
| SEC APPROVED / MKT ACTIVE / RUN 无回执 | 已授权 + 运行投影未知 | 显示"运行中" |
| SEC 已命令撤销 / MKT REVOKED / RUN 未回执 | "已撤销 + 凭证失效待确认" | 显示"撤权完成" |
| MKT REVOKED / RUN epoch 已升 / 会话 TERMINATING | "凭证失效 + 终止中" | 显示"已终止" |
| 会话 TERMINATED（`isPartial=true`）/ 补偿 PENDING | "已终止·部分完成 + 补偿待处理" | 显示"全部完成" |
| 回执丢失（激活/终止/补偿） | `RECEIPT_LOST` / `UNKNOWN` | 显示成功 |
| 主体同步异常 + Grant ACTIVE | "主体有效性未知" | 显示"有效" |

## 9. 责任模块与关闭条件

| 对象/动作 | 责任模块 | 关闭条件 |
|---|---|---|
| Grant 状态与激活回执 | MKT | MKT 回执（ACTIVE/FAILED）+ 幂等查询 |
| Approval/Decision | SEC | 决策记录 + nonce 消费 + 审计 |
| Lease/ToolGrant/epoch/fencing | RUN/GW/DSH | 失效回执 + epoch 递增 + 本地 PEP fencing 证据 |
| 会话终止/partial/补偿 | RUN/DSH | TERMINATED/PARTIAL/UNCERTAIN + 证据 + 补偿责任 |
| 密钥/信任锚 | SEC | 轮换完成/信任锚更新；紧急吊销 NOT RUN |
| 审计关联 | SEC | 关联链完整或显式标缺环 |

## 10. NOT RUN

- 真实身份同步/岗位归属、审批事务、激活回执、批量执行、fencing/epoch、终止/补偿、密钥轮换/吊销：**NOT RUN**。
- 本文件是目标态流程设计，不代表已实现；接口/字段由 Architect 在联合检查中确认。
