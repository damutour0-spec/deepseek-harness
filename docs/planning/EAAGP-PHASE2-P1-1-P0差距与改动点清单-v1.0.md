# EAAGP 二期 P1-1：P0 差距与改动点清单 v1.0

- 状态：**PROPOSED（P1-1 架构产出，随契约评审）**
- 日期：2026-11-25
- 作者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md`（FROZEN）、`.tasks/approved/EAAGP-PHASE2-P1/task-order.md`、P0 实现静态核对（本文件 §0）
- 配套契约：[`phase2-p1-asset-unified-contract.md`](../contracts/phase2-p1-asset-unified-contract.md)、[`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md)、[`phase2-p1-tool-model.md`](../contracts/phase2-p1-tool-model.md)、[`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)、[`phase2-p1-mkt-sec-run.md`](../contracts/phase2-p1-mkt-sec-run.md)、[`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md)、[`phase2-p1-scenario-a-production-order-risk.md`](../contracts/phase2-p1-scenario-a-production-order-risk.md)、[`phase2-p1-scenario-b-qms-quality-records.md`](../contracts/phase2-p1-scenario-b-qms-quality-records.md)
- ADR：[0014](../adr/0014-unified-asset-model-tool-knowledge-context.md)、[0015](../adr/0015-knowledge-version-index-build-separation.md)、[0016](../adr/0016-manifest-reference-delivery-provider-resolve.md)、[0017](../adr/0017-mkt-sec-run-authority.md)、[0018](../adr/0018-runtime-identity-and-delegation.md)、[0019](../adr/0019-context-provider-vs-context-forge.md)

## 0. 核对方法与边界

- 方法：静态阅读 P0 代码/迁移/契约 + `git log`/`git status`；**未执行构建、未跑测试、未连数据库、未部署**。
- 已核对（只读）：`governance/src/{asset-lifecycle,asset-permission,asset-type-registry,asset-production,compiler,context-studio,context-service,context-delivery,knowledge-studio,tool-studio,auth,auth-tokens,pdp,pep,policy,gateway,release-signing,sec-approvals,sec-approval-kinds}.ts`、`governance/src/{assets,delivery,market,tools,integrations}/*`、`governance/db/migration-v31..v57*.sql`、`docs/contracts/*`、`docs/planning/P0-7-*`、`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`。
- 分类口径：**复用**（不改）/ **扩展**（改既有文件/表，additive）/ **新建**（新文件/新表）。
- 本清单不替代各卡的实施 Task Order；所有「扩展」必须在对应卡的允许目录内并由 QA 验收。

## 1. 结论摘要

| 类别 | 数量 | 说明 |
|---|---|---|
| 复用（无需改） | 8 项 | Asset 身份/版本/生命周期/权限/审计链、编译器 canonicalJson、Gran/Approval 状态机、Session/Lease、Ontology 交付模式 |
| 扩展（additive） | 17 项 | Manifest Entry、生产者映射、Context Provider、Knowledge Studio、Tool Studio、PDP/审计、Grant 能力维度、Session 签发 |
| 新建 | 9 项 | Index Build、RAGFlow Adapter、Runtime Resolve、Application/Subscription、Runtime Identity、runtime_audit_event、Action 注册、迁移 v58、场景验收脚本 |
| **关键风险** | 4 项 | ①Grant 缺 knowledge 能力维度（权限缺口）②`asset-production.ts` 当前有他人未提交改动 ③节点无撤销纪元 ④B2 可见性/legacy JWT 过渡 |

**P0 差距的 5 个「必须修，否则 G2/G4 无法验收」项**：

1. **Grant 能力维度缺 `knowledge`**：`market/grant.ts` 的 `AllowedCapabilities` 只有 `skills/tools/contexts/dataScopes`，KNOWLEDGE Entry 无法被 Grant 收敛 → 违反 C4 与「能力只减不增」。P1-6 必修（含 digest 兼容规则）。
2. **Manifest 无 KNOWLEDGE/CONTEXT 类型、生产者映射为 KB/MEMORY**：`delivery/session-manifest.ts` 与 `asset-production.ts` 仍产出 P0 类型，P1-5 必须改映射并保留只读兼容。
3. **Context Provider 不是资产**：`context_provider_definitions` 无 `asset_id/asset_version_id`，G3 的 9 项兼容检查无法通过。
4. **无 Runtime Identity**：节点用 admin JWT（P0 报告已登记），审计 actor 为人类；P1-7 必修，含 `node.revocation_epoch`。
5. **无 Index Build 事实**：知识只有 Draft 级 snapshot，无引擎构建/验证/发布事实，Manifest 无法固定 `indexBuildId`。

## 2. 资产与注册表

| # | 文件/模块 | 现状（静态事实） | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| A-01 | `governance/db/migration-v53-phase2-asset-v2.sql` | 已注册 `ontology/tool/knowledge/skill`；`knowledge.manifest_type='KB'` | **不修改 v53**；新增 `migration-v58-phase2-p1-assets.sql`：`context`/`mcp-server` 类型、`eaagp.tool/v2`/`knowledge/v2`/`context/v1`/`mcp-server/v1` schema、evaluator/adapter 追加、`knowledge.manifest_type` 更新、新表（见 §3/§5/§6） | 扩展 | P1-2/P1-3/P1-4 |
| A-02 | `governance/src/asset-type-registry.ts` | 类型/ schema 注册与查询；`skeleton:true` 结构性校验 | 追加 P1 schema 的 `validatorId` 与真校验入口（`skeleton:false`）；`POST /asset-types/:code/validate` 支持 `tool/knowledge/context/mcp-server` | 扩展 | P1-2/P1-3/P1-4 |
| A-03 | `governance/src/assets/version-lifecycle.ts` | 版本生命周期/废弃/替换 | 无改动（复用） | 复用 | — |
| A-04 | `governance/src/asset-lifecycle.ts` | 七态迁移/事件/审计 | 追加 P1 审计 action：`ast.knowledge.index.*`、`ast.context.provider.*`（登记到契约，不进入 TARGET_ERROR_CODES） | 扩展 | P1-3/P1-4 |
| A-05 | `governance/src/asset-permission.ts` | VIEW/EDIT/MAINTAIN、DENY 优先 | 无改动（复用）；新增 P1 路由必须接 `VIEW/MAINTAIN` | 复用 | P1-3/P1-4 |
| A-06 | `governance/src/asset-artifact`（无独立模块，写在 `ontology-delivery.ts:465`） | 已有 `INSERT INTO asset_artifact` 先例（kind=COMPILED） | 抽公共写入函数（`asset-artifact.ts`）供 Knowledge Document Manifest 复用；不要复制 SQL | 扩展/新建小模块 | P1-3 |
| A-07 | `governance/src/compiler.ts` | `canonicalJson`/`digestContent` | 无改动（复用）；P1 禁止另写序列化 | 复用 | — |
| A-08 | `governance/src/dependencies/*` | 版本级依赖/闭包 | 无改动（复用）；P1 新类型需能被 `asset_dependencies` 表达（`target_type_code` 已支持） | 复用 | P1-3/P1-4 |

## 3. Knowledge（C2）

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| K-01 | `governance/src/knowledge-studio.ts`（829 行） | Draft 级 `knowledge_documents`/`knowledge_document_chunks`/`knowledge_studio_snapshots`；`snapshot` 为 candidate | 新增「发布为 `eaagp.knowledge/v2` AssetVersion」路径：写 Document Manifest artifact + `asset_version.schema`；snapshot 仍为候选 | 扩展 | P1-3 |
| K-02 | `governance/db/migration-v31-domain-studios.sql` | `knowledge_studio_snapshots(draft_id, draft_revision, documents JSONB)` | 不修改；新表 `knowledge_index_build`、`knowledge_index_build_event` | 新建 | P1-3 |
| K-03 | 无（P0 无 Index Build） | — | `governance/src/knowledge/index-build-service.ts`（领域服务）、`routes.ts`（API）、`verify-probe.ts` | 新建 | P1-3 |
| K-04 | 无（P0 无 RAGFlow） | — | `governance/src/integrations/ragflow/{client,adapter,config}.ts`：dataset/document/retrieval + `engineConfigDigest` + 版本锁定 | 新建 | P1-3 |
| K-05 | `governance/db/migration-v31-detailed2.sql`（`knowledge_sources`/`knowledge_snapshots`） | 旧知识源表，字段少 | 不迁移（历史）；新模型用 `asset_artifact` + `eaagp.knowledge/v2` 表达；映射说明写入实现报告 | 复用/登记 | P1-3 |
| K-06 | `governance/src/delivery/session-manifest.ts` | `kbRefsFrom` 产出 `kbRefs` | 新增 `knowledgeRefs`/`contextRefs` 投影（保留 `kbRefs` 兼容） | 扩展 | P1-5 |
| K-07 | 测试 | P0 无 Index Build 测试 | 新增契约测试（KC-01..KC-10） | 新建 | P1-3/P1-9 |

**风险**：RAGFlow 部署/版本未定（D1）；若 S2 前无法部署，P1-3 只能交付 mock Adapter + 记录 `NOT RUN`，场景 A 无法 PASS（必须如实标注，不得用 mock 冒充）。

## 4. Tool（MCP Server / Connector 边界）

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| T-01 | `governance/src/tool-studio.ts` | 字段：`runtimeToolName/description/displayName/owner/tags/runtimeConfig/sideEffects/inputSchema/outputSchema/dependencies` | 追加 `name/provider/protocol/schema.inputDigest/outputDigest/security.permissionRef/riskClass/dataScopes` 的编辑与校验；旧字段保留 | 扩展 | P1-2 |
| T-02 | `governance/db/migration-v39-tool-connector-s3.sql` | `tool_runtime_bindings`（connector + input_digest）、`connector`、健康快照 | 不修改；新增 `mcp-server` 资产类型与 `eaagp.mcp-server/v1` schema；`tenant_id` 已存在 | 扩展（新迁移） | P1-2 |
| T-03 | `governance/src/integrations/erp-mcp-server.ts` / `erp-mcp-http.ts` / `erp-mcp-stdio.ts` | 每个 `tools/call` 走 PDP `erp.tool.invoke` + `erp-tool:<name>`；actor 来自 env/onRequest | 接受 RIT principal；`permissionRef` 通用化（`<ns>.tool.invoke` / `<ns>-tool:`）；审计 6 字段；**ERP 行为不变** | 扩展 | P1-2/P1-7 |
| T-04 | `node-agent/erp-mcp.mjs` + `bundles/permission-pep/mcp-tool-name.js` | 逻辑名→`mcp__erp__*` 映射（5 工具锁定） | QMS 注册需同一映射算法；server 来源可改为 `provider.mcpServerName`（可选）；新增 QMS 白名单 bundle（或参数化 allowlist） | 扩展 | P1-2 |
| T-05 | `bundles/erp-mcp-tool-scope/` | 节点级 5 工具 allowlist | 新增 `qms-mcp-tool-scope` 或参数化共享实现（避免复制 N 份） | 扩展/新建 | P1-2 |
| T-06 | `governance/src/tools/tool-service.ts` | Tool 资产查询/候选 | 追加 v2 字段投影与 provider 校验 | 扩展 | P1-2 |
| T-07 | 测试 | `node-agent/test/erp-mcp-tool-allow-map.test.mjs` 锁定映射 | 新增 QMS 映射/权限/负向测试；ERP 回归不得漂移 | 扩展 | P1-2/P1-9 |

## 5. Manifest / Delivery / Session

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| M-01 | `governance/src/delivery/session-manifest.ts` | `EntryType` 9 种（无 KNOWLEDGE/CONTEXT）；`DELIVERY_BY_TYPE.KB=['CONNECTOR']`、`MEMORY=['REFERENCE']` | 新增 `KNOWLEDGE`/`CONTEXT`、delivery 仅 `REFERENCE`、`normalizeEntry` 校验（§1 字段）、`capabilityIndex` 五维、`knowledgeRefs/contextRefs` 投影、能力门（`knowledge.reference.v1`/`context.provider.v1`） | 扩展 | P1-5 |
| M-02 | `governance/src/asset-production.ts` | `USAGE_TYPE_TO_ENTRY={knowledge:'KB', contexts:'MEMORY'}`；KB entry `delivery=CONNECTOR` | 改为 `knowledge→'KNOWLEDGE'`、`contexts→'CONTEXT'`；新增两个分支（indexBuildId/providerRef/accessScope/indexBuildDigest）；`declaredAssetTotal` 已统计 knowledge/contexts（复用） | 扩展 | P1-5 |
| M-03 | 同上 | **当前工作区有未提交改动（`git status: M`）** | P1-5 开工前必须与改动所有者确认基线，避免覆盖他人变更；提交时只提交本卡路径 | 协调 | P1-5 |
| M-04 | `governance/src/delivery/session-api.ts` / `session-store.ts` | 会话状态/Lease/Manifest 下发；`CLOSED_SESSION_STATUSES` | 增加 Subscription（若 required）与 required-Entry 可用性检查；不得改状态词 | 扩展 | P1-5/P1-6 |
| M-05 | 无（Runtime Resolve） | P0 只有 Studio `context-providers/:id/resolve`（无 session/task/grant） | 新建 `governance/src/runtime/resolve-service.ts` + `routes.ts`：10 检查点（Manifest 契约 §4.2） | 新建 | P1-5 |
| M-06 | `node-agent/session-loader.mjs` / `node-agent.mjs` | 消费 SessionManifest（ONTOLOGY 能力门/落盘） | 登记 KNOWLEDGE/CONTEXT provider 引用；上报 `knowledge.reference.v1`/`context.provider.v1`；REFERENCE 不下载内容 | 扩展 | P1-5 |
| M-07 | `bundles/ontology-provider`（模式参考） | 只读 provider bundle | 新建 `bundles/knowledge-provider`（或运行时 resolve 客户端）：`list()/get()` 只暴露引用与检索入口，不缓存正文 | 新建 | P1-5 |

## 6. Context Provider（C3）

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| C-01 | `governance/db/migration-v31-context-studio.sql` | `context_provider_definitions`（id/schema_version/source_kind/scopes/freshness/auth/config/status） | 新增 `asset_id/asset_version_id/provider_ref/delivery`（可空，expand-only） | 扩展 | P1-4 |
| C-02 | `governance/src/context-studio.ts`（150 行） | 注册/describe/check-access/resolve（Studio 路径）；`principalAllowed` 内联一份 | 校验 provider 必须绑定资产（新 Session）；check-access 接 PDP；resolve 与 Runtime Resolve 分离；删除重复 `principalAllowed` | 扩展 | P1-4 |
| C-03 | `governance/src/context-service.ts`（147 行） | `principalAllowed`/`loadContextProvider`/`resolveContextProvider`/`composeGovernedContext` | 与 C-02 合并 ACL 实现；`resolve` 增加 PDP 前置（Runtime 路径）；保留 Composition 逻辑 | 扩展 | P1-4 |
| C-04 | `governance/src/context-composition.ts` | 分节/预算/hash | 复用；新增 `knowledge.reference` 分节语义（若需要） | 复用 | — |
| C-05 | `governance/src/context-delivery.ts` | X25519+HKDF+AES-GCM 受控下发 | 复用；REFERENCE 场景不加密下发正文（内容按需检索） | 复用 | — |
| C-06 | 测试 | Studio 契约测试存在 | 新增：未绑定资产 fail-closed、Runtime Resolve 与 Studio 路径隔离、PDP 拒绝 | 扩展/新建 | P1-4 |

## 7. MKT / SEC / RUN（C4）

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| G-01 | `governance/src/market/listing.ts`/`listing-api.ts` | DRAFT/IN_REVIEW/PUBLISHED/REJECTED/UNLISTED；提交即建 SEC 审批 | 无状态机改动；`capabilityManifest` 支持 `knowledge` 维度 | 扩展 | P1-6 |
| G-02 | `governance/src/market/grant.ts` | 4 维能力；`DRAFT→PENDING_APPROVAL→ACTIVE→…`；`revocation_epoch` | 新增 `knowledge` 维度（空则不入 canonical，digest 兼容）；新增 `application_id`/`subscription_id` 列 | 扩展 | P1-6 |
| G-03 | 无（Application） | — | `governance/src/market/application.ts` + `application-api.ts` + `migration-v58` 表 | 新建 | P1-6 |
| G-04 | 无（Subscription） | — | `governance/src/market/subscription.ts` + `subscription-api.ts` + 表 | 新建 | P1-6 |
| G-05 | `governance/src/sec-approvals.ts`/`sec-approval-kinds.ts` | 8 状态、5 kind、payloadHash、SoD | **P1 不改枚举/kind**；Application 复用 `market-agent-grant` | 复用 | — |
| G-06 | `governance/src/pdp.ts` | `PrincipalKind` 含 node/service/runtime；`runtimeBinding:null`；内置基线仅 human/service admin | 填充 `runtimeBinding`；新增动作注册（knowledge.retrieve/context.resolve/qms.tool.invoke）+ DB policy 种子（E2E 用），**不新增管理员基线放行** | 扩展 | P1-6/P1-7 |
| G-07 | `governance/src/policy.ts` / action registry | 策略 CRUD；action registry 在 `.tasks/review/EAAGP-003/action-registry.json` | 新动作必须登记（P1-6/P1-7 前置）；登记文件不在 P1-1 允许目录，**由对应卡更新** | 扩展（外部文件） | P1-6/P1-7 |
| G-08 | `governance/src/delivery/session-store.ts` | Grant/PDP/Lease 检查；无 Subscription | 增加 Subscription 检查与 required-Entry 校验 | 扩展 | P1-5/P1-6 |

## 8. Runtime Identity / 审计（C5）

| # | 文件/模块 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| I-01 | `governance/src/auth-tokens.ts` | HMAC 两段式用户 token（`sub/iat/nbf/exp/iss/aud`） | 不改；RIT 另建 | 复用 | — |
| I-02 | 无（RIT） | — | `governance/src/runtime-identity/{keys,token,revocation,verify}.ts` + 路由（issue/keys/revoke/refresh） | 新建 | P1-7 |
| I-03 | `governance/src/release-signing.ts` | Ed25519 密钥加载/签名先例 | 抽象按用途加载密钥（`runtime-identity` vs `release-manifest` vs `session-lease`） | 扩展 | P1-7 |
| I-04 | `governance/db/migration-v31-node.sql` | `node` 表；**无 `revocation_epoch`** | 新增 `node.revocation_epoch INTEGER NOT NULL DEFAULT 1`（与 `market_session`/`market_lease` 的 `≥1` 约定一致） | 扩展 | P1-7 |
| I-05 | 无（撤销表） | — | `runtime_identity_revocation` 表（jti/tenant/node/reason/expires_at） | 新建 | P1-7 |
| I-06 | 无（统一运行审计） | `erp_audit_event`（ERP）、`authorization_decisions`、`authz_log`、`tool_invocations`（**0 写入方**） | 新表 `runtime_audit_event`；`erp_audit_event` 补 5 列；`tool_invocations` 接线（P1-2） | 新建/扩展 | P1-7/P1-2 |
| I-07 | `node-agent/gateway-token.mjs` | env/file 解析 gateway token（当前为 admin JWT） | 改为 RIT：刷新循环、到期前刷新、失败告警、不得回退 admin JWT；secrets 路径迁 `C:\eaagp\secrets` | 扩展 | P1-7/P1-8b |
| I-08 | `bundles/permission-pep`（`/gateway/mcp/check`） | 接受 P0 JWT；`mcp-tool-name.js` 映射 | 接受 RIT；`scope` 预检；失败 fail-closed；映射算法不变 | 扩展 | P1-7/P1-2 |
| I-09 | `governance/src/gateway.ts` | `/gateway/*` check、租户以认证上下文为准 | RIT 主体接入；`checkActorOf` 支持 runtime identity；审计 6 字段 | 扩展 | P1-7 |

## 9. 横切项

| # | 项 | 现状 | 需要改动 | 分类 | 卡片 |
|---|---|---|---|---|---|
| X-01 | 迁移编排 | v53..v57 已应用（P0 生产） | 新增 v58（P1 资产/表）与后续 v59+（MKT/身份）；每个迁移幂等、可重放、不用 DO 块 | 新建 | 各卡 |
| X-02 | Action 注册 | `.tasks/review/EAAGP-003/action-registry.json`（P0 冻结） | 新增 `knowledge.retrieve`、`context.resolve`、`qms.tool.invoke`、`mkt.application.*`、`mkt.subscription.*`、`runtime.identity.*`；**需 SEC 审核**，P1-1 不代改 | 扩展（外部） | P1-6/P1-7 |
| X-03 | 测试基座 | P0 有 194 项回归 + node-agent 224 项 | 新增契约测试骨架（Manifest/知识/工具/身份/场景），每项负向至少 1 例 | 新建 | 各卡 |
| X-04 | 节点包 | 手工 PowerShell 打包 | P1-8b 一条命令出包；P1-1 只登记依赖（新增 bundles 必须进包） | 扩展 | P1-8b |
| X-05 | 文档同步 | P0 契约 5 份 | P1 新契约 8 份 + ADR 6 份（本卡）；P0 契约**不修改**，只在新契约中引用；若需变更 P0 契约 → Change Request | 新建 | P1-1 |
| X-06 | secrets | `erp-mcp.jwt` 可读、曾进入 task events | P1-8b 迁 `C:\eaagp\secrets` + 轮换 + 权限收紧；P1-7 要求 token 不进日志/事件 | 扩展 | P1-7/P1-8b |

## 10. 差距 → 卡片映射

| 卡片 | 必须改的差距项 | 出口判据 |
|---|---|---|
| P1-2 | T-01/T-02/T-03/T-04/T-05/T-06/T-07、I-06（tool_invocations）、X-01/X-03 | QMS mock 链路 PASS（S1）；真机 PASS（S2）；与 ERP 同一 9 项兼容 |
| P1-3 | A-01/A-02/A-06、K-01..K-07 | 版本发布 + Index Build 记录 + 检索 API；KC-01..KC-10 |
| P1-4 | C-01..C-06、A-01/A-02 | describe/check-access/resolve 可用；未绑定资产 fail-closed |
| P1-5 | M-01..M-07、K-06 | KNOWLEDGE/CONTEXT Entry 落盘/解析 + Runtime Resolve 10 检查点 + 来源/digest |
| P1-6 | G-01..G-04、G-06..G-08、X-02 | Application→Approval→Grant→Subscription 闭环 + 越权/过期/撤销 |
| P1-7 | I-02..I-09、X-02 | RIT 签发/刷新/撤销；审计 6 字段；legacy 拒绝 |
| P1-8a/8b | X-01/X-04/X-06 | 双写过渡 + secrets 出包 |
| P1-9 | 全部证据 | 场景 A/B 真机 + QA + Human |

## 11. 遗留与待决（P1-1 不擅自裁决）

| # | 事项 | 影响 | 建议 |
|---|---|---|---|
| O-01 | D6：QMS 是否可用（真实系统/授权/数据） | 场景 B 真机能否 PASS；备选 PLM/MES | Human 在 S1 出口前确认；未确认则 P1-2 只能 mock + NOT RUN |
| O-02 | RAGFlow 部署位置/版本/数据（D1） | 场景 A 的 Provider 实现 | Human/ops 在 S2 前确认；否则用内部 KB Provider 并说明「RAGFlow 适配未验证」 |
| O-03 | `asset-production.ts` 工作区他人改动 | P1-5 基线冲突 | Manager 协调提交顺序；P1-5 开工前 `git diff` 核对 |
| O-04 | action registry 更新责任 | P1-6/P1-7 前置 | 由对应卡提 Change Request 给 SEC 审核；P1-1 只列清单 |
| O-05 | Subscription 强制开关（`market.subscription.required`）灰度期 | 破坏 P0 会话回归的风险 | P1-6 默认 false；P1-9 在 true 下验收；发布说明写明切换时点 |
| O-06 | `node.resourceId` 是否强制绑定 | RIT 与资源/会话一致性 | 建议 P1-7 强制；若节点侧无 resourceId 则记录 limitation 并 fail-closed |
| O-07 | 知识能力维度的 digest 兼容 | 历史 Grant 校验 | 已在契约冻结「空则省略」；P1-6 必须加兼容测试 |
| O-08 | `asset_type.manifest_type` 数据更新 | 注册表语义一致性 | 随 v58 迁移执行，带可回滚 UPDATE |
| O-09 | ADR 索引未登记 0014–0019 | 文档可发现性 | `docs/adr/README.md` 当前含他人未提交行（0013 指向未跟踪文件）；**本卡不改该文件**，由 P1-1 评审后或文档同步任务统一登记 |

## 12. NOT RUN / 未验证声明

- 未执行任何构建、单测、集成测试、迁移、部署；本清单全部为静态核对结论。
- 未验证 P0 真实环境当前状态（`healthz`、迁移版本、policy 行），以 P0 验收报告（2026-11-25）为准。
- 未验证 RAGFlow/ContextForge/QMS 的可用性与 API 兼容性（D1/D6 未决）。
- 未修改任何业务代码、测试、部署脚本、真实 ERP/QMS。

## 13. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：8 类 34 项差距、5 个必修项、卡片映射、9 项待决、NOT RUN 声明。 |
