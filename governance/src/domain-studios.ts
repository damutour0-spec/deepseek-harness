import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { createHash } from 'node:crypto';
import { digestContent } from './compiler.js';
import { freezeAssetVersion } from './asset-production.js';
import { skillContentPayloadFromSchema, stageVerifiedSkillBundle } from './skill-studio.js';
import { generateModelingArtifacts, mappingKey, runFixtureValidation, validateJsonSchema, validateStudioContent, type StudioContent } from './studio-validation.js';
import { authorizeSubresource, isAssetAuthDisabled, principalTenantIds, routeTemplateOf } from './assets/subresource-boundary.js';
import { authorizeDraftWrite, authorizeTenantScoped, resolvePrincipalWriteTenant } from './studio-helpers.js';

type Db = Pool | PoolClient;
const nowId = (prefix: string) => `${prefix}.${Date.now()}.${createHash('sha256').update(`${Math.random()}`).digest('hex').slice(0, 8)}`;
const actor = (req: any, body?: any) => process.env.AUTH_DISABLED === 'true' ? (body?.createdBy ?? body?.decidedBy ?? 'dev') : req.auth?.userId;
const fail = (reply: any, status: number, code: string, message: string, decisionId?: string) => {
  const error: Record<string, unknown> = { code, message };
  if (decisionId) error.decisionId = decisionId;
  return reply.code(status).send({ error });
};
const contentDigest = (content: StudioContent) => digestContent({ schema: content.schema ?? null, deps: content.deps ?? [], acl: content.acl ?? {}, source: content.source ?? {} });
const passed = (checks: Array<{ passed: boolean; warning?: boolean }>) => checks.every((item) => item.passed || item.warning);

async function loadDraft(db: Db, draftId: string, req?: any) {
  // GAPA-R1-03：`/api/v1/studio/drafts/:draftId/**` 的读/校验/测试统一走已登记 ast.draft.read。
  // 先定位草稿再取真实 Decision；跨租户与不存在使用同一 404 正文。
  const { rows } = await db.query(`SELECT d.*, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status, a.owner AS asset_owner
    FROM asset_drafts d JOIN asset_definition a ON a.id=d.asset_id WHERE d.id=$1`, [draftId]);
  const draft = rows[0];
  if (!draft) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
  if (!isAssetAuthDisabled()) {
    await authorizeSubresource(db, req, {
      action: 'ast.draft.read',
      effect: 'read',
      resourceType: 'asset_draft',
      resourceId: draft.id,
      routeTemplate: routeTemplateOf(req, '/api/v1/studio/drafts/:draftId'),
      pdpResource: `asset-draft:${draft.asset_id}`,
      objectTenantId: draft.tenant_id,
      assetId: draft.asset_id,
      assetRow: {
        id: draft.asset_id,
        tenant_id: draft.tenant_id,
        owner: draft.asset_owner,
        kind: draft.kind,
        name: draft.asset_name,
        status: draft.asset_status,
      },
      permissionLevel: 'VIEW',
      notFoundCode: 'DRAFT_NOT_FOUND',
      notFoundMessage: 'studio draft not found',
    });
  }
  return draft;
}

async function reviewMap(db: Db, draftId: string) {
  const { rows } = await db.query('SELECT review_key, decision FROM studio_review_decisions WHERE draft_id=$1', [draftId]);
  return Object.fromEntries(rows.map((item) => [item.review_key, item.decision]));
}

async function validateDraft(pool: Pool, req: any) {
  const draft = await loadDraft(pool, req.params.draftId, req);
  const content = draft.content ?? {};
  const reviews = await reviewMap(pool, draft.id);
  const documents = draft.kind === 'knowledge' ? await pool.query('SELECT count(*)::int AS count FROM knowledge_documents WHERE draft_id=$1', [draft.id]) : null;
  const checks = validateStudioContent(draft.kind, content, { reviews, knowledgeDocumentCount: documents?.rows[0]?.count ?? 0 });
  const status = passed(checks) ? 'passed' : 'failed';
  const digest = contentDigest(content);
  const run = (await pool.query(`INSERT INTO studio_validation_runs
    (id,draft_id,draft_revision,studio_kind,content_digest,validator_version,status,checks,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [nowId('svr'), draft.id, draft.revision, draft.kind, digest, `studio-${draft.kind}-validator-v1`, status, JSON.stringify(checks), actor(req, req.body)])).rows[0];
  return { ...run, checks, contentDigest: digest };
}

async function runDraftTest(pool: Pool, req: any) {
  const draft = await loadDraft(pool, req.params.draftId, req);
  if (!['tool', 'skill'].includes(draft.kind)) throw { status: 422, code: 'FIXTURE_NOT_SUPPORTED', message: 'fixed fixtures are available for Tool and Skill drafts' };
  const input = req.body?.input ?? {};
  const datasetVersion = req.body?.datasetVersion;
  if (!datasetVersion) throw { status: 400, code: 'DATASET_VERSION_REQUIRED', message: 'datasetVersion is required' };
  const fixture = runFixtureValidation(draft.kind, draft.content ?? {}, input);
  const contract = validateStudioContent(draft.kind, draft.content ?? {});
  const checks = [...contract.map((item) => ({ ...item, key: `contract.${item.key}` })), ...fixture.checks];
  const status = passed(checks) ? 'passed' : 'failed';
  const run = (await pool.query(`INSERT INTO studio_test_runs
    (id,draft_id,draft_revision,test_kind,dataset_version,status,input,output,checks,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [nowId('str'), draft.id, draft.revision, `${draft.kind}-deterministic-fixture`, datasetVersion, status, input, fixture.output, JSON.stringify(checks), actor(req, req.body)])).rows[0];
  return { ...run, checks, output: fixture.output };
}

function chunkText(text: string, maxChars: number) {
  const paragraphs = text.split(/\n\s*\n/).map((item) => item.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > maxChars) { chunks.push(current); current = ''; }
    if (paragraph.length > maxChars) {
      if (current) { chunks.push(current); current = ''; }
      for (let offset = 0; offset < paragraph.length; offset += maxChars) chunks.push(paragraph.slice(offset, offset + maxChars));
    } else current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) chunks.push(current);
  return chunks;
}

function queryTokens(query: string) {
  const latin = query.toLowerCase().match(/[a-z0-9_-]{2,}/g) ?? [];
  const chinese = (query.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((part) => part.length <= 2 ? [part] : Array.from({ length: part.length - 1 }, (_, index) => part.slice(index, index + 2)));
  return [...new Set([...latin, ...chinese])];
}

function principalAllowed(acl: any, principal: any) {
  const roles = acl?.roles ?? [];
  const scopes = acl?.scopes ?? [];
  const roleAllowed = !roles.length || roles.some((item: string) => (principal?.roles ?? []).includes(item));
  const scopeAllowed = !scopes.length || scopes.some((item: string) => (principal?.scopes ?? []).includes(item));
  return roleAllowed && scopeAllowed;
}

async function modelingSession(db: Db, id: string, req?: any) {
  // GAPA-M1-6.2：认证先于对象读取，未认证不因 ID 是否存在而得到 404/200 差异。
  if (req) principalTenantIds(req);
  const { rows } = await db.query('SELECT * FROM modeling_sessions WHERE id=$1', [id]);
  if (!rows[0]) throw { status: 404, code: 'MODELING_SESSION_NOT_FOUND', message: 'modeling session not found' };
  return rows[0];
}

async function insertDraft(client: PoolClient, input: { assetId: string; kind: string; name: string; content: StudioContent; createdBy: string | null; tenantId: string }) {
  await client.query('INSERT INTO asset_definition (id,kind,name,owner,tenant_id,source) VALUES ($1,$2,$3,$4,$5,$6)', [input.assetId, input.kind, input.name, input.createdBy, input.tenantId, input.content.source ?? {}]);
  return (await client.query('INSERT INTO asset_drafts (id,asset_id,content,revision,updated_by) VALUES ($1,$2,$3,1,$4) RETURNING *', [nowId('draft'), input.assetId, input.content, input.createdBy])).rows[0];
}

/**
 * GAPA-M1-6.2：Modeling Studio 会话统一走已登记的 `ast.modeling.manage`。
 *
 * 租户取会话行上的 `tenant_id`（由创建时的 Principal 决定）；Principal 不属于该租户时
 * 投影与不存在相同的 `MODELING_SESSION_NOT_FOUND` 404。允许与拒绝都写
 * `authorization_decisions` + `asset_audit_event`；PDP/审计不可用即 503 fail-closed。
 * 物化（materialize）创建的 asset_definition/asset_drafts 使用同一会话租户。
 */
async function authorizeModelingSession(db: Db, req: any, session: any, effect: 'read' | 'write'): Promise<void> {
  if (isAssetAuthDisabled()) return;
  await authorizeTenantScoped(db, req, {
    action: 'ast.modeling.manage',
    effect,
    resourceType: 'modeling_session',
    resourceId: session.id,
    routeTemplate: routeTemplateOf(req, '/api/v1/modeling/sessions/:id'),
    pdpResource: `modeling-session:${session.id}`,
    objectTenantId: session.tenant_id ?? 'default',
    permissionLevel: effect === 'write' ? 'EDIT' : 'VIEW',
    notFoundCode: 'MODELING_SESSION_NOT_FOUND',
    notFoundMessage: 'modeling session not found',
  });
}


export function registerDomainStudios(app: FastifyInstance, pool: Pool) {
  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); } catch (error: any) { return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId); }
  };

  app.get('/api/v1/studio/drafts/:draftId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    const [validations, tests, reviews, documents, snapshots] = await Promise.all([
      pool.query('SELECT * FROM studio_validation_runs WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 30', [draft.id]),
      pool.query('SELECT * FROM studio_test_runs WHERE draft_id=$1 ORDER BY created_at DESC LIMIT 30', [draft.id]),
      pool.query('SELECT * FROM studio_review_decisions WHERE draft_id=$1 ORDER BY review_key', [draft.id]),
      pool.query('SELECT id,title,source_uri,source_generation,content_digest,metadata,acl,created_at FROM knowledge_documents WHERE draft_id=$1 ORDER BY created_at', [draft.id]),
      pool.query('SELECT id,draft_id,draft_revision,source_generation,content_digest,status,created_at,jsonb_array_length(documents) AS document_count FROM knowledge_studio_snapshots WHERE draft_id=$1 ORDER BY created_at DESC', [draft.id]),
    ]);
    return { draft, validations: validations.rows, tests: tests.rows, reviews: reviews.rows, documents: documents.rows, snapshots: snapshots.rows };
  }));
  app.post('/api/v1/studio/drafts/:draftId/validate', wrap((req) => validateDraft(pool, req)));
  app.post('/api/v1/studio/drafts/:draftId/tests', wrap((req) => runDraftTest(pool, req)));
  app.put('/api/v1/studio/drafts/:draftId/reviews/:reviewKey', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft, '/api/v1/studio/drafts/:draftId/reviews/:reviewKey');
    if (draft.kind !== 'ontology') throw { status: 422, code: 'REVIEW_NOT_SUPPORTED', message: 'mapping reviews belong to Ontology drafts' };
    const decision = req.body?.decision;
    if (!['pending', 'confirmed', 'rejected'].includes(decision)) throw { status: 400, code: 'REVIEW_DECISION_REQUIRED', message: 'decision must be pending, confirmed or rejected' };
    const mapping = (draft.content?.schema?.mappings ?? []).find((item: any) => mappingKey(item) === req.params.reviewKey);
    if (!mapping) throw { status: 404, code: 'MAPPING_NOT_FOUND', message: 'mapping candidate not found in this immutable draft revision' };
    const decidedBy = actor(req, req.body);
    const { rows } = await pool.query(`INSERT INTO studio_review_decisions (id,draft_id,review_key,decision,decided_by)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (draft_id,review_key) DO UPDATE SET decision=EXCLUDED.decision,decided_by=EXCLUDED.decided_by,decided_at=now() RETURNING *`, [nowId('review'), draft.id, req.params.reviewKey, decision, decidedBy]);
    return rows[0];
  }));
  app.post('/api/v1/studio/drafts/:draftId/freeze', wrap(async (req) => {
    // GAPA-R1-03：Studio 冻结复用已登记 ast.version.freeze（MAINTAIN）。授权在事务外完成，
    // 使 Decision 与审计不随业务前置失败回滚；跨租户与不存在仍使用同一 404 正文。
    const preload = (await pool.query(`SELECT d.id, d.asset_id, a.kind, a.name AS asset_name, a.tenant_id, a.status AS asset_status, a.owner AS asset_owner
      FROM asset_drafts d JOIN asset_definition a ON a.id=d.asset_id WHERE d.id=$1`, [req.params.draftId])).rows[0];
    if (!preload) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
    if (!isAssetAuthDisabled()) {
      await authorizeSubresource(pool, req, {
        action: 'ast.version.freeze',
        effect: 'write',
        resourceType: 'asset_version',
        resourceId: preload.id,
        routeTemplate: '/api/v1/studio/drafts/:draftId/freeze',
        pdpResource: `asset-version:${preload.asset_id}`,
        objectTenantId: preload.tenant_id,
        assetId: preload.asset_id,
        assetRow: {
          id: preload.asset_id,
          tenant_id: preload.tenant_id,
          owner: preload.asset_owner,
          kind: preload.kind,
          name: preload.asset_name,
          status: preload.asset_status,
        },
        permissionLevel: 'MAINTAIN',
        notFoundCode: 'DRAFT_NOT_FOUND',
        notFoundMessage: 'studio draft not found',
      });
    }
    const draftPreview = (await pool.query('SELECT content FROM asset_drafts WHERE id=$1', [req.params.draftId])).rows[0];
    const verifiedSkillBundle = preload.kind === 'skill' && draftPreview
      ? stageVerifiedSkillBundle(skillContentPayloadFromSchema(draftPreview.content?.schema))
      : undefined;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const draft = (await client.query(`SELECT d.*,a.kind FROM asset_drafts d JOIN asset_definition a ON a.id=d.asset_id WHERE d.id=$1 FOR UPDATE`, [req.params.draftId])).rows[0];
      if (!draft) throw { status: 404, code: 'DRAFT_NOT_FOUND', message: 'studio draft not found' };
      if (req.body?.revision !== draft.revision) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'freeze requires the latest draft revision' };
      const digest = contentDigest(draft.content ?? {});
      const validation = (await client.query(`SELECT id FROM studio_validation_runs WHERE draft_id=$1 AND draft_revision=$2 AND content_digest=$3 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [draft.id, draft.revision, digest])).rows[0];
      if (!validation) throw { status: 409, code: 'STUDIO_VALIDATION_REQUIRED', message: 'a passed specialized validation for this exact draft revision is required' };
      if (draft.kind === 'skill') {
        const test = (await client.query(`SELECT id FROM studio_test_runs WHERE draft_id=$1 AND draft_revision=$2 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [draft.id, draft.revision])).rows[0];
        if (!test) throw { status: 409, code: 'SKILL_FIXTURE_REQUIRED', message: 'a passed fixed Skill regression is required before freeze' };
      }
      const version = await freezeAssetVersion(client, { assetId: draft.asset_id, version: req.body?.version, content: draft.content, createdBy: actor(req, req.body), draftId: draft.id, draftRevision: draft.revision, verifiedSkillBundle });
      await client.query('COMMIT');
      return { ...version, studioValidationRunId: validation.id };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  }));

  app.post('/api/v1/knowledge-studio/documents', wrap(async (req) => {
    const body = req.body ?? {};
    const draft = await loadDraft(pool, body.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (draft.kind !== 'knowledge') throw { status: 422, code: 'KNOWLEDGE_DRAFT_REQUIRED', message: 'documents must belong to a Knowledge draft' };
    if (!body.title || !body.sourceUri || !body.sourceGeneration || typeof body.content !== 'string' || body.content.trim().length < 20) throw { status: 400, code: 'DOCUMENT_FIELDS_REQUIRED', message: 'title/sourceUri/sourceGeneration and at least 20 characters of imported content are required' };
    const digest = digestContent({ title: body.title, sourceUri: body.sourceUri, sourceGeneration: body.sourceGeneration, content: body.content, metadata: body.metadata ?? {}, acl: body.acl ?? {} });
    const { rows } = await pool.query(`INSERT INTO knowledge_documents (id,draft_id,title,source_uri,source_generation,content,content_digest,metadata,acl,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id,draft_id,title,source_uri,source_generation,content_digest,metadata,acl,created_at`, [nowId('kd'), draft.id, body.title, body.sourceUri, body.sourceGeneration, body.content, digest, body.metadata ?? {}, body.acl ?? {}, actor(req, body)]);
    return rows[0];
  }));
  app.get('/api/v1/knowledge-studio/documents/:id', wrap(async (req) => {
    const { rows } = await pool.query('SELECT * FROM knowledge_documents WHERE id=$1', [req.params.id]);
    if (!rows[0]) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'knowledge document not found' };
    return rows[0];
  }));
  app.post('/api/v1/knowledge-studio/snapshots', wrap(async (req) => {
    const draft = await loadDraft(pool, req.body?.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (draft.kind !== 'knowledge' || req.body?.revision !== draft.revision) throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'snapshot requires the latest Knowledge draft revision' };
    const digest = contentDigest(draft.content ?? {});
    const validation = (await pool.query(`SELECT id FROM studio_validation_runs WHERE draft_id=$1 AND draft_revision=$2 AND content_digest=$3 AND status='passed' ORDER BY created_at DESC LIMIT 1`, [draft.id, draft.revision, digest])).rows[0];
    if (!validation) throw { status: 409, code: 'KNOWLEDGE_VALIDATION_REQUIRED', message: 'validate the source, parser, chunking and imported documents first' };
    const documents = (await pool.query('SELECT * FROM knowledge_documents WHERE draft_id=$1 ORDER BY created_at,id', [draft.id])).rows;
    const generations = new Set(documents.map((item) => item.source_generation));
    if (generations.size !== 1) throw { status: 422, code: 'SOURCE_GENERATION_MISMATCH', message: 'a fixed snapshot must contain exactly one external source generation' };
    const maxChars = draft.content?.schema?.chunkStrategy?.maxChars ?? 1200;
    const frozen = documents.flatMap((document) => chunkText(document.content, maxChars).map((text, index) => ({
      chunkId: `${document.id}.chunk.${index + 1}`, documentId: document.id, title: document.title, sourceUri: document.source_uri,
      sourceGeneration: document.source_generation, text, textDigest: digestContent(text), metadata: document.metadata, acl: document.acl,
      locator: { parserVersion: draft.content?.schema?.parserVersion, chunk: index + 1 },
    })));
    const snapshotDigest = digestContent(frozen);
    const { rows } = await pool.query(`INSERT INTO knowledge_studio_snapshots (id,draft_id,draft_revision,source_generation,content_digest,documents,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id,draft_id,draft_revision,source_generation,content_digest,status,created_at`, [nowId('ksn'), draft.id, draft.revision, [...generations][0], snapshotDigest, JSON.stringify(frozen), actor(req, req.body)]);
    return { ...rows[0], chunkCount: frozen.length, documentCount: documents.length, validationRunId: validation.id };
  }));
  app.get('/api/v1/knowledge-studio/snapshots', wrap(async () => ({ items: (await pool.query(`SELECT id,draft_id,draft_revision,source_generation,content_digest,status,created_at,jsonb_array_length(documents) AS chunk_count FROM knowledge_studio_snapshots ORDER BY created_at DESC LIMIT 100`)).rows, nextCursor: null })));
  app.get('/api/v1/knowledge-studio/snapshots/:id', wrap(async (req) => {
    const snapshot = (await pool.query('SELECT * FROM knowledge_studio_snapshots WHERE id=$1', [req.params.id])).rows[0];
    if (!snapshot) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'knowledge snapshot not found' };
    return snapshot;
  }));
  app.post('/api/v1/knowledge-studio/search', wrap(async (req) => {
    const { snapshotId, query, principal = {} } = req.body ?? {};
    if (!snapshotId || typeof query !== 'string' || !query.trim()) throw { status: 400, code: 'SEARCH_FIELDS_REQUIRED', message: 'snapshotId and query are required' };
    const snapshot = (await pool.query('SELECT * FROM knowledge_studio_snapshots WHERE id=$1', [snapshotId])).rows[0];
    if (!snapshot) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'knowledge snapshot not found' };
    const tokens = queryTokens(query.trim());
    let deniedCount = 0;
    const results = snapshot.documents.filter((chunk: any) => {
      if (!principalAllowed(chunk.acl, principal)) { deniedCount++; return false; }
      const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
      return tokens.some((token) => haystack.includes(token));
    }).map((chunk: any) => {
      const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
      const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0);
      return { chunkId: chunk.chunkId, documentId: chunk.documentId, title: chunk.title, sourceUri: chunk.sourceUri, text: chunk.text, textDigest: chunk.textDigest, locator: chunk.locator, score };
    }).sort((a: any, b: any) => b.score - a.score || a.chunkId.localeCompare(b.chunkId)).slice(0, 20);
    const run = (await pool.query(`INSERT INTO knowledge_search_runs (id,snapshot_id,query_text,principal,result_count,denied_count,results,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [nowId('ksr'), snapshotId, query, principal, results.length, deniedCount, JSON.stringify(results), actor(req, req.body)])).rows[0];
    return { ...run, results, snapshotDigest: snapshot.content_digest, sourceGeneration: snapshot.source_generation };
  }));

  app.get('/api/v1/modeling/sessions', wrap(async (req) => {
    // GAPA-M1-6.2：列表按 Principal 的权威租户下推；PDP 允许与拒绝都写 Decision + 审计。
    const tenants = principalTenantIds(req);
    if (!isAssetAuthDisabled()) {
      if (!tenants || tenants.length === 0) throw { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'SSO user has no tenant membership' };
      await authorizeTenantScoped(pool, req, {
        action: 'ast.modeling.manage',
        effect: 'read',
        resourceType: 'modeling_session',
        resourceId: '*',
        routeTemplate: '/api/v1/modeling/sessions',
        pdpResource: 'modeling-session:*',
        objectTenantId: tenants[0],
        permissionLevel: 'VIEW',
        notFoundCode: 'MODELING_SESSION_NOT_FOUND',
        notFoundMessage: 'modeling session not found',
      });
    }
    const { rows } = await pool.query(
      `SELECT id,name,fact_snapshot_id,fact_digest,parser_version,validation,materialized,revision,created_at,updated_at
         FROM modeling_sessions
        WHERE ($1::text[] IS NULL OR tenant_id = ANY($1::text[]))
        ORDER BY created_at DESC LIMIT 100`,
      [tenants],
    );
    return { items: rows, nextCursor: null };
  }));
  app.post('/api/v1/modeling/sessions', wrap(async (req) => {
    const body = req.body ?? {};
    // GAPA-M1-6.2：租户只来自 Principal；body.tenantId 仅是成员集合内的选择器。
    const tenantId = resolvePrincipalWriteTenant(req, body.tenantId);
    if (!body.name || !body.source?.connectionRef || !body.source?.secretRef || !Array.isArray(body.facts?.tables) || !body.facts.tables.length) throw { status: 400, code: 'MODELING_FIELDS_REQUIRED', message: 'name, source.connectionRef, source.secretRef and imported facts.tables are required' };
    for (const table of body.facts.tables) {
      if (!table.name || !Array.isArray(table.columns) || !table.columns.length || table.columns.some((column: any) => !column.name || !column.type)) throw { status: 422, code: 'INVALID_STRUCTURAL_FACTS', message: 'each table requires a name and typed columns' };
    }
    await authorizeTenantScoped(pool, req, {
      action: 'ast.modeling.manage',
      effect: 'write',
      resourceType: 'modeling_session',
      resourceId: body.id ?? `modeling-session:${body.name}`,
      routeTemplate: '/api/v1/modeling/sessions',
      pdpResource: 'modeling-session:*',
      objectTenantId: tenantId,
      permissionLevel: 'EDIT',
      notFoundCode: 'MODELING_SESSION_NOT_FOUND',
      notFoundMessage: 'modeling session not found',
    });
    const factDigest = digestContent(body.facts);
    const factSnapshotId = body.factSnapshotId ?? `dbfs.${createHash('sha256').update(factDigest).digest('hex').slice(0, 20)}`;
    const { rows } = await pool.query(`INSERT INTO modeling_sessions (id,name,source,facts,fact_snapshot_id,fact_digest,parser_version,created_by,tenant_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [nowId('model'), body.name, body.source, body.facts, factSnapshotId, factDigest, body.parserVersion ?? 'imported-relational-facts-v1', actor(req, body), tenantId]);
    return rows[0];
  }));
  app.get('/api/v1/modeling/sessions/:id', wrap(async (req) => {
    const session = await modelingSession(pool, req.params.id, req);
    await authorizeModelingSession(pool, req, session, 'read');
    return session;
  }));
  app.post('/api/v1/modeling/sessions/:id/generate', wrap(async (req) => {
    const session = await modelingSession(pool, req.params.id, req);
    await authorizeModelingSession(pool, req, session, 'write');
    if (req.body?.revision !== session.revision) throw { status: 409, code: 'MODELING_REVISION_CONFLICT', message: 'generation requires the latest session revision' };
    const generated = generateModelingArtifacts(session.facts);
    const { rows } = await pool.query(`UPDATE modeling_sessions SET artifacts=$2,candidates=$3,validation='{}',materialized='[]',revision=revision+1,updated_at=now() WHERE id=$1 AND revision=$4 RETURNING *`, [session.id, { jsonSchema: generated.jsonSchema, ontology: generated.ontology, shacl: generated.shacl, r2rml: generated.r2rml }, JSON.stringify(generated.candidates), session.revision]);
    return rows[0];
  }));
  app.put('/api/v1/modeling/sessions/:id/candidates/:candidateId', wrap(async (req) => {
    const session = await modelingSession(pool, req.params.id, req);
    await authorizeModelingSession(pool, req, session, 'write');
    if (!['pending', 'confirmed', 'rejected'].includes(req.body?.decision)) throw { status: 400, code: 'REVIEW_DECISION_REQUIRED', message: 'decision must be pending, confirmed or rejected' };
    let found = false;
    const candidates = session.candidates.map((item: any) => {
      if (item.id !== req.params.candidateId) return item;
      found = true;
      return { ...item, decision: req.body.decision, decidedBy: actor(req, req.body), decidedAt: new Date().toISOString() };
    });
    if (!found) throw { status: 404, code: 'MAPPING_CANDIDATE_NOT_FOUND', message: 'mapping candidate not found' };
    const { rows } = await pool.query(`UPDATE modeling_sessions SET candidates=$2,validation='{}',materialized='[]',revision=revision+1,updated_at=now() WHERE id=$1 RETURNING *`, [session.id, JSON.stringify(candidates)]);
    return rows[0];
  }));
  app.post('/api/v1/modeling/sessions/:id/validate', wrap(async (req) => {
    const session = await modelingSession(pool, req.params.id, req);
    await authorizeModelingSession(pool, req, session, 'write');
    if (req.body?.revision !== session.revision) throw { status: 409, code: 'MODELING_REVISION_CONFLICT', message: 'validation requires the latest session revision' };
    const artifacts = session.artifacts ?? {};
    const candidates = session.candidates ?? [];
    const checks = [
      { key: 'factDigest', passed: digestContent(session.facts) === session.fact_digest, message: '结构事实必须匹配固定 factDigest' },
      { key: 'jsonSchema', passed: Boolean(artifacts.jsonSchema) && validateJsonSchema(artifacts.jsonSchema, {}).every((item) => !item.endsWith('schema must be an object')), message: 'JSON Schema 必须是确定生成的对象契约' },
      { key: 'ontology', passed: validateStudioContent('ontology', { schema: { ...artifacts.ontology, mappings: [] }, deps: [], acl: {}, source: { modeling: true } }).filter((item) => ['ontologyMeta', 'objectTypes', 'uniqueObjects', 'linkReferences', 'permissionReferences'].includes(item.key)).every((item) => item.passed), message: 'OWL 领域对象、引用和权限必须通过结构校验' },
      { key: 'shacl', passed: Array.isArray(artifacts.shacl?.constraints), message: 'SHACL 图约束必须独立保存' },
      { key: 'r2rml', passed: Array.isArray(artifacts.r2rml?.mappings), message: 'R2RML 映射必须独立保存' },
      { key: 'candidateReview', passed: candidates.length > 0 && candidates.every((item: any) => ['confirmed', 'rejected'].includes(item.decision)), message: '所有语义候选必须人工确认或拒绝；本实现未调用外部 AI' },
    ];
    const validation = { status: passed(checks) ? 'passed' : 'failed', checks, revision: session.revision, validatorVersion: 'modeling-joint-validator-v1', validatedAt: new Date().toISOString(), validatedBy: actor(req, req.body), factSnapshotId: session.fact_snapshot_id };
    const { rows } = await pool.query('UPDATE modeling_sessions SET validation=$2,updated_at=now() WHERE id=$1 RETURNING *', [session.id, validation]);
    return rows[0];
  }));
  app.post('/api/v1/modeling/sessions/:id/materialize', wrap(async (req) => {
    // GAPA-M1-6.2：授权在事务之外完成，使 Decision/审计不随业务前置失败回滚；
    // 跨租户与不存在使用同一 404，拒绝不会创建任何 asset_definition/asset_drafts。
    const preload = await modelingSession(pool, req.params.id, req);
    await authorizeModelingSession(pool, req, preload, 'write');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const session = (await client.query('SELECT * FROM modeling_sessions WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!session) throw { status: 404, code: 'MODELING_SESSION_NOT_FOUND', message: 'modeling session not found' };
      if (session.validation?.status !== 'passed' || session.validation?.revision !== session.revision) throw { status: 409, code: 'MODELING_VALIDATION_REQUIRED', message: 'joint validation for this exact session revision is required' };
      if (session.materialized?.length) throw { status: 409, code: 'MODELING_ALREADY_MATERIALIZED', message: 'this session revision has already created asset drafts' };
      const prefix = req.body?.assetPrefix ?? `model.${session.id}`;
      const createdBy = actor(req, req.body);
      const tenantId = session.tenant_id ?? 'default';
      const source = { studio: 'modeling', factSnapshotId: session.fact_snapshot_id, factDigest: session.fact_digest, parserVersion: session.parser_version, validation: session.validation };
      const confirmed = session.candidates.filter((item: any) => item.decision === 'confirmed');
      const definitions = [
        { suffix: 'source', kind: 'sourceModel', name: `${session.name} · 源结构事实`, schema: session.facts },
        { suffix: 'schema', kind: 'schema', name: `${session.name} · JSON Schema`, schema: session.artifacts.jsonSchema },
        { suffix: 'ontology', kind: 'ontology', name: `${session.name} · OWL 本体`, schema: { ...session.artifacts.ontology, mappings: session.candidates } },
        { suffix: 'shacl', kind: 'schema', name: `${session.name} · SHACL 图约束`, schema: session.artifacts.shacl },
        { suffix: 'r2rml', kind: 'mapping', name: `${session.name} · R2RML 映射`, schema: session.artifacts.r2rml },
        { suffix: 'mapping', kind: 'mapping', name: `${session.name} · 实体映射规格`, schema: { mappings: confirmed } },
      ];
      const materialized = [];
      for (const definition of definitions) {
        const assetId = `${prefix}.${definition.suffix}`;
        const draft = await insertDraft(client, { assetId, kind: definition.kind, name: definition.name, createdBy, tenantId, content: { schema: definition.schema, deps: [], acl: {}, source: { ...source, artifactKind: definition.suffix } } });
        materialized.push({ assetId, draftId: draft.id, kind: definition.kind, status: 'draft', factSnapshotId: session.fact_snapshot_id });
      }
      const { rows } = await client.query('UPDATE modeling_sessions SET materialized=$2,updated_at=now() WHERE id=$1 RETURNING *', [session.id, JSON.stringify(materialized)]);
      await client.query('COMMIT');
      return { session: rows[0], items: materialized };
    } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); }
  }));
}
