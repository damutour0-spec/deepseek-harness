/**
 * Skill Studio backend routes.
 * Provides: skill content CRUD, trigger scenarios, dependency management + closure,
 * regression fixtures + run, mutex rules, AI generate/optimize, syntax validation.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId, actor, wrap, loadDraft, requireKind, updateDraftContent, paginated, authorizeDraftWrite } from './studio-helpers.js';
import { aiGenerateSkill, aiOptimizeSkill, aiValidateSkillSyntax } from './ai-service.js';
import { validateStudioContent, runFixtureValidation, type StudioContent } from './studio-validation.js';
import { canonicalJson, digestContent } from './compiler.js';
import { stageAndVerifyArtifactBytes, type VerifiedObject } from './artifact-release.js';
import { getObject, type ObjectStore } from './storage.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 写入 studio_test_runs.test_kind 的 SKILL 回归夹具种类。评估只认这一种。 */
export const SKILL_REGRESSION_FIXTURE_KIND = 'skill-regression-fixture';

// ==================== Skill 内容寻址（TG-12 / 契约 §2.1、§3.3 SKILL）====================

export interface SkillBundleFile {
  path: string;
  mediaType: string;
  content: string;
  digest: string;
  size: number;
}

export interface SkillBundle {
  contentDigest: string;
  filesDigest: string;
  entry: string;
  mediaType: string;
  size: number;
  files: SkillBundleFile[];
}

export type SkillContentPayload = {
  description: string;
  whenToUse: string;
  skillMarkdown: string;
  outputSchema: unknown;
};

function fileDigest(content: string): string {
  return 'sha256:' + createHash('sha256').update(content, 'utf8').digest('hex');
}

// canonical digest 语义与契约 INV-09 对齐：键排序、排除 volatile 字段（updatedAt 等），
// 相同内容在任何编译器/数据库往返后得到同一 contentDigest。
export function buildSkillBundle(skill: SkillContentPayload): SkillBundle {
  const metaJson = canonicalJson({
    description: skill.description ?? '',
    whenToUse: skill.whenToUse ?? '',
    outputSchema: skill.outputSchema ?? null,
  });
  const rawFiles = [
    { path: 'SKILL.md', mediaType: 'text/markdown', content: String(skill.skillMarkdown ?? '') },
    { path: 'skill.json', mediaType: 'application/json', content: metaJson },
  ].sort((a, b) => a.path.localeCompare(b.path));
  const files: SkillBundleFile[] = rawFiles.map((file) => ({
    ...file,
    digest: fileDigest(file.content),
    size: Buffer.byteLength(file.content, 'utf8'),
  }));
  const filesDigest = digestContent(files.map((file) => ({ path: file.path, mediaType: file.mediaType, digest: file.digest, size: file.size })));
  const contentDigest = digestContent({ description: skill.description ?? '', whenToUse: skill.whenToUse ?? '', skillMarkdown: String(skill.skillMarkdown ?? ''), outputSchema: skill.outputSchema ?? null });
  return {
    contentDigest,
    filesDigest,
    entry: 'SKILL.md',
    mediaType: 'text/markdown',
    size: files.reduce((total, file) => total + file.size, 0),
    files,
  };
}

export function skillContentPayloadFromSchema(schema: any): SkillContentPayload {
  return {
    description: schema?.description ?? '',
    whenToUse: schema?.whenToUse ?? '',
    skillMarkdown: schema?.skillMarkdown ?? '',
    outputSchema: schema?.outputSchema ?? null,
  };
}

export interface VerifiedSkillBundle {
  bundle: SkillBundle;
  object: VerifiedObject;
}

/** 事务外暂存并回读。必须在 BEGIN 之前调用，再把结果传给 freezeSkillBundle。 */
export function stageVerifiedSkillBundle(skill: SkillContentPayload, store?: ObjectStore): VerifiedSkillBundle {
  const bundle = buildSkillBundle(skill);
  const bytes = Buffer.from(canonicalJson(bundle.files), 'utf8');
  return { bundle, object: stageAndVerifyArtifactBytes(bytes, store) };
}

// 不可变绑定：同一 AssetVersion 只允许同一 filesDigest 幂等重写；内容变化必须新版本（INV-03）。
// 不在这里写对象存储。缺 verified 直接拒绝，避免调用方在已打开的生命周期事务里就地暂存。
export async function freezeSkillBundle(db: any, input: { assetVersionId: string; skill: SkillContentPayload; createdBy: string | null; verified: VerifiedSkillBundle }): Promise<any> {
  if (!input.verified?.object?.uri) {
    throw { status: 409, code: 'ARTIFACT_VERIFY_FAILED', message: 'skill bytes must be staged and verified outside the database transaction before freezeSkillBundle' };
  }
  const bundle = buildSkillBundle(input.skill);
  const prepared = input.verified;
  if (prepared.bundle.contentDigest !== bundle.contentDigest || prepared.bundle.filesDigest !== bundle.filesDigest) {
    throw { status: 409, code: 'ARTIFACT_VERIFY_FAILED', message: 'staged skill bundle does not match the version content' };
  }
  const existing = (await db.query('SELECT * FROM skill_bundle WHERE asset_version_id=$1', [input.assetVersionId])).rows[0];
  if (existing) {
    if (existing.files_digest === bundle.filesDigest && existing.content_digest === bundle.contentDigest) return existing;
    throw { status: 409, code: 'IMMUTABLE_SKILL_VERSION', message: `asset version ${input.assetVersionId} already binds digest ${existing.content_digest}; freezing different content requires a new version` };
  }
  const inserted = (await db.query(
    `INSERT INTO skill_bundle (asset_version_id, content_digest, files_digest, entry, media_type, size, bundle, object_uri, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
    [input.assetVersionId, bundle.contentDigest, bundle.filesDigest, bundle.entry, bundle.mediaType, bundle.size, JSON.stringify(bundle), prepared.object.uri, input.createdBy],
  )).rows[0];
  return inserted;
}

// 内容寻址校验：从对象存储取回 bundle 文件并按 bytes 重算 digest（存储即索引，损坏即失败）。
export async function verifySkillBundle(db: any, assetVersionId: string): Promise<{ passed: boolean; expected: string; actual: string; files: Array<{ path: string; digest: string }> }> {
  const row = (await db.query('SELECT * FROM skill_bundle WHERE asset_version_id=$1', [assetVersionId])).rows[0];
  if (!row) throw { status: 404, code: 'SKILL_BUNDLE_NOT_FOUND', message: `no content-addressed bundle for ${assetVersionId}` };
  const stored = row.bundle as SkillBundle;
  const files = stored.files.map((file) => ({ path: file.path, mediaType: file.mediaType, content: String(file.content), digest: fileDigest(file.content), size: Number(file.size) }));
  const storedBlob = row.object_uri ? getObject(row.object_uri) : null;
  const blobMatches = storedBlob ? canonicalJson(stored.files) === storedBlob.toString('utf8') : false;
  const actualFilesDigest = digestContent(files.map((file) => ({ path: file.path, mediaType: file.mediaType, digest: file.digest, size: file.size })));
  return { passed: actualFilesDigest === row.files_digest && blobMatches, expected: row.files_digest, actual: actualFilesDigest, files };
}


function getSkillContent(draft: any) {
  const schema = draft.content?.schema ?? {};
  return {
    description: schema.description ?? '',
    whenToUse: schema.whenToUse ?? '',
    skillMarkdown: schema.skillMarkdown ?? '',
    outputSchema: schema.outputSchema ?? { type: 'object', properties: {} },
    displayName: schema.displayName ?? '',
    owner: schema.owner ?? '',
    tags: schema.tags ?? [],
  };
}

function buildContent(draft: any, skill: ReturnType<typeof getSkillContent>): StudioContent {
  return {
    schema: { ...skill },
    deps: draft.content?.deps ?? [],
    acl: draft.content?.acl ?? {},
    source: { ...(draft.content?.source ?? {}), studio: 'skill', updatedAt: new Date().toISOString() },
  };
}

export function registerSkillStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Skill Content CRUD ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/content', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');
    return getSkillContent(draft);
  }));

  app.put('/api/v1/skill-studio/drafts/:draftId/content', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'skill');
    if (!Number.isInteger(body.revision)) throw { status: 400, code: 'REVISION_REQUIRED', message: 'revision is required' };

    const skill = getSkillContent(draft);
    const updated = {
      ...skill,
      description: body.description ?? skill.description,
      whenToUse: body.whenToUse ?? skill.whenToUse,
      skillMarkdown: body.skillMarkdown ?? skill.skillMarkdown,
      outputSchema: body.outputSchema ?? skill.outputSchema,
      displayName: body.displayName ?? skill.displayName,
      owner: body.owner ?? skill.owner,
      tags: body.tags ?? skill.tags,
    };

    const content = buildContent(draft, updated);
    const result = await updateDraftContent(pool, req.params.draftId, content, body.revision, actor(req, body));
    return { content: updated, draft: result };
  }));

  // ==================== Syntax Validation ====================

  app.post('/api/v1/skill-studio/drafts/:draftId/validate-syntax', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');
    const skill = getSkillContent(draft);

    const result = await aiValidateSkillSyntax(pool, {
      studioKind: 'skill',
      taskType: 'validate-syntax',
      draftId: req.params.draftId,
      input: { skillMarkdown: skill.skillMarkdown },
      createdBy: actor(req, req.body),
    });

    return result.output;
  }));

  // ==================== AI Generate ====================

  app.post('/api/v1/skill-studio/drafts/:draftId/ai-generate', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'skill');

    const result = await aiGenerateSkill(pool, {
      studioKind: 'skill',
      taskType: 'generate',
      draftId: req.params.draftId,
      input: {
        objective: body.objective ?? '',
        exampleInput: body.exampleInput ?? '',
        exampleOutput: body.exampleOutput ?? '',
      },
      createdBy: actor(req, body),
    });

    if (result.status === 'completed') {
      const skill = getSkillContent(draft);
      const updated = {
        ...skill,
        skillMarkdown: (result.output.skillMarkdown as string) || skill.skillMarkdown,
        outputSchema: (result.output.outputSchema as any) || skill.outputSchema,
      };
      const content = buildContent(draft, updated);
      const draftUpdated = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
      return { aiTask: result, draft: draftUpdated };
    }
    return { aiTask: result };
  }));

  // ==================== AI Optimize ====================

  app.post('/api/v1/skill-studio/drafts/:draftId/ai-optimize', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');
    const skill = getSkillContent(draft);

    const result = await aiOptimizeSkill(pool, {
      studioKind: 'skill',
      taskType: 'optimize',
      draftId: req.params.draftId,
      input: {
        skillMarkdown: body.skillMarkdown ?? skill.skillMarkdown,
        outputSchema: body.outputSchema ?? skill.outputSchema,
      },
      createdBy: actor(req, body),
    });

    return { aiTask: result, suggestions: result.output.suggestions, overallScore: result.output.overallScore };
  }));

  // ==================== Trigger Scenarios ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/trigger-scenarios', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM skill_trigger_scenarios WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/skill-studio/drafts/:draftId/trigger-scenarios', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.name) throw { status: 400, code: 'SCENARIO_NAME_REQUIRED', message: 'name is required' };

    const { rows } = await pool.query(
      `INSERT INTO skill_trigger_scenarios (id, draft_id, name, description, keywords, priority, preconditions, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        nowId('sts'), req.params.draftId, body.name, body.description ?? null,
        body.keywords ?? [], body.priority ?? 'medium',
        JSON.stringify(body.preconditions ?? []), actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.put('/api/v1/skill-studio/drafts/:draftId/trigger-scenarios/:scenarioId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rows } = await pool.query(
      `UPDATE skill_trigger_scenarios
       SET name=$3, description=$4, keywords=$5, priority=$6, preconditions=$7
       WHERE id=$1 AND draft_id=$2 RETURNING *`,
      [
        req.params.scenarioId, req.params.draftId,
        body.name, body.description ?? null,
        body.keywords ?? [], body.priority ?? 'medium',
        JSON.stringify(body.preconditions ?? []),
      ],
    );
    if (!rows[0]) throw { status: 404, code: 'SCENARIO_NOT_FOUND', message: 'scenario not found' };
    return rows[0];
  }));

  app.delete('/api/v1/skill-studio/drafts/:draftId/trigger-scenarios/:scenarioId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM skill_trigger_scenarios WHERE id = $1 AND draft_id = $2',
      [req.params.scenarioId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'SCENARIO_NOT_FOUND', message: 'scenario not found' };
    return { deleted: true };
  }));

  // ==================== Dependencies ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/dependencies', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');
    const deps = draft.content?.deps ?? [];
    return { items: deps, total: deps.length };
  }));

  app.post('/api/v1/skill-studio/drafts/:draftId/dependencies', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'skill');
    if (!body.versionId) throw { status: 400, code: 'VERSION_ID_REQUIRED', message: 'versionId is required' };
    if (!body.versionId.includes('@') || /@(latest|stable)$/i.test(body.versionId)) {
      throw { status: 422, code: 'EXACT_VERSION_REQUIRED', message: 'dependencies must use exact AssetVersion IDs' };
    }

    const deps = draft.content?.deps ?? [];
    if (deps.some((d: any) => (typeof d === 'string' ? d : d.versionId) === body.versionId)) {
      throw { status: 409, code: 'DEPENDENCY_EXISTS', message: 'dependency already exists' };
    }

    const newDep = typeof body === 'string' ? body : { versionId: body.versionId, relationType: body.relationType ?? 'uses', required: body.required ?? true };
    const updatedDeps = [...deps, newDep];

    const content: StudioContent = {
      ...draft.content,
      deps: updatedDeps,
      source: { ...(draft.content?.source ?? {}), studio: 'skill', depsUpdatedAt: new Date().toISOString() },
    };
    const result = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req, body));
    return { dependencies: updatedDeps, draft: result };
  }));

  app.delete('/api/v1/skill-studio/drafts/:draftId/dependencies/:versionId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'skill');

    const deps = (draft.content?.deps ?? []).filter(
      (d: any) => (typeof d === 'string' ? d : d.versionId) !== req.params.versionId,
    );

    const content: StudioContent = {
      ...draft.content,
      deps,
      source: { ...(draft.content?.source ?? {}), studio: 'skill', depsUpdatedAt: new Date().toISOString() },
    };
    const result = await updateDraftContent(pool, req.params.draftId, content, draft.revision, actor(req));
    return { dependencies: deps, draft: result };
  }));

  // ==================== Dependency Closure Check ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/dependency-closure', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');

    const directDeps: string[] = (draft.content?.deps ?? []).map((d: any) =>
      typeof d === 'string' ? d : d.versionId,
    );

    const graph = new Map<string, { assetId: string; kind: string; status: string; deps: string[] }>();
    const queue = [...directDeps];
    const visited = new Set<string>();

    while (queue.length) {
      const versionId = queue.shift()!;
      if (visited.has(versionId)) continue;
      visited.add(versionId);

      const row = (await pool.query(
        `SELECT av.id, av.asset_id, av.eval_status, av.deps, ad.kind
         FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
         WHERE av.id = $1`,
        [versionId],
      )).rows[0];

      if (!row) {
        graph.set(versionId, { assetId: versionId, kind: 'unknown', status: 'missing', deps: [] });
        continue;
      }

      // asset_version 以结构列保存不可变内容（schema/deps/acl/source），没有 content 列。
      // 历史查询读取不存在的 av.content，导致依赖闭包 500；这里读取冻结时写入的 av.deps。
      const transitiveDeps: string[] = (Array.isArray(row.deps) ? row.deps : [])
        .map((item: any) => typeof item === 'string' ? item : item?.versionId)
        .filter((item: unknown): item is string => typeof item === 'string' && item.length > 0);
      graph.set(versionId, { assetId: row.asset_id, kind: row.kind, status: row.eval_status, deps: transitiveDeps });
      for (const dep of transitiveDeps) {
        if (!visited.has(dep)) queue.push(dep);
      }
    }

    const resolved: Array<{ versionId: string; assetId: string; kind: string; status: string }> = [];
    const missing: string[] = [];
    for (const [versionId, info] of graph) {
      if (info.status === 'missing') missing.push(versionId);
      else resolved.push({ versionId, assetId: info.assetId, kind: info.kind, status: info.status });
    }

    const { order, hasCycle, cycleMembers } = topologicalSort(graph);

    return {
      draftId: req.params.draftId,
      directDependencies: directDeps,
      totalDependencies: graph.size,
      resolved,
      missing,
      transitiveClosure: order,
      topologicalOrder: order,
      hasCycle,
      cycleMembers,
      closureDepth: computeClosureDepth(graph, directDeps),
      isComplete: missing.length === 0 && !hasCycle,
      checkedAt: new Date().toISOString(),
    };
  }));

  // ==================== Regression Fixtures ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/regression-fixtures', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const limit = Math.min(Number((req.query as any).limit ?? 50), 200);
    const { rows } = await pool.query(
      'SELECT * FROM skill_regression_fixtures WHERE draft_id = $1 ORDER BY created_at DESC LIMIT $2',
      [req.params.draftId, limit + 1],
    );
    return paginated(rows, limit);
  }));

  app.post('/api/v1/skill-studio/drafts/:draftId/regression-fixtures', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.name) throw { status: 400, code: 'FIXTURE_NAME_REQUIRED', message: 'name is required' };

    const { rows } = await pool.query(
      `INSERT INTO skill_regression_fixtures (id, draft_id, name, description, fixed_input, expected_output, forbidden_strings, quality_threshold, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        nowId('srf'), req.params.draftId, body.name, body.description ?? null,
        body.fixedInput ?? {}, body.expectedOutput ?? {},
        body.forbiddenStrings ?? [], body.qualityThreshold ?? 80, actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.delete('/api/v1/skill-studio/drafts/:draftId/regression-fixtures/:fixtureId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM skill_regression_fixtures WHERE id = $1 AND draft_id = $2',
      [req.params.fixtureId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'FIXTURE_NOT_FOUND', message: 'fixture not found' };
    return { deleted: true };
  }));

  // ==================== Run Regression ====================

  app.post('/api/v1/skill-studio/drafts/:draftId/run-regression', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');
    if (!body.fixtureId) throw { status: 400, code: 'FIXTURE_ID_REQUIRED', message: 'fixtureId is required' };

    const fixture = (await pool.query(
      'SELECT * FROM skill_regression_fixtures WHERE id = $1 AND draft_id = $2',
      [body.fixtureId, req.params.draftId],
    )).rows[0];
    if (!fixture) throw { status: 404, code: 'FIXTURE_NOT_FOUND', message: 'fixture not found' };

    const input = {
      fixtureOutput: fixture.expected_output,
      forbiddenStrings: fixture.forbidden_strings,
    };

    const result = runFixtureValidation('skill', draft.content ?? {}, input);
    const status = result.checks.every((c) => c.passed) ? 'passed' : 'failed';

    const testRun = (await pool.query(
      `INSERT INTO studio_test_runs (id, draft_id, draft_revision, test_kind, dataset_version, status, input, output, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [
        nowId('str'), draft.id, draft.revision,
        SKILL_REGRESSION_FIXTURE_KIND, `regression-${fixture.id}`,
        status, input, result.output, JSON.stringify(result.checks), actor(req, body),
      ],
    )).rows[0];

    return { testRun, checks: result.checks, output: result.output };
  }));

  // ==================== Mutex Rules ====================

  app.get('/api/v1/skill-studio/drafts/:draftId/mutex-rules', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM skill_mutex_rules WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/skill-studio/drafts/:draftId/mutex-rules', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.targetSkillId) throw { status: 400, code: 'TARGET_SKILL_REQUIRED', message: 'targetSkillId is required' };

    const { rows } = await pool.query(
      `INSERT INTO skill_mutex_rules (id, draft_id, target_skill_id, reason, created_by)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (draft_id, target_skill_id) DO UPDATE SET reason=EXCLUDED.reason, created_by=EXCLUDED.created_by, created_at=now()
       RETURNING *`,
      [nowId('smr'), req.params.draftId, body.targetSkillId, body.reason ?? null, actor(req, body)],
    );
    return rows[0];
  }));

  app.delete('/api/v1/skill-studio/drafts/:draftId/mutex-rules/:ruleId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM skill_mutex_rules WHERE id = $1 AND draft_id = $2',
      [req.params.ruleId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'RULE_NOT_FOUND', message: 'mutex rule not found' };
    return { deleted: true };
  }));

  // ==================== Validation ====================

  app.post('/api/v1/skill-studio/drafts/:draftId/validate', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'skill');

    const content = draft.content ?? {};
    const checks = validateStudioContent('skill', content);

    const skill = getSkillContent(draft);
    const scenarioCount = (await pool.query(
      'SELECT count(*)::int AS count FROM skill_trigger_scenarios WHERE draft_id = $1',
      [req.params.draftId],
    )).rows[0]?.count ?? 0;

    const fixtureCount = (await pool.query(
      'SELECT count(*)::int AS count FROM skill_regression_fixtures WHERE draft_id = $1',
      [req.params.draftId],
    )).rows[0]?.count ?? 0;

    const mutexCount = (await pool.query(
      'SELECT count(*)::int AS count FROM skill_mutex_rules WHERE draft_id = $1',
      [req.params.draftId],
    )).rows[0]?.count ?? 0;

    const extraChecks: Array<{ key: string; passed: boolean; message: string }> = [
      { key: 'hasTriggerScenarios', passed: scenarioCount > 0, message: `触发场景数: ${scenarioCount}` },
      { key: 'hasRegressionFixtures', passed: fixtureCount > 0, message: `回归夹具数: ${fixtureCount}` },
      { key: 'markdownLength', passed: skill.skillMarkdown.length >= 40, message: `SKILL.md 长度: ${skill.skillMarkdown.length} 字符` },
      { key: 'outputSchemaDefined', passed: Boolean(skill.outputSchema?.type), message: skill.outputSchema?.type ? '输出 Schema 已定义' : '缺少输出 Schema' },
    ];

    const allChecks = [...checks.map((c) => ({ key: c.key, passed: c.passed, message: c.message })), ...extraChecks];
    const status = allChecks.every((c) => c.passed) ? 'passed' : 'failed';
    const contentDigest = digest(content);

    const { rows } = await pool.query(
      `INSERT INTO studio_validation_runs (id, draft_id, draft_revision, studio_kind, content_digest, validator_version, status, checks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [nowId('svr'), draft.id, draft.revision, 'skill', contentDigest, 'skill-validator-v1', status, JSON.stringify(allChecks), actor(req, req.body)],
    );

    return { ...rows[0], checks: allChecks, contentDigest, statistics: { scenarioCount, fixtureCount, mutexCount } };
  }));

  // ==================== Content-addressed bundle（AC-1）====================

  app.get('/api/v1/skill-studio/versions/:versionId/bundle', wrap(async (req) => {
    const row = (await pool.query(
      `SELECT sb.*, av.asset_id, av.version FROM skill_bundle sb
       JOIN asset_version av ON av.id=sb.asset_version_id WHERE sb.asset_version_id=$1`,
      [req.params.versionId],
    )).rows[0];
    if (!row) throw { status: 404, code: 'SKILL_BUNDLE_NOT_FOUND', message: `no content-addressed bundle for ${req.params.versionId}` };
    return {
      assetVersionId: row.asset_version_id,
      assetId: row.asset_id,
      version: row.version,
      contentDigest: row.content_digest,
      filesDigest: row.files_digest,
      entry: row.entry,
      mediaType: row.media_type,
      size: Number(row.size),
      objectUri: row.object_uri,
      files: (row.bundle as SkillBundle).files,
      createdAt: row.created_at,
    };
  }));

  app.post('/api/v1/skill-studio/versions/:versionId/verify-bundle', wrap(async (req) => verifySkillBundle(pool, req.params.versionId)));
}

function topologicalSort(graph: Map<string, { deps: string[] }>): { order: string[]; hasCycle: boolean; cycleMembers: string[] } {
  const inDegree = new Map<string, number>();
  for (const [nodeId, info] of graph) {
    if (!inDegree.has(nodeId)) inDegree.set(nodeId, 0);
    for (const dep of info.deps) {
      if (graph.has(dep)) {
        inDegree.set(dep, (inDegree.get(dep) ?? 0) + 1);
      }
    }
  }

  const queue: string[] = [];
  for (const [nodeId, degree] of inDegree) {
    if (degree === 0) queue.push(nodeId);
  }

  const order: string[] = [];
  while (queue.length) {
    const node = queue.shift()!;
    order.push(node);
    for (const dep of graph.get(node)?.deps ?? []) {
      if (!graph.has(dep)) continue;
      const newDegree = (inDegree.get(dep) ?? 1) - 1;
      inDegree.set(dep, newDegree);
      if (newDegree === 0) queue.push(dep);
    }
  }

  const hasCycle = order.length < graph.size;
  const cycleMembers = hasCycle ? [...graph.keys()].filter((id) => !order.includes(id)) : [];
  return { order, hasCycle, cycleMembers };
}

function computeClosureDepth(graph: Map<string, { deps: string[] }>, roots: string[]): number {
  const memo = new Map<string, number>();
  function depth(nodeId: string, visited: Set<string>): number {
    if (memo.has(nodeId)) return memo.get(nodeId)!;
    if (visited.has(nodeId)) return 0;
    visited.add(nodeId);
    const deps = graph.get(nodeId)?.deps ?? [];
    let max = 0;
    for (const dep of deps) {
      if (graph.has(dep)) max = Math.max(max, 1 + depth(dep, visited));
    }
    visited.delete(nodeId);
    memo.set(nodeId, max);
    return max;
  }
  let maxDepth = 0;
  for (const root of roots) {
    if (graph.has(root)) maxDepth = Math.max(maxDepth, depth(root, new Set()));
  }
  return maxDepth;
}
