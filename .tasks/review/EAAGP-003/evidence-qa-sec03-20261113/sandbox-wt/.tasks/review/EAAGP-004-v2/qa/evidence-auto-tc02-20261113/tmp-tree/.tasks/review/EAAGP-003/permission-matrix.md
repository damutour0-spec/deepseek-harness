# EAAGP-003 权威 Action 注册表与权限矩阵

- 状态：`proposed`；唯一机读来源为 [action-registry.json](./action-registry.json)，本文件是人工评审视图，其他领域不得另造权威清单。
- 指定代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`；本轮复核实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`（新增 EAAGP-001 文档，SEC 静态代码事实沿用指定基线核对）。
- 关联：[字段契约](./data-structures.md)、[连续时序](./sequence-diagrams.md)、[实施切片](./implementation-slices.md)。

> 全局 `onRequest` 目前只完成 Bearer／节点证书认证及人员状态、角色、租户成员读取，**不是对象 PDP**。下文的“目标 PEP”均待实现；MKT 当前无可核对生产路由，默认拒绝。

## 1. 注册表不变量与判定

1. canonical Action 为小写 `<domain>.<noun>.<verb>`；域仅 `ast／rbr／sec／mkt／fleet／run／kcx`。Decision、ApprovalRequest、ActionExecution、OfflineLease、AuditEvent 只保存 canonical 值。
2. 五元输入为 Principal／ResourceRef／Action／Environment／RequestContext。身份、成员、角色、资源 tenant／owner／parent／classification／risk／digest 均由服务端派生；请求体的 `principal／roles／scopes／tenantId／approverId／nodeId` 不是权威事实。
3. 判定顺序：认证与 active→selectedTenant 成员→Action 注册→资源归属→候选策略→explicit deny→精确 allow→approval／online／lease／MFA／redaction／egress obligations。未知 Action、别名歧义、无归属、版本不明、策略后端不可用均失败关闭。
4. 列表在 SQL／检索层下推 tenant、对象范围、classification、ShareGrant，再分页和计数；详情无权与不存在统一 `404 RESOURCE_NOT_FOUND`，真实 `OBJECT_TENANT_DENIED` 只进安全审计。
5. 每行允许与拒绝均产生 Decision 审计；敏感读取、导出、秘密和外部调用追加资源级事件。PERMIT 不是业务成功，业务结果由 ActionExecution／AuditEvent 追加。

## 2. 旧名称兼容映射（只存在边界适配层）

| 旧名称／输入 | canonical Action | 兼容规则 |
|---|---|---|
| `asset.list` | `ast.asset.list` | 仅列表适配；不赋予详情或原文 |
| `asset.metadata.read` | `ast.asset.read` | 元数据读取 |
| `asset.consume` | `ast.version.consume` | 只代表在固定 RolePackage 中引用精确版本；**不等于** `ast.content.read` |
| `asset.content.read` | `ast.content.read` | 独立原文权限 |
| `asset.draft.write` | `ast.draft.write` | 草稿写，不含发布 |
| `asset.version.freeze` | `ast.version.freeze` | 冻结精确版本 |
| `asset.version.publish` | `ast.version.publish` | 发布门禁独立 |
| `asset.deprecate` | `ast.version.deprecate` | 废弃独立 |
| `role.metadata.read` | `rbr.role.read` | 岗位元数据 |
| `role.definition.write` | `rbr.role.write` | 岗位定义写 |
| `role.package.compose` | `rbr.package.compose` | 组装不隐含执行 |
| `role.execute` | **多义，无全局默认** | 只能在路由登记为 `rbr.role.execute` 或 `rbr.release.execute` 之一，否则 `ACTION_ALIAS_AMBIGUOUS` |
| `artifact.build`／`artifact.read` | `rbr.artifact.build`／`rbr.artifact.read` | 构建与读取分离 |
| `release.create` | `rbr.release.create` | 创建不隐含批准 |
| `release.approve` | `rbr.release.approve` | RBR Round 关联 SEC ApprovalRequest |
| `release.rollout`／`release.rollback` | `rbr.release.execute`／`rbr.release.rollback` | 目标范围变化需新审批 |
| `knowledge.search`／`knowledge.raw.read` | `kcx.knowledge.search`／`kcx.knowledgeraw.read` | 检索与原文分离 |
| `knowledge.snapshot.read`／`knowledge.manage` | `kcx.snapshot.read`／`kcx.source.manage` | 快照与来源管理分离 |
| `context.preview`／`context.resolve` | `kcx.context.preview`／`kcx.context.resolve` | 每次绑定实际 Provider／TaskRun |
| `context.snapshot.read`／`context.raw.read` | `kcx.snapshot.read`／`kcx.contextraw.read` | 不共享原文权限 |
| `tool.metadata.read` | `run.tool.read` | 工具目录 |
| `tool.execute`／`tool.invoke` | `run.tool.invoke` | **不等于** `sec.approval.consume` |
| `run.create`／`run.read`／`run.control` | `run.task.create`／`run.task.read`／`run.task.control` | 运行创建、读取、控制分离 |
| `run.evidence.read`／`run.raw.read` | `run.evidence.read`／`run.evidenceraw.read` | 证据元数据与原文分离 |
| `node.read`／`node.manage` | `fleet.node.read`／`fleet.node.manage` | 人员与节点主体分别授权 |
| `instance.read` | `fleet.instance.read` | 沿 Instance→Node 解析 |
| `assignment.manage` | `fleet.assignment.manage` | 不等于 `rbr.role.execute` |
| `release.desired.write` | `fleet.desired.write` | 只写目标状态 |
| `market.catalog.read`／`market.package.read` | `mkt.catalog.read`／`mkt.package.read` | 可见不等于安装 |
| `market.publish` | `mkt.package.publish` | 来源包发布 |
| `market.install.request` | `mkt.install.request` | 安装申请 |
| `market.install.approve` | `mkt.install.approve` | 独立审批 |
| `market.install` | `mkt.install.execute` | 安装后仍需执行授权 |
| `identity.sync` | `sec.identity.sync` | 仅同步服务或身份管理员 |
| `membership.read`／`membership.manage` | `sec.membership.read`／`sec.membership.manage` | 目标租户范围 |
| `role.assignment.manage` | `sec.role.grant` | 可委派上限、禁止自提权 |
| `policy.read`／`policy.write`／`policy.publish` | `sec.policy.read`／`sec.policy.write`／`sec.policy.publish` | 草稿与发布分离 |
| `approval.request`／`approval.decide`／`approval.read` | `sec.approval.request`／`sec.approval.decide`／`sec.approval.read` | 决策人只取认证 Principal |
| `lease.issue`／`lease.revoke`／`lease.read` | `sec.lease.issue`／`sec.lease.revoke`／`sec.lease.read` | R3 无离线签发 |
| `audit.metadata.read` | `sec.audit.read` | 仅元数据 |
| `audit.raw.read`／`audit.export`／`audit.integrity.verify` | `sec.auditraw.read`／`sec.audit.export`／`sec.audit.verify` | 三者互不包含 |
| `secret.reference.read`／`secret.resolve`／`secret.rotate` | `sec.secretref.read`／`sec.secret.resolve`／`sec.secret.rotate` | ref 可见不等于解析 |
| `egress.invoke`／`egress.policy.manage` | `sec.egress.invoke`／`sec.egress.manage` | 目的地与 payloadDigest 必检 |
| 通用 `read／write／execute` | **无自动映射** | 按路由人工登记；未知返回 `ACTION_NOT_REGISTERED` |
| 多义旧别名 | **无默认目标** | 返回 `ACTION_ALIAS_AMBIGUOUS`，拒绝而非猜测 |

别名只在接受旧 API／旧事件回放时转换一次，转换结果连同 `aliasVersion` 进内部审计；新写不得保存旧名。旧名不改变资源、对象范围、风险或审批 payload。`asset.read／role.execute／execute` 是多义别名，必须由路由显式消歧，不能全局默认映射。

## 2.1 机读注册表同步视图

唯一权威来源为 [action-registry.json](./action-registry.json) 与 [action-registry.schema.json](./action-registry.schema.json)。本节是其人工同步视图；新增／改名／弃用必须先改 JSON 并同步本节、下表和参考模型。启动加载拒绝重复 canonical、重复或冲突 alias、非法三段格式、未注册歧义目标。SEC-19 对这些失败路径有实际断言。

- AST：`ast.definition.create`、`ast.definition.read`、`ast.definition.update`、`ast.asset.list`、`ast.asset.read`、`ast.draft.create`、`ast.draft.update`、`ast.draft.write`、`ast.draft.delete`、`ast.version.freeze`、`ast.version.publish`、`ast.version.read`、`ast.version.deprecate`、`ast.version.readreferences`、`ast.version.consume`、`ast.version.export`、`ast.content.read`、`ast.dependency.update`、`ast.dependency.readgraph`、`ast.share.create`、`ast.share.revoke`、`ast.share.read`、`ast.variant.create`、`ast.variant.update`、`ast.variant.rebase`、`ast.variant.materialize`、`ast.variant.readdiff`、`ast.variant.derive`、`ast.candidate.create`、`ast.candidate.transform`、`ast.candidate.review`、`ast.candidate.handoff`、`ast.schema.validate`、`ast.schema.bindterm`、`ast.ontology.createterm`、`ast.ontology.deprecateterm`、`ast.ontology.reviewmapping`、`ast.impact.analyze`、`ast.impact.read`、`ast.audit.read`、`ast.tool.evaluate`、`ast.evaluation.append`、`ast.connector.discover`、`ast.connector.acceptproposal`。
- RBR：`rbr.role.read`、`rbr.role.create`、`rbr.role.update`、`rbr.role.write`、`rbr.role.execute`、`rbr.package.read`、`rbr.package.create`、`rbr.package.consume`、`rbr.package.compose`、`rbr.workflow.create`、`rbr.workflow.read`、`rbr.workflow.validate`、`rbr.workflow.cancel`、`rbr.workflow.replace`、`rbr.artifact.build`、`rbr.artifact.read`、`rbr.artifact.download`、`rbr.artifact.activate`、`rbr.evaluation.create`、`rbr.evaluation.read`、`rbr.approval.create`、`rbr.approval.read`、`rbr.approval.consume`、`rbr.release.create`、`rbr.release.execute`、`rbr.release.start`、`rbr.release.pause`、`rbr.release.resume`、`rbr.release.rollback`、`rbr.release.approve`、`rbr.rollout.create`、`rbr.rollout.advance`、`rbr.target.read`、`rbr.target.write`、`rbr.assignment.read`。
- SEC：`sec.identity.sync`、`sec.membership.read`、`sec.membership.manage`、`sec.role.grant`、`sec.policy.read`、`sec.policy.write`、`sec.policy.publish`、`sec.approval.request`、`sec.approval.decide`、`sec.approval.read`、`sec.approval.consume`、`sec.lease.issue`、`sec.lease.revoke`、`sec.lease.read`、`sec.audit.read`、`sec.auditraw.read`、`sec.audit.export`、`sec.audit.verify`、`sec.secretref.read`、`sec.secret.resolve`、`sec.secret.rotate`、`sec.egress.invoke`、`sec.egress.manage`。
- MKT：`mkt.catalog.read`、`mkt.package.read`、`mkt.package.publish`、`mkt.install.request`、`mkt.install.approve`、`mkt.install.execute`。
- Fleet：`fleet.node.heartbeat`、`fleet.node.read`、`fleet.node.manage`、`fleet.instance.read`、`fleet.assignment.manage`、`fleet.assignment.sync`、`fleet.desired.write`、`fleet.device.control`。
- RUN：`run.task.create`、`run.task.read`、`run.task.control`、`run.event.append`、`run.evidence.read`、`run.evidenceraw.read`、`run.tool.read`、`run.tool.invoke`、`run.context.confirm`。
- KCX：`kcx.source.manage`、`kcx.knowledge.search`、`kcx.knowledgeraw.read`、`kcx.snapshot.read`、`kcx.context.preview`、`kcx.context.resolve`、`kcx.contextraw.read`。

AST 旧名统一按 JSON 映射，例如 `asset.version.readContent→ast.content.read`、`asset.dependency.readGraph→ast.dependency.readgraph`、`asset.ontology.createTerm→ast.ontology.createterm`、`asset.connector.acceptProposal→ast.connector.acceptproposal`。RBR 旧四段或连字符名只在适配层出现：`rbr.role-definition.*→rbr.role.*`、`rbr.role-package.*→rbr.package.*`、`rbr.release-workflow.*→rbr.workflow.*`、`rbr.release-approval.*→rbr.approval.*`、`rbr.release-target.*→rbr.target.*`、`rbr.release-batch.create/advance→rbr.rollout.create/advance`、`rbr.rollback.create→rbr.release.rollback`。

## 3. 权威资源—动作—PEP 矩阵

错误列省略统一前缀：`401 AUTHENTICATION_REQUIRED`；同租户无功能权限为 `403 ACTION_DENIED`；跨租户详情为 `404 RESOURCE_NOT_FOUND`；归属／策略不可用为 `503 AUTHORIZATION_UNAVAILABLE`。允许均还需满足该行的对象与环境守卫。

### 3.1 AST 资产

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| human→Asset／`ast.asset.list` | 本租户 SQL 下推；classification 范围 | 无成员 403；他租户不返回 | `v1.ts` 查询参数 tenant 可选且未校验→list preHandler Resolver＋下推 | Decision、filterDigest、resultCount |
| human→Asset／`ast.asset.read` | Asset.tenant；元数据范围 | 无 Action 403；他租户 404 | `v1.ts` 按 ID 查询→Asset Resolver | Decision、resourceDigest |
| human／runtime→AssetVersion content／`ast.content.read` | 精确版本、classification、ShareGrant；runtime 绑定 TaskRun | search-only／consume-only 403 | `v1.ts` 内容读取无独立动作→内容存储读取前 PEP | 每次 raw 访问、payloadHash |
| human→Draft／`ast.draft.write` | editor、owner／delegated scope、revision | 冻结后 409；他租户 404 | `v1.ts` 写路由→写事务内 PEP | beforeHash／afterHash、revision |
| human→AssetVersion／`ast.version.freeze` | editor、同 digest 草稿、非冻结 | 状态冲突 409 | `v1.ts` freeze handler→freeze 事务 | version／digest／Decision |
| human→AssetVersion／`ast.version.publish` | publisher、精确 digest、评估有效 | 自绕过／评估不符 403／409 | `asset-production.ts` 技术门禁无功能权限→publish PEP | evaluationDigest、policyDigest |
| human→AssetVersion／`ast.version.deprecate` | publisher、影响分析 | 有活动生产引用按策略 409 | `v1.ts` deprecate→deprecate 事务 | impactDigest、Decision |
| human／service→AssetVersion／`ast.version.consume` | 固定版本用于 RolePackage；逐 ShareGrant | 把 consume 当 raw 403 | `v1.ts` compose 引用检查→每个依赖的 PEP | packageDigest、每个 dependency |
| human→Variant／`ast.variant.derive` | Variant→Asset 同 tenant；父版本可 consume | 隐藏跨租户依赖 403／404 | `v1.ts` variant 业务校验→Variant Resolver | parent／child digest |

### 3.2 RBR 岗位、构建、发布

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| human→RoleDefinition／`rbr.role.read`／`rbr.role.create`／`rbr.role.update` | Role.tenant、builder scope、revision；读写与创建分离 | 他租户 404；只读角色写 403 | `v1.ts` body tenant／列表过滤→Role Resolver＋写事务 PEP | beforeHash／afterHash |
| human→RolePackage／`rbr.package.read`／`rbr.package.create`／`rbr.package.consume`／`rbr.package.compose` | 所有 AST／KCX 引用精确授权；固定 packageDigest；读取不隐含组包 | latest／未共享依赖 403 | `v1.ts` compose 仅版本／评估／发布校验→compose 事务逐依赖 PDP | dependencyDecisions、packageDigest |
| human→ReleaseWorkflow／`rbr.workflow.create`／`rbr.workflow.read`／`rbr.workflow.validate`／`rbr.workflow.cancel`／`rbr.workflow.replace` | Workflow→Package→Role tenant；revision CAS；各转换独立 Action | 越权转换 403；revision 409 | `v1.ts` Workflow handler→Workflow service PEP | workflowId、attempt、reasonCode |
| service→BuildArtifact／`rbr.artifact.build` | compiler service、固定 Package、扫描通过 | digest／秘密扫描失败 409 | `asset-production.ts` 编译与 digest→Compiler PEP | compiler／dependency／digest |
| human→BuildArtifact／`rbr.artifact.read`／`rbr.artifact.download` | Artifact→Package→Role tenant；元数据读取与对象下载分离 | 他租户 404；只读下载 403 | 构建读取路由／对象存储下载→Artifact PEP | Decision、contentDigest、downloadReceipt |
| evaluator→EvaluationRun／`rbr.evaluation.create`／`rbr.evaluation.read` | 最终 Artifact、dataset／gate／runtime 绑定；读取不授予创建 | 绑定 stale／越租户 403／409 | EVA 创建与查询路由→Evaluation PEP | evaluationBindingDigest、gate、evidenceLevel |
| release_manager→ApprovalRound／`rbr.approval.create`／`rbr.approval.read` | 只创建 SEC Request 关联和读取投影；不产生 SEC Decision | 自造 Decision／孤立 Round 403／409 | `v1.ts` Release→Approval 同事务／受控投影 | correlationId、round、payloadHash |
| executor→ApprovalRound／`rbr.approval.consume` | 仅 SEC 消费服务内部调用；Request／Execution／nonce 一致 | 跨 Round／重放 409 | 实际 Release Connector 前 SEC consume PEP | executionId、nonceHash、payloadHash |
| release_approver→ApprovalRound／`rbr.release.approve` | Round→ApprovalRequest 一对一；职责分离、quorum、strong authn | 自审／过期／撤权／STALE 403／409 | 当前 authenticated user 可审批→Round／Decision 事务 PEP | round、decision、payloadHash |
| human→PackageRelease／`rbr.release.create` | release manager、Artifact 与 evaluation 一致 | digest／tenant 不符 409 | `v1.ts` Release 状态机→Release 创建 PEP | Release payloadHash |
| executor→PackageRelease／`rbr.release.execute` | 已消费审批、selector／digest／policy 不变、revision | 参数变化 409；他租户目标 403 | 实际 Release Connector 前→消费事务＋执行 PEP | executionId、payloadHash、外部回执 |
| operator→PackageRelease／`rbr.release.start`／`rbr.release.pause`／`rbr.release.resume`／`rbr.release.rollback` | 首批、暂停、恢复、回滚独立授权；恢复全量重检；回滚新 Release＋新审批 | 非法状态／旧 digest／越权目标 403／409 | `v1.ts` 各状态转换 handler→Release service＋Fleet PEP | revision、commandId、source／target、实际回执 |
| operator→ReleaseBatch／`rbr.rollout.create`／`rbr.rollout.advance` | 冻结候选集、当前批次 Gate 与窗口合格；batchNo 唯一 | 样本不足／双 advance／scope stale 409 | `v1.ts` batches／advance→Release 事务＋Fleet 目标 PEP | batchNo、evaluationDigest、Outbox |
| node→Release／Artifact／`rbr.artifact.activate` | 本节点 Assignment、签名 v2、digest、epoch | 他节点／未知 key／scope 不符 403 | `asset-production.ts` Ed25519 验签→节点激活 PEP | keyId、artifactDigest、Decision |
| human→ReleaseTarget／`rbr.target.read`／`rbr.target.write` | Target→Instance→Node tenant=Release tenant；批准 selector；读写分离 | 跨租户目标 403 | `v1.ts` target query／upsert→Target Resolver | beforeHash／afterHash |
| human→Assignment 投影／`rbr.assignment.read` | 只读 Fleet ready 权威投影；无 ready／Observed 写权限 | 伪造 ready 写 403／405 | RBR 查询路由→Fleet 投影读取 PEP | assignmentId、generation、ready 来源 |

### 3.3 SEC 身份、策略、审批、租约、审计、秘密、出口

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| service→Identity／`sec.identity.sync` | org_sync_service、Provider run、验签／时效／去重 | 任意用户调用 403 | `auth.ts` 管理写口认证即可→Identity service PEP | providerRun、来源游标、前后摘要 |
| tenant_admin→Membership／`sec.membership.read`／`sec.membership.manage` | 目标 tenant、可委派上限、目标 active | 他租户／自提权 403 | 当前全局 admin→Membership PEP | beforeHash／afterHash、撤权版本 |
| tenant_admin→RoleAssignment／`sec.role.grant` | 目标 tenant／env／resource scope；高风险双人 | 超委派范围 403 | `policy.ts` 管理 API→RoleAssignment 事务 | role scope、approvalId |
| policy_admin→PolicyVersion／`sec.policy.read`／`sec.policy.write`／`sec.policy.publish` | 草稿可写；发布不可变、diff／模拟／双人 | 敏感通配符／自提权 403 | `/policy` 认证即可→Policy PEP | policyDigest、diffDigest |
| human→ApprovalRequest／`sec.approval.request`／`sec.approval.read` | 实际 action／resource／payload；读取同范围 | 越范围 403／404 | `approvals.ts` requester 可来自 body→Approval PEP | canonical payloadHash |
| approver→ApprovalDecision／`sec.approval.decide` | req.auth、action／risk 范围、职责分离、round | 自审／重复／过期 403／409 | `approvals.ts` approverId／decidedBy 可伪造→Decision 事务 | decision、round、policyDigest |
| executor→ActionExecution／`sec.approval.consume` | 事务重检、hash 相同、nonce 首次、当前 Decision PERMIT | 重放／hash／nonce 冲突 409 | 当前无统一执行点→实际 Connector 前消费服务 | consumed、executionId；不记 nonce |
| issuer→OfflineLease／`sec.lease.issue` | 签名信任、node／instance／assignment／artifact／epoch、R1／批准 R2 | R3／通配符／超 TTL 403 | `lease-v1.ts` 共享截断 HMAC、自报范围→Issuer PEP | leaseDigest、quota、expiresAt |
| admin→OfflineLease／`sec.lease.revoke`／`sec.lease.read` | 目标 tenant／node；在线提高 epoch | 他租户 404 | 当前租约管理→Lease PEP；读取不显示秘密 | revokedAt、epoch；离线窗口提示 |
| auditor→AuditEvent／`sec.audit.read` | tenant／resource／classification 下推；metadata only | raw 字段剔除或 403 | `audit.ts` 直查 run_ledger／authz_log→Audit query PEP | 查询本身、filterDigest |
| raw_auditor→AuditRaw／`sec.auditraw.read` | 独立 raw scope、短时 Decision、目的限制 | metadata-only 403 | 当前无独立 PEP→受控 raw store | 每次 raw 读取新事件 |
| exporter→ExportJob／`sec.audit.export` | 申请／生成／下载／投递每次重验；raw 需另一 Action | 撤权／目的地／范围变化 403 | 当前无 ExportJob→Export 每阶段 PEP＋Egress | manifestDigest、下载／投递事件 |
| verifier→AuditCheckpoint／`sec.audit.verify` | 链、签名、外部 WORM 锚点共同验证 | 缺锚点 409／失败状态 | 当前无锚点→Integrity service | verificationResult、anchorRef |
| service→SecretRef／`sec.secretref.read`／`sec.secret.resolve`／`sec.secret.rotate` | ref 元数据与值分离；resolve 绑定 executionId／destination | 任意 API 读取值 403；日志输出阻断 | 构建扫描有基础、无统一 Resolver→实际 Connector Resolver | ref／version／execution，不记值 |
| runtime／service→Egress／`sec.egress.invoke` | destination／final redirect／classification／dataScope／payloadDigest | 未批准目的地 403 `EGRESS_DENIED` | DSH 局部禁用、warehouse 可绕旧 API→Provider／MCP／遥测／SOC 最终出口 PEP | destinationClass、payloadDigest、回执 |
| security_admin→EgressPolicy／`sec.egress.manage` | 独立管理、双人、不可自提权 | 任意目的地通配符 403 | 当前无统一策略→EgressPolicy 管理 PEP | diffDigest、approvalId |

### 3.4 MKT（当前无正式路由，目标均为 proposed）

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| human→Catalog／`mkt.catalog.read` | 显式 ShareGrant、目录字段脱敏 | 未共享 404 | **无路由，默认拒绝**→Catalog query PEP | sourceTenant、filterDigest |
| human→Package／`mkt.package.read` | 精确版本／digest、共享有效 | 共享撤销 403／404 | **无路由**→Package Resolver | packageDigest、grantId |
| publisher→Package／`mkt.package.publish` | 来源 tenant、供应链扫描、不可变版本 | 来源／签名不明 409 | **无路由**→Publish PEP | provenanceDigest |
| installer→InstallRequest／`mkt.install.request` | source／target tenant、目标范围、固定包 | 可见即安装 403 | **无路由**→InstallRequest PEP | 双 tenant、payloadHash |
| approver→InstallRequest／`mkt.install.approve` | 目标租户审批、职责分离、quorum | 自审／来源变化 409 | **无路由**→ApprovalRequest 关联 | approvalId、round |
| installer service→InstallSnapshot／`mkt.install.execute` | 原子消费、目标固定快照、来源证明一致 | 改包／重放 409 | **无路由**→安装事务＋目标 Artifact PEP | snapshotDigest、executionId |

安装不自动获得 `rbr.role.execute`，不开放来源对象写；共享撤销停止新下载／安装，不删除历史事实。

### 3.5 Fleet 与 RUN

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| node→Node／`fleet.node.heartbeat` | TLS socket 指纹=enrolled Node；自身 | Node B→Node A 403 | `fleet-auth.ts`／`fleet-v1.ts` 已有对象链→保留并注册 Action | credentialIdHash、nodeId |
| human→Node／`fleet.node.read`／`fleet.node.manage` | operator 独立 Action、对象范围 | 同租户成员无管理权 403 | 人员通常 tenant-only→Node Resolver | beforeHash／afterHash |
| human／node→Instance／`fleet.instance.read` | Instance→Node；node 仅自身 | 跨实例 403／404 | `fleet-v1.ts` 关系检查可复用→Instance PEP | nodeId、instanceId |
| operator→Assignment／`fleet.assignment.manage` | Assignment→Instance→Node；Role 使用范围 | 只有角色标签无 Action 403 | 人员租户检查→Assignment PEP | assignmentDigest、撤权事实 |
| operator→DesiredState／`fleet.desired.write` | 批准 Release／Assignment；Desired≠Observed | 撤权／版本不符 409 | `fleet-v1.ts` desired 写→事务 PEP | commandId、目标版本、实际生效 |
| node→Assignment／`fleet.assignment.sync` | 当前节点 Assignment、artifact／epoch | 他 Assignment 403 | Fleet 对象链→节点同步 PEP | sequence、artifactDigest |
| human→TaskRun／`run.task.create` | `rbr.role.execute`＋本 Assignment＋dataScope＋quota | 同租户无 execute 403 | `fleet-v1.ts` principal 派生但无 execute→TaskRun 创建 PEP | executionId、Assignment／policy |
| human→TaskRun／`run.task.read` | 本人／operator 范围；metadata 与 raw 分离 | 他人运行 403／404 | 人员局部检查→TaskRun query PEP | filterDigest |
| operator→TaskRun／`run.task.control` | `run.task.control`、合法状态、commandId | 归档／非法流转 409 | `authorizeTask` 对象检查无独立 Action→control PEP | commandId、实际生效另事件 |
| node→RunEvent／`run.event.append` | 自身 TaskRun、eventId／sequence 去重、只追加 | 伪造／覆盖 403／409 | `events-v1.ts` 服务端派生 node／tenant→保留＋统一事件 | executionId、sequence、resultDigest |
| human→RunEvidence／`run.evidence.read`／`run.evidenceraw.read` | 元数据与原文独立范围、classification | 普通 read 读 raw 403 | 当前敏感字段未独立分权→Evidence store PEP | 每次 raw 新事件 |
| runtime→Tool／`run.tool.invoke` | 当前 TaskRun／Assignment／Artifact／tool version／payloadHash；approval 或 lease | `rbr.role.execute` 不隐含任意工具；hash 不符 409 | DSH Bundle＋warehouse 等真实 Connector→DSH 第一 PEP、MCP／HTTP／Connector 最终 PEP | toolExecutionId、destination、结果 |
| runtime→Context／`run.context.confirm` | TaskRun＋Snapshot＋expiresAt＋nonce 一次 | 跨 Snapshot／重放 409 | 动态上下文一次性确认→统一 nonce 消费 | contextDigest，不记明文 |

### 3.6 KCX 知识与上下文

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| human→KnowledgeSource／`kcx.source.manage` | Source.tenant／owner／delegated scope | 他租户 404 | `domain-studios.ts` 无统一对象 PEP→Source Resolver | beforeHash／afterHash |
| human／runtime→Knowledge／`kcx.knowledge.search` | ACL＋ABAC 下推；runtime TaskRun／dataScope | 伪造 scopes／越权片段 403 | `context-studio.ts` 请求体 principal 可伪造→检索前 PEP | queryDigest、引用、ACL version |
| raw_reader→Document／`kcx.knowledgeraw.read` | 独立 raw scope／classification／purpose | search-only 403 | 详情按 ID 无独立 raw→Document store PEP | 每次 raw 新事件 |
| human／runtime→Snapshot／`kcx.snapshot.read` | Snapshot→Source／TaskRun 权威关系、权限版本固定 | 跨 Snapshot／撤权 403 | Snapshot 业务合同→Snapshot Resolver | snapshotDigest、policyDigest |
| runtime→ContextProvider／`kcx.context.preview`／`kcx.context.resolve` | 服务端 Principal、Provider source、TaskRun／budget | 提权／跨 TaskRun／超预算 403／409 | `checkAccess／resolve／preview` 可自报 principal→Provider＋执行 PEP | contextHash、来源、拒绝 |
| raw_reader→Context／`kcx.contextraw.read` | 独立 raw；密文绑定一次确认 | search／preview 不隐含 raw 403 | 动态上下文解密前→raw PEP | contextDigest、payloadHash |

## 4. 逻辑角色授予上限

角色不是现状声明；必须带 tenant／environment／resource／dataScope，且仍受对象守卫约束。

| Subject kind／逻辑角色 | 可授予上限 | 明确不自动获得 |
|---|---|---|
| human／platform_security_admin | 平台身份策略、信任键、`sec.audit.verify`、break-glass 配置 | 各租户业务 raw、默认发布审批、秘密值 |
| human／tenant_admin | 本租户 membership／role grant／租约撤销 | 平台信任、他租户、默认 raw／export |
| human／asset_editor／asset_publisher | AST 草稿冻结／独立发布废弃 | 自我发布审批、Release 审批、跨租户引用 |
| human／role_builder／release_manager | RBR 组装构建／Release 创建与批次操作 | 自审、越权依赖、任意工具 |
| human／release_approver／action_approver | 指定范围 `rbr.release.approve`／`sec.approval.decide` | 修改 payload、自审、伪造业务结果 |
| human／role_executor／run_operator | 指定 Assignment 的 `rbr.role.execute`／`run.task.control` | Role 编辑、任意工具、他人 raw |
| human／knowledge_reader／raw_reader | `kcx.knowledge.search`／独立 raw | 审计 raw、批量 export |
| human／market_publisher／market_installer | 包发布共享／安装申请与批准范围执行 | 目标租户执行、自审、修改来源包 |
| human／auditor／raw_auditor／audit_exporter | `sec.audit.read`／raw／export 各自独立 | 另两级权限、秘密解析、任意目的地 |
| service／org_sync／soc／secret_resolver／compiler | 各自单一服务 Action 与对象范围 | 人员管理、raw、任意出口、跨 execution 秘密 |
| node | 自身 heartbeat／assignment sync／event append／批准租约动作 | 他节点、人员管理、改 tenant／actor、审批导出 |
| runtime | 当前 TaskRun＋Assignment＋Artifact 允许的 Role／KCX／Tool／Context | 脱离 TaskRun、扩大 dataScope、冒用人员 |

`break_glass` 不是常驻 admin：双人、限定 tenant／Action／对象／时效、strong authn、全量审计，用后复核与凭据轮换。

## 5. 撤权、缓存与错误共同规则

1. 新同步请求在下一请求按 statusVersion／membershipVersion／roleVersion／policyDigest 重检；普通只读缓存 TTL≤30 秒，高风险每次重检，版本不明失败关闭。
2. 未消费审批转 `REVOKED`；影响范围／digest／策略的变更可转 `STALE`；在线租约撤销并提高 epoch；离线无法即时撤权，只通过 TTL、配额、epoch 与恢复对账收缩。
3. 已批准运行可发 pause／cancel，但“命令已发”与“实际暂停”分事件。历史审计保留当时身份与策略，当前读取仍按当前权限。
4. `APPROVAL_REQUIRED`、`APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_REPLAYED`、`APPROVAL_STALE`、`LEASE_INVALID`、`LEASE_QUOTA_EXCEEDED`、`LEASE_RECONCILIATION_REQUIRED`、`EGRESS_DENIED`、`IDEMPOTENCY_IN_PROGRESS` 按[错误契约](./adr-contract-drafts.md)返回；对外不泄露真实跨租户归属。
5. 外部超时为 `UNKNOWN`，只允许按 executionId／businessReceipt 对账；不支持查询或幂等的 R2／R3 写不得自动重试。
