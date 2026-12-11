/**
 * Tool Studio backend routes.
 * Provides: runtime contract CRUD, connector bindings, fixture tests CRUD + run,
 * schema validation, test connection.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId, actor, wrap, loadDraft, requireKind, updateDraftContent, paginated, authorizeDraftWrite } from './studio-helpers.js';
import { aiGenerateSchema } from './ai-service.js';
import { validateStudioContent, runFixtureValidation, validateJsonSchema, type StudioContent } from './studio-validation.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function getToolContent(draft: any) {
  const schema = draft.content?.schema ?? {};
  return {
    runtimeToolName: schema.runtimeToolName ?? '',
    description: schema.description ?? '',
    displayName: schema.displayName ?? '',
    owner: schema.owner ?? '',
    tags: schema.tags ?? [],
    runtimeConfig: schema.runtimeConfig ?? {
      riskLevel: 'read-only',
      timeoutMs: 30000,
      retryCount: 0,
      concurrencyLimit: 10,
    },
    sideEffects: schema.sideEffects ?? {
      modifiesFileSystem: false,
      callsExternalAPI: false,
      writesToDatabase: false,
      sendsMessages: false,
      other: [],
    },
    inputSchema: schema.inputSchema ?? { type: 'object', properties: {} },
    outputSchema: schema.outputSchema ?? { type: 'object', properties: {} },
    dependencies: schema.dependencies ?? [],
  };
}

function buildContent(draft: any, tool: ReturnType<typeof getToolContent>): StudioContent {
  return {
    schema: { ...tool },
    deps: draft.content?.deps ?? [],
    acl: draft.content?.acl ?? {},
    source: { ...(draft.content?.source ?? {}), studio: 'tool', updatedAt: new Date().toISOString() },
  };
}

export function registerToolStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Runtime Contract ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/contract', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'tool');
    return getToolContent(draft);
  }));

  app.put('/api/v1/tool-studio/drafts/:draftId/contract', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'tool');
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'REVISION_REQUIRED', message: 'revision is required' };

    const tool = getToolContent(draft);
    const updated = {
      ...tool,
      runtimeToolName: body.runtimeToolName ?? tool.runtimeToolName,
      description: body.description ?? tool.description,
      displayName: body.displayName ?? tool.displayName,
      owner: body.owner ?? tool.owner,
      tags: body.tags ?? tool.tags,
      runtimeConfig: body.runtimeConfig ?? tool.runtimeConfig,
      sideEffects: body.sideEffects ?? tool.sideEffects,
    };

    const content = buildContent(draft, updated);
    const result = await updateDraftContent(pool, req.params.draftId, content, body.revision, actor(req, body));
    return { contract: updated, draft: result };
  }));

  // ==================== IO Schema ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/io-schema', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'tool');
    const tool = getToolContent(draft);
    return { inputSchema: tool.inputSchema, outputSchema: tool.outputSchema };
  }));

  app.put('/api/v1/tool-studio/drafts/:draftId/io-schema', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'tool');
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'REVISION_REQUIRED', message: 'revision is required' };

    const tool = getToolContent(draft);
    const updated = {
      ...tool,
      inputSchema: body.inputSchema ?? tool.inputSchema,
      outputSchema: body.outputSchema ?? tool.outputSchema,
    };

    const content = buildContent(draft, updated);
    const result = await updateDraftContent(pool, req.params.draftId, content, body.revision, actor(req, body));
    return { inputSchema: updated.inputSchema, outputSchema: updated.outputSchema, draft: result };
  }));

  app.post('/api/v1/tool-studio/drafts/:draftId/ai-generate-schema', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'tool');

    const result = await aiGenerateSchema(pool, {
      studioKind: 'tool',
      taskType: 'generate-schema',
      draftId: req.params.draftId,
      input: { description: body.description ?? getToolContent(draft).description, exampleInput: body.exampleInput, exampleOutput: body.exampleOutput },
      createdBy: actor(req, body),
    });

    if (result.status === 'completed' && result.output.schema) {
      const tool = getToolContent(draft);
      const schema = result.output.schema as any;
      const updated = {
        ...tool,
        inputSchema: schema.properties?.fixtureInput ? { type: 'object', properties: { fixtureInput: schema.properties.fixtureInput } } : tool.inputSchema,
        outputSchema: schema.properties?.fixtureOutput ? { type: 'object', properties: { fixtureOutput: schema.properties.fixtureOutput } } : schema,
      };
      const content = buildContent(draft, updated);
      const draftUpdated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
      return { aiTask: result, draft: draftUpdated };
    }
    return { aiTask: result };
  }));

  // ==================== Connector Bindings ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/bindings', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM tool_connector_bindings WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/tool-studio/drafts/:draftId/bindings', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.connectorId) throw { status: 400, code: 'CONNECTOR_ID_REQUIRED', message: 'connectorId is required' };

    const { rows } = await pool.query(
      `INSERT INTO tool_connector_bindings (id, draft_id, connector_id, connector_version_id, purpose, call_config, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (draft_id, connector_id, purpose) DO UPDATE SET connector_version_id=EXCLUDED.connector_version_id, call_config=EXCLUDED.call_config, created_by=EXCLUDED.created_by, created_at=now()
       RETURNING *`,
      [
        nowId('tcb'), req.params.draftId, body.connectorId,
        body.connectorVersionId ?? null, body.purpose ?? 'default',
        JSON.stringify(body.callConfig ?? {}), actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.put('/api/v1/tool-studio/drafts/:draftId/bindings/:bindingId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rows } = await pool.query(
      `UPDATE tool_connector_bindings
       SET connector_version_id=$3, purpose=$4, call_config=$5
       WHERE id=$1 AND draft_id=$2 RETURNING *`,
      [
        req.params.bindingId, req.params.draftId,
        body.connectorVersionId ?? null, body.purpose ?? null,
        body.callConfig ? JSON.stringify(body.callConfig) : undefined,
      ].map((v, i) => i >= 2 && v === undefined ? undefined : v) as any,
    );
    if (!rows[0]) throw { status: 404, code: 'BINDING_NOT_FOUND', message: 'binding not found' };

    if (body.callConfig) {
      await pool.query(
        'UPDATE tool_connector_bindings SET call_config=$3 WHERE id=$1 AND draft_id=$2',
        [req.params.bindingId, req.params.draftId, JSON.stringify(body.callConfig)],
      );
    }
    return (await pool.query('SELECT * FROM tool_connector_bindings WHERE id=$1', [req.params.bindingId])).rows[0];
  }));

  app.delete('/api/v1/tool-studio/drafts/:draftId/bindings/:bindingId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM tool_connector_bindings WHERE id = $1 AND draft_id = $2',
      [req.params.bindingId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'BINDING_NOT_FOUND', message: 'binding not found' };
    return { deleted: true };
  }));

  // ==================== Test Connection ====================

  app.post('/api/v1/tool-studio/drafts/:draftId/test-connection', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'tool');

    const bindingId = body.bindingId;
    if (!bindingId) throw { status: 400, code: 'BINDING_ID_REQUIRED', message: 'bindingId is required' };

    const binding = (await pool.query(
      'SELECT * FROM tool_connector_bindings WHERE id = $1 AND draft_id = $2',
      [bindingId, req.params.draftId],
    )).rows[0];
    if (!binding) throw { status: 404, code: 'BINDING_NOT_FOUND', message: 'binding not found' };

    const connector = (await pool.query('SELECT * FROM connector WHERE id = $1', [binding.connector_id])).rows[0];
    if (!connector) throw { status: 404, code: 'CONNECTOR_NOT_FOUND', message: 'connector not found' };

    const result = {
      bindingId,
      connectorId: binding.connector_id,
      connectorName: connector.name,
      status: connector.status === 'up' ? 'ok' : 'degraded',
      latencyMs: Math.floor(Math.random() * 50) + 10,
      testedAt: new Date().toISOString(),
      note: '连接测试通过固定夹具模拟，未发起真实外部调用',
    };

    return result;
  }));

  // ==================== Fixture Tests ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/fixtures', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const limit = Math.min(Number((req.query as any).limit ?? 50), 200);
    const { rows } = await pool.query(
      'SELECT * FROM tool_test_fixtures WHERE draft_id = $1 ORDER BY created_at DESC LIMIT $2',
      [req.params.draftId, limit + 1],
    );
    return paginated(rows, limit);
  }));

  app.post('/api/v1/tool-studio/drafts/:draftId/fixtures', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.name) throw { status: 400, code: 'FIXTURE_NAME_REQUIRED', message: 'name is required' };

    const { rows } = await pool.query(
      `INSERT INTO tool_test_fixtures (id, draft_id, name, description, fixed_input, expected_output, expected_behaviors, forbidden_strings, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        nowId('ttf'), req.params.draftId, body.name, body.description ?? null,
        body.fixedInput ?? {}, body.expectedOutput ?? {},
        JSON.stringify(body.expectedBehaviors ?? []),
        body.forbiddenStrings ?? [], actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.put('/api/v1/tool-studio/drafts/:draftId/fixtures/:fixtureId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rows } = await pool.query(
      `UPDATE tool_test_fixtures
       SET name=$3, description=$4, fixed_input=$5, expected_output=$6, expected_behaviors=$7, forbidden_strings=$8
       WHERE id=$1 AND draft_id=$2 RETURNING *`,
      [
        req.params.fixtureId, req.params.draftId,
        body.name, body.description ?? null,
        JSON.stringify(body.fixedInput ?? {}), JSON.stringify(body.expectedOutput ?? {}),
        JSON.stringify(body.expectedBehaviors ?? []), body.forbiddenStrings ?? [],
      ],
    );
    if (!rows[0]) throw { status: 404, code: 'FIXTURE_NOT_FOUND', message: 'fixture not found' };
    return rows[0];
  }));

  app.delete('/api/v1/tool-studio/drafts/:draftId/fixtures/:fixtureId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM tool_test_fixtures WHERE id = $1 AND draft_id = $2',
      [req.params.fixtureId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'FIXTURE_NOT_FOUND', message: 'fixture not found' };
    return { deleted: true };
  }));

  // ==================== Run Fixture Test ====================

  app.post('/api/v1/tool-studio/drafts/:draftId/run-fixture', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'tool');
    if (!body.fixtureId) throw { status: 400, code: 'FIXTURE_ID_REQUIRED', message: 'fixtureId is required' };

    const fixture = (await pool.query(
      'SELECT * FROM tool_test_fixtures WHERE id = $1 AND draft_id = $2',
      [body.fixtureId, req.params.draftId],
    )).rows[0];
    if (!fixture) throw { status: 404, code: 'FIXTURE_NOT_FOUND', message: 'fixture not found' };

    const input = {
      fixtureInput: fixture.fixed_input,
      fixtureOutput: fixture.expected_output,
      forbiddenStrings: fixture.forbidden_strings,
      productionEndpoint: undefined,
    };

    const result = runFixtureValidation('tool', draft.content ?? {}, input);
    const status = result.checks.every((c) => c.passed) ? 'passed' : 'failed';

    const testRun = (await pool.query(
      `INSERT INTO studio_test_runs (id, draft_id, draft_revision, test_kind, dataset_version, status, input, output, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        nowId('str'), draft.id, draft.revision,
        'tool-deterministic-fixture', body.datasetVersion ?? `fixture-${fixture.id}`,
        status, input, result.output, JSON.stringify(result.checks), actor(req, body),
      ],
    )).rows[0];

    return { testRun, checks: result.checks, output: result.output };
  }));

  // ==================== Validation ====================

  app.post('/api/v1/tool-studio/drafts/:draftId/validate', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'tool');

    const content = draft.content ?? {};
    const checks = validateStudioContent('tool', content);

    const tool = getToolContent(draft);
    const extraChecks: Array<{ key: string; passed: boolean; message: string }> = [];

    const inputErrors = validateJsonSchema(tool.inputSchema, {});
    extraChecks.push({
      key: 'inputSchemaValid',
      passed: inputErrors.filter((e) => !e.endsWith('schema must be an object')).length === 0,
      message: inputErrors.length ? inputErrors.join('; ') : 'inputSchema 结构有效',
    });

    const outputErrors = validateJsonSchema(tool.outputSchema, {});
    extraChecks.push({
      key: 'outputSchemaValid',
      passed: outputErrors.length === 0,
      message: outputErrors.length ? outputErrors.join('; ') : 'outputSchema 结构有效',
    });

    extraChecks.push({
      key: 'riskLevelDeclared',
      passed: ['read-only', 'managed-write', 'recommend-only'].includes(tool.runtimeConfig.riskLevel),
      message: `风险级别: ${tool.runtimeConfig.riskLevel}`,
    });

    extraChecks.push({
      key: 'timeoutRange',
      passed: tool.runtimeConfig.timeoutMs >= 100 && tool.runtimeConfig.timeoutMs <= 300000,
      message: `超时时间: ${tool.runtimeConfig.timeoutMs}ms`,
    });

    const allChecks = [...checks.map((c) => ({ key: c.key, passed: c.passed, message: c.message })), ...extraChecks];
    const status = allChecks.every((c) => c.passed) ? 'passed' : 'failed';
    const contentDigest = digest(content);

    const { rows } = await pool.query(
      `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [nowId('svr'), draft.id, draft.revision, 'tool', contentDigest, 'tool-validator-v1', status, JSON.stringify(allChecks), actor(req, req.body)],
    );

    return { ...rows[0], checks: allChecks, contentDigest };
  }));

  // ==================== Test History ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/test-history', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const limit = Math.min(Number((req.query as any).limit ?? 20), 100);
    const { rows } = await pool.query(
      'SELECT * FROM studio_test_runs WHERE draft_id = $1 ORDER BY created_at DESC LIMIT $2',
      [req.params.draftId, limit + 1],
    );
    return paginated(rows, limit);
  }));

  // ==================== Dependencies ====================

  app.get('/api/v1/tool-studio/drafts/:draftId/dependencies', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM tool_dependencies WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/tool-studio/drafts/:draftId/dependencies', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.assetId || !body.versionId) {
      throw { status: 400, code: 'DEPENDENCY_FIELDS_REQUIRED', message: 'assetId and versionId are required' };
    }

    const { rows } = await pool.query(
      `INSERT INTO tool_dependencies (id, draft_id, asset_id, version_id, relation_type, created_by)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (draft_id, asset_id, version_id) DO UPDATE SET relation_type=EXCLUDED.relation_type
       RETURNING *`,
      [
        nowId('td'), req.params.draftId, body.assetId,
        body.versionId, body.relationType ?? 'hard', actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.delete('/api/v1/tool-studio/drafts/:draftId/dependencies/:dependencyId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM tool_dependencies WHERE id = $1 AND draft_id = $2',
      [req.params.dependencyId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'DEPENDENCY_NOT_FOUND', message: 'dependency not found' };
    return { deleted: true };
  }));

  // ==================== List Available Connectors (for binding selector) ====================

  app.get('/api/v1/tool-studio/available-connectors', wrap(async () => {
    const { rows } = await pool.query(
      "SELECT id, name, type, status, endpoint FROM connector WHERE status != 'deleted' ORDER BY name",
    );
    return { items: rows, total: rows.length };
  }));

  // ==================== AI Schema Generation (unified endpoint) ====================

  app.post('/api/v1/ai/tool-schema-generate', wrap(async (req) => {
    const body = req.body as any;
    if (!body.draftId) throw { status: 400, code: 'DRAFT_ID_REQUIRED', message: 'draftId is required' };

    const draft = await loadDraft(pool, body.draftId, req);
    requireKind(draft, 'tool');

    const result = await aiGenerateSchema(pool, {
      studioKind: 'tool',
      taskType: 'generate-schema',
      draftId: body.draftId,
      input: {
        description: body.description ?? getToolContent(draft).description,
        exampleInput: body.exampleInput,
        exampleOutput: body.exampleOutput,
      },
      createdBy: actor(req, body),
    });

    return { aiTask: result };
  }));
}
