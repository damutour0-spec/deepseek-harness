// P0-5b：节点 capability 解析与 ONTOLOGY 下发 gate（v1 additive）。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md §2.2（capability gate）与 §5（loadReport）。
//
// 语义（只减不增）：
//   - 节点已上报 capabilities（即使为空数组）→ 只有声明 `ontology.artifact.v1` 才下发 ONTOLOGY；
//     未声明 = 旧节点/不支持该 schema 的节点，默认不下发。
//   - 节点从未上报 capabilities（undefined/null）→ 保持 P0-4 既有环境变量开关
//     `EAAGP_ONTOLOGY_DELIVERY`（默认关闭），用于灰度/测试与旧节点兼容。
//   - 调用方显式传 `ontologyDelivery` 时优先级最高（测试/运维显式覆盖）。
//
// 能力名不是授权：它只表示节点具备装载 ONTOLOGY ARTIFACT 的代码路径，不授予任何工具/数据权限。

export const ONTOLOGY_DELIVERY_GATE_ENV = 'EAAGP_ONTOLOGY_DELIVERY';
/** 节点能力：能校验并装载 `eaagp.ontology/v1` 的 ONTOLOGY ARTIFACT。 */
export const ONTOLOGY_NODE_CAPABILITY = 'ontology.artifact.v1';
/** 单节点能力数组上限（防心跳体滥用；未知能力名允许，gate 只识别已知名）。 */
export const NODE_CAPABILITIES_MAX = 64;

const NODE_CAPABILITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const ENABLED_VALUES = ['1', 'true', 'on', 'enabled', 'yes', 'v1', 'v2'];

export function ontologyDeliveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env[ONTOLOGY_DELIVERY_GATE_ENV] ?? '').trim().toLowerCase();
  return ENABLED_VALUES.includes(raw);
}

/**
 * 规范化节点上报的 capabilities。
 * - 非数组/缺失 → null（“未上报”，调用方回退环境变量）；
 * - 数组 → 过滤非字符串/空串/超长/非法字符，去重、排序并截断（未知能力名保留，向前兼容）。
 */
export function normalizeNodeCapabilities(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const capabilities: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim();
    if (!text || !NODE_CAPABILITY_PATTERN.test(text)) continue;
    if (capabilities.includes(text)) continue;
    capabilities.push(text);
    if (capabilities.length >= NODE_CAPABILITIES_MAX) break;
  }
  // 确定性排序，避免心跳体字段顺序影响日志/审计比较。
  return capabilities.sort();
}

/** 节点能力是否包含 ONTOLOGY ARTIFACT 装载能力（未知/非法输入一律 false）。 */
export function nodeSupportsOntologyDelivery(capabilities: unknown): boolean {
  try {
    const normalized = normalizeNodeCapabilities(capabilities);
    return Array.isArray(normalized) && normalized.includes(ONTOLOGY_NODE_CAPABILITY);
  } catch {
    return false;
  }
}

/**
 * ONTOLOGY 下发判定：
 *   nodeCapabilities 是数组（已上报）→ 由能力决定；否则回退 `EAAGP_ONTOLOGY_DELIVERY`。
 */
export function ontologyDeliveryForNode(
  nodeCapabilities: string[] | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (Array.isArray(nodeCapabilities)) return nodeSupportsOntologyDelivery(nodeCapabilities);
  return ontologyDeliveryEnabled(env);
}

/** limitations 中的可见说明（被过滤的 mandatory Entry 不得静默丢弃）。 */
export function ontologyDeliveryLimitation(
  withheldCount: number,
  nodeCapabilities: string[] | null | undefined,
): string {
  const reason = Array.isArray(nodeCapabilities)
    ? `node did not report ${ONTOLOGY_NODE_CAPABILITY}`
    : `${ONTOLOGY_DELIVERY_GATE_ENV} unset`;
  const noun = withheldCount === 1 ? 'entry' : 'ies';
  return `ontologyDelivery: capability gate is OFF (${reason}); withheld ${withheldCount} ONTOLOGY entr${noun} from this session (v1 additive, P0-5b node capability)`;
}
