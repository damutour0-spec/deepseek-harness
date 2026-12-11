/**
 * Schema Studio backend routes.
 * Provides: mapping-preview, import-from-connector, import-file, apply-conversion,
 * visual editor support, AI schema generation.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId, actor, wrap, loadDraft, requireKind, updateDraftContent, paginated, authorizeDraftWrite } from './studio-helpers.js';
import { aiGenerateSchema, aiDiagnoseValidation } from './ai-service.js';
import { validateStudioContent, validateJsonSchema, type StudioContent } from './studio-validation.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function camel(s: string): string {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase()).replace(/^[A-Z]/, (c) => c.toLowerCase());
}

function pascal(s: string): string {
  const c = camel(s);
  return c.charAt(0).toUpperCase() + c.slice(1);
}

function dbTypeToJsonSchema(type: string): string {
  if (/int|number|numeric|decimal|double|float/i.test(type)) return /int/i.test(type) ? 'integer' : 'number';
  if (/bool/i.test(type)) return 'boolean';
  if (/date|time/i.test(type)) return 'string';
  if (/json/i.test(type)) return 'object';
  return 'string';
}

const DEFAULT_MAPPING_RULES = {
  tableNamePattern: 'PascalCase',
  fieldNamePattern: 'camelCase',
  typeMapping: {
    INT: 'integer', BIGINT: 'integer', SMALLINT: 'integer', TINYINT: 'integer',
    VARCHAR: 'string', CHAR: 'string', TEXT: 'string',
    DECIMAL: 'number', NUMERIC: 'number', FLOAT: 'number', DOUBLE: 'number',
    BOOLEAN: 'boolean',
    DATETIME: 'string', TIMESTAMP: 'string', DATE: 'string',
    JSON: 'object', JSONB: 'object',
  },
  formatMapping: {
    DATETIME: 'date-time', TIMESTAMP: 'date-time', DATE: 'date',
  },
  generateDescriptions: true,
  inferConstraints: true,
};

function applyMappingRules(tables: any[], rules: any) {
  return tables.map((table: any) => {
    const objectName = rules.tableNamePattern === 'PascalCase' ? pascal(table.tableName) : table.tableName;
    const properties: Record<string, any> = {};
    const required: string[] = [];

    for (const col of table.columns ?? []) {
      const fieldName = rules.fieldNamePattern === 'camelCase' ? camel(col.name) : col.name;
      const typeKey = col.type?.toUpperCase();
      const jsonType = rules.typeMapping?.[typeKey] ?? dbTypeToJsonSchema(col.type);
      const prop: any = { type: jsonType };
      if (rules.formatMapping?.[typeKey]) prop.format = rules.formatMapping[typeKey];
      if (rules.generateDescriptions && col.comment) prop.description = col.comment;
      if (rules.inferConstraints) {
        if (col.maxLength) prop.maxLength = col.maxLength;
        if (col.numericPrecision) prop.exclusiveMaximum = Math.pow(10, col.numericPrecision);
      }
      properties[fieldName] = prop;
      if (!col.nullable) required.push(fieldName);
    }

    return {
      name: objectName,
      sourceTable: table.tableName,
      description: table.comment ?? `Schema for ${table.tableName}`,
      type: 'object',
      properties,
      required,
      additionalProperties: false,
    };
  });
}

export function registerSchemaStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Schema Draft Content ====================

  app.get('/api/v1/schema-studio/drafts/:draftId/content', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'schema');
    const content = draft.content ?? {};
    return {
      schema: content.schema ?? {},
      deps: content.deps ?? [],
      acl: content.acl ?? {},
      source: content.source,
    };
  }));

  app.put('/api/v1/schema-studio/drafts/:draftId/content', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'schema');
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'REVISION_REQUIRED', message: 'revision is required for optimistic locking' };

    const content: StudioContent = {
      schema: body.content?.schema ?? draft.content?.schema ?? {},
      deps: body.content?.deps ?? draft.content?.deps ?? [],
      acl: body.content?.acl ?? draft.content?.acl ?? {},
      source: { ...(draft.content?.source ?? {}), studio: 'schema', updatedAt: new Date().toISOString() },
    };

    const updated = await updateDraftContent(pool, req.params.draftId, content, body.revision, actor(req, body));
    return updated;
  }));

  // ==================== Mapping Preview ====================

  app.post('/api/v1/schema-studio/mapping-preview', wrap(async (req) => {
    const body = req.body as any;
    if (!body.connectorId || !Array.isArray(body.tables) || !body.tables.length) {
      throw { status: 400, code: 'PREVIEW_FIELDS_REQUIRED', message: 'connectorId and tables[] are required' };
    }

    const rules = { ...DEFAULT_MAPPING_RULES, ...(body.mappingRules ?? {}) };
    const mapped = applyMappingRules(body.tables, rules);

    const jsonSchema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: Object.fromEntries(mapped.map((m) => [m.name, { type: m.type, description: m.description, properties: m.properties, required: m.required }])),
    };

    return {
      connectorId: body.connectorId,
      mappingRules: rules,
      preview: mapped,
      jsonSchema,
      statistics: {
        tableCount: mapped.length,
        totalFields: mapped.reduce((sum, m) => sum + Object.keys(m.properties).length, 0),
        requiredFields: mapped.reduce((sum, m) => sum + m.required.length, 0),
      },
    };
  }));

  // ==================== Import from Connector ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/import-from-connector', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'schema');
    if (!body.connectorId || !body.connectorVersionId || !Array.isArray(body.tables)) {
      throw { status: 400, code: 'IMPORT_FIELDS_REQUIRED', message: 'connectorId, connectorVersionId and tables[] are required' };
    }

    const snapshot = (await pool.query(
      'SELECT * FROM connector_metadata_snapshots WHERE id = $1 AND connector_id = $2',
      [body.connectorVersionId, body.connectorId],
    )).rows[0];
    if (!snapshot) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'connector metadata snapshot not found' };

    const rules = { ...DEFAULT_MAPPING_RULES, ...(body.mappingRules ?? {}) };
    const selectedTables = (snapshot.tables ?? []).filter((t: any) => body.tables.includes(t.tableName));
    const mapped = applyMappingRules(selectedTables, rules);

    const schemaContent = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: Object.fromEntries(mapped.map((m: any) => [m.name, { type: m.type, description: m.description, properties: m.properties, required: m.required }])),
    };

    const content: StudioContent = {
      schema: {
        metadataSource: { sourceType: 'connector', connectorId: body.connectorId, connectorVersionId: body.connectorVersionId, mappingRules: rules },
        ...schemaContent,
      },
      deps: draft.content?.deps ?? [],
      acl: draft.content?.acl ?? {},
      source: { studio: 'schema', importSource: 'connector', importedAt: new Date().toISOString(), snapshotId: snapshot.id },
    };

    const importRun = {
      id: nowId('sir'),
      draftId: req.params.draftId,
      sourceType: 'connector',
      sourceRef: body.connectorId,
      mappingRules: rules,
      result: { tableCount: mapped.length, fieldsCount: mapped.reduce((s: number, m: any) => s + Object.keys(m.properties).length, 0) },
      status: 'completed',
    };

    await pool.query(
      `INSERT INTO schema_import_runs (id, draft_id, source_type, source_ref, mapping_rules, result, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [importRun.id, importRun.draftId, importRun.sourceType, importRun.sourceRef, JSON.stringify(importRun.mappingRules), JSON.stringify(importRun.result), importRun.status, actor(req, body)],
    );

    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { importRun, draft: updated };
  }));

  // ==================== Import from File ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/import-file', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'schema');
    if (!body.format || !body.fileContent) {
      throw { status: 400, code: 'FILE_FIELDS_REQUIRED', message: 'format and fileContent are required' };
    }

    let parsed: any;
    try {
      parsed = typeof body.fileContent === 'string' ? JSON.parse(body.fileContent) : body.fileContent;
    } catch {
      throw { status: 400, code: 'INVALID_FILE_CONTENT', message: 'file content must be valid JSON' };
    }

    let schemaContent: any;
    if (body.format === 'json-schema') {
      schemaContent = parsed;
    } else if (body.format === 'openapi') {
      const paths = parsed.paths ?? {};
      const firstOp = Object.values(paths).flatMap((p: any) => Object.values(p)).find(Boolean) as any;
      schemaContent = firstOp?.requestBody?.content?.['application/json']?.schema ?? parsed;
    } else if (body.format === 'graphql') {
      schemaContent = { type: 'object', properties: {}, description: 'Imported from GraphQL SDL' };
    } else if (body.format === 'avro') {
      schemaContent = {
        type: parsed.type ?? 'record',
        properties: Object.fromEntries((parsed.fields ?? []).map((f: any) => [f.name, { type: f.type ?? 'string' }])),
      };
    } else {
      throw { status: 400, code: 'UNSUPPORTED_FORMAT', message: `format ${body.format} is not supported` };
    }

    const content: StudioContent = {
      schema: { ...schemaContent, metadataSource: { sourceType: 'import', format: body.format, fileName: body.fileName ?? 'unknown' } },
      deps: draft.content?.deps ?? [],
      acl: draft.content?.acl ?? {},
      source: { studio: 'schema', importSource: 'file', format: body.format, importedAt: new Date().toISOString() },
    };

    const importRun = {
      id: nowId('sir'),
      draftId: req.params.draftId,
      sourceType: 'file',
      sourceRef: body.fileName ?? 'uploaded',
      mappingRules: { format: body.format },
      result: { schemaType: schemaContent.type ?? 'object', propertyCount: Object.keys(schemaContent.properties ?? {}).length },
      status: 'completed',
    };

    await pool.query(
      `INSERT INTO schema_import_runs (id, draft_id, source_type, source_ref, mapping_rules, result, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [importRun.id, importRun.draftId, importRun.sourceType, importRun.sourceRef, JSON.stringify(importRun.mappingRules), JSON.stringify(importRun.result), importRun.status, actor(req, body)],
    );

    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { importRun, draft: updated };
  }));

  // ==================== Apply Conversion ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/apply-conversion', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'schema');
    if (!body.conversionType) throw { status: 400, code: 'CONVERSION_TYPE_REQUIRED', message: 'conversionType is required' };

    const schema = draft.content?.schema ?? {};
    let converted: any;

    if (body.conversionType === 'normalize-names') {
      const properties: Record<string, any> = {};
      for (const [key, value] of Object.entries(schema.properties ?? {})) {
        properties[camel(key)] = value;
      }
      converted = { ...schema, properties };
    } else if (body.conversionType === 'add-descriptions') {
      const properties: Record<string, any> = {};
      for (const [key, value] of Object.entries(schema.properties ?? {})) {
        const prop = value as any;
        properties[key] = { ...prop, description: prop.description ?? `Field ${key}` };
      }
      converted = { ...schema, properties };
    } else if (body.conversionType === 'infer-required') {
      const required = Object.entries(schema.properties ?? {})
        .filter(([_, v]) => !(v as any).nullable)
        .map(([k]) => k);
      converted = { ...schema, required };
    } else {
      throw { status: 400, code: 'UNSUPPORTED_CONVERSION', message: `conversion type ${body.conversionType} is not supported` };
    }

    const content: StudioContent = {
      ...draft.content,
      schema: converted,
      source: { ...(draft.content?.source ?? {}), conversion: body.conversionType, convertedAt: new Date().toISOString() },
    };

    const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { conversionType: body.conversionType, draft: updated };
  }));

  // ==================== AI Schema Generation ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/ai-generate', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'schema');

    const result = await aiGenerateSchema(pool, {
      studioKind: 'schema',
      taskType: 'generate',
      draftId: req.params.draftId,
      input: { description: body.description, exampleInput: body.exampleInput, exampleOutput: body.exampleOutput },
      createdBy: actor(req, body),
    });

    if (result.status === 'completed' && result.output.schema) {
      const content: StudioContent = {
        schema: { ...(result.output.schema as any), metadataSource: { sourceType: 'ai', generatedAt: result.output.generatedAt } },
        deps: draft.content?.deps ?? [],
        acl: draft.content?.acl ?? {},
        source: { studio: 'schema', importSource: 'ai', aiTaskId: result.taskId, generatedAt: new Date().toISOString() },
      };
      const updated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
      return { aiTask: result, draft: updated };
    }

    return { aiTask: result, draft };
  }));

  // ==================== Schema Validation ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/validate', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'schema');

    const content = draft.content ?? {};
    const schema = content.schema ?? {};
    const checks = validateStudioContent('schema', content);

    const schemaChecks: Array<{ key: string; passed: boolean; message: string }> = [];
    if (!schema.$schema) schemaChecks.push({ key: 'schemaDeclaration', passed: false, message: '缺少 $schema 声明' });
    else schemaChecks.push({ key: 'schemaDeclaration', passed: true, message: '$schema 声明正确' });

    if (!schema.type) schemaChecks.push({ key: 'typeDeclaration', passed: false, message: '缺少 type 声明' });
    else schemaChecks.push({ key: 'typeDeclaration', passed: true, message: 'type 声明正确' });

    if (schema.type === 'object' && !schema.properties) schemaChecks.push({ key: 'propertiesDefined', passed: false, message: '对象类型必须定义 properties' });
    else if (schema.properties) schemaChecks.push({ key: 'propertiesDefined', passed: true, message: `已定义 ${Object.keys(schema.properties).length} 个属性` });

    const validationErrors = validateJsonSchema(schema, {});
    schemaChecks.push({
      key: 'schemaStructure',
      passed: validationErrors.filter((e) => !e.endsWith('schema must be an object')).length === 0,
      message: validationErrors.length ? validationErrors.join('; ') : 'Schema 结构验证通过',
    });

    const allChecks = [...checks.map((c) => ({ key: c.key, passed: c.passed, message: c.message })), ...schemaChecks];
    const status = allChecks.every((c) => c.passed) ? 'passed' : 'failed';
    const contentDigest = digest(content);

    const { rows } = await pool.query(
      `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [nowId('svr'), draft.id, draft.revision, 'schema', contentDigest, 'schema-validator-v1', status, JSON.stringify(allChecks), actor(req, req.body)],
    );

    return { ...rows[0], checks: allChecks, contentDigest };
  }));

  // ==================== AI Diagnosis ====================

  app.post('/api/v1/schema-studio/drafts/:draftId/ai-diagnose', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'schema');

    const lastValidation = (await pool.query(
      `SELECT * FROM studio_validation_runs WHERE draft_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [draft.id],
    )).rows[0];

    if (!lastValidation || lastValidation.status !== 'failed') {
      return { message: 'no failed validation found', diagnosis: [] };
    }

    const errors = (lastValidation.checks ?? []).filter((c: any) => !c.passed);
    const result = await aiDiagnoseValidation(pool, {
      studioKind: 'schema',
      taskType: 'diagnose',
      draftId: req.params.draftId,
      input: { errors },
      createdBy: actor(req, req.body),
    });

    return { validationRunId: lastValidation.id, diagnosis: result.output.diagnosis };
  }));

  // ==================== Import History ====================

  app.get('/api/v1/schema-studio/drafts/:draftId/import-runs', wrap(async (req) => {
    const limit = Math.min(Number((req.query as any).limit ?? 20), 100);
    const { rows } = await pool.query(
      'SELECT * FROM schema_import_runs WHERE draft_id = $1 ORDER BY created_at DESC LIMIT $2',
      [req.params.draftId, limit + 1],
    );
    return paginated(rows, limit);
  }));
}
