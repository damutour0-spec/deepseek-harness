import { describe, it, expect } from 'vitest';
import { connectorInitial, connectorCreatePayload, normalizeConnectorType } from '../defaults';
import { normalizeConnector } from '../connectorApi';

describe('connectorInitial', () => {
  it('keeps the Connector Studio draft defaults', () => {
    const content = connectorInitial('connector.erp.database');
    expect(content.schema.displayName).toBe('database');
    expect(content.schema.port).toBe(5432);
    expect(content.deps).toEqual([]);
    expect(content.source).toEqual({ studio: 'connector', studioValidationRequired: true });
  });
});

describe('connectorCreatePayload', () => {
  it('builds the POST body from connectorInitial draft content', () => {
    const payload = connectorCreatePayload({
      draftId: 'draft.1794983043935',
      assetName: 'ERP数据库',
      content: connectorInitial('connector.erp'),
    });

    expect(payload).toEqual({
      name: 'ERP数据库',
      type: 'postgresql',
      endpoint: null,
      description: '',
      authType: 'none',
      databaseConfig: { host: '', port: 5432, database: '', username: '', ssl: false },
      config: {},
      draftId: 'draft.1794983043935',
    });
  });

  it('carries edited connection values from the draft and keeps a valid port', () => {
    const content = connectorInitial('connector.erp');
    content.schema.type = 'mysql';
    content.schema.host = '10.20.30.40';
    content.schema.port = 3306;
    content.schema.database = 'mes_production';
    content.schema.username = 'reader';

    const payload = connectorCreatePayload({ draftId: 'draft.1', assetName: 'ERP', content });

    expect(payload.type).toBe('mysql');
    expect(payload.databaseConfig).toEqual({
      host: '10.20.30.40',
      port: 3306,
      database: 'mes_production',
      username: 'reader',
      ssl: false,
    });
  });

  it('falls back to connectorInitial when the draft content is missing', () => {
    const payload = connectorCreatePayload({ draftId: 'draft.2', content: null });
    expect(payload.name).toBe('draft.2');
    expect(payload.type).toBe('postgresql');
    expect(payload.databaseConfig?.port).toBe(5432);
  });

  it('maps the generic database type to postgresql and rejects unknown types', () => {
    expect(normalizeConnectorType('database')).toBe('postgresql');
    expect(normalizeConnectorType('PostgreSQL')).toBe('postgresql');
    expect(normalizeConnectorType('unknown')).toBe('postgresql');
  });
});

describe('normalizeConnector', () => {
  it('maps governance snake_case rows to the Connector camelCase view model', () => {
    const connector = normalizeConnector({
      id: 'connector.ERP数据库',
      name: 'ERP数据库',
      type: 'postgresql',
      endpoint: '10.0.0.8:5432',
      status: 'unknown',
      database_config: { host: '10.0.0.8', port: 5432, database: 'mes', username: 'reader', ssl: false },
      auth_type: 'none',
      secret_ref: null,
      description: 'ERP 主库',
      tenant_id: 'default',
      connector_version: '0.0.0',
      config: {},
      last_sync_at: null,
      sync_status: 'never',
      draft_id: 'draft.1794983043935',
      created_by: 'dev',
      created_at: '2026-11-18T06:24:03.935Z',
      updated_at: '2026-11-18T06:24:03.935Z',
    });

    expect(connector.databaseConfig?.host).toBe('10.0.0.8');
    expect(connector.databaseConfig?.port).toBe(5432);
    expect(connector.authType).toBe('none');
    expect(connector.draftId).toBe('draft.1794983043935');
    expect(connector.description).toBe('ERP 主库');
    expect(connector.updatedAt).toBe('2026-11-18T06:24:03.935Z');
  });

  it('keeps camelCase fixtures working (tests and future API shape)', () => {
    const connector = normalizeConnector({
      id: 'c.1',
      name: 'fixture',
      type: 'postgresql',
      databaseConfig: { host: 'localhost', port: 5432, database: 'dev' },
      authType: 'token',
    });
    expect(connector.databaseConfig?.host).toBe('localhost');
    expect(connector.authType).toBe('token');
  });
});
