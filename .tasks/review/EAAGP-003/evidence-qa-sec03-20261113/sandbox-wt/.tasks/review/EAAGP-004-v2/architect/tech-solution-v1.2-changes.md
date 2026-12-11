# 技术方案 v1.1 → v1.2 增补提案

- 文档状态：`proposed`（T2 增补提案；**不直接修改 `docs/architecture/技术方案.md` 基线**）
- 日期：2026-11-11
- 主责：Architect Agent；流程负责人：Manager Agent；审批：Human
- 依据：[技术方案 v1.1](../../../../docs/architecture/技术方案.md)、[架构蓝图 v2.0（锁定）](../../../../docs/architecture/架构蓝图.md)、[架构影响分析-v2.1](../../../../docs/architecture/架构影响分析-v2.1.md)（CONFIRMED）、[blueprint-v2.1-changes.md](./blueprint-v2.1-changes.md)、[adr-drafts.md](./adr-drafts.md) ADR-8～14
- 效力：本文只提出**增补建议**；在 Manager 组织合入并递增版本前，技术方案仍以 v1.1 为权威。不修改基线、不写 Migration。

## 1. 变更总览

| 技术方案位置 | 变更 | 内容 |
|---|---|---|
| §1.1 分层图 | 扩展 | 增加 Tool Gateway、Dispatcher、DSH Resource Registry、Manifest 交付 |
| §1.2 模块选型 | 扩展 | 新增调度器/Gateway/资源注册/Manifest 签发模块 |
| §3 数据模型 | **新增 9 表** | listing、listing_revision、usage_grant、automation_subscription、execution_pool、resource_attestation、session_manifest、lease、tool_grant |
| §4 关键流程 | 新增 | Session 8 步交付、Event 调度、撤销/终止/复核 |
| §5 DSH seam | 新增 | session-overlay、Manifest 装载、资源注册/attestation、ToolGrant PEP、证据回传 |
| §6 分期 | 调整建议 | P1–P6 落点见蓝图增补 §8 |
| §7 页面端 | 扩展 | P15～P22（授权/订阅/池/运行监控/复核/工具注册表/资源执行器/会话证据）、DSH D01～D06 |
| 新增 §8 | 新章节 | 自动化与调度 |
| 新增 §9 | 新章节 | 资源注册与会话交付（Manifest/Loader/Lease/Ready） |
| 新增 §10 | 新章节 | 授权对象（UsageGrant/Subscription/能力裁剪/组织岗位/环境约束） |
| 新增 §11 | 新章节 | Tool Gateway / ToolGrant / 本地执行 |

## 2. §1 架构分层与选型增补

### 2.1 分层图增补（建议）

```text
┌──────────────────────────────────────────────────────────────────┐
│ 治理面（中心 · K8s · TS）                                          │
│  ├─ 控制 API（Fastify）— 资产/策略/舰队/评估/台账                  │
│  ├─ **MKT**（Listing/Grant/Subscription/Pool/Session/Manifest）    │
│  ├─ **自动化与调度**（Dispatcher + Trigger + 队列 + 配额 + 复核）    │
│  ├─ **DSH Resource Registry + Attestation**（资源身份/证明/门禁）   │
│  ├─ **Tool Gateway**（外部 API/MCP 出口、PDP/PEP、DLP/限流）        │
│  ├─ **Manifest/Lease 签发**（Ed25519 + 信任库）                    │
│  └─ 策略中心/身份/存储/观测/评估（沿用）                            │
└──────────────┬───────────────────────────────────────────────────┘
               │ NATS JetStream + HTTPS/mTLS（心跳/事件/注册/Manifest/证据）
┌──────────────┴───────────────────────────────────────────────────┐
│ 边缘 DSH 资源（数字员工 = 岗位，编排多 Agent + 人）                  │
│  ├─ 岗位档案（版本化 preset）                                       │
│  ├─ **SessionManifest Loader + session-overlay bundle**（会话裁剪）  │
│  ├─ **本地 PEP + ToolGrant**（工具短租约/参数约束/证据）             │
│  └─ 编排/PEP（沿用）                                                │
└──────────────────────────────────────────────────────────────────┘
```

### 2.2 模块选型增补

| 模块 | 选型 | 归属目录 | 说明 |
|---|---|---|---|
| MKT 域 | TypeScript + Fastify（沿用 `governance/`） | `governance/src/market/*`（建议） | 新增表与 API |
| 调度器 | 治理面进程内 Dispatcher（PG 队列 + `SKIP LOCKED`/advisory lock） | `governance/src/market/dispatcher.ts`（建议） | 不引入新编排平台 |
| 资源注册 | 治理面 + 节点 mTLS/Ed25519 挑战 | `governance/src/market/resources.ts` | 复用 `enrollment_tokens`/`node` |
| Manifest 签发 | Ed25519 + canonical JSON，purpose 隔离 | `governance/src/market/signing.ts` | 复用 `release-signing.ts` 模式 |
| Tool Gateway | 治理面 Gateway 模块，复用 `gateway_rule` | `governance/src/gateway.ts`（扩展） | 三模式之一 |
| 会话 overlay | DSH bundle `@mfg/session-overlay` | `bundles/session-overlay/`（新增） | TG-11 |
| 版本化 preset | 编译器改造 | `governance/src/compiler.ts`（扩展） | TG-10 |
| Skill 内容寻址 | 治理面 + blob/对象存储/签名 URL | `governance/src/skills.ts` + 存储适配 | TG-12 |
| ToolRegistry | 治理面表 + API | `governance/src/market/tools.ts` | TG-13 |

> 技术栈不新增语言/数据库；新增组件均在 TS/PG/NATS 体系内。

## 3. §3 数据模型增补

### 3.1 必增 9 张表（v1.2 要求）

> 命名：技术方案使用**逻辑名**；实现建议加 `market_` 前缀避免与现有通用表（`task`/`approval`/`policy` 等）冲突。逻辑名 ↔ 物理名映射见 §3.4。

| # | 表（逻辑名） | 关键字段 | 归属 | 说明 |
|---|---|---|---|---|
| 1 | `listing` | listing_id PK、tenant_id、source(role_package_id/package_digest/release_id/release_digest/evaluation_run_id/evaluation_digest)、status、visibility、execution_modes、current_revision_no、created_by/at、updated_at | MKT | 受控投影，不复制资产 |
| 2 | `listing_revision` | revision_id PK、(listing_id, revision_no) UNIQUE、revision_digest、title/summary/domain/tags/scenarios、risk_level/risk_statement、data_scope、capability_manifest JSONB、runtime_requirements JSONB、automation_spec JSONB、risk_profile JSONB、status、created_by/at | MKT | 不可变；发布后修改产生新 revision |
| 3 | `usage_grant` | grant_id PK、tenant_id、status、subject_json(orgPositionIds)、subject_digest、listing_id/revision_no/revision_digest、role_package_id/package_digest、release_id/release_content_digest、evaluation_*、allowed_capabilities JSONB、capability_digest、environment_constraints JSONB、effective_at/expires_at、revoked_at/by/reason、superseded_by、approval_id/approval_payload_hash、requested_by、idempotency_key、revision、created_at/updated_at | MKT | Session 使用权 |
| 4 | `automation_subscription` | subscription_id PK、tenant_id、status、listing_id/revision_no/revision_digest、source_json、trigger_json、template_json/template_digest、pool_selector JSONB、dispatch_policy JSONB、quotas JSONB、output_target JSONB、failure_policy JSONB、review_policy JSONB、approval_id/payload_hash、requested_by、idempotency_key、revision、effective_at/stopped_at/reason、created_at/updated_at | MKT | Event 订阅权 |
| 5 | `execution_pool` | pool_id PK、tenant_id、display_name、fleet_tags TEXT[]、compatibility JSONB、tenant_scope JSONB、capacity JSONB、dispatch_policy JSONB、status、revision、created_by/at | **FLT** | 执行池（D1：池定义/配置归 FLT；AUTO 只调度；`market_pool_member` 不物化） |
| 6 | `resource_attestation` | resource_id PK、tenant_id、node_id、runtime_instance_id、display_name、fleet_tags TEXT[]、runtime JSONB、registration_status、certificate_fingerprint、node_key_id/node_public_key、tenant_binding、attestation_digest、attested_at/expires_at、compliance_claims JSONB、last_seen、capacity JSONB、suspended_reason、revision | **FLT** | DSH 资源注册与证明 |
| 7 | `session_manifest` | session_manifest_id PK、session_id、tenant_id、manifest_digest、release_id/release_manifest_id/release_manifest_digest、resolved_version JSONB、entries JSONB、authorization JSONB、runtime_config JSONB、model_profile JSONB、kb_refs JSONB、memory_refs JSONB、lease_id、status、created_at/expires_at、signing_key_id/signature | MKT | 每次会话裁剪签名 |
| 8 | `lease` | lease_id PK、(session_id, sequence) UNIQUE、tenant_id、resource_id、session_manifest_digest、status、issued_at/expires_at/renew_after、ttl_seconds、nonce、revocation_epoch、signing_key_id/signature、created_at | MKT | SessionLease |
| 9 | `tool_grant` | tool_grant_id PK、tenant_id、session_id、task_run_id、resource_id、tool_id/tool_version/runtime_tool_name、schema_digest、execution_mode、enforcement_point、param_constraints_digest、data_scopes、policy_version、max_invocations/used_invocations、issued_at/expires_at、audience、jti、revocation_epoch、signing_key_id/signature、status | MKT | Tool 短租约 |

### 3.2 建议同时新增的支撑表（来自架构契约，非 v1.2 最低要求）

| 表（逻辑名） | 用途 | 备注 |
|---|---|---|
| `session` | 会话主对象/状态 | 与 `session_manifest` 1:1 |
| `release_manifest` | 发布时不可变签名索引 | DD-29；可由 RBR 侧表扩展，也可 MKT 侧建 |
| `ready_evidence` | Ready 证据 | DD-28 |
| `tool_registry` | Tool 执行模式/约束/补偿 | TG-13 |
| `tool_evidence` | 本地执行证据链 | 签名/prevHash |
| `trigger_dispatch` | 触发去重/队列/调度决策 | M-04 |
| `task_binding` | 与 RUN Task/TaskRun 关联投影 | 避免复制 RUN 权威 |
| `review_task` | 高风险复核 | M-06 |
| `compensation` | 外部副作用补偿 | M-07 |
| `idempotency` | tenant+action+key 幂等 | 扩展现有 `request_idempotency` |
| `org_position_projection` | 组织岗位只读投影 | OQ-28 |
| ~~`pool_member`~~ | **不建**（成员动态派生，FLT-D5 / EP-INV-08） | — |

### 3.3 ER 关系（摘要）

```mermaid
erDiagram
  LISTING ||--o{ LISTING_REVISION : has
  LISTING_REVISION ||--o{ USAGE_GRANT : grants
  LISTING_REVISION ||--o{ AUTOMATION_SUBSCRIPTION : subscribes
  USAGE_GRANT ||--o{ SESSION : authorizes
  SESSION ||--|| SESSION_MANIFEST : signs
  SESSION ||--o{ LEASE : leases
  SESSION ||--o{ TOOL_GRANT : tool_grants
  AUTOMATION_SUBSCRIPTION ||--o{ TRIGGER_DISPATCH : triggers
  TRIGGER_DISPATCH ||--o| TASK_BINDING : creates
  TASK_BINDING }o--|| RUN_TASK : references
  EXECUTION_POOL ||--o{ AUTOMATION_SUBSCRIPTION : selected_by
  RESOURCE_ATTESTATION ||--o{ SESSION : hosts
  TOOL_REGISTRY ||--o{ TOOL_GRANT : registry
```

### 3.4 命名与物理映射（建议）

| 逻辑名（v1.2 文档） | 建议物理表名（实现） | 说明 |
|---|---|---|
| listing | `market_listing` | 避免通用名冲突 |
| listing_revision | `market_listing_revision` | 不可变 |
| usage_grant | `market_grant` | 与契约一致 |
| automation_subscription | `market_subscription` | — |
| execution_pool | `flt_pool` | **FLT-D1 归 FLT** |
| resource_attestation | `flt_dsh_resource` | **FLT**；含 attestation 字段 |
| session_manifest | `market_session_manifest` | — |
| lease | `market_lease` | 与现有 `policy_lease` 区分 |
| tool_grant | `market_tool_grant` | — |

### 3.5 迁移与兼容

- 全部 **additive**：只建新表/新索引，不改现有表结构；如需 `task.mode`、`task_run.status` 扩展、`approvals` 创建 API，拆为**跨域 Migration + 独立 ADR/Task Order**（不在本方案内直接改）。
- 迁移顺序：新表 → 新索引 → 种子/配置（如默认策略）→ feature flag 灰度；回滚不 DROP（保留数据），用 feature flag 关闭。
- 与 C-05 一致：新对象幂等键 = `tenant_id + action + key`（扩展六段键规则需 SEC/Manager 确认）；canonical/digest 复用现有 `canonicalJson` 规则。
- 与 C-07 一致：新增 Migration 进入共享串行顺序（Manager 更新 order），不得与 AST/RBR/SEC 迁移并发抢跑。

## 4. §4 关键流程增补

### 4.1 Session 8 步交付（新增）

```text
1 选择 Agent（DSH 已注册资源；目录按租户/岗位/授权过滤）
2 创建 Session（身份/租户/roleId/resourceId+attestation/purpose/idempotencyKey）
3 解析版本（Grant 固定；否则租户/池策略；禁 latest）
4 解析依赖（ReleaseManifest → 类型化 entries；mandatory 闭包）
5 权限计算（Release 声明 ∩ Grant 裁剪 ∩ 租户策略；数据范围/执行模式）
6 生成 SessionManifest（签名、Lease ISSUED、nonce、TTL）
7 DSH 装载（验签、按 delivery 下载/注册/连接/应用、PEP 安装；强制项失败不 Ready）
8 Ready 证据签名回传 → EAAGP 校验 → Lease ACTIVE → 会话可用
```

### 4.2 Event 调度（新增）

```text
触发器命中 → 校验订阅 ACTIVE/版本/配额 → dispatchKey 幂等去重
 → 候选池（注册/合规/兼容/Assignment ready/容量）→ LOAD_AWARE 评分
 → 创建 Task(mode=EVENT)+TaskRun(DISPATCHING)（或 AWAITING_REVIEW）
 → 节点轮询领取（二次校验 Assignment）→ 执行/证据 → 输出/失败/死信/复核
```

### 4.3 撤销/停用/终止（新增）

```text
撤销 Grant / 停用订阅 / 到期 / 人工终止
 → 先阻断：Lease/ToolGrant 失效 + revocationEpoch+1 + 推送
 → 再收尾：本地 PEP 拒绝新工具调用 → 安全点（SP0–SP3）
 → partial 标注 + 证据 → TERMINATED / TERMINATED_UNCERTAIN（partial 为标记，不设独立状态；C3）
 → 外部副作用按补偿分类（不自动回滚业务写）
```

### 4.4 审批流程（扩展）

- 三类 kind：`market-listing-review`、`market-agent-grant`、`market-automation-subscribe`；`market-install` 退役。
- 审批绑定 canonical `payloadHash`；参数/范围/版本变化 → 旧审批失效。
- SEC `approvals` 表已有 `approval_type/payload_hash/expires_at`，但**缺创建 API 与 payloadHash/expiry 决策校验**（现状差距），需 SEC 扩展（提案，不改注册表）。

## 5. §5 DSH seam 增补

| 新增能力 | DSH/节点落点 | 说明 |
|---|---|---|
| SessionManifest 获取/验签 | node-agent 新增会话控制 RPC/HTTP；DSH bundle 读取 | 复用现有 node mTLS/控制面 API |
| 会话 overlay | `bundles/session-overlay`（`ctx.on('sdk-preset/bound')` 后安装会话级 allowlist） | TG-11；依赖 agent API（V-01） |
| Skill 内容寻址 | skill provider 按 digest 拉取、复算、只读挂载 | TG-12；不写全局目录 |
| 资源注册/attestation | node-agent 启动注册 + 周期复证 + 心跳容量 | 复用 enrollment/mTLS |
| ToolGrant/本地 PEP | DSH 工具管线 guard + 本地证据签名 | TG-13/DD-26 |
| Ready 证据签名 | node-agent/DSH 资源身份密钥签名并上报 | DD-28 |
| 终止推送 | SSE/long-poll + 续租响应携带 revocationEpoch | ADR-14 |
| 调度下发 | 复用节点轮询 DISPATCHING TaskRun；不新增节点主动拉取协议 | 减少节点改动 |
| 版本化 preset | 编译器生成版本化 preset id；激活证据含 artifactDigest | TG-10 |

## 6. §7 页面与 API 增补（P15～P22 对齐）

| 页面 | 功能 | 主要 API（建议） | Action（提案） |
|---|---|---|---|
| P15 授权管理 | UsageGrant 列表/详情/裁剪/撤销 | `GET/POST /api/v1/market/agent-grants`、`POST .../{id}/revoke` | `mkt.grant.*` |
| P16 自动化订阅 | 订阅生命周期/参数/停用 | `GET/POST/PUT /api/v1/market/automation-subscriptions`、`POST .../{id}/stop` | `mkt.automation.*` |
| P17 执行池与调度策略 | 池/标签/容量/策略/资源 | `GET/POST /api/v1/market/pools`、`GET /pools/{id}/capacity` | `mkt.pool.*` |
| P18 事件任务运行监控 | 队列/运行/调度决策/终止/证据 | `GET /api/v1/market/automation-runs`、`POST .../{taskId}/terminate` | `mkt.automation.read/terminate` |
| P19 人工复核队列 | 高风险复核/通过/驳回/转会话 | `GET /api/v1/market/review-tasks`、`POST .../{id}/decide` | `mkt.automation.review` |
| P20 工具注册表 | 执行模式/执行器/风险/参数约束 | `GET/POST /api/v1/market/tools` | `mkt.tool.read/manage` |
| P21 资源与执行器 | 资源注册/类型/版本/digest/健康/失败诊断 | `GET /api/v1/market/resources`、`GET .../resources/{id}/attestation` | `mkt.resource.read` |
| P22 会话证据 | Manifest/Ready/ToolGrant/执行证据/终止 | `GET /api/v1/market/sessions/{id}`、`GET .../sessions/{id}/manifest` | `mkt.session.read` |
| D01 市场目录 | 已注册资源门禁 | `GET /api/v1/market/dsh/listings` | `mkt.catalog.read` + gate |
| D02 我的岗位 | Grant+池可用 | `GET /api/v1/market/dsh/agents` | `mkt.grant.read` + gate |
| D03 启动会话/装载 | 创建会话/Manifest/Ready | `POST /sessions`、`GET /sessions/{id}/manifest`、`POST /sessions/{id}/ready` | `mkt.session.*` |
| D04 我的申请 | Grant/订阅申请状态 | `GET /agent-grants`、`GET /automation-subscriptions`（mine） | `mkt.grant.read` |
| D05 自动化 | 订阅状态/运行历史/待复核 | `GET /automation-subscriptions`、`GET /automation-runs`、`GET /review-tasks` | `mkt.automation.read` |
| D06 通知与资源状态 | 撤销/终止/降级/资源异常 | `GET /dsh/events`（SSE/long-poll） | resource gate |

- 统一约定沿用：列表 `{items,nextCursor}`、错误 `{error:{code,message,requestId}}`、写操作 `Idempotency-Key`。
- 页面数据来自读模型；权限判定由服务端 PEP；前端不存授权结论（沿用 design-handoff §6）。

## 7. 新增章节建议文本（v1.2 §8～§11）

### §8 自动化与调度（新章节）

1. 对象：AutomationSubscription、ExecutionPool、TriggerDispatch、ReviewTask、TaskBinding。
2. 触发：SCHEDULE/API 一期；MONITOR_EVENT/DATA_ARRIVAL 二期扩展点；`dispatchKey` 幂等。
3. 调度：候选过滤 → `LOAD_AWARE` 评分（负载/队列/亲和/老化/失败惩罚）→ 派发；`dispatchDecision` 证据。
4. 容量/配额：池容量、资源槽位、订阅配额、租户公平；无容量排队+告警+TTL 拒绝。
5. 输出/失败：输出目标、重试、死信、告警；partial 不作为正常输出。
6. 复核：PDP 判定 + `AWAITING_REVIEW` + PEP 阻断 + 通过/驳回/超时。
7. 停用/终止：新任务拒绝 + 运行中立即终止。
8. 指标与告警（建议目标，未实测）：调度延迟、队列深度、容量利用率、拒绝率、死信率。

### §9 资源注册与会话交付（新章节）

1. DSHResource 注册/attestation/门禁/心跳/容量。
2. ReleaseManifest/SessionManifest schema、签名、digest、版本解析、类型化 delivery。
3. SessionLease 激活/续租/撤销/离线 fail-closed。
4. ReadyEvidence schema 与校验。
5. 装载失败矩阵与重试策略。

### §10 授权对象（新章节）

1. UsageGrant 模型/状态机/主体/能力裁剪/数据范围/环境约束/API。
2. AutomationSubscription 模型/状态机/触发器/模板/池/配额/输出/失败/复核/API。
3. 审批 kind 与 payloadHash 绑定；`market-install` 退役。
4. 授权判定顺序与 PEP 执行点；撤销/终止语义。
5. 与 RBAC/ABAC 的关系（治理权限 vs 使用范围）。

### §11 Tool Gateway / ToolGrant / 本地执行（新章节）

1. 三模式与实现归属（TG-13）。
2. ToolRegistry 字段与版本规则。
3. ToolGrant 结构/签发/验签/TTL/次数/撤销。
4. 本地 PEP 参数/路径/命令约束、沙箱、数据外发策略。
5. 网关模式（PDP/PEP/DLP/限流）与连接器模式（mTLS/secret broker）。
6. 签名执行证据与对账。

## 8. 兼容性、迁移与回滚

| 项 | 结论 |
|---|---|
| 与 v1.1 既有章节 | 不删除、不改写既有 1–7 章；新增 8–11 章并修订 §1/§3/§4/§5/§7 的增补点 |
| 与蓝图 v2.0 | 依赖蓝图 v2.1 增补获批；未获批前 v1.2 不生效 |
| 与 D1–D8 / 铁律 | 兼容性扩展（见蓝图增补 §10） |
| 数据库 | additive；不改现有表；跨域表变更单独 ADR/Task Order |
| API | 新增 `/api/v1/market/*`；现有 API 不变；错误码/分页/幂等沿用 |
| 回滚 | feature flag 关闭 MKT/Session/Event/Tool Gateway；表保留不删；旧安装链路只读 |
| 外部副作用 | 技术回滚不等于业务补偿（见 termination 契约） |

## 9. 待决策项

| ID | 事项 | 决策人 |
|---|---|---|
| — | 是否批准技术方案 v1.2 增补与章节结构 | Human + Manager |
| OQ-28/29/30 | 组织岗位、资源 attestation、终止安全点 | SEC + Human |
| OQ-31 | market-install 历史迁移实现 | Manager + SEC |
| OQ-32/33/34/35 | 触发类型/复核/容量/裁剪粒度 | Human + Architect |
| OQ-42/43 | 签名密钥、装载超时/PARTIAL | Human + SEC |
| — | 逻辑表名 vs `market_*` 物理名统一 | Manager/DB 负责人 |
| — | `task.mode`/`task_run` 状态扩展的跨域方案 | Manager + RUN/SEC |

## 10. NOT RUN

- 未修改 `docs/architecture/技术方案.md` 基线；未递增版本。
- 未编写 Migration、未创建表、未实现 API/页面/调度器。
- 未做容量/性能实测；文中指标为建议目标。
- 未评审、未获 Human 批准；所有契约为 `proposed`。
