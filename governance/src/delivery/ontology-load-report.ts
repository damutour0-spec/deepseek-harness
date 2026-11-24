// P0-4：ONTOLOGY 条目的 loadReport 接受与持久化（governance 侧）。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md §5
//   节点 loadReport.loaded[] 对 ONTOLOGY 条目记录
//   { type, ref, version, digest, status, metadata: { schemaVersion, sourceDigest, compilerVersion } }；
//   governance 侧必须接受并持久化 version/digest/schemaVersion（节点消费由 P0-5 实现）。
//
// 边界：
//   - 不替代 `market_ready_evidence`（签名原文仍存该表）；这里只把 ONTOLOGY 装载事实规范化落库，
//     供 OBS/审计按 (sessionId, manifestDigest, entryRef) 查询。
//   - fail-closed：条目版本/digest/schemaVersion 与 SessionManifest Entry 不一致 → 拒绝 Ready；
//     未知 ONTOLOGY 条目（Manifest 未声明）→ 拒绝；不静默丢弃。
import { createHash } from 'node:crypto';
import { fail } from './schema.js';
import { normalizeManifestEntries, type ManifestEntry } from './session-manifest.js';

export const ONTOLOGY_ENTRY_TYPE = 'ONTOLOGY';
export const ONTOLOGY_ENTRY_SCHEMA_VERSION = 'eaagp.ontology/v1';
export const ONTOLOGY_ENTRY_SCHEMA_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;

export const ONTOLOGY_LOAD_ERRORS = Object.freeze({
  DIGEST_MISMATCH: 'ONT_LOAD_DIGEST_MISMATCH',
  VERSION_MISMATCH: 'ONT_LOAD_VERSION_MISMATCH',
  SCHEMA_MISMATCH: 'ONT_LOAD_SCHEMA_MISMATCH',
  REPORT_INVALID: 'ONT_LOAD_REPORT_INVALID',
} as const);

const LOAD_STATUSES = new Set(['LOADED', 'FAILED', 'SKIPPED']);
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

export interface OntologyLoadInput {
  entryRef: string;
  version: string;
  digest: string;
  status: string;
  schemaVersion: string;
  sourceDigest: string | null;
  compilerVersion: string | null;
  metadata: Record<string, unknown>;
  assetVersionId: string | null;
}

export interface OntologyLoadRow extends OntologyLoadInput {
  loadId: string;
  tenantId: string;
  sessionId: string;
  sessionManifestId: string | null;
  sessionManifestDigest: string;
  evidenceRowId: string | null;
}

function digestOf(payload: string): string {
  return 'sha256:' + createHash('sha256').update(payload, 'utf8').digest('hex');
}

function asObject(value: unknown): Record<string, any> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
}

/** loadReport 优先；旧版节点把 loaded[] 放在 evidence 顶层时回退（与 session-observability 同口径）。 */
export function loadReportOf(evidence: Record<string, any>): Record<string, any> {
  return asObject(evidence?.loadReport) ?? evidence ?? {};
}

/**
 * 从 Ready 证据中提取 ONTOLOGY 装载事实并对照 SessionManifest 校验。
 *
 * 校验（fail-closed）：
 *   1. loaded[] 必须是数组；每个 ONTOLOGY 条目必须在 Manifest 中有同 (type, ref) 的 Entry；
 *   2. version / digest 必须与 Entry 完全一致（`ONT_LOAD_VERSION_MISMATCH` / `ONT_LOAD_DIGEST_MISMATCH`）；
 *   3. LOADED 条目必须声明 `metadata.schemaVersion` 且形如 `eaagp.ontology/vN`（`ONT_LOAD_SCHEMA_MISMATCH`）；
 *   4. `metadata.sourceDigest` 若存在必须是 sha256 digest（`ONT_LOAD_REPORT_INVALID`）。
 */
export function extractOntologyLoads(input: {
  manifest: Record<string, any> | null | undefined;
  evidence: Record<string, any> | null | undefined;
}): OntologyLoadInput[] {
  const evidence = asObject(input.evidence);
  if (!evidence) return [];
  const report = loadReportOf(evidence);
  const loaded = report.loaded;
  if (loaded === undefined) return [];
  if (!Array.isArray(loaded)) fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, 'loadReport.loaded must be an array');

  const entries = normalizeManifestEntries(input.manifest?.entries ?? []);
  const ontologyEntries = new Map<string, ManifestEntry>();
  for (const entry of entries) {
    if (entry.type === ONTOLOGY_ENTRY_TYPE) ontologyEntries.set(entry.ref, entry);
  }
  const releaseById = new Map<string, any>();
  for (const entry of Array.isArray(input.manifest?.entries) ? input.manifest!.entries : []) {
    if (entry?.type === ONTOLOGY_ENTRY_TYPE && typeof entry?.assetVersionId === 'string' && entry.assetVersionId) {
      releaseById.set(entry.ref, entry.assetVersionId);
    }
  }

  const loads: OntologyLoadInput[] = [];
  const seen = new Set<string>();
  for (const item of loaded) {
    const row = asObject(item);
    if (!row) fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, 'each loadReport.loaded[] entry must be an object');
    if (String(row.type) !== ONTOLOGY_ENTRY_TYPE) continue;
    const ref = typeof row.ref === 'string' ? row.ref.trim() : '';
    if (!ref) fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, 'ONTOLOGY loadReport entry requires ref');
    if (seen.has(ref)) fail(409, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, `duplicate ONTOLOGY loadReport entry ${ref}`);
    seen.add(ref);

    const entry = ontologyEntries.get(ref);
    if (!entry) {
      fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, `loadReport contains ONTOLOGY entry ${ref} that the SessionManifest does not declare`);
    }
    const status = String(row.status ?? '').toUpperCase();
    if (!LOAD_STATUSES.has(status)) fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, `ONTOLOGY loadReport status ${String(row.status)} is invalid`);
    const version = typeof row.version === 'string' ? row.version.trim() : '';
    if (version !== entry.version) {
      fail(422, ONTOLOGY_LOAD_ERRORS.VERSION_MISMATCH, `ONTOLOGY ${ref} loaded version ${version || '<missing>'} does not match manifest ${entry.version}`, {
        ref, loaded: version || null, manifest: entry.version,
      });
    }
    const digest = typeof row.digest === 'string' ? row.digest.trim() : '';
    if (digest !== entry.digest) {
      fail(422, ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH, `ONTOLOGY ${ref} loaded digest ${digest || '<missing>'} does not match manifest ${entry.digest}`, {
        ref, loaded: digest || null, manifest: entry.digest,
      });
    }
    const metadata = asObject(row.metadata) ?? {};
    const schemaVersion = typeof metadata.schemaVersion === 'string' ? metadata.schemaVersion.trim() : '';
    if (status === 'LOADED') {
      if (!schemaVersion) {
        fail(422, ONTOLOGY_LOAD_ERRORS.SCHEMA_MISMATCH, `ONTOLOGY ${ref} LOADED without metadata.schemaVersion`);
      }
      if (!ONTOLOGY_ENTRY_SCHEMA_PATTERN.test(schemaVersion)) {
        fail(422, ONTOLOGY_LOAD_ERRORS.SCHEMA_MISMATCH, `ONTOLOGY ${ref} metadata.schemaVersion ${schemaVersion} is not a supported ontology schemaVersion`, {
          ref, schemaVersion,
        });
      }
      const declared = entry.metadata?.schemaVersion;
      if (typeof declared === 'string' && declared && declared !== schemaVersion) {
        fail(422, ONTOLOGY_LOAD_ERRORS.SCHEMA_MISMATCH, `ONTOLOGY ${ref} loaded schemaVersion ${schemaVersion} does not match manifest ${declared}`, {
          ref, loaded: schemaVersion, manifest: declared,
        });
      }
      const declaredSource = entry.metadata?.sourceDigest;
      const loadedSource = typeof metadata.sourceDigest === 'string' ? metadata.sourceDigest.trim() : '';
      if (declaredSource && loadedSource && declaredSource !== loadedSource) {
        fail(422, ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH, `ONTOLOGY ${ref} loaded sourceDigest does not match manifest metadata.sourceDigest`, {
          ref, loaded: loadedSource, manifest: declaredSource,
        });
      }
      if (!loadedSource) {
        fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, `ONTOLOGY ${ref} LOADED without metadata.sourceDigest`);
      }
      if (!DIGEST_PATTERN.test(loadedSource)) {
        fail(422, ONTOLOGY_LOAD_ERRORS.REPORT_INVALID, `ONTOLOGY ${ref} metadata.sourceDigest is not a sha256 digest`, { ref });
      }
    }
    const compilerVersion = typeof metadata.compilerVersion === 'string' && metadata.compilerVersion.trim()
      ? metadata.compilerVersion.trim()
      : null;
    loads.push({
      entryRef: ref,
      version: entry.version,
      digest: entry.digest,
      status,
      schemaVersion: schemaVersion || (typeof entry.metadata?.schemaVersion === 'string' ? entry.metadata.schemaVersion : ''),
      sourceDigest: typeof metadata.sourceDigest === 'string' && metadata.sourceDigest.trim() ? metadata.sourceDigest.trim() : null,
      compilerVersion,
      metadata: { ...metadata, entryDigest: entry.digest, manifestVersion: entry.version },
      assetVersionId: releaseById.get(ref) ?? null,
    });
  }
  return loads.sort((left, right) => left.entryRef.localeCompare(right.entryRef));
}

/** 一致性辅助：ONTOLOGY 条目字节的 canonical sha256 必须等于 Entry digest（节点/内容路由共用）。 */
export function ontologyEntryDigest(canonicalJson: string): string {
  return digestOf(canonicalJson);
}

export async function persistOntologyLoads(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  input: {
    tenantId: string;
    sessionId: string;
    sessionManifestId?: string | null;
    sessionManifestDigest: string;
    evidenceRowId?: string | null;
    loads: OntologyLoadInput[];
    now?: Date;
  },
): Promise<void> {
  if (!input.loads.length) return;
  const receivedAt = input.now ?? new Date();
  for (const load of input.loads) {
    // SessionManifest 会丢弃 assetVersionId；持久化时按 (asset_id, version) 解析不可变版本 id
    // （解析不到保持 NULL，不阻断 Ready——version/digest/schemaVersion 已由 Manifest 绑定）。
    let assetVersionId = load.assetVersionId;
    if (!assetVersionId) {
      const row = (await db.query(
        'SELECT id FROM asset_version WHERE asset_id=$1 AND version=$2',
        [load.entryRef, load.version],
      )).rows[0];
      assetVersionId = row?.id ?? null;
    }
    await db.query(
      `INSERT INTO session_ontology_load
         (load_id, tenant_id, session_id, session_manifest_id, session_manifest_digest, evidence_row_id,
          entry_ref, asset_version_id, version, digest, schema_version, source_digest, compiler_version,
          status, metadata, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (session_id, session_manifest_digest, entry_ref) DO UPDATE
         SET load_id=EXCLUDED.load_id, session_manifest_id=EXCLUDED.session_manifest_id,
             evidence_row_id=EXCLUDED.evidence_row_id, asset_version_id=EXCLUDED.asset_version_id,
             version=EXCLUDED.version, digest=EXCLUDED.digest, schema_version=EXCLUDED.schema_version,
             source_digest=EXCLUDED.source_digest, compiler_version=EXCLUDED.compiler_version,
             status=EXCLUDED.status, metadata=EXCLUDED.metadata, received_at=EXCLUDED.received_at`,
      [
        `sol.${Date.now()}.${Math.random().toString(36).slice(2, 10)}`,
        input.tenantId,
        input.sessionId,
        input.sessionManifestId ?? null,
        input.sessionManifestDigest,
        input.evidenceRowId ?? null,
        load.entryRef,
        assetVersionId,
        load.version,
        load.digest,
        load.schemaVersion,
        load.sourceDigest,
        load.compilerVersion,
        load.status,
        JSON.stringify(load.metadata),
        receivedAt,
      ],
    );
  }
}

export function ontologyLoadView(row: any): Record<string, unknown> {
  return {
    loadId: row.load_id,
    tenantId: row.tenant_id,
    sessionId: row.session_id,
    sessionManifestId: row.session_manifest_id ?? null,
    sessionManifestDigest: row.session_manifest_digest,
    evidenceRowId: row.evidence_row_id ?? null,
    type: ONTOLOGY_ENTRY_TYPE,
    ref: row.entry_ref,
    assetVersionId: row.asset_version_id ?? null,
    version: row.version,
    digest: row.digest,
    schemaVersion: row.schema_version,
    sourceDigest: row.source_digest ?? null,
    compilerVersion: row.compiler_version ?? null,
    status: row.status,
    metadata: row.metadata ?? {},
    receivedAt: row.received_at instanceof Date ? row.received_at.toISOString() : row.received_at,
  };
}

/** 读取会话的 ONTOLOGY 装载事实（OBS/排障；按 receivedAt 倒序）。 */
export async function listOntologyLoads(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  input: { tenantId: string; sessionId: string; sessionManifestDigest?: string | null; limit?: number },
): Promise<Array<Record<string, unknown>>> {
  const limit = Math.min(Math.max(Number(input.limit ?? 50) || 50, 1), 200);
  const rows = input.sessionManifestDigest
    ? (await db.query(
      'SELECT * FROM session_ontology_load WHERE tenant_id=$1 AND session_id=$2 AND session_manifest_digest=$3 ORDER BY entry_ref LIMIT $4',
      [input.tenantId, input.sessionId, input.sessionManifestDigest, limit],
    )).rows
    : (await db.query(
      'SELECT * FROM session_ontology_load WHERE tenant_id=$1 AND session_id=$2 ORDER BY received_at DESC LIMIT $3',
      [input.tenantId, input.sessionId, limit],
    )).rows;
  return rows.map(ontologyLoadView);
}
