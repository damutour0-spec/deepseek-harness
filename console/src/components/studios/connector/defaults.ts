import type { Connector, ConnectorDatabaseConfig } from './types';

/**
 * Connector Studio 的默认草稿内容（由 ConnectorStudioPage 在新建草稿时写入 AssetDraft）。
 * 同时作为「Connector 实体不存在时自动创建」的默认连接配置来源。
 */
export function connectorInitial(assetId: string) {
  return {
    schema: {
      type: 'database',
      host: '',
      port: 5432,
      database: '',
      username: '',
      password: '',
      displayName: assetId.split('.').at(-1) ?? 'New Connector',
      owner: '',
      tags: [],
    },
    deps: [],
    acl: {},
    source: { studio: 'connector', studioValidationRequired: true },
  };
}

const CONNECTOR_TYPES = new Set(['mysql', 'postgresql', 'mssql', 'oracle', 'api', 'grpc']);

/** connectorInitial 使用通用 `database` 类型，Connector Studio 表单使用具体数据库类型。 */
export function normalizeConnectorType(value: unknown): string {
  const type = String(value ?? '').trim().toLowerCase();
  if (type === 'database') return 'postgresql';
  return CONNECTOR_TYPES.has(type) ? type : 'postgresql';
}

function readSchema(content: unknown): Record<string, unknown> | null {
  if (!content || typeof content !== 'object') return null;
  const schema = (content as { schema?: unknown }).schema;
  return schema && typeof schema === 'object' && !Array.isArray(schema)
    ? (schema as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * 由当前 AssetDraft 内容生成 POST /api/v1/connectors 的创建载荷。
 * 优先使用草稿 content.schema（即 connectorInitial 的默认配置），
 * 草稿缺失时回退到 connectorInitial(draftId)。
 */
export function connectorCreatePayload(input: {
  draftId: string;
  assetName?: string | null;
  content?: unknown;
}): Partial<Connector> {
  const schema = readSchema(input.content);
  const source = schema ?? connectorInitial(input.draftId).schema;
  const port = Number(source.port);
  const databaseConfig: ConnectorDatabaseConfig = {
    host: readString(source.host),
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 5432,
    database: readString(source.database),
    username: readString(source.username),
    ssl: false,
  };
  const displayName = readString(source.displayName).trim();
  const name = (input.assetName ?? '').trim() || (schema ? displayName : '') || input.draftId;

  return {
    name,
    type: normalizeConnectorType(source.type),
    endpoint: null,
    description: '',
    authType: 'none',
    databaseConfig,
    config: {},
    draftId: input.draftId,
  };
}
