# 实施切片建议（按完整业务切片，不按 UI/API/DB 横切）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三实施建议；**不构成 Task Order、不构成实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent
- 依据：[ARCHITECT-AGENT.md](../../../../docs/collaboration/prompts/ARCHITECT-AGENT.md) §5 第 10 条、§9 第 6 节；Decision Log；各契约文件
- 原则：每个切片由一个 Full-stack Developer 端到端负责（UI/API/Service/DB/权限/测试/Demo/证据），不把 UI、API、DB 拆给不同角色；每个切片必须有独立 Task Order 并经 Human 批准后才能编码。

## 1. 切片总览与依赖

```mermaid
flowchart LR
  S0[S0 运行时基础<br/>TG-10/11/12/13] --> S1[S1 共享域<br/>Listing/Revision/审核/目录]
  S1 --> S2[S2 Session 授权<br/>UsageGrant+资源门禁]
  S2 --> S3[S3 Session 交付<br/>Manifest/装载/Ready/Lease]
  S3 --> S4[S4 Tool 执行<br/>ToolGrant/本地PEP/证据]
  S1 --> S5[S5 Event 订阅<br/>Subscription/Pool]
  S5 --> S6[S6 调度执行<br/>trigger/TaskRun/output]
  S3 --> S7[S7 高风险复核]
  S6 --> S7
  S2 --> S8[S8 终止安全<br/>安全点/partial/补偿/离线]
  S3 --> S8
  S6 --> S8
  S1 --> S9[S9 审计/迁移/对账]
  S4 --> S9
  S6 --> S9
```

**关键路径**：S0 → S1 → S2 → S3 →（S4/S8）与 S5 → S6 → S7。
**可并行但需契约先行**：S4 与 S5 可在 S2 完成后并行（S4 依赖 S3 的会话上下文；若要并行，S4 的 ToolGrant 以 S3 的 SessionManifest 契约为准，双方按契约 mock 联调）。
**不建议的拆分**：把"DB 迁移"单独给一个人；把"API"与"UI"分给不同人；把 S3 拆成"Manifest 服务"和"装载"两个无端到端责任的切片。

## 2. 切片明细

### S0 运行时基础（TG-10 / TG-11 骨架 / TG-12 / TG-13）

| 项 | 内容 |
|---|---|
| 目标 | 让版本化 preset、Skill 内容寻址、ToolRegistry 三模式、会话 overlay 有可验证的实现基础，供后续切片依赖 |
| 范围 | `governance/src/compiler.ts`（preset id 版本化 + 证据字段）、新增 session-overlay bundle 骨架、skill 内容寻址（替代/旁路 `skill` 表的版本化写入）、`market_tool` 注册表与迁移、相关测试 |
| 契约依赖 | MKT-ADR-08/09/10/11；resource-manifest §3.3（SKILL/TOOL entry）；tool-execution-modes §2 |
| 验收（关键） | ① 同 role 两个 Release 在同一 profile 先后激活，preset id 不覆盖且激活证据含 artifactDigest；② 篡改 skill 内容 1 字节 → 装载失败；③ 同名工具跨模式注册 → `TOOL_NAMESPACE_CONFLICT`；④ overlay 在样例 SessionManifest 下只暴露允许的 skill/tool，越权 provider 不生效 |
| 异常/越权 | 缺失 digest、未知 schemaVersion、allowlist 为空、manifest 验签失败 → fail-closed |
| 证据级别 | E1（单测 + 隔离进程）→ E2（真实 DSH 本地 profile） |
| 回滚 | feature flag `runtime.versionedPreset` / `runtime.sessionOverlay` / `runtime.toolRegistry`；旧 artifact 保留 legacy 读取 |
| 明确不做 | 完整会话/Lease/调度；仅提供可被 S3/S4 调用的基础 |
| 风险 | DSH agent 级 API 能力待验证（TG-11 关键依赖）；preset 版本化需确认 DSH 同 id 合并语义 |

### S1 共享域（Listing / Revision / 审核 / 目录 / 详情）

| 项 | 内容 |
|---|---|
| 目标 | 上架、审核、目录发现、详情证据（Session 与 Event 共享），**不含安装/快照** |
| 范围 | 新增 `market_listing`/`market_listing_revision` 表与 Migration（additive）、`/api/v1/market/listings*`、审核 kind `market-listing-review`（SEC 扩展提案 + mock 契约）、Console P01/P02/P04/P05/P06/P07 对应读模型/操作、审计事件 |
| 契约依赖 | design-handoff §1/§2/§3；MKT-ADR-01/12 |
| 验收 | 上架来源校验（未冻结/依赖不闭合/评估 stale → 拒绝）；Revision 不可变；审核职责分离；目录可见性过滤；隐藏条目 404 不泄露；下架不删历史 |
| 异常/越权 | 非发布方提交、审核人自批、跨租户访问、非法状态流转、同键异载荷 409 |
| 证据级别 | E2（隔离 PG + 浏览器） |
| 回滚 | 迁移可前滚不删除；feature flag `market.listing.enabled`；下架/隐藏为软操作 |
| 风险 | SEC 审批扩展未就绪时需契约 mock（不得冒充真实审批） |

### S1b FLT 舰队资源与池基础（DSHResource / attestation / ExecutionPool）

| 项 | 内容 |
|---|---|
| 目标 | 建立资源身份与证明层，以及池定义/配置（FLT-D1）；AUTO 只调度使用；成员动态派生 |
| 范围 | 新增 `flt_dsh_resource`/`flt_resource_attestation`/`flt_pool` 表与 Migration（additive）、R-09~R-21 读 API、enrollment token、注册/复证/暂停/吊销、`/admin/pools*` 状态动作、审计 |
| 契约依赖 | execution-pool-and-dsh-registration（EP-INV-01~12）、d5-pool-candidate-contract、flt-read-apis-r09-r21、ADR-10 |
| 验收 | 未注册资源列表空/动作 403；attestation 过期 fail-closed；成员动态派生不物化；容量按资源全局并发；跨池不可相加；池状态机（PAUSED/DRAINING/CLOSED）生效 |
| 异常/越权 | 证书无效、跨租户、挑战失败、token 泄露/过期、池操作并发 CAS |
| 证据级别 | E2（隔离 PG + 测试节点 + 测试 CA） |
| 回滚 | additive migration；feature flag `fleet.resource.enabled`；池状态可回退 |
| 风险 | 节点侧协议未验证（V-01/V-02）；B7/B8 未定前不得宣称安全验收 |

> 依赖关系：S1b 必须早于 S2（资源门禁）、S5（池引用）、S6（调度候选）；MKT 切片不得建 `market_pool`/`market_dsh_resource`。

### S2 Session 授权（UsageGrant + 组织岗位投影 + 资源门禁最小）

| 项 | 内容 |
|---|---|
| 目标 | 组织岗位可申请、审批、撤销 Grant；只有已注册 DSH 资源可见市场（M-02/M-03） |
| 范围 | `market_grant`、`market_org_position_projection`、`/agent-grants*`、`/dsh/listings`、`/dsh/agents`、审批 kind `market-agent-grant`、Console P15/P16（授权管理）、DSH D01/D02、审计（**资源注册/门禁消费 FLT 切片 S1b；本切片不建 `flt_dsh_resource` 表**） |
| 契约依赖 | usage-grant 全文；execution-pool-and-dsh-registration §4 |
| 验收 | 能力裁剪只能是子集（越界 409）；审批 payloadHash 绑定；撤权后新任务拒绝且运行中终止；未注册资源列表为空/动作 403；岗位失效批量撤销 |
| 异常/越权 | 裁剪越界、重复撤销、撤销与审批并发、跨租户、未注册资源、岗位为空 |
| 证据级别 | E2（隔离 PG + 真实/测试节点注册） |
| 回滚 | Grant 撤销是业务回滚手段；feature flag `market.grant.enabled`；表 additive |
| 风险 | OQ-28 未定 → 组织岗位用可插拔 provider + 测试夹具，不得冒充企业真实身份源；OQ-29 attestation 先用 mTLS+节点密钥最小实现 |

### S3 Session 交付（创建会话 → Manifest → 装载 → Ready → Lease）

| 项 | 内容 |
|---|---|
| 目标 | 8 步流程的 1–8 步端到端可用：版本解析、依赖解析、权限计算、SessionManifest、DSH 装载、Ready 证据、Lease 激活、会话运行/终止 |
| 范围 | `market_session`/`market_session_manifest`/`market_lease` 表、`/sessions*` API、SessionManifest 生成/签名/验签、Ready 证据 schema/校验、Lease 激活/续租、DSH 装载（含 S0 overlay）、Console D03/会话装载页、审计 |
| 契约依赖 | resource-manifest、ready-evidence、immediate-termination（撤销部分） |
| 验收 | 固定版本解析（禁 latest）；强制项失败不 Ready；Ready 证据签名/manifestDigest/nonce 校验；Lease 到期 fail-closed；撤销后立即终止（安全点、partial）；重放被拒 |
| 异常/越权 | 客户端指定未发布版本、Manifest 篡改、Ready 重放、Lease 旧 sequence、资源未注册/attestation 过期、可选项降级未声明 |
| 证据级别 | E2（真实 DSH 客户端 + 测试资源）→ E3（受控真实节点） |
| 回滚 | feature flag `market.session.enabled`；Lease 可撤销；会话终止即回滚；Manifest 不可变只增 |
| 风险 | DSH Run/节点协议需扩展（Session 创建、Manifest 获取、Ready 上报）；RUN 域 TaskRun 状态机需协同（跨域变更） |

### S4 Tool 执行（三模式 + ToolGrant + 本地 PEP + 证据）

| 项 | 内容 |
|---|---|
| 目标 | Tool 按 GATEWAY/LOCAL/CONNECTOR 正确路由；ToolGrant 短 TTL + 本地 PEP + 签名证据；高风险逐次审批 |
| 范围 | `market_tool`（S0）扩展、`market_tool_grant`、`market_tool_evidence`、本地 PEP 扩展（参数/路径/命令约束、epoch 缓存）、Gateway 会话断言、CONNECTOR mTLS/secret broker 接入、`/tool-grants`、`/tool-executions`、审计 |
| 契约依赖 | tool-execution-modes 全文 |
| 验收 | ToolGrant 验签/audience/TTL/参数/数据范围/次数全链路拒绝；本地执行证据链防篡改；模式混淆拒绝；离线高风险拒绝；证据回传失败不重放副作用 |
| 异常/越权 | 重放、token 盗用、参数注入（`..`/命令拼接）、命名空间冒充、跨 session 使用 grant、配额超限 |
| 证据级别 | E2（本地执行器 + 测试 connector + Gateway mock） |
| 回滚 | feature flag `market.tool.local`/`market.tool.connector`/`market.tool.gateway`；禁用 LOCAL 不影响 GATEWAY |
| 风险 | OQ-37/38 未定 → 本地工具范围与执行器形态先用最小受管 worker；参数约束能力需 DSH guard API 验证 |

### S5 Event 订阅（Subscription + Pool）

| 项 | 内容 |
|---|---|
| 目标 | 业务负责人可申请/审批/暂停/停用订阅；执行池/标签/容量可配置；参数变更重新审批 |
| 范围 | `market_subscription`/`market_subscription_revision`、`/automation-subscriptions*`、`/pools*`（**只读引用 FLT 池；池表由 FLT 切片 S1b 建**）、审批 kind `market-automation-subscribe`、Console P16/P17、DSH D05（订阅状态）、审计 |
| 契约依赖 | automation-subscription 全文；execution-pool-and-dsh-registration §3 |
| 验收 | 参数变更 → 旧审批失效；停用 → 新任务拒绝/运行中终止；池容量/标签过滤正确；无容量不静默丢弃；配额超限拒绝 |
| 异常/越权 | 改订阅绕过审批、跨租户池、无效 cron、权重/队列配置非法、审批过期 |
| 证据级别 | E2 |
| 回滚 | feature flag `market.event.enabled`；停用订阅即语义回滚 |
| 风险 | 一期触发类型建议 SCHEDULE+API（OQ-32）；池容量指标缺少生产数据 → 只做建议目标 |

### S6 调度执行（触发器 → Task/TaskRun → 输出）

| 项 | 内容 |
|---|---|
| 目标 | 触发器命中 → 幂等去重 → 调度 → 创建 Task/TaskRun → 节点执行 → 输出/失败/死信 |
| 范围 | `market_trigger_dispatch`、调度器进程/循环、`market_task_binding`、`/automation-runs*`、输出投递（ARTIFACT/WEBHOOK/REVIEW）、失败重试/死信、DispatchDecision 证据、Console P18、审计 |
| 契约依赖 | scheduling-and-capacity 全文；automation-subscription §6–§9 |
| 验收 | 重复触发不重复建 Task；无容量排队/告警/TTL 拒绝；调度决策可复现；节点按 Assignment 领取并二次校验；输出仅对 COMPLETED（且需复核时 APPROVED）投递；死信可查 |
| 异常/越权 | 并发调度重复派发、调度器崩溃恢复、节点失联、输出投递重复、配额并发超发 |
| 证据级别 | E2（隔离 PG + 真实节点执行）→ E3（受控真实 DSH） |
| 回滚 | feature flag `market.event.dispatch`；关闭调度器后排空队列；不自动扩缩容 |
| 风险 | 需 RUN 域 Task/TaskRun 扩展（mode/subscription_id/AWAITING_REVIEW/TERMINATION_*），跨域 Task Order 协调；NATS 触发链路未验证 |

### S7 高风险复核（PDP/PEP + 复核队列）

| 项 | 内容 |
|---|---|
| 目标 | 高风险任务在 PDP 判定后进入 `AWAITING_REVIEW`，PEP 阻断副作用；复核通过/驳回后才生效；超时/驳回有明确业务结果 |
| 范围 | PDP 输入（riskProfile+动作+输出目标）、`market_review_task`、`AWAITING_REVIEW` 状态、`/review-tasks*`、复核 UI（Console P19 + DSH D05 只读）、超时/SLA/驳回策略、审计 |
| 契约依赖 | automation-subscription §5/§9；scheduling-and-capacity §9；tool-execution-modes §4/§5 |
| 验收 | 未复核不产生外部副作用；复核通过后结果才投递；驳回可转会话；超时按策略不生效；职责分离 |
| 异常/越权 | 自审、重复决策、复核中撤销/停用、SLA 超时、复核人无权限 |
| 证据级别 | E2 |
| 回滚 | feature flag `market.review.enabled`；保守降级为"全部需人工"（宁可慢不可错） |
| 风险 | OQ-33 未定 → 判定规则先用配置化策略 + 测试夹具，不冒充已批准业务规则 |

### S8 终止安全（安全点/partial/补偿/离线 fail-closed）

| 项 | 内容 |
|---|---|
| 目标 | 统一撤销/停用/到期/人工终止的语义与证据；安全点、partial、外部副作用补偿、离线 fail-closed 全链路 |
| 范围 | Session/TaskRun 终止状态扩展、终止推送（SSE/long-poll）+ 续租 epoch 兜底、安全点判定（DSH 本地）、partial 产物与标注、补偿任务/人工队列、离线判定与证据补传、`/terminate`/`/termination-evidence`/`/compensations`、审计 |
| 契约依赖 | immediate-termination 全文 |
| 验收 | 撤销后 ≤5s（在线）停止新工具调用；TTL 到期 fail-closed；高风险离线拒绝；安全点/partial/补偿证据齐全；已完成事实不改写；重复终止幂等 |
| 异常/越权 | 推送失败、工具不可取消、副作用未知、补偿失败、撤销与完成并发、时钟偏差 |
| 证据级别 | E2 → E3（真实节点故障注入） |
| 回滚 | 终止本身是安全动作，不可"回滚终止"；可回滚的是补偿（人工）；feature flag `market.termination.push`（不足以关闭 fail-closed 本身） |
| 风险 | OQ-30 未定 → 安全点/补偿为建议机制，需 Human/SEC 确认；DSH 工具取消能力待验证 |

### S9 审计、迁移、对账与投影

| 项 | 内容 |
|---|---|
| 目标 | 全链路审计可查/可导出；`market-install` 历史只读兼容；投影与对账；NFR 观测 |
| 范围 | 新审计事件类型与字段、审计查询/导出再授权（复用 SEC Audit/ledger/outbox）、历史安装只读视图（不迁移）、Manifest/Lease/ToolGrant/Ready 证据查询、投影对账任务、指标/告警面板、保留策略 |
| 契约依赖 | 各契约 §审计；MKT-ADR-02/12；design-handoff §1 P14 |
| 验收 | 每个写操作有审计且可串链（actor/tenant/request/trace/版本/摘要）；导出需再授权；历史安装可查但不产生新语义；证据查询不返回敏感原文（默认） |
| 异常/越权 | 审计写入失败时业务不得显示"完全成功"；越权查询敏感原文；导出滥用 |
| 证据级别 | E2 |
| 回滚 | 导出任务可撤销；审计不可删（append-only）；投影可重建 |
| 风险 | SEC 审计/导出接口扩展依赖；历史 `market-install` 数据是否存在需核实（现状无 MKT 表，历史审批/快照可能在旧实现外部，需 Manager 确认） |

## 3. 与需求/决策的追溯

| 切片 | 主要决策 | 主要 REQ |
|---|---|---|
| S0 | TG-10/11/12/13 | REQ-MKT-005/006 |
| S1 | D1/D2/D3、M-01 | REQ-MKT-001～004 |
| S2 | M-02/M-03/M-05、DD-24 | REQ-MKT-006/007/009 |
| S3 | DD-28/29/30、M-03/M-07 | REQ-MKT-005/008/009 |
| S4 | DD-25/26/27 | REQ-MKT-009 |
| S5 | M-04/M-05、OQ-32 | REQ-MKT-007/008 |
| S6 | M-04、PR-29 | REQ-MKT-008/009 |
| S7 | M-06、PR-31 | REQ-MKT-009 |
| S8 | M-07、PR-32 | REQ-MKT-009 |
| S9 | D3、REQ-MKT-010 | REQ-MKT-010 |

## 4. 每个切片的交付证据要求

- **E1**：单元测试/契约测试（无外部依赖）；**E2**：隔离 PostgreSQL + 浏览器/接口集成；**E3**：受控真实节点/DSH 实机（需明确非生产）。
- 每个 Task Order 的 Completion Report 必须包含：正常、异常、越权、并发、故障五类用例；`证据路径`；`NOT RUN` 清单；回滚步骤；Demo 脚本。
- 不得用 Mock/静态卡片冒充真实审批、真实 DSH、真实侧效补偿（REQ-MKT 非范围第 6 条）。
- 本文件所有切片均**未执行**；`NOT RUN`：未创建 Task Order、未编码、未迁移、未测试。

## 5. 跨域变更清单（需 Manager 协调的共享契约）

| 变更 | 涉及域 | 说明 |
|---|---|---|
| `task` 增加 `mode`/`subscription_id`/`grant_id` | RUN | 跨域共享表变更，需 ADR + 迁移提案；一期可先用 `market_task_binding` 投影规避 |
| TaskRun 状态机增加 `AWAITING_REVIEW`/`TERMINATION_*` | RUN | Session/Event 终止与复核依赖 |
| `approvals` 增加创建 API + payloadHash/expiry/kind 校验 | SEC | 三类 kind 生效前提 |
| 审计事件类型/查询扩展 | SEC | P14/运行监控 |
| 组织岗位数据源/投影 | SEC/身份 | OQ-28 |
| 资源 attestation 表与门禁 | FLT/SEC | OQ-29 |
| `runtime_instance`/`runtime_assignments` 增加 tags/capacity/attestation 字段 | FLT | 池调度候选 |

> 上述均**不在本阶段修改**；实施须另建 Task Order 并经 Human 批准（Manager 负责拆分与排序）。
