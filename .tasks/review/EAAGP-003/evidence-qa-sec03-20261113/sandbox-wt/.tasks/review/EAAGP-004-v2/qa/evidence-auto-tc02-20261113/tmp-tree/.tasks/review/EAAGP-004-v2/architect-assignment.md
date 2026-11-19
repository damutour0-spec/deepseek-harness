# EAAGP-004-v2 阶段三 Architect 分工卡（Manager 下发）

- 日期：2026-11-11
- 主责：Architect Agent（待 Human 指定）
- 流程负责人：Manager Agent
- 依据：[EAAGP-HAS 设计协作规范](../../../docs/collaboration/06-DESIGN-COLLABORATION.md) §4 阶段三
- 输入：[Decision Log](./decision-log.md)、[product-mode-integration](./product-mode-integration.md)、[session-resource-delivery](./session-resource-delivery.md)、[design-handoff](./design-handoff.md)、[BRB](./business-requirement-brief.md)（已更新 3 处冲突）

## 1. 任务目标

把 Human 已确认的两类任务模式（Session / Event）与资源下发/装载模型，转化为可实施、可评审的技术架构与 API/数据契约。

## 2. 必须产出（技术架构）

1. **UsageGrant**：数据模型、状态机（ACTIVE/REVOKED/EXPIRED）、主体（组织岗位）、能力裁剪子集、数据范围、执行环境约束、API。
2. **AutomationSubscription**：触发器（SCHEDULE/API/MONITOR_EVENT/DATA_ARRIVAL）、任务模板、执行池/标签、调度/配额、输出、失败策略、复核策略、API。
3. **ReleaseManifest + SessionManifest**：类型化资源条目、签名与验签、digest、Lease/nonce/TTL、mandatory/optional 标记、schema。
4. **ExecutionPool 与 DSH 资源注册/门禁**：池/标签、容量/负载、资源 attestation（mTLS/节点身份/设备合规/租户绑定）、未注册资源错误表现。
5. **Tool 三模式**：GATEWAY / LOCAL / CONNECTOR；ToolGrant（短 TTL、绑定 session/resource/schema）、本地 PEP、签名证据。
6. **Ready 证据 schema 与校验**：digest/connector/PEP/版本/runtime config 回执。
7. **调度与容量**：按负载分配、排队/拒绝/扩容策略、告警。
8. **立即终止**：安全点定义、partial 标记、外部副作用补偿、离线 fail-closed。
9. **版本化 preset / 会话 overlay**（TG-10/TG-11）。
10. **Skill 内容解析**（TG-12）与 **Tool 实现归属**（TG-13）。
11. **跨域对接与 ADR**：与 AST/RBR/SEC/FLT 的契约对接；ADR 默认 `proposed`，由 Manager 统一编号、Human 审批。

## 3. 必须解决的技术缺口（来自 PD 分析，已归档）

| ID | 缺口 |
|---|---|
| TG-10 | 版本化 preset（当前 `preset-${roleId}` 可能被覆盖） |
| TG-11 | 会话级 overlay（skill-registry/permission-pep 的 session-scoped 配置） |
| TG-12 | Skill 内容解析与 Release digest 绑定 |
| TG-13 | Tool 实现归属（DSH base / MCP connector / 打包 MCP Server） |

## 4. 关键输入资料

- **Human 已确认口径**：[decision-log.md](./decision-log.md) A~C 节。
- **双模式定位**：[product-mode-integration.md](./product-mode-integration.md)。
- **类型化交付/加载**：[session-resource-delivery.md](./session-resource-delivery.md)。
- **页面/读模型/API 建议**：[design-handoff.md](./design-handoff.md)。
- **需求与修正**：[business-requirement-brief.md](./business-requirement-brief.md)（§7 rule 6 已改、§6 审批 kind 已改、§6 已标注双线）。

## 5. 边界

- 只做技术架构与契约设计；不修改生产代码、Migration、SEC 注册表、上游共享契约。
- ADR/契约默认 `proposed`，不自行标记 `accepted`。
- 不启动编码；实施须另建 Task Order 并经 Human 批准。
- 与 Product Designer 的产品方案联合校验（阶段四）由 Manager 组织。

## 6. 退出条件

1. 上述 11 项产出齐全且可评审。
2. TG-10～TG-13 关闭或明确 `BLOCKED`。
3. 与 Manager 完成产品—技术联合校验（阶段四）准备。
4. 不自行宣称设计基线通过或实施授权。

## 7. 平台级扩展（Human 2026-11-11 确认，追加）

> Human 已确认：本变更是**平台级架构变更**，EAAGP-004-v2 产品细节迭代暂停，先做 ADR 与架构蓝图/技术方案调整。

### 7.1 新增 ADR 草案（写入 `architect/adr-drafts.md`，全部 `proposed`）

| ADR | 决策 |
|---|---|
| ADR-8 | Session/Event 双模式与 UsageGrant/AutomationSubscription |
| ADR-9 | 自动化与调度板块（触发器/池/调度/配额/复核/停用） |
| ADR-10 | DSH 资源注册与 attestation 门禁 |
| ADR-11 | 会话资源交付（ReleaseManifest + SessionManifest + Lease） |
| ADR-12 | Tool Gateway / ToolGrant / 本地执行 |
| ADR-13 | market-install 退役与历史迁移 |
| ADR-14 | 立即终止安全点与离线 fail-closed |

### 7.2 架构蓝图 v2.1 增补建议（写入 `architect/blueprint-v2.1-changes.md`）

- §7.4「任务下发」升格为**自动化与调度板块**（订阅/池/调度/配额/复核/停用）。
- §9 新增授权对象：UsageGrant、AutomationSubscription、能力裁剪、组织岗位、数据范围、环境约束。
- §6 资产模型新增 Listing/ListingRevision。
- §12 技术选型补充 Tool Gateway、调度器、两级 Manifest。
- **不直接改基线**；只出增补提案，由 Manager 组织 ADR 审批与版本递增。

### 7.3 技术方案 v1.2 增补建议（写入 `architect/tech-solution-v1.2-changes.md`）

- 新增章节：自动化与调度、资源注册/交付、授权对象、Tool Gateway。
- 数据模型新增表：`listing`、`listing_revision`、`usage_grant`、`automation_subscription`、`execution_pool`、`resource_attestation`、`session_manifest`、`lease`、`tool_grant`。
- API 新增与页面（P15~P22）对齐。

### 7.4 各板块影响方案（写入 `architect/module-impact-plans/`）

对 **AST、RBR、SEC、FLT、RUN、EVA、UI、MKT、Runtime/DSH** 逐板块给出：

1. 受影响对象/契约/API/数据；
2. 需新增或修改的契约（`proposed`）；
3. 是否触发已冻结设计（如 EAAGP-001/002/003 的 C-01~C-07）返工；
4. 实施顺序与依赖；
5. 风险与回滚；
6. 待 Human/SEC 决策项。

### 7.5 任务重排

按 [架构影响分析](../../../docs/architecture/架构影响分析-v2.1.md) T0~T5 执行：T0 影响分析（已完成）→ T1 ADR + 蓝图 v2.1 → T2 技术方案 v1.2 → T3 板块影响方案 → T4 分板块 Task Order（Manager）→ T5 实施（另建 Task Order + Human 批准）。

### 7.6 边界不变

- 仍只写 `.tasks/review/EAAGP-004-v2/architect/`；不改生产代码、Migration、SEC 注册表、`docs/adr`、`docs/architecture` 基线、PD 文件。
- 蓝图/技术方案只出**增补提案**，不直接改锁定基线。
- ADR 全部 `proposed`；不写「Human 已确认」；不 commit/push。
