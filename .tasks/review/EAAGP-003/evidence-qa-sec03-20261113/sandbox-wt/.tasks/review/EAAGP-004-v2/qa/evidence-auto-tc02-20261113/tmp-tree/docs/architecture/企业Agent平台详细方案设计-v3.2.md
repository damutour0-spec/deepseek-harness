# 企业 Agent 平台详细方案设计（v3.2 · 增量）

- 文档状态：DRAFT（v3.2 增量；待 Human/Manager 确认）
- 基准：v3.1（[企业Agent平台详细方案设计-v3.1.md](./企业Agent平台详细方案设计-v3.1.md)）为本文件基础；**v3.2 = v3.1 + 本增量**。
- 变更依据：[ADR-8～14](../adr/README.md)、[架构影响分析](./架构影响分析-v2.1.md)、[技术方案 v1.2](./技术方案.md)、[架构蓝图 v2.1](./架构蓝图.md)。
- 详细契约（proposed）：[`.tasks/review/EAAGP-004-v2/architect/`](../../.tasks/review/EAAGP-004-v2/architect/)。
- 说明：本增量只覆盖 v2.1 新增/变更部分；v3.1 未变章节继续有效。

## 0. v3.2 变更摘要

| # | 变更 | 对应章节 | ADR |
|---|---|---|---|
| 1 | 新增 MKT 市场域（Listing/UsageGrant/AutomationSubscription） | §3.9 | ADR-8、ADR-13 |
| 2 | 新增自动化与调度板块 | §3.10 | ADR-9 |
| 3 | 新增会话资源交付（两级 Manifest + Lease） | §3.11 | ADR-11 |
| 4 | 新增 Tool Gateway / ToolGrant | §3.12 | ADR-12 |
| 5 | 新增 9 张表 | §4.6 | ADR-8～12 |
| 6 | 新增 Session/Event 双流程与状态机 | §5.7 | ADR-8/11/14 |
| 7 | 新增市场/授权/订阅/调度/装载/证据 API | §6.7 | ADR-8～12 |
| 8 | 新增 Principal/Decision v2、ToolGrant、Manifest 签名 | §8.6 | ADR-10/11/12 |
| 9 | 新增 P15～P22 控制台页面 | §9.6 | EAAGP-004-v2 |
| 10 | 实施按 T0～T5 重排 | §13.2 | 架构影响分析 |
| 11 | ADR 索引扩充 | §17.3 | `docs/adr/` |

## 1. 新增功能模块（§3.9～§3.12）

> 各模块的完整数据/API/状态机契约见 Architect 交付，本节只给产品层与边界摘要。

### §3.9 MKT 市场域（ADR-8、ADR-13）
- **Listing / ListingRevision**：只引用 RolePackage/Release/EvaluationRun 的 ID 与 digest，不复制资产。
- **UsageGrant（Session）**：授权主体=组织岗位，长期有效、可撤销；能力在 RolePackage 内只减不增；固定版本；无 per-user 安装。
- **AutomationSubscription（Event）**：触发器 + 任务模板 + 执行池/标签 + 调度/配额/输出/失败/复核。
- 详细契约：[usage-grant-contract.md](../../.tasks/review/EAAGP-004-v2/architect/usage-grant-contract.md)、[automation-subscription-contract.md](../../.tasks/review/EAAGP-004-v2/architect/automation-subscription-contract.md)。

### §3.10 自动化与调度（ADR-9）
- `ExecutionPool`（标签/兼容/容量/租户/策略）。
- 调度：触发器 → dispatchKey 幂等 → 候选过滤 → LOAD_AWARE 评分 → 建 Task/TaskRun。
- 配额/无容量排队/TTL 拒绝；高风险复核（PDP/PEP + AWAITING_REVIEW）；停用/到期即终止。
- 详细契约：[scheduling-and-capacity.md](../../.tasks/review/EAAGP-004-v2/architect/scheduling-and-capacity.md)、[execution-pool-and-dsh-registration.md](../../.tasks/review/EAAGP-004-v2/architect/execution-pool-and-dsh-registration.md)。

### §3.11 会话资源交付（ADR-11）
- `ReleaseManifest`（发布时签名、类型化 entries、不可变）+ `SessionManifest`（每会话裁剪、签名、Lease/nonce/TTL）。
- 装载失败矩阵：强制项失败不 Ready；可选降级显式记录；禁止部分启动后补装。
- 详细契约：[resource-manifest-contract.md](../../.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md)、[ready-evidence-schema.md](../../.tasks/review/EAAGP-004-v2/architect/ready-evidence-schema.md)。

### §3.12 Tool Gateway / ToolGrant（ADR-12）
- 三模式：`GATEWAY`（远程/敏感）、`LOCAL`（DSH 本地执行）、`CONNECTOR`（企业连接器）。
- Gateway 做注册/授权/ToolGrant/审计/撤销；本地工具凭短期 ToolGrant + 本地 PEP + 签名证据。
- 详细契约：[tool-execution-modes.md](../../.tasks/review/EAAGP-004-v2/architect/tool-execution-modes.md)。

## 2. 领域模型新增（§4.6）

| 表 | 关键字段 | 归属 |
|---|---|---|
| `listing` | id、sourceRolePackageId、status、visibility | MKT |
| `listing_revision` | listingId、version、meta、digest、immutable | MKT |
| `usage_grant` | grantId、orgPositionIds、rolePackageRef、capabilitiesSubset、dataScope、status、expiry | MKT/SEC |
| `automation_subscription` | subscriptionId、trigger、template、poolId、quota、output、failurePolicy、status | MKT/AUTO |
| `execution_pool` | poolId、fleetTags、capacity、compatMatrix、tenant | FLT |
| `resource_attestation` | resourceId、certFingerprint、observedDigest、compliance、lastSeen | FLT/SEC |
| `session_manifest` | manifestId、releaseManifestDigest、entriesSubset、leaseRef、nonce、ttl、signature | MKT/DELIV |
| `lease` | leaseId、sessionId、resourceId、grantId、expiry、status | RUN/DELIV |
| `tool_grant` | toolGrantId、sessionId、runtimeToolName、paramConstraints、ttl、signature | MKT/GW |

> 完整字段与约束见 [Architect 数据模型](../../.tasks/review/EAAGP-004-v2/architect/) 与 [技术方案 v1.2 §8](./技术方案.md)。

## 3. 流程与状态（§5.7）

### 3.1 Session 线
```
Listing → 审核 → DSH 发现（已注册资源）→ 组织岗位授权（能力裁剪、长期）
→ market-agent-grant 审批 → Grant ACTIVE → DSH「我的岗位」→ 启动会话
→ Task(mode=SESSION) → Session/TaskRun → 撤权=运行中立即终止
```

### 3.2 Event 线
```
Listing → 审核 → 自动化订阅（触发/模板/池/配额/复核）
→ market-automation-subscribe 审批 → 调度器创建 Task(mode=EVENT)
→ 按负载调度到 DSH 舰队 → 高风险 PDP/PEP → 人工复核 → 生效
→ 停用=运行中立即终止
```

### 3.3 终止状态机（ADR-14）
`ACTIVE → TERMINATING → TERMINATED(partial)`；安全点结束、不硬杀；离线租约到期 fail-closed。

## 4. API 新增（§6.7）

| 分组 | 端点（示例） |
|---|---|
| 市场 | `GET /market/listings`、`GET /market/listings/{id}`、`POST /market/listings`、`POST /market/listings/{id}/submit` |
| 授权 | `POST /market/grants`、`GET /market/grants`、`POST /market/grants/{id}/revoke` |
| 订阅 | `POST /automation/subscriptions`、`GET /automation/subscriptions`、`POST /automation/subscriptions/{id}/stop` |
| 调度 | `GET /automation/pools`、`GET /automation/tasks`、`POST /automation/tasks/{id}/retry` |
| 装载 | `POST /dsh/sessions`、`GET /dsh/sessions/{id}/manifest`、`POST /dsh/sessions/{id}/ready` |
| 证据 | `GET /sessions/{id}/evidence`、`GET /sessions/{id}/lease` |

> 完整请求/响应/错误码见 Architect 契约。

## 5. 安全与权限（§8.6）

- **Principal v2**：新增 `ORG_POSITION`、`DSH_RESOURCE` 主体；服务端权威，请求体只作选择器。
- **Decision v2**：新增 grant/revoke/subscribe/approve/terminate/review/dispatch 类型。
- **ToolGrant**：短 TTL、绑定 session/resource/schema、参数约束。
- **Manifest 签名**：Release/Session/Lease/ToolGrant/Ready 的 Ed25519 密钥与信任库（OQ-42 待定）。
- **撤权联动**：Grant/订阅撤销 → Lease/ToolGrant 失效 → 终止推送。

## 6. 控制台新增页面（§9.6，P15～P22）

| 页面 | 内容 |
|---|---|
| P15 授权管理 | UsageGrant 列表/详情/撤销/能力裁剪 |
| P16 自动化订阅 | 订阅列表/详情/停启/触发器/配额 |
| P17 执行池 | 池/标签/容量/兼容矩阵/资源证明 |
| P18 运行监控 | 队列/运行中/失败/重试/死信/复核入口 |
| P19 复核队列 | 高风险待复核/判定/生效 |
| P20 工具注册表 | 三模式/参数约束/风险 |
| P21 资源/执行器 | DSH 资源注册/attestation/健康 |
| P22 会话证据 | SessionManifest/Lease/装载证据 |

## 7. 实施重排（§13.2，T0～T5）

| 阶段 | 任务 | 责任 |
|---|---|---|
| T0 | 架构影响分析（已完成） | Manager |
| T1 | ADR-8～14 + 蓝图 v2.1（已完成） | Architect |
| T2 | 技术方案 v1.2（已完成） | Architect |
| T3 | 板块影响方案（已完成 9 份） | Architect |
| T4 | 分板块 Task Order | Manager |
| T5 | 实施（另建 Task Order + Human 批准） | Developer |

## 8. ADR 索引（§17.3）

| ADR | 主题 | 文件 |
|---|---|---|
| ADR-8 | Session/Event 双模式与 UsageGrant/Subscription | `docs/adr/0006` |
| ADR-9 | 自动化与调度板块 | `docs/adr/0007` |
| ADR-10 | DSH 资源注册与 attestation | `docs/adr/0008` |
| ADR-11 | 会话资源交付 | `docs/adr/0009` |
| ADR-12 | Tool Gateway / ToolGrant | `docs/adr/0010` |
| ADR-13 | market-install 退役与迁移 | `docs/adr/0011` |
| ADR-14 | 立即终止安全点 | `docs/adr/0012` |

## 9. 未覆盖 / NOT RUN

- 真实签名验签、ToolGrant、本地执行器、KB/Model/Memory 装载：**NOT RUN**，需阶段三设计 + 阶段六联调。
- Event 线原型、P15～P22 高保真：**未实现**（文档已定义）。
- 容量/性能指标为建议目标，**未实测**。
