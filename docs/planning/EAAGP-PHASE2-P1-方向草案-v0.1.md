# EAAGP 二期 P1 方向草案 v0.1（2026-11-25）

- 状态：**DRAFT（待 Human 评审/冻结）**
- 上游基线：`docs/planning/EAAGP-PHASE2-方向决策稿-v1.0.md`（FROZEN）、P0 结项报告 `docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`
- 起草人：Manager；审批：Human

---

## 1. 背景（P0 已建立的能力）

P0 已交付并真机验收：
- **Asset Model V2**：asset_type / asset_version（生命周期、权限、审计、生命周期投影）
- **Ontology**：YAML/Schema/Compiler/4 层 Validator、Manifest ONTOLOGY 交付、Agent 可读（prompt 索引 + path/digest 自证）
- **ERP MCP 工具治理**：5 工具、MCP HTTP/stdio、PDP 工具门、写审批（SoD）、DB 幂等（v57）、**SSH 程序写**（release/issue4，Human 确认门）、ERP 审计链
- **节点**：capability 上报、ONTOLOGY 消费、DSH MCP 注册、gateway token
- 已验证场景：Ontology 端到端 + 真实 ERP 齐套/发放/发料（AEMF-21120001/02/03）

P1 要在同一治理骨架上，把**Tool / Knowledge / Context**资产真正接入，并完成 **RAGFlow / ContextForge PoC**。

---

## 2. P1 目标（建议 4 个可验收目标）

| # | 目标 | 验收信号 |
|---|---|---|
| G1 | **Tool 资产化 + 治理闭环** | 一个非 ERP 的外部工具（MCP）完成：注册→版本→RolePackage 引用→Build patch→Session 授权→PDP 工具门→审计；与 ERP 同一模型 |
| G2 | **Knowledge 资产 + RAGFlow PoC** | Knowledge 资产（文档/快照/切分）发布 → Context 通道下发/检索 → Agent 在真实任务中引用（带引用出处与 digest） |
| G3 | **ContextForge PoC** | Context Provider 注册/describe/check-access/resolve 走治理面（现有 context-studio 路由）→ 与 Session/Agent 打通；至少 1 个 Provider（RAGFlow 或内部 KB） |
| G4 | **MKT 申请/审批/订阅最小闭环** | 资产申请→审批→Grant→订阅（只读）走通；越权/过期/撤销被拒；与 AssetPermission/PDP 一致 |

> 交付形态：P1 结束时至少 **2 个真实场景**（建议：① Knowledge 检索增强任务；② 第二个 MCP Tool 治理）+ PoC 报告。

---

## 3. 范围

### In
1. **Tool 资产类型**（asset_type=tool）：schema、版本、toolRef 绑定、MCP/HTTP 适配器接入、PDP 工具门复用
2. **Knowledge 资产类型**：schema（文档/快照/切分/ACL）、发布与冻结、RAGFlow 接入（检索/引用）
3. **Context 治理**：Context Provider/Template/Preview ��用现有 `context-studio`，补 Provider 实现（RAGFlow/ContextForge 适配）
4. **交付通道**：Knowledge/Context 走 Manifest（新 Entry 类型或 ARTIFACT/REFERENCE），Agent 可读/可检索
5. **MKT 最小闭环**：申请/审批/订阅关系 + Grant + 到期/撤销；**不做**计费/结算（Human 已定二期只做申请/审批/订阅关系）
6. **身份与令牌**：服务身份/短令牌（替代 admin JWT 作为节点 gateway/ERP token）；审计 actor 改为 runtime 身份
7. **遗留收口**：legacy `/approvals` 迁移到 `/api/v1` + 角色/租户校验、token/config 移出 DSH 可读目录、node 包构建流水线、tool_invocations 接线（按需）

### Out（P1 不做）
- RAGFlow/ContextForge 的**生产级高可用/多租户隔离**（PoC 级别，单租户/测试环境）
- 计费、结算、市场运营流程
- 全量 1840 张 ERP 表资产化（只做场景所需）
- MES 集成（华磊迅拓，仍不在本期）

---

## 4. 工作包（建议卡片，P1-1..P1-9）

| 卡 | 内容 | 依赖 | 验收 |
|---|---|---|---|
| **P1-1** | 方向冻结 + 契约评审（本草案 → 决策稿 v1.0） | Human | FROZEN |
| **P1-2** | Tool 资产类型 + 第二个 MCP Tool 端到端（mock→real） | P1-1 | Tool 资产发布→RolePackage→Session→PDP→审计 |
| **P1-3** | Knowledge 资产类型 + RAGFlow 适配（检索/引用） | P1-1 | 文档入库→资产发布→Agent 检索并给出来源/digest |
| **P1-4** | Context Provider 实现（RAGFlow/ContextForge）+ context-studio 打通 | P1-3 | Provider describe/check-access/resolve 真实可用 |
| **P1-5** | Knowledge/Context 交付 Entry + 节点消费 | P1-3/P1-4 | Manifest Entry→节点落盘/加载→Agent 使用 |
| **P1-6** | MKT 申请/审批/订阅最小闭环（API + 简单 UI） | P1-1 | 申请→审批→Grant→订阅；越权/过期/撤销被拒 |
| **P1-7** | 服务身份/短令牌 + 审计 actor 修正 | P1-1 | 节点/工具调用使用 runtime 身份；admin JWT 不再用于节点 |
| **P1-8** | legacy 审批迁移 + token/config 卫生 + node 包流水线 | P1-1 | `/api/v1/approvals` 带租户/角色；C:\eaagp\secrets；一条命令构建节点包 |
| **P1-9** | P1 真机端到端验收（2 场景）+ QA 独立终验 | P1-2..P1-8 | 同 P0 标准（真实任务 + 审计 + 证据包） |

---

## 5. 技术要点（建议）

### 5.1 Tool 资产
- 复用 Asset V2；toolRef = `<server>.<tool>`；tool 版本绑定 MCP schema digest
- RolePackage `assets.tools` 精确版本（已有 P0-4b 原生集成雏形）
- 运行时：MCP server 注册（同 P0 task-75 模式），工具白名单（同 task-78 映射机制）

### 5.2 Knowledge + RAGFlow
- Knowledge 资产：documents/snapshot/chunk/ACL；digest（内容寻址）；发布走 freeze/evaluate/publish
- RAGFlow：PoC 用其 API（dataset/document/retrieval）；**凭证走 SecretRef**；检索结果带 `source/digest/score`
- 交付：Manifest 新 Entry `KNOWLEDGE`（delivery=REFERENCE/CONNECTOR）或 Context Provider（推荐 **Provider + REFERENCE**，避免全量内容进 Artifact）

### 5.3 ContextForge
- 现有 `context-studio` 路由：`POST /api/v1/context-providers`、`/describe`、`/check-access`、`/resolve`
- PoC Provider：RAGFlow 适配器 + （可选）ContextForge 代理；鉴权沿用 PDP；返回内容带来源元数据
- 与 Session：Context 注入点（prompt 或 context-delivery 通道）二选一，PoC 先用 **Manifest/Provider 拉取**（不改加密通道）

### 5.4 身份/令牌（P1-7）
- 新增 **service token**（治理面签发、短 exp、绑定 node/tenant/role）；节点 heartbeat/MCP gateway/ERP 使用 service token
- 审计 actor 记 `runtime:<node>/<service>`，不再用 admin human
- ERP SSH/DB 凭证继续 SecretRef；轮换流程文档化

### 5.5 审批迁移（P1-8）
- legacy `/approvals` → `/api/v1/approvals`（tenant/role/SoD 校验）；双写过渡期；LEGACY enforce

---

## 6. 里程碑（建议 3 个 Sprint）

| Sprint | 内容 | 出口 |
|---|---|---|
| S1（1 周） | P1-1 方向冻结 + P1-2 Tool 资产 + P1-7 身份设计 | Tool 场景 mock 全链 PASS |
| S2（1-2 周） | P1-3 RAGFlow 适配 + P1-4 Context Provider + P1-5 交付 | Knowledge 检索 PoC + Context Provider 可用 |
| S3（1 周） | P1-6 MKT 闭环 + P1-8 收口 + P1-9 真机验收 | 2 场景真机 PASS + QA PASS + Human 业务验收 |

---

## 7. 验收标准（P1 底线）
1. **Tool**：非 ERP MCP 工具走完"资产→RolePackage→Build→Session→PDP→审计"真实链路
2. **Knowledge**：Agent 在真实任务中检索并引用 Knowledge（来源+digest 可追溯）
3. **ContextForge**：Provider 的 describe/check-access/resolve 在治理面真实可用
4. **MKT**：申请→审批→订阅（Grant）闭环，越权/过期/撤销被拒
5. **身份**：节点/工具调用使用 runtime 身份，admin JWT 不再用于节点
6. **证据**：每项有生产/测试环境证据包 + QA 独立终验 + Human 业务验收

---

## 8. 风险与开放问题（需 Human 决策）

| # | 问题 | 建议 |
|---|---|---|
| D1 | RAGFlow/ContextForge 部署位置（客户内网 vs 我们测试环境）与数据边界 | PoC 放测试环境；数据用脱敏样例 |
| D2 | Knowledge 内容交付方式：REFERENCE/Provider 拉取 vs 全量 Artifact | 推荐 **REFERENCE/Provider**（内容不进 Artifact，避免大文件与泄露面） |
| D3 | MKT 范围：仅 API or 需要简单 UI | 推荐 API + 最小页面 |
| D4 | 服务身份模型：node 级 vs 任务级 token | 先 node 级（简单），任务级留 P2 |
| D5 | P1 是否包含 ERP 场景扩展（如多工单批量齐套） | 建议不做，保持 1 个 ERP 场景作回归 |
| D6 | 测试环境与样例数据（RAGFlow 文档集、第二个 MCP tool 来源） | Human/业务提供或授权我们造样例 |

---

## 9. 与 P0 遗留的衔接
- token 轮换/迁移（task-82 文档已备；P1-7 一并解决）
- legacy approvals（P1-8）
- tool_invocations 接线（可在 P1-2 顺带补）
- B2 可见性收窄（P1-2 复核）
- 节点包流水线（P1-8）

---

## 10. 下一步
1. Human 评审本草案 + 决策 §8 的 D1–D6
2. 冻结为 `EAAGP-PHASE2-P1-方向决策稿-v1.0.md`（FROZEN）
3. 出 P1 Task Order（卡片 P1-1..P1-9）→ 按 P0 同样的治理链执行
