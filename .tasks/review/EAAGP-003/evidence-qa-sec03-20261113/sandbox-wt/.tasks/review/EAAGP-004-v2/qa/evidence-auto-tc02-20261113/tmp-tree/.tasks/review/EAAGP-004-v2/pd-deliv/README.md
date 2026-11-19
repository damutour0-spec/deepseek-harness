# DELIV 模块 · 会话资源交付 UI/UX 设计包（EAAGP-004-v2）

- 文档状态：**DRAFT（Product Designer 交付，待 Human 评审与冻结）**
- Task Order：T4-DELIV（[task-order](../../../approved/T4-DELIV/task-order.md)，Human 2026-11-11 批准）
- 设计级别：D3（会话资源交付属跨模块契约：Manifest / Lease / Ready 证据）
- 主责：Product Designer Agent（DELIV 模块）
- 上游依据：
  - [Resource Manifest 契约（proposed）](../architect/resource-manifest-contract.md)
  - [Ready 证据 Schema 与校验契约（proposed）](../architect/ready-evidence-schema.md)
  - [Session 资源下发与装载](../session-resource-delivery.md)、[Decision Log](../decision-log.md)（DD-24～DD-31、M-07）
  - [详细方案设计 v3.2 §3.11 / §5.7 / §6.7 / §9.6](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)
  - [设计协作规范](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md)、[文档体系与变更管理](../../../../docs/架构文档体系与变更管理.md)
- 效力声明：
  - 本包是**产品/UI 设计材料**，不是技术契约、不是实现授权、不修改生产代码。
  - 本包**未获 Human 确认、未冻结设计基线**；不得据此进入开发。
  - 页面内的签名、digest、Ready 证据、Lease 均为**演示数据**；原型不执行真实密码学运算、不连接后端。
  - 未执行/未验证项统一标注 `NOT RUN`（见 [screenshot-evidence](./screenshot-evidence.md) §5）。

## 1. 交付清单

| # | 交付物 | 文件 | 说明 |
|---|---|---|---|
| 1 | 页面清单 / 信息架构（IA） | [page-inventory-ia.md](./page-inventory-ia.md) | 13 页（DSH 9 + 治理控制台 4）、入口、路由、权限、导航关系 |
| 2 | Wireframe | [wireframe.md](./wireframe.md) | 每页结构线框 + 状态线框 + 评审要点 |
| 3 | 高保真 UI（截图） | [high-fidelity-ui.md](./high-fidelity-ui.md) | 15 张 1440×900 实机渲染截图 + 设计语言/组件规范 |
| 4 | 可交互原型（单文件 HTML） | [prototype/deliv-prototype.html](./prototype/deliv-prototype.html) | 零依赖、无网络请求、双产品面（DSH 客户端 + 治理控制台） |
| 5 | 交互规格 | [interaction-spec.md](./interaction-spec.md) | 操作路径、状态变化、失败/重试/终止/离线恢复 |
| 6 | UI 状态矩阵 | [ui-state-matrix.md](./ui-state-matrix.md) | 页面 × 状态总矩阵 + 装载/Lease 状态机 + 复现清单 |
| 7 | Design Handoff | [design-handoff.md](./design-handoff.md) | 页面 → 读模型 → API/Action → 权限/幂等/审计；字段来源 |
| 8 | 设计决策记录（提议） | [design-decisions.md](./design-decisions.md) | PD 设计取舍；**非 Human 决策** |
| 9 | 开放问题 | [open-questions.md](./open-questions.md) | DD-31、OQ 口径冲突、契约缺口、待 Architect/SEC 回填 |
| 10 | 追溯矩阵 | [traceability.md](./traceability.md) | DD/ADR/Invariant → 页面 → 状态 → 截图 |
| 11 | 截图证据 | [screenshot-evidence.md](./screenshot-evidence.md) | 命令、视口、sha256、生成时间、自检 DOM、NOT RUN |
| 12 | 截图渲染脚本 | [prototype/render-screenshots.ps1](./prototype/render-screenshots.ps1) | Edge headless 重渲染脚本（评审复现用） |
| 13 | 页面资产 | [assets/](./assets/) | 15 张 PNG（1440×900） |
| 14 | 机读证据 | [evidence/](./evidence/) | `screenshot-hashes.json`、`selftest-dom.html` |

## 2. 页面与截图数量

- 页面：**13**（DSH 客户端 **9**：DLV-01～DLV-09；治理控制台 **4**：DLV-C01～DLV-C04）。
- 状态变体页：DLV-05b（Ready 证据被拒绝）与 DLV-04 双策略（DD-31 允许/不允许）在原型内可切换，不另计页面。
- 截图：**15**（14 页/状态 + 1 张自检；含 DLV-05b）。全部 1440×900，来自可运行原型实机渲染。
- 原型自检：**21 / 21 PASS**（原型逻辑检查，不是后端/验收证据）。

## 3. 设计范围（与 T4-DELIV 对齐）

| 范围项 | 落点页面 |
|---|---|
| 会话装载清单（类型化 entries、delivery 通道、逐项状态） | DLV-02 |
| 强制 / 可选资源（按 `entry.mandatory` 渲染，不硬编码） | DLV-02、DLV-03、DLV-04 |
| 装载失败 / 降级（fail-closed、DEGRADED、degraded[]） | DLV-03、DLV-04 |
| Ready 证据（签名、绑定、逐项回执、EAAGP 校验） | DLV-05、DLV-05b、DLV-C01 |
| Lease 状态（ISSUED/ACTIVE/续租/REVOKED/EXPIRED/OFFLINE_HALTED） | DLV-06、DLV-08、DLV-C04 |
| DSH 会话页（固定版本 / 工具子集 / 数据范围 / 终止） | DLV-06、DLV-07 |
| Manifest 被取代 / 资源资格失败（拒绝继续装载） | DLV-09 |
| 证据链与失败诊断（管理端只读） | DLV-C01～DLV-C04 |

**明确不在本包范围**（由其他模块设计包或后续任务覆盖，本包只标出衔接点）：

- MKT：企业 Agent 市场、我的岗位、授权申请/审批（入口与授权结果以 MKT 设计为准）。
- SEC：审批中心、注册表、审计导出授权。
- FLT/RUN：资源注册与 attestation 办理、执行池、工具注册表、ToolGrant 明细（DELIV 只展示工具子集与 Grant 状态引用）。
- GW：ToolGrant 生命周期与参数约束编辑（DELIV 仅展示与调用门禁状态）。
- 宿主 DSH 的会话列表 / 设置等通用页面（只作为外壳被复用）。

## 4. 关键设计结论（供评审，非决策）

1. **双产品面**：DSH 是独立客户端（M-08），治理控制台是另一产品面；二者共享 API/SSO/审计，不共享 UI 壳。
2. **fail-closed 可视化**：强制项失败页不出现“降级启动/跳过”入口；主按钮只有“重试失败项 / 重新获取 Manifest / 放弃会话”。
3. **Ready 是证据不是信任**：Ready 页以“绑定 → 逐项回执 → 签名信封 → EAAGP 校验清单”四段呈现，结论由校验推导，不由界面宣称。
4. **版本固定**：会话页显示 `resolvedVersion.reason`（如 `GRANT_PINNED`），界面不提供版本选择/切换入口，无 `latest`。
5. **强制/可选数据驱动**：UI 按 `entry.mandatory` 渲染；DD-25 只明确 Tool/Policy/Runtime 强制，其余边界仍待确认（见开放问题）。
6. **降级显式**：可选失败必须进入 `degraded[]` 并展示影响；DD-31 未决前，DLV-04 提供两种策略演示，不预设结论。
7. **终止与离线分离**：撤权/停用/人工 → TERMINATED(partial)；租约到期且无法续租 → OFFLINE_HALTED（恢复后补记终止）。
8. **管理端只读**：证据查询/诊断/Lease 监控不提供“强制 Ready、跳过验签、手工激活 Lease”。

## 5. Human 评审点（对应协作规范阶段二）

| 评审点 | 本包材料 |
|---|---|
| 一、页面结构 | [page-inventory-ia](./page-inventory-ia.md) §2–§4、[wireframe](./wireframe.md) |
| 二、高保真界面 | [high-fidelity-ui](./high-fidelity-ui.md) §2（15 张截图） |
| 三、交互流程 | [interaction-spec](./interaction-spec.md)、[ui-state-matrix](./ui-state-matrix.md)、可交互原型 |

> Human 三个评审点**尚未确认**。本包不包含任何“Human 已确认/已冻结”的表述。

## 6. 证据边界

| 已执行 | 未执行（NOT RUN） |
|---|---|
| 原型逻辑自检 21/21（状态规则、fail-closed、证据绑定拒绝、终止/离线） | 真实 Ed25519 签名/验签 |
| Edge headless 实机渲染 15 张 1440×900 截图 + sha256 | 真实 DSH 装载与 Ready 证据回传 |
| 文档与原型页面/状态/URL 交叉核对 | 后端 API/数据库联调、并发/性能压测 |
| 链接相对路径检查 | 真实 Human 评审与设计基线冻结 |

详细见 [screenshot-evidence](./screenshot-evidence.md) §4–§5。

## 7. 下一步

1. Manager 组织 Human 评审点一/二/三（重点：DLV-03/04/05/06/09）。
2. 与 Architect 做产品—技术联合校验：回填 [design-handoff](./design-handoff.md) §7 的 API/字段缺口。
3. Human 就 DD-31、强制/可选最终清单、OQ-36 编号冲突给出结论（见 [open-questions](./open-questions.md)）。
4. 冻结设计基线后，由 Manager 拆解 T4-DELIV 开发任务；本包不自行启动实现。
