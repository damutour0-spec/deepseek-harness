# EAAGP 二期 P1 方向决策稿 v1.0（FROZEN）

- 状态：**FROZEN（2026-11-25，Human 有条件批准）**
- 依据：`EAAGP-PHASE2-P1-方向草案-v0.2.md` + Human/架构评审决议（2026-11-25）
- 上游：`EAAGP-PHASE2-方向决策稿-v1.0.md`（二期总方向）、`PHASE2-P0-验收报告-2026-11-25.md`

> **冻结范围**：P1 目标、边界、核心契约、关键安全边界与验收标准。
> **实现细节**允许在不破坏契约、不扩大范围、不降低安全要求的前提下调整；任何契约变更必须评审并更新版本。
> **不冻结**：ContextForge 最终选型、RAGFlow 长期技术路线、未来图数据库方案（属后续技术演进，不阻碍 P1）。

## 1. 主线与目标（冻结）

> 在 P0 的 Asset V2、Ontology、Tool Governance、Runtime 交付基础上，完成 **Tool、Knowledge、Context 三类资产的统一治理与真实运行闭环**，打通 **MKT 申请 → SEC 审批 → RUN 执行** 的最小链路。

| # | 目标 | 验收信号 |
|---|---|---|
| G1 | Tool 资产化 + 治理闭环 | 非 ERP MCP Tool 走完 Asset→Version→RolePackage→Build→Session→PDP→审计 |
| G2 | Knowledge + RAGFlow PoC | Knowledge Asset/Version → Index Build → Manifest REFERENCE → Provider Resolve → Agent 引用（来源+版本+digest） |
| G3 | Context 治理 | Provider 注册/describe/check-access/resolve 真实可用；ContextForge 仅可选 PoC |
| G4 | MKT 最小闭环 | Listing→Application→SEC Approval→Grant→Subscription→Session/RUN；越权/过期/撤销被拒 |

## 2. 范围（冻结）

### In
1. Tool/Knowledge/Context 统一资产契约（复用 Asset V2）
2. Knowledge Version 与 Index Build 分离；RAGFlow 适配
3. Context Provider 治理 + 至少 1 个真实 Provider
4. Manifest KNOWLEDGE/CONTEXT：**统一 REFERENCE + Provider Resolve**
5. MKT 申请/审批/Grant/订阅（API + 最小 UI；不做计费结算）
6. **Runtime Identity + Delegation Context**（P1 必须完成）
7. 遗留收口：legacy approvals 迁移、token/config 卫生、节点包流水线、tool_invocations（按需）

### Out
- RAGFlow/ContextForge 生产级 HA/多租户生产隔离
- 计费/结算/市场运营
- 全量 ERP 表资产化；MES 集成
- 任务级（task-level）令牌（P2）

### 硬约束（C1–C5，冻结）
- C1 统一资产治理（不得独立资产体系）
- C2 Knowledge Version ↔ Index Build 分离
- C3 Context Provider 是治理契约；ContextForge 非硬依赖
- C4 MKT 使用权与 AssetPermission 分离；Grant/Subscription 不替代 PDP
- C5 Runtime Identity 与执行审计关联；禁用 admin JWT 作节点身份

## 3. 关键契约（冻结）

### 3.1 Knowledge 三层
`Knowledge Asset → Knowledge Version（不可变：Source Snapshot/Document Manifest/Chunking Config/ACL Ref/Content Digest）→ Knowledge Index Build（外部引擎：Dataset ID/Index Version/Engine Config Digest/Build Status）`
- 同一 Version 可对应多个 Index Build；文档/切分不直接写入资产版本 DB。

### 3.2 Tool 与 MCP Server 解耦
Tool Asset 包含：`id/name/provider(assetId,assetVersionId)/protocol/schema(inputDigest,outputDigest)/security.permissionRef`。
MCP Server / Connector / Tool 为不同对象；P1 预留边界，不建完整 Connector Center。

### 3.3 Manifest Knowledge/Context Entry（P1 仅 REFERENCE）
冻结字段：`type, assetId, assetVersionId, indexBuildId, providerRef, delivery=REFERENCE, digest, accessScope, required`。
内容由 Provider 在 Runtime 按当前 Session/Task 授权解析；每次检索检查 PDP，保留来源/版本/Digest。

### 3.4 MKT / SEC / RUN 权责
`MKT Listing → Application → SEC Approval → MKT Grant → Subscription Active → RUN Assignment/Session`
- MKT：Listing/Application/Subscription/Grant 业务状态
- SEC：Approval/Policy/PolicyDecision
- PDP：单次操作是否允许（Grant/Subscription 不替代）
- AssetPermission（资产管理）≠ Grant（产品使用）≠ PDP（操作授权）

### 3.5 Runtime Identity + Delegation Context（P1 必须）
Token：绑定 tenant/node/audience/scope；短 TTL；可轮换撤销；不得为通用管理员 Token；不得跨租户。
审计 actor：`runtimeIdentity, tenantId, sessionId, taskId, grantId, delegatedBy`。
Node-level token 只是身份起点，Tool Gateway/PEP 仍需按 Session/Task/Grant/Policy 实时授权。

## 4. 工作包（P1-1..P1-9）

| 卡 | 交付 | 验收 |
|---|---|---|
| P1-1 | 契约包与 ADR（Asset/Tool/Knowledge/Context/Manifest/MKT-SEC-RUN/RuntimeIdentity）+ 场景 A/B 详细规格 | 9 项冻结条件落文档；契约评审通过 |
| P1-2 | 第二个非 ERP MCP Tool（QMS 优先）统一资产链路 | Asset→RP→Build→Session→PDP→审计（mock→real） |
| P1-3 | Knowledge Asset/Version + RAGFlow Index Build | Version 发布 + Index Build 记录 + 检索 API |
| P1-4 | Context Provider 治理 + Provider 实现（ContextForge 可选） | describe/check-access/resolve 可用 |
| P1-5 | Manifest KNOWLEDGE/CONTEXT REFERENCE + Runtime Resolve | Entry 落盘/解析 + 授权检索 + 来源/digest |
| P1-6 | MKT Listing/Application/Approval/Grant/Subscription（API+最小 UI） | 全链路 + 越权/过期/撤销 |
| P1-7 | Runtime Identity + Token + Delegation + 审计字段 | token 绑定/短 TTL/撤销；审计 6 字段 |
| P1-8a | Legacy Approval 迁移（`/api/v1/approvals`+tenant/role/SoD） | 双写过渡 + enforce |
| P1-8b | Token/Config 卫生 + 节点包流水线 | secrets 目录 + 一条命令出包 |
| P1-9 | 场景 A/B 真机验收 + 独立 QA + Human 验收 | 证据包 + QA PASS |

横向验收（贯穿）：**Asset Contract Compatibility 9 项**（Asset 创建→不可变版本→Digest→RolePackage→Build→Manifest→Runtime→权限→使用记录）。

## 5. 场景决议（冻结）

### 场景 A：生产订单开工风险分析（Knowledge RAG）
**业务问题**：针对指定生产订单，分析未来 24–48 小时开工风险：物料齐套、替代料限制、来料质量、工艺要求；给出风险依据、影响范围、建议处置动作。
**数据/能力**：
- ERP：复用 P0 只读能力（订单/物料/齐套），不新增 ERP 业务
- Knowledge：工艺规范、物料替代规则、来料检验标准、质量异常处理规范
- Context Provider：按 Session/Task 授权解析订单上下文
- RAGFlow：检索并返回来源/版本/digest
- Agent：综合上下文与知识依据生成风险清单

**验收（不只答案正确）**：
1. Agent 实际调用 Knowledge Provider（非模型常识）
2. 输出含可追溯来源、知识版本、digest
3. 无权限知识被拒绝访问
4. Knowledge Version 更新后新旧版本可区分
5. Manifest 固定 Knowledge Reference 与 Index Build
6. 输出为可审查风险清单（非泛泛摘要）

### 场景 B：QMS 质量记录只读查询 MCP
**工具**：`qms.search_quality_records`
输入：产品/物料编号、缺陷类型、时间范围、（可选）生产批次
输出：不合格记录编号、缺陷描述、关联批次/产品、处置状态、8D/CAPA 引用（如有）
- P1 **不做 QMS 写操作**；查询即可验证独立系统 MCP 治理链路
- 备选顺序：PLM/工艺 → MES 只读 → 其他已有正式 API 系统
- 选择标准：真实、可授权、可审计的数据 + 独立于 ERP 的端到端验证

### 其他
- ERP：仅复用 P0，不新增业务
- ContextForge：可选技术验证，不作 P1 核心验收依赖
- 验收方式：两场景均真实端到端 + 权限验证 + 审计追溯 + Human Acceptance

## 6. D1–D6 决议（冻结）

| # | 决策 | 结果 | 约束 |
|---|---|---|---|
| D1 | RAGFlow/ContextForge 部署 | 通过：测试环境 + 脱敏/合成数据 | 明确数据负责人/访问范围/保留周期；禁止复制生产凭证 |
| D2 | Knowledge 交付 | 通过：REFERENCE + Provider Resolve | 运行时权限检查；返回来源+digest；内容不进 BuildArtifact |
| D3 | MKT 范围 | 通过：API + 最小 UI | 先闭环 Listing/Application/Approval/Grant/Subscription；不做计费 |
| D4 | 服务身份 | 通过：P1 node-level token | 绑定 tenant/node/audience/scope；短 TTL；轮换/撤销；非通用管理员 Token；PEP 实时授权 |
| D5 | ERP 扩展 | 通过：不做新 ERP 业务 | 复用 P0 场景作回归 |
| D6 | 样例数据 + 第二 MCP Tool | 通过 | S1 前确定真实来源/授权/schema/验收场景 |

## 7. Sprint（冻结框架，日期可调）
| Sprint | 核心 | 出口 |
|---|---|---|
| S1 | P1-1 契约冻结 + P1-2 Tool（mock）+ P1-7 身份方案 | 非 ERP Tool mock 链路；身份可运行 |
| S2 | P1-2 真机 + P1-3 Knowledge/RAGFlow + P1-4 Context Provider | Tool 真机 PASS；Knowledge 检索 PoC |
| S3 | P1-5 Manifest/Runtime + P1-6 MKT/SEC 闭环 | Knowledge 真实任务 PASS；申请→授权→订阅 |
| S4（条件性） | P1-8a/8b + 安全回归 + P1-9 独立 QA | 证据完整 |

## 8. 验收底线（P1）
1. 非 ERP Tool 统一资产→Runtime→PDP→审计真实链路
2. Knowledge 真实任务检索/引用（来源+版本+digest）
3. Context Provider 治理可用（ContextForge 可选）
4. MKT 申请/审批/Grant/订阅闭环，越权/过期/撤销被拒
5. Runtime Identity 契约落地（绑定/短 TTL/可撤销；审计 6 字段）
6. Asset Contract Compatibility 9 项对三类资产通过
7. 每项证据包 + 独立 QA + Human 业务验收

## 9. 冻结条件核对
| # | 条件 | 状态 |
|---|---|---|
| 1 | 统一资产契约明确 | ✅ §2 C1/§3.2 |
| 2 | Version ↔ Index Build 分离 | ✅ §3.1 |
| 3 | Manifest Knowledge Reference 冻结 | ✅ §3.3 |
| 4 | Context Provider vs ContextForge 边界 | ✅ §2 C3/§4 |
| 5 | MKT/SEC/RUN 职责 | ✅ §3.4 |
| 6 | Runtime Identity + 审计字段 | ✅ §3.5 |
| 7 | 场景 A/B 选定 | ✅ §5 |
| 8 | D1–D6 决策记录 | ✅ §6 |
| 9 | P1-1..P1-9 交付/验收/依赖 | ✅ §4 + Task Order |

## 10. 变更控制
- 契约变更：提交 Change Request → 评审（Manager + Architect + QA）→ 更新版本号；不得降级安全要求。
- 范围变更：需 Human 批准；不得以"实现方便"为由扩大/缩小冻结范围。
