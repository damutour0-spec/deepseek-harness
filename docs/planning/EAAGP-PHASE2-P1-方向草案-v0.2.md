# EAAGP 二期 P1 方向草案 v0.2（2026-11-25，吸收架构评审意见）

- 状态：**DRAFT v0.2（待 Human 冻结为 v1.0）**
- 上游：`docs/planning/EAAGP-PHASE2-方向决策稿-v1.0.md`（FROZEN）、`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`
- 修订依据：Human/架构评审意见（2026-11-25）——保留 P1-1..P1-9 总体骨架，修订契约与边界
- 起草：Manager；审批：Human

---

## 0. 修订摘要（v0.1 → v0.2）

| 评审问题 | v0.2 处置 |
|---|---|
| G3 把 ContextForge 当硬性目标 | 改为：**Context Provider 治理契约必做；ContextForge 仅可选 PoC**；明确 Context Governance / Provider / Gateway-Federation 三层 |
| Knowledge Asset 把文档/切分都塞进资产版本 | 拆为 **Knowledge Asset / Knowledge Version / Knowledge Index Build** 三层；Index Build 归属外部引擎 Adapter |
| Tool Asset 只用 toolRef | Tool Asset 与 MCP Server 部署解耦；引入 provider/schema digest/permissionRef；预留 MCP Server / Connector / Tool 三对象边界 |
| Manifest 交付方式不明确 | P1 只实现 **REFERENCE + Provider Resolve** 一种；冻结 Entry 字段 |
| MKT Grant/Subscription 权威关系不清 | 明确 Listing→Application→SEC Approval→Grant→Subscription→Session/RUN；区分 AssetPermission / Grant / PDP |
| 服务身份只改审计 actor | P1-7 升级为 **Runtime Identity + Delegation Context 契约**（token 绑定 tenant/node/audience/scope/短 TTL/可撤销） |
| Sprint 偏紧 | 改为 **S1–S3 + S4（条件性收口）**；身份安全不延后 |
| 缺横向验收 | 新增 **Asset Contract Compatibility** 横向验收（9 项检查） |

---

## 1. P1 主线（重新表述）

> 在 P0 已建立的 Asset V2、Ontology、Tool Governance 和 Runtime 交付基础上，完成 **Tool、Knowledge、Context 三类资产的统一治理与真实运行闭环**，并打通 **MKT 产品申请 → SEC 审批授权 → RUN 实际执行** 的最小链路。

P1 要证明的四件事：
1. Tool / Knowledge / Context 复用**统一 Asset Model**（而非各自独立资产体系）
2. 资产版本可通过 **RolePackage → BuildArtifact → Manifest** 进入真实 Runtime
3. 外部专业引擎（RAGFlow / ContextForge 等）通过 **Adapter** 接入，不侵入 EAAGP 核心治理模型
4. MKT 产品使用权经 **SEC 授权检查**，最终在 **RUN/Gateway 执行边界**真正生效

---

## 2. 目标（G1–G4，修订）

| # | 目标 | 验收信号 |
|---|---|---|
| G1 | **Tool 资产化 + 治理闭环** | 非 ERP MCP Tool：Asset→Version→RolePackage(精确版本)→BuildArtifact→Session Manifest→Runtime→PDP 工具门→审计；与 ERP Tool 同一模型 |
| G2 | **Knowledge 资产 + RAGFlow PoC** | Knowledge Asset/Version 发布 → RAGFlow **Index Build** → Manifest REFERENCE → Runtime Provider Resolve → Agent 检索并引用（来源+版本+digest） |
| G3 | **Context 治理 + Provider** | Provider 注册/describe/check-access/resolve 走治理契约；至少 1 个真实 Provider（RAGFlow 或内部 KB）；**ContextForge 作为可选独立 PoC**（验证是否值得做 Context Gateway） |
| G4 | **MKT 最小闭环** | Listing→Application→SEC Approval→Grant→Subscription→Session/RUN；越权/过期/撤销被拒；Grant 不替代 PDP |

---

## 3. 范围与约束

### 3.1 In（P1）
1. Tool / Knowledge / Context **统一资产契约**（Asset V2 复用）
2. Knowledge Version 与 Index Build 分离；RAGFlow 适配
3. Context Provider 治理契约 + 至少 1 个 Provider 实现；ContextForge 可选 PoC
4. Manifest **KNOWLEDGE / CONTEXT** Entry（REFERENCE + Provider Resolve）
5. MKT 申请/审批/Grant/订阅最小闭环（API + 最小 UI；不做计费结算）
6. **Runtime Identity + Delegation Context**（服务令牌、审计关联）
7. 遗留收口：legacy approvals 迁移、token/config 卫生、节点包流水线、tool_invocations 接线（按需）

### 3.2 Out（P1 不做）
- RAGFlow/ContextForge 生产级 HA/多租户隔离（PoC 级）
- 计费/结算/市场运营
- 全量 ERP 表资产化；MES 集成
- 任务级（task-level）令牌（留 P2；P1 用 node 级 + 审计委托上下文）

### 3.3 硬约束（C1–C5，冻结条件之一）
- **C1 统一资产治理**：Tool/Knowledge/Context 必须复用 Asset V2；不允许独立资产身份/版本/发布状态机。
- **C2 Knowledge Version 与 Index Build 分离**：AssetVersion 固定内容+配置；Index Build 固定引擎/索引产物；通过 Digest 与外部资源引用关联。
- **C3 Context Provider 是治理契约，ContextForge 是可选实现**：P1 必做 Provider 注册/describe/check-access/resolve；不把 ContextForge 部署作为治理能力唯一实现。
- **C4 MKT 使用权与 Asset Permission 分离**：MKT 管 Listing/Application/Subscription/Grant；SEC 管 Approval/Policy/Decision；实际访问由 PDP/PEP 控制。
- **C5 Runtime Identity 与执行审计必须关联**：节点 Token 不得使用 admin JWT；审计关联 runtime identity、tenant、session、task、grant、工具调用。

---

## 4. 关键契约

### 4.1 Knowledge（三层）
```text
Knowledge Asset
  └── Knowledge Version（不可变）
        ├── Source Snapshot
        ├── Document Manifest
        ├── Chunking / Embedding Config
        ├── ACL / Access Policy Ref
        └── Content Digest
              └── Knowledge Index Build（外部引擎 Adapter）
                    ├── Dataset ID
                    ├── Index Version
                    ├── Engine Config Digest
                    └── Build Status
```
- **同一 Knowledge Version 可对应多个 Index Build**（不同引擎/配置/切片/Embedding）。
- 文档/切分结果不直接写入资产版本 DB 记录；以 Manifest+外部引用表达。

### 4.2 Tool（与 MCP Server 解耦）
```yaml
tool:
  id: tool-query-production-order
  name: queryProductionOrder
  provider: { assetId: mcp-server-mes, assetVersionId: ver-001 }
  protocol: MCP
  schema: { inputDigest: sha256:..., outputDigest: sha256:... }
  security: { permissionRef: mes.production_order.read }
```
- MCP Server（工具提供者）/ Connector（外部系统实现）/ Tool（Agent 可调用操作）为**不同对象**；P1 不建完整 Connector Center，但 schema 预留边界。

### 4.3 Manifest Knowledge/Context Entry（冻结）
P1 只实现 **REFERENCE + Provider Resolve**：
```json
{
  "type": "KNOWLEDGE",
  "assetId": "kb-manufacturing",
  "assetVersionId": "ver-001",
  "indexBuildId": "index-001",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "digest": "sha256:...",
  "accessScope": "tenant-a",
  "required": true
}
```
- 实际内容由 Provider 在 Runtime 按**当前 Session/Task 授权上下文**解析。
- Reference ≠ 权限绕过；每次检索检查 PDP 并保留来源/版本/Digest。

### 4.4 MKT / SEC / RUN 权威关系
```text
MKT Listing → Application → SEC Approval → MKT Grant → Subscription Active → RUN Assignment/Session
```
- MKT：Listing/Application/Subscription/Grant 业务状态
- SEC：Approval/Policy/PolicyDecision
- Grant：**产品使用权事实**；Subscription：用户与产品订阅关系；二者均**不能替代** PDP
- AssetPermission（资产管理权）≠ Grant（产品使用权）≠ PDP（单次操作是否允许）

### 4.5 Runtime Identity + Delegation Context（P1-7 正式契约）
Token：绑定 tenant / node / audience / scope；短 TTL；可轮换/撤销；禁止 admin JWT；禁止跨租户。
审计 actor：
```text
actor:
  runtimeIdentity: runtime:node-001/erp-service
  tenantId: tenant-a
  sessionId: session-001
  taskId: task-001
  grantId: grant-001
  delegatedBy: user-001
```
P1 可不做 task-level token，但**任务级追溯字段必须存在**。

---

## 5. 工作包（修订后 P1-1..P1-9）

| 卡 | 交付物 | 验收 |
|---|---|---|
| **P1-1** | 方向决策稿 v1.0（FROZEN）+ 资产/Tool/Knowledge/Context/Manifest/MKT-SEC-RUN/RuntimeIdentity 契约 | 9 项冻结条件全部明确 |
| **P1-2** | 第二个非 ERP MCP Tool 统一资产链路 | Tool Asset→RP→Build→Session→PDP→审计（mock→real） |
| **P1-3** | Knowledge Asset/Version + RAGFlow Index Build 适配 | Version 发布 + Index Build 记录 + 检索 API |
| **P1-4** | Context Provider 治理契约 + Provider 实现（**ContextForge 可选 PoC**） | describe/check-access/resolve 真实可用 |
| **P1-5** | Manifest KNOWLEDGE/CONTEXT REFERENCE Entry + Runtime Resolve | Entry 落盘/解析 + 授权检索 + 来源/digest |
| **P1-6** | MKT Listing/Application/Approval/Grant/Subscription 最小闭环（API+最小 UI） | 全链路 + 越权/过期/撤销 |
| **P1-7** | Runtime Identity + Token + Delegation Context + 审计字段 | token 绑定/短 TTL/撤销；审计 6 字段 |
| **P1-8a** | Legacy Approval 迁移（`/api/v1/approvals` + tenant/role/SoD） | 双写过渡 + enforce |
| **P1-8b** | Token/Config 卫生 + 节点包构建流水线 | `C:\eaagp\secrets` + 一条命令出包 |
| **P1-9** | 2 个真实场景真机验收 + 独立 QA + Human 业务验收 | 证据包 + QA PASS |

### 5.1 横向验收：Asset Contract Compatibility（贯穿 P1）
对 Tool / Knowledge / Context 逐一验证：
1. Asset V2 创建/管理；2. 不可变 AssetVersion；3. 明确 Digest；4. RolePackage 引用；5. BuildArtifact 固定；6. 进入 Session Manifest；7. Runtime 实际加载/解析；8. 经过权限检查；9. 产生可追溯使用记录。

---

## 6. 两个真实场景（选择标准）

### 场景 A：Knowledge RAG 真实任务
**业务问题示例**（需 Human 选定）：
> 根据生产订单、工艺规范和质量标准，分析某订单的物料/工艺风险并给出依据。

覆盖：Knowledge Asset/Version/Index Build、Context Provider、Manifest REFERENCE、Agent 检索、来源+Digest、Tool+Knowledge 协同、PDP 检查。
要求：与 P0 ERP 场景相关但**不重复** P0 验收。

### 场景 B：第二个 MCP Tool（不得是 ERP 换名）
选择标准：真实 MCP Server；Schema 明确；独立权限边界；可验证输入输出；可审计；能证明与 ERP Tool 同一治理模型。
候选方向（待 Human/D6 选定）：QMS、WMS、PLM、设备/工装、供应链协同等。

---

## 7. Sprint 计划（修订）

| Sprint | 核心目标 | 出口 |
|---|---|---|
| **S1** | P1-1 契约冻结 + P1-2 Tool Asset（mock）+ P1-7 身份方案落地 | 非 ERP Tool mock 链路通过；运行时身份可运行 |
| **S2** | P1-2 真机 + P1-3 Knowledge Version/RAGFlow + P1-4 Context Provider | Tool 真实链路 PASS；Knowledge 检索 PoC |
| **S3** | P1-5 Knowledge Manifest/Runtime + P1-6 MKT/SEC 闭环 | Knowledge 真实任务 PASS；申请→授权→订阅闭环 PASS |
| **S4（条件性）** | P1-8a/8b 收口 + 安全回归 + P1-9 独立 QA | 全部 P1 验收证据完整 |

> 身份/权限（P1-7）**不延后**；P1-8 中不影响核心链路的迁移可作独立风险项。

---

## 8. 验收底线（P1）
1. 非 ERP Tool 走完统一资产→Runtime→PDP→审计真实链路
2. Knowledge 在真实任务中被检索/引用（来源+版本+digest 可追溯）
3. Context Provider 的 describe/check-access/resolve 真实可用（ContextForge 可选）
4. MKT 申请/审批/Grant/订阅闭环，越权/过期/撤销被拒
5. Runtime Identity 契约落地（token 绑定/短 TTL/可撤销；审计 6 字段）
6. 横向 Asset Contract Compatibility 9 项对三类资产全部通过
7. 每项有证据包 + 独立 QA + Human 业务验收

---

## 9. 开放决策（D1–D6，建议）

| # | 决策 | 建议 |
|---|---|---|
| D1 | RAGFlow/ContextForge 部署位置/数据边界 | PoC 测试环境 + 脱敏/合成数据 |
| D2 | Knowledge 交付方式 | **REFERENCE + Provider Resolve**（内容不进 BuildArtifact） |
| D3 | MKT 范围 | API + 最小 UI；申请/审批/Grant/Subscription；不做计费 |
| D4 | 服务身份 | P1 **node-level** token（绑定 tenant/node/audience/scope/短 TTL/可撤销）；任务级留 P2 |
| D5 | ERP 扩展 | 不做新 ERP 业务；保留现有场景回归 |
| D6 | 样例数据与第二个 MCP Tool 来源 | S1 开始前确定（来源/授权/验收数据） |

> D2、D4 需 Human 明确，决定 BuildArtifact/Manifest 架构与审计权限模型。

---

## 10. 冻结条件（Human 确认后出 v1.0 FROZEN）
1. 统一资产契约（Asset/Tool/Knowledge/Context）明确
2. Knowledge Version ↔ Index Build 关系明确
3. Manifest Knowledge Reference 契约冻结
4. Context Provider vs ContextForge 边界明确
5. MKT/SEC/RUN 的 Listing/Grant/Approval/Session 职责明确
6. Runtime Identity + 审计字段明确
7. 第二个真实 MCP Tool 与 Knowledge 场景选定
8. D1–D6 有 Human 决策记录
9. P1-1..P1-9 卡片有交付物/验收标准/依赖

---

## 11. 下一步
1. Human 评审本 v0.2（重点：§4 契约、§6 场景、§9 D1–D6）
2. 确认后我出 **v1.0 FROZEN** + **P1 Task Order（P1-1..P1-9）**
3. 按 P0 治理链执行（Manager 拆卡 → PD/Architect/Developer → QA → Human）
