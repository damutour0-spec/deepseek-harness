# EAAGP-004-v2 Decision Log（项目级）

- 用途：记录 Human 已确认的项目级决策，供阶段三 Architect 与后续实施引用
- 权威：本文件由 Manager 维护；Product Designer 的 DRAFT 材料不构成决策
- 来源：Human 2026-11-10（阶段一 5 项）与 2026-11-11（双模式/DSH/运行时方向，经 Product Designer 转述并由 Human 确认升级为项目级）
- 状态：`CONFIRMED`=Human 已确认；`PENDING`=待确认；`SUPERSEDED`=被取代

## A. 阶段一决策（2026-11-10）

| ID | 决策 | 状态 |
|---|---|---|
| D1 | 首期上架对象 = 受控投影 Listing + ListingRevision（引用 RolePackage/Release/Evaluation，不复制资产） | CONFIRMED |
| D2 | 一期可见范围 = 单租户内部目录（跨租户二期，按 H-SEC-02：只读 + 90 天） | CONFIRMED |
| D3 | 上架审核复用 SEC 审批链（`market-listing-review`），职责分离由 SEC PEP 保证 | CONFIRMED |
| D4 | 首期 Demo = 全链路（2026-11-11 修订为 Session 线 + Event 线，见 M-01） | CONFIRMED（修订） |
| D5 | 旧设计包归档，按 EAAGP-HAS 六阶段重做 | CONFIRMED |
| **D6** | **平台级架构变更**：Session/Event/DSH/资源交付是跨全平台架构变更（新增自动化与调度、DSH 资源注册、会话资源交付、Tool Gateway 等板块）；EAAGP-004-v2 产品细节迭代**暂停**，先做 ADR + 架构蓝图 v2.1 + 技术方案 v1.2 | CONFIRMED（2026-11-11） |

## B. 产品定位与任务模式（M-01～M-08，2026-11-11）

| ID | 决策 | 状态 |
|---|---|---|
| M-01 | **Session + Event 两类任务都做**；Event 复用后台「创建 Task → 绑定 DSH → 运行」链路；Session 与原设计合并公共域、解耦授权/审批/就绪语义 | CONFIRMED |
| M-02 | 能力可在 RolePackage 声明范围内**裁剪**（Skill/Tool/上下文/数据范围，只减不增）；Session 授权主体 = **组织岗位**，长期有效（离岗/撤销失效） | CONFIRMED |
| M-03 | Session **不产生 per-user 安装**；保留池级部署/可用性证据；**只有已注册 DSH 资源**能看到企业 Agent 市场清单 | CONFIRMED |
| M-04 | Event 绑定**执行池/标签**，按舰队负载动态分配 | CONFIRMED |
| M-05 | 审批 kind 分开：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`；**`market-install` 退役** | CONFIRMED |
| M-06 | 高风险自动化 **PDP 判定 + PEP 阻断**，人工复核通过后才生效 | CONFIRMED |
| M-07 | 撤权/停用：新任务拒绝，**运行中任务立即终止**（安全点、partial 标记、已完成事实不改写） | CONFIRMED |
| M-08 | **DSH 是独立客户端**，不是管理后台内的「DSH 工作台」tab；两者只共享 API / SSO / 审批链 / 资源注册 / 审计 | CONFIRMED |

## C. 资源下发/装载（DD-24～DD-31，2026-11-11）

| ID | 决策 | 状态 |
|---|---|---|
| DD-24 | 会话默认使用 **Grant 固定版本**；客户端不能指定未发布版本；禁止 `latest` | CONFIRMED |
| DD-25 | **Tool / Policy / Runtime 缺失 fail-closed**（其余强制边界见 OQ-36） | CONFIRMED |
| DD-26 | Tool 统一 Gateway 引用，支持 **GATEWAY / LOCAL / CONNECTOR** 三种执行模式；本地工具用 ToolGrant + 本地 PEP + 签名证据 | CONFIRMED |
| DD-27 | KB/Model 统一 **secret broker + 短期 token**；Manifest 仅带引用 | CONFIRMED |
| DD-28 | Ready 必须携带**签名/可验证证据**（digest/connector/PEP/版本）；EAAGP 校验后才激活 Lease | CONFIRMED |
| DD-29 | **两级 Manifest**（ReleaseManifest 发布时签名索引 + SessionManifest 每会话裁剪/签名/Lease）；类型化交付，禁止整包 ZIP | CONFIRMED |
| DD-30 | **8 步资源交付流程**：选择 Agent → 创建 Session → 解析版本 → 解析依赖 → 权限计算 → SessionManifest → 装载 → Ready + Lease | CONFIRMED |
| DD-31 | 失败与部分装载：强制项失败不 Ready；可选降级需显式记录；禁止部分启动后补装 | PENDING（阶段三确认） |

## D. 待阶段三/后续处理

- **OQ-29** DSH 资源注册/证明机制
- **OQ-36～OQ-43** 执行细节（强制清单、本地工具范围、执行器形态、证据粒度、离线策略、签名密钥、装载超时等）
- **TG-10～TG-13** 运行时架构（版本化 preset、会话 overlay、Skill 内容解析、Tool 实现归属）
- **Event 线原型**与 **P15～P22 后台高保真**

## E. 已同步的 BRB 冲突修正（2026-11-11）

| BRB 位置 | 原措辞 | 修正后 |
|---|---|---|
| §7 业务规则 6 | 撤权只影响后续，不改写历史 | 撤权/停用：后续拒绝 + **运行中任务立即终止**（安全点、partial）；已完成事实不改写 |
| §6 第 6 步 | `kind=market-install` | `market-agent-grant`（Session）/ `market-automation-subscribe`（Event）；`market-install` 退役 |
| §6 + §9 | 10 步单链路 Demo | 拆为 **Session 线 + Event 线**（共享上架/审核） |

## F. DRAFT 材料处置（Manager 决定）

**保留为阶段三输入，不回滚、不视为已完成。** 具体：

- `product-mode-integration.md`、`session-resource-delivery.md`：保留为**架构输入**（阶段三 Architect 细化）。
- 增量文档（product-brief/business-flow/functional-spec/IA/design-handoff/wireframe/interaction-spec/ui-state-matrix/traceability）：保留为**DRAFT 增量**，标注「PD 提议、待确认、阶段三输入」。
- 原型（`prototype/index.html` + `prototype/dsh-client.html`）：保留为**演示原型**，不宣称已实现真实后端/权限/并发。
- 所有材料**未冻结设计基线**；实施须另建 Task Order 并经 Human 批准。

## G. ADR 审批记录（2026-11-11）

**Human 已查阅并全部批准 ADR-8～14**，已写入 `docs/adr/0006~0012`（状态 `accepted`），架构蓝图递增至 **v2.1**，技术方案递增至 **v1.2**。

| 平台 ADR | 文件 | 状态 |
|---|---|---|
| ADR-8 | `docs/adr/0006-session-event-dual-mode.md` | accepted |
| ADR-9 | `docs/adr/0007-automation-scheduling-module.md` | accepted |
| ADR-10 | `docs/adr/0008-dsh-resource-registration.md` | accepted |
| ADR-11 | `docs/adr/0009-session-resource-delivery.md` | accepted |
| ADR-12 | `docs/adr/0010-tool-gateway-toolgrant.md` | accepted |
| ADR-13 | `docs/adr/0011-market-install-retirement.md` | accepted |
| ADR-14 | `docs/adr/0012-immediate-termination.md` | accepted |

- 签批记录：[adr-approval-checklist.md](./adr-approval-checklist.md)
- 关联待决：OQ-28/29/30/31/32/33/34/37/38/42/43；C-01~C-07 增量复核（待 Human 立项）。
- 实施须另建 Task Order 并经 Human 批准；本轮仅完成 ADR/蓝图/技术方案，未启动编码。

## H. C-01～C-07 增量复核（2026-11-11）

Human 已批准 3 项：

| # | 事项 | 决策 |
|---|---|---|
| 1 | C-02 是否算返工 | **A：新增 schemaVersion（向后兼容，不算返工）** |
| 2 | C-04 补参 | **按 M-07：立即终止 + 安全点 + partial；覆盖「运行中会话 / DSH 资源」撤权** |
| 3 | C-01 新增 Action | **新增 `mkt.*` / `dsh.*` 注册** |

- **结论**：0 项结构性返工；5 类增量扩展（C-01/02/03/05/06/07 中 C-02 最需评估、C-04 已补参）。
- **执行**：`T4-CGATE`（SEC 板块）登记注册表/schema/向量/顺序，经 `cross-domain-joint-review-check.py` 机读检查；全部关闭前 W00 不退出。
- 详细见 [C-01~C-07 增量复核](./C-01-C-07-incremental-review.md)。

## I. T4 Task Order 审批（2026-11-11）

| 项 | 决策 |
|---|---|
| T4-CGATE / T4-SEC / T4-FLT / T4-RUN / T4-MKT / T4-AUTO / T4-DELIV / T4-GW / T4-ASSET | ✅ **全部批准** |
| T4-UI | ⛔ **取消独立任务**；UI/UX 由各模块的 Product Designer Agent 在对应模块 Task Order 内交付 |

- 正文：[T4-task-orders.md](./T4-task-orders.md)
- 下一步：拆分为 `.tasks/approved/<Task-ID>/task-order.md`（已完成）；实施前仍需关闭 OQ-28/29/30/31/32/33/34/37/38/42/43 与 C-04 补参。

## J. OQ 闭环（2026-11-11）

- **A 类 Manager 关闭（9 项）**：OQ-31/32/34/35/36/39/40/41/43（设计层）。
- **B 类 Human 批准（7 项，全按推荐）**：OQ-28/29/30/33/37/38/42。
- **C 类待 SEC/Architect**：OQ-29/42 实现细节。

> 详细见 [OQ 闭环与并行任务安排](./OQ-closure-and-parallel-plan.md)。结论：主要 OQ 已关闭，可启动 T4-ASSET + T4-CGATE 的 Assignment 登记。

## K. FLT 五项定位（FLT-D1～FLT-D5，2026-11-12）

- **来源**：`OQ-closure-and-parallel-plan.md` §7 / §7.1（Manager 确认）。
- **编号说明**：原 D1～D5 与阶段一 D1～D5 撞号，重编号为 **FLT-D1～FLT-D5**。

| ID | 决策 | 状态 |
|---|---|---|
| FLT-D1 | ExecutionPool 归 FLT；AUTO 只调度；池表归 FLT | CONFIRMED |
| FLT-D2 | P17/P21 双入口同页 | CONFIRMED |
| FLT-D3 | 配置=平台运维；调度=AUTO 值班 | CONFIRMED |
| FLT-D4 | 既有 Node/Assignment/TaskRun 页只扩展入口/深链，复用不重绘 | CONFIRMED |
| FLT-D5 | 池↔资源动态派生不物化；容量按资源全局并发；跨池不可相加 | CONFIRMED |

- **冲突核对**：ADR-9（accepted）把 ExecutionPool 列入 AUTO、架构包 §5.1 归 MKT、切片 S5 含 `market_pool`，与 FLT-D1 冲突（**真实成立，非 PD 冒用**）；技术方案 §8 为唯一权威。
- 详细：[FLT-D1-D5-decision.md](./pd-flt/FLT-D1-D5-decision.md)。
- **A7（补，2026-11-12）**：`execution_pool` 定义/配置归 **FLT**；**`market_pool_member` 不建**（成员动态派生，FLT-D5/EP-INV-08）；AUTO 只调度、MKT 只引用 `poolId`。

## L. 节点执行模型与一期复核范围（H-12 / H-13，2026-11-12）

- **来源**：Human 确认最小改动方案；详见 [h12-h13-execution-and-review-gate.md](./decisions/h12-h13-execution-and-review-gate.md)。

| ID | 决策 | 状态 |
|---|---|---|
| **H-12** | 每个 TaskRun 一个**独立 DSH 进程**；取消按 **SP1→SP2→SP3** 升级；**ACP 为备选，一期不采用** | CONFIRMED |
| **H-13** | 一期复核**只做结果投递闸门**（沿用 C2）；工具调用前复核放**二期**，先实测会话续接；不做运行中长时间挂起等人工 | CONFIRMED |

> 实施前置：2 人日四项实测（T-1~T-4）；不过关按 H-12 切换条件评估 ACP（+5~8 人日）。文档返工 ≤1.5~2 人日只在终止/复核契约补「DSH 机制映射」。
