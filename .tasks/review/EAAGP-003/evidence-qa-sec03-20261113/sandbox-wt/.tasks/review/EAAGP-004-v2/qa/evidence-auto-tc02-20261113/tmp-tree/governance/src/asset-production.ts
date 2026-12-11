import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { compileDshPackage, digestContent, loadDshToolBindings } from './compiler.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[]; rowCount?: number | null }> };
type DependencyInput = { versionId: string; relationType?: string; sourcePath?: string; required?: boolean; reviewStatus?: string };
type VersionContent = { schema: unknown; deps: DependencyInput[]; acl: Record<string, unknown>; source?: Record<string, unknown> };

function fail(reply: any, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}
function actor(req: any, body?: any) {
  return process.env.AUTH_DISABLED === 'true' ? (body?.createdBy ?? 'dev') : req.auth?.userId;
}
function exactVersionId(value: unknown): value is string {
  return typeof value === 'string' && value.includes('@') && !/^(latest|stable)$/i.test(value.split('@').at(-1) ?? '');
}
function normalizeDependencies(input: unknown): DependencyInput[] {
  if (!Array.isArray(input)) return [];
  return input.map((item) => typeof item === 'string' ? { versionId: item } : item as DependencyInput);
}
function secretFindings(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => secretFindings(item, `${path}[${index}]`));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(value)) return [path];
    return [];
  }
  return Object.entries(value).flatMap(([key, item]) => {
    const next = `${path}.${key}`;
    if (/(?:password|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key)/i.test(key)
      && !/secretRef/i.test(key) && typeof item === 'string' && item.trim()) return [next];
    return secretFindings(item, next);
  });
}
async function wouldCycle(db: Db, source: string, target: string) {
  const { rows } = await db.query('SELECT source_version_id, target_version_id FROM asset_dependencies');
  const adjacency = new Map<string, string[]>();
  for (const edge of rows) adjacency.set(edge.target_version_id, [...(adjacency.get(edge.target_version_id) ?? []), edge.source_version_id]);
  const pending = [target];
  const visited = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (current === source) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...(adjacency.get(current) ?? []));
  }
  return false;
}

export async function freezeAssetVersion(db: Db, input: { assetId: string; version: string; content: VersionContent; createdBy: string | null; draftId?: string; variantId?: string; variantRevision?: number }) {
  const definition = await db.query('SELECT * FROM asset_definition WHERE id=$1', [input.assetId]);
  const asset = definition.rows[0];
  if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
  if (asset.status === 'deprecated') throw { status: 409, code: 'ASSET_DEPRECATED', message: 'deprecated assets cannot create new versions' };
  if (!input.version.trim() || /^(latest|stable)$/i.test(input.version)) throw { status: 400, code: 'IMMUTABLE_VERSION_REQUIRED', message: 'an explicit immutable version is required' };
  if (asset.kind === 'schema' && (!input.content.schema || typeof input.content.schema !== 'object')) throw { status: 422, code: 'SCHEMA_CONTENT_REQUIRED', message: 'schema assets require a JSON object schema' };
  const secrets = secretFindings(input.content);
  if (secrets.length) throw { status: 422, code: 'SECRET_CONTENT_DETECTED', message: `plaintext secret-like content at ${secrets.join(', ')}; use secretRef` };
  const dependencies = normalizeDependencies(input.content.deps);
  for (const dependency of dependencies) {
    if (!exactVersionId(dependency.versionId)) throw { status: 422, code: 'EXACT_DEPENDENCY_VERSION_REQUIRED', message: 'dependencies must use exact AssetVersion IDs, not latest/stable' };
    const target = await db.query(`SELECT av.id, av.asset_id, ad.tenant_id, ad.status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`, [dependency.versionId]);
    if (!target.rows[0]) throw { status: 422, code: 'DEPENDENCY_VERSION_NOT_FOUND', message: `dependency ${dependency.versionId} not found` };
    if (target.rows[0].tenant_id !== asset.tenant_id) throw { status: 422, code: 'CROSS_TENANT_DEPENDENCY', message: 'cross-tenant dependencies require an explicit governed contract' };
    if (target.rows[0].status === 'deprecated') throw { status: 422, code: 'DEPENDENCY_DEPRECATED', message: `dependency ${dependency.versionId} is deprecated` };
    if (await wouldCycle(db, `${input.assetId}@${input.version}`, dependency.versionId)) throw { status: 422, code: 'DEPENDENCY_CYCLE', message: `dependency cycle through ${dependency.versionId}` };
  }
  const versionId = `${input.assetId}@${input.version}`;
  const digest = digestContent({ schema: input.content.schema ?? null, deps: dependencies, acl: input.content.acl ?? {}, source: input.content.source ?? {} });
  const inserted = await db.query(
    `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by, source, draft_id, source_variant_id, source_variant_revision)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'unevaluated',$8,$9,$10,$11,$12) RETURNING *`,
    [versionId, input.assetId, input.version, digest, input.content.schema ?? null, JSON.stringify(dependencies), input.content.acl ?? {}, input.createdBy, input.content.source ?? {}, input.draftId ?? null, input.variantId ?? null, input.variantRevision ?? null],
  );
  for (const [index, dependency] of dependencies.entries()) {
    await db.query(
      `INSERT INTO asset_dependencies (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, source_path, required, review_status, dependency_digest, provenance, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [`dep.${digestContent([versionId, dependency.versionId, dependency.relationType ?? 'uses', dependency.sourcePath ?? '', index]).slice(7)}`, asset.tenant_id, versionId, dependency.versionId, dependency.relationType ?? 'uses', dependency.sourcePath ?? null, dependency.required ?? true, dependency.reviewStatus ?? 'confirmed', digestContent(dependency), { frozenFrom: versionId }, input.createdBy],
    );
  }
  await db.query('UPDATE asset_definition SET current_version=$2, updated_at=now() WHERE id=$1', [input.assetId, input.version]);
  return inserted.rows[0];
}

export async function runAssetEvaluation(pool: Pool, req: any, reply: any) {
  const body = req.body as any;
  if (!exactVersionId(body?.assetVersionId) || !body?.datasetVersion) return fail(reply, 400, 'ASSET_EVALUATION_FIELDS_REQUIRED', 'assetVersionId/datasetVersion are required');
  const { rows } = await pool.query(`SELECT av.*, ad.kind, ad.tenant_id, ad.status AS asset_status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`, [body.assetVersionId]);
  const version = rows[0];
  if (!version) return fail(reply, 404, 'VERSION_NOT_FOUND', 'asset version not found');
  const expected = digestContent({ schema: version.schema, deps: version.deps ?? [], acl: version.acl ?? {}, source: version.source ?? {} });
  const dependencyRows = (await pool.query('SELECT * FROM asset_dependencies WHERE source_version_id=$1', [version.id])).rows;
  const missing: string[] = [];
  for (const dependency of dependencyRows) {
    const target = await pool.query('SELECT 1 FROM asset_version WHERE id=$1', [dependency.target_version_id]);
    if (!target.rows[0]) missing.push(dependency.target_version_id);
  }
  const studioValidation = version.source?.studioValidationRequired
    ? (await pool.query(`SELECT id FROM studio_validation_runs WHERE draft_id=$1 AND content_digest=$2 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [version.draft_id, version.content_digest])).rows[0]
    : { id: 'not-required' };
  const studioFixture = version.kind === 'skill' && version.source?.studioValidationRequired
    ? (await pool.query(`SELECT id FROM studio_test_runs WHERE draft_id=$1 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [version.draft_id])).rows[0]
    : { id: 'not-required' };
  const checks = [
    { key: 'contentDigest', passed: expected === version.content_digest, evidence: expected },
    { key: 'plaintextSecretScan', passed: secretFindings({ schema: version.schema, deps: version.deps, acl: version.acl, source: version.source }).length === 0 },
    { key: 'dependencyClosure', passed: missing.length === 0, missing },
    { key: 'schemaContent', passed: version.kind !== 'schema' || Boolean(version.schema && typeof version.schema === 'object') },
    { key: 'studioSpecializedValidation', passed: Boolean(studioValidation), evidence: studioValidation?.id ?? 'missing' },
    { key: 'studioFixedRegression', passed: Boolean(studioFixture), evidence: studioFixture?.id ?? 'missing' },
    { key: 'sourceDeclared', passed: Boolean(version.source && Object.keys(version.source).length > 0), warning: true },
  ];
  const passed = checks.every((check) => check.passed || check.warning);
  const id = body.id ?? `aer.${Date.now()}`;
  const evaluation = await pool.query(
    `INSERT INTO asset_evaluation_runs (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) RETURNING *`,
    [id, version.tenant_id, version.id, version.content_digest, body.datasetVersion, body.gateVersion ?? 'asset-technical-gate-v1', passed ? 'passed' : 'failed', JSON.stringify(checks), actor(req, body)],
  );
  await pool.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [version.id, passed ? 'passed' : 'failed']);
  return evaluation.rows[0];
}

export async function runArtifactEvaluation(pool: Pool, req: any, reply: any) {
  const body = req.body as any;
  if (!body?.artifactId || !body?.datasetVersion) return fail(reply, 400, 'ARTIFACT_EVALUATION_FIELDS_REQUIRED', 'artifactId/datasetVersion are required');
  const artifact = (await pool.query('SELECT * FROM build_artifact WHERE id=$1', [body.artifactId])).rows[0];
  if (!artifact) return fail(reply, 404, 'ARTIFACT_NOT_FOUND', 'artifact not found');
  const rolePackage = (await pool.query('SELECT * FROM role_package WHERE id=$1', [artifact.role_package_id])).rows[0];
  const toolBindings = await loadDshToolBindings(pool, rolePackage.id);
  const compiled = compileDshPackage(rolePackage, artifact.compiler_version, artifact.runtime_version, toolBindings);
  const refs = (await pool.query('SELECT asset_version_id FROM role_package_assets WHERE role_package_id=$1', [rolePackage.id])).rows;
  const assetChecks = [] as Array<{ id: string; passed: boolean }>;
  for (const ref of refs) {
    const version = (await pool.query('SELECT eval_status FROM asset_version WHERE id=$1', [ref.asset_version_id])).rows[0];
    assetChecks.push({ id: ref.asset_version_id, passed: version?.eval_status === 'passed' });
  }
  const checks = [
    { key: 'reproducibleBuild', passed: compiled.contentDigest === artifact.content_digest, evidence: compiled.contentDigest },
    { key: 'runtimePinned', passed: Boolean(artifact.runtime_version && artifact.compiler_version) },
    { key: 'dependencyManifest', passed: Boolean(artifact.dependency_manifest) },
    { key: 'assetEvaluationClosure', passed: assetChecks.every((check) => check.passed), assets: assetChecks },
    { key: 'plaintextSecretScan', passed: secretFindings(artifact.dependency_manifest).length === 0 },
  ];
  const passed = checks.every((check) => check.passed);
  const evaluation = (await pool.query(
    `INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, checks, started_at, finished_at)
     VALUES ($1,'default',$2,$3,$4,$5,$6,$7,now(),now()) RETURNING *`,
    [body.id ?? `evr.${Date.now()}`, artifact.id, artifact.content_digest, body.datasetVersion, body.gateVersion ?? 'artifact-technical-gate-v1', passed ? 'passed' : 'failed', JSON.stringify(checks)],
  )).rows[0];
  await pool.query('INSERT INTO gate_decisions (id, evaluation_run_id, decision, reasons) VALUES ($1,$2,$3,$4)', [`gate.${Date.now()}`, evaluation.id, passed ? 'passed' : 'failed', { checks }]);
  return { ...evaluation, gateDecision: passed ? 'passed' : 'failed' };
}

export async function assertArtifactApprovedEvaluation(db: Db, artifactId: string, digest: string) {
  const result = await db.query(
    `SELECT er.id FROM evaluation_runs er JOIN gate_decisions gd ON gd.evaluation_run_id=er.id
     WHERE er.artifact_id=$1 AND er.content_digest=$2 AND er.status='passed' AND gd.decision='passed'
     ORDER BY er.finished_at DESC NULLS LAST LIMIT 1`, [artifactId, digest],
  );
  if (!result.rows[0]) throw { status: 409, code: 'ARTIFACT_EVALUATION_REQUIRED', message: 'a passed technical evaluation and gate for this exact artifact digest is required before approval' };
  return result.rows[0].id as string;
}

async function graph(pool: Pool, req: any, reply: any) {
  const versionId = (req.query as any).versionId as string;
  if (!exactVersionId(versionId)) return fail(reply, 400, 'EXACT_VERSION_REQUIRED', 'exact versionId is required');
  const depth = Math.min(Math.max(Number((req.query as any).depth ?? 1), 1), 6);
  const direction = (req.query as any).direction ?? 'both';
  const allEdges = (await pool.query('SELECT * FROM asset_dependencies ORDER BY created_at LIMIT 5000')).rows;
  const ids = new Set([versionId]);
  let frontier = [versionId];
  for (let level = 0; level < depth; level++) {
    const next: string[] = [];
    for (const edge of allEdges) {
      if (direction !== 'upstream' && frontier.includes(edge.source_version_id) && !ids.has(edge.target_version_id)) { ids.add(edge.target_version_id); next.push(edge.target_version_id); }
      if (direction !== 'downstream' && frontier.includes(edge.target_version_id) && !ids.has(edge.source_version_id)) { ids.add(edge.source_version_id); next.push(edge.source_version_id); }
    }
    frontier = next;
  }
  const nodes = (await pool.query(`SELECT av.id, av.version, av.content_digest, av.eval_status, ad.id AS asset_id, ad.name, ad.kind, ad.owner, ad.status, ad.tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=ANY($1)`, [[...ids]])).rows;
  const present = new Set(nodes.map((node) => node.id));
  const edges = allEdges.filter((edge) => ids.has(edge.source_version_id) && ids.has(edge.target_version_id));
  return { rootVersionId: versionId, snapshotAt: new Date().toISOString(), nodes, edges, missingVersionIds: [...ids].filter((id) => !present.has(id)) };
}

async function impact(pool: Pool, req: any, reply: any) {
  const assetId = req.params.id as string;
  const versionId = exactVersionId((req.query as any).versionId) ? (req.query as any).versionId : `${assetId}@${(await pool.query('SELECT current_version FROM asset_definition WHERE id=$1', [assetId])).rows[0]?.current_version}`;
  if (!exactVersionId(versionId)) return fail(reply, 400, 'EXACT_VERSION_REQUIRED', 'asset has no exact current version');
  const allEdges = (await pool.query('SELECT * FROM asset_dependencies ORDER BY created_at')).rows;
  const impacted = new Map<string, { distance: number; via: string[] }>();
  let frontier = [versionId];
  for (let distance = 1; distance <= 6 && frontier.length; distance++) {
    const next: string[] = [];
    for (const edge of allEdges.filter((item) => frontier.includes(item.target_version_id))) {
      if (edge.source_version_id === versionId) continue;
      const existing = impacted.get(edge.source_version_id);
      if (existing) existing.via.push(edge.target_version_id);
      else { impacted.set(edge.source_version_id, { distance, via: [edge.target_version_id] }); next.push(edge.source_version_id); }
    }
    frontier = next;
  }
  const ids = [...impacted.keys()];
  const assets = ids.length ? (await pool.query(`SELECT av.id AS version_id, av.version, ad.id, ad.name, ad.kind, ad.owner, ad.status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=ANY($1)`, [ids])).rows : [];
  const packageRows = (await pool.query('SELECT role_package_id FROM role_package_assets WHERE asset_version_id=ANY($1)', [[versionId, ...ids]])).rows;
  const packageIds = packageRows.map((row) => row.role_package_id);
  const packages = packageIds.length ? (await pool.query('SELECT id, role_id, version_label, content_digest, created_at FROM role_package WHERE id=ANY($1)', [packageIds])).rows : [];
  const artifacts = packageIds.length ? (await pool.query('SELECT id, role_package_id, content_digest, runtime_version, created_at FROM build_artifact WHERE role_package_id=ANY($1)', [packageIds])).rows : [];
  const artifactIds = artifacts.map((row) => row.id);
  const releases = artifactIds.length ? (await pool.query('SELECT id, artifact_id, status, content_digest, created_at FROM package_release WHERE artifact_id=ANY($1)', [artifactIds])).rows : [];
  const releaseIds = releases.map((row) => row.id);
  const assignments = releaseIds.length ? (await pool.query(
    `SELECT a.id, a.runtime_instance_id, a.role_id, a.desired_release_id, a.state,
       (a.observed_artifact_id IS DISTINCT FROM pr.artifact_id OR a.observed_digest IS DISTINCT FROM pr.content_digest) AS drift
     FROM runtime_assignments a JOIN package_release pr ON pr.id=a.desired_release_id
     WHERE a.desired_release_id=ANY($1)`, [releaseIds],
  )).rows : [];
  return { rootVersionId: versionId, snapshotAt: new Date().toISOString(), assets: assets.map((asset) => ({ ...asset, ...impacted.get(asset.version_id) })), packages, artifacts, releases, assignments };
}

export function registerAssetProduction(app: FastifyInstance, pool: Pool) {
  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); } catch (error: any) { return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error'); }
  };
  app.get('/api/v1/assets/:id/drafts', async (req) => ({ items: (await pool.query('SELECT * FROM asset_drafts WHERE asset_id=$1 ORDER BY updated_at DESC', [(req.params as any).id])).rows, nextCursor: null }));
  app.post('/api/v1/assets/:id/drafts', wrap(async (req) => {
    const body = req.body as any;
    const asset = (await pool.query('SELECT id FROM asset_definition WHERE id=$1', [req.params.id])).rows[0];
    if (!asset) throw { status: 404, code: 'ASSET_NOT_FOUND', message: 'asset not found' };
    const content = body.content ?? { schema: body.schema ?? null, deps: body.deps ?? [], acl: body.acl ?? {}, source: body.source ?? {} };
    return (await pool.query(`INSERT INTO asset_drafts (id, asset_id, base_version_id, content, revision, updated_by) VALUES ($1,$2,$3,$4,1,$5) RETURNING *`, [body.id ?? `draft.${Date.now()}`, req.params.id, body.baseVersionId ?? null, content, actor(req, body)])).rows[0];
  }));
  app.put('/api/v1/assets/:id/drafts/:draftId', wrap(async (req) => {
    const body = req.body as any;
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'DRAFT_REVISION_REQUIRED', message: 'revision is required' };
    const result = await pool.query(`UPDATE asset_drafts SET content=$3, revision=revision+1, updated_by=$4, updated_at=now() WHERE id=$1 AND asset_id=$2 AND revision=$5 RETURNING *`, [req.params.draftId, req.params.id, body.content ?? {}, actor(req, body), body.revision]);
    if (!result.rows[0]) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'draft was modified by another writer' };
    return result.rows[0];
  }));
  app.post('/api/v1/assets/:id/drafts/:draftId/freeze', wrap(async (req) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const draft = (await client.query('SELECT * FROM asset_drafts WHERE id=$1 AND asset_id=$2 FOR UPDATE', [req.params.draftId, req.params.id])).rows[0];
      if (!draft) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'draft not found' };
      if (req.body?.revision !== draft.revision) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'freeze requires the latest draft revision' };
      const version = await freezeAssetVersion(client, { assetId: req.params.id, version: req.body?.version, content: draft.content, createdBy: actor(req, req.body), draftId: draft.id });
      await client.query('COMMIT');
      return version;
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  }));
  app.post('/api/v1/asset-evaluation-runs', wrap((req, reply) => runAssetEvaluation(pool, req, reply)));
  app.get('/api/v1/asset-evaluation-runs', async (req) => {
    const versionId = (req.query as any).assetVersionId;
    const args = versionId ? [versionId] : [];
    const where = versionId ? 'WHERE asset_version_id=$1' : '';
    return { items: (await pool.query(`SELECT * FROM asset_evaluation_runs ${where} ORDER BY created_at DESC LIMIT 200`, args)).rows, nextCursor: null };
  });
  app.post('/api/v1/evaluation-runs', wrap((req, reply) => runArtifactEvaluation(pool, req, reply)));
  app.get('/api/v1/evaluation-runs', async (req) => ({ items: (await pool.query('SELECT * FROM evaluation_runs ORDER BY created_at DESC LIMIT 200')).rows, nextCursor: null }));
  app.get('/api/v1/asset-dependencies', wrap((req, reply) => graph(pool, req, reply)));
  app.get('/api/v1/assets/:id/impact', wrap((req, reply) => impact(pool, req, reply)));
  app.post('/api/v1/variants/:id/materialize', wrap(async (req) => {
    const variant = (await pool.query('SELECT * FROM variant WHERE id=$1', [req.params.id])).rows[0];
    if (!variant) throw { status: 404, code: 'VARIANT_NOT_FOUND', message: 'variant not found' };
    const parent = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [variant.parent_version_id])).rows[0];
    const allowed = new Set(['description', 'instructions', 'prompt', 'rules', 'examples', 'metadata']);
    const overlay = variant.overlay && typeof variant.overlay === 'object' && !Array.isArray(variant.overlay) ? variant.overlay : {};
    const forbidden = Object.keys(overlay).filter((key) => !allowed.has(key));
    if (forbidden.length) throw { status: 422, code: 'VARIANT_OVERLAY_FORBIDDEN', message: `overlay fields are not allowed: ${forbidden.join(', ')}` };
    const schema = parent.schema && typeof parent.schema === 'object' && !Array.isArray(parent.schema) ? { ...parent.schema, ...overlay } : parent.schema;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const version = await freezeAssetVersion(client, { assetId: variant.asset_id, version: req.body?.version, content: { schema, deps: parent.deps ?? [], acl: parent.acl ?? {}, source: { ...(parent.source ?? {}), materializedFrom: variant.id } }, createdBy: actor(req, req.body), variantId: variant.id, variantRevision: variant.revision ?? 1 });
      await client.query('COMMIT');
      return { ...version, materializationReport: { parentVersionId: parent.id, variantId: variant.id, appliedFields: Object.keys(overlay), materializerVersion: 'restricted-overlay-v1' } };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  }));
}
