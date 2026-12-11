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

// ==================== P1-5：KNOWLEDGE / CONTEXT REFERENCE 下发 gate ====================
//
// 契约：docs/contracts/phase2-p1-manifest-knowledge-context.md §5（会话签发时的 Entry 处理）。
// 语义与 P0-4 ONTOLOGY gate 同口径（只减不增、判定优先级 显式覆盖 > 节点 capability > 环境变量），
// 差异：required Entry 被裁掉时**签发失败**（SM_REQUIRED_ENTRY_UNAVAILABLE），而不是静默降级。

/** 节点能力：能按 REFERENCE 语义装载 KNOWLEDGE（运行期走 Runtime Resolve）。 */
export const KNOWLEDGE_REFERENCE_NODE_CAPABILITY = 'knowledge.reference.v1';
/** 节点能力：能按 REFERENCE 语义装载 CONTEXT。 */
export const CONTEXT_PROVIDER_NODE_CAPABILITY = 'context.provider.v1';
/** 过渡环境变量（未上报 capability 的旧节点）；默认关闭。 */
export const KNOWLEDGE_REFERENCE_DELIVERY_GATE_ENV = 'EAAGP_KNOWLEDGE_REFERENCE_DELIVERY';
export const CONTEXT_PROVIDER_DELIVERY_GATE_ENV = 'EAAGP_CONTEXT_PROVIDER_DELIVERY';

function capabilityEnabled(env: NodeJS.ProcessEnv, name: string): boolean {
  return ENABLED_VALUES.includes(String(env[name] ?? '').trim().toLowerCase());
}

function nodeReportsCapability(capabilities: unknown, name: string): boolean {
  try {
    const normalized = normalizeNodeCapabilities(capabilities);
    return Array.isArray(normalized) && normalized.includes(name);
  } catch {
    return false;
  }
}

/** KNOWLEDGE 下发判定：已上报 capability → 由能力决定；未上报 → 环境变量（默认关闭）。 */
export function knowledgeReferenceDeliveryForNode(
  nodeCapabilities: string[] | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (Array.isArray(nodeCapabilities)) return nodeReportsCapability(nodeCapabilities, KNOWLEDGE_REFERENCE_NODE_CAPABILITY);
  return capabilityEnabled(env, KNOWLEDGE_REFERENCE_DELIVERY_GATE_ENV);
}

/** CONTEXT 下发判定（同上）。 */
export function contextProviderDeliveryForNode(
  nodeCapabilities: string[] | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (Array.isArray(nodeCapabilities)) return nodeReportsCapability(nodeCapabilities, CONTEXT_PROVIDER_NODE_CAPABILITY);
  return capabilityEnabled(env, CONTEXT_PROVIDER_DELIVERY_GATE_ENV);
}

function referenceGateLimitation(
  label: string,
  capability: string,
  envName: string,
  entryRefs: string[],
  nodeCapabilities: string[] | null | undefined,
): string {
  const reason = Array.isArray(nodeCapabilities) ? `node did not report ${capability}` : `${envName} unset`;
  const noun = entryRefs.length === 1 ? 'entry' : 'ies';
  return `${label}: capability gate is OFF (${reason}); withheld ${entryRefs.length} ${label === 'knowledgeDelivery' ? 'KNOWLEDGE' : 'CONTEXT'} ${noun} `
    + `(${entryRefs.join(', ')}) from this session (P1-5 node capability; optional entries only)`;
}

export function knowledgeReferenceDeliveryLimitation(
  entryRefs: string[],
  nodeCapabilities: string[] | null | undefined,
): string {
  return referenceGateLimitation('knowledgeDelivery', KNOWLEDGE_REFERENCE_NODE_CAPABILITY,
    KNOWLEDGE_REFERENCE_DELIVERY_GATE_ENV, entryRefs, nodeCapabilities);
}

export function contextProviderDeliveryLimitation(
  entryRefs: string[],
  nodeCapabilities: string[] | null | undefined,
): string {
  return referenceGateLimitation('contextDelivery', CONTEXT_PROVIDER_NODE_CAPABILITY,
    CONTEXT_PROVIDER_DELIVERY_GATE_ENV, entryRefs, nodeCapabilities);
}
