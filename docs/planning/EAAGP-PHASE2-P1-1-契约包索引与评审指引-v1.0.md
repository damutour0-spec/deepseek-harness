# EAAGP 二期 P1-1 契约包索引与评审指引 v1.0

- 状态：**PROPOSED（待契约评审；PASS 后各契约转 FROZEN）**
- 日期：2026-11-25
- 作者：Architect（Task Order `EAAGP-PHASE2-P1` / P1-1）
- 基线：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md`（FROZEN，commit `a2d2aca`）
- 上游：`.tasks/approved/EAAGP-PHASE2-P1/task-order.md`、`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md`
- 配套差距清单：[`EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md`](./EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md)

## 1. 本包范围

P1-1 只交付**契约/ADR/规格文档**，不含业务代码、部署、真实 ERP/QMS 写操作、Migration 执行。目标：

1. 把 v1.0 的 9 项冻结条件落成**字段级、状态机级、错误码级**的可实现契约；
2. 让 P1-2..P1-9 每一卡都能从本包找到「改什么、按什么验收、负向怎么测」；
3. 记录与 P0 契约的兼容裁决，避免实现阶段各自解释。

## 2. 交付清单

### 2.1 契约（`docs/contracts/`，8 份）

| # | 文档 | 内容 | 直接服务卡片 |
|---|---|---|---|
| 1 | [`phase2-p1-asset-unified-contract.md`](../contracts/phase2-p1-asset-unified-contract.md) | C1：Tool/Knowledge/Context 复用 Asset V2 的字段/状态机/生命周期；扩展点；禁止项；Asset Contract Compatibility 9 项 | 全部 |
| 2 | [`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md) | C2：Knowledge Asset/Version/Index Build 字段与关系；四类 Digest；build/verify/publish/deprecate 状态机；与 AssetVersion 绑定 | P1-3、P1-5 |
| 3 | [`phase2-p1-tool-model.md`](../contracts/phase2-p1-tool-model.md) | Tool Asset `eaagp.tool/v2`；MCP Server/Connector/Tool 边界；`permissionRef`→PDP；ERP `toolRef` 兼容/迁移 | P1-2、P1-7 |
| 4 | [`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) | KNOWLEDGE/CONTEXT Entry 字段冻结（REFERENCE）；P0 `ManifestEntry` 兼容映射；Runtime Provider Resolve 10 检查点；能力门；与 ONTOLOGY 兼容 | P1-5 |
| 5 | [`phase2-p1-mkt-sec-run.md`](../contracts/phase2-p1-mkt-sec-run.md) | Listing/Application/Approval/Grant/Subscription/Session 状态机；AssetPermission vs Grant vs PDP；越权/过期/撤销行为 | P1-6、P1-5 |
| 6 | [`phase2-p1-runtime-identity-audit.md`](../contracts/phase2-p1-runtime-identity-audit.md) | RIT claims/签发/轮换/撤销；PEP 实时时序；审计 actor 6 字段；P0 admin JWT 过渡 | P1-7、P1-8b |
| 7 | [`phase2-p1-scenario-a-production-order-risk.md`](../contracts/phase2-p1-scenario-a-production-order-risk.md) | 场景 A 输入/输出 JSON Schema、风险清单、来源+版本+digest、权限/版本/Manifest 固定、12 个负向 | P1-9（贯穿 P1-3/4/5） |
| 8 | [`phase2-p1-scenario-b-qms-quality-records.md`](../contracts/phase2-p1-scenario-b-qms-quality-records.md) | 场景 B 工具契约、输入/输出 Schema、四层权限、14 个负向、ERP 一致性对照、D6 备选规则 | P1-9（贯穿 P1-2） |

### 2.2 ADR（`docs/adr/`，6 份）

| # | ADR | 决策 |
|---|---|---|
| 1 | [`0014-unified-asset-model-tool-knowledge-context.md`](../adr/0014-unified-asset-model-tool-knowledge-context.md) | Tool/Knowledge/Context 复用 Asset V2；类型由注册表扩展；仅五类扩展点 |
| 2 | [`0015-knowledge-version-index-build-separation.md`](../adr/0015-knowledge-version-index-build-separation.md) | Knowledge Version 与 Index Build 分离；变更落点表；重建不产生新版本 |
| 3 | [`0016-manifest-reference-delivery-provider-resolve.md`](../adr/0016-manifest-reference-delivery-provider-resolve.md) | P1 仅 REFERENCE + Provider Resolve；内容不进 BuildArtifact；required 语义 |
| 4 | [`0017-mkt-sec-run-authority.md`](../adr/0017-mkt-sec-run-authority.md) | AssetPermission/Grant/PDP 三权分离；Application 不新增 SEC kind；Subscription 不授予能力 |
| 5 | [`0018-runtime-identity-and-delegation.md`](../adr/0018-runtime-identity-and-delegation.md) | 独立 EdDSA RIT；短 TTL；kid 轮换 + jti/epoch 双撤销；delegation 服务端派生；禁 admin JWT |
| 6 | [`0019-context-provider-vs-context-forge.md`](../adr/0019-context-provider-vs-context-forge.md) | Provider 治理契约必做；Provider 资产化；ContextForge 仅可选 Adapter |

### 2.3 差距清单（`docs/planning/`，1 份）

| 文档 | 内容 |
|---|---|
| [`EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md`](./EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md) | 34 项文件/模块级改动点（复用/扩展/新建）、5 个必修项、卡片映射、9 项待决、NOT RUN |

## 3. 冻结条件核对（v1.0 §9 九项）

| # | v1.0 条件 | 落点 | 状态 |
|---|---|---|---|
| 1 | 统一资产契约明确 | asset-unified §1–§4、ADR-0014 | ✅ |
| 2 | Version ↔ Index Build 分离 | knowledge-model §1/§5/§6、ADR-0015 | ✅ |
| 3 | Manifest Knowledge Reference 冻结 | manifest §1–§3、ADR-0016 | ✅ |
| 4 | Context Provider vs ContextForge 边界 | ADR-0019、asset-unified §2.1/§5.1、manifest §5 | ✅ |
| 5 | MKT/SEC/RUN 职责 | mkt-sec-run §1/§2/§4、ADR-0017 | ✅ |
| 6 | Runtime Identity + 审计字段 | runtime-identity §2/§5/§6、ADR-0018 | ✅ |
| 7 | 场景 A/B 选定且可开发 | scenario-a 全文、scenario-b 全文 | ✅ |
| 8 | D1–D6 决策记录 | 本文件 §5（映射到 v1.0 §6）；D6/D1 的实际来源仍需 Human 确认（gap O-01/O-02） | ⚠️ 部分（契约已定，来源待 Human） |
| 9 | P1-1..P1-9 交付/验收/依赖 | task-order §1（既有）+ 本文件 §6 卡片指引 | ✅ |

## 4. 关键裁决（评审重点）

### 4.1 契约裁决

1. **D-01 类型注册而非新表**：新增 `context`、`mcp-server` 资产类型；`knowledge` 追加 `eaagp.knowledge/v2`，`tool` 追加 `eaagp.tool/v2`；P0 骨架 schema 只读保留。
2. **D-02 `manifest_type` 对齐**：`asset_type('knowledge').manifest_type` 由 `KB` 更新为 `KNOWLEDGE`（数据更新、可回滚），`KB`/`MEMORY` 作为 Entry 只读历史别名保留；新产物禁止产出（`MF_LEGACY_ENTRY_TYPE_FORBIDDEN`）。
3. **D-03 Entry 超集而非改形状**：KNOWLEDGE/CONTEXT Entry 保留 P0 `ref/version/mandatory/metadata`，新增 `assetId/assetVersionId/indexBuildId/providerRef/accessScope/required`，并强制等值约束（`assetId=ref`、`assetVersionId=ref@version`、`required=mandatory`）。这样 `normalizeManifestEntries`/`verifySessionManifest`/`capabilityIndex` 可增量扩展，不破坏历史 Manifest。
4. **D-04 五维能力**：Grant/Revision/Manifest 能力维度追加 `knowledge`（`{knowledgeId, version, contentDigest}`）。**兼容规则**：canonical 输出仅在非空时含 `knowledge` 键，历史 Grant `capabilityDigest` 不变。
5. **D-05 Context Provider 资产化**：`context_provider_definitions` 扩列 `asset_id/asset_version_id/provider_ref/delivery`，降为运行时注册投影；未绑定的历史 provider 在新 Session fail-closed（`CONTEXT_PROVIDER_ASSET_UNBOUND`），不删历史行。
6. **D-06 required Entry 更严格**：ONTOLOGY 能力门缺失时「过滤 + limitation」；KNOWLEDGE/CONTEXT `required=true` 时改为**签发失败** `SM_REQUIRED_ENTRY_UNAVAILABLE`。理由：场景 A 的知识证据是必需输入，静默降级会产出不可审查结论。
7. **D-07 不启用决策缓存**：P1 的 `knowledge.retrieve`/`context.resolve`/`qms.tool.invoke` 不走 `decision-cache`，保证撤销/过期即时生效。
8. **D-08 Application 复用 `market-agent-grant` 审批**：P1 不新增 SEC kind、不改审批枚举/payload 校验；Application 只是 MKT 业务对象 + `approvalId/grantId` 投影。
9. **D-09 RIT 独立密钥域**：EdDSA + `purpose='runtime-identity'`，不与 release/session 密钥复用；`delegatedBy` 禁止作为 token claim。
10. **D-10 运行审计分层**：ERP 用既有 `erp_audit_event` 扩列；知识/上下文/QMS 用新表 `runtime_audit_event`；PDP 决策仍落 `authorization_decisions`（actor 放 `environment.runtimeActor`）。不合并审计链。

### 4.2 与 P0 契约的兼容决定（逐条）

| P0 契约/实现 | P1 处置 | 兼容性 |
|---|---|---|
| `asset-lifecycle-events.md` 七态 | 逐字复用，不新增资产状态 | 兼容 |
| `asset-lifecycle-events.md` §4 API/错误码 | 复用；P1 新码为域内 additive | 兼容 |
| `asset_type` 种子（v53） | 不修改 v53；v58 追加类型/schema；`knowledge.manifest_type` 数据更新 | 兼容（可回滚） |
| `session-manifest.ts` EntryType/DELIVERY | 追加 `KNOWLEDGE`/`CONTEXT`，保留 `KB`/`MEMORY` 读取 | 兼容 |
| `asset-production.ts` 映射 | `knowledge→KNOWLEDGE`、`contexts→CONTEXT`；历史 Entry 可回放 | 兼容（产物变化，历史可验签） |
| `dsh-tool-name-mapping.md` | 算法不变；server 来源可迁移到 provider 版本 | 兼容 |
| `phase2-erp-mcp-adapter.md` §4.7 工具门 | action/resource 保持 `erp.tool.invoke`/`erp-tool:*`；只换身份与审计 | 兼容（行为不变） |
| `phase2-ontology-artifact-delivery.md` ONTOLOGY | 不改；新类型与其共存；能力门对齐并加严 required | 兼容 |
| `lease-vs-authz.md` / `session-observability.md` | 不改；新增 Subscription/required-Entry 检查点 | 兼容 |
| `sec-approval-kinds.ts` 8 态 5 kind | 不改 | 兼容 |
| `market/grant.ts` 4 维能力 | 追加 `knowledge`，空则省略 | 兼容（digest 锁定） |
| P0 节点 admin JWT | 过渡双接受 → P1-9 仅 RIT | **有意不兼容**（C5 要求），有阶段与开关 |

## 5. D1–D6 落点

| # | v1.0 决议 | 本包落点 | 仍需 Human/外部确认 |
|---|---|---|---|
| D1 | RAGFlow/ContextForge 测试环境 + 脱敏/合成数据 | knowledge-model §1/§10、ADR-0019、scenario-a §2 | 部署位置/版本/数据负责人（gap O-02） |
| D2 | REFERENCE + Provider Resolve，内容不进 BuildArtifact | ADR-0016、manifest 全文 | 无 |
| D3 | API + 最小 UI，不做计费 | mkt-sec-run §2/§6、ADR-0017 | 无（UI 由 P1-6/PD 细化） |
| D4 | node-level token，任务级留 P2 | ADR-0018、runtime-identity §2/§3 | 节点 enrollment 凭据来源（P1-8b） |
| D5 | 不新增 ERP 业务 | scenario-a §11、tool-model §4 | 无 |
| D6 | 样例数据 + 第二 MCP Tool | scenario-b §8、gap O-01 | **QMS 是否可用**（S1 前） |

## 6. 对 P1-2..P1-9 的开工指引

| 卡 | 先读 | 必须先做的契约动作 | 出口 |
|---|---|---|---|
| P1-2 | tool-model、scenario-b、asset-unified §2/§7 | 注册 `mcp-server`/`eaagp.tool/v2`；确认 D6；`permissionRef` 规则；`tool_invocations` 接线 | QMS mock 链路（S1）→ 真机（S2） |
| P1-3 | knowledge-model、asset-unified §2/§5 | v58 迁移（Index Build 表）；RAGFlow Adapter；Document Manifest artifact 写入；`skeleton:false` 校验 | 版本+构建+检索 API；KC-01..10 |
| P1-4 | ADR-0019、asset-unified §5.1、manifest §5 | provider 资产化扩列与回填；ACL 合并；Runtime/Studio 路径分离 | describe/check-access/resolve + fail-closed |
| P1-5 | manifest 全文、knowledge-model §7 | EntryType/delivery/校验/能力门；`USAGE_TYPE_TO_ENTRY` 改造；Runtime Resolve 10 检查点 | Entry 落盘/解析 + 授权检索 + 来源/digest |
| P1-6 | mkt-sec-run 全文 | v58/59 建 Application/Subscription 表；knowledge 能力维度；`market.subscription.required` | 全链 + 越权/过期/撤销 |
| P1-7 | runtime-identity 全文、ADR-0018 | RIT 模块/路由/撤销表；`node.revocation_epoch`；审计 6 字段；PEP 接入 | token 绑定/短 TTL/撤销 + 审计 |
| P1-8a | mkt-sec-run §2.3、P0 approvals 契约 | 双写过渡 + enforce | 迁移 PASS |
| P1-8b | runtime-identity §6、gap X-06 | `C:\eaagp\secrets` + 一条命令出包 | 卫生 + 出包 |
| P1-9 | scenario-a/b 全文 | 按两场景证据清单执行；独立 QA；NOT RUN 如实 | QA PASS + Human 验收 |

## 7. 评审检查表（Reviewer 用）

- [ ] 每条冻结字段都有类型、必填性、取值/格式规则？
- [ ] 每个状态机都有 from→to 表 + 非法迁移错误码？
- [ ] 每个新错误码有 HTTP 状态与触发条件，且未进入 `TARGET_ERROR_CODES`？
- [ ] 每个负向用例都有可机检判据（错误码/审计行/无外部调用）？
- [ ] 与 P0 的兼容决定是否列出「不变/变化/回滚」？
- [ ] 是否有任何条目扩大了冻结范围（新 ERP 业务、QMS 写、计费、任务级 token）？
- [ ] required/过期/撤销是否都 fail-closed？
- [ ] 审计 actor 6 字段是否覆盖工具/知识/上下文三类调用？
- [ ] Action registry 新增项是否已列给 SEC 审核（而不是本包代改）？

## 8. 变更控制

- 契约变更：Change Request → Manager + Architect + QA 评审 → 更新版本文档；不得降低安全要求、不得扩大/缩小 v1.0 冻结范围。
- 本包状态：PROPOSED → 评审通过后各文档状态改为 FROZEN（逐份），未通过项保留 PROPOSED 并记录异议。
- 若实现阶段发现契约不可实现：先停下报告（Change Request），不得以「实现方便」为由静默偏离。

## 9. NOT RUN / 边界

- 本包未执行代码、测试、迁移、部署；未验证任何运行时行为。
- 未验证 D1/D6 的外部系统可用性；场景 A/B 的 `PASS` 必须以 P1-9 真机证据为准，mock 结果不构成验收结论。
- 未修改 `docs/adr/README.md`（当前含他人未提交的 0013 行，且指向未跟踪文件）；ADR 0014–0019 的索引登记见 gap O-09，由后续文档同步任务完成。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：8 契约 + 6 ADR + 差距清单索引；冻结核对、10 条裁决、P0 兼容矩阵、D1–D6 落点、卡片指引、评审检查表。 |
