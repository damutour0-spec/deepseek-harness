// EAAGP-002 B 阶段：C-06／AST 闭包 **E0 mock 夹具**（仅契约测试；不是生产实现，不创建 RolePackage／不做真实冻结）。
//
// 依据：.tasks/review/EAAGP-002/s0-c06-ast-closure.md §2.3／§2.4／§5.4、附录 A／B；
//       .tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md（D-S0-03 `assetId@version`、
//       D-S0-05 evaluationEvidence、D-S0-06 hard 递归／derived 不递归、D-S0-07 kcx.snapshot.read）。
//
// 该文件只被 test/rbr-closure-contract.test.mjs 引用；src/ 生产代码不导入它。
// E0 证据不能升级为 E1：没有真实 AST 生产端、没有闭包快照持久化、没有 RolePackage 冻结。
import { canonicalizeJson, sha256CanonicalDigest } from '../../src/role-definitions.ts';

export const MOCK_CLOSURE_MARKER = 'MOCK_E0_ONLY_NOT_PRODUCTION';
export const CLOSURE_SCHEMA_VERSION = 'closure-v1';
export const ALGORITHM_VERSION = 'closure-v1';
export const MOCK_RESOLVED_AT = '2026-11-17T10:00:00Z';

const D = (character) => `sha256:${character.repeat(64)}`;

const sortBy = (...keys) => (left, right) => {
  for (const key of keys) {
    const a = String(left?.[key] ?? '');
    const b = String(right?.[key] ?? '');
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
};

/** §2.3 冻结的 canonical 输入：排序后的六项。 */
export function dependencyDigestInput(snapshot) {
  return {
    nodes: [...(snapshot.nodes ?? [])].sort(sortBy('versionId')),
    edges: [...(snapshot.edges ?? [])].sort(sortBy('sourceVersionId', 'targetVersionId')),
    knowledgeSnapshots: [...(snapshot.knowledgeSnapshots ?? [])].sort(sortBy('snapshotId')),
    compatibilityResults: [...(snapshot.compatibilityResults ?? [])].sort(sortBy('subjectVersionId')),
    aclDecisions: [...(snapshot.aclDecisions ?? [])].sort(sortBy('versionId', 'action')),
    algorithmVersion: snapshot.algorithmVersion,
  };
}

export function dependencyDigestOf(snapshot) {
  return sha256CanonicalDigest(dependencyDigestInput(snapshot));
}

export function closureDigestOf(snapshot) {
  const nodes = [...(snapshot.nodes ?? [])].sort(sortBy('versionId'));
  const edges = [...(snapshot.edges ?? [])].sort(sortBy('sourceVersionId', 'targetVersionId'));
  return sha256CanonicalDigest({ nodes, edges });
}

/**
 * D-S0-05：评估证据独立 digest（不改变 dependencyDigest 六输入算法），供 RBR 双绑定。
 * 当前 AST 响应契约尚未包含该字段；此处只作为 E0 契约测试的**提案向量**，不冒充生产字段。
 */
export function evaluationDigestOf(snapshot) {
  const evidence = [...(snapshot.evaluationEvidence ?? [])].sort(sortBy('versionId'));
  return sha256CanonicalDigest(evidence);
}

export function closureSnapshotIdOf(dependencyDigest) {
  return `dcs_${String(dependencyDigest).replace(/^sha256:/, '').slice(0, 16)}`;
}

/**
 * 文档 §5.4 的可复算向量（契约示例 ID 形态 `av_*`）。用于证明 canonical／排序／截断规则可复现；
 * 不证明真实 AST 生产端。
 */
export const DOCUMENTED_VECTOR = Object.freeze({
  dependencyDigest: 'sha256:ceb68ebd9992ca4bb1d7900684ce6d7d12f90b8015448024eea9ff7448033517',
  closureSnapshotId: 'dcs_ceb68ebd9992ca4b',
  closureDigest: 'sha256:1108e54b200cf055b18685fcc42f3bba9608a0c479ab851689092974088dce05',
});

export function buildDocumentedVectorSnapshot() {
  return {
    closureSnapshotId: DOCUMENTED_VECTOR.closureSnapshotId,
    closureSchemaVersion: CLOSURE_SCHEMA_VERSION,
    resolvedAt: MOCK_RESOLVED_AT,
    dependencyDigest: DOCUMENTED_VECTOR.dependencyDigest,
    ownerVersionId: 'av_002',
    closureDigest: DOCUMENTED_VECTOR.closureDigest,
    nodes: [
      { versionId: 'av_001', contentDigest: D('a'), canonicalKind: 'skill', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
      { versionId: 'av_002', contentDigest: D('b'), canonicalKind: 'skill', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_b' },
      { versionId: 'av_schema', contentDigest: D('c'), canonicalKind: 'schema', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_b' },
    ],
    edges: [
      { sourceVersionId: 'av_002', targetVersionId: 'av_001', relationType: 'derived' },
      { sourceVersionId: 'av_002', targetVersionId: 'av_schema', relationType: 'hard' },
    ],
    knowledgeSnapshots: [{ snapshotId: 'ks_1', contentDigest: D('k'), aclDigest: D('q') }],
    compatibilityResults: [{ subjectVersionId: 'av_schema', validationId: 'sval_1', result: 'compatible', validatorVersion: 'jsonschema-validator-v1' }],
    aclDecisions: [
      { versionId: 'av_001', action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'EXPLICIT_SHARE_GRANT_READ', decisionId: 'dec_001' },
      { versionId: 'av_002', action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_002' },
      { versionId: 'av_schema', action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_003' },
    ],
    consumeDecisions: [
      { versionId: 'av_002', effect: 'PERMIT', decisionId: 'dec_consume_002', policyVersion: 'pdp-2026-11-17', policyDigest: D('p'), reasonCode: 'OWNER_SAME_TENANT' },
    ],
    evaluationEvidence: [
      { versionId: 'av_001', evaluationId: 'eval_001', status: 'VALID', digest: D('e') },
    ],
    algorithmVersion: ALGORITHM_VERSION,
    partial: false,
    truncated: false,
    allowed: true,
    requestId: 'req_mock_documented_vector',
    mockMarker: MOCK_CLOSURE_MARKER,
  };
}

export const MOCK_VERSION_IDS = Object.freeze([
  'asset_skill_rca_01@3.0.0',
  'asset_input_schema_01@1.0.0',
  'asset_output_schema_01@1.0.0',
  'asset_tool_qms_01@2.1.0',
  'asset_context_sop_01@1.2.0',
]);

/**
 * 默认 mock 闭包：ID 形态按 D-S0-03 使用代码实际 `${assetId}@${version}`。
 * 结构覆盖 §2.4 的 15 个消费字段；`partial/truncated=false`；compatibility 全 compatible；consume 全 PERMIT。
 */
export function buildMockClosure(overrides = {}) {
  const [skill, inputSchema, outputSchema, tool, context] = MOCK_VERSION_IDS;
  const snapshot = {
    closureSnapshotId: null,
    closureSchemaVersion: CLOSURE_SCHEMA_VERSION,
    resolvedAt: MOCK_RESOLVED_AT,
    dependencyDigest: null,
    ownerVersionId: skill,
    closureDigest: null,
    nodes: [
      { versionId: skill, contentDigest: D('1'), canonicalKind: 'skill', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
      { versionId: inputSchema, contentDigest: D('2'), canonicalKind: 'schema', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
      { versionId: outputSchema, contentDigest: D('3'), canonicalKind: 'schema', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
      { versionId: tool, contentDigest: D('4'), canonicalKind: 'tool', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
      { versionId: context, contentDigest: D('5'), canonicalKind: 'context', lifecycleStatus: 'ACTIVE', ownerTenantId: 'tenant_a' },
    ],
    edges: [
      { sourceVersionId: skill, targetVersionId: inputSchema, relationType: 'hard' },
      { sourceVersionId: skill, targetVersionId: outputSchema, relationType: 'hard' },
      { sourceVersionId: skill, targetVersionId: tool, relationType: 'hard' },
      // D-S0-06：derived 只记录证据，不递归。
      { sourceVersionId: skill, targetVersionId: context, relationType: 'derived' },
    ],
    knowledgeSnapshots: [{ snapshotId: 'ks_sop_2026_01', contentDigest: D('6'), aclDigest: D('7') }],
    compatibilityResults: [
      { subjectVersionId: inputSchema, validationId: 'sval_input_01', result: 'compatible', validatorVersion: 'jsonschema-validator-v1' },
      { subjectVersionId: outputSchema, validationId: 'sval_output_01', result: 'compatible', validatorVersion: 'jsonschema-validator-v1' },
    ],
    aclDecisions: [
      { versionId: skill, action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_read_skill' },
      { versionId: inputSchema, action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_read_input' },
      { versionId: outputSchema, action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_read_output' },
      { versionId: tool, action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_read_tool' },
      { versionId: context, action: 'ast.version.read', effect: 'PERMIT', reasonCode: 'OWNER_SAME_TENANT', decisionId: 'dec_read_context' },
      // D-S0-07：知识 ACL 使用 kcx.snapshot.read（001 aclDecision.action 正则需放行 kcx.，G-AST-10）。
      { versionId: 'ks_sop_2026_01', action: 'kcx.snapshot.read', effect: 'PERMIT', reasonCode: 'KCX_SNAPSHOT_READ', decisionId: 'dec_read_kcx' },
    ],
    consumeDecisions: MOCK_VERSION_IDS.map((versionId, index) => ({
      versionId,
      effect: 'PERMIT',
      decisionId: `dec_consume_${index + 1}`,
      policyVersion: 'pdp-2026-11-17',
      policyDigest: D('8'),
      reasonCode: 'OWNER_SAME_TENANT',
    })),
    evaluationEvidence: MOCK_VERSION_IDS.map((versionId, index) => ({
      versionId, evaluationId: `eval_${index + 1}`, status: 'VALID', digest: D('9'),
    })),
    algorithmVersion: ALGORITHM_VERSION,
    partial: false,
    truncated: false,
    allowed: true,
    requestId: 'req_mock_e0',
    mockMarker: MOCK_CLOSURE_MARKER,
    ...overrides,
  };
  snapshot.dependencyDigest = dependencyDigestOf(snapshot);
  snapshot.closureSnapshotId = closureSnapshotIdOf(snapshot.dependencyDigest);
  snapshot.closureDigest = closureDigestOf(snapshot);
  snapshot.evaluationDigest = evaluationDigestOf(snapshot);
  return snapshot;
}

/**
 * C-06 消费端失败关闭规则的**契约参考**（E0）。真实实现属于 C 阶段 002 消费映射；
 * B 阶段只用于证明 mock 闭包能否通过／被阻塞，不产生生产路径。
 */
export function closureFreezeBlockers(snapshot) {
  const blockers = [];
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return ['CLOSURE_SNAPSHOT_MISSING'];
  if (snapshot.closureSchemaVersion !== CLOSURE_SCHEMA_VERSION) blockers.push('CLOSURE_SCHEMA_UNSUPPORTED');
  if (snapshot.algorithmVersion !== ALGORITHM_VERSION) blockers.push('CLOSURE_ALGORITHM_UNSUPPORTED');
  if (typeof snapshot.closureSnapshotId !== 'string' || !/^dcs_[0-9a-f]{16}$/.test(snapshot.closureSnapshotId)) blockers.push('CLOSURE_SNAPSHOT_ID_MISSING');
  if (typeof snapshot.dependencyDigest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(snapshot.dependencyDigest)) blockers.push('DEPENDENCY_DIGEST_MISSING');
  if (snapshot.partial === true || snapshot.truncated === true) blockers.push('CLOSURE_INCOMPLETE');
  if (!Array.isArray(snapshot.nodes) || snapshot.nodes.length === 0) blockers.push('CLOSURE_NODES_EMPTY');
  for (const node of snapshot.nodes ?? []) {
    if (node?.lifecycleStatus !== 'ACTIVE') blockers.push('DEPRECATED_VERSION');
  }
  for (const result of snapshot.compatibilityResults ?? []) {
    if (result?.result !== 'compatible') blockers.push('INCOMPATIBLE_RUNTIME');
  }
  if (Array.isArray(snapshot.evaluationEvidence)) {
    for (const evidence of snapshot.evaluationEvidence) {
      if (evidence?.status !== 'VALID') blockers.push('EVALUATION_INVALID');
    }
    if (snapshot.evaluationDigest !== undefined) {
      try {
        if (evaluationDigestOf(snapshot) !== snapshot.evaluationDigest) blockers.push('EVALUATION_DIGEST_MISMATCH');
      } catch {
        blockers.push('EVALUATION_DIGEST_MISMATCH');
      }
    }
  }
  const consumeDecisions = snapshot.consumeDecisions ?? [];
  if (!consumeDecisions.length) blockers.push('CONSUME_DECISION_MISSING');
  for (const decision of consumeDecisions) {
    if (decision?.effect !== 'PERMIT') blockers.push('ASSET_CONSUME_DENIED');
  }
  for (const decision of snapshot.aclDecisions ?? []) {
    if (decision?.effect !== 'PERMIT') blockers.push('DEPENDENCY_NOT_CLOSED');
  }
  try {
    if (dependencyDigestOf(snapshot) !== snapshot.dependencyDigest) blockers.push('CLOSURE_DIGEST_MISMATCH');
  } catch {
    blockers.push('CLOSURE_DIGEST_UNCOMPUTABLE');
  }
  try {
    if (closureSnapshotIdOf(snapshot.dependencyDigest) !== snapshot.closureSnapshotId) blockers.push('CLOSURE_SNAPSHOT_ID_MISMATCH');
  } catch {
    blockers.push('CLOSURE_SNAPSHOT_ID_MISMATCH');
  }
  return [...new Set(blockers)];
}

/**
 * 附录 A 的消费映射（**E0 参考**）：nodes→assets（usageType／sequence 只能来自 RoleDefinition
 * assetRequirements，不得来自请求体）；knowledgeSnapshots 原样；返回的绑定对象刻意不含
 * packageDigest／frozen／frozenPayload —— B 阶段不冻结。
 */
export function projectConsumerBindings(snapshot, assetRequirements = []) {
  const byVersion = new Map(
    (Array.isArray(assetRequirements) ? assetRequirements : [])
      .filter((item) => item && typeof item === 'object')
      .map((item) => [item.assetVersionId, item]),
  );
  const assets = (snapshot.nodes ?? []).map((node) => {
    const requirement = byVersion.get(node.versionId);
    return {
      assetVersionId: node.versionId,
      contentDigest: node.contentDigest,
      usageType: requirement?.usageType ?? null,
      sequence: Number.isInteger(requirement?.sequence) ? requirement.sequence : null,
    };
  });
  return {
    dependencyClosureSnapshotId: snapshot.closureSnapshotId,
    dependencyDigest: snapshot.dependencyDigest,
    closureSchemaVersion: snapshot.closureSchemaVersion,
    assets,
    knowledgeSnapshots: (snapshot.knowledgeSnapshots ?? []).map((item) => ({
      snapshotId: item.snapshotId, contentDigest: item.contentDigest, aclDigest: item.aclDigest,
    })),
  };
}

/** 仅用于测试断言：确认冻结字段没有被 mock 路径带出来。 */
export const ROLE_PACKAGE_FREEZE_FIELDS = Object.freeze(['packageDigest', 'frozen', 'frozenPayload', 'closureSnapshotId']);

export { canonicalizeJson };
