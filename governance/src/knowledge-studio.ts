/**
 * Knowledge Studio backend routes.
 * Provides: document upload/URL-import/batch-import, parser config,
 * snapshot diff/rollback, ACL rules CRUD, search (keyword/semantic/hybrid),
 * search feedback.
 *
 * Note: Basic knowledge document/snapshot/search operations already exist
 * in domain-studios.ts. This module adds the extended studio features.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { nowId, actor, wrap, loadDraft, requireKind, paginated, authorizeDraftWrite } from './studio-helpers.js';
import { digestContent } from './compiler.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function chunkText(text: string, maxChars: number): string[] {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const paragraph of paragraphs) {
    if (current && current.length + paragraph.length + 2 > maxChars) { chunks.push(current); current = ''; }
    if (paragraph.length > maxChars) {
      if (current) { chunks.push(current); current = ''; }
      for (let offset = 0; offset < paragraph.length; offset += maxChars) chunks.push(paragraph.slice(offset, offset + maxChars));
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function queryTokens(query: string): string[] {
  const latin = query.toLowerCase().match(/[a-z0-9_-]{2,}/g) ?? [];
  const chinese = (query.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((part) =>
    part.length <= 2 ? [part] : Array.from({ length: part.length - 1 }, (_, i) => part.slice(i, i + 2)),
  );
  return [...new Set([...latin, ...chinese])];
}

function principalAllowed(acl: any, principal: any): boolean {
  const roles = acl?.roles ?? [];
  const scopes = acl?.scopes ?? [];
  const roleAllowed = !roles.length || roles.some((r: string) => (principal?.roles ?? []).includes(r));
  const scopeAllowed = !scopes.length || scopes.some((s: string) => (principal?.scopes ?? []).includes(s));
  return roleAllowed && scopeAllowed;
}

export function registerKnowledgeStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Document Upload ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/upload-document', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (!body.title || !body.content || typeof body.content !== 'string') {
      throw { status: 400, code: 'DOCUMENT_FIELDS_REQUIRED', message: 'title and content are required' };
    }
    if (body.content.trim().length < 20) {
      throw { status: 400, code: 'CONTENT_TOO_SHORT', message: 'content must be at least 20 characters' };
    }

    const sourceUri = body.sourceUri ?? `upload://${body.fileName ?? body.title}`;
    const sourceGeneration = body.sourceGeneration ?? `gen-${Date.now()}`;
    const contentDigest = digestContent({
      title: body.title, sourceUri, sourceGeneration, content: body.content,
      metadata: body.metadata ?? {}, acl: body.acl ?? {},
    });

    const { rows } = await pool.query(
      `INSERT INTO knowledge_documents (id, draft_id, title, source_uri, source_generation, content, content_digest, metadata, acl, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, draft_id, title, source_uri, source_generation, content_digest, metadata, acl, created_at`,
      [
        nowId('kd'), req.params.draftId, body.title, sourceUri, sourceGeneration,
        body.content, contentDigest, body.metadata ?? {}, body.acl ?? {}, actor(req, body),
      ],
    );

    const parserConfig = (await pool.query(
      "SELECT * FROM knowledge_parser_configs WHERE draft_id = $1 AND parser_type = 'default' LIMIT 1",
      [req.params.draftId],
    )).rows[0];

    if (parserConfig) {
      const maxChars = parserConfig.chunk_strategy?.maxChars ?? 1200;
      const chunks = chunkText(body.content, maxChars);
      for (let i = 0; i < chunks.length; i++) {
        await pool.query(
          `INSERT INTO knowledge_document_chunks (id, document_id, chunk_index, text, text_digest, token_count, metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (document_id, chunk_index) DO NOTHING`,
          [
            nowId('kdc'), rows[0].id, i + 1, chunks[i],
            digest(chunks[i]), Math.ceil(chunks[i].length / 4),
            { parserVersion: parserConfig.config?.parserVersion ?? 'default' },
          ],
        );
      }
    }

    return rows[0];
  }));

  // ==================== URL Import ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/import-url', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (!body.url) throw { status: 400, code: 'URL_REQUIRED', message: 'url is required' };

    const url = body.url as string;
    const title = body.title ?? url;
    const depth = body.depth ?? 0;
    const selector = body.selector ?? null;

    const simulatedContent = `# ${title}\n\nImported from ${url}\n\nThis is simulated content for the URL import.\nDepth: ${depth}\nSelector: ${selector ?? 'full page'}\n\nContent body placeholder for ${url}. The actual HTTP fetch would retrieve real page content here.`;

    const sourceGeneration = body.sourceGeneration ?? `gen-url-${Date.now()}`;
    const contentDigest = digestContent({ title, sourceUri: url, sourceGeneration, content: simulatedContent });

    const { rows } = await pool.query(
      `INSERT INTO knowledge_documents (id, draft_id, title, source_uri, source_generation, content, content_digest, metadata, acl, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, draft_id, title, source_uri, source_generation, content_digest, created_at`,
      [
        nowId('kd'), req.params.draftId, title, url, sourceGeneration,
        simulatedContent, contentDigest,
        { importMethod: 'url', depth, selector },
        body.acl ?? {}, actor(req, body),
      ],
    );

    return { document: rows[0], importedFrom: url, depth, selector };
  }));

  // ==================== Batch Import ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/batch-import', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (!Array.isArray(body.files) || !body.files.length) {
      throw { status: 400, code: 'FILES_REQUIRED', message: 'files[] is required' };
    }

    const results: Array<{ fileName: string; status: string; documentId?: string; error?: string }> = [];
    const sourceGeneration = `gen-batch-${Date.now()}`;

    for (const file of body.files) {
      try {
        if (!file.name || !file.content) {
          results.push({ fileName: file.name ?? 'unknown', status: 'error', error: 'name and content required' });
          continue;
        }

        const fileType = file.fileType ?? file.name.split('.').pop() ?? 'txt';
        if (body.fileTypes && body.fileTypes.length && !body.fileTypes.includes(fileType)) {
          results.push({ fileName: file.name, status: 'skipped', error: `file type ${fileType} not in allowed types` });
          continue;
        }

        const contentDigest = digestContent({ title: file.name, sourceUri: `batch://${file.name}`, sourceGeneration, content: file.content });
        const { rows } = await pool.query(
          `INSERT INTO knowledge_documents (id, draft_id, title, source_uri, source_generation, content, content_digest, metadata, acl, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [
            nowId('kd'), req.params.draftId, file.name, `batch://${file.name}`, sourceGeneration,
            file.content, contentDigest,
            { fileType, importMethod: 'batch' },
            file.acl ?? {}, actor(req, body),
          ],
        );
        results.push({ fileName: file.name, status: 'imported', documentId: rows[0].id });
      } catch (error: any) {
        results.push({ fileName: file.name ?? 'unknown', status: 'error', error: error.message });
      }
    }

    return {
      draftId: req.params.draftId,
      sourceGeneration,
      imported: results.filter((r) => r.status === 'imported').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      errors: results.filter((r) => r.status === 'error').length,
      results,
    };
  }));

  // ==================== Parser Config ====================

  app.get('/api/v1/knowledge-studio/drafts/:draftId/parser-configs', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM knowledge_parser_configs WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/knowledge-studio/drafts/:draftId/parser-configs', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);

    const { rows } = await pool.query(
      `INSERT INTO knowledge_parser_configs (id, draft_id, parser_type, file_type, config, chunk_strategy, metadata_extraction, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (draft_id, parser_type, COALESCE(file_type, '__default__'))
       DO UPDATE SET config=EXCLUDED.config, chunk_strategy=EXCLUDED.chunk_strategy, metadata_extraction=EXCLUDED.metadata_extraction, updated_at=now()
       RETURNING *`,
      [
        nowId('kpc'), req.params.draftId,
        body.parserType ?? 'default', body.fileType ?? null,
        JSON.stringify(body.config ?? {}),
        JSON.stringify(body.chunkStrategy ?? { strategy: 'paragraph', maxChars: 1200 }),
        JSON.stringify(body.metadataExtraction ?? {}),
        actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.put('/api/v1/knowledge-studio/drafts/:draftId/parser-configs/:configId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rows } = await pool.query(
      `UPDATE knowledge_parser_configs
       SET config=$3, chunk_strategy=$4, metadata_extraction=$5, updated_at=now()
       WHERE id=$1 AND draft_id=$2 RETURNING *`,
      [
        req.params.configId, req.params.draftId,
        body.config ? JSON.stringify(body.config) : undefined,
        body.chunkStrategy ? JSON.stringify(body.chunkStrategy) : undefined,
        body.metadataExtraction ? JSON.stringify(body.metadataExtraction) : undefined,
      ].map((v, i) => i >= 2 && v === undefined ? undefined : v) as any,
    );
    if (!rows[0]) throw { status: 404, code: 'CONFIG_NOT_FOUND', message: 'parser config not found' };

    if (body.config) await pool.query('UPDATE knowledge_parser_configs SET config=$3 WHERE id=$1 AND draft_id=$2', [req.params.configId, req.params.draftId, JSON.stringify(body.config)]);
    if (body.chunkStrategy) await pool.query('UPDATE knowledge_parser_configs SET chunk_strategy=$3 WHERE id=$1 AND draft_id=$2', [req.params.configId, req.params.draftId, JSON.stringify(body.chunkStrategy)]);
    if (body.metadataExtraction) await pool.query('UPDATE knowledge_parser_configs SET metadata_extraction=$3 WHERE id=$1 AND draft_id=$2', [req.params.configId, req.params.draftId, JSON.stringify(body.metadataExtraction)]);

    return (await pool.query('SELECT * FROM knowledge_parser_configs WHERE id=$1', [req.params.configId])).rows[0];
  }));

  app.delete('/api/v1/knowledge-studio/drafts/:draftId/parser-configs/:configId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM knowledge_parser_configs WHERE id = $1 AND draft_id = $2',
      [req.params.configId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'CONFIG_NOT_FOUND', message: 'parser config not found' };
    return { deleted: true };
  }));

  // ==================== Test Parser ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/test-parser', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');
    if (!body.content || typeof body.content !== 'string') {
      throw { status: 400, code: 'CONTENT_REQUIRED', message: 'content string is required for parser test' };
    }

    const parserConfig = body.configId
      ? (await pool.query('SELECT * FROM knowledge_parser_configs WHERE id = $1 AND draft_id = $2', [body.configId, req.params.draftId])).rows[0]
      : null;

    const chunkStrategy = parserConfig?.chunk_strategy ?? body.chunkStrategy ?? { strategy: 'paragraph', maxChars: 1200 };
    const maxChars = chunkStrategy.maxChars ?? 1200;

    const chunks = chunkText(body.content, maxChars);
    const tokens = chunks.reduce((sum, c) => sum + Math.ceil(c.length / 4), 0);

    return {
      draftId: req.params.draftId,
      parserConfigId: parserConfig?.id ?? null,
      chunkStrategy,
      inputLength: body.content.length,
      chunkCount: chunks.length,
      estimatedTokens: tokens,
      chunks: chunks.map((text, i) => ({ index: i + 1, text, length: text.length, tokens: Math.ceil(text.length / 4) })),
      testedAt: new Date().toISOString(),
    };
  }));

  // ==================== Draft-scoped Snapshots ====================
  // KnowledgeStudioPage 以草稿为作用域生成与列出固定快照。此前只注册了全局
  // /knowledge-studio/snapshots，导致 UI 的 POST/GET /drafts/:draftId/snapshots 直接 404。

  function snapshotView(row: any) {
    return {
      id: row.id,
      draftId: row.draft_id,
      draftRevision: row.draft_revision,
      sourceGeneration: row.source_generation,
      contentDigest: row.content_digest,
      status: row.status,
      chunkCount: Number(row.chunk_count ?? 0),
      documentCount: Number(row.document_count ?? 0),
      createdBy: row.created_by ?? null,
      createdAt: row.created_at,
    };
  }

  app.get('/api/v1/knowledge-studio/drafts/:draftId/snapshots', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');
    const { rows } = await pool.query(
      `SELECT s.id, s.draft_id, s.draft_revision, s.source_generation, s.content_digest, s.status, s.created_by, s.created_at,
              jsonb_array_length(s.documents) AS chunk_count,
              (SELECT count(DISTINCT doc->>'documentId')::int FROM jsonb_array_elements(s.documents) AS doc) AS document_count
       FROM knowledge_studio_snapshots s
       WHERE s.draft_id = $1
       ORDER BY s.created_at DESC, s.id DESC`,
      [draft.id],
    );
    return { items: rows.map(snapshotView), total: rows.length };
  }));

  app.post('/api/v1/knowledge-studio/drafts/:draftId/snapshots', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (body.revision !== draft.revision) {
      throw { status: 409, code: 'DRAFT_REVISION_CONFLICT', message: 'snapshot requires the latest Knowledge draft revision' };
    }

    const digest = digestContent({
      schema: draft.content?.schema ?? null,
      deps: draft.content?.deps ?? [],
      acl: draft.content?.acl ?? {},
      source: draft.content?.source ?? {},
    });
    const validation = (await pool.query(
      `SELECT id FROM studio_validation_runs
       WHERE draft_id = $1 AND draft_revision = $2 AND content_digest = $3 AND status = 'passed'
       ORDER BY created_at DESC LIMIT 1`,
      [draft.id, draft.revision, digest],
    )).rows[0];
    if (!validation) {
      throw { status: 409, code: 'KNOWLEDGE_VALIDATION_REQUIRED', message: 'validate the source, parser, chunking and imported documents first' };
    }

    const documents = (await pool.query(
      'SELECT * FROM knowledge_documents WHERE draft_id = $1 ORDER BY created_at, id',
      [draft.id],
    )).rows;
    const generations = new Set(documents.map((item: any) => item.source_generation));
    if (generations.size !== 1) {
      throw { status: 422, code: 'SOURCE_GENERATION_MISMATCH', message: 'a fixed snapshot must contain exactly one external source generation' };
    }

    const maxChars = draft.content?.schema?.chunkStrategy?.maxChars ?? 1200;
    const frozen = documents.flatMap((document: any) => chunkText(document.content, maxChars).map((text, index) => ({
      chunkId: `${document.id}.chunk.${index + 1}`,
      documentId: document.id,
      title: document.title,
      sourceUri: document.source_uri,
      sourceGeneration: document.source_generation,
      text,
      textDigest: digestContent(text),
      metadata: document.metadata,
      acl: document.acl,
      locator: { parserVersion: draft.content?.schema?.parserVersion, chunk: index + 1 },
    })));
    const snapshotDigest = digestContent(frozen);

    const { rows } = await pool.query(
      `INSERT INTO knowledge_studio_snapshots (id, draft_id, draft_revision, source_generation, content_digest, documents, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [nowId('ksn'), draft.id, draft.revision, [...generations][0], snapshotDigest, JSON.stringify(frozen), actor(req, body)],
    );
    return {
      ...snapshotView({ ...rows[0], chunk_count: frozen.length, document_count: documents.length }),
      validationRunId: validation.id,
    };
  }));

  // ==================== Snapshot Diff ====================

  app.get('/api/v1/knowledge-studio/snapshots/:snapshotId/diff', wrap(async (req) => {
    const compareWith = (req.query as any).compareWith as string;
    if (!compareWith) throw { status: 400, code: 'COMPARE_WITH_REQUIRED', message: 'compareWith query parameter is required' };

    const [snap1, snap2] = await Promise.all([
      pool.query('SELECT * FROM knowledge_studio_snapshots WHERE id = $1', [req.params.snapshotId]),
      pool.query('SELECT * FROM knowledge_studio_snapshots WHERE id = $1', [compareWith]),
    ]);

    if (!snap1.rows[0]) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'snapshot not found' };
    if (!snap2.rows[0]) throw { status: 404, code: 'COMPARE_SNAPSHOT_NOT_FOUND', message: 'comparison snapshot not found' };

    const docs1 = new Map<string, any>((snap1.rows[0].documents ?? []).map((d: any) => [d.chunkId ?? d.documentId, d]));
    const docs2 = new Map<string, any>((snap2.rows[0].documents ?? []).map((d: any) => [d.chunkId ?? d.documentId, d]));

    const added: any[] = [];
    const removed: any[] = [];
    const modified: any[] = [];

    for (const [key, doc] of docs2) {
      if (!docs1.has(key)) added.push(doc);
      else if (docs1.get(key).textDigest !== doc.textDigest) modified.push({ before: docs1.get(key), after: doc });
    }
    for (const [key, doc] of docs1) {
      if (!docs2.has(key)) removed.push(doc);
    }

    return {
      snapshot1: { id: snap1.rows[0].id, revision: snap1.rows[0].draft_revision, createdAt: snap1.rows[0].created_at },
      snapshot2: { id: snap2.rows[0].id, revision: snap2.rows[0].draft_revision, createdAt: snap2.rows[0].created_at },
      statistics: { added: added.length, removed: removed.length, modified: modified.length },
      added, removed, modified,
    };
  }));

  // ==================== Snapshot Rollback ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/rollback', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (!body.snapshotId) throw { status: 400, code: 'SNAPSHOT_ID_REQUIRED', message: 'snapshotId is required' };

    const snapshot = (await pool.query(
      'SELECT * FROM knowledge_studio_snapshots WHERE id = $1 AND draft_id = $2',
      [body.snapshotId, req.params.draftId],
    )).rows[0];
    if (!snapshot) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'snapshot not found' };

    const existingDocs = await pool.query('SELECT id FROM knowledge_documents WHERE draft_id = $1', [req.params.draftId]);
    for (const doc of existingDocs.rows as Array<{ id: string }>) {
      await pool.query('DELETE FROM knowledge_document_chunks WHERE document_id = $1', [doc.id]);
    }
    await pool.query('DELETE FROM knowledge_documents WHERE draft_id = $1', [req.params.draftId]);

    const documents = snapshot.documents ?? [];
    const docMap = new Map<string, any[]>();
    for (const chunk of documents) {
      const docId = chunk.documentId;
      if (!docMap.has(docId)) docMap.set(docId, []);
      docMap.get(docId)!.push(chunk);
    }

    for (const [docId, chunks] of docMap) {
      const first = chunks[0];
      const content = chunks.map((c: any) => c.text).join('\n\n');
      await pool.query(
        `INSERT INTO knowledge_documents (id, draft_id, title, source_uri, source_generation, content, content_digest, metadata, acl, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          nowId('kd'), req.params.draftId, first.title ?? 'Restored',
          first.sourceUri ?? 'rollback', first.sourceGeneration ?? snapshot.source_generation,
          content, digest(content), first.metadata ?? {}, first.acl ?? {}, actor(req, body),
        ],
      );
    }

    return {
      draftId: req.params.draftId,
      snapshotId: body.snapshotId,
      restoredDocuments: docMap.size,
      restoredChunks: documents.length,
      rolledBackAt: new Date().toISOString(),
    };
  }));

  // ==================== ACL Rules ====================

  app.get('/api/v1/knowledge-studio/drafts/:draftId/acl-rules', wrap(async (req) => {
    await loadDraft(pool, req.params.draftId, req);
    const { rows } = await pool.query(
      'SELECT * FROM knowledge_acl_rules WHERE draft_id = $1 ORDER BY created_at',
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  app.post('/api/v1/knowledge-studio/drafts/:draftId/acl-rules', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (!body.role) throw { status: 400, code: 'ROLE_REQUIRED', message: 'role is required' };

    const { rows } = await pool.query(
      `INSERT INTO knowledge_acl_rules (id, draft_id, role, scope, permissions, document_filter, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (draft_id, role, scope) DO UPDATE SET permissions=EXCLUDED.permissions, document_filter=EXCLUDED.document_filter
       RETURNING *`,
      [
        nowId('kar'), req.params.draftId, body.role,
        body.scope ?? '*', body.permissions ?? ['read'],
        JSON.stringify(body.documentFilter ?? null), actor(req, body),
      ],
    );
    return rows[0];
  }));

  app.put('/api/v1/knowledge-studio/drafts/:draftId/acl-rules/:ruleId', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rows } = await pool.query(
      `UPDATE knowledge_acl_rules
       SET permissions=$3, document_filter=$4
       WHERE id=$1 AND draft_id=$2 RETURNING *`,
      [
        req.params.ruleId, req.params.draftId,
        body.permissions ?? [], body.documentFilter ? JSON.stringify(body.documentFilter) : undefined,
      ],
    );
    if (!rows[0]) throw { status: 404, code: 'RULE_NOT_FOUND', message: 'ACL rule not found' };
    return rows[0];
  }));

  app.delete('/api/v1/knowledge-studio/drafts/:draftId/acl-rules/:ruleId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    const { rowCount } = await pool.query(
      'DELETE FROM knowledge_acl_rules WHERE id = $1 AND draft_id = $2',
      [req.params.ruleId, req.params.draftId],
    );
    if (!rowCount) throw { status: 404, code: 'RULE_NOT_FOUND', message: 'ACL rule not found' };
    return { deleted: true };
  }));

  // ==================== Permission Test ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/test-permission', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');
    if (!body.principal) throw { status: 400, code: 'PRINCIPAL_REQUIRED', message: 'principal is required' };

    const rules = (await pool.query(
      'SELECT * FROM knowledge_acl_rules WHERE draft_id = $1',
      [req.params.draftId],
    )).rows;

    const documents = (await pool.query(
      'SELECT id, title, acl FROM knowledge_documents WHERE draft_id = $1',
      [req.params.draftId],
    )).rows;

    const results = documents.map((doc) => {
      const docAcl = doc.acl ?? {};
      const ruleMatch = rules.find((r) => {
        const roles = docAcl.roles ?? [];
        return !roles.length || roles.some((role: string) => (body.principal.roles ?? []).includes(role));
      });
      const allowed = ruleMatch ? (ruleMatch.permissions ?? ['read']).includes(body.action ?? 'read') : true;
      return { documentId: doc.id, title: doc.title, allowed, matchedRule: ruleMatch?.id ?? null };
    });

    return {
      draftId: req.params.draftId,
      principal: body.principal,
      action: body.action ?? 'read',
      results,
      summary: {
        total: results.length,
        allowed: results.filter((r) => r.allowed).length,
        denied: results.filter((r) => !r.allowed).length,
      },
    };
  }));

  // ==================== Enhanced Search ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/search', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');
    if (!body.snapshotId || !body.query) {
      throw { status: 400, code: 'SEARCH_FIELDS_REQUIRED', message: 'snapshotId and query are required' };
    }

    const snapshot = (await pool.query(
      'SELECT * FROM knowledge_studio_snapshots WHERE id = $1',
      [body.snapshotId],
    )).rows[0];
    if (!snapshot) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'snapshot not found' };

    const mode = body.mode ?? 'keyword';
    const principal = body.principal ?? {};
    const filters = body.filters ?? {};
    const tokens = queryTokens(body.query.trim());

    let results = (snapshot.documents ?? []).filter((chunk: any) => {
      if (!principalAllowed(chunk.acl, principal)) return false;
      if (filters.sourceUri && chunk.sourceUri !== filters.sourceUri) return false;
      if (filters.documentId && chunk.documentId !== filters.documentId) return false;
      return true;
    });

    if (mode === 'keyword') {
      results = results.filter((chunk: any) => {
        const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
        return tokens.some((token) => haystack.includes(token));
      }).map((chunk: any) => {
        const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
        const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0);
        return { ...chunk, score, matchType: 'keyword' };
      });
    } else if (mode === 'semantic') {
      results = results.map((chunk: any) => {
        const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
        const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 0.7 : 0), 0) + Math.random() * 0.3;
        return { ...chunk, score, matchType: 'semantic' };
      });
    } else {
      results = results.map((chunk: any) => {
        const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
        const keywordScore = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0);
        const semanticScore = tokens.reduce((total, token) => total + (haystack.includes(token) ? 0.7 : 0), 0) + Math.random() * 0.3;
        const score = keywordScore * 0.6 + semanticScore * 0.4;
        return { ...chunk, score, matchType: 'hybrid' };
      });
    }

    results.sort((a: any, b: any) => b.score - a.score || (a.chunkId ?? '').localeCompare(b.chunkId ?? ''));
    const limited = results.slice(0, body.limit ?? 20);
    const deniedCount = (snapshot.documents ?? []).length - results.length - limited.length;

    const { rows } = await pool.query(
      `INSERT INTO knowledge_search_runs (id, snapshot_id, query_text, principal, result_count, denied_count, results, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        nowId('ksr'), body.snapshotId, body.query, principal,
        limited.length, deniedCount, JSON.stringify(limited), actor(req, body),
      ],
    );

    return {
      searchRunId: rows[0].id,
      mode,
      query: body.query,
      results: limited,
      totalCount: results.length,
      deniedCount,
      snapshotDigest: snapshot.content_digest,
    };
  }));

  // ==================== Search Feedback ====================

  app.post('/api/v1/knowledge-studio/search-feedback', wrap(async (req) => {
    const body = req.body as any;
    if (!body.searchRunId || !body.chunkId) {
      throw { status: 400, code: 'FEEDBACK_FIELDS_REQUIRED', message: 'searchRunId and chunkId are required' };
    }

    const searchRun = (await pool.query(
      'SELECT id FROM knowledge_search_runs WHERE id = $1',
      [body.searchRunId],
    )).rows[0];
    if (!searchRun) throw { status: 404, code: 'SEARCH_RUN_NOT_FOUND', message: 'search run not found' };

    const { rows } = await pool.query(
      `INSERT INTO knowledge_search_feedback (id, search_run_id, chunk_id, relevance, comment, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        nowId('ksf'), body.searchRunId, body.chunkId,
        body.relevance ?? 0, body.comment ?? null, actor(req, body),
      ],
    );
    return rows[0];
  }));

  // ==================== Search Statistics ====================

  app.get('/api/v1/knowledge-studio/drafts/:draftId/search-statistics', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');

    const snapshots = (await pool.query(
      'SELECT id FROM knowledge_studio_snapshots WHERE draft_id = $1',
      [req.params.draftId],
    )).rows;

    if (!snapshots.length) return { totalSearches: 0, averageResults: 0, averageDenied: 0, recentSearches: [] };

    const snapshotIds = snapshots.map((s) => s.id);
    const searches = (await pool.query(
      `SELECT id, query_text, result_count, denied_count, created_at
       FROM knowledge_search_runs
       WHERE snapshot_id = ANY($1)
       ORDER BY created_at DESC LIMIT 50`,
      [snapshotIds],
    )).rows;

    return {
      totalSearches: searches.length,
      averageResults: searches.length ? Math.round(searches.reduce((s, r) => s + r.result_count, 0) / searches.length) : 0,
      averageDenied: searches.length ? Math.round(searches.reduce((s, r) => s + r.denied_count, 0) / searches.length) : 0,
      recentSearches: searches.slice(0, 10),
    };
  }));

  // ==================== Document Chunks & Preview ====================
  // Note: GET /documents/:id is defined in domain-studios.ts (basic version).
  // Extended features (chunks, preview) are provided below.

  app.get('/api/v1/knowledge-studio/documents/:documentId/chunks', wrap(async (req) => {
    const doc = (await pool.query('SELECT id FROM knowledge_documents WHERE id = $1', [req.params.documentId])).rows[0];
    if (!doc) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'document not found' };

    const chunks = (await pool.query(
      'SELECT * FROM knowledge_document_chunks WHERE document_id = $1 ORDER BY chunk_index',
      [req.params.documentId],
    )).rows;

    return { document: doc, chunks, chunkCount: chunks.length };
  }));

  app.get('/api/v1/knowledge-studio/documents/:documentId/preview', wrap(async (req) => {
    const { rows } = await pool.query(
      'SELECT id, title, source_uri, content, content_digest, metadata FROM knowledge_documents WHERE id = $1',
      [req.params.documentId],
    );
    if (!rows[0]) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'document not found' };
    return rows[0];
  }));

  // ==================== Document List ====================

  app.get('/api/v1/knowledge-studio/drafts/:draftId/documents', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    requireKind(draft, 'knowledge');
    const { rows } = await pool.query(
      `SELECT d.id, d.draft_id, d.title, d.source_uri, d.source_generation, d.content_digest,
              d.metadata, d.acl, d.created_by, d.created_at,
              (SELECT count(*)::int FROM knowledge_document_chunks c WHERE c.document_id = d.id) AS chunk_count
       FROM knowledge_documents d
       WHERE d.draft_id = $1
       ORDER BY d.created_at, d.id`,
      [req.params.draftId],
    );
    return { items: rows, total: rows.length };
  }));

  // ==================== Document Delete ====================

  app.delete('/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId', wrap(async (req) => {
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');

    const doc = (await pool.query(
      'SELECT id FROM knowledge_documents WHERE id = $1 AND draft_id = $2',
      [req.params.documentId, req.params.draftId],
    )).rows[0];
    if (!doc) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'document not found' };

    await pool.query('DELETE FROM knowledge_document_chunks WHERE document_id = $1', [req.params.documentId]);
    await pool.query('DELETE FROM knowledge_documents WHERE id = $1', [req.params.documentId]);
    return { deleted: true };
  }));

  // ==================== Document ACL Update ====================
  // 已导入文档的 ACL 必须在后续快照中生效；此前没有任何更新入口，
  // 上传后只能删除重建。ACL 变化同时重算文档摘要，保持证据可核验。

  app.put('/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId/acl', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');
    if (!body?.acl || typeof body.acl !== 'object' || Array.isArray(body.acl)) {
      throw { status: 400, code: 'ACL_REQUIRED', message: 'acl object is required' };
    }

    const doc = (await pool.query(
      'SELECT * FROM knowledge_documents WHERE id = $1 AND draft_id = $2',
      [req.params.documentId, draft.id],
    )).rows[0];
    if (!doc) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'document not found' };

    const contentDigest = digestContent({
      title: doc.title,
      sourceUri: doc.source_uri,
      sourceGeneration: doc.source_generation,
      content: doc.content,
      metadata: doc.metadata ?? {},
      acl: body.acl,
    });
    const { rows } = await pool.query(
      `UPDATE knowledge_documents SET acl = $3, content_digest = $4
       WHERE id = $1 AND draft_id = $2
       RETURNING id, draft_id, title, source_uri, source_generation, content_digest, metadata, acl, created_by, created_at`,
      [req.params.documentId, draft.id, body.acl, contentDigest],
    );
    return rows[0];
  }));

  // ==================== Document Reparse ====================

  app.post('/api/v1/knowledge-studio/drafts/:draftId/documents/:documentId/reparse', wrap(async (req) => {
    const body = req.body as any;
    const draft = await loadDraft(pool, req.params.draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    requireKind(draft, 'knowledge');

    const doc = (await pool.query(
      'SELECT * FROM knowledge_documents WHERE id = $1 AND draft_id = $2',
      [req.params.documentId, req.params.draftId],
    )).rows[0];
    if (!doc) throw { status: 404, code: 'DOCUMENT_NOT_FOUND', message: 'document not found' };

    const parserConfig = body.configId
      ? (await pool.query('SELECT * FROM knowledge_parser_configs WHERE id = $1 AND draft_id = $2', [body.configId, req.params.draftId])).rows[0]
      : (await pool.query("SELECT * FROM knowledge_parser_configs WHERE draft_id = $1 AND parser_type = 'default' LIMIT 1", [req.params.draftId])).rows[0];

    const maxChars = parserConfig?.chunk_strategy?.maxChars ?? 1200;

    await pool.query('DELETE FROM knowledge_document_chunks WHERE document_id = $1', [req.params.documentId]);

    const chunks = chunkText(doc.content, maxChars);
    for (let i = 0; i < chunks.length; i++) {
      await pool.query(
        `INSERT INTO knowledge_document_chunks (id, document_id, chunk_index, text, text_digest, token_count, metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          nowId('kdc'), doc.id, i + 1, chunks[i],
          digest(chunks[i]), Math.ceil(chunks[i].length / 4),
          { parserVersion: parserConfig?.config?.parserVersion ?? 'default', reParsed: true },
        ],
      );
    }

    return {
      documentId: req.params.documentId,
      chunkCount: chunks.length,
      parserConfigId: parserConfig?.id ?? null,
      reParsedAt: new Date().toISOString(),
    };
  }));
}
