// P0-5b：从治理面持久化事实读取节点 capability（供 DELIV ONTOLOGY gate 最小接线）。
//
// 事实源：`node.capabilities`（migration-v55-phase2-node-capabilities）。
// 节点经 `POST /api/v1/nodes/:id/heartbeat` 上报；治理面规范化后落库。
//
// 读取语义（fail-closed）：
//   - 节点/资源不存在 → null（“未知”，由调用方回退既有环境变量开关）；
//   - 行存在但 capabilities 非数组/为空 → []（“已上报、无该能力”→ 不下发 ONTOLOGY）。
import { normalizeNodeCapabilities } from './capabilities.js';

type Queryable = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** 读取节点能力；节点不存在返回 null。 */
export async function getNodeCapabilities(db: Queryable, nodeId: string): Promise<string[] | null> {
  if (typeof nodeId !== 'string' || !nodeId) return null;
  const { rows } = await db.query('SELECT capabilities FROM node WHERE id=$1', [nodeId]);
  if (!rows[0]) return null;
  return normalizeNodeCapabilities(rows[0].capabilities) ?? [];
}

/**
 * 读取 DSHResource 所属节点的能力；资源或节点不存在返回 null。
 * 资源→节点映射只取 FLT 权威行（`flt_dsh_resource.node_id`），不接受客户端自报。
 */
export async function getNodeCapabilitiesForResource(
  db: Queryable,
  input: { tenantId: string; resourceId: string },
): Promise<string[] | null> {
  const tenantId = input?.tenantId;
  const resourceId = input?.resourceId;
  if (typeof tenantId !== 'string' || !tenantId || typeof resourceId !== 'string' || !resourceId) return null;
  const { rows } = await db.query(
    `SELECT n.capabilities
       FROM flt_dsh_resource r
       JOIN node n ON n.id = r.node_id
      WHERE r.resource_id=$1 AND r.tenant_id=$2`,
    [resourceId, tenantId],
  );
  if (!rows[0]) return null;
  return normalizeNodeCapabilities(rows[0].capabilities) ?? [];
}
