# 架构蓝图 v2.0 → v2.1 增补提案

- 文档状态：`proposed`（T1 增补提案；**不直接修改 `docs/architecture/架构蓝图.md` 锁定基线**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；审批：Human（平台级架构变更，见 [架构影响分析-v2.1](../../../../docs/architecture/架构影响分析-v2.1.md) 已 CONFIRMED）
- 依据：[架构蓝图 v2.0（锁定）](../../../../docs/architecture/架构蓝图.md)、[技术方案 v1.1](../../../../docs/architecture/技术方案.md)、[Decision Log](../decision-log.md)、[adr-drafts.md](./adr-drafts.md) ADR-8～14
- 效力：本文只提出**增补建议**。蓝图 v2.0 基线锁定规则不变：任何变更须走 ADR 流程并递增版本，禁止直接改基线；版本递增与基线替换由 Manager/Human 组织。

## 1. 变更总览

| 蓝图位置 | 变更类型 | 增补内容 | 对应 ADR |
|---|---|---|---|
| §6 资产模型与注册规范 | 扩展 | 新增 `Listing` / `ListingRevision`（受控投影，不复制资产）；类型化资源交付（ReleaseManifest） | ADR-8、ADR-11 |
| §7.4 任务下发 | **升格** | 升格为独立板块「自动化与调度」：订阅/触发器/执行池/调度/配额/输出/失败/复核/停用 | ADR-9 |
| §7 舰队运行管理 | 扩展 | 新增 §7.7「DSH 资源注册与 attestation 门禁」 | ADR-10 |
| §8.1 工具边界 | 扩展 | 新增 §8.4「Tool Gateway / 三执行模式 / ToolGrant / 本地 PEP」 | ADR-12 |
| §9 权限与治理 | 扩展 | 新增 §9.6「使用权授权对象」：UsageGrant、AutomationSubscription、能力裁剪、组织岗位、数据范围、环境约束 | ADR-8、ADR-13、ADR-14 |
| §12 技术栈决策 | 补充 | Tool Gateway、调度器、两级 Manifest 与签名/信任库、资源 attestation、外部队列/调度形态 | ADR-9～12 |
| §13 演进路线 | 调整建议 | P1–P6 增加 Session/Event 线、资源门禁、Tool Gateway 的落点 | 全部 |
| §14 风险与 ADR | 追加 | ADR-8～14（proposed） | 全部 |

**不改变**：D1–D8 决策基线与四条铁律（PEP/PDP 分离、资产中心化、实例即租户、质量门禁）。v2.1 是在其上的**扩展**，不是替代。

## 2. §6 资产模型增补：Listing / ListingRevision

### 2.1 现状问题

蓝图 §6.1 资产八类（Tool/Skill/Ontology/Knowledge/Preset/AgentTemplate/Agent/DataProduct）**没有"市场条目"**；§6.2 统一注册骨架面向资产本身，无法表达"面向使用方的展示元数据 + 上架生命周期 + 审核"。

### 2.2 建议增补文本（proposed，建议新增 §6.5）

> **6.5 Listing = 受控投影（不复制资产）**
>
> - `Listing`：市场条目逻辑身份，引用 `RolePackage`/`PackageRelease`/`EvaluationRun` 的 id 与 digest；持有展示元数据、可见范围、执行模式（SESSION/EVENT/BOTH）、风险声明、生命周期。
> - `ListingRevision`：**不可变**展示版本；发布后修改内容产生新 Revision；历史事实不原地改写。
> - `effectiveCapabilityManifest`：该 Revision 可提供的 Skill/Tool/Context/DataScope 最大集合，来自 RolePackage，只读、不可扩大。
> - `runtimeRequirements` / `automationSpec` / `riskProfile`：运行时要求、Event 自动化声明、风险分级（供 PDP/复核）。
> - **权威仍在 AST/RBR**：Listing 只存引用与展示，不复制资产、不复制秘密、不成为第二套发布体系。
> - 命名空间：`listing.<domain>.<name>`；与资产 id 不混用。

### 2.3 影响

- 资产仓库不新增"资产种类"，而是新增"投影对象"；避免与 §6.2 统一骨架冲突。
- 需要 AST/RBR 提供 `packageDigest/releaseDigest/evaluationDigest` 稳定引用（与 C-06 衔接）。
- 展示元数据与 UI 读模型对齐（P01/P02/P05）。

## 3. §7.4 升格：自动化与调度板块

### 3.1 现状问题

> 原文 §7.4 只有三行：事件触发（MQTT/OPC-UA/webhook→建会话）、定时触发（dsh-schedule）、主动驱动（dsh-sdk/acp 下发任务）。

缺少：订阅生命周期、触发器配置与去重、执行池/标签、负载调度、容量、配额、输出、失败/重试/死信、高风险复核、停用/终止。**这是平台级缺口，不是 MKT 单板块功能。**

### 3.2 建议增补文本（proposed，升格为 §7.4「自动化与调度」板块，保留原三行作为"触发源"子节）

> **7.4 自动化与调度（新板块）**
>
> - **7.4.1 AutomationSubscription**：业务负责人申请"触发器 + 任务模板 + 执行池/标签 + 调度/配额 + 输出 + 失败/复核策略"；审批 kind `market-automation-subscribe`；参数变化重新审批；生命周期 DRAFT/PENDING_APPROVAL/ACTIVE/PAUSED/STOPPED/EXPIRED。
> - **7.4.2 触发源**：保留事件/定时/主动三类；新增 `SCHEDULE`/`API` 为一期，`MONITOR_EVENT`/`DATA_ARRIVAL` 为二期扩展点；每次触发生成 `dispatchKey` 幂等去重，保证"至少一次投递、至多一次建 Task"。
> - **7.4.3 ExecutionPool**：池 = 标签 + 兼容矩阵 + 容量 + 租户范围 + 调度策略；执行池不绑定单客户端（与 ADR-0005 Assignment 协同：Assignment 仍是接单/发布最小单元）。
> - **7.4.4 调度**：候选过滤（注册/合规/兼容/Assignment ready/容量）→ `LOAD_AWARE` 评分（负载/队列/亲和/老化/失败惩罚）→ 创建 Task/TaskRun（DISPATCHING）→ 节点轮询执行；调度决策留证 `dispatchDecision`。
> - **7.4.5 容量与配额**：池容量/资源槽位/订阅配额/租户公平；无容量排队 + 告警 + 队列 TTL 拒绝（**不静默丢弃**）；一期不自动扩缩容。
> - **7.4.6 输出与失败**：输出目标（Artifact/Webhook/KB/复核队列）；重试/死信/告警；partial 不作为正常输出。
> - **7.4.7 高风险复核**：PDP 判定 → `AWAITING_REVIEW` → PEP 阻断下游副作用 → 复核通过才生效；驳回可转会话。
> - **7.4.8 停用与终止**：停用/到期/撤销 → 新任务拒绝 + 运行中立即终止（安全点/partial，见 ADR-14）。

### 3.3 影响

- 新增平台板块与治理模块；§7 的"实例即租户"仍成立，但池按标签跨实例。
- 需要 RUN 域 Task/TaskRun 扩展（`mode`、`subscription_id`、`AWAITING_REVIEW`、`TERMINATION_*`）——跨域 ADR/Task Order。
- 蓝图 §13 演进路线需把自动化与调度提前到 P2/P3 之间（建议，待 Human 定优先级）。

## 4. §7 扩展：DSH 资源注册与 attestation 门禁（建议新增 §7.7）

### 4.1 现状问题

§7.1 只有 instance 心跳/注册/注销三条消息；§9 身份是"人"（企业微信），**没有"DSH 客户端资源"这一身份**；M-03 要求只有已注册资源可见市场。

### 4.2 建议增补文本

> **7.7 DSH 资源注册与 attestation（新增）**
>
> - `DSHResource`：市场与执行视角的资源身份（tenant + node + runtime instance + 标签 + 运行时能力 + 容量）；与 `instance`（舰队运行健康）区分：registered ≠ ready ≠ 可接单。
> - 注册：一次性 enrollment token → mTLS 证书 + 节点 Ed25519 身份密钥挑战响应 + tenant 绑定；设备合规声明作为附加证据（informational，是否硬门禁由 SEC 决定）。
> - 周期复证（TTL）、暂停/吊销、证书/密钥轮换；吊销级联 SessionLease/ToolGrant 失效。
> - 门禁：只有 REGISTERED + attested + tenant 匹配的资源可访问企业 Agent 市场；未注册资源列表返回空、动作 403，不泄露目录（PR-28）。
> - 注册与证明事件、拒绝访问事件全部审计。

### 4.3 影响

- 扩展 §7.1 三条最小消息（增加资源注册/复证/容量上报）。
- 与 §9 授权对象衔接：资源身份是"执行环境约束"的载体。
- 与 ADR-0005 不冲突：Assignment 仍是发布/接单最小权威单元，DSHResource 是市场/门禁/池成员视角。

## 5. §9 扩展：使用权授权对象（建议新增 §9.6）

### 5.1 现状问题

§9.2 四层权限模型是"人 → 角色 → 资源/动作/数据范围"，§9.3 下发链路是 preset/policy。**没有"授权对象（Grant）"**：无法表达"某组织岗位在长期内可使用某岗位版本的某能力子集"，也无法表达"自动化订阅权"。

### 5.2 建议增补文本

> **9.6 使用权授权对象（新增）**
>
> - **UsageGrant（会话使用权）**：主体 = **组织岗位集合**（人员通过岗位归属继承，离岗失效）；对象 = ListingRevision 固定的 RolePackage/Release/digest；能力 = RolePackage 声明范围内的**只减不增**裁剪（Skill/Tool/Context/DataScope）；环境约束 = 租户/fleetTags/已注册资源要求；有效期 = 长期 + 撤销/到期；审批 kind `market-agent-grant`。
> - **AutomationSubscription（自动化订阅权）**：主体 = 业务负责人/部门；对象 = 固定版本；运行时 = 执行池/标签 + 调度/配额；输出/失败/复核策略；审批 kind `market-automation-subscribe`；停用即终止。
> - **授权链**：企业身份（岗位归属）→ Grant/Subscription → SessionManifest（每次会话裁剪）→ ToolGrant（每次工具短租约）→ 本地 PEP/Gateway PEP 执行。
> - **判定顺序**：身份 → 租户 → 资源注册/合规 → Grant/订阅 ACTIVE → 固定版本 → 能力子集 → 数据范围 → 执行模式 → PDP 风险/复核 → 配额/终止；**默认拒绝**。
> - **撤销语义**：撤权/停用 = 新动作拒绝 + 运行中立即终止（安全点、partial、已完成事实不改写）。
> - **与现有 RBAC/ABAC 的关系**：RBAC/ABAC 仍是"谁能申请/审批/管理"的治理权限；Grant/Subscription 是"被授权的使用范围"；二者取交集，不能互相替代。

### 5.3 影响

- §9.2 四层不变，新增"第 4.5 层：使用权授权对象"。
- 需要扩展 Principal（组织岗位）与 Decision（grant/revoke/terminate/review）schema → 影响 **C-02** 跨域契约（见 [module-impact-plans/sec.md](./module-impact-plans/sec.md)）。
- H-SEC-02 参数（共享范围/期限/敏感原文/已部署实例撤权）需扩展覆盖"运行中会话" → 影响 **C-04**。

## 6. §8.1 扩展：Tool Gateway / ToolGrant / 本地执行（建议新增 §8.4）

> **8.4 Tool Gateway 与执行模式（新增）**
>
> - 三执行模式：`GATEWAY`（SaaS/远程 MCP/敏感出口）、`LOCAL`（DSH 内建/本地执行器）、`CONNECTOR`（企业 on-prem MCP Server）。
> - ToolRegistry 固化 `executionMode + executorRef + schemaDigest + paramConstraints + riskClass + compensation + offlinePolicy`；一个工具版本一个模式，不可运行期切换。
> - `ToolGrant`：短 TTL、绑定 session/resource/tool/schema、签名、jti、次数上限；本地 PEP 不可绕过；执行证据签名回传。
> - 高风险工具受管设备/专用 worker + 逐次审批；离线高风险 FORBIDDEN。
> - **打包 MCP Server 不在 DSH 进程内运行**（connector 宿主侧），保持"纯插件不 fork DSH"（D3）。

## 7. §12 技术栈增补

| 组件 | 建议增补 | 理由 |
|---|---|---|
| Tool Gateway | EAAGP 控制面新增 Gateway 模块（外部 API/MCP 出口、PDP/PEP、DLP/限流） | DD-26；与现有 `gateway_rule` 衔接 |
| 调度器 | 治理面内置 Dispatcher（DB 队列 + `SKIP LOCKED`/advisory lock），复用现有 PG/NATS | M-04；不引入新编排基础设施 |
| 两级 Manifest | ReleaseManifest（发布签名）+ SessionManifest（会话签名），Ed25519 + canonical JSON；信任库带外分发 | DD-29；复用现有 Release 签名体系 |
| 签名/密钥 | 按 purpose 隔离（release/manifest/lease/tool-grant/ready），keyId 轮换与重叠窗口 | DD-28；OQ-42 |
| 资源 attestation | mTLS 证书 + 节点身份密钥 + tenant 绑定；设备合规声明附加 | OQ-29 |
| 队列/事件 | 继续 NATS JetStream；调度队列落 PG（与 Outbox 同事务） | 现状 `nats.ts`/`outbox.ts` 已存在 |

> 技术栈**不引入**新语言/新数据库/新编排平台；均为现有 TS/PG/NATS 体系内扩展。

## 8. §13 演进路线调整建议

| 阶段 | 建议增补 | 说明 |
|---|---|---|
| P1 | 增加 Listing/Revision 基础 + Skill 内容寻址 + ToolRegistry（只注册不执行） | 为 MKT 与后续 Session 线打基础 |
| P2 | 增加 DSH 资源注册/attestation 最小门禁；自动化与调度板块骨架（订阅/池） | 与舰队并行 |
| P3 | 增加 UsageGrant/审批 kind/能力裁剪；开始 Session 交付 | 权限与治理 |
| P4 | 增加 Tool Gateway/ToolGrant/本地 PEP 与 Ready 证据校验 | 质量门禁前必须可验证交付 |
| P5 | 增加调度器/复核/终止补偿/审计对账 | 平台闭环 |
| P6 | 多租户/HA/合规加固（沿用） | 不变 |

> 具体优先级由 Human/Manager 决定；本提案只给依赖顺序建议。

## 9. §14 ADR 增补

建议在蓝图 §14 ADR 表追加 ADR-8～14（全部 `proposed`，详见 [adr-drafts.md](./adr-drafts.md)）：

| ADR | 决策 |
|---|---|
| ADR-8 | Session/Event 双模式与 UsageGrant/AutomationSubscription |
| ADR-9 | 自动化与调度板块（触发器/池/调度/配额/复核/停用） |
| ADR-10 | DSH 资源注册与 attestation 门禁 |
| ADR-11 | 会话资源交付（ReleaseManifest + SessionManifest + Lease） |
| ADR-12 | Tool Gateway / ToolGrant / 本地执行 |
| ADR-13 | market-install 退役与历史迁移 |
| ADR-14 | 立即终止安全点与离线 fail-closed |

## 10. 与决策基线 D1–D8 / 铁律的兼容性

| 基线 | v2.1 影响 | 结论 |
|---|---|---|
| D1 多独立 DSH 实例 | 资源池按标签跨实例；实例仍是隔离边界 | 兼容 |
| D2 企业级规模 | 资源注册/池/调度/审计按租户扩展 | 兼容（增强） |
| D3 纯插件不 fork DSH | 新增 bundle（session-overlay）与节点协议扩展，不改 DSH 核心 | 兼容（需 DSH API 验证 V-01） |
| D4 全部闭环 Agent 在 DSH | Session/Event 均落 DSH 执行 | 兼容 |
| D5 DSH 统一运行时 | MCP/Gateway 仍为工具边界 | 兼容 |
| D6 企业微信 SSO + 自建 RBAC/ABAC | Grant 主体=组织岗位，来自身份同步；PDP/PEP 扩展 | 兼容（OQ-28 待定） |
| D7 数字员工 = 岗位档案 | Grant 绑定岗位版本；能力裁剪 | 兼容（增强） |
| D8 四层概念 | 不新增概念层；Grant 是"授权"而非新实体层 | 兼容 |
| 铁律 1 PEP/PDP 分离 | 新增本地 PEP/Gateway PEP，仍由中心 PDP 决策 | 兼容（强化） |
| 铁律 2 资产中心化 | 类型化 Manifest 仍是中心签发，DSH 本地零定义 | 兼容（强化） |
| 铁律 3 实例即租户 | DSHResource 绑定 tenant；池不跨租户 | 兼容 |
| 铁律 4 质量门禁 | Grant/订阅固定 Release + 评估 digest；升级需新审批 | 兼容（强化） |

**结论**：v2.1 增补不改变 D1–D8 与四条铁律，属于兼容性扩展；但会新增平台级组件（调度、Gateway、资源注册、Manifest 交付），需要按 ADR 与分期路线实施。

## 11. 评审与生效方式（提案）

1. Manager 组织 ADR-8～14 评审（Architect 提供方案，Human 审批重大架构/权限/数据）。
2. Human 批准后，由 Manager 组织将本文增补内容合入蓝图，递增为 **v2.1**（替换基线，保留 v2.0 归档）。
3. 蓝图 v2.1 生效后，技术方案对应升级 v1.2（见 [tech-solution-v1.2-changes.md](./tech-solution-v1.2-changes.md)）。
4. 各板块按 [module-impact-plans/](./module-impact-plans/) 出 Task Order；实施另建 Task Order + Human 批准。
5. **本文件不修改基线、不构成生效版本**；在 Manager 合入前，蓝图仍以 v2.0 为权威。

## 12. 待决策项

| ID | 事项 | 决策人 |
|---|---|---|
| — | 是否批准 v2.0→v2.1 平台级变更与 ADR-8～14 | Human |
| OQ-28/29/30 | 授权主体数据源、资源 attestation、终止安全点 | SEC + Human |
| OQ-32/33/34 | 一期触发类型、复核策略、无容量策略 | Human + Architect |
| OQ-42/43 | 签名密钥体系、装载超时/PARTIAL | Human + SEC |
| — | 蓝图 §13 演进路线是否按 §8 建议调整优先级 | Human + Manager |

## 13. NOT RUN

- 未修改 `docs/architecture/架构蓝图.md` 基线；未递增版本；未提交 ADR。
- 未评审、未获 Human 批准；本文所有增补文本均为 `proposed`。
- 未进行任何实现/测试/迁移；容量与性能无实测数据。
