/**
 * EAAGP-PHASE2-P1 / P1-2：Tool / MCP Server 资产生命周期接线（复用既有 Asset V2 路由）。
 *
 * 背景：
 *   P1-2 的允许目录不包含 `asset-production.ts`（他人未提交改动，O-03），因此**不重写** freeze，
 *   也不新增第二套资产体系。preHandler 把既有 `POST /api/v1/assets/:id/versions`
 *   接成 P1 语义：
 *     1) preHandler：当 body.schema 声明 `eaagp.tool/v2` 或 `eaagp.mcp-server/v1` 时，先跑契约校验；
 *        失败直接以域内码拒绝，既有 freeze 不会被调用（不产生半成品版本）。
 *     2) 受保护列在冻结 INSERT 写入：`protectedColumnsForToolSchema` 把 `asset_type_code`、
 *        `type_schema_version`、`compiled_digest` 交给 `freezeAssetVersion`。`lifecycle_state=FROZEN`
 *        也在同一条 INSERT。响应钩子不再调用 stampToolAssetMetadata 补写这些列。
 *
 * 不拦截 `POST /api/v1/assets/:id/drafts/:draftId/freeze`（该路径在 asset-production.ts）。不含 REVOKE。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  MCP_SERVER_SCHEMA_VERSION,
  TOOL_SCHEMA_VERSION,
  validateMcpServerV1Content,
  validateToolV2Content,
} from './tool-contract.js';

const FREEZE_PATH = /^\/api\/v1\/assets\/([^/]+)\/versions$/;

function freezeTarget(req: any): { assetId: string; body: any } | null {
  if (req.method !== 'POST') return null;
  const path = String(req.url ?? '').split('?')[0];
  const match = FREEZE_PATH.exec(path);
  if (!match) return null;
  return { assetId: decodeURIComponent(match[1]), body: req.body ?? {} };
}

/** 供测试/服务直接调用的校验入口（与 preHandler 同语义）。 */
export async function validateToolAssetFreezePayload(
  pool: any,
  input: { assetId: string; versionLabel?: string | null; content: unknown },
): Promise<{ kind: 'tool' | 'mcp-server'; contractDigest: string; normalized: Record<string, any> }> {
  const content = input.content;
  const schemaVersion = (content as any)?.schemaVersion;
  if (schemaVersion === TOOL_SCHEMA_VERSION) {
    const normalized = await validateToolV2Content(pool, {
      assetId: input.assetId,
      content,
      versionLabel: input.versionLabel ?? null,
    });
    return { kind: 'tool', contractDigest: normalized.contractDigest, normalized: normalized.content };
  }
  if (schemaVersion === MCP_SERVER_SCHEMA_VERSION) {
    const normalized = validateMcpServerV1Content(content);
    return { kind: 'mcp-server', contractDigest: digestContent(normalized), normalized };
  }
  throw { status: 422, code: 'ASSET_TYPE_CONTENT_INVALID', message: 'freeze content is not a P1 tool/mcp-server schema version' };
}

/**
 * Tool / MCP Server 冻结 INSERT 要带上的受保护列。
 * `compiled_digest` 是整个契约 JSON 的 digest。不是这两类 schema 时返回 null，调用方保持原信封写入。
 * 响应钩子不再调用 stampToolAssetMetadata 写这些列。
 */
export function protectedColumnsForToolSchema(schema: unknown): {
  compiledDigest: string;
  assetTypeCode: 'tool' | 'mcp-server';
  typeSchemaVersion: string;
  lifecycleState: 'FROZEN';
} | null {
  if (!schema || typeof schema !== 'object') return null;
  const schemaVersion = (schema as { schemaVersion?: unknown }).schemaVersion;
  if (schemaVersion !== TOOL_SCHEMA_VERSION && schemaVersion !== MCP_SERVER_SCHEMA_VERSION) return null;
  return {
    compiledDigest: digestContent(schema),
    assetTypeCode: schemaVersion === TOOL_SCHEMA_VERSION ? 'tool' : 'mcp-server',
    typeSchemaVersion: schemaVersion,
    lifecycleState: 'FROZEN',
  };
}

export function installToolAssetLifecycleGuards(app: FastifyInstance, pool: Pool): void {
  app.addHook('preHandler', async (req: any, reply: any) => {
    const target = freezeTarget(req);
    if (!target) return;
    const content = target.body?.schema;
    const schemaVersion = content?.schemaVersion;
    if (schemaVersion !== TOOL_SCHEMA_VERSION && schemaVersion !== MCP_SERVER_SCHEMA_VERSION) return;
    const definition = (await pool.query('SELECT id FROM asset_definition WHERE id=$1', [target.assetId])).rows[0];
    // 不存在时交给既有路由返回 ASSET_NOT_FOUND，不在这里改写状态码语义。
    if (!definition) return;
    try {
      await validateToolAssetFreezePayload(pool, {
        assetId: target.assetId,
        versionLabel: typeof target.body?.version === 'string' ? target.body.version : null,
        content,
      });
    } catch (error: any) {
      const status = Number(error?.status ?? 422);
      return reply.code(Number.isFinite(status) ? status : 422).send({
        error: {
          code: error?.code ?? 'ASSET_TYPE_CONTENT_INVALID',
          message: error?.message ?? 'tool asset content is invalid',
          ...(error?.details ? { details: error.details } : {}),
        },
      });
    }
  });
}
