/**
 * Ontology Studio backend routes.
 * Provides: object types CRUD, properties CRUD, relations CRUD,
 * term mapping CRUD, AI match, import-schema-fields, validation.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId, actor, wrap, loadDraft, requireKind, updateDraftContent, paginated, authorizeDraftWrite } from './studio-helpers.js';
import { aiMatchOntologyTerms } from './ai-service.js';
import { validateStudioContent, type StudioContent } from './studio-validation.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function getOntologyContent(draft: any) {
  const schema = draft.content?.schema ?? {};
  return {
    meta: schema.meta ?? { name: '', domain: '', version: '0.1.0', compatibility: 'additive-only' },
    roles: schema.roles ?? [{ name: 'reader', permissions: ['ontology.read'] }],
    objectTypes: schema.objectTypes ?? [],
    functions: schema.functions ?? [],
    actions: schema.actions ?? [],
    mappings: schema.mappings ?? [],
  };
}

function buildContent(draft: any, ontology: ReturnType<typeof getOntologyContent>): StudioContent {
  return {
    schema: { ...ontology },
    deps: draft.content?.deps ?? [],
    acl: draft.content?.acl ?? {},
    source: { ...(draft.content?.source ?? {}), studio: 'ontology', updatedAt: new Date().toISOString() },
  };
}

export function registerOntologyStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Object Types CRUD ====================

  app.get('/api/v1/ontology-studio/drafts/:draftId/object-types', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');
    const ontology = getOntologyContent(draft);
    return { items: ontology.objectTypes, total: ontology.objectTypes.length };
  }));

  app.post('/api/v1/ontology-studio/drafts/:draftId/object-types', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!body.name || !body.uri || !String(body.source ?? '').trim()) throw { status: 400, code: 'OBJECT_TYPE_FIELDS_REQUIRED', message: 'name, uri and source are required' };
    if (!/^[A-Z][A-Za-z0-9]*$/.test(body.name)) throw { status: 422, code: 'INVALID_OBJECT_TYPE_NAME', message: 'object type name must be PascalCase' };

    const ontology = getOntologyContent(draft);
    if (ontology.objectTypes.some((ot: any) => ot.name === body.name)) {
      throw { status: 409, code: 'OBJECT_TYPE_EXISTS', message: `object type ${body.name} already exists` };
    }

    const objectType = {
      id: body.id ?? `ot.${body.name.toLowerCase()}`,
      name: body.name,
      uri: body.uri,
      description: body.description ?? '',
      parentTypeId: body.parentTypeId ?? null,
      source: String(body.source).trim(),
      identity: body.identity ?? 'id',
      properties: body.properties ?? [],
      relations: body.relations ?? [],
      links: body.links ?? [],
      permission: body.permission ?? { read: 'ontology.read' },
      createdAt: new Date().toISOString(),
    };

    ontology.objectTypes.push(objectType);
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { objectType, draft: updated };
  }));

  app.put('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');

    const ontology = getOntologyContent(draft);
    const idx = ontology.objectTypes.findIndex((ot: any) => ot.id === req.params.objectTypeId);
    if (idx === -1) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    ontology.objectTypes[idx] = { ...ontology.objectTypes[idx], ...body, updatedAt: new Date().toISOString() };
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { objectType: ontology.objectTypes[idx], draft: updated };
  }));

  app.delete('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');

    const ontology = getOntologyContent(draft);
    const idx = ontology.objectTypes.findIndex((ot: any) => ot.id === req.params.objectTypeId);
    if (idx === -1) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    const removed = ontology.objectTypes.splice(idx, 1)[0];
    for (const ot of ontology.objectTypes) {
      ot.relations = (ot.relations ?? []).filter((r: any) => r.targetTypeId !== removed.id);
      ot.links = (ot.links ?? []).filter((l: any) => l.to !== removed.name);
    }

    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req));
    return { deleted: true, objectTypeId: removed.id, draft: updated };
  }));

  // ==================== Properties CRUD ====================

  app.post('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId/properties', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!body.name || !body.dataType) throw { status: 400, code: 'PROPERTY_FIELDS_REQUIRED', message: 'name and dataType are required' };

    const ontology = getOntologyContent(draft);
    const ot = ontology.objectTypes.find((o: any) => o.id === req.params.objectTypeId);
    if (!ot) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    if (ot.properties.some((p: any) => p.name === body.name)) {
      throw { status: 409, code: 'PROPERTY_EXISTS', message: `property ${body.name} already exists` };
    }

    const property = {
      id: body.id ?? `prop.${body.name}`,
      name: body.name,
      dataType: body.dataType,
      description: body.description ?? '',
      isRequired: body.isRequired ?? false,
      constraints: body.constraints ?? {},
    };

    ot.properties.push(property);
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { property, draft: updated };
  }));

  app.put('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId/properties/:propertyId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');

    const ontology = getOntologyContent(draft);
    const ot = ontology.objectTypes.find((o: any) => o.id === req.params.objectTypeId);
    if (!ot) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    const pIdx = ot.properties.findIndex((p: any) => p.id === req.params.propertyId);
    if (pIdx === -1) throw { status: 404, code: 'PROPERTY_NOT_FOUND', message: 'property not found' };

    ot.properties[pIdx] = { ...ot.properties[pIdx], ...body };
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { property: ot.properties[pIdx], draft: updated };
  }));

  app.delete('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId/properties/:propertyId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');

    const ontology = getOntologyContent(draft);
    const ot = ontology.objectTypes.find((o: any) => o.id === req.params.objectTypeId);
    if (!ot) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    const pIdx = ot.properties.findIndex((p: any) => p.id === req.params.propertyId);
    if (pIdx === -1) throw { status: 404, code: 'PROPERTY_NOT_FOUND', message: 'property not found' };

    ot.properties.splice(pIdx, 1);
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req));
    return { deleted: true, draft: updated };
  }));

  // ==================== Relations CRUD ====================

  app.post('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId/relations', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!body.name || !body.targetTypeId || !body.relationType) {
      throw { status: 400, code: 'RELATION_FIELDS_REQUIRED', message: 'name, targetTypeId and relationType are required' };
    }

    const ontology = getOntologyContent(draft);
    const ot = ontology.objectTypes.find((o: any) => o.id === req.params.objectTypeId);
    if (!ot) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    const target = ontology.objectTypes.find((o: any) => o.id === body.targetTypeId);
    if (!target) throw { status: 422, code: 'TARGET_TYPE_NOT_FOUND', message: 'relation target object type not found' };

    const relation = {
      id: body.id ?? `rel.${body.name}`,
      name: body.name,
      targetTypeId: body.targetTypeId,
      targetTypeName: target.name,
      relationType: body.relationType,
      cardinality: body.cardinality ?? 'many',
      description: body.description ?? '',
      isRequired: body.isRequired ?? false,
    };

    ot.relations.push(relation);
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { relation, draft: updated };
  }));

  app.delete('/api/v1/ontology-studio/drafts/:draftId/object-types/:objectTypeId/relations/:relationId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');

    const ontology = getOntologyContent(draft);
    const ot = ontology.objectTypes.find((o: any) => o.id === req.params.objectTypeId);
    if (!ot) throw { status: 404, code: 'OBJECT_TYPE_NOT_FOUND', message: 'object type not found' };

    const rIdx = ot.relations.findIndex((r: any) => r.id === req.params.relationId);
    if (rIdx === -1) throw { status: 404, code: 'RELATION_NOT_FOUND', message: 'relation not found' };

    ot.relations.splice(rIdx, 1);
    const content = buildContent(draft, ontology);
    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req));
    return { deleted: true, draft: updated };
  }));

  // ==================== Term Mappings ====================

  app.get('/api/v1/ontology-studio/drafts/:draftId/term-mappings', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');
    const limit = Math.min(Number((req.query as any).limit ?? 50), 200);
    const { rows } = await pool.query(
      'SELECT * FROM ontology_term_mappings WHERE draft_id = $1 ORDER BY created_at DESC LIMIT $2',
      [req.params.draftId, limit + 1],
    );
    return paginated(rows, limit);
  }));

  app.post('/api/v1/ontology-studio/drafts/:draftId/term-mappings', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!body.sourceField || !body.targetTerm) {
      throw { status: 400, code: 'MAPPING_FIELDS_REQUIRED', message: 'sourceField and targetTerm are required' };
    }

    // B6：ontology_term_mappings（v31）无 updated_at 列，冲突更新不得写该列。
    const { rows } = await pool.query(
      `INSERT INTO ontology_term_mappings (id, draft_id, source_schema_id, source_field, target_term, relation_type, confidence, evidence, review_status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (draft_id, source_field, target_term) DO UPDATE SET relation_type=EXCLUDED.relation_type, confidence=EXCLUDED.confidence, evidence=EXCLUDED.evidence
       RETURNING *`,
      [
        nowId('otm'), req.params.draftId, body.sourceSchemaId ?? null,
        body.sourceField, body.targetTerm, body.relationType ?? 'exactMatch',
        body.confidence ?? null, JSON.stringify(body.evidence ?? []),
        'pending', actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.post('/api/v1/ontology-studio/drafts/:draftId/term-mappings/:mappingId/reviews', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!['pending', 'confirmed', 'rejected'].includes(body.reviewStatus)) {
      throw { status: 400, code: 'INVALID_REVIEW_STATUS', message: 'reviewStatus must be pending, confirmed or rejected' };
    }

    const { rows } = await pool.query(
      `UPDATE ontology_term_mappings
       SET review_status=$3, reviewed_by=$4, reviewed_at=now()
       WHERE id=$1 AND draft_id=$2
       RETURNING *`,
      [req.params.mappingId, req.params.draftId, body.reviewStatus, actor(req, body)],
    );
    if (!rows[0]) throw { status: 404, code: 'MAPPING_NOT_FOUND', message: 'term mapping not found' };
    return rows[0];
  }));

  app.delete('/api/v1/ontology-studio/drafts/:draftId/term-mappings/:mappingId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM ontology_term_mappings WHERE id = $1 AND draft_id = $2',
      [req.params.mappingId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'MAPPING_NOT_FOUND', message: 'term mapping not found' };
    return { deleted: true };
  }));

  // ==================== Import Schema Fields ====================

  app.post('/api/v1/ontology-studio/drafts/:draftId/import-schema-fields', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'ontology');
    if (!body.schemaId || !Array.isArray(body.fields)) {
      throw { status: 400, code: 'IMPORT_FIELDS_REQUIRED', message: 'schemaId and fields[] are required' };
    }

    const mappings = body.fields.map((field: any) => ({
      id: nowId('otm'),
      draftId: req.params.draftId,
      sourceSchemaId: body.schemaId,
      sourceField: field.name,
      sourceType: field.type ?? 'string',
      targetTerm: '',
      relationType: 'exactMatch',
      confidence: null,
      evidence: ['auto-imported from schema'],
      reviewStatus: 'pending',
    }));

    for (const m of mappings) {
      await pool.query(
        `INSERT INTO ontology_term_mappings (id, draft_id, source_schema_id, source_field, target_term, relation_type, confidence, evidence, review_status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (draft_id, source_field, target_term) DO NOTHING`,
        [m.id, m.draftId, m.sourceSchemaId, m.sourceField, m.targetTerm, m.relationType, m.confidence, JSON.stringify(m.evidence), m.reviewStatus, actor(req, body)],
      );
    }

    return { imported: mappings.length, draftId: req.params.draftId };
  }));

  // ==================== AI Match ====================

  app.post('/api/v1/ontology-studio/drafts/:draftId/ai-match', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');

    const mappings = (await pool.query(
      "SELECT * FROM ontology_term_mappings WHERE draft_id = $1 AND review_status = 'pending'",
      [req.params.draftId],
    )).rows;

    if (!mappings.length) return { message: 'no pending mappings to match', suggestions: [] };

    const ontology = getOntologyContent(draft);
    const ontologyTerms = ontology.objectTypes.flatMap((ot: any) =>
      ot.properties.map((p: any) => ({ name: `${ot.name}.${p.name}`, uri: `${ot.uri}#${p.name}` })),
    );

    const schemaFields = mappings.map((m: any) => ({ name: m.source_field, type: m.source_type ?? 'string' }));

    const result = await aiMatchOntologyTerms(pool, {
      studioKind: 'ontology',
      taskType: 'match',
      draftId: req.params.draftId,
      input: { schemaFields, ontologyTerms },
      createdBy: actor(req, body),
    });

    const suggestions = (result.output.suggestions as any[]) ?? [];
    return { aiTaskId: result.taskId, suggestions, total: suggestions.length };
  }));

  // ==================== Validation ====================

  app.post('/api/v1/ontology-studio/drafts/:draftId/validate', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');

    const content = draft.content ?? {};
    const checks = validateStudioContent('ontology', content, {
      reviews: Object.fromEntries(
        (await pool.query('SELECT source_field, target_term, review_status FROM ontology_term_mappings WHERE draft_id = $1', [req.params.draftId]))
          .rows.map((r: any) => [`${r.source_field}->${r.target_term}`, r.review_status]),
      ),
    });

    const ontology = getOntologyContent(draft);
    const extraChecks: Array<{ key: string; passed: boolean; message: string }> = [];

    const names = new Set<string>();
    let dupes = false;
    for (const ot of ontology.objectTypes) {
      if (names.has(ot.name)) { dupes = true; break; }
      names.add(ot.name);
    }
    extraChecks.push({ key: 'uniqueNames', passed: !dupes, message: dupes ? '存在重复的对象类型名称' : '对象类型名称唯一' });

    const allTypeNames = new Set(ontology.objectTypes.map((ot: any) => ot.name));
    const brokenLinks = ontology.objectTypes.flatMap((ot: any) =>
      (ot.links ?? []).filter((l: any) => !allTypeNames.has(l.to)).map((l: any) => `${ot.name} -> ${l.to}`),
    );
    extraChecks.push({ key: 'validLinks', passed: brokenLinks.length === 0, message: brokenLinks.length ? `无效链接: ${brokenLinks.join(', ')}` : '所有对象链接有效' });

    const allChecks = [...checks.map((c) => ({ key: c.key, passed: c.passed, message: c.message })), ...extraChecks];
    const status = allChecks.every((c) => c.passed) ? 'passed' : 'failed';
    const contentDigest = digest(content);

    const { rows } = await pool.query(
      `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [nowId('svr'), draft.id, draft.revision, 'ontology', contentDigest, 'ontology-validator-v1', status, JSON.stringify(allChecks), actor(req, req.body)],
    );

    return { ...rows[0], checks: allChecks, contentDigest };
  }));

  // ==================== Relation Graph ====================

  app.get('/api/v1/ontology-studio/drafts/:draftId/relation-graph', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');
    const ontology = getOntologyContent(draft);

    const nodes = ontology.objectTypes.map((ot: any) => ({
      id: ot.id,
      name: ot.name,
      uri: ot.uri,
      propertyCount: (ot.properties ?? []).length,
    }));

    const edges = ontology.objectTypes.flatMap((ot: any) =>
      (ot.relations ?? []).map((r: any) => ({
        source: ot.id,
        target: r.targetTypeId,
        name: r.name,
        relationType: r.relationType,
        cardinality: r.cardinality,
      })),
    );

    const inheritEdges = ontology.objectTypes
      .filter((ot: any) => ot.parentTypeId)
      .map((ot: any) => ({
        source: ot.id,
        target: ot.parentTypeId,
        name: 'inherits',
        relationType: 'inheritance',
        cardinality: 'one',
      }));

    return { nodes, edges: [...edges, ...inheritEdges] };
  }));

  // ==================== Statistics ====================

  app.get('/api/v1/ontology-studio/drafts/:draftId/statistics', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'ontology');
    const ontology = getOntologyContent(draft);

    const objectTypes = ontology.objectTypes;
    const totalProperties = objectTypes.reduce((sum: number, ot: any) => sum + (ot.properties?.length ?? 0), 0);
    const totalRelations = objectTypes.reduce((sum: number, ot: any) => sum + (ot.relations?.length ?? 0), 0);
    const totalLinks = objectTypes.reduce((sum: number, ot: any) => sum + (ot.links?.length ?? 0), 0);

    const mappingRows = await pool.query(
      'SELECT review_status, COUNT(*)::int AS count FROM ontology_term_mappings WHERE draft_id = $1 GROUP BY review_status',
      [req.params.draftId],
    );
    const mappingCounts: Record<string, number> = {};
    for (const row of mappingRows.rows) mappingCounts[row.review_status] = row.count;
    const totalMappings = Object.values(mappingCounts).reduce((s, c) => s + c, 0);

    const validationRows = await pool.query(
      "SELECT status, COUNT(*)::int AS count FROM studio_validation_runs WHERE draft_id = $1 AND studio_kind = 'ontology' GROUP BY status",
      [req.params.draftId],
    );
    const validationCounts: Record<string, number> = {};
    for (const row of validationRows.rows) validationCounts[row.status] = row.count;

    const inheritanceDepth = computeMaxInheritanceDepth(objectTypes);
    const hasCycles = detectInheritanceCycles(objectTypes);

    return {
      draftId: req.params.draftId,
      objectTypes: objectTypes.length,
      properties: totalProperties,
      relations: totalRelations,
      links: totalLinks,
      termMappings: { total: totalMappings, byStatus: mappingCounts },
      validations: validationCounts,
      maxInheritanceDepth: inheritanceDepth,
      hasInheritanceCycles: hasCycles,
      computedAt: new Date().toISOString(),
    };
  }));
}

function computeMaxInheritanceDepth(objectTypes: any[]): number {
  const byId = new Map<string, any>();
  for (const ot of objectTypes) byId.set(ot.id, ot);
  let max = 0;
  for (const ot of objectTypes) {
    let depth = 0;
    let current: any = ot;
    const visited = new Set<string>();
    while (current?.parentTypeId && !visited.has(current.id)) {
      visited.add(current.id);
      depth++;
      current = byId.get(current.parentTypeId);
    }
    if (depth > max) max = depth;
  }
  return max;
}

function detectInheritanceCycles(objectTypes: any[]): boolean {
  const byId = new Map<string, any>();
  for (const ot of objectTypes) byId.set(ot.id, ot);
  for (const ot of objectTypes) {
    const visited = new Set<string>();
    let current: any = ot;
    while (current?.parentTypeId) {
      if (visited.has(current.id)) return true;
      visited.add(current.id);
      current = byId.get(current.parentTypeId);
    }
  }
  return false;
}
