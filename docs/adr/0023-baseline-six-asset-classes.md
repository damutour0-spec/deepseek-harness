# 0023. 冻结基线的资产清单改为生产六类，Connector 保留为交付通道

- 状态：**accepted（已接受）**
- 日期：2026-12-12（草案与接受同日）
- 决策者：**Owner / Human**
- 接受日期：2026-12-12
- 决策依据：Owner / Human 于 2026-12-12 正式决定接受 ADR-0023；接受范围以本 ADR「决策（已接受）」为准，不扩大到冻结正文、代码、迁移或生产变更。
- 性质：已接受 ADR。**本 PR 只改本 ADR 与 `docs/adr/README.md` 索引**；**不修改** `docs/architecture/` 的冻结正文，不改产品/测试代码，不改迁移，不连生产，不代签。
- 依据：
  - 决策 `AC-M0-DECISION-2026-12-10`（[`review-addendum.md`](../../.tasks/in-progress/GAP-A/review-addendum.md) §5，[`remediation-plan-v1.md`](../../.tasks/in-progress/GAP-A/remediation-plan-v1.md) §9）：同时接受 Context 纳入六类、Connector 保留为交付通道；基线名单若要变更，另走 ADR。
  - M2 计划 [`m2-task-plan-20261212.md`](../../.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md)：六类为 Skill、Tool、Knowledge、Context、Ontology、Schema；Connector 不在强制矩阵，保留交付通道；没有 Connector 实现子任务。
  - 冻结基线正文：[`00-architecture-baseline.md`](../architecture/00-architecture-baseline.md) §4.1、[`01-acceptance-criteria.md`](../architecture/01-acceptance-criteria.md) §2、[`03-cross-domain-contracts.md`](../architecture/03-cross-domain-contracts.md) §2、[`decisions/ADR-002-a-c-b-run-boundaries.md`](../architecture/decisions/ADR-002-a-c-b-run-boundaries.md) D3.1。
  - 既有 ADR：[0014](./0014-unified-asset-model-tool-knowledge-context.md)（类型资产统一模型）；[0019](./0019-context-provider-vs-context-forge.md)（Context Provider 是治理契约）。
  - 字段边界：[`GAPA-R4-01` 字段清单草案](../../.tasks/in-progress/GAPA-R4-01/manifest-field-list-draft.md)。

## 接受记录

| 项 | 内容 |
|---|---|
| 状态变更 | `proposed` → `accepted` |
| 决策人 | Owner / Human |
| 接受日期 | 2026-12-12 |
| 决策依据 | Owner 正式决定接受本 ADR：确认生产六类为 Skill、Tool、Knowledge、Context、Ontology、Schema；Connector 从独立资产类别中移除、保留为交付通道；本 ADR 接受后另开 docs-only PR 更新冻结正文。 |
| 本次变更范围 | 仅本 ADR 与 `docs/adr/README.md` 索引；不改 `docs/architecture/` 冻结正文、代码、迁移或生产。 |
| 关联状态 | ADR-0019 保持 `proposed`，不因本 ADR 被接受而自动接受。 |

## 背景

PR #38 冻结的基线正文把“六类资产”写成 Ontology、Skill、Tool、Knowledge、Schema、**Connector**：

- `docs/architecture/00-architecture-baseline.md` §4 第 1 条：“本基线所称六类资产，指 Ontology、Skill、Tool、Knowledge、Schema、Connector 六个 Studio 所生产的资产。”
- `docs/architecture/01-acceptance-criteria.md` §2“模型一致性”行：要求 Ontology、Skill、Tool、Knowledge、Schema、Connector 都能呈现 Asset ID、Type、Version、Status、Owner、Tenant、Digest、Lifecycle。
- `docs/architecture/03-cross-domain-contracts.md` §2：“Ontology、Skill、Tool、Knowledge、Schema、Connector 共享统一生命周期和版本体系。”
- `docs/architecture/decisions/ADR-002-a-c-b-run-boundaries.md` D3.1 同样列出 Ontology、Skill、Tool、Knowledge、Schema、Connector。

但 2026-12-10 的 `AC-M0-DECISION-2026-12-10` 已经接受：

- Context 纳入六类；
- Connector 保留为交付通道；
- 基线名单要变更，另走 ADR。

M2 计划、M2 联合门和任务映射都按“六类 = Skill、Tool、Knowledge、Context、Ontology、Schema”执行，Connector 不在强制矩阵里，也没有 Connector 实现子任务。结果是：**已接受的执行口径与冻结正文的名单不一致**。直接改冻结正文会越过“另走 ADR”的要求；只靠计划文件又不能替代 ADR。本 ADR 就是补这份决定。

本 ADR 记录已接受的分类与交付通道边界，不在本 PR 修改冻结正文。

## 决策（已接受）

1. **冻结基线所称的生产资产六类改为**：Skill、Tool、Knowledge、Context、Ontology、Schema。六类共享 Asset 公共字段、统一生命周期和版本体系；类型化扩展字段仍按 Type 定义。
2. **Connector 从资产类名单中移出**，保留为**交付通道**：
   - `CONNECTOR` 仍是 Manifest `entry.delivery` 的合法取值（Tool 的 connector 执行模式、KB 历史通道）；
   - `mcp-connectors/` 仍是外部系统接入目录；
   - Connector 不是独立的 Asset 类型，不铸造自己的 AssetVersion，不进入 ReleaseManifest/SessionManifest 的资产条目集合，不进入六类强制矩阵，不作为第七类“通过”。
3. **Context 纳入六类**，与 `AC-M0-DECISION-2026-12-10` 一致。Context Provider 仍按 ADR-0019 的治理契约处理；**`docs/adr/0019` 保持 `proposed`，不因本 ADR 的接受而自动接受**，其状态变更仍需按 ADR-0019 自身的接受流程单独记录。
4. **`mcp-server` 不是六类之一**。它按 ADR-0014 作为 Tool Provider 声明存在，`manifest_type` 为空时不登记为可消费 Release 条目；本 ADR 不改变这一点。
5. **基线正文的修改另走一次文档变更**。本 ADR 接受后，仍由 Owner 授权的单独 docs-only PR 更新 §背景中列出的冻结位置；本 ADR 的接受本身不修改冻结正文。该 docs-only PR 的修改必须：
   - **带版本变更记录**：在冻结正文中记录版本号与本次名单变更条目（例如勘误条目或版本变更表），使读者能看出“何时、依据哪条 ADR、从什么改成什么”；
   - **保留历史可追溯**：保留原名单与新名单的对应关系，优先采用“保留原文 + 追加勘误/附录”或等效方式，不直接抹去历史原文；
   - **明确保留交付通道**：写明“Connector 保留为交付通道”，不能只删词。
6. **不改变实现状态**：不新增/删除 `asset_type` 种子，不改 `delivery_channels`，不改迁移，不改产品代码，不授权 Connector 实现，也不把 M2/M4 记成通过。基线名单是目标分类，不是“六类已完成”的证据。

## 备选方案

| 方案 | 内容 | 结论 |
|---|---|---|
| A | 保留 Connector 为第七类（Ontology、Skill、Tool、Knowledge、Schema、Connector、Context） | 否决。Connector 没有资产化实现与实现子任务，保留会造出幽灵类别；M2 矩阵和联合门都要多一行没有证据的“通过”口径 |
| B | 只把 Context 加进基线，Connector 仍留在资产名单 | 否决。与 `AC-M0-DECISION-2026-12-10` 的“Connector 保留为交付通道”冲突，执行口径仍不一致 |
| C | 不改冻结正文，只靠 M2 计划与任务映射执行 | 否决（作为长期方案）。计划不能替代 ADR；冻结正文与已接受口径会继续矛盾。可作为本 ADR 接受前的中途状态 |
| D | 现在直接重写 `docs/architecture/` 冻结正文 | 否决。越过“另走 ADR”，且在没有接受记录时改冻结文本会把草案写成已接受 |
| E | 写本 ADR，接受后另开授权文档变更更新冻结正文（本方案） | **已采纳**（本 ADR 已由 Owner 于 2026-12-12 接受）。分类与通道边界一次说清，正文修改与接受记录分开 |

## 影响面

| 面 | 现状 | 接受后的目标 | 本 PR 是否修改 |
|---|---|---|---|
| `00-architecture-baseline.md` §4.1 | 六类含 Connector | 六类含 Context，不含 Connector | 否 |
| `01-acceptance-criteria.md` §2“模型一致性” | 列 Connector | 列 Context，Connector 只作交付通道 | 否 |
| `03-cross-domain-contracts.md` §2 | 列 Connector | 同上 | 否 |
| `decisions/ADR-002-a-c-b-run-boundaries.md` D3.1 | 列 Connector | 同上；决策正文其余不变 | 否 |
| M2 联合门 / 任务映射 | 已按六类执行，Connector 不在矩阵 | 与基线一致，无需改口径 | 否 |
| `asset_type` 注册表 | 无 `connector` 类型种子；Tool 有 connector 执行模式与 `CONNECTOR` 交付通道 | 不变 | 否 |
| `mcp-connectors/` | 存在外部系统接入目录 | 不变；仍不是资产 | 否 |
| `mcp-server` | Tool Provider 声明（ADR-0014） | 不变；不是第七类 | 否 |
| Connector 接入能力 / 运行状态 / 健康检查 / 连接授权 / 审计治理 | 交付通道语义；不在资产类名单 | 全部保留，不随“移出资产类”删除；仍受适用约束（见下） | 否 |
| ADR-0014 / ADR-0019 | 0014 proposed/既有；0019 proposed | 不改状态；0019 保持 proposed，不因本 ADR 自动接受 | 否 |
| 产品代码 / 迁移 / 测试 / 生产 | — | 不变 | 否 |

**接受后的补充约束**：

> Connector 从独立资产类别中移除，不代表 Connector 的接入能力、运行状态、健康检查、连接授权和审计治理被移除。Connector 作为交付通道，仍须接受适用的身份认证、权限控制、运行时策略和审计约束。

影响面之外的文档（例如 `docs/architecture/企业Agent平台详细方案设计-v3.1.md` §3.1.2“MCP Connector 与 Tool”、`技术方案.md` 的 `/connectors` 页面）不在 PR #38 的冻结正文范围内。它们是否要统一措辞，列为未决点，不在本 PR 顺手修改。

## 未决点

| # | 未决内容 | 不决定时的状态 |
|---|---|---|
| 1 | 冻结正文采用“直接替换名单”还是“保留原文 + 追加勘误/附录” | 本 ADR 只提目标；正文改法留给后续 docs-only PR，但必须带版本变更记录并保留历史可追溯 |
| 2 | 基线是否升版（例如 v1.0 → v1.1），还是只记勘误 | 版本号与引用口径未定；由后续 docs-only PR 记录 |
| 3 | 接受人、接受日期、接受记录 ID，以及本 ADR 从 `proposed` 转 `accepted` 的时点 | **已解决**：Owner / Human 于 2026-12-12 接受，见「接受记录」 |
| 4 | 冻结正文之外的设计文档（v3.1 详细设计、技术方案、页面/接口文档）是否同步改，以及由哪张单负责 | 可能长期存在“正文说 Connector、执行说六类”的措辞差异 |
| 5 | Connector 的健康状态词（`unknown/checking/up/degraded/down/disabled`）与运维口径放在哪里 | 留在交付通道/运维文档，不进入资产生命周期；其健康检查与运行状态仍须保留并受适用的运行时策略约束 |
| 6 | 是否需要在基线里显式写“`mcp-server` 不是资产类” | 目前只在 ADR-0014 与 M2 计划里能读到 |
| 7 | 冻结正文修改 PR 的评审人与独立 QA 由谁承担 | 接受后另定，由后续 docs-only PR 决定 |

## 后果

- **正面**：冻结正文、M2 联合门与任务映射使用同一份六类名单；不再把 Connector 当成没有实现子任务的第七类；Context 的纳入有 ADR 依据。
- **正面**：Connector 的交付通道语义（`CONNECTOR` delivery、`mcp-connectors/`、Tool connector 执行模式）被明确保留，不需要为了“移出资产类”而拆掉现有通道。
- **约束**：Connector 从独立资产类别中移除，不代表 Connector 的接入能力、运行状态、健康检查、连接授权和审计治理被移除；Connector 作为交付通道，仍须接受适用的身份认证、权限控制、运行时策略和审计约束。后续 docs-only PR 与实现侧不得以“Connector 已移出资产类”为由删除或绕过这些能力与治理。
- **负面**：接受本 ADR 只是记录了目标分类；冻结正文与执行口径在接受后仍需一次只改文档的变更才能一致，存在时间差。
- **负面**：如果只改四处冻结位置而不同步设计文档/页面，读者可能误以为 Connector 功能被删除。接受后的修改必须在正文里明确写“Connector 保留为交付通道”，不能只删词。
- **后续**：接受后另开 docs-only PR 更新冻结正文；该 PR 需带版本变更记录、保留历史可追溯。本 ADR 与那次变更都不授权代码、迁移或生产操作，也不改变 M2/M4 门状态。

## 本 ADR 不声称的事

- 不声称 `docs/architecture/` 冻结正文已修改；该修改另开 docs-only PR，并需带版本变更记录、保留历史可追溯。
- 不声称 ADR-0019 已被接受；ADR-0019 保持 `proposed`，不因本 ADR 自动接受。
- 不声称 Connector 功能已删除；它保留为交付通道，其接入能力、运行状态、健康检查、连接授权与审计治理均保留并受适用约束。
- 不声称六类资产已经完成生产化，或 M2/M4 已通过。
- 不声称生产准入。生产仍是 **NOT ADMITTED**。
