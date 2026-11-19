/**
 * EAAGP-001 S6 Variant overlay 规范化与字段白名单。
 *
 * 规则（adr-contract-drafts.md D-AST-04 决策 3）：
 *   - overlay / mergeRules 递归排序键后参与 digest，保证同输入同物化键；
 *   - 安全字段（权限／secretRef／runtimeBinding／tenant／owner／parent）禁止 overlay；
 *   - 白名单由 Variant 创建时固定，后续编辑只能缩小或保持，不能借编辑扩大。
 */
import { digestContent } from '../compiler.js';
import { assetError } from '../assets/identity.js';

export const DEFAULT_ALLOWED_FIELDS = Object.freeze(['description', 'instructions', 'prompt', 'rules', 'examples', 'metadata'] as const);
export const FORBIDDEN_OVERLAY_FIELDS = Object.freeze([
  'id', 'assetId', 'tenantId', 'owner', 'acl', 'permissions', 'secretRef', 'secret_ref',
  'runtimeBinding', 'parentVersionId', 'contentDigest', 'status', 'version', 'kind',
] as const);

export type JsonObject = Record<string, unknown>;

export function isPlainObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 递归规范化：对象键排序，数组保序，禁止函数/undefined/Symbol。 */
export function canonicalizeJson(value: unknown, path = '$'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.map((item, index) => canonicalizeJson(item, `${path}[${index}]`));
  if (isPlainObject(value)) {
    const result: JsonObject = {};
    for (const key of Object.keys(value).sort()) result[key] = canonicalizeJson(value[key], `${path}.${key}`);
    return result;
  }
  throw assetError(422, 'VARIANT_OVERLAY_INVALID', `${path} contains a non-JSON value`);
}

export function canonicalOverlay(overlay: unknown): JsonObject {
  if (overlay === undefined || overlay === null) return {};
  if (!isPlainObject(overlay)) throw assetError(422, 'VARIANT_OVERLAY_INVALID', 'overlay must be a JSON object');
  return canonicalizeJson(overlay) as JsonObject;
}

export function normalizeAllowedFields(raw: unknown): string[] {
  const fields = raw === undefined || raw === null ? [...DEFAULT_ALLOWED_FIELDS]
    : Array.isArray(raw) ? raw.map((item) => String(item).trim()).filter(Boolean)
      : null;
  if (!fields) throw assetError(422, 'VARIANT_ALLOWED_FIELDS_INVALID', 'allowedFields must be an array of field names');
  const unique = [...new Set(fields)];
  if (!unique.length) throw assetError(422, 'VARIANT_ALLOWED_FIELDS_INVALID', 'allowedFields must not be empty');
  const forbidden = unique.filter((field) => (FORBIDDEN_OVERLAY_FIELDS as readonly string[]).includes(field));
  if (forbidden.length) throw assetError(422, 'VARIANT_ALLOWED_FIELDS_FORBIDDEN', `allowedFields contains security fields: ${forbidden.join(',')}`);
  return unique;
}

/** 返回不在白名单内的顶层字段。 */
export function disallowedOverlayFields(overlay: JsonObject, allowedFields: string[]): string[] {
  return Object.keys(overlay).filter((key) => !allowedFields.includes(key));
}

export function assertOverlayAllowed(overlay: JsonObject, allowedFields: string[]): void {
  const forbidden = Object.keys(overlay).filter((key) => (FORBIDDEN_OVERLAY_FIELDS as readonly string[]).includes(key));
  if (forbidden.length) throw assetError(422, 'VARIANT_OVERLAY_FORBIDDEN', `overlay must not set security fields: ${forbidden.join(',')}`, { forbidden });
  const disallowed = disallowedOverlayFields(overlay, allowedFields);
  if (disallowed.length) throw assetError(422, 'VARIANT_OVERLAY_FORBIDDEN', `overlay fields are not allowed: ${disallowed.join(', ')}`, { allowedFields, disallowed });
}

export function overlayDigest(overlay: JsonObject): string {
  return digestContent(canonicalOverlay(overlay));
}

/** 深度合并（overlay 覆盖 base）；仅用于物化，不修改输入。 */
export function deepMerge(base: JsonObject, overlay: JsonObject): JsonObject {
  const result: JsonObject = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    result[key] = isPlainObject(value) && isPlainObject(result[key])
      ? deepMerge(result[key] as JsonObject, value)
      : value;
  }
  return result;
}

/** overlay diff：base → next，按 path 输出 added／removed／modified。 */
export function diffOverlay(base: JsonObject, next: JsonObject): Array<Record<string, unknown>> {
  const changes: Array<Record<string, unknown>> = [];
  const walk = (left: JsonObject, right: JsonObject, prefix: string): void => {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of [...keys].sort()) {
      const path = prefix ? `${prefix}.${key}` : key;
      const before = left[key];
      const after = right[key];
      if (!(key in right)) { changes.push({ path, changeType: 'removed', before }); continue; }
      if (!(key in left)) { changes.push({ path, changeType: 'added', after }); continue; }
      if (isPlainObject(before) && isPlainObject(after)) { walk(before, after, path); continue; }
      if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ path, changeType: 'modified', before, after });
    }
  };
  walk(base, next, '');
  return changes;
}
