/**
 * EAAGP-001 S3 秘密引用策略（Secret reference policy）。
 *
 * 设计依据：`implementation-slices.md` S3「Connector 仅保存 secretRef」「秘密原文永不入 API／审计」、
 * `adr-contract-drafts.md` D-AST-06 决策 2 与 `architecture-design-package.md` §6.3。
 *
 * 本模块的唯一事实源是“引用”，不是秘密：
 *   - 只接受受控 scheme（vault／secret／env／kms）的引用；
 *   - 任何看起来像私钥、bearer token、sk- 密钥、长随机串的“引用”都拒绝；
 *   - 对外视图只返回掩码（`vault://[redacted]/name`），且仅在已登记的 `sec.secretref.read` 下返回。
 *     解析原文是 `sec.secret.resolve`，本卡不提供该接口。短名 readSecretRef 不是动作。
 */

export const SECRET_REF_SCHEMES = Object.freeze(['vault', 'secret', 'env', 'kms'] as const);
export type SecretRefScheme = (typeof SECRET_REF_SCHEMES)[number];

export const SECRET_REF_PATTERN = /^(vault|secret|env|kms):\/\/[A-Za-z0-9._~\-/]+$/;
const PRIVATE_KEY_MARKER = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;
const KNOWN_SECRET_TOKEN = /^(?:sk|ghp|gho|xox[baprs])[-_][A-Za-z0-9_-]{16,}$/;
const JWT_LIKE = /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/;
const OPAQUE_LONG_SECRET = /^[A-Za-z0-9+/=_-]{40,}$/;

export interface SecretRefValidation {
  scheme: SecretRefScheme;
  ref: string;
  name: string;
}

/** 校验 secretRef；不合规抛 422，不允许把秘密原文当引用存库。 */
export function validateSecretRef(raw: unknown): SecretRefValidation {
  if (typeof raw !== 'string' || !raw.trim()) throw secretError('SECRET_REF_INVALID', 'secretRef must be a non-empty reference');
  const ref = raw.trim();
  if (ref.length > 512) throw secretError('SECRET_REF_INVALID', 'secretRef must be at most 512 characters');
  if (PRIVATE_KEY_MARKER.test(ref) || KNOWN_SECRET_TOKEN.test(ref) || JWT_LIKE.test(ref) || OPAQUE_LONG_SECRET.test(ref)) {
    throw secretError('SECRET_MATERIAL_FORBIDDEN', 'secret material is not accepted; store a reference such as vault://secrets/name');
  }
  const match = SECRET_REF_PATTERN.exec(ref);
  if (!match) throw secretError('SECRET_REF_INVALID', `secretRef must use one of ${SECRET_REF_SCHEMES.join('/')}://<path>`);
  const name = ref.slice(ref.indexOf('://') + 3);
  if (!name || name.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw secretError('SECRET_REF_INVALID', 'secretRef path must not contain . or .. segments');
  }
  return { scheme: match[1] as SecretRefScheme, ref, name };
}

/** 掩码：保留 scheme 与最后一段名字，路径其余部分固定为 ****。 */
export function maskSecretRef(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ref = raw.trim();
  const index = ref.indexOf('://');
  if (index < 0) return '****';
  const scheme = ref.slice(0, index);
  const path = ref.slice(index + 3);
  const segments = path.split('/').filter(Boolean);
  const name = segments[segments.length - 1] ?? '****';
  return `${scheme}://****/${name}`;
}

/** 秘密引用视图：只暴露掩码与策略事实，原文永不返回。 */
export function secretRefView(raw: unknown): Record<string, unknown> {
  const masked = maskSecretRef(raw);
  return {
    secretRef: masked,
    secretRefMasked: true,
    secretRefRedacted: true,
    secretMaterialStored: false,
    secretRefPolicy: 'reference-only',
  };
}

/** 递归检测请求体里被误传的秘密原文（字段名 + 值形状）。 */
export function findSecretMaterial(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => findSecretMaterial(item, `${path}[${index}]`));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string' && (PRIVATE_KEY_MARKER.test(value) || KNOWN_SECRET_TOKEN.test(value) || JWT_LIKE.test(value))) return [path];
    return [];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) => {
    const next = `${path}.${key}`;
    if (/(?:^|_)(?:secret|secretvalue|api[_-]?key|password|private[_-]?key|access[_-]?token|bearer)$/i.test(key)
      && typeof item === 'string' && item.trim()) return [next];
    return findSecretMaterial(item, next);
  });
}

function secretError(code: string, message: string): Error & { status: number; code: string } {
  const error = new Error(message) as Error & { status: number; code: string };
  error.status = 422;
  error.code = code;
  return error;
}
