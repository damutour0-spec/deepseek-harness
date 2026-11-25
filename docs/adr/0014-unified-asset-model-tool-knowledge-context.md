# 0014. Tool / Knowledge / Context 统一复用 Asset V2 资产模型

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect（承接 Task Order `EAAGP-PHASE2-P1` P1-1）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C1/§3.1–3.2（FROZEN）；ADR-0003 五层资产模型；`docs/contracts/asset-lifecycle-events.md`（P0-2 FROZEN）；`governance/db/migration-v53-phase2-asset-v2.sql`
- 关联契约：[`phase2-p1-asset-unified-contract.md`](../contracts/phase2-p1-asset-unified-contract.md)

## 背景

P1 要交付 Tool、Knowledge、Context 三类资产的统一治理与真实运行闭环（G1–G4）。P0 已经建立 Asset V2：`asset_definition` / `asset_version` / `asset_draft` / `asset_artifact` / `asset_permission` / `asset_lifecycle_event` / `asset_type*` 注册表，并冻结了七态生命周期、最小权限、审计链和 add-table-not-directory 的类型扩展方式。

如果每类资产各自建表、各自版本号、各自状态机，会重演「多套资产身份 + 多套发布语义」的历史问题（ADR-0003 明确反对），并使「横向验收 Asset Contract Compatibility 9 项」（Task Order §2）无法用同一套检查表达。

## 决策

1. **三类资产全部落在 Asset V2 的两个权威表上**：逻辑身份 `asset_definition`，不可变内容 `asset_version`。不允许新增 `knowledge_asset` / `context_asset` / `tool_asset` 之类的独立身份或独立版本表。
2. **类型由 `asset_type` 注册表表达**，不靠目录或 `if/else`：
   - 复用既有：`tool`、`knowledge`（P0-2 已注册）；
   - 新增类型：`context`（Context Provider 声明）、`mcp-server`（Tool Provider 声明）；
   - 每类型新增 schema 版本走 `asset_type_schema` **追加**：`eaagp.tool/v2`、`eaagp.knowledge/v2`、`eaagp.context/v1`、`eaagp.mcp-server/v1`。`eaagp.tool/v1` / `eaagp.knowledge/v1` 是 P0 骨架，只读保留，不覆盖。
3. **生命周期唯一**：`DRAFT → VALIDATED → FROZEN → EVALUATED → [APPROVED] → PUBLISHED → DEPRECATED`，权威历史是 `asset_lifecycle_event`，`asset_version.lifecycle_state` 是投影；旧 `asset_version.status` / `asset_definition.status` 继续作为兼容投影，不写新词表。任何新状态词（如 `INDEXED`、`ACTIVE`）**不得**加入资产版本状态机。
4. **权限唯一**：资产管理权只由 `asset_permission`（`VIEW`/`EDIT`/`MAINTAIN`，`ALLOW`/`DENY`）表达。MKT `Grant`、SEC `Approval`/`PolicyDecision`、Tool Gateway 的 `ToolGrant` 都不是资产管理权，也不被资产管理权替代。
5. **构建与交付唯一**：三类资产都必须能经 RolePackage → BuildArtifact → ReleaseManifest → SessionManifest → Runtime 的既有链路被消费；Manifest Entry 类型由 `asset_type.manifest_type` 与 `USAGE_TYPE_TO_ENTRY` 的**单一映射**决定。
6. **允许的扩展点只有五个**：
   - `asset_type` / `asset_type_schema` / `asset_type_evaluator` / `asset_type_adapter` 注册行；
   - `asset_version.schema`（有界 JSONB，类型化内容，≤1 MiB）；
   - `asset_artifact`（内容寻址大对象，kind ∈ `SOURCE|COMPILED|INDEX_SNAPSHOT|EVAL_REPORT|PACKAGE`）；
   - `asset_dependencies`（版本图，类型感知）；
   - 类型专属**派生投影/事实表**（如 `knowledge_index_build`、`context_provider_definitions` 扩列），它们 MUST 外键指向 `asset_version`，且不得成为第二套身份/版本/发布权威。
7. **禁止**（评审否决项）：
   - 独立资产表、独立版本表、独立发布状态机；
   - 在 `asset_definition` / `asset_version` 上另加 `knowledge_version_id`、`context_version_id` 之类平行版本列；
   - 把文档正文、chunk、向量、索引二进制写入 `asset_version.schema` 或任何单个 JSONB；
   - 用 `asset_version.content_digest` 之外的「内容摘要」作为发布/Manifest 的权威 digest；
   - 以类型专属表反向成为资产身份来源（如从 `knowledge_studio_snapshots` 直接发布为 Manifest 引用）。

## 备选方案

- **A（否决）** 每类资产独立领域模型，仅共享审计：P1-2 的 Tool 链路与 P0 ERP Tool 链路会分叉，违反 G1「与 ERP Tool 同一治理模型」。
- **B（否决）** 只扩 `asset_type` 但不要求 Context Provider 资产化：G3 的 `describe/check-access/resolve` 将没有版本与 digest 可固定，横向 9 项验收对 Context 无法通过。
- **C（采纳）** 复用 Asset V2 + 类型注册 + 类型专属派生投影（本 ADR）。

## 后果

- 正面：一套身份/版本/digest/发布/权限/审计；P1 的新类型只需注册 + 内容 schema + 派生投影，改动面可控；9 项兼容检查可用同一测试骨架。
- 负面：`asset_version.schema` 需要类型化校验（新增 `eaagp.*/v2` 校验器与 `skeleton:false` 声明），P1-2/P1-3 必须补 `validate` 真实现，不能停在 P0 结构骨架。
- 负面：Context Provider 资产化需要 `context_provider_definitions` 增加 `asset_id/asset_version_id` 并回填；历史 provider 在未绑定资产前必须 fail-closed（`CONTEXT_PROVIDER_ASSET_UNBOUND`），不能继续以「无资产」状态进入新 Session。
- 后续：P1-5 必须把 `USAGE_TYPE_TO_ENTRY` 的 `knowledge → 'KNOWLEDGE'`、`contexts → 'CONTEXT'` 落为唯一映射，`KB`/`MEMORY` 降为只读历史别名。
