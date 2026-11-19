# Architecture Design Package — EAAGP-004-v2 Marketplace 阶段三

- 文档状态：`proposed`（阶段三技术架构设计包；**待评审/待批准，不构成设计基线冻结或实施授权**）
- 日期：2026-11-11
- 任务：EAAGP-004-v2（Enterprise Agent Marketplace，按 EAAGP-HAS 六阶段重做，阶段三 技术架构与契约设计）
- 主责：Architect Agent；流程负责人：Manager Agent；下游：阶段四产品—技术联合校验、阶段五 Human 确认与基线冻结
- 依据：[Architect 分工卡](../architect-assignment.md)、[Decision Log](../decision-log.md) A–C 节、[BRB](../business-requirement-brief.md)、[product-mode-integration.md](../product-mode-integration.md)、[session-resource-delivery.md](../session-resource-delivery.md)、[design-handoff.md](../design-handoff.md)、[ARCHITECT-AGENT.md](../../../../docs/collaboration/prompts/ARCHITECT-AGENT.md) §9、[06-DESIGN-COLLABORATION.md](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md) §4 阶段三
- 配套契约（同目录）：[usage-grant-contract.md](./usage-grant-contract.md)、[automation-subscription-contract.md](./automation-subscription-contract.md)、[resource-manifest-contract.md](./resource-manifest-contract.md)、[execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md)、[tool-execution-modes.md](./tool-execution-modes.md)、[ready-evidence-schema.md](./ready-evidence-schema.md)、[scheduling-and-capacity.md](./scheduling-and-capacity.md)、[immediate-termination.md](./immediate-termination.md)、[adr-drafts.md](./adr-drafts.md)、[implementation-slices.md](./implementation-slices.md)

---

## 1. 任务与追踪

| 项 | 内容 |
|---|---|
| Task ID | EAAGP-004-v2（阶段三） |
| 关联 Task Order | **无**（本阶段为设计任务，未下发实施 Task Order；实施须另建并经 Human 批准） |
| Requirement IDs | REQ-MKT-001～010（draft）；追溯补充：BRB PR-25～33、Decision Log D1–D5 / M-01～M-08 / DD-24～DD-31 |
| 基线提交 | `b65b7849e44a5987822241bf86b5e9efe07c8a08`（2026-11-10，分支 `feat/eaagp001-ontology-skill`） |
| 工作区状态 | 提交时有未提交修改：`bundles/permission-pep/{index.js,cordis.patch.yml}`、`bundles/preset-pmc-planning/cordis.patch.yml`；未跟踪：`.tasks/review/EAAGP-004-v2/`、`governance/scripts/demo-*.mjs`。**这些变更非本设计产生，本设计未修改任何生产文件** |
| 调查范围 | `governance/src`、`governance/db`、`bundles/*`、`presets/*`、`node-agent/*`、`mcp-connectors/*`、`docs/adr`、`docs/requirements`、`.tasks/review/EAAGP-004-v2/`（只读） |
| 需要解决的决策 | 见 §4 与 §9 开放决策；TG-10～TG-13 |
| 当前状态 | `proposed`（设计包已提交评审；ADR/契约全部 `proposed`） |

**本设计包回答的问题**：现状与目标差距、需要变化的对象/状态/接口/数据/权限/安全边界、可行方案与推荐、实施顺序与验证、回滚与残余风险。

**明确不做**：不修改生产代码/Migration/SEC 注册表/共享契约/`docs/adr`/PD 文件；不 commit/push；不宣称"设计基线通过"或"实施授权"。

## 2. 已核实现状

### 2.1 现有对象、模块与调用链（证据路径）

| # | 事实 | 证据 |
|---|---|---|
| C-01 | 五层资产模型与岗位四对象已落地：`Asset→AssetVersion→Variant→BuildArtifact→PackageRelease`；`RoleDefinition→RolePackage→BuildArtifact→PackageRelease` | `docs/adr/0003-five-layer-asset-model.md`；`governance/db/migration-v31.sql` |
| C-02 | Assignment 是发布与调度最小权威单元；TaskRun 创建时冻结 Release/Artifact/ContextSnapshot；节点轮询 DISPATCHING | `docs/adr/0005-assignment-authority.md`；`governance/db/migration-v31-assignment-authority.sql`；`node-agent/node-agent.mjs` L566–597 |
| C-03 | DSH 编译产物 preset id 固定为 `preset-${roleId.replace(/\./g,'-')}`，registry default=roleId；`toolAllow` 来自 `asset_version.schema.runtimeToolName`；`skill-registry` 配置传入 `skills` 列表但插件未使用 | `governance/src/compiler.ts` L45–100（尤其 L64/L75/L84）；`bundles/skill-registry/index.js` L27–91 |
| C-04 | Release 已有 Ed25519 签名：payload `{schemaVersion:1, releaseId, artifactId, contentDigest}`，格式 `ed25519:<keyId>:<base64url>`；节点用带外公钥强制验签 | `governance/src/release-signing.ts`；`node-agent/node-agent.mjs` L46–90 |
| C-05 | 现有 `policy_lease` 为 HMAC、动作级、TTL+revoke 的离线授权租约，非会话级/非 Manifest 绑定 | `governance/src/lease-v1.ts`；`governance/db/migration-v31-lease.sql` |
| C-06 | 上下文交付已有 x25519-HKDF-SHA256-AES-256-GCM 加密，绑定 task/assignment/snapshot/runtimeContextHash/expiresAt；可复用为证据/Manifest 传输参考 | `governance/src/context-delivery.ts`；`node-agent/context-delivery.mjs` |
| C-07 | 审批现状：`approval` 表仅 `requester/tool/reason/status`（`approvals.ts`）；`approvals` 表有 `approval_type/payload_hash/expires_at` 与 `approval_decisions`（`migration-v31-detailed.sql`），但 v1 仅 GET/decide，**无创建 API，decide 不校验 payloadHash/expiry/kind** | `governance/src/approvals.ts`；`governance/src/v1.ts` L364–377；`governance/db/migration-v31-detailed.sql` L131–153 |
| C-08 | TaskRun 状态机只有 PENDING/DISPATCHING/RUNNING/PAUSE_REQUESTED/PAUSED/RESUMING/COMPLETED/FAILED/CANCEL_REQUESTED/CANCELLED/ARCHIVED；**无 TERMINATION_*/AWAITING_REVIEW**；节点无终止处理 | `governance/src/fleet-v1.ts` L455–466；`node-agent/node-agent.mjs` L516–564 |
| C-09 | 节点注册链路：enrollment token → `POST /nodes` → mTLS 证书指纹 → 心跳；`node`/`runtime_instance` 存在，**无 DSH 资源实体/attestation 表** | `governance/db/migration-v31-node.sql`；`migration-v31-mtls.sql`；`governance/src/fleet-v1.ts`（enrollment/nodes/runtime-instances）；`node-agent/node-agent.mjs` L440–470 |
| C-10 | Skill 存储：`skill` 表按 name 单行、可原地 PATCH、无 content digest；`skills.ts` 返回 content；`skill-studio` 用 `JSON.stringify` 计算 digest（非 canonical） | `governance/db/schema.sql` L120–130；`governance/src/skills.ts`；`governance/src/skill-studio.ts` L13–15 |
| C-11 | Tool Studio 字段只有 `runtimeToolName/runtimeConfig.riskLevel,timeoutMs,retryCount/concurrencyLimit/sideEffects/inputSchema/outputSchema`；**无 executionMode/executorRef/paramConstraints/compensation/offlinePolicy**；`runtimeToolName` 校验规则已存在 | `governance/src/tool-studio.ts` L17–51；`governance/src/studio-validation.ts` L53 |
| C-12 | `permission-pep` 在 `sdk-preset/bound` 时按 presetId 安装 agent 级 `tools.restrict`/`tools.guard`；可写工具名单含 `write/edit/str_replace_editor/pwsh/bash/run_code` 与动词命名 | `bundles/permission-pep/index.js`；`bundles/permission-pep/README.md` |
| C-13 | `sdk-preset-binding` 在 SDK 路径显式 select preset；DSH 适配器通过 `plugin:mfg/permission-pep/activated` 事件等待激活证据（只证明 PEP 激活，不证明装载完成） | `bundles/sdk-preset-binding/index.js`；`governance/src/dsh-sdk-adapter.ts` L184–200；`node-agent/node-agent.mjs` L213–214 |
| C-14 | 无 MKT 对象/表；无 Grant/Subscription/Pool/DSHResource/组织岗位表；`org_sync_run` 仅同步批次记录；`users` 只有 `dept` | `governance/db/schema.sql`；`migration-v31-orgsync.sql`；grep `listing|subscription|execution_pool|org_position` 无结果 |
| C-15 | 事件证据：`normalized_run_event` + `outbox_events`（事务 Outbox→NATS Relay）+ `authz_log`；`events-v1` 摄入带 node/tenant 鉴权 | `governance/src/events-v1.ts`；`governance/src/outbox.ts`；`governance/db/migration-v31-events.sql` |
| C-16 | 幂等仅 `request_idempotency(key PK)` 全局键，无 tenant/action 维度 | `governance/db/migration-v31.sql` L102–107 |
| C-17 | MCP 工具边界与命名空间：工具统一 MCP；`mcp__<server>__<tool>`、`tool.<system>.<verb>_<noun>`、`db__<source>__<query>` | `docs/adr/0001-mcp-tool-boundary.md`；`docs/adr/0002-tool-namespace.md`；`mcp-connectors/*` |
| C-18 | 现有测试：compiler/release-signing/context-delivery/dsh-sdk-adapter/fleet-auth/outbox/studio-validation 等（`governance/test/*.test.mjs`）；未发现 MKT/Session/Event 相关测试 | `governance/test/` 目录 |

### 2.2 已实现 / 部分实现 / 未实现

| 层 | 状态 |
|---|---|
| 资产/发布/评估/Assignment/上下文交付/证据/审计/Outbox | **已实现并有测试**（C-01/02/04/06/15） |
| 岗位 preset 编译与 PEP 注入 | **已实现**，但版本化与会话 overlay 缺失（C-03/12/13） |
| Skill 内容 | **部分实现**（单行、无 digest、无版本化内容，C-10） |
| Tool 注册 | **部分实现**（无执行模式/参数约束/补偿，C-11） |
| 审批 | **部分实现**（两套表、无创建/校验，C-07） |
| DSH 资源注册/attestation | **未实现**（仅有 node/instance + mTLS，C-09） |
| MKT 对象、Grant、Subscription、Pool、Session/Manifest/Lease、ToolGrant、Ready 证据、调度器、终止语义 | **未实现**（C-14） |

### 2.3 待验证项（不得当作事实）

| # | 待验证 | 影响 |
|---|---|---|
| V-01 | DSH `0.2.1-rc.3` 是否支持会话级/agent 级插件注入、工具调用取消、参数级 guard | TG-11、S8、S4 |
| V-02 | 同一 preset id 在多个 patch/多 artifact 同 profile 下的合并/覆盖语义 | TG-10 |
| V-03 | 生产 `RELEASE_SIGNING_*` 密钥归属与轮换；是否有可用于 Manifest/Lease 的服务端签名密钥 | OQ-42 |
| V-04 | 生产节点 mTLS 与 enrollment 实际配置；`runtime_instance` 与 DSH 进程是否稳定 1:1 | OQ-29 |
| V-05 | `approvals` 表是否已在生产使用、`approval_type` 是否等同 kind | M-05 |
| V-06 | 历史 `market-install` 审批/快照数据位置（现状代码无 MKT 实现） | OQ-31 |
| V-07 | NATS 触发链路与调度器部署形态（现有 `nats.ts` 未在本轮验证） | S6 |
| V-08 | 组织岗位真实数据源（SEC/企业身份） | OQ-28 |

## 3. 问题与约束

### 3.1 业务与技术约束

1. **双模式并存**（M-01）：Session 与 Event 共享上架/审核/目录/证据/审计，但授权对象、审批 kind、就绪语义、终止对象不同。
2. **无 per-user 安装**（M-03）：Session 不产生 InstallSnapshot；必须保留池级部署/可用性证据与 Release 验签。
3. **资源门禁**（PR-28）：只有已注册且合规的 DSH 资源可见市场；未注册不泄露目录。
4. **固定版本**（DD-24）：Grant/订阅固定 Release；禁 latest；客户端不能指定未发布版本。
5. **只减不增**（PR-26）：能力裁剪 = Release 声明 ∩ Grant ∩ 租户策略。
6. **fail-closed**（DD-25）：Tool/Policy/Runtime 缺失 → 不启动；验签/装载失败 → 不 Ready。
7. **立即终止**（M-07）：撤权/停用 → 新任务拒绝 + 运行中按安全点终止 + partial 标记 + 不改写历史。
8. **复用优先**：AST/RBR/SEC/FLT/RUN/EVA 现有能力优先；MKT 不重建资产/发布/审批/部署/秘密存储。

### 3.2 安全、兼容与运维约束

- 不修改 SEC 注册表、共享契约、Migration 入口；新增 Action/kind 一律 `PROPOSED_NOT_REGISTERED`。
- 一切跨域变更先行 ADR/契约（MANAGER §契约先行），实施须 Task Order + Human 批准。
- 一期单租户内部目录（D2），但数据模型带 `tenant_id`，为二期只读共享留扩展点。
- 秘密只存 `secretRef`，不进入 Manifest/Preset/Skill；KB/Model 走 secret broker + 短期 token（DD-27）。
- 离线能力必须有租约/时效/配额/签名边界；高风险无法验证时失败关闭。
- 审计 append-only；导出再授权；证据默认只存哈希。
- 生产依赖固定版本；Migration 必须 additive、可前滚、有备份（现有 `migrations.mjs` 机制）。

### 3.3 明确非范围

- 公开互联网市场、计费分账、跨租户共享（二期）、评价反馈（二期）。
- 任意代码/Bundle 上传执行；打包 MCP Server 在 DSH 内运行；自动回滚外部业务写入。
- 自动扩缩容、多 Artifact 并行、运行中任务热切换（ADR-0005 已明确不承诺）。
- 新增 REQ ID（C5 已由 Manager 确认：以 BRB PR-25～33 + M/DD 追溯）。
- 修改 Product Designer 文件与原型、历史设计包。

## 4. 方案比较与决策建议

> 每项给出方案、代价/风险/兼容性、推荐与决策人。**推荐不是批准**；Human/Manager 决策后方可进入实施。

### 4.1 两级 Manifest 与签名体系

| 方案 | 说明 | 代价/风险 | 兼容 |
|---|---|---|---|
| A（推荐） | ReleaseManifest + SessionManifest 两级，canonical JSON + 域分隔 Ed25519，Lease 绑定 digest/nonce/sequence/epoch | 新增密钥/信任库/版本窗口 | 复用现有 Ed25519/签名格式与 canonicalJson |
| B | 只签 SessionManifest | 丢失发布索引，无法证明来源版本 | 低 |
| C | 复用 HMAC `policy_lease` | 无法跨域验签/密钥分发不安全 | 与 DD-28 冲突 |
| D | 整包 ZIP 签名 | 违反类型化交付/按类型装载 | 与 DD-29 冲突 |

**推荐 A**；密钥用途隔离与轮换为 OQ-42（Human+SEC）。

### 4.2 DSH 资源注册与 attestation（OQ-29）

见 [execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md) §4.2：A（mTLS+节点 Ed25519+tenant 绑定，推荐）、B（仅节点密钥，受限例外）、C（设备合规声明，附加 informational）、D（静态 token，不采用）。**决策人 SEC+Human；本设计不代决策。**

### 4.3 会话 overlay（TG-11）

| 方案 | 说明 | 代价/风险 | 推荐 |
|---|---|---|---|
| A | 新增 `@mfg/session-overlay` bundle，在 agent 绑定后读签名 SessionManifest，按会话过滤工具/技能/上下文 | 依赖 DSH agent API 与 `sdk-preset/bound` 上下文（V-01） | **推荐** |
| B | 每会话写 preset 文件 | 违反 no-global-write、与 TG-10 冲突、可能覆盖 | 否 |
| C | 每会话独立 DSH 进程 | 成本高、与单 active artifact 冲突 | 否（仅隔离要求极高时评估） |
| D | 只靠控制面过滤 | 无法防止本地越权（PEP 缺失） | 否 |

### 4.4 版本化 preset（TG-10）

| 方案 | 说明 | 推荐 |
|---|---|---|
| A | preset id = `preset-${roleId}-${releaseDigest12}`；config 保留 roleId；证据含 presetVersion+artifactDigest；回滚用独立 id | **推荐** |
| B | 单 preset id + 外部映射表 | 无法防覆盖/证据不足，否 |
| C | 每会话临时 preset | 与 DSH 进程模型冲突，依赖 TG-11，否 |

### 4.5 Skill 内容解析（TG-12）

推荐：Skill 发布为不可变版本 + 内容寻址 bundle + canonical `contentDigest`；ReleaseManifest/SessionManifest 双绑定；DSH 下载复算、只读挂载、会话隔离（详见 MKT-ADR-10）。备选（内联 markdown/仅版本号/全局目录复制）均不满足防篡改/隔离。

### 4.6 Tool 实现归属（TG-13）

推荐：DSH 内建=LOCAL（精确名）；业务系统=MCP Connector（CONNECTOR，`mcp__`）；企业原生插件=LOCAL/CONNECTOR；数据库=GATEWAY（`db__`）；远程/SaaS/敏感=GATEWAY；**打包 MCP Server 不作为 DSH 产物下发**（详见 MKT-ADR-11）。

### 4.7 Event 调度与容量（OQ-34）

| 方案 | 说明 | 推荐 |
|---|---|---|
| A | DB 队列 + 单写调度器 + `LOAD_AWARE` 评分 + 优先级/老化；无容量排队+告警+TTL 拒绝；一期不自动扩缩容 | **推荐** |
| B | 绑定固定 Assignment | 违反 M-04 |
| C | 外部编排器/消息队列新建基础设施 | 违反最小依赖，暂不引入 |
| D | 客户端轮询建 Task | 不可控/不可审计 |

### 4.8 立即终止语义（OQ-30）

推荐：先失效 Lease/ToolGrant（epoch+推送）→ 按安全点（SP0–SP3，按工具风险声明）结束 → partial 显式标注 → 副作用按 NONE/IDEMPOTENT/COMPENSATABLE/REQUIRES_MANUAL 处理（不自动回滚业务写）→ 离线短 TTL + 高风险 FORBIDDEN。备选（硬杀/等自然结束/自动回滚）均不可接受。

### 4.9 需要 Human/Manager 决策的事项（不在本包自行决定）

DD-31（部分装载/降级）、OQ-28（组织岗位）、OQ-29（attestation）、OQ-30（安全点/补偿）、OQ-31（market-install 迁移实现）、OQ-32（一期触发类型）、OQ-33（复核策略）、OQ-34（无容量策略）、OQ-35（裁剪粒度）、OQ-37/38（本地工具）、OQ-42（密钥）、OQ-43（装载超时）。

## 5. 目标设计

> 细节以各契约文件为准；本节给出系统级视图与跨契约不变量。

### 5.1 领域对象与不变量

| 对象 | 归属 | 关键不变量 |
|---|---|---|
| `Listing` / `ListingRevision` | MKT | Revision 不可变；来源绑定冻结 RolePackage/Release/Evaluation；发布后改内容=新 Revision |
| `UsageGrant` | MKT | 主体=组织岗位；能力只减不增；固定版本；审批绑定 payloadHash；撤销即终止 |
| `AutomationSubscription` | MKT | 参数变更重新审批；绑定池/标签；幂等去重；无容量不静默丢弃 |
| `ExecutionPool` | **FLT** | 池定义/配置/候选归 FLT（FLT-D1）；AUTO 只调度使用；只调度满足 Assignment ready 的资源 |
| `DSHResource` | **FLT** | 注册+attestation+tenant 绑定；只有 REGISTERED 可见市场 |
| `ReleaseManifest` | MKT/RBR | 发布时不可变签名索引；类型化 entry；无 secret |
| `SessionManifest` | MKT | 每次会话裁剪签名；绑定 ReleaseManifest digest；只减不增 |
| `SessionLease` | MKT | 短 TTL/可续租/绑定 manifestDigest/nonce/sequence/epoch；Ready 后激活 |
| `ToolGrant` | MKT | 短 TTL；绑定 session/resource/tool/schema；本地 PEP 强制 |
| `ReadyEvidence` | MKT/资源 | 签名证据；强制项逐项匹配；校验后才激活 Lease |
| `Task` / `TaskRun` | RUN | Assignment 权威；创建时冻结版本；状态机合法流转 |
| `ReviewTask` | MKT | 高风险复核；PEP 阻断；决策/超时/驳回可审计 |

### 5.2 系统上下文图

```mermaid
flowchart TB
  subgraph Human/Governance
    H[Human]
    MGR[Manager]
  end
  subgraph Console[治理面 Console]
    P[P01-P22 页面]
  end
  subgraph EAAGP[EAAGP 控制面]
    MKT[MKT 域<br/>Listing/Grant/Subscription/Session/Manifest/ToolGrant]
    SEC[SEC 域<br/>SSO/PDP/PEP/审批/审计/密钥]
    RBR[RBR 域<br/>RolePackage/Release]
    AST[AST 域<br/>资产/Artifact/ShareGrant]
    FLT[FLT 域<br/>Node/RuntimeInstance/Assignment]
    RUN[RUN 域<br/>Task/TaskRun/Evidence]
    EVA[EVA 域<br/>评估]
    GW[Gateway<br/>数据出口/脱敏]
    BROKER[Secret Broker]
  end
  subgraph Consumer[消费面]
    DSH[DSH 客户端<br/>已注册资源]
    CONN[企业 Connector<br/>MCP Server]
  end
  subgraph External[外部系统]
    SYS[SAP/MES/QMS/SRM/...]
    KB[知识库/模型端点]
  end
  P --> MKT
  MKT --> SEC
  MKT --> RBR
  MKT --> AST
  MKT --> FLT
  MKT --> RUN
  MKT --> EVA
  DSH -->|mTLS/SSO| MKT
  DSH --> GW
  GW --> SYS
  DSH --> CONN
  CONN --> SYS
  MKT --> BROKER
  BROKER --> KB
```

### 5.3 模块职责与依赖

| 模块 | 职责 | 依赖 | 不负责 |
|---|---|---|---|
| MKT Listing | 上架/Revision/审核/目录/详情 | RBR/AST/EVA/SEC | 资产与发布 |
| MKT Authorization | UsageGrant/审批绑定/撤销/能力投影 | SEC（审批/身份/岗位）、RBR | 身份源 |
| MKT Automation | Subscription/调度绑定（只读） | FLT/RUN/SEC | 任务执行（复核→RUN；Pool→FLT） |
| MKT Delivery | ReleaseManifest/SessionManifest/SessionLease/Ready 校验 | RBR/资源/SEC 密钥 | 装载执行 |
| MKT Tool | ToolRegistry/ToolGrant/证据校验 | Gateway/Connector/本地 PEP | 工具实现 |
| DSH Resource | 注册/attestation/门禁/心跳/容量 | FLT/SEC | 部署 |
| Dispatcher | 触发/去重/队列/评分/派发 | FLT/RUN/池 | 执行 |
| Termination | 撤销/停用/安全点/partial/补偿 | 全部 | 业务补偿自动执行 |
| Console/DSH UI | 页面与交互（PD 主责） | MKT API | 权限判定 |

### 5.4 数据模型 / ER（新增 MKT 表，additive）

```mermaid
erDiagram
  MARKET_LISTING ||--o{ MARKET_LISTING_REVISION : has
  MARKET_LISTING_REVISION ||--o{ MARKET_GRANT : grants
  MARKET_LISTING_REVISION ||--o{ MARKET_SUBSCRIPTION : subscribes
  MARKET_GRANT ||--o{ MARKET_SESSION : authorizes
  MARKET_SUBSCRIPTION ||--o{ MARKET_TRIGGER_DISPATCH : triggers
  MARKET_TRIGGER_DISPATCH ||--o| MARKET_TASK_BINDING : creates
  MARKET_SESSION ||--|| MARKET_SESSION_MANIFEST : signs
  MARKET_SESSION ||--o{ MARKET_LEASE : leases
  MARKET_SESSION ||--o{ MARKET_TOOL_GRANT : tool_grants
  MARKET_SESSION ||--o{ MARKET_TOOL_EVIDENCE : evidence
  MARKET_SESSION ||--o{ MARKET_READY_EVIDENCE : ready
  MARKET_TOOL ||--o{ MARKET_TOOL_GRANT : registry
  FLT_POOL ||--o{ MARKET_SUBSCRIPTION : selected_by
  FLT_DSH_RESOURCE ||--o{ MARKET_SESSION : hosts
  MARKET_TASK_BINDING }o--|| RUN_TASK : references
  MARKET_GRANT }o--|| SEC_APPROVAL : approved_by
  MARKET_SUBSCRIPTION }o--|| SEC_APPROVAL : approved_by
```

**表清单（建议；Migration 未编写）**

| 表 | 用途 | 唯一键/索引要点 |
|---|---|---|
| `market_listing` / `market_listing_revision` | 上架与不可变 revision | `(listing_id, revision_no)` 唯一；`revision_digest` |
| `market_grant` | UsageGrant | `(tenant_id, idempotency_key)`、`(tenant_id, approval_id)` 唯一 |
| `market_subscription` / `market_subscription_revision` | 订阅与审批快照 | `(tenant_id, idempotency_key)`、`(subscription_id, revision_no)` |
| `flt_pool` | 执行池定义/配置（**FLT-D1 归 FLT**；成员动态派生，不物化） | `pool_id`；标签/兼容/容量 |
| `flt_dsh_resource` | 资源注册/attestation/容量（**FLT**） | `resource_id`；`(tenant_id,node_id,runtime_instance_id)` |
| `market_session` / `market_session_manifest` | 会话与签名 Manifest | `session_id`；`manifest_digest` 唯一 |
| `market_lease` | 会话租约 | `(lease_id, sequence)` 唯一；`expires_at` 索引 |
| `market_tool` | ToolRegistry | `(tool_id, tool_version)` 唯一；`runtime_tool_name` 唯一 |
| `market_tool_grant` | ToolGrant | `(tool_grant_id)`；`(session_id, tool_id, jti)` |
| `market_tool_evidence` | 本地证据链 | `evidence_id`；`(session_id, prev_hash)` |
| `market_ready_evidence` | Ready 证据 | `ready_evidence_id`；`(session_id, nonce)` 唯一 |
| `market_trigger_dispatch` | 触发去重/调度 | `dispatch_key` 唯一；`(status, fire_at)` 索引 |
| `market_task_binding` | 与 RUN Task/TaskRun 关联投影 | `task_id` 唯一；`(subscription_id, status)` |
| `market_review_task` | 高风险复核 | `review_task_id`；`(run_id)` |
| `market_idempotency` | tenant+action+key 幂等 | `(tenant_id, action, key)` 唯一 |
| `market_org_position_projection` | 组织岗位只读投影（OQ-28） | `position_id`；`tenant_id` |
| `market_compensation` | 外部副作用补偿记录 | `compensation_id`；`(session_id, tool_id)` |

**Migration 策略（建议，未执行）**：单一 additive migration `db/migration-v31-marketplace.sql`；只建新表/新索引；不改现有表；如需改 `task`/`task_run`/`approvals`，拆成跨域 Migration 并单独 Task Order。回滚：先停 feature flag，再保留表（不 DROP 数据）；备份沿用现有 `.runtime/backups/` 机制。

### 5.5 API 概要（详见各契约）

- 前缀 `/api/v1/market`；统一 `{items,nextCursor}` 与 `{error:{code,message,requestId}}`。
- Listing/Revision/审核/目录/详情：MKT-API 01～20（沿用 design-handoff §1～§3 命名，Session/Event 共享）。
- Grant：`/agent-grants*`（G-01～G-09）。
- Subscription：`/automation-subscriptions*`、`/triggers/{id}:fire`、`/automation-runs*`、`/review-tasks*`（A-01～A-10）。
- Session：`/sessions*`（E-01～E-06）。
- Tool：`/tool-grants`、`/tool-executions`、`/tools`（tool-execution-modes）。
- Pool/Resource：`/pools*`、`/dsh/resources/*`（R-01～R-08）。
- 终止：`/terminate`、`/dsh/events`、`/compensations`（T-01～T-05）。
- 审计：`/audit-events`、`/audit-exports`（MKT-API 19/20）。
- **Action**：`mkt.*`/`dsh.*` 为提案，`PROPOSED_NOT_REGISTERED`，由 SEC 注册（MKT 不写注册表）。

### 5.6 关键时序

**Session 线**

```mermaid
sequenceDiagram
  participant U as 用户(DSH)
  participant D as DSH资源
  participant M as MKT
  participant S as SEC
  participant R as RBR/FLT/RUN
  U->>D: 选择 Agent
  D->>M: POST /sessions (grantId, resourceId, attestation, purpose)
  M->>S: PDP/Grant 校验（ACTIVE/岗位/能力/范围）
  M->>R: 解析 Release/Assignment（固定版本）
  M->>M: 生成 SessionManifest + Lease(ISSUED)
  D->>M: GET /sessions/{id}/manifest
  D->>D: 验签/拉取技能/工具注册/连接 KB/应用 Runtime/安装 PEP
  D->>M: POST /sessions/{id}/ready (签名证据)
  M->>M: 校验 digest/强制项/PEP/资源
  M-->>D: Lease ACTIVE
  D->>M: 工具调用（ToolGrant/证据）
  Note over S,M: 撤销/停用 → Lease/ToolGrant 失效 + 推送 → 安全点终止
```

**Event 线**

```mermaid
sequenceDiagram
  participant T as 触发器
  participant SCH as Dispatcher
  participant M as MKT
  participant R as RUN
  participant N as DSH节点
  T->>M: fire(triggerRef, payload, idempotencyKey)
  M->>M: 校验订阅 ACTIVE/配额/去重(dispatchKey)
  M->>M: 池候选+评分+容量
  M->>R: 创建 Task(mode=EVENT)+TaskRun(DISPATCHING)（或 AWAITING_REVIEW）
  R->>N: 节点轮询 DISPATCHING（Assignment 二次校验）
  N->>R: start/complete/fail + 证据
  R->>M: 状态事件（Outbox）
  M->>M: 复核（如需要）→ 输出投递
```

### 5.7 权限矩阵（提案，`PROPOSED_NOT_REGISTERED`）

| Action | 主体 | 资源 | 说明 |
|---|---|---|---|
| `mkt.catalog.read` | 租户内用户/已注册资源 | Listing | 可见性过滤；隐藏条目 404 |
| `mkt.listing.create/update/submit/unlist` | 发布方 | Listing | 来源校验、Revision CAS |
| `mkt.listing.review` | 审核方（非发布方） | Revision | 职责分离 |
| `mkt.grant.request/read` | 业务用户/岗位成员 | Grant | 能力子集、岗位 |
| `mkt.grant.approve` | 审批人（非申请人） | Grant | payloadHash/职责分离 |
| `mkt.grant.revoke` | 管理员/安全 | Grant | 立即终止 |
| `mkt.automation.subscribe/manage/read` | 业务负责人 | Subscription | 参数变更重审 |
| `mkt.automation.approve` | 审批人 | Subscription | 职责分离 |
| `mkt.automation.review` | 复核人 | ReviewTask | 高风险 |
| `mkt.automation.terminate` | 管理员 | TaskRun | 立即终止 |
| `mkt.pool.read/manage` | 运维/管理员 | Pool | 容量/标签 |
| `mkt.session.create/read/ready/heartbeat/terminate` | 已注册资源/用户 | Session | 资源门禁 |
| `mkt.tool.read/manage/grant/execute` | 管理员/资源 | Tool/ToolGrant | 三模式 |
| `dsh.resource.register/attest` | 资源/管理员 | DSHResource | mTLS+挑战 |
| `mkt.audit.read/export` | 审计员 | Audit | 导出再授权 |
| `mkt.resource.read` | 管理员 | DSHResource | 证明查询 |

**授权判定顺序**（每次工具调用/会话操作）：身份 → 租户 → Grant ACTIVE/岗位 → 固定版本 → 能力子集 → 数据范围 → 执行模式 → PDP 风险/复核 → 配额/终止 → 审计。默认拒绝。

### 5.8 安全与审计

- 身份：SSO/Principal（SEC）；资源身份 mTLS + 节点密钥；两者分离。
- 授权：PDP（SEC）+ PEP（Gateway/本地/Gateway Delegation）；MKT 只做 Grant/订阅语义与资源门禁，不替代 PDP。
- 秘密：仅 `secretRef`；KB/Model 短期 token（secret broker，DD-27）；不落 Manifest。
- 签名：Release/Manifest/Lease/ToolGrant/Ready/证据 Ed25519，purpose 隔离（OQ-42）。
- 审计：上架/审核/敏感查看/申请/审批/下发/装载/工具调用/终止/补偿/导出；append-only；`actor/tenant/request/trace/版本/digest`；导出再授权。
- 防枚举：未注册/隐藏条目返回空列表或统一 404，不泄露存在性。
- 防重放：Manifest/Lease 序列、nonce、jti、revocationEpoch。

### 5.9 非功能与降级（建议目标，非实测）

| 项 | 建议目标 | 降级行为 |
|---|---|---|
| SessionManifest 签发 p95 | ≤300ms | 失败即不创建会话（fail-closed） |
| Session 创建→Ready p95 | ≤120s（含装载） | 超时不 Ready；可重试 |
| Lease TTL / 续租 | 300s / 60% 处续租 | 到期 fail-closed |
| 撤销生效（在线） | ≤5s | 断线 ≤ TTL+60s；高风险 ≤45s |
| 调度延迟 p95 | ≤2s（池≤64、队列≤200） | 无容量排队+告警 |
| 目录查询 p95 | ≤200ms | 降级只读缓存（不替代权限判定） |
| 控制面不可用 | 现有会话运行至 Lease 到期 | 不接受新会话/任务 |
| 审计写入失败 | 业务不显示完全成功 | 回滚或标记待补审计 |

## 6. 实施顺序

1. **先更新 ADR/契约**：MKT-ADR-01～12 全部 `proposed` → Manager 编号 → Human 审批关键项（对象模型、权限、审批 kind、密钥、资源注册、终止语义）。
2. **再建 Task Order**：按 [implementation-slices.md](./implementation-slices.md) 的 S0～S9，每个切片独立 Task Order（Demo、目录、禁止目录、接口影响、验收命令、证据、回滚）。
3. **切片顺序**：S0（运行时基础）→ S1（共享域）→ S2（Grant+资源门禁）→ S3（Session 交付）→ S4（Tool 执行）/S5（Event 订阅）→ S6（调度）→ S7（复核）→ S8（终止安全）→ S9（审计/迁移/对账）。
4. **生产者/消费者顺序**（跨域）：
   - SEC 审批扩展（创建/payloadHash/kind）先于 Grant/Subscription 生效；
   - RUN Task/TaskRun 状态扩展先于终止/复核落地；
   - FLT 资源 tags/capacity/attestation 先于池调度；
   - 组织岗位投影（OQ-28）先于 Grant 正式启用（此前用测试 provider）。
5. **Developer 边界**：每切片一个主责 Developer 端到端交付（UI/API/Service/DB/权限/测试/Demo/证据）；跨域共享表变更由 Manager 协调单独 Task Order，不允许并行改同一迁移。
6. **本阶段不编码**：以上仅为建议顺序；实施须 Human 批准。

## 7. 验证与证据

### 7.1 验证层次

| 层次 | 内容 | 证据级别 |
|---|---|---|
| 契约测试 | Manifest/Lease/ToolGrant/Ready 签名、digest、状态机、错误码、幂等 | E1 |
| 单元测试 | 版本解析、能力交集、调度评分、配额、终止状态机、参数约束 | E1 |
| 集成测试 | 隔离 PostgreSQL + 真实 API + 事件 Outbox；Session/Event 全链路 | E2 |
| 浏览器测试 | Console/DSH 页面状态（正常/空/加载/错误/无权限/UNKNOWN/partial） | E2 |
| 实机测试 | 受控真实 DSH 资源（非生产）：装载、工具、终止、离线 | E3 |
| 安全测试 | 越权、重放、降级、跨租户、未注册资源、篡改 skill/tool/manifest | E2/E3 |

### 7.2 必须覆盖的场景

- **正常**：Session 全链路；Event 全链路；高风险复核通过；升级/新版本；撤权后新任务拒绝。
- **异常**：验签失败、digest 不符、强制项缺失、装载超时、无容量、配额超限、输出失败、死信。
- **越权**：能力裁剪越界、跨租户、未注册资源、职责分离（自批）、ToolGrant 跨 session、模式混淆。
- **并发**：审批与撤销、Ready 与撤销、重复触发、调度器崩溃恢复、配额并发。
- **故障**：控制面不可达（离线 fail-closed）、节点失联、资源 attestation 过期、工具不可取消、补偿失败。
- **证据**：E0（设计）→ E1/E2/E3；未执行项标 `NOT RUN`；Mock/夹具必须标明，不得冒充生产验收。

### 7.3 本合同阶段证据状态

- 本设计包：**E0**（无运行证据）；仅静态代码/文档调查，未执行测试、未连接 DB、未在真实 DSH 上跑。
- 实施后的验收命令与证据路径由各 Task Order 定义（当前 `NOT RUN`）。

## 8. 回滚与残余风险

### 8.1 技术回滚

| 变更 | 回滚 |
|---|---|
| 新 MKT 表/索引（additive） | 停 feature flag → 保留表不删；必要时 `DROP` 需单独审批与备份 |
| 新 API/页面 | feature flag 关闭入口；旧路径保留 |
| 版本化 preset（S0） | 关闭 `runtime.versionedPreset`，回退旧 preset id；旧 artifact 仍可读 |
| Session overlay | 关闭 `runtime.sessionOverlay`，回退 preset 基线 allowlist（功能降级，安全边界仍需 PEP） |
| 调度器 | 关闭 `market.event.dispatch`，排空队列；订阅置 PAUSED |
| 终止推送 | 关闭推送仍保留 TTL fail-closed（不可关闭安全兜底） |
| 审批 kind 扩展 | SEC 侧回退注册（历史数据只读保留） |

### 8.2 数据与外部业务影响

- **技术回滚 ≠ 业务补偿**：已发生的外部副作用（消息/工单/通知）无法通过回滚代码消除，必须按补偿策略/人工处理（immediate-termination §6）。
- 已签发的 Grant/Subscription 撤销是业务回滚手段；已完成的 TaskRun/证据不改写。
- 历史 `market-install` 快照保留只读，不迁移为 Grant/Subscription；避免"回滚"造成审计断链。
- 密钥泄露回滚：吊销 keyId → 信任库移除 → 现有 Lease 在 TTL 内失效；需安全事件流程。

### 8.3 残余风险与未覆盖项

| 风险 | 影响 | 缓解/后续 |
|---|---|---|
| DSH agent 级 API/工具取消能力未验证（V-01） | TG-11/S8/S4 可能需调整实现 | S0 先做能力探测；备选每会话进程隔离（成本高） |
| 同 preset id 合并语义未知（V-02） | TG-10 方案可能需调整 | S0 实验验证；必要时 profile 隔离 |
| OQ-28/29/30/31/32/33/34/35/37/38/42/43 未决 | 契约字段/流程可能变化 | 各契约已标开放决策；阶段四联合校验逐项收敛 |
| 组织岗位数据源缺失 | Grant 主体无法真实落地 | 先可插拔 provider + 测试夹具；不得冒充真实身份 |
| 调度容量无生产数据 | 建议目标未实测 | 实现后压测；不宣称达标 |
| 跨域共享表变更（task/task_run/approvals） | 实施依赖多域协调 | Manager 拆 Task Order；MKT 用投影规避部分变更 |
| 历史 MKT 数据不存在 | OQ-31 迁移范围可能为空 | Manager/SEC 核实；历史只读视图按需 |
| 密钥运维/信任库轮换 | 可用性/安全风险 | OQ-42 决策 + 运维流程；重叠窗口 |
| 一次性交付过大 | 切片风险 | 按 S0～S9 独立 Task Order，逐片验收 |

## 9. 评审记录

| 评审方 | 状态 | 意见 | 处理 |
|---|---|---|---|
| Manager（流程/完整性） | 待评审 | — | — |
| Product Designer（产品—技术联合校验） | 待评审（阶段四） | — | — |
| Full-stack Developer（可实施性） | 待评审 | — | — |
| QA / Reviewer（可测试性） | 待评审 | — | — |
| Specialist（SEC/DB/Runtime，如需） | 未启动 | — | — |
| Human（重大架构/核心数据/重要权限） | **待审批** | — | — |

> 本设计包当前状态 `proposed`。未完成阶段四联合校验、未经 Human 确认、未冻结设计基线、未获实施授权；不得据此编码、发布或宣称已验收。

---

## 10. 平台级扩展（2026-11-11 追加，Manager 分工卡 §7）

### 10.1 背景与新增交付物

[架构影响分析-v2.1](../../../../docs/architecture/架构影响分析-v2.1.md) 已 **CONFIRMED**：EAAGP-004-v2 触发的不是 Marketplace 单板块功能，而是**平台级架构变更**；产品细节迭代暂停，先做 ADR + 蓝图 v2.1 + 技术方案 v1.2 + 板块影响方案。本设计包在原有 11 份之外追加：

| 交付物 | 内容 | 状态 |
|---|---|---|
| [adr-drafts.md](./adr-drafts.md)（追加平台 ADR-8～14） | 双模式与使用权对象、自动化与调度、资源注册、会话交付、Tool Gateway、market-install 退役、立即终止 | 全部 `proposed` |
| [blueprint-v2.1-changes.md](./blueprint-v2.1-changes.md) | 蓝图 v2.0 → v2.1 增补提案（§6 Listing、§7.4 升格自动化与调度、§7.7 资源注册、§8.4 Tool Gateway、§9.6 授权对象、§12 选型） | 增补提案，不改基线 |
| [tech-solution-v1.2-changes.md](./tech-solution-v1.2-changes.md) | 技术方案 v1.1 → v1.2 增补（新增 §8～§11 章节、9 张必增表 + 支撑表、API、页面 P15～P22） | 增补提案，不改基线 |
| [module-impact-plans/](./module-impact-plans/) | AST、RBR、SEC、FLT、RUN、EVA、UI、MKT、Runtime/DSH 逐板块影响方案（各含 6 项要求与 C 门禁评估） | `proposed` |
| 本设计包 §1–§9 | 原有 EAAGP-004-v2 技术架构与 11 项契约 | 仍为 `proposed` |

- **蓝图 v2.0 已锁定**：本设计包**未修改** `docs/architecture/架构蓝图.md`、`技术方案.md`；版本递增（v2.1/v1.2）与 ADR 审批由 Manager 组织。
- 任务重排按 T0→T5：T0 影响分析（已完成）→ **T1 ADR + 蓝图 v2.1（本包）** → **T2 技术方案 v1.2（本包）** → **T3 板块影响方案（本包）** → T4 分板块 Task Order（Manager）→ T5 实施（另建 Task Order + Human 批准）。

### 10.2 各板块影响结论汇总

| 板块 | 主要变更 | 是否触发已冻结设计（C-01～C-07）返工 | 关键依赖/待决 |
|---|---|---|---|
| AST | Skill 内容寻址、closure/artifact digest 暴露、ShareGrant 语义对齐、Action 扩展 | **否**（增量扩展；C-04 需语义对齐/H-SEC-02 扩参） | OQ-28、内容存储选型 |
| RBR | ReleaseManifest 生成钩子、版本解析依据、preset 版本化（TG-10） | **否**（C-06 消费方；需确认 closure digest 输出） | OQ-42、Manifest 归属 |
| SEC | **影响最大**：Principal/Decision v2、Action/kind 注册、审批创建与校验、PEP 判定点、审计、密钥信任库 | **否结构性返工，但 C-02 大概率需 v2 扩展；C-04 需扩参** | OQ-28/29/30/42、C-01～C-07 增量复核 |
| FLT | DSHResource 注册/attestation、心跳 v2、资源状态与接单联动、池候选查询 | **否**（C-02 资源 Principal 对齐、C-04 撤权对齐） | OQ-29、节点协议 |
| RUN | TaskRun 状态机 v2（复核/终止）、Task 绑定、终止/复核证据 | **否**（跨域 `task`/`task_run` 扩展需单独 ADR/Task Order） | OQ-30/33、`task.mode` 方案 |
| EVA | 评估绑定投影、stale/不足判定权威、Grant/订阅绑定 evaluationDigest | **否**（消费方；C-06 已要求同 digest） | H-06、OQ-33 |
| UI | P15～P22 + D01～D06 新增页面、新状态/错误/权限投影、legacy P08～P13 降级 | **否**（消费方） | Manager C4、PD 高保真待补 |
| MKT | Listing/Grant/Subscription/Session/Manifest/ToolGrant（A5/A6/FLT-D1 拆分：Pool→FLT、Lease→DELIV、复核/终止→RUN） | **否**（C 门禁新消费方/扩展触发点） | OQ-28/29/30/31/32/33/34/35/42/43 |
| Runtime/DSH | TG-10/11/12/13 实现、资源注册、Manifest Loader、Ready 签名、ToolGrant/本地 PEP、终止/离线 | **否**（但强依赖 DSH 能力验证 V-01/V-02） | OQ-30/37/38/42/43 |

### 10.3 C-01～C-07 冻结契约影响结论（供 Manager 决策）

**总体结论**：本次平台级扩展**不触发 EAAGP-001/002/003 已冻结设计的结构性返工**；但会触发 5 类**增量门禁变更**，建议 Manager 立项一次"C-01～C-07 增量复核（v2 扩展）"，逐项确认扩展方式后更新门禁结论，而不是推翻既有 PASS/DESIGN_ALIGNED 结论。

| 门禁 | 影响 | 建议处置 | 是否需要 Manager/Human 决策 |
|---|---|---|---|
| C-01 Action 命名与唯一注册表 | 新增 `mkt.*`/`dsh.*`（约 25 个）+ 3 类审批 kind + `market-install` 退役标记 | SEC 注册表**追加**；MKT 只提案；对账清单逐条核验 | 是（注册批次/aliasVersion） |
| C-02 Principal/Decision 统一 Schema | 新增 `ORG_POSITION`/`DSH_RESOURCE` 主体、grant/subscribe/review/terminate 决策类型 | 建议**向后兼容 v2**（旧字段保留）；若 schema 封闭枚举则需版本化扩展 | **是（最可能需要返工评估）** |
| C-03 审批聚合/状态/一次性消费 | 新 kind 复用审批生命周期；payload schema 家族扩展；nonce 消费映射 | **复用**现有框架；仅注册新 kind/payload 校验 | 是（kind 枚举/审批映射） |
| C-04 ShareGrant 与已部署实例政策 | UsageGrant 新增会话使用权；运行中会话/DSH 资源撤权超出现有四项参数 | **不返工实现**；H-SEC-02 **扩参**覆盖运行中会话/资源 | **是（Human 补参）** |
| C-05 幂等唯一键与 canonical 向量 | MKT 对象幂等键、payloadHash、Manifest/Lease/ToolGrant digest | 复用六段键规则；共享向量**新增 MKT 用例** | 是（Manager 固化向量） |
| C-06 权威依赖闭包与 Artifact digest | ReleaseManifest/SessionManifest/Grant 必须引用 RBR/AST 权威 digest | **消费方强约束**；确认 AST/RBR 输出 closure/manifest 级 digest | 是（AST/RBR 输出确认） |
| C-07 共享文件与 Migration 串行顺序 | 新增 MKT/FLT/SEC/RUN Migration 与共享表扩展 | 加入共享串行顺序；禁止并发抢跑 | 是（Manager 更新顺序） |

**建议给 Manager 的决策**：以"增量复核 + 新增门禁项"方式处理，不重做已 PASS 设计；其中 **C-02、C-04** 需 SEC/Human 明确扩展口径，其余为注册/向量/顺序的机械扩展。

### 10.4 TG-10～TG-13（状态不变）

| ID | 状态 | 说明 |
|---|---|---|
| TG-10 版本化 preset | 设计层已关闭（proposed） | 平台 ADR-11/RT-EXT-01；实现待 V-02 验证 |
| TG-11 会话 overlay | 设计层已关闭（proposed） | 平台 ADR-11/RT-EXT-02；实现待 V-01 验证 |
| TG-12 Skill 内容解析 | 设计层已关闭（proposed） | 平台 ADR-11/AST-EXT-01/RT-EXT-04 |
| TG-13 Tool 实现归属 | 设计层已关闭（proposed） | 平台 ADR-12/RT-EXT-05 |

### 10.5 平台级 NOT RUN

- 未修改蓝图 v2.0/技术方案 v1.1 基线；未递增版本；未合入 ADR-8～14。
- 未修改任何板块生产代码/Migration/共享契约/SEC 注册表/PD 文件。
- 未执行板块影响方案中的任何实施/测试/迁移；所有平台级交付为 `proposed`。
- C-01～C-07 返工结论为 Architect 建议，最终由 Manager/SEC/Human 判定。

---

## 附录 A：开放决策清单（供 Manager 组织）

| ID | 事项 | 本文建议 | 决策人 | 阻塞 |
|---|---|---|---|---|
| OQ-28 | 组织岗位数据源/人员归属 | SEC 权威 + MKT 只读投影 | SEC + Human | BLOCKER |
| OQ-29 | DSH 资源注册/attestation | mTLS+节点密钥+tenant 绑定；合规声明 informational | SEC + Human | BLOCKER |
| OQ-30 | 安全点/工具中断/补偿/partial | SP0–SP3 + 显式 partial + 补偿分类 | Human + SEC | BLOCKER |
| OQ-31 | `market-install` 退役迁移 | 历史只读、不迁移、不伪造等价物；SEC 只读视图 | Manager + SEC | Major |
| OQ-32 | 一期触发类型 | SCHEDULE + API 先行 | Human + Architect | Major |
| OQ-33 | 高风险复核策略 | PDP 判定 + SLA + 超时不过期生效 | Human + SEC | Major |
| OQ-34 | 无容量策略 | 排队+告警+TTL 拒绝；不自动扩缩容 | Human + Architect | Major |
| OQ-35 | 裁剪粒度/默认最小集 | 四维独立、显式 allowlist、默认空 | Human + SEC | Major |
| OQ-36 | 强制/可选清单 | Role/Skill/Tool/Policy/Runtime 强制；KB/Memory 可选；Model 视声明 | Human | Major |
| OQ-37/38 | 本地工具范围/参数约束/证据/离线 | 受管设备/专用 worker；白名单+哈希证据；高风险禁离线 | Human + SEC | Major |
| OQ-42 | Manifest/Lease/ToolGrant 密钥 | 复用 Ed25519、purpose 隔离、信任库轮换 | Human + SEC | Major |
| OQ-43 | 装载超时/重试/PARTIAL | 120s；换 nonce 重试 ≤3；可选降级显式 | Human | Major |
| DD-31 | 部分装载/降级 | 强制失败不 Ready；可选失败显式 DEGRADED | Human（PENDING） | Blocker（设计口径） |

## 附录 B：TG-10～TG-13 状态

| ID | 状态 | 结论/落点 | 证据 |
|---|---|---|---|
| TG-10 版本化 preset | **设计层已关闭（proposed）**，实现待验证 | preset id 含 releaseDigest；证据含 presetVersion/artifactDigest；回滚独立 id | MKT-ADR-08；§5.3；V-02 |
| TG-11 会话 overlay | **设计层已关闭（proposed）**，依赖 DSH 能力验证 | 新增 `@mfg/session-overlay`，读签名 SessionManifest，会话级仅减不增；不写全局目录 | MKT-ADR-09；V-01 |
| TG-12 Skill 内容解析 | **设计层已关闭（proposed）** | 不可变 skillVersion + 内容寻址 bundle + canonical contentDigest；Manifest 双绑定；DSH 复算 | MKT-ADR-10；C-10 |
| TG-13 Tool 实现归属 | **设计层已关闭（proposed）** | DSH 内建 LOCAL；业务系统 MCP Connector CONNECTOR；远程/敏感 GATEWAY；打包 Server 不下发 DSH | MKT-ADR-11；C-11/C-17 |

## 附录 C：NOT RUN 清单

- 未修改任何生产代码、Migration、SEC 注册表、共享契约、`docs/adr`、PD 文件。
- 未执行任何测试（单元/集成/浏览器/实机）、未连接数据库、未启动服务、未在真实 DSH 上验证。
- 未创建 Task Order、未 commit/push、未发布。
- 未获得阶段四联合校验、Human 审批、设计基线冻结。
- 所有容量/性能指标为**建议目标**，未实测。
- 所有 ADR/契约状态为 `proposed`；无 `accepted` 记录。
