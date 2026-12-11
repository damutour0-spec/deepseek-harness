// P0-5：ONTOLOGY 交付测试夹具。
//
// 只使用测试生成的 Ed25519 密钥、测试构造的 compiled JSON 与协议原语；
// 不连接治理面、不冒充真实 DSH 运行时、不连接 ERP/MCP。
import { canonicalJson, digestOfBytes } from '../session-protocol.mjs';
import { buildReadyEvidence } from '../session-ready.mjs';
import { createSessionFixture } from './session-fixtures.mjs';

export const ONTOLOGY_ASSET_ID = 'ontology.erp-kitting';
export const ONTOLOGY_VERSION = '0.1.0';
export const ONTOLOGY_COMPILER_VERSION = 'ontology-compiler/0.1.0';
export const ONTOLOGY_MEDIA_TYPE = 'application/vnd.eaagp.ontology+json';
export const ONTOLOGY_SOURCE_DIGEST = digestOfBytes(Buffer.from('apiVersion: eaagp.io/v1\nkind: Ontology\n', 'utf8'));

/** P0-3 §5 形状的 compiled JSON（裁到最小：1 对象/1 动作/1 toolRef）。 */
export function compiledOntologyDocument(overrides = {}) {
  return {
    apiVersion: 'eaagp.io/v1',
    kind: 'Ontology',
    schemaVersion: 'eaagp.ontology/v1',
    metadata: { name: 'erp-kitting', version: ONTOLOGY_VERSION, description: 'ERP 工单齐套检查（测试夹具）', labels: { domain: 'manufacturing' } },
    domain: { id: 'manufacturing', name: '制造业务' },
    objects: [{
      id: 'WorkOrder',
      name: '工单',
      primaryKey: 'workOrderNo',
      properties: [{ name: 'status', type: 'string', required: true }],
    }],
    relations: [],
    actions: [{
      id: 'query_work_order',
      name: '查询工单',
      target: 'WorkOrder',
      toolRef: 'erp.query_work_order',
      input: { workOrderNo: 'string' },
      output: ['WorkOrder'],
    }],
    rules: [],
    counts: { objects: 1, properties: 1, relations: 0, actions: 1, rules: 0 },
    toolRefs: ['erp.query_work_order'],
    ...overrides,
  };
}

export const ONTOLOGY_COMPILED = compiledOntologyDocument();
/** 交付字节 = canonicalJson(compiled) 的 UTF-8 编码（契约 §4.1）。 */
export const ONTOLOGY_BYTES = Buffer.from(canonicalJson(ONTOLOGY_COMPILED), 'utf8');
export const ONTOLOGY_DIGEST = digestOfBytes(ONTOLOGY_BYTES);

/** 构造 P0-4 §2.1 形状的 ONTOLOGY Entry（metadata 可由 overrides.metadata 覆盖）。 */
export function createOntologyEntry(overrides = {}) {
  const metadataOverrides = overrides.metadata ?? {};
  const entry = {
    type: 'ONTOLOGY',
    ref: ONTOLOGY_ASSET_ID,
    assetVersionId: `${ONTOLOGY_ASSET_ID}@${ONTOLOGY_VERSION}`,
    version: ONTOLOGY_VERSION,
    digest: ONTOLOGY_DIGEST,
    delivery: 'ARTIFACT',
    mandatory: true,
    ...overrides,
    metadata: {
      schemaVersion: 'eaagp.ontology/v1',
      compilerVersion: ONTOLOGY_COMPILER_VERSION,
      domain: 'manufacturing',
      sourceDigest: ONTOLOGY_SOURCE_DIGEST,
      contentDigest: ONTOLOGY_DIGEST,
      objectCount: 1,
      propertyCount: 1,
      relationCount: 0,
      actionCount: 1,
      ruleCount: 0,
      toolRefs: ['erp.query_work_order'],
      mediaType: ONTOLOGY_MEDIA_TYPE,
      size: ONTOLOGY_BYTES.length,
      descriptorVersion: 'eaagp.ontology-spec/v1',
      ...metadataOverrides,
    },
  };
  return entry;
}

/**
 * 以标准会话夹具为底，追加 ONTOLOGY Entry 并重新签名。
 * `omitOntology:true` 用于“无 ONTOLOGY manifest 基线不变”用例。
 */
export function createOntologySession(options = {}) {
  const base = createSessionFixture();
  const entry = options.entry ?? createOntologyEntry();
  const manifest = base.withEntries((entries) => {
    if (options.omitOntology === true) return;
    entries.push(entry);
  });
  const fetchArtifact = options.fetchArtifact ?? (async ({ entry: candidate }) => {
    if (candidate.type === 'ONTOLOGY') return options.ontologyBytes ?? ONTOLOGY_BYTES;
    if (candidate.type === 'SKILL') return options.skillBytes ?? base.artifact;
    return null;
  });
  // 在**追加了 ONTOLOGY 的 manifest** 上重新签名（base.withEntries 的闭包只认识基线 entries）。
  const withEntries = (mutate) => {
    const nextEntries = JSON.parse(JSON.stringify(manifest.entries));
    mutate(nextEntries);
    return base.signManifest({ ...manifest, entries: nextEntries });
  };
  const buildEvidence = (loadReport, evidenceOptions = {}) => buildReadyEvidence({
    manifest,
    loadReport,
    identity: base.resourceKey,
    resource: base.resource,
    pep: base.pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: base.now,
    ...evidenceOptions,
  });
  return {
    ...base,
    ontologyEntry: entry,
    manifest,
    fetchArtifact,
    withEntries,
    buildEvidence,
    load: (loadOptions = {}) => base.load({ manifest, fetchArtifact, ...loadOptions }),
  };
}

/** 已构建但未落盘的编译结果（用于非 canonical / 非法 JSON / digest 不符等负向用例）。 */
export function ontologyArtifactFor(bytes, { metadata = {}, ...entryOverrides } = {}) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const byteDigest = digestOfBytes(buffer);
  const entryDigest = entryOverrides.digest ?? byteDigest;
  return {
    bytes: buffer,
    byteDigest,
    digest: entryDigest,
    entry: createOntologyEntry({
      ...entryOverrides,
      digest: entryDigest,
      metadata: { contentDigest: entryDigest, size: buffer.length, ...metadata },
    }),
  };
}
