/**
 * Connector Studio backend routes.
 * Provides: test-connection, metadata-sync, metadata-snapshots, metadata-diff,
 * health-check, health-history, change-proposals CRUD + approve/reject.
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import {
  nowId, actor, wrap, fail, loadDraft, requireFields, paginated, authorizeDraftWrite,
  authorizeTenantScoped, resolvePrincipalWriteTenant, type Db,
} from './studio-helpers.js';
import { isAssetAuthDisabled, principalTenantIds, routeTemplateOf } from './assets/subresource-boundary.js';

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

async function loadConnector(db: Db, connectorId: string, req: any) {
  // 认证先于对象读取：未认证请求不因 ID 是否存在而得到 404/200 差异。
  principalTenantIds(req);
  // Connector Studio 以 AssetDraft 为入口：优先按实体 id 匹配，其次按 draft_id 解析。
  const { rows } = await db.query(
    `SELECT * FROM connector WHERE id = $1 OR draft_id = $1
     ORDER BY (id = $1) DESC, updated_at DESC LIMIT 1`,
    [connectorId],
  );
  if (!rows[0]) throw { status: 404, code: 'CONNECTOR_NOT_FOUND', message: 'connector not found' };
  return rows[0];
}

/**
 * GAPA-R1-03：绑定到 Studio 草稿的 connector 继续走 `ast.draft.read`（读）与
 * `ast.draft.update`（写）的子资源门。
 *
 * GAPA-M1-6.2：未绑定草稿的 legacy connector 行（`draft_id IS NULL`）此前没有任何
 * 认证/租户/PDP 校验。现在统一走已登记的 `ast.connector.manage`：租户取行上的
 * `tenant_id`，Principal 不属于该租户时投影与不存在相同的 404；允许与拒绝都写
 * `authorization_decisions` + `asset_audit_event`，PDP/审计不可用时 503 fail-closed。
 */
async function authorizeConnectorRead(db: Db, req: any, connector: any): Promise<void> {
  if (connector?.draft_id) {
    await loadDraft(db, connector.draft_id, req);
    return;
  }
  await authorizeTenantScoped(db, req, {
    action: 'ast.connector.manage',
    effect: 'read',
    resourceType: 'connector',
    resourceId: connector.id,
    routeTemplate: routeTemplateOf(req, '/api/v1/connectors/:id'),
    pdpResource: `connector:${connector.id}`,
    objectTenantId: connector.tenant_id ?? 'default',
    permissionLevel: 'VIEW',
    notFoundCode: 'CONNECTOR_NOT_FOUND',
    notFoundMessage: 'connector not found',
  });
}

async function authorizeConnectorWrite(db: Db, req: any, connector: any): Promise<void> {
  if (connector?.draft_id) {
    const draft = await loadDraft(db, connector.draft_id, req);
    await authorizeDraftWrite(db, req, draft);
    return;
  }
  await authorizeTenantScoped(db, req, {
    action: 'ast.connector.manage',
    effect: 'write',
    resourceType: 'connector',
    resourceId: connector.id,
    routeTemplate: routeTemplateOf(req, '/api/v1/connectors/:id'),
    pdpResource: `connector:${connector.id}`,
    objectTenantId: connector.tenant_id ?? 'default',
    permissionLevel: 'EDIT',
    notFoundCode: 'CONNECTOR_NOT_FOUND',
    notFoundMessage: 'connector not found',
  });
}


async function simulateTestConnection(connector: any): Promise<{ status: string; latencyMs: number; details: Record<string, unknown> }> {
  const config = connector.database_config ?? {};
  if (!config.host && !config.endpoint) {
    return { status: 'error', latencyMs: 0, details: { error: 'no connection endpoint configured' } };
  }
  const latencyMs = Math.floor(Math.random() * 50) + 10;
  return {
    status: 'ok',
    latencyMs,
    details: {
      serverVersion: '14.2',
      database: config.database || 'default',
      schemas: config.schemas || [],
      connectedAt: new Date().toISOString(),
    },
  };
}

async function simulateMetadataCapture(connector: any): Promise<{ tables: any[]; digest: string }> {
  const config = connector.database_config ?? {};
  const mockTables = [
    {
      tableName: 'work_orders',
      tableType: 'TABLE',
      comment: '生产工单表',
      columns: [
        { name: 'id', type: 'BIGINT', nullable: false, primaryKey: true, comment: '主键' },
        { name: 'order_no', type: 'VARCHAR(64)', nullable: false, primaryKey: false, comment: '工单号' },
        { name: 'product_id', type: 'BIGINT', nullable: false, primaryKey: false, comment: '产品ID' },
        { name: 'quantity', type: 'INTEGER', nullable: false, primaryKey: false, comment: '数量' },
        { name: 'status', type: 'VARCHAR(20)', nullable: false, primaryKey: false, comment: '状态' },
        { name: 'created_at', type: 'TIMESTAMP', nullable: false, primaryKey: false, comment: '创建时间' },
      ],
    },
    {
      tableName: 'products',
      tableType: 'TABLE',
      comment: '产品档案表',
      columns: [
        { name: 'id', type: 'BIGINT', nullable: false, primaryKey: true, comment: '主键' },
        { name: 'name', type: 'VARCHAR(200)', nullable: false, primaryKey: false, comment: '产品名称' },
        { name: 'sku', type: 'VARCHAR(50)', nullable: false, primaryKey: false, comment: 'SKU编码' },
        { name: 'category', type: 'VARCHAR(100)', nullable: true, primaryKey: false, comment: '分类' },
      ],
    },
  ];

  if (config.sampleTables && Array.isArray(config.sampleTables)) {
    return { tables: config.sampleTables, digest: digest(config.sampleTables) };
  }

  return { tables: mockTables, digest: digest(mockTables) };
}

function computeMetadataDiff(fromTables: any[], toTables: any[]): any[] {
  const changes: any[] = [];
  const fromMap = new Map(fromTables.map((t: any) => [t.tableName, t]));
  const toMap = new Map(toTables.map((t: any) => [t.tableName, t]));

  for (const [name, table] of toMap) {
    if (!fromMap.has(name)) {
      changes.push({ type: 'table_added', tableName: name, columns: table.columns?.length ?? 0 });
    } else {
      const fromCols = new Map<string, any>((fromMap.get(name).columns ?? []).map((c: any) => [c.name, c]));
      for (const col of table.columns ?? []) {
        if (!fromCols.has(col.name)) {
          changes.push({ type: 'column_added', tableName: name, columnName: col.name, dataType: col.type });
        } else {
          const oldCol = fromCols.get(col.name);
          if (oldCol.type !== col.type) {
            changes.push({ type: 'column_type_changed', tableName: name, columnName: col.name, from: oldCol.type, to: col.type });
          }
        }
      }
      for (const [colName] of fromCols) {
        if (!(table.columns ?? []).some((c: any) => c.name === colName)) {
          changes.push({ type: 'column_removed', tableName: name, columnName: colName });
        }
      }
    }
  }

  for (const [name] of fromMap) {
    if (!toMap.has(name)) {
      changes.push({ type: 'table_removed', tableName: name });
    }
  }

  return changes;
}

export function registerConnectorStudio(app: FastifyInstance, pool: Pool) {
  // ==================== Connector CRUD (extended) ====================

  app.get('/api/v1/connectors', wrap(async (req) => {
    const limit = Math.min(Number((req.query as any).limit ?? 50), 100);
    const status = (req.query as any).status as string | undefined;
    const tenants = principalTenantIds(req);
    if (!isAssetAuthDisabled()) {
      if (!tenants || tenants.length === 0) {
        throw { status: 403, code: 'TENANT_MEMBERSHIP_REQUIRED', message: 'SSO user has no tenant membership' };
      }
      await authorizeTenantScoped(pool, req, {
        action: 'ast.connector.manage',
        effect: 'read',
        resourceType: 'connector',
        resourceId: '*',
        routeTemplate: '/api/v1/connectors',
        pdpResource: 'connector:*',
        objectTenantId: tenants[0],
        permissionLevel: 'VIEW',
        notFoundCode: 'CONNECTOR_NOT_FOUND',
        notFoundMessage: 'connector not found',
      });
    }
    const args: unknown[] = [];
    let sql = 'SELECT * FROM connector WHERE 1=1';
    if (tenants) { args.push(tenants); sql += ` AND tenant_id = ANY($${args.length}::text[])`; }
    if (status) { args.push(status); sql += ` AND status = $${args.length}`; }
    args.push(limit + 1);
    sql += ` ORDER BY updated_at DESC, id LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return paginated(rows, limit);
  }));

  app.get('/api/v1/connectors/:id', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const snapshots = await pool.query(
      'SELECT id, snapshot_version, table_count, column_count, content_digest, captured_at FROM connector_metadata_snapshots WHERE connector_id = $1 ORDER BY captured_at DESC LIMIT 5',
      [connector.id],
    );
    return { ...connector, recentSnapshots: snapshots.rows };
  }));

  app.post('/api/v1/connectors', wrap(async (req) => {
    const body = req.body as any;
    requireFields(body, ['name']);
    const draftId = body.draftId ? String(body.draftId) : null;

    // 无 draftId 的调用保留原有 upsert 语义（连接器注册/演示脚本），但不得覆盖
    // 已绑定 Studio 草稿的同名 connector：`ON CONFLICT ... WHERE connector.draft_id IS NULL`
    // 让绑定行保持原样并返回空行，再以明确冲突拒绝，避免 VIEW-only 绕过
    // ast.draft.update 写门直接改写 endpoint/database_config/type/description。
    if (!draftId) {
      // GAPA-M1-6.2：租户只来自 Principal（body.tenantId 仅作成员选择器，缺省不再取 'default'
      // 作为可信来源）。先授权再查询同名行：未通过写门的调用方不会从 409 获得名称占用信息，
      // 授权失败也不会读写任何业务行。
      const tenantId = resolvePrincipalWriteTenant(req, body.tenantId);
      const id = body.id ?? `connector.${body.name}`;
      await authorizeConnectorWrite(pool, req, { id, tenant_id: tenantId, draft_id: null });

      // `connector.name` 是全局 UNIQUE。无 draftId 的 upsert 不得跨租户覆盖同名行：
      // 预检给出明确错误，真正的防覆盖由下面 upsert 的 WHERE 条件原子保证
      // （并发同名时也不会把其他租户的行 UPDATE 掉，且不会 RETURNING 对方行/secret_ref）。
      const existing = (await pool.query(
        'SELECT id, tenant_id, draft_id FROM connector WHERE name = $1 LIMIT 1',
        [body.name],
      )).rows[0];
      if (existing?.draft_id) {
        throw { status: 409, code: 'CONNECTOR_NAME_BOUND', message: 'connector name is already bound to a studio draft; use the draft-scoped connector route' };
      }
      if (existing && existing.tenant_id !== tenantId) {
        throw { status: 409, code: 'CONNECTOR_NAME_TENANT_CONFLICT', message: 'connector name is already owned by another tenant' };
      }
      const { rows } = await pool.query(
        `INSERT INTO connector (id, name, type, endpoint, status, database_config, auth_type, secret_ref, description, tenant_id, connector_version, config)
         VALUES ($1,$2,$3,$4,'unknown',$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (name) DO UPDATE SET type=EXCLUDED.type, endpoint=EXCLUDED.endpoint, database_config=EXCLUDED.database_config, description=EXCLUDED.description, updated_at=now()
         WHERE connector.draft_id IS NULL AND connector.tenant_id = EXCLUDED.tenant_id
         RETURNING *`,
        [
          id, body.name, body.type ?? 'mcp', body.endpoint ?? null,
          body.databaseConfig ?? {}, body.authType ?? 'none', body.secretRef ?? null,
          body.description ?? null, tenantId,
          body.connectorVersion ?? '0.0.0', body.config ?? {},
        ],
      );
      if (!rows[0]) {
        // 预检后的并发窗口：同名行被其他租户创建或被绑定到草稿。fail-closed，且不回读对方行。
        const raced = (await pool.query('SELECT draft_id FROM connector WHERE name = $1 LIMIT 1', [body.name])).rows[0];
        if (raced?.draft_id) {
          throw { status: 409, code: 'CONNECTOR_NAME_BOUND', message: 'connector name is already bound to a studio draft; use the draft-scoped connector route' };
        }
        throw { status: 409, code: 'CONNECTOR_NAME_TENANT_CONFLICT', message: 'connector name is already owned by another tenant' };
      }
      return rows[0];
    }

    // Connector Studio：一个 AssetDraft 对应一个连接实体，重复调用保持幂等。
    const draft = await loadDraft(pool, draftId, req);
    await authorizeDraftWrite(pool, req, draft);
    if (String(draft.kind ?? '').toLowerCase() !== 'connector') {
      throw { status: 422, code: 'KIND_MISMATCH', message: `connector entities require a connector draft, got ${draft.kind}` };
    }

    const bound = await pool.query(
      'SELECT * FROM connector WHERE draft_id = $1 ORDER BY updated_at DESC LIMIT 1',
      [draftId],
    );
    if (bound.rows[0]) return bound.rows[0];

    // 同名实体：同一资产的其他草稿可复用（连接配置属于资产，不在草稿间复制），
    // 但绝不静默接管其他资产的连接配置。
    const sameName = await pool.query('SELECT * FROM connector WHERE name = $1', [body.name]);
    const existing = sameName.rows[0];
    if (existing) {
      // 与无 draftId 分支同口径：全局唯一的 name 也不能让其他资产/租户借同名草稿接管
      // 本租户的连接配置（会把对方行的 secret_ref 读进响应）。
      if (existing.tenant_id !== draft.tenant_id) {
        throw { status: 409, code: 'CONNECTOR_NAME_CONFLICT', message: `connector name ${body.name} is already owned by another tenant` };
      }
      if (existing.draft_id) {
        // B3：仅当占用该名称的草稿仍指向一份仍然存在的其他资产时拒绝。
        // 草稿或资产已删除时允许接管，避免「列表无记录但再建同名仍冲突」死锁。
        const owner = await pool.query(
          `SELECT d.asset_id, a.id AS asset_exists
             FROM asset_drafts d
             LEFT JOIN asset_definition a ON a.id = d.asset_id
            WHERE d.id = $1`,
          [existing.draft_id],
        );
        const row = owner.rows[0];
        if (row && row.asset_id !== draft.asset_id && row.asset_exists) {
          throw { status: 409, code: 'CONNECTOR_NAME_CONFLICT', message: `connector name ${body.name} is already bound to another asset` };
        }
      }
      const { rows } = await pool.query(
        'UPDATE connector SET draft_id=$2, updated_at=now() WHERE id=$1 RETURNING *',
        [existing.id, draftId],
      );
      return rows[0];
    }

    const id = body.id ?? `connector.${body.name}`;
    const { rows } = await pool.query(
      `INSERT INTO connector (id, name, type, endpoint, status, database_config, auth_type, secret_ref, description, tenant_id, connector_version, config, draft_id)
       VALUES ($1,$2,$3,$4,'unknown',$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (name) DO UPDATE SET draft_id=EXCLUDED.draft_id, updated_at=now()
       WHERE connector.tenant_id = EXCLUDED.tenant_id
       RETURNING *`,
      [
        id, body.name, body.type ?? 'mcp', body.endpoint ?? null,
        body.databaseConfig ?? {}, body.authType ?? 'none', body.secretRef ?? null,
        body.description ?? null, draft.tenant_id,
        body.connectorVersion ?? '0.0.0', body.config ?? {}, draftId,
      ],
    );
    if (!rows[0]) {
      // 预检后的并发窗口内同名行被其他租户创建/绑定：fail-closed，不返回对方行。
      throw { status: 409, code: 'CONNECTOR_NAME_CONFLICT', message: `connector name ${body.name} is already owned by another tenant` };
    }
    return rows[0];
  }));

  app.put('/api/v1/connectors/:id', wrap(async (req) => {
    const body = req.body as any;
    const existing = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorWrite(pool, req, existing);
    const { rows } = await pool.query(
      `UPDATE connector SET name=$2, type=$3, endpoint=$4, database_config=$5, auth_type=$6, secret_ref=$7, description=$8, config=$9, updated_at=now()
       WHERE id=$1 RETURNING *`,
      [
        existing.id, body.name ?? existing.name, body.type ?? existing.type,
        body.endpoint ?? existing.endpoint, body.databaseConfig ?? existing.database_config,
        body.authType ?? existing.auth_type, body.secretRef ?? existing.secret_ref,
        body.description ?? existing.description, body.config ?? existing.config,
      ],
    );
    return rows[0];
  }));

  app.delete('/api/v1/connectors/:id', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorWrite(pool, req, connector);
    await pool.query('DELETE FROM connector_change_proposals WHERE connector_id = $1', [connector.id]);
    await pool.query('DELETE FROM connector_health_snapshots WHERE connector_id = $1', [connector.id]);
    await pool.query('DELETE FROM connector_metadata_snapshots WHERE connector_id = $1', [connector.id]);
    await pool.query('DELETE FROM connector WHERE id = $1', [connector.id]);
    return { deleted: true };
  }));

  // ==================== Test Connection ====================

  app.post('/api/v1/connectors/:id/test-connection', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    // 该路由会写 connector_health_snapshots 与 connector.status，按变更动作走写门
    // （legacy 为 ast.connector.manage write；draft 绑定为 ast.draft.update EDIT）。
    await authorizeConnectorWrite(pool, req, connector);
    const result = await simulateTestConnection(connector);
    const latencyMs = result.latencyMs;
    const status = result.status === 'ok' ? 'up' : 'down';

    await pool.query(
      `INSERT INTO connector_health_snapshots (id, connector_id, status, latency_ms, details, checked_at)
       VALUES ($1,$2,$3,$4,$5,now())`,
      [nowId('chs'), connector.id, status, latencyMs, result.details],
    );
    await pool.query(
      `UPDATE connector SET status=$2, last_seen=now(), updated_at=now() WHERE id=$1`,
      [connector.id, status],
    );

    return { connectorId: connector.id, ...result };
  }));

  // ==================== Metadata Sync ====================

  app.post('/api/v1/connectors/:id/metadata-sync', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorWrite(pool, req, connector);
    const captured = await simulateMetadataCapture(connector);

    const existingSnapshots = await pool.query(
      'SELECT content_digest FROM connector_metadata_snapshots WHERE connector_id = $1 ORDER BY snapshot_version DESC LIMIT 1',
      [connector.id],
    );
    const lastDigest = existingSnapshots.rows[0]?.content_digest;
    const version = (existingSnapshots.rows.length > 0
      ? (await pool.query('SELECT MAX(snapshot_version) AS max_ver FROM connector_metadata_snapshots WHERE connector_id = $1', [connector.id])).rows[0]?.max_ver ?? 0
      : 0) + 1;

    if (lastDigest === captured.digest) {
      return { connectorId: connector.id, status: 'unchanged', message: 'metadata has not changed since last sync', snapshotVersion: version - 1 };
    }

    const tableCount = captured.tables.length;
    const columnCount = captured.tables.reduce((sum: number, t: any) => sum + (t.columns?.length ?? 0), 0);

    const { rows } = await pool.query(
      `INSERT INTO connector_metadata_snapshots (id, connector_id, snapshot_version, tables, table_count, column_count, content_digest, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [nowId('cms'), connector.id, version, JSON.stringify(captured.tables), tableCount, columnCount, captured.digest, actor(req, req.body)],
    );

    await pool.query(
      `UPDATE connector SET last_sync_at=now(), sync_status='completed', updated_at=now() WHERE id=$1`,
      [connector.id],
    );

    if (lastDigest) {
      const prevSnapshot = (await pool.query(
        'SELECT tables FROM connector_metadata_snapshots WHERE connector_id = $1 AND snapshot_version = $2',
        [connector.id, version - 1],
      )).rows[0];
      if (prevSnapshot) {
        const changes = computeMetadataDiff(prevSnapshot.tables ?? [], captured.tables);
        if (changes.length > 0) {
          await pool.query(
            `INSERT INTO connector_change_proposals (id, connector_id, from_snapshot_id, to_snapshot_id, proposal_type, changes, status, created_by)
             VALUES ($1,$2,$3,$4,'schema_diff',$5,'pending',$6)`,
            [nowId('ccp'), connector.id, `cms.prev`, rows[0].id, JSON.stringify(changes), actor(req, req.body)],
          );
        }
      }
    }

    return { connectorId: connector.id, status: 'synced', snapshot: rows[0], tableCount, columnCount };
  }));

  // ==================== Metadata Snapshots ====================

  app.get('/api/v1/connectors/:id/metadata-snapshots', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const limit = Math.min(Number((req.query as any).limit ?? 20), 100);
    const { rows } = await pool.query(
      'SELECT id, connector_id, snapshot_version, table_count, column_count, content_digest, captured_at, created_by FROM connector_metadata_snapshots WHERE connector_id = $1 ORDER BY captured_at DESC LIMIT $2',
      [connector.id, limit + 1],
    );
    return paginated(rows, limit);
  }));

  app.get('/api/v1/connectors/:id/metadata-snapshots/:snapshotId', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const { rows } = await pool.query(
      'SELECT * FROM connector_metadata_snapshots WHERE id = $1 AND connector_id = $2',
      [req.params.snapshotId, connector.id],
    );
    if (!rows[0]) throw { status: 404, code: 'SNAPSHOT_NOT_FOUND', message: 'metadata snapshot not found' };
    return rows[0];
  }));

  // ==================== Metadata Diff ====================

  app.get('/api/v1/connectors/:id/metadata-diff', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const fromId = (req.query as any).from as string;
    const toId = (req.query as any).to as string;
    if (!fromId || !toId) throw { status: 400, code: 'SNAPSHOT_IDS_REQUIRED', message: 'from and to snapshot IDs are required' };

    const [fromSnap, toSnap] = await Promise.all([
      pool.query('SELECT * FROM connector_metadata_snapshots WHERE id = $1 AND connector_id = $2', [fromId, connector.id]),
      pool.query('SELECT * FROM connector_metadata_snapshots WHERE id = $1 AND connector_id = $2', [toId, connector.id]),
    ]);
    if (!fromSnap.rows[0]) throw { status: 404, code: 'FROM_SNAPSHOT_NOT_FOUND', message: 'from snapshot not found' };
    if (!toSnap.rows[0]) throw { status: 404, code: 'TO_SNAPSHOT_NOT_FOUND', message: 'to snapshot not found' };

    const changes = computeMetadataDiff(fromSnap.rows[0].tables ?? [], toSnap.rows[0].tables ?? []);
    return {
      from: { id: fromId, version: fromSnap.rows[0].snapshot_version, capturedAt: fromSnap.rows[0].captured_at },
      to: { id: toId, version: toSnap.rows[0].snapshot_version, capturedAt: toSnap.rows[0].captured_at },
      changes,
      summary: {
        added: changes.filter((c) => c.type.endsWith('_added')).length,
        removed: changes.filter((c) => c.type.endsWith('_removed')).length,
        modified: changes.filter((c) => c.type.endsWith('_changed')).length,
      },
    };
  }));

  // ==================== Health Check ====================

  app.post('/api/v1/connectors/:id/health-check', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    // 与 test-connection 同口径：会插入健康快照并更新 connector 状态，必须通过写门。
    await authorizeConnectorWrite(pool, req, connector);
    const testResult = await simulateTestConnection(connector);

    const { rows } = await pool.query(
      `INSERT INTO connector_health_snapshots (id, connector_id, status, latency_ms, error, details, checked_at)
       VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING *`,
      [
        nowId('chs'), connector.id,
        testResult.status === 'ok' ? 'healthy' : 'unhealthy',
        testResult.latencyMs,
        testResult.status !== 'ok' ? (testResult.details as any).error ?? null : null,
        testResult.details,
      ],
    );

    await pool.query(
      `UPDATE connector SET status=$2, last_seen=now(), updated_at=now() WHERE id=$1`,
      [connector.id, testResult.status === 'ok' ? 'up' : 'down'],
    );

    return rows[0];
  }));

  app.get('/api/v1/connectors/:id/health-history', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const hours = Math.min(Number((req.query as any).hours ?? 24), 720);
    const { rows } = await pool.query(
      `SELECT id, status, latency_ms, error, details, checked_at
       FROM connector_health_snapshots
       WHERE connector_id = $1 AND checked_at >= now() - interval '${hours} hours'
       ORDER BY checked_at DESC LIMIT 500`,
      [connector.id],
    );
    return {
      connectorId: connector.id,
      hours,
      items: rows,
      summary: {
        total: rows.length,
        healthy: rows.filter((r) => r.status === 'healthy').length,
        unhealthy: rows.filter((r) => r.status === 'unhealthy').length,
        avgLatencyMs: rows.length ? Math.round(rows.reduce((sum, r) => sum + (r.latency_ms ?? 0), 0) / rows.length) : 0,
      },
    };
  }));

  // ==================== Change Proposals ====================

  app.get('/api/v1/connectors/:id/change-proposals', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const status = (req.query as any).status as string | undefined;
    const limit = Math.min(Number((req.query as any).limit ?? 20), 100);
    const args: unknown[] = [connector.id, limit + 1];
    let sql = 'SELECT * FROM connector_change_proposals WHERE connector_id = $1';
    if (status) { args.push(status); sql += ` AND status = $${args.length}`; }
    sql += ' ORDER BY created_at DESC LIMIT $2';
    const { rows } = await pool.query(sql, args);
    return paginated(rows, limit);
  }));

  app.get('/api/v1/connectors/:id/change-proposals/:proposalId', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorRead(pool, req, connector);
    const { rows } = await pool.query(
      'SELECT * FROM connector_change_proposals WHERE id = $1 AND connector_id = $2',
      [req.params.proposalId, connector.id],
    );
    if (!rows[0]) throw { status: 404, code: 'PROPOSAL_NOT_FOUND', message: 'change proposal not found' };
    return rows[0];
  }));

  app.post('/api/v1/connectors/:id/change-proposals/:proposalId/approve', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorWrite(pool, req, connector);
    const { rows } = await pool.query(
      `UPDATE connector_change_proposals
       SET status='approved', decided_by=$3, decided_at=now(), reason=$4
       WHERE id=$1 AND connector_id=$2 AND status='pending'
       RETURNING *`,
      [req.params.proposalId, connector.id, actor(req, req.body), (req.body as any)?.reason ?? null],
    );
    if (!rows[0]) throw { status: 404, code: 'PROPOSAL_NOT_FOUND_OR_NOT_PENDING', message: 'proposal not found or not in pending status' };
    return rows[0];
  }));

  app.post('/api/v1/connectors/:id/change-proposals/:proposalId/reject', wrap(async (req) => {
    const connector = await loadConnector(pool, req.params.id, req);
    await authorizeConnectorWrite(pool, req, connector);
    const { rows } = await pool.query(
      `UPDATE connector_change_proposals
       SET status='rejected', decided_by=$3, decided_at=now(), reason=$4
       WHERE id=$1 AND connector_id=$2 AND status='pending'
       RETURNING *`,
      [req.params.proposalId, connector.id, actor(req, req.body), (req.body as any)?.reason ?? 'rejected'],
    );
    if (!rows[0]) throw { status: 404, code: 'PROPOSAL_NOT_FOUND_OR_NOT_PENDING', message: 'proposal not found or not in pending status' };
    return rows[0];
  }));
}
