# ADR 草案集（全部 `proposed`，待 Manager 编号与 Human 审批）

- 文档状态：`proposed`（EAAGP-004-v2 阶段三架构决策草案；**未经批准，不构成架构事实或实施授权**）
- 日期：2026-11-11
- 主责：Architect Agent；编号/流转：Manager Agent；审批：Human（重大架构、核心数据、重要权限）
- 说明：本文件只提供**草案编号建议**（`MKT-ADR-01`～`12`）；正式编号写入 `docs/adr/` 前不得视为已接受。所有草案状态均为 `proposed`，不得自行改 `accepted`。
- 关联：[architecture-design-package.md](./architecture-design-package.md) §4、各契约文件。

---

## MKT-ADR-01：双模式对象模型（UsageGrant vs AutomationSubscription）

- 状态：`proposed`
- 背景：Marketplace 原单链路"申请→审批→InstallSnapshot→ready→使用"无法同时表达"会话使用权"与"自动化订阅权"（M-01）。
- 决策：引入 `UsageGrant`（Session，主体=组织岗位）与 `AutomationSubscription`（Event，主体=业务负责人/部门 + 执行池）两个独立对象；共享上架/审核/目录/证据/审计；**Session 不产生 per-user InstallSnapshot**（M-02/M-03）。
- 备选：A) 保留单一 InstallSnapshot 加 `mode` 字段（语义混淆、职责不清）；B) 两套完全独立系统（重复建设，违反 REQ-MKT 目标）。
- 后果：正——职责清晰、可分别撤销/停用；负——新增对象与 API、审批 kind 拆分、旧安装页降级为 Event/部署参考（C4 已由 Manager 确认）。

## MKT-ADR-02：三类审批 kind 与 `market-install` 退役迁移

- 状态：`proposed`
- 背景：M-05 确认 `market-listing-review` / `market-agent-grant` / `market-automation-subscribe` 分离，`market-install` 退役；SEC 注册表不可由 Architect 修改。
- 决策：新对象使用新 kind；`market-install` 不新建；历史审批/快照**只读保留**，不迁移为 Grant/Subscription，不伪造等价物；SEC 侧需扩展"按 kind 查询/创建/payloadHash 校验"（当前 `governance/src/v1.ts` L364–377 缺创建与校验）。MKT 只标 `PROPOSED_NOT_REGISTERED`。
- 备选：映射历史 kind 到新 kind（会造成语义/审计失真，不采用）。
- 后果：正——审计连续、职责分离；负——SEC 需迁移与查询扩展，历史页面需只读视图（OQ-31 由 Manager/SEC 决定实现细节）。

## MKT-ADR-03：两级签名 Manifest 与短租约

- 状态：`proposed`
- 背景：DD-29 要求 ReleaseManifest（发布时不可变签名）+ SessionManifest（每会话裁剪签名）；DD-28 要求 Ready 证据可验证；现有仅 Release 级 Ed25519 签名与 `policy_lease` HMAC（`release-signing.ts`/`lease-v1.ts`）。
- 决策：新增 `eaagp.release-manifest/v1` 与 `eaagp.session-manifest/v1`；canonical JSON + digest + 域分隔 Ed25519 签名；SessionLease 绑定 manifestDigest/nonce/sequence/revocationEpoch；Ready 证据签名后校验再激活 Lease；密钥按 purpose 隔离（OQ-42）。
- 备选：A) 只签名 SessionManifest（丢失发布时索引）；B) 复用 HMAC（无法跨域验签、密钥分发不安全）；C) 整包 ZIP 签名（违反类型化交付）。
- 后果：正——端到端可验证、可重放防护；负——新增密钥运维、信任库分发、版本兼容窗口（详见 resource-manifest 契约）。

## MKT-ADR-04：DSH 资源注册与 attestation

- 状态：`proposed`（OQ-29 BLOCKER，最终机制待 SEC/Human）
- 背景：M-03 要求只有已注册 DSH 资源可见市场；现有只有 node/runtime_instance + enrollment token + mTLS 证书指纹，无资源实体/证明。
- 决策（建议）：新增 `DSHResource`；注册 = mTLS 证书 + 节点 Ed25519 身份密钥挑战响应 + tenant 绑定；设备合规声明作为附加证据（默认 informational）；资源门禁作用于全部 `/market/dsh/*`；未注册列表返回空、动作返回 403；周期复证；暂停/吊销级联 Lease/ToolGrant。
- 备选：仅节点密钥（B）、仅设备声明（C）、静态 token（D）。B 作受限例外，C 作附加，D 不采用。
- 后果：正——满足 PR-28、可审计；负——密钥/证书生命周期与运维成本；需 SEC 确认合规声明是否作为硬门禁。

## MKT-ADR-05：Tool 三执行模式与 ToolGrant/本地 PEP

- 状态：`proposed`
- 背景：DD-26 确认 GATEWAY/LOCAL/CONNECTOR 三模式；现有 Tool 只有 `runtimeToolName`/riskLevel，无 executionMode/executorRef/参数约束/补偿；本地执行无法由 Gateway 事后强制。
- 决策：ToolRegistry 固化 `executionMode + executorRef + schemaDigest + paramConstraints + compensation + offlinePolicy`；统一 ToolGrant（短 TTL、绑定 session/resource/tool/schema、签名、jti、maxInvocations）；本地 PEP 不可绕过 + 参数/路径/命令约束 + 签名执行证据链；高风险逐次审批/专用资源。
- 备选：A) 全部走 Gateway（本地能力丢失、离线不可用）；B) 仅本地白名单（无证据、不可审计）；C) 两套独立授权（重复）。
- 后果：正——三模式统一语义、可审计、可离线；负——DSH 侧需要 overlay/PEP 扩展（TG-11），工具注册数据需补字段（TG-13）。

## MKT-ADR-06：ExecutionPool 与负载感知调度

- 状态：`proposed`
- 背景：M-04 要求 Event 绑定池/标签按负载动态分配；现有节点按 Assignment 轮询，无池/队列/调度器。
- 决策：新增 `ExecutionPool`（标签、兼容矩阵、容量、租户、策略）与 `market_trigger_dispatch` 队列；`LOAD_AWARE` 评分 + 优先级 + 老化；去重键保证至多一次建 Task；无容量排队+告警+TTL 拒绝；一期不自动扩缩容；调度器单写 + `SKIP LOCKED`/advisory lock。
- 备选：A) 直接绑定固定 Assignment（违反 M-04）；B) 引入外部队列/编排器（新基础设施，违反最小依赖）；C) 客户端轮询建 Task（不可控/不可审计）。
- 后果：正——可解释、可恢复；负——新增调度器进程/组件与容量运维；需 RUN 域 TaskRun 状态扩展（AWAITING_REVIEW/TERMINATION_*）。

## MKT-ADR-07：立即终止语义（安全点/partial/补偿/离线）

- 状态：`proposed`（OQ-30 BLOCKER；M-07 目标已确认，机制待 Human/SEC）
- 背景：M-07 要求撤权/停用后运行中任务立即终止；现有 TaskRun 仅 `CANCEL_REQUESTED→CANCELLED`，无安全点/partial/补偿/离线语义。
- 决策：`TERMINATION_REQUESTED → TERMINATING → TERMINATED / TERMINATED_UNCERTAIN`（partial 为标记 `termination.partial.isPartial`，**不设**"部分完成"独立状态；C3）；安全点 SP0–SP3 按工具风险声明；先失效 Lease/ToolGrant（epoch）再按安全点结束；partial 显式标注、不改写已完成事实；外部副作用按 NONE/IDEMPOTENT/COMPENSATABLE/REQUIRES_MANUAL 处理，不自动回滚业务写；离线短 TTL + 高风险 FORBIDDEN + fail-closed。
- 备选：A) 硬杀进程（副作用未知、证据丢失）；B) 等任务自然结束（违反 M-07）；C) 自动回滚外部写（不可靠、越权）。
- 后果：正——安全、可审计、可恢复；负——需要 DSH 工具取消能力（待验证）、补偿流程与人工队列。

## MKT-ADR-08：版本化 preset（TG-10）

- 状态：`proposed`
- 背景：`compiler.ts` 生成的 preset id 固定为 `preset-${roleId}`，preset identity 不编码 release/digest；同一 roleId 的多个 Release 在同节点/同 profile 可能覆盖或无法证明激活的是哪个版本；激活证据只带 presetId（`dsh-sdk-adapter.ts` L184–200、`node-agent.mjs` L213–214）。
- 决策（建议）：preset id 版本化 = `preset-${roleId}-${releaseDigest.slice(0,12)}`；preset config 内保留 `roleId` 用于授权/展示；激活证据必须返回 `{presetId, presetVersion, artifactDigest}`；同一 presetVersion 不同 digest 拒绝激活；回滚使用独立 preset id，不覆盖。旧 artifact 保留 legacy 兼容读取。
- 备选：A) 保持单 preset id + 外部映射表（无法防止覆盖/证据不足）；B) 每会话临时 preset（与 DSH 进程模型冲突，依赖 TG-11）；C) 每角色单 profile（多版本不可共存）。
- 后果：正——多版本可共存、证据精确、无静默覆盖；负——profile/preset 管理更复杂，需要编译/节点/证据同步改造；需确认 DSH 对同 id 不同 patch 的合并语义（待验证）。

## MKT-ADR-09：会话级 overlay 插件（TG-11）

- 状态：`proposed`
- 背景：`skill-registry` provider 是全局的且**忽略 `config.skills`**（`bundles/skill-registry/index.js` 只读 registryUrl；`compiler.ts` L84 却传入 skills 列表）；`permission-pep` 在 `sdk-preset/bound` 时按 presetId 安装 agent 级 restrict/guard（`bundles/permission-pep/index.js` L65–67），无会话级授权子集。
- 决策（建议）：新增 `@mfg/session-overlay` bundle：在 agent 绑定后读取本会话签名 SessionManifest（由 node-agent 经受信通道提供并验签），安装会话级工具 allowlist（与 preset 基线取交集）、Skill provider 过滤（按 skillId+digest，忽略未授权）、上下文/数据范围过滤；不写全局 skill 目录、不跨会话泄漏；Manifest 验签失败 → fail-closed 不装载。
- 备选：A) 每会话写 preset（违反 no-global-write，且与 TG-10 冲突）；B) 每会话独立 DSH 进程（成本高，与单 active artifact 约束冲突）；C) 仅在控制面过滤（无法防止本地越权）。
- 后果：正——满足 M-02/PR-26、会话隔离；负——依赖 DSH agent 级 API 与 `sdk-preset/bound` 携带会话上下文（待验证）；新增 bundle 维护成本。

## MKT-ADR-10：Skill 内容寻址与解析（TG-12）

- 状态：`proposed`
- 背景：`skill` 表按 name 单行、可原地 PATCH、无 content digest（`schema.sql` L120–130、`skills.ts` PATCH）；`skill-registry` 返回 content 无 digest；`skill-studio` 的 digest 用 `JSON.stringify` 非 canonical；ReleaseManifest 的 SKILL 目前只有 assetId 列表，无法绑定内容。
- 决策（建议）：Skill 发布为不可变 `skillVersion`（skillId@version + content bundle）；bundle = `{schemaVersion, skillId, version, files[{path,mediaType,digest,size}], entry, invocation, dependencies[], scripts[]}`，`contentDigest = sha256(canonical(bundle))`；ReleaseManifest SKILL entry 带 `contentDigest/entry/filesDigest`；SessionManifest 固定版本+digest；DSH 下载后复算 digest、只读挂载、会话隔离注册；legacy `/skills` 名称读取保留但标 `LEGACY_UNVERSIONED`，不得用于新 ReleaseManifest。
- 备选：A) 继续内联 markdown（无法内容寻址/防篡改）；B) 仅加版本号不加 digest（无法验证内容）；C) 每会话复制到全局目录（跨会话污染）。
- 后果：正——可验证、多版本共存、防篡改；负——需要 blob 存储/内容寻址服务与发布流程改造；skill 内容迁移需单独 Task Order。

## MKT-ADR-11：Tool 实现归属（TG-13）

- 状态：`proposed`
- 背景：ADR-0001 定 MCP 工具边界，ADR-0002 定命名空间；现状 Tool 无 executionMode/executorRef，`compiler.ts` 只用 `schema.runtimeToolName`；`mcp-connectors/*` 为企业侧 Python Server；"打包 MCP Server"归属未定。
- 决策（建议）：DSH 内建工具 = `LOCAL`（保留精确名，无 `tool.` 前缀）；业务系统 = MCP Server，跑在 connector 宿主侧，`CONNECTOR`，命名 `mcp__<server>__<tool>`；企业原生插件 = `LOCAL`/`CONNECTOR` 按副作用，命名 `tool.<system>.<verb>_<noun>`；数据库直达 = `GATEWAY`，`db__<source>__<query>`；远程 SaaS/敏感出口 = `GATEWAY`。**打包 MCP Server 不作为 DSH 产物下发**；一个 tool 版本一个模式、不可运行期切换；命名空间冲突注册失败。
- 备选：A) 允许 DSH 内嵌运行打包 MCP Server（引入代码执行面/沙箱/签名新要求，不在一期）；B) 全部 MCP（不满足 DSH 内建与本地工具需求）；C) 全部 Gateway（丢失本地/离线能力）。
- 后果：正——归属清晰、与 ADR-0001/0002 一致、可校验；负——ToolRegistry 需扩展字段与迁移；嵌入式 Server 需求需另立 ADR。

## MKT-ADR-12：MKT 数据归属、投影边界与幂等

- 状态：`proposed`
- 背景：MKT 对象未实现（`governance/db/schema.sql` 无 MKT 表）；`request_idempotency` 为全局 key；系统有多套近似对象（`task` vs `task_run`、`approval` vs `approvals`）；组织岗位无数据源。
- 决策（建议）：MKT 在治理面 PG 新增 `market_*` 表（additive，不改现有表）；Listing/Revision/Grant/Subscription/Pool/Resource/Session/Manifest/Lease/ToolGrant/Evidence 归 MKT；Task/TaskRun 归 RUN，MKT 只存 `market_task_binding` 投影；审批归 SEC，MKT 存 approvalId + payloadHash 快照；新增 `market_idempotency`（tenant+action+key 唯一）；事件走现有 outbox；组织岗位采用 SEC/企业身份权威投影（OQ-28）。
- 备选：A) 复用 `task`/`approval` 表加字段（与跨域契约冲突、污染 RUN/SEC）；B) 独立 MKT 数据库（跨域事务/一致性成本高）；C) 把 Task 也归 MKT（破坏 RUN 权威）。
- 后果：正——边界清晰、最小侵入；负——需要跨域引用一致性（Outbox + 对账）、组织岗位投影同步；若给 `task` 加 `mode` 列仍属跨域变更，需单独 ADR。

---

# 平台级 ADR-8～14 草案（追加，Manager 分工卡 §7.1）

> 触发：[架构影响分析-v2.1](../../../../docs/architecture/架构影响分析-v2.1.md) 已 **CONFIRMED**（Human 2026-11-11）：本变更为**平台级架构变更**，EAAGP-004-v2 产品细节暂停，先出 ADR + 蓝图 v2.1 + 技术方案 v1.2。
> 编号说明：以下为**平台级建议编号 ADR-8～14**（与蓝图 §14 既有 ADR-1～7 连续）；本地 `MKT-ADR-01～12` 为工作分解编号，内容并入平台编号（映射见每节）。
> 全部状态 `proposed`；正式编号、状态与 Human 审批由 Manager 组织。**不得写成 `accepted` 或「Human 已确认决策」**。

## ADR-8：Session/Event 双模式与 UsageGrant/AutomationSubscription

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-8；合并工作草案：MKT-ADR-01
- 背景：蓝图 v2.0 只有"岗位档案 + 任务下发"，没有"使用权"对象；Marketplace 原单链路（申请→审批→安装快照→ready）无法表达"会话内随时使用"与"后台自动化订阅"两种消费方式；DSH 是独立客户端（M-08），不是控制台内 tab。
- 决策：平台确立两类任务模式与两类使用权对象：
  1. `UsageGrant`（Session）：授权主体 = **组织岗位**，长期有效、可撤销；能力在 RolePackage 声明范围内**只减不增**；固定版本；不产生 per-user 安装（M-02/M-03）。
  2. `AutomationSubscription`（Event）：绑定触发器 + 任务模板 + **执行池/标签** + 调度/配额/输出/失败/复核；审批通过后由调度器创建 `Task(mode=EVENT)`，不绑定单客户端（M-04）。
  3. 两者共享上架/审核/目录/证据/审计；审批 kind 分开（M-05）。
- 备选：A) 统一为单一 Grant 对象（Session/Event 语义差异大，易混淆）；B) 沿用 InstallSnapshot 加 mode 字段（无法表达池级调度与长期会话）；C) 两套完全独立系统（重复建设）。
- 后果：正——两类使用权清晰、可分别撤销/停用；负——新增对象/表/API/审批 kind；旧安装链路降级为 Event/池级部署参考（Manager C4 口径）；DSH 成为正式消费端，需要 `DSHResource` 门禁（ADR-10）。
- 关联契约：[usage-grant-contract.md](./usage-grant-contract.md)、[automation-subscription-contract.md](./automation-subscription-contract.md)；需求：M-01～M-08、PR-25～33。

## ADR-9：自动化与调度板块（触发器/池/调度/配额/复核/停用）

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-9；合并工作草案：MKT-ADR-06
- 背景：蓝图 v2.0 §7.4「任务下发」只有事件/定时/主动三种触发，**无订阅、执行池、负载调度、配额、复核、停用**；技术方案 §3 无对应表；现状代码只有节点按 Assignment 轮询 TaskRun（ADR-0005），无调度器。
- 决策：把 §7.4 升格为**独立板块「自动化与调度」**：
  1. `AutomationSubscription` 生命周期（DRAFT/PENDING_APPROVAL/ACTIVE/PAUSED/STOPPED/EXPIRED）与参数变更重审批；
  2. `ExecutionPool`（标签/兼容矩阵/容量/租户/策略）与容量口径；
  3. 触发器→`dispatchKey` 幂等去重→候选过滤→`LOAD_AWARE` 评分→创建 Task/TaskRun（DISPATCHING）→节点执行；
  4. 配额（并发/周期/时长/令牌）、无容量排队+告警+TTL 拒绝（不静默丢弃）；
  5. 高风险复核（PDP 判定 + PEP 阻断 + `AWAITING_REVIEW`）；
  6. 停用/到期 = 新任务拒绝 + 运行中立即终止（ADR-14）。
- 备选：A) 绑定固定 Assignment（违反 M-04）；B) 引入外部编排器/新建消息队列（违背最小依赖）；C) 客户端轮询建 Task（不可控/不可审计）。
- 后果：正——可解释、可恢复、可扩容；负——新增调度组件与容量运维；需 RUN 域扩展 TaskRun 状态（`AWAITING_REVIEW`/`TERMINATION_*`）与 `task.mode` 跨域字段（单独 ADR/Task Order）；一期不自动扩缩容。
- 关联契约：[scheduling-and-capacity.md](./scheduling-and-capacity.md)、[automation-subscription-contract.md](./automation-subscription-contract.md)、[execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md)；Open：OQ-32/33/34。

## ADR-10：DSH 资源注册与 attestation 门禁

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-10；合并工作草案：MKT-ADR-04
- 背景：M-03 规定只有**已注册 DSH 资源**可见企业 Agent 市场；现状只有 `node`/`runtime_instance` + enrollment token + mTLS 证书指纹（`migration-v31-node.sql`/`migration-v31-mtls.sql`），**无资源实体、无 attestation、无市场门禁**。
- 决策：
  1. 新增 `DSHResource`（resourceId = tenant+node+instance），绑定 tenant、node、runtime instance、fleet tags、runtime 版本/能力、容量；
  2. 注册 = mTLS 客户端证书 + 节点 Ed25519 身份密钥挑战响应 + tenant 绑定；设备合规声明作为**附加证据**（默认 informational，是否硬门禁由 SEC/Human 定）；
  3. 周期复证（TTL）、暂停/吊销、密钥/证书轮换；吊销级联 Lease/ToolGrant 失效；
  4. 门禁：全部 `/api/v1/market/dsh/*` 需 REGISTERED + attestation 有效 + tenant 匹配；未注册列表返回空、动作 403，不泄露目录（PR-28）。
- 备选：仅节点密钥（B，受限例外）、仅设备合规声明（C，附加）、静态 token（D，不采用）；推荐 A。
- 后果：正——满足 PR-28/DD-28、可审计；负——证书/密钥生命周期与运维成本；需 SEC 确认合规声明强度（OQ-29 BLOCKER）。
- 关联契约：[execution-pool-and-dsh-registration.md](./execution-pool-and-dsh-registration.md)；Open：OQ-29。

## ADR-11：会话资源交付（ReleaseManifest + SessionManifest + Lease）

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-11；合并工作草案：MKT-ADR-03
- 背景：DD-29 要求两级 Manifest；DD-28 要求 Ready 证据；DD-24 固定版本；现状只有 Release 级 Ed25519 签名与动作级 HMAC `policy_lease`，无类型化交付/装载/证据链。
- 决策：
  1. `eaagp.release-manifest/v1`：发布时不可变、签名、类型化 entries（ROLE/SKILL/TOOL/KB/POLICY/MODEL/MEMORY/RUNTIME）、delivery 通道、mandatory、无 secret；
  2. `eaagp.session-manifest/v1`：每会话裁剪、签名、引用 ReleaseManifest digest、绑定 Grant/能力/数据范围/执行模式/Lease；
  3. `SessionLease`：短 TTL、可续租、绑定 manifestDigest/nonce/sequence/revocationEpoch，Ready 校验通过后激活；
  4. `ReadyEvidence`：签名证据，EAAGP 校验 digest/强制项/PEP/版本/runtime config 后才激活 Lease；
  5. canonical JSON + 域分隔 Ed25519，密钥按 purpose 隔离（OQ-42）。
- 备选：只签 SessionManifest（丢失发布索引）、复用 HMAC（不可跨域验签）、整包 ZIP（违反类型化交付）。
- 后果：正——端到端可验证、防重放/降级；负——密钥/信任库/版本兼容窗口；装载超时/PARTIAL 需 OQ-43；DEGRADED 是否可运行需 DD-31 决策。
- 关联契约：[resource-manifest-contract.md](./resource-manifest-contract.md)、[ready-evidence-schema.md](./ready-evidence-schema.md)。

## ADR-12：Tool Gateway / ToolGrant / 本地执行

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-12；合并工作草案：MKT-ADR-05 + MKT-ADR-11
- 背景：DD-26 确认 GATEWAY/LOCAL/CONNECTOR 三模式；现状 MCP 直连，Tool 只有 `runtimeToolName`/riskLevel，无 executionMode/executorRef/参数约束/补偿；本地执行无法由 Gateway 事后强制。
- 决策：
  1. Tool 统一注册（ToolRegistry），按实现归属定模式（DSH 内建=LOCAL；业务系统=MCP Connector=CONNECTOR；数据库直达/远程 SaaS/敏感出口=GATEWAY）；
  2. 统一 `ToolGrant`（短 TTL、绑定 session/resource/tool/schema、签名、jti、isolation/maxInvocations）；
  3. 本地 PEP 不可绕过：参数/路径/命令约束 + 沙箱 + 数据外发策略 + 签名执行证据链；
  4. 高风险工具逐次审批/专用 worker；离线高风险 FORBIDDEN；
  5. **打包 MCP Server 不作为 DSH 产物下发**，运行在 connector 宿主侧。
- 备选：全 Gateway（丢失本地/离线）、仅本地白名单（无证据/不可审计）、两套授权（重复）。
- 后果：正——三模式统一语义、可审计、可离线；负——需 DSH overlay/PEP 扩展（ADR-11 的 TG-11）与 ToolRegistry 迁移；嵌入式 Server 需另立 ADR。
- 关联契约：[tool-execution-modes.md](./tool-execution-modes.md)；Open：OQ-37/38/42。

## ADR-13：market-install 退役与历史迁移

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-13；合并工作草案：MKT-ADR-02
- 背景：M-05 确认 `market-install` 退役，新 kind 为 `market-agent-grant`/`market-automation-subscribe`；设计稿仍有 P08–P13 安装页与 `mkt.install.*` Action；Manager 确认 legacy 安装线保留为 Event/池级部署参考、不在 Session 线一期出图。
- 决策：
  1. `market-install` 不新建；历史审批/快照**只读保留**，**不迁移**为 Grant/Subscription，不伪造等价物；
  2. 新对象使用新 kind；SEC 注册表新增 kind 与 Action（提案，MKT 不写注册表）；
  3. 历史查询通过 SEC 只读视图/审计链回查；Session 线不产生 InstallSnapshot；
  4. 退役迁移与历史兼容实现由 SEC/Manager 定（OQ-31）。
- 备选：映射历史 kind（语义/审计失真，不采用）；删除历史（违反不可变/审计）。
- 后果：正——审计连续、职责分离；负——SEC 需扩展创建/查询/payloadHash 校验；历史页面需只读视图；`approvals` 表当前无创建 API（现状差距）。
- 关联契约：[usage-grant-contract.md](./usage-grant-contract.md) §5、[automation-subscription-contract.md](./automation-subscription-contract.md) §5；Open：OQ-31。

## ADR-14：立即终止安全点与离线 fail-closed

- 状态：`proposed`；日期：2026-11-11；建议编号：ADR-14；合并工作草案：MKT-ADR-07
- 背景：M-07 要求撤权/停用后**运行中任务立即终止**（安全点、partial、已完成事实不改写）；现状 TaskRun 只有 `CANCEL_REQUESTED→CANCELLED`，无安全点/partial/补偿/离线语义；外部副作用不可技术回滚。
- 决策：
  1. 终止状态链 `TERMINATION_REQUESTED → TERMINATING → TERMINATED / TERMINATED_UNCERTAIN`（partial 为标记，不设独立状态；C3）；
  2. **先阻断**（Lease/ToolGrant 失效 + revocationEpoch + 推送），**后收尾**（按安全点结束）；
  3. 安全点 SP0–SP3（按工具风险声明），默认 SP1；高风险 SP1/SP2；超宽限 → 自动升级 SP3 → `TERMINATED_UNCERTAIN`（partial 另作标记；C3/D2）；
  4. partial 显式标注、单独产物、不改写已完成事实；下游默认不接受 partial；
  5. 外部副作用按 NONE/IDEMPOTENT_RETRY/COMPENSATABLE/REQUIRES_MANUAL 处理，**禁止自动回滚业务写入**；
  6. 离线：Lease TTL + 续租 epoch 兜底；高风险工具离线 FORBIDDEN；无法验证即停止新工具调用。
- 备选：硬杀进程（副作用未知/证据丢失）、等任务自然结束（违反 M-07）、自动回滚外部写（不可靠/越权）。
- 后果：正——安全、可审计、可恢复；负——依赖 DSH 工具取消/中断能力（待验证 V-01）、补偿流程与人工队列；时间窗需 OQ-30/OQ-43 决策。
- 关联契约：[immediate-termination.md](./immediate-termination.md)；Open：OQ-30/37/38/43。

## 平台级 ADR 与工作草案/契约映射

| 平台 ADR | 工作草案 | 契约/落点 |
|---|---|---|
| ADR-8 | MKT-ADR-01 | usage-grant、automation-subscription |
| ADR-9 | MKT-ADR-06 | scheduling-and-capacity、automation-subscription |
| ADR-10 | MKT-ADR-04 | execution-pool-and-dsh-registration |
| ADR-11 | MKT-ADR-03 | resource-manifest、ready-evidence |
| ADR-12 | MKT-ADR-05/11 | tool-execution-modes |
| ADR-13 | MKT-ADR-02 | usage-grant §5、automation-subscription §5 |
| ADR-14 | MKT-ADR-07 | immediate-termination |

> 平台 ADR 与 MKT-ADR 均为 `proposed`，且不足以独立成立：须与蓝图 v2.1 增补提案、技术方案 v1.2 增补、各板块影响方案一起评审；正式编号与审批由 Manager 组织。

---

## 附：ADR 与契约/决策映射

| ADR 草案 | 主要契约文件 | 决策/缺口 |
|---|---|---|
| MKT-ADR-01 | usage-grant / automation-subscription | M-01～M-04 |
| MKT-ADR-02 | usage-grant §5 / automation-subscription §5 | M-05、OQ-31 |
| MKT-ADR-03 | resource-manifest / ready-evidence | DD-28/29、OQ-42/43 |
| MKT-ADR-04 | execution-pool-and-dsh-registration | M-03、OQ-29 |
| MKT-ADR-05 | tool-execution-modes | DD-25/26/27、OQ-37/38 |
| MKT-ADR-06 | scheduling-and-capacity | M-04、OQ-34 |
| MKT-ADR-07 | immediate-termination | M-07、OQ-30 |
| MKT-ADR-08 | resource-manifest §4、architecture-design-package §5 | TG-10 |
| MKT-ADR-09 | architecture-design-package §5、ready-evidence §2 | TG-11 |
| MKT-ADR-10 | resource-manifest §3.3、architecture-design-package §5 | TG-12 |
| MKT-ADR-11 | tool-execution-modes §3 | TG-13 |
| MKT-ADR-12 | architecture-design-package §5、各契约数据模型 | OQ-28、跨域边界 |

> 所有草案均为 `proposed`；正式编号、状态流转与 Human 审批由 Manager 组织。本文件不构成任何 `accepted` 记录。
