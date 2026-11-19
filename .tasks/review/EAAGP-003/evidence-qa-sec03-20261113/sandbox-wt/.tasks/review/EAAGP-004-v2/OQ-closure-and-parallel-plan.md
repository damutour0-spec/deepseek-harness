# OQ 闭环与并行任务安排

- 状态：DRAFT（Manager 处置；Human 决策项待签批）
- 依据：[open-questions](./open-questions.md)、[Decision Log](./decision-log.md)、ADR-8～14
- 目标：关闭可关闭的 OQ，剩余 Human 项出签批卡，并给出并行 Agent 安排。

## 1. OQ 处置（分三类）

### A. Manager 可直接定（设计层，已可关闭）

| OQ | 决策 | 依据 |
|---|---|---|
| **OQ-31** market-install 退役迁移 | 历史审批/快照只读映射到对应 Grant/Subscription；新流程走三 kind | ADR-13 |
| **OQ-32** Event 一期触发类型 | 定时（SCHEDULE）+ API 先行；事件总线/监控规则二期 | ADR-9 |
| **OQ-34** 执行池无容量策略 | 排队 + 告警 + TTL 拒绝（不静默丢弃）；一期不自动扩缩容 | ADR-9 |
| **OQ-35** 能力裁剪粒度 | Skill/Tool/上下文/数据范围均可裁剪；默认最小集由 Grant 声明 | ADR-8 |
| **OQ-36** 制品分发 | 混合（池级预分发 + 按需兜底） | ADR-11 |
| **OQ-39** 池级部署技术映射 | 扩展 RuntimeAssignment（池内自动 Desired），不新增 PoolDeployment | ADR-10 |
| **OQ-40** 启动可用性判定 | 只要求用户当前资源可用；池整体阈值后续 | ADR-10 |
| **OQ-41** 会话版本解析 | Grant 固定版本；升级显式申请 | ADR-8 |
| **OQ-43** 装载超时 | 强制项超时即失败（不 Ready）；可选项超时降级记录 | ADR-11 |

### B. 需 Human 决策（附推荐，见 §2 签批卡）

| OQ | 事项 | 推荐 |
|---|---|---|
| **OQ-28** | 组织岗位数据源 | A. SEC 从企业身份同步岗位/人员归属（推荐） |
| **OQ-29** | DSH 资源 attestation 强度 | A. mTLS + 节点身份 + tenant；设备合规 informational |
| **OQ-30** | 立即终止安全点定义 | A. 当前工具调用完成后停止新调用；外部副作用补偿 |
| **OQ-33** | 高风险自动化复核策略 | A. 按风险分级；PDP 判定 + PEP 阻断；人工复核后才生效 |
| **OQ-45**（旧号 OQ-37） | Session 执行位置 | A. 只允许用户已注册 DSH 资源 |
| **OQ-38** | 离线与立即终止 | A. 高风险禁止离线；低风险租约到期 fail-closed |
| **OQ-42** | 签名密钥体系 | A. 复用 Release Ed25519，扩展 keyId/用途隔离 |

### C. 需 SEC/Architect 技术确认

- OQ-29/OQ-42 的实现细节（密钥轮换、attestation 强度落地）。
- OQ-32/34/43 的具体参数（调度算法、超时值）。

## 2. Human 签批（2026-11-11 已批准）

| # | OQ | 决策 |
|---|---|---|
| 1 | **OQ-28** 组织岗位数据源 | ✅ **A. SEC 从企业身份同步岗位/人员归属** |
| 2 | **OQ-29** attestation 强度 | ✅ **A. mTLS + 节点身份 + tenant；设备合规 informational** |
| 3 | **OQ-30** 安全点 | ✅ **A. 当前工具调用完成后停止新调用；外部副作用补偿** |
| 4 | **OQ-33** 高风险复核 | ✅ **A. 按风险分级；PDP 判定 + PEP 阻断；人工复核后才生效** |
| 5 | **OQ-45**（旧号 OQ-37） Session 执行位置 | ✅ **A. 只允许用户已注册 DSH 资源** |
| 6 | **OQ-38** 离线与终止 | ✅ **A. 高风险禁止离线；低风险租约到期 fail-closed** |
| 7 | **OQ-42** 签名密钥 | ✅ **A. 复用 Release Ed25519，扩展 keyId/用途隔离** |

## 3. 并行任务与 Agent 安排

### 3.1 可立即启动（无前置、不阻塞于 OQ）

| Task Order | 执行 Agent | 说明 |
|---|---|---|
| **T4-ASSET** | AST/RBR/EVA Developer + Product Designer | Skill 内容寻址、Manifest 生成、评估绑定；无前置 |
| **T4-CGATE** | SEC Developer | 注册表/schema/向量/顺序提案；设计层 |
| 各模块 UI/UX | 各模块 Product Designer | 按已批准 Task Order 补 UI |

### 3.2 串行（依赖）

```
T4-CGATE + T4-SEC → T4-FLT → T4-RUN → T4-MKT / T4-AUTO / T4-DELIV / T4-GW → T4-ASSET
```

### 3.3 并行拓扑（依赖满足后）

| Task Order | 依赖 | 可并行于 | 建议 Agent |
|---|---|---|---|
| T4-SEC | CGATE | — | SEC Developer + PD |
| T4-FLT | SEC | — | FLT Developer + PD |
| T4-RUN | SEC/FLT | — | RUN Developer + PD |
| T4-MKT | SEC/FLT | AUTO/DELIV/GW | MKT Developer + PD |
| T4-AUTO | MKT/FLT/RUN | MKT/DELIV/GW | AUTO Developer + PD |
| T4-DELIV | ASSET/GW | MKT/AUTO/GW | DELIV Developer + PD |
| T4-GW | SEC | MKT/AUTO/DELIV | GW Developer + PD |
| T4-ASSET | — | 全部（立即） | AST/RBR/EVA Developer + PD |

### 3.4 阻塞项（需 Human/SEC 关闭后才能启动对应实现）

| 阻塞 | 影响 |
|---|---|
| OQ-28/29/30/33/37/38/42（B 类） | SEC/FLT/RUN 部分实现 |
| C-04 补参（运行中会话/DSH 资源撤权） | T4-SEC/T4-RUN |
| OQ-32/34/43 参数 | T4-AUTO/T4-DELIV |

## 4. 编排建议

1. **立即**：启动 T4-ASSET + T4-CGATE（无前置）。
2. **同步**：各模块 Product Designer 按已批准 Task Order 补 UI。
3. **OQ 签批后**：启动 SEC → FLT → RUN。
4. **依赖满足后**：MKT/AUTO/DELIV/GW 并行。
5. **Manager**：统一集成、验收、不自行批准。

## 5. PD 跨模块边界协调（2026-11-11）

| 冲突 | 决策 |
|---|---|
| **OQ-PDRUN-01**：P18 运行监控 / P19 复核队列归属 | 归**运行中心（RUN）**——执行事实权威在 RUN；Agent 市场（MKT）通过链接进入，不重复建入口。 |
| **OQ-FLT-01**：FLT 页面（资源/池/attestation）归属 | 归**运行中心·舰队/资源子区**；Agent 市场提供链接入口（允许双入口指向同一页），不重复建页。 |
| **OQ-SEC-02**：P15 授权管理 / P05 审批中心归属 | 归 **SEC（治理中心·安全与审批）**；**MKT 只保留申请向导 + 我的申请状态**，审批/授权管理链接到 SEC，不重复建页。 |
| **OQ-A05**：池 DRAINING 页面归属 | 归 **FLT**（资源权威）；AUTO 只展示/引用。 |
| P22 会话证据 / 装载页归属 | 归**DELIV**（会话交付权威）；RUN 只引用。 |
| 工具注册表 / ToolGrant 页归属 | 归**GW**（Tool Gateway 权威）。 |

> 原则：**每个对象只有一个权威模块**；其他模块只引用/跳转，不重复维护。各 PD 交付中的入口归属以此为准。

## 6. SEC 功能点前置确认（2026-11-12）

| # | 问题 | 决策 |
|---|---|---|
| 1 | **OQ-SEC-02** 导航归属 | SEC 页面归**治理中心·安全与审批**；MKT 只保留申请向导 + 我的申请状态，审批/授权管理链接到 SEC。 |
| 2 | **OQ-SEC-03** 审批存储 | **扩展 `approvals` 表**（已有 type/payload_hash/expires_at/approval_decisions）；`approval` 简化表**退役/合并**，不并存两套。 |
| 3 | **OQ-28** 组织岗位数据源 | **SEC/企业身份权威** + MKT 只读投影（Human 已按推荐 A 批准）。 |
| 4 | **OQ-SEC-05/08** 撤销角色与批量 | 授权管理员可**单条撤销**；**批量/租户级需二次审批**（职责分离）。 |
| 5 | **OQ-SEC-06** 密钥一期范围 | 按目标态画 **5 类 purpose**，但明确标注「仅 Release 已实现，其余 NOT RUN」。 |

## 7. FLT 定位问题确认（2026-11-12）

| ID | 问题 | 决策 |
|---|---|---|
| **D1** | ExecutionPool 归属与写权限 | **A：FLT 拥有池定义/配置**（标签/兼容/容量/候选），AUTO 只调度使用。**池表归 FLT**——修正技术方案 v1.2 §8「`execution_pool` 归 MKT」的表述。 |
| **D2** | P17/P21 落位 | **C：双入口同页**（运行中心为主，Agent 市场/订阅页深链同页）。 |
| **D3** | 池配置与调度角色 | **B：配置=平台运维，调度=AUTO 值班**（职责分离）。 |
| **D4** | 既有 Node/Assignment/TaskRun 页 | **B：只扩展入口/深链，复用不重绘**（避免与已实现控制台重复）。 |

> D1 意味着：FLT 的 P17 做「池定义/配置/候选」可编辑管理；AUTO 只做「调度评分/排队/配额/复核」。相关契约（`execution-pool-and-dsh-registration.md` 的池数据归属）以本决策为准，技术方案 v1.2 §8 的「归 MKT」需更正。

### 7.1 池↔资源关系与契约口径（D5，2026-11-12 确认）

**关系模型**：池 = 「选择器 + 容量策略」；资源 = 「身份 + 能力」；二者是**按规则动态计算的多对多投影**，不是归属/包含/独占。

| 决策点 | 结论 |
|---|---|
| **成员是否物化** | **动态派生，不物化成员**。成员资格由服务端按 AND 链（tenant ∧ tags ∧ compat ∧ REGISTERED ∧ attestation ∧ 心跳/drift）**实时计算**；资源吊销/证明过期**自动从所有池排除**（fail-closed，无窗口）。 |
| **物化范围** | 仅**调度时点**物化「派发决策」（用于审计/幂等），不物化「成员名单」。 |
| **容量扣减** | 按**资源全局并发**扣减；池页只写「本池成员可供并发」，并标注「资源可能被多池共享，跨池不可相加」。 |
| **手工成员** | **不提供**「手动添加/移除成员」；移除=改标签/修复资源/复证。 |
| **资源→池反查** | 功能点阶段补「匹配的池」反查（回答该资源为何被/未被某池使用）。 |

> 契约影响：`execution-pool-and-dsh-registration.md` 若含 `market_pool_member` 物化表，应改为**派生查询**或降级为带 TTL 的只读缓存；候选 API 字段以「动态派生 + 排除原因码」为准。此点交 Architect 联合校验确认。
