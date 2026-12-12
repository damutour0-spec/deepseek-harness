/**
 * AUTOMATED SNAPSHOT of the canonical Action registry — do not edit by hand.
 *
 * Source: `.tasks/review/EAAGP-003/action-registry.json` (schemaVersion action-registry-v2).
 * Regenerate with `node governance/scripts/gen-action-registry-snapshot.mjs` after any registry change.
 * `test/sec-action-registry.test.mjs` fails when this snapshot and the source file diverge, so the
 * runtime never reads `.tasks/` (same rule as the approval enums: code is the runtime authority,
 * the design package is validated by tests).
 *
 * EAAGP-003 S0 D-05: `/authz/check` must reject unregistered / ambiguous Actions; S0 D-07:
 * audit writes canonical Actions only. Adding an Action requires updating the registry first.
 */

export interface ActionRegistryEntryData {
  action: string;
  domain: string;
  resource: string;
  risk: string;
  aliases: string[];
  status: string;
  owner?: string;
  semantics?: string;
  authorization?: string;
}

export interface ActionRegistryData {
  schemaVersion: string;
  registryId: string;
  status: string;
  aliasVersion: string;
  actions: ActionRegistryEntryData[];
  ambiguousAliases: Record<string, string[]>;
}

export const ACTION_REGISTRY_DATA: ActionRegistryData = {
  "schemaVersion": "action-registry-v2",
  "registryId": "eaagp-action-registry-2026-11-06",
  "status": "proposed",
  "aliasVersion": "aliases-v2",
  "actions": [
    {
      "action": "ast.definition.create",
      "domain": "ast",
      "resource": "AssetDefinition",
      "risk": "R1",
      "aliases": [
        "asset.definition.create"
      ],
      "status": "active"
    },
    {
      "action": "ast.definition.read",
      "domain": "ast",
      "resource": "AssetDefinition",
      "risk": "R0",
      "aliases": [
        "asset.definition.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.definition.update",
      "domain": "ast",
      "resource": "AssetDefinition",
      "risk": "R1",
      "aliases": [
        "asset.definition.update"
      ],
      "status": "active"
    },
    {
      "action": "ast.asset.list",
      "domain": "ast",
      "resource": "Asset",
      "risk": "R0",
      "aliases": [
        "asset.list"
      ],
      "status": "active"
    },
    {
      "action": "ast.asset.read",
      "domain": "ast",
      "resource": "Asset",
      "risk": "R0",
      "aliases": [
        "asset.metadata.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.draft.create",
      "domain": "ast",
      "resource": "AssetDraft",
      "risk": "R1",
      "aliases": [
        "asset.draft.create"
      ],
      "status": "active"
    },
    {
      "action": "ast.draft.read",
      "domain": "ast",
      "resource": "AssetDraft",
      "risk": "R0",
      "aliases": [
        "asset.draft.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.draft.update",
      "domain": "ast",
      "resource": "AssetDraft",
      "risk": "R1",
      "aliases": [
        "asset.draft.update",
        "asset.write"
      ],
      "status": "active"
    },
    {
      "action": "ast.draft.write",
      "domain": "ast",
      "resource": "AssetDraft",
      "risk": "R1",
      "aliases": [
        "asset.draft.write"
      ],
      "status": "deprecated"
    },
    {
      "action": "ast.draft.delete",
      "domain": "ast",
      "resource": "AssetDraft",
      "risk": "R1",
      "aliases": [
        "asset.draft.delete"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.freeze",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R2",
      "aliases": [
        "asset.version.freeze"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.evaluate",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R2",
      "aliases": [
        "asset.version.evaluate"
      ],
      "status": "active",
      "owner": "AST",
      "semantics": "显式生命周期迁移到 EVALUATED（既有评估事实的生命周期投影），不重新执行评估。",
      "authorization": "同租户主体必须显式持有本动作；不因 ast.version.freeze、ast.version.publish 或 ast.evaluation.append 被隐含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.version.approve",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R3",
      "aliases": [
        "asset.version.approve"
      ],
      "status": "active",
      "owner": "AST",
      "semantics": "显式生命周期迁移到 APPROVED；SEC approvalId 的消费仍由既有生命周期/SEC 逻辑校验，本动作不替代审批。",
      "authorization": "同租户主体必须显式持有本动作；不因 ast.version.publish 或 rbr.release.approve 被隐含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.version.publish",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R2",
      "aliases": [
        "asset.version.publish"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.read",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R0",
      "aliases": [
        "asset.version.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.deprecate",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R2",
      "aliases": [
        "asset.version.deprecate",
        "asset.deprecate"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.readreferences",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R0",
      "aliases": [
        "asset.version.readReferences"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.consume",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R1",
      "aliases": [
        "asset.version.consume",
        "asset.consume"
      ],
      "status": "active"
    },
    {
      "action": "ast.version.export",
      "domain": "ast",
      "resource": "AssetVersion",
      "risk": "R3",
      "aliases": [
        "asset.version.export",
        "asset.export"
      ],
      "status": "active"
    },
    {
      "action": "ast.content.read",
      "domain": "ast",
      "resource": "AssetVersionContent",
      "risk": "R2",
      "aliases": [
        "asset.content.read",
        "asset.version.readContent",
        "asset.readContent"
      ],
      "status": "active"
    },
    {
      "action": "ast.dependency.update",
      "domain": "ast",
      "resource": "AssetDependency",
      "risk": "R2",
      "aliases": [
        "asset.dependency.update"
      ],
      "status": "active"
    },
    {
      "action": "ast.dependency.readgraph",
      "domain": "ast",
      "resource": "AssetDependency",
      "risk": "R1",
      "aliases": [
        "asset.dependency.readGraph",
        "asset.readGraph"
      ],
      "status": "active"
    },
    {
      "action": "ast.share.create",
      "domain": "ast",
      "resource": "ShareGrant",
      "risk": "R2",
      "aliases": [
        "asset.share.create"
      ],
      "status": "active"
    },
    {
      "action": "ast.share.revoke",
      "domain": "ast",
      "resource": "ShareGrant",
      "risk": "R2",
      "aliases": [
        "asset.share.revoke"
      ],
      "status": "active"
    },
    {
      "action": "ast.share.read",
      "domain": "ast",
      "resource": "ShareGrant",
      "risk": "R1",
      "aliases": [
        "asset.share.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.create",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R2",
      "aliases": [
        "asset.variant.create"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.read",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R0",
      "aliases": [
        "asset.variant.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.update",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R1",
      "aliases": [
        "asset.variant.update"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.rebase",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R2",
      "aliases": [
        "asset.variant.rebase"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.materialize",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R2",
      "aliases": [
        "asset.variant.materialize"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.readdiff",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R1",
      "aliases": [
        "asset.variant.readDiff"
      ],
      "status": "active"
    },
    {
      "action": "ast.variant.derive",
      "domain": "ast",
      "resource": "AssetVariant",
      "risk": "R2",
      "aliases": [],
      "status": "deprecated"
    },
    {
      "action": "ast.candidate.create",
      "domain": "ast",
      "resource": "AssetCandidate",
      "risk": "R1",
      "aliases": [
        "asset.candidate.create"
      ],
      "status": "active"
    },
    {
      "action": "ast.candidate.transform",
      "domain": "ast",
      "resource": "AssetCandidate",
      "risk": "R2",
      "aliases": [
        "asset.candidate.transform"
      ],
      "status": "active"
    },
    {
      "action": "ast.candidate.review",
      "domain": "ast",
      "resource": "AssetCandidate",
      "risk": "R2",
      "aliases": [
        "asset.candidate.review"
      ],
      "status": "active"
    },
    {
      "action": "ast.candidate.handoff",
      "domain": "ast",
      "resource": "AssetCandidate",
      "risk": "R2",
      "aliases": [
        "asset.candidate.handoff"
      ],
      "status": "active"
    },
    {
      "action": "ast.candidate.attachevidence",
      "domain": "ast",
      "resource": "CandidateRegressionEvidence",
      "risk": "R2",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "为 Candidate 附加回归证据。不授予评审、交接或读取来源 TaskRun。",
      "authorization": "仅当主体 permissions 显式包含本动作时允许。不由 ast.candidate.review 或 ast.candidate.handoff 蕴含。E0 证据不得标为真实系统通过。未登记名称返回 403 ACTION_NOT_REGISTERED，不得用角色白名单代替本动作。"
    },
    {
      "action": "ast.schema.validate",
      "domain": "ast",
      "resource": "SchemaValidation",
      "risk": "R1",
      "aliases": [
        "asset.schema.validate"
      ],
      "status": "active"
    },
    {
      "action": "ast.schema.bindterm",
      "domain": "ast",
      "resource": "SchemaFieldBinding",
      "risk": "R2",
      "aliases": [
        "asset.schema.bindTerm"
      ],
      "status": "active"
    },
    {
      "action": "ast.ontology.createterm",
      "domain": "ast",
      "resource": "OntologyTerm",
      "risk": "R2",
      "aliases": [
        "asset.ontology.createTerm",
        "asset.createTerm"
      ],
      "status": "active"
    },
    {
      "action": "ast.ontology.deprecateterm",
      "domain": "ast",
      "resource": "OntologyTerm",
      "risk": "R2",
      "aliases": [
        "asset.ontology.deprecateTerm"
      ],
      "status": "active"
    },
    {
      "action": "ast.ontology.reviewmapping",
      "domain": "ast",
      "resource": "OntologyMapping",
      "risk": "R2",
      "aliases": [
        "asset.ontology.reviewMapping"
      ],
      "status": "active"
    },
    {
      "action": "ast.impact.analyze",
      "domain": "ast",
      "resource": "ImpactAnalysis",
      "risk": "R1",
      "aliases": [
        "asset.impact.analyze"
      ],
      "status": "active"
    },
    {
      "action": "ast.impact.read",
      "domain": "ast",
      "resource": "ImpactAnalysis",
      "risk": "R0",
      "aliases": [
        "asset.impact.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.impact.readruntimereference",
      "domain": "ast",
      "resource": "RuntimeReference",
      "risk": "R1",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "读取影响分析里 directness 为 runtime 的末端引用（RolePackage、Artifact、Release、Assignment）。",
      "authorization": "不由 ast.dependency.readgraph 或 ast.impact.read 蕴含。无本动作时这些 item 从响应中滤除。跨租户仍只在有效共享下可见。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.audit.read",
      "domain": "ast",
      "resource": "AssetAuditEvent",
      "risk": "R1",
      "aliases": [
        "asset.audit.read"
      ],
      "status": "active"
    },
    {
      "action": "ast.tool.evaluate",
      "domain": "ast",
      "resource": "AssetEvaluation",
      "risk": "R2",
      "aliases": [
        "asset.tool.evaluate"
      ],
      "status": "active"
    },
    {
      "action": "ast.highrisk.approve",
      "domain": "ast",
      "resource": "HighRiskApproval",
      "risk": "R3",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "批准 Tool 或 Connector 风险升至 HIGH、HIGH 风险提案采纳，以及 HIGH 绑定上的评估通过。",
      "authorization": "必须显式授予本动作。admin、tenant-admin、tenant-gateway-admin 等角色名本身不构成授权。不由 ast.tool.evaluate 或 ast.connector.acceptproposal 蕴含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.evaluation.append",
      "domain": "ast",
      "resource": "AssetEvaluation",
      "risk": "R2",
      "aliases": [
        "asset.evaluation.append"
      ],
      "status": "active"
    },
    {
      "action": "ast.evaluation.read",
      "domain": "ast",
      "resource": "AssetEvaluation",
      "risk": "R1",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "读取资产评估历史与重评状态，不写入评估，也不读取冻结原文。",
      "authorization": "同租户主体必须显式持有本动作。不由 ast.asset.read、ast.version.read、ast.tool.evaluate 或 ast.evaluation.append 蕴含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.connector.discover",
      "domain": "ast",
      "resource": "ConnectorDiscoveryRun",
      "risk": "R2",
      "aliases": [
        "asset.connector.discover"
      ],
      "status": "active"
    },
    {
      "action": "ast.connector.acceptproposal",
      "domain": "ast",
      "resource": "ConnectorChangeProposal",
      "risk": "R2",
      "aliases": [
        "asset.connector.acceptProposal",
        "asset.acceptProposal"
      ],
      "status": "active"
    },
    {
      "action": "ast.connector.readendpoint",
      "domain": "ast",
      "resource": "ConnectorEndpoint",
      "risk": "R1",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "读取 Connector 的 endpoint 引用。不返回账号、口令或秘密原文。",
      "authorization": "不由 ast.asset.read 或 sec.secretref.read 蕴含。无本动作时响应省略 endpointRef。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.connector.manage",
      "domain": "ast",
      "resource": "Connector",
      "risk": "R2",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "管理未绑定 Studio 草稿的 legacy Connector 实体：创建、读取、更新、删除及其元数据/健康/变更提议子资源。绑定草稿的 Connector 仍走 ast.draft.read / ast.draft.update。",
      "authorization": "租户只来自已验证 Principal，不接受请求体缺省；同租户主体必须显式持有本动作。不由 ast.connector.discover、ast.connector.acceptproposal 或 ast.draft.update 蕴含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "ast.modeling.manage",
      "domain": "ast",
      "resource": "ModelingSession",
      "risk": "R2",
      "aliases": [],
      "status": "active",
      "owner": "AST",
      "semantics": "管理 Modeling Studio 会话的创建、读取、结构生成、候选评审、联合校验与物化。物化创建的 asset_definition / asset_drafts 使用会话所属租户。",
      "authorization": "租户只来自已验证 Principal，不接受请求体缺省；同租户主体必须显式持有本动作。不由 ast.schema.validate、ast.candidate.review、ast.draft.create 或 ast.asset.read 蕴含。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "rbr.role.read",
      "domain": "rbr",
      "resource": "RoleDefinition",
      "risk": "R0",
      "aliases": [
        "role.metadata.read",
        "rbr.role-definition.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.role.create",
      "domain": "rbr",
      "resource": "RoleDefinition",
      "risk": "R1",
      "aliases": [
        "rbr.role-definition.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.role.update",
      "domain": "rbr",
      "resource": "RoleDefinition",
      "risk": "R1",
      "aliases": [
        "rbr.role-definition.update"
      ],
      "status": "active"
    },
    {
      "action": "rbr.role.write",
      "domain": "rbr",
      "resource": "RoleDefinition",
      "risk": "R1",
      "aliases": [
        "role.definition.write",
        "rbr.role-definition.write"
      ],
      "status": "deprecated"
    },
    {
      "action": "rbr.role.execute",
      "domain": "rbr",
      "resource": "RoleAssignment",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.package.read",
      "domain": "rbr",
      "resource": "RolePackage",
      "risk": "R0",
      "aliases": [
        "rbr.role-package.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.package.create",
      "domain": "rbr",
      "resource": "RolePackage",
      "risk": "R2",
      "aliases": [
        "rbr.role-package.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.package.consume",
      "domain": "rbr",
      "resource": "RolePackage",
      "risk": "R1",
      "aliases": [
        "rbr.role-package.consume"
      ],
      "status": "active"
    },
    {
      "action": "rbr.package.compose",
      "domain": "rbr",
      "resource": "RolePackage",
      "risk": "R2",
      "aliases": [
        "role.package.compose",
        "rbr.role-package.compose"
      ],
      "status": "deprecated"
    },
    {
      "action": "rbr.workflow.create",
      "domain": "rbr",
      "resource": "ReleaseWorkflow",
      "risk": "R1",
      "aliases": [
        "rbr.release-workflow.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.workflow.read",
      "domain": "rbr",
      "resource": "ReleaseWorkflow",
      "risk": "R0",
      "aliases": [
        "rbr.release-workflow.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.workflow.validate",
      "domain": "rbr",
      "resource": "ReleaseWorkflow",
      "risk": "R2",
      "aliases": [
        "rbr.release-workflow.validate"
      ],
      "status": "active"
    },
    {
      "action": "rbr.workflow.cancel",
      "domain": "rbr",
      "resource": "ReleaseWorkflow",
      "risk": "R2",
      "aliases": [
        "rbr.release-workflow.cancel"
      ],
      "status": "active"
    },
    {
      "action": "rbr.workflow.replace",
      "domain": "rbr",
      "resource": "ReleaseWorkflow",
      "risk": "R2",
      "aliases": [
        "rbr.release-workflow.replace"
      ],
      "status": "active"
    },
    {
      "action": "rbr.artifact.build",
      "domain": "rbr",
      "resource": "BuildArtifact",
      "risk": "R2",
      "aliases": [
        "artifact.build"
      ],
      "status": "active"
    },
    {
      "action": "rbr.artifact.read",
      "domain": "rbr",
      "resource": "BuildArtifact",
      "risk": "R1",
      "aliases": [
        "artifact.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.artifact.download",
      "domain": "rbr",
      "resource": "BuildArtifact",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.artifact.activate",
      "domain": "rbr",
      "resource": "BuildArtifact",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.evaluation.create",
      "domain": "rbr",
      "resource": "EvaluationRun",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.evaluation.read",
      "domain": "rbr",
      "resource": "EvaluationRun",
      "risk": "R0",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.approval.create",
      "domain": "rbr",
      "resource": "ApprovalRound",
      "risk": "R2",
      "aliases": [
        "rbr.release-approval.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.approval.read",
      "domain": "rbr",
      "resource": "ApprovalRound",
      "risk": "R1",
      "aliases": [
        "rbr.release-approval.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.approval.consume",
      "domain": "rbr",
      "resource": "ApprovalRound",
      "risk": "R3",
      "aliases": [
        "rbr.release-approval.consume"
      ],
      "status": "active"
    },
    {
      "action": "rbr.release.create",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R2",
      "aliases": [
        "release.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.release.execute",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R3",
      "aliases": [
        "release.rollout",
        "rbr.release.rollout"
      ],
      "status": "active"
    },
    {
      "action": "rbr.release.start",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.release.pause",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.release.resume",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "rbr.release.rollback",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R3",
      "aliases": [
        "release.rollback",
        "rbr.rollback.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.release.approve",
      "domain": "rbr",
      "resource": "ApprovalRound",
      "risk": "R3",
      "aliases": [
        "release.approve"
      ],
      "status": "active"
    },
    {
      "action": "rbr.release.approval.decide",
      "domain": "rbr",
      "resource": "PackageRelease",
      "risk": "R3",
      "aliases": [],
      "status": "active",
      "owner": "RBR",
      "semantics": "决定 package-release-approve。不授予 rbr.release.approve，也不代替发布路径上的消费。",
      "authorization": "只在该 kind 的审批决策路径识别 rbr-release-approver。平台 admin 仍可批。不写入全局 PDP，也不把 mkt-grant-approver 映射到本动作。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "rbr.manifest.issue",
      "domain": "rbr",
      "resource": "ReleaseManifest",
      "risk": "R2",
      "aliases": [
        "rbr.release-manifest.issue"
      ],
      "status": "active",
      "owner": "RBR",
      "semantics": "从已发布 PackageRelease 签发当前 ACTIVE ReleaseManifest（签名信封），不改变 Release 状态。",
      "authorization": "保留既有 Release 管理守卫；主体必须显式持有本动作，admin 角色名本身不构成授权。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "rbr.manifest.read",
      "domain": "rbr",
      "resource": "ReleaseManifest",
      "risk": "R1",
      "aliases": [
        "rbr.release-manifest.read"
      ],
      "status": "active",
      "owner": "RBR",
      "semantics": "读取 PackageRelease 的 ACTIVE ReleaseManifest 或按 manifestId 读取信封。",
      "authorization": "保留既有 Release 管理守卫；同租户主体必须显式持有本动作，跨租户按不可见对象 404 投影。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "rbr.manifest.verify",
      "domain": "rbr",
      "resource": "ReleaseManifest",
      "risk": "R1",
      "aliases": [
        "rbr.release-manifest.verify"
      ],
      "status": "active",
      "owner": "RBR",
      "semantics": "对存储的 ReleaseManifest 复算 contentDigest 与 Ed25519 签名，不签发新清单。",
      "authorization": "保留既有 Release 管理守卫；主体必须显式持有本动作，校验不改变 Manifest 状态。未登记名称 403 ACTION_NOT_REGISTERED。"
    },
    {
      "action": "rbr.rollout.create",
      "domain": "rbr",
      "resource": "ReleaseBatch",
      "risk": "R3",
      "aliases": [
        "rbr.release-batch.create"
      ],
      "status": "active"
    },
    {
      "action": "rbr.rollout.advance",
      "domain": "rbr",
      "resource": "ReleaseBatch",
      "risk": "R3",
      "aliases": [
        "rbr.release-batch.advance"
      ],
      "status": "active"
    },
    {
      "action": "rbr.target.read",
      "domain": "rbr",
      "resource": "ReleaseTarget",
      "risk": "R0",
      "aliases": [
        "rbr.release-target.read"
      ],
      "status": "active"
    },
    {
      "action": "rbr.target.write",
      "domain": "rbr",
      "resource": "ReleaseTarget",
      "risk": "R2",
      "aliases": [
        "rbr.release-target.write"
      ],
      "status": "active"
    },
    {
      "action": "rbr.assignment.read",
      "domain": "rbr",
      "resource": "RoleAssignment",
      "risk": "R0",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "sec.identity.sync",
      "domain": "sec",
      "resource": "Identity",
      "risk": "R2",
      "aliases": [
        "identity.sync"
      ],
      "status": "active"
    },
    {
      "action": "sec.membership.read",
      "domain": "sec",
      "resource": "TenantMembership",
      "risk": "R1",
      "aliases": [
        "membership.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.membership.manage",
      "domain": "sec",
      "resource": "TenantMembership",
      "risk": "R2",
      "aliases": [
        "membership.manage"
      ],
      "status": "active"
    },
    {
      "action": "sec.role.grant",
      "domain": "sec",
      "resource": "RoleAssignment",
      "risk": "R3",
      "aliases": [
        "role.assignment.manage"
      ],
      "status": "active"
    },
    {
      "action": "sec.policy.read",
      "domain": "sec",
      "resource": "PolicyVersion",
      "risk": "R1",
      "aliases": [
        "policy.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.policy.write",
      "domain": "sec",
      "resource": "PolicyVersion",
      "risk": "R2",
      "aliases": [
        "policy.write"
      ],
      "status": "active"
    },
    {
      "action": "sec.policy.publish",
      "domain": "sec",
      "resource": "PolicyVersion",
      "risk": "R3",
      "aliases": [
        "policy.publish"
      ],
      "status": "active"
    },
    {
      "action": "sec.approval.request",
      "domain": "sec",
      "resource": "ApprovalRequest",
      "risk": "R2",
      "aliases": [
        "approval.request"
      ],
      "status": "active"
    },
    {
      "action": "sec.approval.decide",
      "domain": "sec",
      "resource": "ApprovalDecision",
      "risk": "R3",
      "aliases": [
        "approval.decide"
      ],
      "status": "active"
    },
    {
      "action": "sec.approval.read",
      "domain": "sec",
      "resource": "ApprovalRequest",
      "risk": "R1",
      "aliases": [
        "approval.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.approval.consume",
      "domain": "sec",
      "resource": "ActionExecution",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "sec.approval.sweep",
      "domain": "sec",
      "resource": "ApprovalRequest",
      "risk": "R2",
      "aliases": [],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.approval.withdraw",
      "domain": "sec",
      "resource": "ApprovalRequest",
      "risk": "R2",
      "aliases": [
        "approval.withdraw"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.lease.issue",
      "domain": "sec",
      "resource": "OfflineLease",
      "risk": "R3",
      "aliases": [
        "lease.issue"
      ],
      "status": "active"
    },
    {
      "action": "sec.lease.revoke",
      "domain": "sec",
      "resource": "OfflineLease",
      "risk": "R2",
      "aliases": [
        "lease.revoke"
      ],
      "status": "active"
    },
    {
      "action": "sec.lease.read",
      "domain": "sec",
      "resource": "OfflineLease",
      "risk": "R1",
      "aliases": [
        "lease.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.audit.read",
      "domain": "sec",
      "resource": "AuditEvent",
      "risk": "R1",
      "aliases": [
        "audit.metadata.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.auditraw.read",
      "domain": "sec",
      "resource": "AuditRaw",
      "risk": "R3",
      "aliases": [
        "audit.raw.read",
        "sec.audit.raw.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.audit.export",
      "domain": "sec",
      "resource": "ExportJob",
      "risk": "R3",
      "aliases": [
        "audit.export"
      ],
      "status": "active"
    },
    {
      "action": "sec.audit.verify",
      "domain": "sec",
      "resource": "AuditCheckpoint",
      "risk": "R2",
      "aliases": [
        "audit.integrity.verify"
      ],
      "status": "active"
    },
    {
      "action": "sec.secretref.read",
      "domain": "sec",
      "resource": "SecretRef",
      "risk": "R1",
      "aliases": [
        "secret.reference.read",
        "sec.secret.ref.read"
      ],
      "status": "active"
    },
    {
      "action": "sec.secret.resolve",
      "domain": "sec",
      "resource": "SecretRef",
      "risk": "R3",
      "aliases": [
        "secret.resolve"
      ],
      "status": "active"
    },
    {
      "action": "sec.secret.rotate",
      "domain": "sec",
      "resource": "SecretRef",
      "risk": "R3",
      "aliases": [
        "secret.rotate"
      ],
      "status": "active"
    },
    {
      "action": "sec.egress.invoke",
      "domain": "sec",
      "resource": "Egress",
      "risk": "R3",
      "aliases": [
        "egress.invoke",
        "gateway.egress"
      ],
      "status": "active"
    },
    {
      "action": "sec.egress.manage",
      "domain": "sec",
      "resource": "EgressPolicy",
      "risk": "R3",
      "aliases": [
        "egress.policy.manage"
      ],
      "status": "active"
    },
    {
      "action": "sec.gatewayrules.manage",
      "domain": "sec",
      "resource": "GatewayRule",
      "risk": "R3",
      "aliases": [
        "gateway.rules.write"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.resourcerevocation.approve",
      "domain": "sec",
      "resource": "ResourceRevocation",
      "risk": "R3",
      "aliases": [
        "sec.resource.revoke.approve"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.resourcerevocation.breakglass",
      "domain": "sec",
      "resource": "ResourceRevocation",
      "risk": "R3",
      "aliases": [
        "sec.resource.revoke.breakglass"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.resourcerevocation.review",
      "domain": "sec",
      "resource": "ResourceRevocation",
      "risk": "R2",
      "aliases": [
        "sec.resource.revoke.post_review"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.resourcerevocation.read",
      "domain": "sec",
      "resource": "ResourceRevocation",
      "risk": "R1",
      "aliases": [
        "sec.resource.revoke.read"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "sec.securityincident.create",
      "domain": "sec",
      "resource": "SecurityIncident",
      "risk": "R2",
      "aliases": [
        "sec.security_incident.create"
      ],
      "status": "active",
      "owner": "SEC"
    },
    {
      "action": "mkt.catalog.read",
      "domain": "mkt",
      "resource": "Catalog",
      "risk": "R1",
      "aliases": [
        "market.catalog.read"
      ],
      "status": "active"
    },
    {
      "action": "mkt.package.read",
      "domain": "mkt",
      "resource": "MarketplacePackage",
      "risk": "R1",
      "aliases": [
        "market.package.read"
      ],
      "status": "deprecated"
    },
    {
      "action": "mkt.package.publish",
      "domain": "mkt",
      "resource": "MarketplacePackage",
      "risk": "R3",
      "aliases": [
        "market.publish"
      ],
      "status": "deprecated"
    },
    {
      "action": "mkt.listing.create",
      "domain": "mkt",
      "resource": "Listing",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.listing.update",
      "domain": "mkt",
      "resource": "Listing",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.listing.submit",
      "domain": "mkt",
      "resource": "Listing",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.listing.review",
      "domain": "mkt",
      "resource": "ListingRevision",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.listing.unlist",
      "domain": "mkt",
      "resource": "Listing",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.listing.read",
      "domain": "mkt",
      "resource": "Listing",
      "risk": "R1",
      "aliases": [],
      "status": "active",
      "owner": "MKT"
    },
    {
      "action": "mkt.grant.request",
      "domain": "mkt",
      "resource": "UsageGrant",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.grant.read",
      "domain": "mkt",
      "resource": "UsageGrant",
      "risk": "R0",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.grant.approve",
      "domain": "mkt",
      "resource": "UsageGrant",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.grant.revoke",
      "domain": "mkt",
      "resource": "UsageGrant",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.grant.manage",
      "domain": "mkt",
      "resource": "UsageGrant",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.automation.subscribe",
      "domain": "mkt",
      "resource": "AutomationSubscription",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.automation.manage",
      "domain": "mkt",
      "resource": "AutomationSubscription",
      "risk": "R2",
      "aliases": [
        "auto.dispatch.dispatch",
        "auto.dispatch.retry",
        "auto.dispatch.replay",
        "auto.dispatch.tool-state",
        "auto.dispatch.ttl-sweep"
      ],
      "status": "active"
    },
    {
      "action": "mkt.automation.read",
      "domain": "mkt",
      "resource": "AutomationSubscription",
      "risk": "R1",
      "aliases": [
        "auto.dispatch.list",
        "mkt.automation.dispatch.read"
      ],
      "status": "active"
    },
    {
      "action": "mkt.automation.approve",
      "domain": "mkt",
      "resource": "AutomationSubscription",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.automation.review",
      "domain": "mkt",
      "resource": "ReviewTask",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.automation.terminate",
      "domain": "mkt",
      "resource": "TaskRun",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.automation.trigger",
      "domain": "mkt",
      "resource": "AutomationSubscription",
      "risk": "R1",
      "aliases": [
        "auto.dispatch.create"
      ],
      "status": "active"
    },
    {
      "action": "mkt.pool.read",
      "domain": "mkt",
      "resource": "ExecutionPool",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.pool.manage",
      "domain": "mkt",
      "resource": "ExecutionPool",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.session.create",
      "domain": "mkt",
      "resource": "Session",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.session.read",
      "domain": "mkt",
      "resource": "Session",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.session.ready",
      "domain": "mkt",
      "resource": "Session",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.session.heartbeat",
      "domain": "mkt",
      "resource": "Session",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.session.terminate",
      "domain": "mkt",
      "resource": "Session",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.tool.read",
      "domain": "mkt",
      "resource": "Tool",
      "risk": "R0",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.tool.manage",
      "domain": "mkt",
      "resource": "Tool",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.tool.grant",
      "domain": "mkt",
      "resource": "ToolGrant",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.tool.execute",
      "domain": "mkt",
      "resource": "ToolExecution",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.resource.read",
      "domain": "mkt",
      "resource": "DSHResource",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.resource.manage",
      "domain": "mkt",
      "resource": "DSHResource",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.resource.suspend",
      "domain": "mkt",
      "resource": "DSHResource",
      "risk": "R2",
      "aliases": [],
      "status": "active",
      "owner": "FLT"
    },
    {
      "action": "mkt.resource.revoke",
      "domain": "mkt",
      "resource": "DSHResource",
      "risk": "R2",
      "aliases": [
        "mkt.resource.revoke.request"
      ],
      "status": "active",
      "owner": "FLT"
    },
    {
      "action": "mkt.audit.read",
      "domain": "mkt",
      "resource": "MarketplaceAuditEvent",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.audit.export",
      "domain": "mkt",
      "resource": "MarketplaceExportJob",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.compensation.read",
      "domain": "mkt",
      "resource": "CompensationTask",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.compensation.manage",
      "domain": "mkt",
      "resource": "CompensationTask",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "mkt.task.start",
      "domain": "mkt",
      "resource": "Task",
      "risk": "R2",
      "aliases": [],
      "status": "deprecated"
    },
    {
      "action": "mkt.install.request",
      "domain": "mkt",
      "resource": "InstallRequest",
      "risk": "R2",
      "aliases": [
        "market.install.request"
      ],
      "status": "deprecated"
    },
    {
      "action": "mkt.install.approve",
      "domain": "mkt",
      "resource": "InstallRequest",
      "risk": "R3",
      "aliases": [
        "market.install.approve"
      ],
      "status": "deprecated"
    },
    {
      "action": "mkt.install.execute",
      "domain": "mkt",
      "resource": "InstallSnapshot",
      "risk": "R3",
      "aliases": [
        "market.install"
      ],
      "status": "deprecated"
    },
    {
      "action": "mkt.install.read",
      "domain": "mkt",
      "resource": "InstallSnapshot",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "dsh.resource.register",
      "domain": "dsh",
      "resource": "DSHResource",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "dsh.resource.attest",
      "domain": "dsh",
      "resource": "DSHResource",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "dsh.resource.heartbeat",
      "domain": "dsh",
      "resource": "DSHResource",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "dsh.version.check",
      "domain": "dsh",
      "resource": "DSHVersion",
      "risk": "R1",
      "aliases": [
        "gateway.dsh-version"
      ],
      "status": "active",
      "owner": "GW"
    },
    {
      "action": "fleet.node.heartbeat",
      "domain": "fleet",
      "resource": "Node",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "fleet.node.read",
      "domain": "fleet",
      "resource": "Node",
      "risk": "R0",
      "aliases": [
        "node.read"
      ],
      "status": "active"
    },
    {
      "action": "fleet.node.manage",
      "domain": "fleet",
      "resource": "Node",
      "risk": "R2",
      "aliases": [
        "node.manage"
      ],
      "status": "active"
    },
    {
      "action": "fleet.instance.read",
      "domain": "fleet",
      "resource": "RuntimeInstance",
      "risk": "R0",
      "aliases": [
        "instance.read"
      ],
      "status": "active"
    },
    {
      "action": "fleet.assignment.manage",
      "domain": "fleet",
      "resource": "Assignment",
      "risk": "R2",
      "aliases": [
        "assignment.manage"
      ],
      "status": "active"
    },
    {
      "action": "fleet.assignment.sync",
      "domain": "fleet",
      "resource": "Assignment",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "fleet.desired.write",
      "domain": "fleet",
      "resource": "DesiredState",
      "risk": "R3",
      "aliases": [
        "release.desired.write"
      ],
      "status": "active"
    },
    {
      "action": "fleet.device.control",
      "domain": "fleet",
      "resource": "Node",
      "risk": "R3",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "run.task.create",
      "domain": "run",
      "resource": "TaskRun",
      "risk": "R2",
      "aliases": [
        "run.create"
      ],
      "status": "active"
    },
    {
      "action": "run.task.read",
      "domain": "run",
      "resource": "TaskRun",
      "risk": "R0",
      "aliases": [
        "run.read"
      ],
      "status": "active"
    },
    {
      "action": "run.task.control",
      "domain": "run",
      "resource": "TaskRun",
      "risk": "R2",
      "aliases": [
        "run.control",
        "task.cancel",
        "task.terminate",
        "task.termination_request"
      ],
      "status": "active"
    },
    {
      "action": "run.event.append",
      "domain": "run",
      "resource": "RunEvent",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "run.evidence.read",
      "domain": "run",
      "resource": "RunEvidence",
      "risk": "R1",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "run.evidenceraw.read",
      "domain": "run",
      "resource": "RunEvidenceRaw",
      "risk": "R3",
      "aliases": [
        "run.raw.read",
        "run.evidence.raw.read"
      ],
      "status": "active"
    },
    {
      "action": "run.tool.read",
      "domain": "run",
      "resource": "Tool",
      "risk": "R0",
      "aliases": [
        "tool.metadata.read"
      ],
      "status": "active"
    },
    {
      "action": "run.tool.invoke",
      "domain": "run",
      "resource": "ToolVersion",
      "risk": "R3",
      "aliases": [
        "tool.execute",
        "tool.invoke",
        "gateway.mcp"
      ],
      "status": "active"
    },
    {
      "action": "run.context.confirm",
      "domain": "run",
      "resource": "ContextSnapshot",
      "risk": "R2",
      "aliases": [],
      "status": "active"
    },
    {
      "action": "kcx.source.manage",
      "domain": "kcx",
      "resource": "KnowledgeSource",
      "risk": "R2",
      "aliases": [
        "knowledge.manage"
      ],
      "status": "active"
    },
    {
      "action": "kcx.knowledge.search",
      "domain": "kcx",
      "resource": "Knowledge",
      "risk": "R1",
      "aliases": [
        "knowledge.search"
      ],
      "status": "active"
    },
    {
      "action": "kcx.knowledgeraw.read",
      "domain": "kcx",
      "resource": "Document",
      "risk": "R3",
      "aliases": [
        "knowledge.raw.read",
        "kcx.knowledge.raw.read"
      ],
      "status": "active"
    },
    {
      "action": "kcx.snapshot.read",
      "domain": "kcx",
      "resource": "KnowledgeSnapshot",
      "risk": "R2",
      "aliases": [
        "knowledge.snapshot.read",
        "context.snapshot.read"
      ],
      "status": "active"
    },
    {
      "action": "kcx.context.preview",
      "domain": "kcx",
      "resource": "ContextProvider",
      "risk": "R1",
      "aliases": [
        "context.preview"
      ],
      "status": "active"
    },
    {
      "action": "kcx.context.resolve",
      "domain": "kcx",
      "resource": "ContextProvider",
      "risk": "R2",
      "aliases": [
        "context.resolve"
      ],
      "status": "active"
    },
    {
      "action": "kcx.contextraw.read",
      "domain": "kcx",
      "resource": "ContextRaw",
      "risk": "R3",
      "aliases": [
        "context.raw.read",
        "kcx.context.raw.read"
      ],
      "status": "active"
    }
  ],
  "ambiguousAliases": {
    "asset.read": [
      "ast.definition.read",
      "ast.version.read"
    ],
    "role.execute": [
      "rbr.role.execute",
      "rbr.release.execute"
    ],
    "execute": [
      "rbr.role.execute",
      "run.tool.invoke"
    ]
  }
};
