# SEC 板块：EAAGP 企业安全治理控制面 · 定位、集成与设计思路（修订稿）

- 文档状态：**DRAFT / REVISED（v2，2026-11-12）**。已按 Human 2026-11-12 评审意见修订；**设计基线未冻结**，仍不构成开发授权。
- 修订依据：[revision-task.md](./revision-task.md)（Human 评审：保留 8 页结构，重点补身份治理、批量撤权审批、跨模块撤权契约，同步五项决策）
- 上游：[架构蓝图 v2.1 §3.1](../../../../docs/architecture/架构蓝图.md)、[技术方案 v1.2](../../../../docs/architecture/技术方案.md)、[架构影响分析 v2.1](../../../../docs/architecture/架构影响分析-v2.1.md)、[SEC 板块影响方案](../architect/module-impact-plans/sec.md)、[UsageGrant 契约](../architect/usage-grant-contract.md)、[立即终止契约](../architect/immediate-termination.md)、[资源交付契约](../architect/resource-manifest-contract.md)、[Tool Gateway 契约](../architect/tool-execution-modes.md)、ADR-8/10/11/12/13/14
- 决策来源：[OQ 闭环与并行计划 §6（2026-11-12）](../OQ-closure-and-parallel-plan.md)（五项 Human 决策）、[Decision Log](../decision-log.md)、ADR 0006～0012
- 说明：本文中的 API、数据表、状态均为**目标态设计理解**；`proposed` 契约不等于已批准接口，代码现状不等于目标态。

## 1. 定位修订：SEC 是企业安全治理控制面

**原理解（v1）**：SEC = 安全审批模块（授权/审批/密钥/撤权四类页面）。
**修订后（v2）**：SEC = **EAAGP 企业安全治理控制面**，覆盖六类治理能力：

| # | 治理能力 | 内容 | 本设计中的落点 |
|---|---|---|---|
| 1 | **身份与主体** | Principal Registry：USER / ORG_POSITION / SERVICE / DSH_RESOURCE 的来源、有效性、归属、同步异常 | P09 身份与主体（新增） |
| 2 | **权限策略引用** | Action 注册表、policyVersion、Decision 引用；SEC 不重算策略 | P10 Action 注册表（新增，只读） |
| 3 | **授权决策** | UsageGrant/AutomationSubscription/Listing 审批；payloadHash/SoD/nonce/时效 | P05/P06 |
| 4 | **凭证信任** | Release/Manifest/Lease/ToolGrant/Ready 的 keyId、信任锚、轮换、吊销 | P07/P08 |
| 5 | **运行时安全状态** | 授权有效性、revocationEpoch、fencing、Lease/ToolGrant 状态、终止结果（只读投影） | P02/P03/P04 |
| 6 | **审计证据** | Principal→Approval→Grant→Session→ToolGrant→Revocation→Termination 关联检索、证据校验 | P11 安全审计关联（新增）+ 各详情页证据 |

> 新增两项治理视图（SEC-R01/R07/R08）：**P09 身份与主体**、**P10 Action 注册表**、**P11 安全审计关联**。原 P01–P08 八页骨架保留，页面职责不做推翻。

## 2. SEC / PDP / PEP 三层模型（先分清 Decision 与 Policy Decision）

| 层 | 角色 | 产出 | 权威 | 不做什么 |
|---|---|---|---|---|
| **SEC** | 治理控制面 | 审批记录、SEC Decision、Action/kind 注册、Principal Registry、密钥/信任锚、撤权命令与证据 | 治理事实（谁基于什么被允许/撤销） | 不做运行期策略计算，不执行工具，不硬杀会话 |
| **PDP** | 策略计算面 | Policy Decision（allow/deny + obligations + policyVersion） | 运行期策略判定 | 不拥有审批记录，不直接执行 |
| **PEP** | 执行拦截点（DSH 本地 / Gateway） | 拦截/放行、本地 fencing、审计事件 | 实际执行边界 | 不重新定义审批/策略，只执行与上报 |

**SEC Decision ≠ PDP Policy Decision**：

| 概念 | 产生者 | 内容 | 使用方 | 页面 |
|---|---|---|---|---|
| **SEC Decision** | SEC 审批/撤销事务 | 审批结论、revocation 命令、Decision v2（grant/revoke/terminate 等） | MKT、RUN、审计 | P06/P04/P11 |
| **PDP Policy Decision** | 策略中心 | allow/deny、obligations、policyVersion、风险/复核 | PEP、MKT/AUTO | 不在 SEC 页面定义（SEC 只引用 policyVersion） |
| **PEP 执行结果** | DSH 本地 PEP / Gateway | 允许/拒绝、fencing epoch、证据 | RUN/审计 | P04 只读投影 |

三层的关系：SEC 记录"谁被允许/被撤销"，PDP 计算"此刻是否允许"，PEP 在"执行前最后一刻"用短凭证 + epoch + fencing 拦截。**任何一层都不能替代另一层，缓存也不能替代 PEP。**

## 3. 系统位置（修订后）

```mermaid
flowchart TB
    subgraph ENTRY["入口"]
        HUMAN["Human 决策者"]
        ADMIN["管理后台 · 治理中心·安全与审批<br/>（本设计）"]
        DSHC["DSH 客户端"]
    end

    subgraph GOV["中心治理面"]
        subgraph SEC["SEC 企业安全治理控制面"]
            PR["Principal Registry<br/>身份与主体"]
            AR["Action Registry<br/>动作/kind 注册"]
            AP["审批与 Decision<br/>四类 kind（含批量撤权）"]
            KY["密钥与信任库<br/>5 类 purpose"]
            RV["撤权命令与证据<br/>epoch/fencing/终止追踪"]
            AU["审计关联与证据<br/>Principal→Termination"]
        end
        subgraph MARKET["MKT 市场域"]
            LIST["Listing / Revision"]
            GRANT["UsageGrant（事实）"]
            SUBS["AutomationSubscription"]
        end
        subgraph CORE["平台核心域"]
            ASSET["资产仓库 / Release / Artifact"]
            EVA["评估 / 门禁"]
        end
        subgraph SAFE["安全计算与执行"]
            PDP["策略中心 PDP<br/>Policy Decision"]
            GW["Tool Gateway / ToolGrant"]
        end
        subgraph OPS["运行与调度域"]
            FLEET["舰队注册 / attestation"]
            RUN["运行台账 / Lease / TaskRun"]
            AUTO["自动化与调度"]
            DELIV["会话资源交付 / Manifest"]
        end
    end

    subgraph RT["运行时 DSH 舰队"]
        PEP["DSH 本地 PEP<br/>fencing / 拦截 / 证据"]
        MCP["MCP / 连接器"]
    end

    HUMAN --> ADMIN
    ADMIN --> PR
    ADMIN --> AR
    ADMIN --> AP
    ADMIN --> KY
    ADMIN --> RV
    ADMIN --> AU
    ADMIN --> MARKET
    DSHC --> MARKET
    DSHC --> DELIV
    MARKET -->|digest 引用| ASSET
    MARKET --> EVA
    GRANT -->|授权事实| PDP
    MARKET -->|提交审批| AP
    AUTO -->|提交订阅审批| AP
    AP -->|SEC Decision| MARKET
    AP -->|SEC Decision| AUTO
    KY -->|信任根/keyId| DELIV
    KY -->|信任根/keyId| GW
    PR -->|主体/岗位有效性| PDP
    AR -->|Action/kind 元数据| AP
    RV -->|撤销命令 / 审批| MARKET
    RV -->|终止请求 / epoch| RUN
    RUN -->|终止/回证| PEP
    PDP -->|Policy Decision| PEP
    FLEET -->|资源/attestation| RUN
    FLEET -->|可用资源| AUTO
    DELIV -->|Manifest/Lease| PEP
    GW -->|ToolGrant/授权| MCP
    PEP -->|执行证据| RUN
    AP -->|审批/证据| AU
    RV -->|联动证据| AU
    AU -->|审计事件| SOC["审计 / OTel / SOC"]
```

## 4. 集成关系

### 4.1 上游

| 上游 | SEC 消费 | 用于 |
|---|---|---|
| 企业身份/IdP（企业微信） | 用户、组织、岗位、在职状态 | Principal Registry、组织岗位主体、离职/调岗撤权（Human 决策 OQ-28=A：SEC/企业身份权威） |
| 策略中心 PDP | policyVersion、Policy Decision 引用 | 审批/Decision 展示与审计关联；SEC 不重算策略 |
| 资产仓库/RBR/EVA | Release、BuildArtifact、EvaluationRun + digest | 审批 payload 固定版本与证据绑定 |
| 舰队注册 FLT | DSHResource、attestation、resourceId | 资源门禁、DSH_RESOURCE 主体、运行时安全状态 |
| 运行台账 RUN / Lease | TaskRun/Session/Lease、终止证据、epoch | 撤权联动、终止追踪、审计关联 |
| Tool Gateway GW | ToolGrant 状态、工具注册 | 工具凭证与撤权联动 |

### 4.2 下游

| 下游 | 依赖 SEC | 说明 |
|---|---|---|
| MKT | 四类 kind 审批（含 **批量撤权审批**）；审批/激活回执 | Grant/Subscription/Listing 生效前必须审批；MKT 二次校验后状态变更 |
| AUTO | 订阅审批、停用/到期终止 | 高风险 Actions 仍需 PDP/PEP + 人工复核 |
| RUN/DSH | 撤销命令、epoch/fencing、终止请求、审计 | SEC 命令/证据；RUN 执行；禁止 SEC 单方面记"已撤" |
| FLT | 资源注册门禁、DSH_RESOURCE 主体 | 未注册资源不得进入目录/会话 |
| DELIV/GW | 信任根、keyId、ToolGrant 签名/验签 | 验签失败关闭 |
| DSH 客户端 | 消费侧状态 | 只读显示审批/生效/撤销/终止 |
| 审计/SOC | 全链路审计事件 | 只追加、可校验、导出再授权 |

### 4.3 撤权三层权威（SEC-R03 核心）

| 层 | 权威 | 拥有什么 | SEC 的关系 |
|---|---|---|---|
| **MKT** | Grant 事实 | Grant 状态、能力裁剪、撤销请求的落地（`REVOKED`）、激活/撤销回执 | SEC 发起命令/审批；**不直接改 Grant 表** |
| **RUN / GW / DSH** | 运行期凭证与终止 | Lease/ToolGrant 失效、`revocationEpoch`、fencing、终止推送、安全点、partial/补偿 | SEC 记录命令与证据；**只读投影**；重试仅请求 |
| **SEC** | 治理事实 | 审批/Decision、批量撤权审批、Action/kind、Principal、密钥/信任锚、审计证据 | 权威在"是否允许/是否发起/证据" |

**禁止状态**：SEC 记录"已撤销"，而 MKT 仍 ACTIVE 或 RUN 仍允许执行。设计约束：
1. 撤销必须走 MKT `revoke`（幂等）→ 拿到 MKT 回执后 SEC 才记录"Grant 已撤销；
2. Lease/ToolGrant 失效与 epoch 递增必须以 RUN/GW 回执/事件作为证据，SEC 不代填；
3. 页面状态用**跨模块状态**表达（SEC 已命令 / MKT 已撤销 / RUN 已失效 / 会话已终止），任一缺失即显示"部分完成/UNKNOWN/证据缺失"，不显示"撤权完成"；
4. 关闭条件：MKT 回执 + epoch 递增 + 全部会话终态（或明确 partial/uncertain + 补偿责任）三者齐备。

## 5. 端到端流程（修订后）

### 5.1 Session 主线（含激活回执与 fencing）

```mermaid
sequenceDiagram
    autonumber
    participant U as 岗位负责人/审批人
    participant SEC as SEC 控制面
    participant MKT as MKT
    participant FLT as FLT
    participant DSH as DSH 客户端
    participant DELIV as DELIV/GW
    participant RUN as RUN
    participant PEP as DSH 本地 PEP

    U->>SEC: 审批（market-agent-grant）
    SEC->>SEC: kind/payloadHash/时效/SoD/nonce 校验
    SEC-->>MKT: SEC Decision APPROVED + approvalId
    MKT->>MKT: 二次校验 payloadHash → Grant ACTIVE
    MKT-->>SEC: 激活回执（activation receipt + idempotency）
    SEC-->>U: P06 展示"跨模块激活回执"
    DSH->>FLT: 检查已注册资源/attestation
    DSH->>DELIV: 启动会话（Grant/固定版本）
    DELIV->>DSH: ReleaseManifest + SessionManifest
    DSH->>RUN: Ready 证据 → Lease 激活
    DSH->>PEP: 工具调用
    PEP->>PEP: 身份/资源/Grant/版本/能力/范围/模式/PDP/配额/epoch+fencing
    PEP-->>DSH: ALLOW / DENY（含 fencing 证据）
    U->>SEC: 撤销（单条 / 批量审批）
    SEC->>MKT: revoke command（幂等）
    MKT-->>SEC: Grant REVOKED 回执
    MKT->>RUN: epoch+1 + 标记终止
    RUN-->>SEC: Lease/ToolGrant 失效回执 + 终止证据
    SEC-->>U: P03/P04 跨模块状态（命令/已撤/已失效/终止）
```

### 5.2 审批 → Grant 激活：跨模块状态与回执（SEC-R06）

```mermaid
stateDiagram-v2
    [*] --> APPROVAL_PENDING: 业务模块创建审批
    APPROVAL_PENDING --> APPROVED: SEC 决策通过
    APPROVAL_PENDING --> REJECTED: 驳回
    APPROVAL_PENDING --> INVALIDATED: payload/参数变化
    APPROVED --> ACTIVATION_PENDING: 等待 MKT 二次校验
    ACTIVATION_PENDING --> ACTIVE: MKT 激活成功 + 回执
    ACTIVATION_PENDING --> ACTIVATION_FAILED: 版本/能力/环境校验失败
    ACTIVATION_PENDING --> RECEIPT_LOST: 回执超时/响应丢失（幂等查询）
    ACTIVATION_PENDING --> PARAM_CHANGED: 激活前参数变化 → 旧审批失效
    ACTIVE --> REVOKED: 撤销（单条/批量审批）
    RECEIPT_LOST --> ACTIVE: 幂等查询到已激活
    RECEIPT_LOST --> ACTIVATION_FAILED: 查询确认失败
```

- SEC 侧只显示 `SEC Decision`；Grant 生效状态以 MKT 激活回执为准；超时显示 `RECEIPT_LOST`，不显示"已生效"。
- 回执幂等：同一 `approvalId + payloadHash` 查询返回首次结果；重复回调不重复激活。
- 异常：参数变化 → INVALIDATED + Grant 回 DRAFT；激活失败 → 显示失败原因并要求重新提交。

### 5.3 批量撤权审批（SEC-R02，新增 kind）

```mermaid
flowchart TB
    A["P01 选择 ACTIVE Grants / 组织岗位"] --> B["P12 批量撤权申请<br/>payload: targetGrantIds/orgPositionIds/reason/impactSnapshot"]
    B --> C["SEC 创建审批<br/>kind=market-grant-bulk-revoke<br/>payloadHash 绑定"]
    C --> D["SEC 二次审批<br/>职责分离：申请人≠审批人<br/>校验 impactSnapshot 未变化"]
    D -->|驳回| D1["REJECTED，不执行"]
    D -->|通过| E["创建批量撤权任务<br/>逐 Grant 命令（幂等）"]
    E --> F["逐 Grant 结果：<br/>REVOKED / FAILED / SKIPPED / CONFLICT"]
    F --> G["生成/关联撤权联动批次<br/>P03/P04 跟踪终止与证据"]
    G --> H["关闭条件：全部 Grant 有回执<br/>+ 会话终态/partial+补偿责任"]
```

- **不复用 M01**（单条撤销模态）。批量撤权是独立审批流程：有 payload、审批、执行任务、逐 Grant 结果与关闭条件。
- `impactSnapshot` 绑定审批：审批时的影响快照与执行时不符 → 需重新审批（`BULK_IMPACT_CHANGED`）。
- 执行幂等：同一 `bulkRevocationId` 重放返回首次结果；部分失败不回滚已成功项，逐项可重试。
- 批量/租户级二次审批（Human 决策 OQ-SEC-05/08）：审批人 ≠ 申请人；单条撤销由授权管理员直接执行。

### 5.4 撤权 fencing 与执行顺序（SEC-R04）

```mermaid
flowchart LR
    C["SEC 撤销命令 / 审批通过"] --> I["MKT Grant 状态 CAS→REVOKED（事实）"]
    I --> E["RUN/GW：revocationEpoch + 1<br/>Lease/ToolGrant 置失效"]
    E --> F["fencing token 下发（epoch）<br/>本地 PEP 立即拒绝新调用"]
    F --> P["终止推送（在途调用按安全点处理）"]
    P --> S["安全点：SP0/SP1/SP2/SP3"]
    S --> T["TERMINATED / PARTIAL / UNCERTAIN + 证据"]
    T --> A["审计 + 补偿/关闭条件"]
```

**硬约束（页面必须表达）**：
1. **授权失效先于终止回执生效**：短 TTL 凭证 + 服务端 epoch + 本地 PEP fencing；页面先显示"凭证失效"再显示"终止中"。
2. **执行前 fencing**：工具调用前校验本地 epoch ≥ 服务端 epoch；旧 epoch 请求一律拒绝（不依赖终止推送到达）。
3. **在途调用**：已发出未返回的调用按 `sideEffectUnknown` 处理，不能宣称"已停止"；不可中断工具按 SP1/SP2 等待或强制，超时进 `TERMINATED_UNCERTAIN`。
4. **离线 fail-closed**：高风险工具 `FORBIDDEN`；低风险按 Lease TTL；无法确认即拒绝，不静默继续。
5. **控制面不可达**：以短 TTL + epoch 兜底；恢复后先复证再继续，否则终止。
6. **禁止顺序**：不允许"先通知后失效"；不允许 SEC 单方面把状态改为终止完成。

### 5.5 PEP 判定顺序（SEC 落点）

```text
1 身份（Principal 有效 + tenant 匹配 + SSO）              ← SEC Principal Registry
2 资源（REGISTERED + attestation 有效）                    ← FLT + SEC 门禁
3 Grant（ACTIVE、未过期、岗位交集非空）                    ← MKT + SEC 审批
4 版本（release/revision/digest 固定）                     ← RBR/AST
5 能力（tool/skill/context ∈ allowedCapabilities）         ← Grant 裁剪
6 数据范围（⊆ dataScopes）
7 执行模式（GATEWAY/LOCAL/CONNECTOR）
8 策略（PDP Policy Decision / 风险 / 复核）                ← PDP
9 配额/终止/fencing（quota、epoch、TERMINATION_REQUESTED）  ← RUN/GW + SEC 撤权
10 审计（allowed/denied + grantId/capabilityDigest/policyVersion） ← SEC 审计
```

### 5.6 信任链（凭证信任）

```mermaid
flowchart LR
    RK["RELEASE key"] --> RM["ReleaseManifest"]
    MK["MANIFEST key"] --> RM
    MK --> SM["SessionManifest"]
    LK["LEASE key"] --> LS["Lease"]
    GK["TOOL_GRANT key"] --> TG["ToolGrant"]
    DK["READY key"] --> RD["Ready 证据"]
    RM --> SM --> LS
    SM --> TG
    LS --> RD
    TA["TrustAnchor<br/>keyId + 公钥指纹 + 有效期 + 重叠窗口"] -.-> RM
    TA -.-> SM
    TA -.-> LS
    TA -.-> TG
    TA -.-> RD
```

> 现状：仅 `purpose=RELEASE` 的 PackageRelease 签名已实现（`governance/src/release-signing.ts`）；其余四类 purpose 为设计目标、页面禁用操作并标注"目标能力，尚未开放"（SEC-R13、OQ-SEC-06=目标态画法）。

## 6. 五项 Human 决策（2026-11-12，已确认，必须同步到设计）

来源：[OQ 闭环与并行计划 §6](../OQ-closure-and-parallel-plan.md)（2026-11-12）、[Decision Log](../decision-log.md)。

| # | 决策 | 结论 | 设计落点 |
|---|---|---|---|
| 1 | OQ-SEC-02 导航归属 | SEC 页面归**治理中心·安全与审批**；MKT 只保留申请向导 + 我的申请状态，审批/授权管理链接到 SEC，不重复建页 | IA/导航/Handoff/原型 |
| 2 | OQ-SEC-03 审批存储 | **扩展 `approvals` 表**（已有 type/payload_hash/expires_at/approval_decisions）；`approval` 简化表**退役/合并**，不并存两套 | Handoff/数据模型 |
| 3 | OQ-28 组织岗位数据源 | **SEC/企业身份权威 + MKT 只读投影**（Human 已按推荐 A 批准） | Principal Registry、P01 岗位列、批量撤权 |
| 4 | OQ-SEC-05/08 撤销角色与批量 | 授权管理员可**单条撤销**；**批量/租户级需二次审批**（职责分离） | M01 单条撤销 + 新增批量撤权审批 |
| 5 | OQ-SEC-06 密钥一期范围 | 按目标态画 **5 类 purpose**，但明确标注「仅 Release 已实现，其余 NOT RUN」；未实现 purpose 禁用操作 | P07/P08 |

> 2026-11-11 已批准的 OQ-28/29/30/33/37/38/42（见同文件 §2）继续有效；其中 OQ-42=复用 Release Ed25519 并扩展 keyId/purpose 隔离，是 P07/P08 的架构依据。

## 7. 修订项映射（SEC-R01～R14）

| 编号 | 修订 | 本文落点 | 后续落点 | 状态 |
|---|---|---|---|---|
| R01 Principal Registry | 身份与主体治理视图 | §1/§2/§3 | P09、IA、Handoff、数据模型、原型 | 本轮完成 |
| R02 批量撤权审批 | 新 kind + payload + 二次审批 + 执行结果 | §5.3 | P12、P06 kind 变体、P03/P04 | 本轮完成 |
| R03 撤权权威边界 | MKT/RUN·GW/SEC 三层 | §4.3 | 数据模型"跨模块状态"、P03/P04 | 本轮完成 |
| R04 PEP fencing | epoch/fencing/在途/离线/顺序 | §5.4 | P04、P02 状态、状态矩阵 | 本轮完成 |
| R05 五项决策同步 | 决策表 + OQ 状态区分 | §6、§8 | IA/Handoff/Decision Log/原型 | 本轮完成 |
| R06 激活回执 | Approval×Grant 跨模块状态 | §5.2 | P06 回执、Handoff、数据模型 | 本轮完成 |
| R07 Action Registry | 只读注册表视图 | §1 | P10 | 本轮完成 |
| R08 审计关联检索 | 全链路关联 | §1/§3 | P11 | 本轮完成 |
| R09 P01 岗位查询 | 组织/岗位/状态/人员/到期/来源/创建人 | — | P01 筛选、P09 下钻 | 本轮完成 |
| R10 P02 授权链 | Grant→Approval→Decision→Session→ToolGrant | — | P02 链路卡/时间线 | 本轮完成 |
| R11 P04 风险处理 | 影响/未完成原因/风险/责任/处理/关闭 | — | P04 风险区、补偿结果 | 本轮完成 |
| R12 Hash 展示 | 服务端计算、前端展示 5 字段 | — | P06 校验面板、Handoff | 本轮完成 |
| R13 未实现 purpose | 禁用轮换/验签、标注目标能力 | — | P07/P08 | 本轮完成 |
| R14 轮换/紧急吊销分离 | 两套生命周期；紧急吊销 NOT RUN | — | P08 双流程、状态矩阵 | 本轮完成 |

## 8. 设计思路升级（相对 v1 的增量）

1. **从"四类页面"升级为"六类治理能力 + 三个新增治理视图"**：原 P01–P08 保留，新增 P09 身份与主体、P10 Action 注册表、P11 安全审计关联；批量撤权作为独立流程（P12）而不是 M01 的扩展。
2. **页面首先回答"权威/证据在哪一层"**：每个对象标注来源模块与回执状态（SEC 命令 / MKT 事实 / RUN 执行 / PEP fencing），避免把跨模块状态压缩成一个绿色徽标。
3. **状态从 8 类扩展为"跨模块状态组合"**：审批状态、激活状态、Grant 状态、凭证状态、终止状态分别展示；UNKNOWN/回执丢失/部分完成有独立表达。
4. **危险操作按风险分级**：单条撤销（管理员直接执行，影响预览+原因）与批量/租户级撤销（独立审批+影响快照+二次审批+逐 Grant 结果）分离。
5. **密钥页区分"目标能力"和"可实现能力"**：未实现 purpose 禁用操作；正常轮换与紧急吊销是两套生命周期，紧急吊销标 NOT RUN。
6. **审计从"列表"升级为"关联链"**：Principal→Approval→Grant→Session→ToolGrant→Revocation→Termination，缺环显式标"证据缺失"。

## 9. 需要 Architect 联合检查的点（本轮不自行定技术契约）

1. `market-grant-bulk-revoke` 的 payload/Hash/审批字段、执行任务与逐 Grant 结果的数据结构（R02）。
2. Approval × Grant 激活回执的接口、幂等键、异常码（R06）。
3. `revocationEpoch`/fencing token 的传递方式（推送/心跳/本地缓存）与"授权失效先于终止回执"的证明（R04）。
4. Principal Registry 的读模型与同步异常来源（企业身份同步/投影；R01/OQ-28）。
5. Action 注册表字段与注册状态枚举（R07，C-01）。
6. 审计关联检索的索引/关联键（R08）。
7. 密钥 purpose 未实现能力的禁用约定与信任锚 API（R13/R14、OQ-42）。
8. `approvals` 扩展字段与 `approval` 表退役/合并的 Migration 顺序（R05/OQ-SEC-03，C-07）。

## 10. NOT RUN / 证据边界

- 未修改生产代码/Migration/SEC 注册表；未创建/运行真实审批、批量撤权、激活回执、fencing、终止、密钥轮换。
- 真实 PEP 校验、epoch/short-TTL、离线 fail-closed、证据签名/验签：NOT RUN。
- 企业身份/组织岗位同步、企业微信/SSO、审计导出、生产部署：NOT RUN。
- 独立 QA、E1–E3、Human 冻结：PENDING；本文件不声称已冻结/已批准接口。
