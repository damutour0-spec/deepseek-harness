# P1-9 验收计划 v0.1（场景 A/B 真机 + mock 全链基线）

- 日期：2026-11-26
- 状态：**PLAN（待环境就绪执行）**
- 依据：`EAAGP-PHASE2-P1-方向决策稿-v1.0.md`、P1-1 契约、QA 横向验收记录
- Human 决策（2026-11-26）：**D-A RAGFlow 环境由 Human 准备；D-B QMS 环境与场景由 Human 准备**

## 1. 前置条件
| # | 条件 | 状态 |
|---|---|---|
| 1 | P1-10 Manifest 生产接线 + 409 + validate | 🔨 进行中 |
| 2 | QA 横向验收复验（BLOCKER-1/2 关闭） | ⏳ 待 P1-10 |
| 3 | 节点恢复（E 盘挂载 + `npm run resident`） | ⏳ 待 Human |
| 4 | RAGFlow 环境 + 数据授权（D-A） | ⏳ Human 准备 |
| 5 | QMS 环境 + 场景（D-B） | ⏳ Human 准备 |
| 6 | 生产部署窗口（D-D，含 v58–v63 迁移） | ⏳ Human 决策 |
| 7 | RIT enforce 窗口（D-J） | ⏳ Human 决策 |
| 8 | `market.subscription.required` 灰度（D-I） | 默认 false；P1-9 需 true 验收 |

## 2. 场景 A：生产订单开工风险分析（Knowledge RAG）
### 2.1 执行步骤
1. 准备 Knowledge Asset / Version（工艺规范/替代规则/来料检验/质量异常处理）
2. RAGFlow Index Build：PENDING→…→PUBLISHED；记录 datasetId/indexVersion/engineConfigDigest
3. Context Provider 绑定（assetVersion）；必要时种子 PDP policy（`context.resolve`/`context-provider:<ref>`）
4. RolePackage（assets.knowledge 精确版本）→ BuildArtifact（knowledge 桶）→ ReleaseManifest（KNOWLEDGE Entry, REFERENCE）→ SessionManifest（验签）
5. Session + Agent：RIT 调 `/api/v1/runtime/resolve` → Provider Resolve → RAGFlow 检索
6. 业务问题：指定工单未来 24–48h 开工风险（齐套/替代料/来料质量/工艺），输出风险清单 + 依据

### 2.2 验收判据（不只看答案）
- [ ] Agent 实际调用 Knowledge Provider（审计有 resolve 记录，非模型常识）
- [ ] 每条依据含 source/documentId/version/contentDigest
- [ ] 无权限知识被拒（负向：无 Grant/跨租户/ACL 拒绝）
- [ ] Knowledge Version 更新后新旧可区分（Manifest 固定旧版本仍可解析）
- [ ] Manifest 固定 Knowledge Reference + Index Build
- [ ] 输出为可审查风险清单（含影响范围/建议处置）

## 3. 场景 B：QMS 质量记录只读（第二个 MCP Tool）
### 3.1 执行步骤
1. QMS Tool Asset（`eaagp.tool/v2`）：provider→mcp-server 资产、schema digest、permissionRef
2. RP（assets.tools 精确版本）→ BuildArtifact（tools 桶）→ ReleaseManifest（TOOL Entry）→ SessionManifest
3. 节点注册 MCP（QMS），PDP 工具门（`qms.tool.invoke`/`qms-tool:qms.search_quality_records`）
4. Agent 调用 `qms.search_quality_records`（真实系统只读）
5. 负向：无 Grant/无 permissionRef/跨租户/未知工具

### 3.2 验收判据
- [ ] 与 ERP Tool 同一治理模型（Asset→RP→Build→Manifest→PDP→审计）
- [ ] 真实 QMS 数据返回 + `tool_invocations` 行（tenant/session/tool/decision/digest）
- [ ] 权限负向全部 DENY，且不触达 Adapter
- [ ] 审计/决策可追溯（requestId/decisionId）

## 4. 证据要求（每个场景）
- 资产/版本/Index Build ID 与 digest
- RP/BuildArtifact/ReleaseManifest/SessionManifest 原文（脱敏）
- Runtime Resolve 请求/响应（RIT claims 摘要、decisionId、审计行）
- 检索结果来源/版本/digest 抽样
- 权限负向请求与响应
- 数据库核对：asset_version/asset_artifact/knowledge_index_build/authorization_decisions/runtime_audit_event/tool_invocations
- 环境：URL/版本/账号（脱敏）、数据来源/负责人/保留周期
- QA 独立复核结论 + Human 业务验收

## 5. 环境信息清单（请 Human 准备时提供）
### RAGFlow（D-A）
- [ ] 访问地址（内网/公网）+ 版本
- [ ] API Key 获取方式（放 SecretRef `RAGFLOW_API_KEY`)
- [ ] 数据集/文档语料（工艺规范/替代规则/来料检验/质量异常处理）与数据负责人
- [ ] 租户/ACL 口径；数据保留周期；是否脱敏
- [ ] 部署位置（测试/内网）与网络连通性（从 governance 容器可达）

### QMS（D-B）
- [ ] 类型：MCP / HTTP API / 数据库只读视图
- [ ] 地址/认证方式（账号或 SecretRef）
- [ ] 工具/查询范围：`qms.search_quality_records`（产品/物料、缺陷类型、时间范围、批次）
- [ ] 字段 schema 与样例数据（脱敏）
- [ ] 权限边界（哪些租户/角色可查）
- [ ] 场景说明（与生产订单风险分析的关联）

## 6. 无环境时的验收口径（备选）
- 场景 A/B 按 **mock 全链** 验收（资产→Build→Manifest→Resolve→审计），真机项 **NOT RUN**
- P1 报告明确标注"mock 不构成真机验收"；环境就绪后补真机并更新为 PASS

## 7. 计划与依赖
1. P1-10 + QA 复验（本周内）
2. 节点恢复 + RIT/包升级窗口
3. 环境就绪 → 场景 A/B 真机 → 证据包 → QA 终验 → Human 业务验收
4. 部署窗口（D-D）可在真机前/后，视环境位置决定
