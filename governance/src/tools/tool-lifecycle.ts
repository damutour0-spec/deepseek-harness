/**
 * EAAGP-PHASE2-P1 / P1-2：Tool / MCP Server 资产生命周期接线（复用既有 Asset V2 路由）。
 *
 * 背景：
 *   P1-2 的允许目录不包含 `asset-production.ts`（他人未提交改动，O-03），因此**不重写** freeze，
 *   也不新增第二套资产体系。这里用两个 Fastify 钩子把既有 `POST /api/v1/assets/:id/versions`
 *   接成 P1 语义：
 *     1) preHandler：当 body.schema 声明 `eaagp.tool/v2` 或 `eaagp.mcp-server/v1` 时，先跑契约校验；
 *        失败直接以域内码拒绝，既有 freeze 不会被调用（不产生半成品版本）。
 *     2) onSend（2xx）：补齐 `asset_type_code` / `type_schema_version` / `lifecycle_state=FROZEN`
 *        与 Tool 契约内容 digest（`compiled_digest`），供后续 provider 引用、组包与运行时读取。
 *
 * 偏差（已登记 docs/contracts/phase2-p1-tool-implementation-notes.md）：
 *   - 观察器在响应阶段更新类型投影，不是与 freeze 同事务（与 P0-2 lifecycle observer 同口径）；
 *   - 不拦截 `POST /api/v1/assets/:id/drafts/:draftId/freeze`（该路径在 asset-production.ts，本卡禁止修改）。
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

function parsePayload(payload: unknown): any | null {
  if (payload === null || payload === undefined) return null;
  if (typeof payload === 'object' && !Buffer.isBuffer(payload)) return payload;
  const text = Buffer.isBuffer(payload) ? payload.toString('utf8') : String(payload);
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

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
 * 在既有 freeze 成功后补齐类型投影（幂等；只写 NULL/未设置值，不覆盖历史更强的状态）。
 * `compiled_digest` 承载 Tool 契约内容 digest（`digestContent(整个 eaagp.tool/v2 JSON)`）。
 */
export async function stampToolAssetMetadata(
  pool: any,
  input: { assetId: string; versionLabel: string; schemaVersion: string },
): Promise<void> {
  const versionId = `${input.assetId}@${input.versionLabel}`;
  const kind = input.schemaVersion === TOOL_SCHEMA_VERSION ? 'tool' : 'mcp-server';
  const content = (await pool.query('SELECT schema FROM asset_version WHERE id=$1', [versionId])).rows[0]?.schema;
  const contractDigest = content && typeof content === 'object' ? digestContent(content) : null;
  await pool.query(
    `UPDATE asset_version
        SET asset_type_code = $2,
            type_schema_version = $3,
            lifecycle_state = COALESCE(lifecycle_state, 'FROZEN'),
            lifecycle_state_at = COALESCE(lifecycle_state_at, now()),
            compiled_digest = COALESCE(compiled_digest, $4)
      WHERE id = $1`,
    [versionId, kind, input.schemaVersion, contractDigest],
  );
  await pool.query(
    'UPDATE asset_definition SET asset_type_code = $2 WHERE id = $1 AND (asset_type_code IS DISTINCT FROM $2)',
    [input.assetId, kind],
  );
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

  app.addHook('onSend', async (req: any, reply: any, payload: unknown) => {
    try {
      const target = freezeTarget(req);
      if (!target) return payload;
      const status = Number(reply?.statusCode ?? reply?.raw?.statusCode ?? 200);
      if (!Number.isFinite(status) || status < 200 || status >= 300) return payload;
      const body = parsePayload(payload);
      const schemaVersion = body?.schema?.schemaVersion;
      const versionLabel = typeof body?.version === 'string' ? body.version : target.body?.version;
      if (typeof versionLabel !== 'string' || !versionLabel.trim()) return payload;
      if (schemaVersion === TOOL_SCHEMA_VERSION || schemaVersion === MCP_SERVER_SCHEMA_VERSION) {
        await stampToolAssetMetadata(pool, { assetId: target.assetId, versionLabel, schemaVersion });
      }
    } catch (error) {
      req.log?.warn?.({ err: error }, 'tool asset lifecycle observer skipped');
    }
    return payload;
  });
}
