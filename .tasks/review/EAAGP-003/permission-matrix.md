# EAAGP-003 权威 Action 注册表与权限矩阵

- 状态：`proposed`；唯一机读来源为 [action-registry.json](./action-registry.json)，本文件是人工评审视图，其他领域不得另造权威清单。
- 指定代码基线：`22c4d79509de3bc2268f8c74bb01fdda362d24a5`；本轮复核实际 HEAD：`22e466e36ae3949427eefa0912fcc52f4c788905`（新增 EAAGP-001 文档，SEC 静态代码事实沿用指定基线核对）。
- 关联：[字段契约](./data-structures.md)、[连续时序](./sequence-diagrams.md)、[实施切片](./implementation-slices.md)。

> 全局 `onRequest` 目前只完成 Bearer／节点证书认证及人员状态、角色、租户成员读取，**不是对象 PDP**。下文的“目标 PEP”均待实现；MKT 当前无可核对生产路由，默认拒绝。

## 1. 注册表不变量与判定

1. canonical Action 为小写 `<domain>.<noun>.<verb>`；域仅 `ast／rbr／sec／mkt／dsh／fleet／run／kcx`（`dsh` 为 T4-CGATE v2.1 新增）。Decision、ApprovalRequest、ActionExecution、OfflineLease、AuditEvent 只保存 canonical 值。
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
| `market.install.request` | `mkt.install.request` | 退役（ADR-13）：仅历史回放；新写走 `mkt.grant.request` |
| `market.install.approve` | `mkt.install.approve` | 退役：仅历史回放；新写按 kind 分流到 `mkt.grant.approve`／`mkt.automation.approve` |
| `market.install` | `mkt.install.execute` | 退役：仅历史回放；安装后仍需执行授权的事实不改写，新写走 `mkt.grant.*`／`mkt.automation.subscribe` |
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

- AST：`ast.definition.create`、`ast.definition.read`、`ast.definition.update`、`ast.asset.list`、`ast.asset.read`、`ast.draft.create`、`ast.draft.update`、`ast.draft.write`、`ast.draft.delete`、`ast.version.freeze`、`ast.version.publish`、`ast.version.read`、`ast.version.deprecate`、`ast.version.readreferences`、`ast.version.consume`、`ast.version.export`、`ast.content.read`、`ast.dependency.update`、`ast.dependency.readgraph`、`ast.share.create`、`ast.share.revoke`、`ast.share.read`、`ast.variant.create`、`ast.variant.update`、`ast.variant.rebase`、`ast.variant.materialize`、`ast.variant.readdiff`、`ast.variant.derive`、`ast.candidate.create`、`ast.candidate.transform`、`ast.candidate.review`、`ast.candidate.handoff`、`ast.schema.validate`、`ast.schema.bindterm`、`ast.ontology.createterm`、`ast.ontology.deprecateterm`、`ast.ontology.reviewmapping`、`ast.impact.analyze`、`ast.impact.read`、`ast.audit.read`、`ast.tool.evaluate`、`ast.evaluation.append`、`ast.connector.discover`、`ast.connector.acceptproposal`、`ast.evaluation.read`、`ast.connector.readendpoint`、`ast.highrisk.approve`、`ast.impact.readruntimereference`、`ast.candidate.attachevidence`。U-12：`readMetadata` 用 `ast.asset.read`，`readGraph` 用 `ast.dependency.readgraph`，`readSecretRef` 用 `sec.secretref.read`（不等于 `sec.secret.resolve`），`readSourceTaskRun` 用 `run.task.read`；这四个短名不是别名。
- RBR：`rbr.role.read`、`rbr.role.create`、`rbr.role.update`、`rbr.role.write`、`rbr.role.execute`、`rbr.package.read`、`rbr.package.create`、`rbr.package.consume`、`rbr.package.compose`、`rbr.workflow.create`、`rbr.workflow.read`、`rbr.workflow.validate`、`rbr.workflow.cancel`、`rbr.workflow.replace`、`rbr.artifact.build`、`rbr.artifact.read`、`rbr.artifact.download`、`rbr.artifact.activate`、`rbr.evaluation.create`、`rbr.evaluation.read`、`rbr.approval.create`、`rbr.approval.read`、`rbr.approval.consume`、`rbr.release.create`、`rbr.release.execute`、`rbr.release.start`、`rbr.release.pause`、`rbr.release.resume`、`rbr.release.rollback`、`rbr.release.approve`、`rbr.rollout.create`、`rbr.rollout.advance`、`rbr.target.read`、`rbr.target.write`、`rbr.assignment.read`。
- SEC：`sec.identity.sync`、`sec.membership.read`、`sec.membership.manage`、`sec.role.grant`、`sec.policy.read`、`sec.policy.write`、`sec.policy.publish`、`sec.approval.request`、`sec.approval.decide`、`sec.approval.read`、`sec.approval.consume`、`sec.lease.issue`、`sec.lease.revoke`、`sec.lease.read`、`sec.audit.read`、`sec.auditraw.read`、`sec.audit.export`、`sec.audit.verify`、`sec.secretref.read`、`sec.secret.resolve`、`sec.secret.rotate`、`sec.egress.invoke`、`sec.egress.manage`。
- MKT：`mkt.audit.export`、`mkt.audit.read`、`mkt.automation.approve`、`mkt.automation.manage`、`mkt.automation.read`、`mkt.automation.review`、`mkt.automation.subscribe`、`mkt.automation.terminate`、`mkt.automation.trigger`、`mkt.catalog.read`、`mkt.compensation.manage`、`mkt.compensation.read`、`mkt.grant.approve`、`mkt.grant.manage`、`mkt.grant.read`、`mkt.grant.request`、`mkt.grant.revoke`、`mkt.install.approve`、`mkt.install.execute`、`mkt.install.read`、`mkt.install.request`、`mkt.listing.create`、`mkt.listing.review`、`mkt.listing.submit`、`mkt.listing.unlist`、`mkt.listing.update`、`mkt.package.publish`、`mkt.package.read`、`mkt.pool.manage`、`mkt.pool.read`、`mkt.resource.manage`、`mkt.resource.read`、`mkt.session.create`、`mkt.session.heartbeat`、`mkt.session.read`、`mkt.session.ready`、`mkt.session.terminate`、`mkt.task.start`、`mkt.tool.execute`、`mkt.tool.grant`、`mkt.tool.manage`、`mkt.tool.read`。其中 `mkt.install.request`／`mkt.install.approve`／`mkt.install.execute` 自 T4-CGATE 起为 `deprecated`（ADR-13 退役，只读回放，禁止新写）。
- DSH：`dsh.resource.register`、`dsh.resource.attest`、`dsh.resource.heartbeat`（v2.1 新增域；资源身份与人类身份分离）。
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
| publisher→Listing／`mkt.listing.create`／`update`／`submit`／`unlist` | 发布方 tenant、来源校验、Revision CAS | 非发布方／Revision 冲突 403／409 | **无路由**→Listing PEP | listingId、revisionDigest |
| reviewer→Revision／`mkt.listing.review` | 审核方≠发布方、payloadHash 绑定 | 自审／来源变化 409 | **无路由**→ApprovalRequest（kind=`market-listing-review`） | approvalId、round |
| org-position→Grant／`mkt.grant.request`／`read` | 岗位能力子集、固定版本（禁 latest） | 岗位缺失／超能力子集 403 | **无路由**→UsageGrant PEP | orgPositionIds、capabilityDigest |
| approver→Grant／`mkt.grant.approve` | 审批人≠申请人、payloadHash | 自审／参数变化 409 | **无路由**→ApprovalRequest（kind=`market-agent-grant`） | approvalId、payloadHash |
| admin→Grant／`mkt.grant.revoke`／`manage` | 立即终止＋安全点＋partial | 越租户 403 | **无路由**→Grant 撤销事务 | revocationEpoch、terminatedSessions |
| owner→Subscription／`mkt.automation.subscribe`／`manage`／`read`／`trigger` | 参数变更重审、配额 | parameterDigest 变化 409 | **无路由**→AutomationSubscription PEP | parameterDigest、templateDigest |
| approver／reviewer→Subscription／`mkt.automation.approve`／`review` | 职责分离、高风险复核 | 同人审批 409 | **无路由**→ApprovalRequest（kind=`market-automation-subscribe`） | approvalId、reviewTaskId |
| admin→TaskRun／`mkt.automation.terminate` | 立即终止 | 无权 403 | **无路由**→Termination PEP | terminatedAt、partialDigest |
| scheduler→TaskRun／`mkt.task.start` | 配额、池容量 | 无容量排队 | **无路由**→Scheduler PEP | taskRunId、quotaDelta |
| ops／admin→Pool／`mkt.pool.read`／`manage` | 容量／标签 | 越租户 403 | **无路由**→Pool PEP | poolId、fleetTags |
| resource／user→Session／`mkt.session.create`／`read`／`ready`／`heartbeat`／`terminate` | 资源门禁、Manifest 与 Ready 证据 | 未注册／证据过期 403 | **无路由**→SessionManifest PEP | sessionDigest、readyEvidenceDigest |
| admin／resource→Tool／`mkt.tool.read`／`manage`／`grant`／`execute` | `GATEWAY／LOCAL／CONNECTOR` 三模式、参数约束 | 模式外调用 403 | **无路由**→Gateway／本地 PEP／Connector | grantId、schemaDigest、argsHash |
| admin→DSHResource／`mkt.resource.read` | 证明查询、防枚举 | 未注册 404 | **无路由**→ResourceResolver | attestDigest |
| auditor→Audit／`mkt.audit.read`／`export` | 导出再授权 | 未再授权 403 | **无路由**→Export PEP | exportJobId、payloadDigest |
| ops→Compensation／`mkt.compensation.read`／`manage` | 补偿模式判定 | 不可补偿误标 409 | **无路由**→Compensation PEP | compensationMode |

安装不自动获得 `rbr.role.execute`，不开放来源对象写；共享撤销停止新下载／安装，不删除历史事实。

T4-CGATE 后 `mkt.install.*` 三行仅供历史回放：新写入按 ADR-13 分流到 UsageGrant（`mkt.grant.*`）与 AutomationSubscription（`mkt.automation.subscribe`），池级部署证据走 `mkt.pool.*`／`mkt.resource.*`。以上 MKT 目标 Action 均已在机读注册表登记，MKT 侧路由与表结构仍是 `proposed`，当前实际执行点为空即默认拒绝。

### 3.4.1 DSH 资源域（v2.1 新增，无正式路由）

| 主体→资源／canonical Action | 对象范围与允许守卫 | 拒绝／HTTP | 当前真实执行点→目标 PEP | 审计 |
|---|---|---|---|---|
| dsh-resource→DSHResource／`dsh.resource.register` | mTLS＋注册挑战、租户与池标签 | 指纹不符／挑战缺失 403 | **无路由**→Registration PEP | resourceDigest、attestChallengeId |
| dsh-resource→DSHResource／`dsh.resource.attest` | 逐次 nonce／epoch、密钥版本 | 重放／过期 401 | **无路由**→Attestation verifier | attestDigest、keyVersion |
| dsh-resource→DSHResource／`dsh.resource.heartbeat` | TTL 续租、断线 fail-closed | 超 TTL 410 | **无路由**→Pool 状态机 | lastSeenAt、leaseState |

`dsh.*` 主体是资源身份，与人类 SSO 身份分离；两者不得互相替代，资源 Action 不能推导人类审批权。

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
   > **SEC-01 对齐注引用（2026-11-13，只追加）**：TaskRun 不支持暂停，`/pause` 返回 409 `PAUSE_NOT_SUPPORTED`，「稍后继续」统一为停止后重跑（[H-12](../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md) 落地约束；TC-RUN-04）。本条的「pause」对 TaskRun 不适用，cancel 与 `rbr.release.pause`（PackageRelease）不受影响。详见 [task-order.md 末尾「SEC-01 对齐注」](./task-order.md) 第 3 节第 1 条（对齐注依据 D-18 / TC-D3-ARC-03）。
4. `APPROVAL_REQUIRED`、`APPROVAL_PAYLOAD_MISMATCH`、`APPROVAL_REPLAYED`、`APPROVAL_STALE`、`LEASE_INVALID`、`LEASE_QUOTA_EXCEEDED`、`LEASE_RECONCILIATION_REQUIRED`、`EGRESS_DENIED`、`IDEMPOTENCY_IN_PROGRESS` 按[错误契约](./adr-contract-drafts.md)返回；对外不泄露真实跨租户归属。
5. 外部超时为 `UNKNOWN`，只允许按 executionId／businessReceipt 对账；不支持查询或幂等的 R2／R3 写不得自动重试。

## SEC-02 登记（2026-11-13）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。本节登记两组角色和权限点（第 1 部分 D-14 租户级 `automation-operator`，第 2 部分 SEC-01 F1 撤权权限），状态以各条标注为准。行号以 2026-11-13 17:0x（UTC+8）工作区文件为准；代码均为未提交的工作区版本。

### 1. 租户级角色 `automation-operator`（D-14 / S1）

决策依据：`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md` §8 第 185 行 D-14（CONFIRMED）。原文只有「`automation-operator` 为**租户级**角色；AUTO 变更端点必须按 tenant 过滤」，下列细则来自 SEC 契约答复 S1～S8（`../EAAGP-004-v2/decisions/auto-d14-sec-flt-handoff-2026-11-13.md` 第 10–22 行）、decision-log 第 231–237 行（S6）和第 260–268 行（S4），并已与 AUTO 代码 `governance/src/automation/dispatch.ts`（工作区版本）逐条核对。

| # | 规则 | 依据 | 代码核对（dispatch.ts） | 状态 |
|---|---|---|---|---|
| 1 | 角色名 `automation-operator`，租户级；与 RUN `SYSTEM_TERMINATION_ROLES` 同名 | D-14；交接 S1（第 14 行） | 第 85 行 `requireAutomation` 放行 `admin`、`automation-operator`；`task-run-review.ts` 第 48 行 `SYSTEM_TERMINATION_ROLES = ['admin','automation-operator','system']` | 一致 |
| 2 | 租户只取认证上下文；`?tenantId=` 只是选择器，必须属于 `auth.tenantIds`，否则 403 `TENANT_ACCESS_DENIED`；请求体 tenantId 一律忽略 | 交接 S2（第 15 行） | 第 111–129 行 `tenantFor()` → `fleet-auth.singleTenant(req, query.tenantId)` | 一致（`AUTH_DISABLED=true` 时 fleet-auth 直接采用选择器，见交接 G7） |
| 3 | 一期 AUTO 人工端点不接受服务身份 / 节点证书：403 `AUTOMATION_HUMAN_ONLY` | 交接 S5（第 18 行） | 第 89–90 行（`auth.nodeId` / `auth.serviceId`） | 一致 |
| 4 | `admin` 在 AUTO 端点按租户级处理，一期不开跨租户运维通道 | decision-log 第 263 行（S4：**CONFIRMED**，Human 16:44），第 268 行关闭第 219 行「仍待 Human」 | `admin` 与 `automation-operator` 走同一 `tenantFor()`，同样受 `singleTenant` 约束，不能跨租户 | 已 CONFIRMED（见出入 a） |
| 5 | replay 使用权限点 `auto.dispatch.replay`，必填 reason，写审计 | 交接 S3（第 16 行）；decision-log 第 203–207 行（双人复核放二期，Manager 决定） | 第 146–151 行 `requireReason` → 400 `REASON_REQUIRED`（replay 第 589 行、tool-state 同样必填）；审计事件 `automation.dispatch.dead_letter_replayed`（交接第 16 行） | **部分一致**：`auto.dispatch.replay` 目前只是 authz_log / 审计的 action 名，**没有**接入策略引擎，也不是独立授予的权限点；凡持 `admin` / `automation-operator` 即可 replay（见出入 b） |
| 6 | 跨租户拒绝写 `authz_log` | 交接 S8（第 21 行） | 第 103–109 行 `logTenantDeny`（独立连接写入，事务回滚也保留）；写入时机：选择器被拒（第 121–126 行），以及按路径访问、且对象确实属于其他租户（第 131–144 行） | **部分一致**：只有跨租户拒绝才写（见出入 c） |
| 7 | 错误码分场景：按路径访问（含 `dispatchKey`）跨租户 → 404 `DISPATCH_NOT_FOUND`（防枚举例外）；显式选择器不匹配 → 403 `TENANT_ACCESS_DENIED` | decision-log 第 231–237 行（S6，Manager 入账，非正式 Human CONFIRMED） | 第 143 行 404；403 由 `singleTenant` 抛出 | 一致 |

适用端点（同一文件第 680–705 行）：`POST /api/v1/automation/dispatches`、`GET /api/v1/automation/dispatches`、`POST …/ttl-sweep`、`POST …/:key/dispatch`、`…/:key/retry`、`…/:key/replay`、`…/:key/tool-state`、`…/:key/dead-letter/close`（固定返回 409 `DEAD_LETTER_NOT_CLOSABLE`）。

核对出入（照实记录，本节不改代码）：
- a. 本任务说明写的是「S4 仍待 Human 确认」，但 decision-log 第 263 行已记 **S4：CONFIRMED**（Human 2026-11-13 16:44），第 268 行关闭了第 219 行的「仍待 Human」。交接文件第 6、17、90 行仍写「待 li」，尚未同步。decision-log 第 263 行要求 AUTO「在 G2 之后实施……并补测试」；当前代码行为已与 S4 一致，但 S4 专项测试是否补齐，本次没有核对。
- b. replay 没有独立权限：一期不拆角色（交接第 16、91 行），`auto.dispatch.replay` 未接入 casbin。双人复核放二期（decision-log 第 205 行）。
- c. `authz_log` 并非「每次拒绝都写」：角色不符（403 `AUTOMATION_FORBIDDEN`，第 93 行）、`AUTOMATION_HUMAN_ONLY`、`TENANT_MEMBERSHIP_REQUIRED` / `TENANT_SELECTION_REQUIRED`，以及对象确实不存在时，都不写。另外，选择器被拒时 `data_scope` 的 JSON 也写成 `reason: 'TENANT_MISMATCH'`，没有区分 `TENANT_ACCESS_DENIED`。
- d. AUTO 角色不符时的错误码是 `AUTOMATION_FORBIDDEN`，未认证时是 401 `UNAUTHORIZED`（第 87、93 行），与 SEC 模块的 `AUTHZ_DENIED` / `AUTH_REQUIRED` 命名不统一。

### 2. SEC-01 F1 新增的资源撤权权限点与角色（proposed）

代码依据：`governance/src/sec-resource-revocation.ts`（工作区未跟踪文件）导出的 `SEC_RESOURCE_REVOCATION_PERMISSIONS`（第 22–26 行），以及第 28–31 行的角色常量。

| 权限点（代码值） | 用途 / 端点 | 默认角色（代码） | 约束 | 状态 |
|---|---|---|---|---|
| `mkt.resource.revoke.request` | 提交吊销请求 `POST /api/v1/market/dsh/resources/:resourceId/revoke` → 202 REQUESTED | `admin`、`operator`、`sec-responder`、`security-approver` | 必带 `securityIncidentId`（本租户内存在）；TTL 15min | proposed |
| `sec.resource.revoke.approve` | 审批 / 驳回 `POST /api/v1/sec/resource-revocations/:id/decide`；break-glass 事后复核 `…/:id/post-review` 复用此权限 | `admin`、`sec-approver`、`security-approver` | SoD：同一主体不能批准，也不能驳回自己发起的请求，与角色无关（admin / security-approver 同样受限）；主体比较前先去空白、转小写；break-glass 执行人不能做自己的事后复核 | proposed |
| `sec.resource.revoke.breakglass` | 紧急吊销 `POST /api/v1/sec/resource-revocations/break-glass` → 202 BREAK_GLASS_EXECUTED | `sec-breakglass`、`security-breakglass`（**SEC 暂定，需身份系统做角色映射**） | **不包含 admin**，也不复用 approve；必带 `securityIncidentId`（缺失 → 422 `SECURITY_INCIDENT_REQUIRED`）；安全事件开立超过 24h → 403 `BREAK_GLASS_WINDOW_EXPIRED`（与 CRL 24h fail-closed 口径一致）；24h 内须由另一主体做事后复核 | proposed |

- 三个权限点都可以通过角色获得，也可以通过 `auth.permissions` 显式授予（代码第 371–384 行：`hasPermission`、`canApprove`、`canRequest`、`canBreakGlass`）。
- 租户：只取认证上下文（`fleet-auth.singleTenant` / `tenantScope`）。body / query 的 tenantId 不属于 `auth.tenantIds` → 403 `TENANT_ACCESS_DENIED`；按路径访问其他租户的对象 → 404 `RESOURCE_REVOCATION_NOT_FOUND`。所有拒绝都写 `authz_log`（`data_scope` 记真实原因码），变更类操作成功时写 `allowed=true`。口径与第 1 部分第 7 条的 S6 / S9 一致。
- 读接口（`GET /api/v1/sec/resource-revocations[/:id]`）只要求已登录且属于该租户，没有读权限点；审计 action 名为 `sec.resource.revoke.read`。
- 出入：
  - 本文件第 232 行写「`break_glass` 不是常驻 admin：双人……」。代码满足「不是常驻 admin」，但 break-glass 是单人即时执行，「双人」体现在 24h 内由另一主体做事后复核，不是执行前双人审批。是否满足第 232 行的「双人」，需要 SEC / Manager 判定。
  - 请求权限点沿用代码里原有的 `mkt.resource.revoke.request` 命名（`mkt.` 前缀）。它与本文件第 76 行 MKT 清单中的 `mkt.resource.manage` / `mkt.resource.read` 并列，但不在该清单里。

### 3. 注册表同步

- 截至本节追加时，`./action-registry.json` 中**没有** `mkt.resource.revoke.request`、`sec.resource.revoke.approve`、`sec.resource.revoke.breakglass`，也没有任何 `auto.dispatch.*` 条目。
- 同步登记（含 risk 分级、aliases、status）归 **TC-D3-SEC-03**；本节不改 JSON，也不改本文件第 69 行起的「机读注册表同步视图」。

## SEC-03 对账结果（2026-11-13）

> 只追加，不改上文；第 69 行起的「2.1 机读注册表同步视图」原表未改。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。**Manager 2026-11-13 17:19 裁定，属实施口径。** 详见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md)。

### 1. 机读注册表同步（`./action-registry.json`，171 → 180 条；顶层 `status` 仍为 `proposed`）

| 本文件 / 代码现用名 | 注册表 canonical（行） | risk | 说明 |
|---|---|---|---|
| `mkt.resource.revoke.request`（第 2 节、`governance/src/sec-resource-revocation.ts:23`） | `mkt.resource.revoke`（:153） | R2 | 现用名作为别名；**命名债**，二期改名；owner=FLT |
| `sec.resource.revoke.approve` | `sec.resourcerevocation.approve`（:113） | R3 | 别名 |
| `sec.resource.revoke.breakglass` | `sec.resourcerevocation.breakglass`（:114） | R3 | 别名；口径按 D-19（decision-log 第 270–275 行） |
| `sec.resource.revoke.post_review` | `sec.resourcerevocation.review`（:115） | R2 | 别名 |
| `sec.resource.revoke.read` | `sec.resourcerevocation.read`（:116） | R1 | 别名；GET 接口的读权限点在 TC-D3-SEC-05 补 |
| `sec.security_incident.create` | `sec.securityincident.create`（:117） | R2 | 别名 |
| `/gateway/rules` 写入（无现用名） | `sec.gatewayrules.manage`（:112） | R3 | TC-GW-P1-01 |
| `auto.dispatch.dispatch/retry/replay/tool-state/ttl-sweep` | `mkt.automation.manage`（:134） | R2 | 别名；`replay` 是审计动作名，不单独授予 |
| `auto.dispatch.list` | `mkt.automation.read`（:135） | R1 | 别名 |
| `auto.dispatch.create` | `mkt.automation.trigger`（:139） | R1 | 别名 |
| `gateway.egress` / `gateway.mcp` / `gateway.dsh-version` | `sec.egress.invoke`（:110）/ `run.tool.invoke`（:185）/ `dsh.version.check`（:167，新增） | R3 / R3 / R1 | 别名 |
| `task.cancel` / `task.terminate` / `task.termination_request` | `run.task.control`（:180） | R2 | 别名 |
| MKT-03「我的上架」 | `mkt.listing.read`（:127，新增） | R1 | OQ-13 |
| `mkt.package.read` / `mkt.package.publish` | 同名（:120–121），改为 `deprecated` | R1 / R3 | 一期替代：`mkt.catalog.read`、`mkt.listing.read` / `mkt.listing.submit`；二期退役 |
| `mkt.task.start` | 同名（:158），改为 `deprecated` | R2 | 替代为 `mkt.session.create`（:142）；二期退役 |

- 一期 `authz_log` 仍写代码现用名，通过 aliases 映射到 canonical。
- 待 RUN 确认两项：`/result` 是否记作 `run.event.append`；`mkt.automation.terminate` 与 `run.task.control` 怎么分工。

### 2. schema 与冻结

- `./action-registry.schema.json`：`status` 改为 `proposed`/`frozen` 枚举，并增加可选字段 `owner`。
- 冻结时点：QA-02 通过，且 li 完成 EAAGP-001～003 目标设计验收之后，由 Manager 改为 `frozen`。

### 3. PR-41

- PR-41 逐次审批挂在 `kind=action` 下，复用 `sec.approval.request` / `sec.approval.decide` / `sec.approval.consume`。
- 本文件第 2.1 节的视图不变。

### 4. TC-GW-P1-01 并入（2026-11-13）

> 只追加，接续本节（SEC-03 对账结果）。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：Manager 并入 TC-GW-P1-01 的指示。

- **权限点定名**：网关规则写入用 `sec.gatewayrules.manage`（R3，`./action-registry.json:112`）。GW 代码里的占位名 `gateway.rules.write`（`governance/src/gateway.ts:80`；审计 action 在 `:157`）已登记为它的别名。
- **角色定名（SEC 建议，待 Manager 确认）**：正式名为 `tenant-gateway-admin`，旧名 `tenant-admin`（`governance/src/gateway.ts:82` 占位）。理由：
  1. 沿用代码里现有角色的 kebab-case「范围/领域-职能」风格，与 `automation-operator`、`security-approver`、`sec-breakglass` 一致。
  2. 不复用 `admin`：`admin` 是平台全局管理员（`gateway.ts:81`、`auth.ts:105`）。
  3. 不直接复用逻辑角色 `tenant_admin`：本文件第 220 行给 `tenant_admin` 定的授予上限是「本租户 membership／role grant／租约撤销」，不包括网关脱敏和限流规则。这类 R3 变更应单独授予（最小权限）。如果 Manager 决定扩大 `tenant_admin` 的上限，可以改为把 `tenant-gateway-admin` 映射到 `tenant_admin`，权限点不变。
- **一期约定：网关租户规则的资源名用前缀 `tenant:<tenantId>:<resource>` 表示**（TC-GW-P1-01；`governance/src/gateway.ts:75-76`、`:83-92`）。
  - 不带前缀的规则是全局规则，只有平台 `admin` 可写（`:126-128`）。
  - 前缀格式错误时返回 400 `GATEWAY_RULE_TENANT_INVALID`（`:170-173`）。
  - `gateway_rule` 表一期不加 `tenant_id` 列。
- **生效前提**：显式权限点这条授权路径在生产链路里目前不起作用，因为 `governance/src/index.ts:96-101` 构造 `auth` 时不填 `permissions`，所以只有角色有效。另外，`role_assignment` 不分租户。这两项已登记到 TC-D3-SEC-05，见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md) §10。

### 5. Manager 定案与口径更正（2026-11-13 17:37）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。详见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md) §11。

- **角色定案**：第 333 行「SEC 建议，待 Manager 确认」已由 Manager 定案。正式角色名为 `tenant-gateway-admin`，`tenant-admin` 记为旧名（alias）；`tenant_admin`（第 220 行）的范围不扩大。
- **更正第 279 行**：第 279 行「也可以通过 `auth.permissions` 显式授予」与生产链路不符。生产认证钩子 `governance/src/index.ts:96-101`，以及 `AUTH_DISABLED`、服务 mTLS、节点证书分支，都不填 `auth.permissions`，所以这三个权限点**当前只按角色生效**，不能按权限点单独授予。权限点映射接入归 SEC，是 TC-D3-SEC-05 的实现项；接入完成前，本文件各处一律按「当前只按角色生效」理解（第 341 行「生效前提」同此口径）。

### 6. TC-GW-P1-02 审计动作名登记（2026-11-13）

> 只追加，不改上文。追加人：SEC（Grok Bot 执行者），2026-11-13（UTC+8）。依据：Manager 指示。核对版本：`governance/src/gateway.ts`，SHA256 `16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308`（17:39 修改）。详见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md) §12。

| 审计动作名 | 代码出现位置（`gateway.ts`） | 接口 | 实际门禁 | 登记 |
|---|---|---|---|---|
| `gateway.rules.read` | :327（拒绝审计） | `GET /gateway/rules`（:321） | `ruleVisibilityOf`（:207-220）：平台 `admin` 看全部；其他主体只看全局规则和本租户前缀规则（:330-332 过滤） | **审计动作名，不作为权限点** |
| `gateway.mask` | :391、:402（拒绝审计） | `POST /gateway/mask`（:382） | `ruleVisibilityOf` + `canAccessRule`（:222-226）；跨租户前缀资源在查库前拒绝 | **审计动作名，不作为权限点** |
| `gateway.ratelimit` | :425、:436、:448（拒绝审计） | `POST /gateway/check`（:416） | `ruleVisibilityOf` + `canAccessRule`；全局资源按租户分桶计数（`rateLimitTenantOf`，:232） | **审计动作名，不作为权限点** |

- 写法参照 `auto.dispatch.replay`（本文件第 257、265 行）：这三个名字只是 `authz_log` 里的 action 名，不单独授予，也不进入角色→权限点映射。门禁是认证加租户可见性，不查权限点，与第 5 小节「当前只按角色生效」的口径一致。
- 三个名字只出现在拒绝路径（`denyWithAudit`，:295-314）；读取、脱敏、限流放行时不写 `authz_log`。
- 本轮不改 `./action-registry.json`。是否像 replay 那样作为别名挂到某个 canonical 下（注册表目前没有网关规则读类的 canonical），由 Manager 决定。
- **定案注（2026-11-13 17:47，Manager 裁定）**：第 362 行的待定项已定案。`gateway.rules.read`、`gateway.mask`、`gateway.ratelimit` 暂不挂到任何 canonical 下，只作为审计动作名，详见 [SEC-03 对账结果](./sec-03-reconcile-2026-11-13.md) §12.3。追加人：SEC（Grok Bot 执行者）。

## REBASE-001-003 注记（2026-12-04，U-10 / A-3）

> 只追加。第 7 行与第 148 行起的「无路由，默认拒绝」保留为历史句子。

MKT Listing/Grant API 已在 `governance/src/index.ts` 注册。那些行的现行读法是：路由已有，PEP 与租户回填仍要补；默认拒绝只覆盖尚未接入 PEP 的旧路径。离线 sweep 与 H-SEC-04 的六项差异（300 秒对象、阈值无夹取、无 R 级分支、`last_seen` 为空不收口、无时钟容差、收口间隔不强制）登记在 `.tasks/in-progress/REBASE-001-003/rebase-evidence.md` §4。数值相同不等于语义一致。本注记不改代码，不批准实施。
