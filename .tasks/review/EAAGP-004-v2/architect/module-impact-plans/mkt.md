# 板块影响方案：MKT（Enterprise Agent Marketplace）

- 文档状态：`proposed`（T3 板块影响方案；**不构成实施授权，不修改共享契约**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待 Manager 指定（MKT 主责 Developer）
- 依据：[架构影响分析-v2.1](../../../../../docs/architecture/架构影响分析-v2.1.md)、[adr-drafts.md](../adr-drafts.md) ADR-8/9/11/12/13/14、全部 MKT 契约文件、[implementation-slices.md](../implementation-slices.md)
- 基线：EAAGP-004-v2 设计（阶段三本设计包）；现状代码**无 MKT 对象/表/API**

## 1. 受影响对象 / 契约 / API / 数据

| 项 | 影响 | 说明 |
|---|---|---|
| Listing / ListingRevision | 新增 | 受控投影；不可变 revision；来源绑定 RBR/AST/EVA；executionModes/capabilityManifest/automationSpec/riskProfile |
| UsageGrant | 新增 | 组织岗位主体、能力裁剪、数据范围、环境约束、审批绑定、撤销终止 |
| AutomationSubscription | 新增 | 触发器/模板/池/配额/输出/失败/复核；审批绑定；停用终止 |
| ExecutionPool | **归 FLT** | 标签/兼容/容量/租户/策略；AUTO 只调度 |
| DSHResource | 新增（MKT/FLT 协同） | 注册/attestation/门禁；市场可见性 |
| ReleaseManifest / SessionManifest | 新增 | 签名索引；类型化 entries；版本解析；裁剪 |
| SessionLease / ToolGrant | SessionLease **归 DELIV**（页面）/ RUN（读）；ToolGrant 归 GW | 短租约；Ready 后激活；本地 PEP 校验 |
| ReadyEvidence / ToolEvidence / TerminationEvidence | 新增 | 证据 schema 与校验 |
| 调度/复核/终止 | 新增 | Dispatcher、TriggerDispatch、ReviewTask、Compensation |
| API | 新增 | `/api/v1/market/*` 约 40+ 端点（见各契约） |
| 数据 | 新增 | `market_*` additive 表（约 20 张）；不改现有表 |
| 审批 | 依赖 SEC | 三类 kind；审批创建/payloadHash 校验缺失 |
| 身份 | 依赖 SEC | 组织岗位数据源（OQ-28） |
| 密钥 | 依赖 SEC | Manifest/Lease/ToolGrant/Ready 签名（OQ-42） |

**关键判断**：MKT 是本次变更的**主要新增板块**与"产品面"，但平台级依赖（授权对象、资源注册、Manifest、调度、Tool 模式）由跨域契约约束；MKT 不能自成一套身份/审批/资产/发布体系。

## 2. 需新增/修改的契约（proposed）

| 契约 | 内容 | 状态 |
|---|---|---|
| MKT-01 对象与数据模型 | Listing/Revision/Grant/Subscription/Session/Manifest/ToolGrant/Evidence/Review/Dispatch/Compensation/Idempotency 表（Pool/Resource→FLT、Lease→DELIV） | proposed |
| MKT-02 API 契约 | 各契约文件的 API 表（统一前缀/错误/幂等/分页/权限） | proposed |
| MKT-03 状态机 | Grant/Subscription/Session/TaskRun 关联/Review/Termination/ToolGrant（Lease→DELIV） | proposed |
| MKT-04 审批绑定 | 三类 kind、payloadHash、参数变化失效、职责分离 | proposed |
| MKT-05 读模型 | P01～P22、D01～D06 所需投影 | proposed |
| MKT-06 审计事件 | MKT 域事件类型与字段 | proposed |
| MKT-07 迁移与回滚 | additive `market_*` Migration、feature flags、历史兼容 | proposed |

> 以上为本设计包各契约的汇总，不重复内容；实施须拆分 Task Order。

## 3. 是否触发已冻结设计（C-01～C-07）返工

| 门禁 | 影响 | 结论 |
|---|---|---|
| C-01 Action 注册 | MKT 新增 ~25 个 `mkt.*`/`dsh.*` Action + 3 kind；必须在 SEC 唯一注册表注册 | **不返工**；MKT 只提案，SEC 注册 |
| C-02 Principal/Decision | MKT 的 Grant 主体（ORG_POSITION）、资源 Principal、复核/终止决策需并入统一 schema | **不返工 MKT 设计**；依赖 SEC 的 C-02 v2 扩展（**可能触发 SEC 侧扩展性返工**） |
| C-03 审批聚合/一次性消费 | 三类 kind 复用审批框架；`market-install` 退役 | **复用，不返工**；需注册新 kind/payload schema |
| C-04 ShareGrant/已部署实例 | UsageGrant 与 ShareGrant 并存；撤权覆盖运行中会话 | **需语义对齐与 H-SEC-02 扩参**（不返工） |
| C-05 幂等/canonical | 新对象幂等键（tenant+action+key）、canonical payloadHash、digest；共享向量扩展 | **不返工**；扩展向量 |
| C-06 闭包/Artifact digest | Listing/Manifest/Grant 必须引用 RBR/AST 权威 digest，不得自报 | **不返工**；消费方强约束 |
| C-07 Migration 顺序 | MKT 新 Migration 必须排入共享顺序；与 task/task_run/approvals 扩展协调 | **不返工**；Manager 更新顺序 |

**结论**：MKT **不触发已冻结设计的结构性返工**；但它是 C-01/C-02/C-03/C-04/C-05/C-07 的**新消费方/扩展触发点**。建议 Manager 对 C-01～C-07 做一次"v2 增量复核"，确认注册表/Principal/Decision/撤权参数/向量/顺序的扩展方式（不推翻既有 PASS 结论）。

## 4. 实施顺序与依赖

按 [implementation-slices.md](../implementation-slices.md)：

1. **S0 运行时基础**（TG-10/11/12/13）——MKT 交付的前置。
2. **S1 共享域**（Listing/Revision/审核/目录）——Session/Event 共享。
3. **S2 Session 授权**（Grant/组织岗位投影/资源门禁）。
4. **S3 Session 交付**（Manifest/装载/Ready/Lease）。
5. **S4 Tool 执行**（ToolGrant/本地 PEP/证据）与 **S5 Event 订阅**（Subscription/Pool）可并行（契约先行）。
6. **S6 调度执行**（Dispatcher/TaskRun/输出）。
7. **S7 高风险复核**。
8. **S8 终止安全**（安全点/partial/补偿/离线）。
9. **S9 审计/迁移/对账**。

**跨域依赖**：SEC（C-01/02/03/04/42）、FLT（OQ-29）、RUN（TaskRun 状态）、RBR/AST/EVA（digest）、DSH（V-01/V-02）、Human（OQ-28/30/32/33/34/35）。

## 5. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 平台级依赖未决（OQ-28/29/30/42）导致返工 | 契约标开放项；先用可插拔 provider/测试夹具，不冒充真实身份/资源 | 关闭对应 feature flag；回退到只读/演示态（明确标注） |
| MKT 表/API 面过大 | 按 S0～S9 切片独立 Task Order；先共享域后双线 | 按切片回退，不一次性上线 |
| 与 RUN/SEC 共享表冲突 | 用 `task_binding` 投影；跨域变更单独 ADR | 回退投影；不改共享表 |
| 能力裁剪/授权越权 | 只减不增 + PDP/PEP 双校验 + 审计 | 撤销 Grant；收紧默认最小集 |
| 调度/终止副作用 | 排队/告警/TTL；安全点/partial/补偿；不自动回滚业务写 | 停止调度/终止会话（业务补偿需人工） |
| 历史 market-install 迁移 | 只读保留、不迁移、不伪造等价物 | 保留历史视图；不做破坏性迁移 |

## 6. 待 Human/SEC 决策项

| ID | 事项 | 决策人 |
|---|---|---|
| OQ-28/29/30 | 组织岗位、资源 attestation、安全点（BLOCKER） | SEC + Human |
| OQ-31 | market-install 退役与历史迁移实现 | Manager + SEC |
| OQ-32/33/34/35 | 一期触发类型/复核/容量/裁剪粒度 | Human + Architect |
| OQ-36/37/38 | 强制清单/本地工具/参数约束 | Human + SEC |
| OQ-42/43 | 签名密钥/装载超时 | Human + SEC |
| — | MKT 是独立服务还是 `governance` 内模块；物理表前缀 | Manager + Architect |
| — | Session/Event 一期 Demo 范围与优先级 | Human + Manager |

## 7. NOT RUN

- 未修改任何生产代码/Migration/契约；未创建 `market_*` 表/API/页面。
- 未执行任何 Session/Event/Grant/Subscription 测试；未连接数据库；未在真实 DSH 上验证。
- 本板块方案依赖阶段四联合校验与 Human 批准；不是 Task Order。
