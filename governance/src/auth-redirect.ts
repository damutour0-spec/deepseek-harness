/**
 * PR-B B-03：OAuth redirect_path 严格解码规范化与开放重定向防护。
 *
 * 登录入口（/auth/wecom/login）与回调设置 Location 头前（/auth/wecom/callback）均调用本校验：
 *   1. 长度 <= 512；
 *   2. 严禁 CR/LF/NUL、ASCII 控制字符（0x00-0x1F, 0x7F）、反斜杠；
 *   3. 严禁百分号编码斜杠/反斜杠/控制字符与双重编码（%2f/%5c/%0d/%0a/%00/%25）；
 *   4. 对路径段安全 decodeURIComponent（解码失败即拒），必须以单个 '/' 开头，禁 '//'、'/\'、scheme、'..' 穿越；
 *   5. 仅命中站内白名单前缀：'/'、'/approve/<id>'、'/pad'（及 '/pad/...'）；
 *   6. query 参数中禁止出现嵌套 redirect / next / returnUrl / return_url。
 */

export const MAX_INTERNAL_REDIRECT_LENGTH = 512;

export interface SafeRedirectResult {
  valid: boolean;
  sanitized: string;
  reason: string | null;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_ENCODED_RE = /%(?:2f|5c|0d|0a|00|25)/i;
const SCHEME_PREFIX_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const NESTED_REDIRECT_KEYS = new Set(['redirect', 'next', 'returnurl', 'return_url', 'redirect_uri', 'url']);

export function validateSafeInternalRedirect(raw: unknown): SafeRedirectResult {
  if (typeof raw !== 'string') {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_NOT_STRING' };
  }
  const value = raw.trim();
  if (!value) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_EMPTY' };
  }
  if (value.length > MAX_INTERNAL_REDIRECT_LENGTH) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_TOO_LONG' };
  }
  if (CONTROL_CHAR_RE.test(value)) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_CONTROL_CHAR' };
  }
  if (value.includes('\\')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_BACKSLASH' };
  }
  if (FORBIDDEN_ENCODED_RE.test(value)) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_FORBIDDEN_ENCODING' };
  }
  if (value.includes('#')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_FRAGMENT_FORBIDDEN' };
  }

  const qIdx = value.indexOf('?');
  const rawPath = qIdx >= 0 ? value.slice(0, qIdx) : value;
  const rawQuery = qIdx >= 0 ? value.slice(qIdx + 1) : '';

  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_INVALID_ENCODING' };
  }

  if (CONTROL_CHAR_RE.test(decodedPath) || decodedPath.includes('\\')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_DECODED_CONTROL_OR_BACKSLASH' };
  }
  if (!decodedPath.startsWith('/') || decodedPath.startsWith('//') || decodedPath.startsWith('/\\')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_NON_SINGLE_SLASH_ROOT' };
  }
  if (SCHEME_PREFIX_RE.test(decodedPath) || SCHEME_PREFIX_RE.test(decodedPath.slice(1))) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_SCHEME_FORBIDDEN' };
  }
  const segments = decodedPath.split('/');
  if (segments.some((seg) => seg === '..' || seg === '.')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_PATH_TRAVERSAL' };
  }
  if (decodedPath.includes('//')) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_DOUBLE_SLASH' };
  }

  const allowedPrefix =
    decodedPath === '/' ||
    decodedPath === '/pad' ||
    decodedPath.startsWith('/pad/') ||
    (decodedPath.startsWith('/approve/') && decodedPath.length > '/approve/'.length);

  if (!allowedPrefix) {
    return { valid: false, sanitized: '/', reason: 'REDIRECT_PREFIX_NOT_ALLOWED' };
  }

  if (rawQuery) {
    const params = new URLSearchParams(rawQuery);
    for (const [key, paramVal] of params.entries()) {
      const lowerKey = key.trim().toLowerCase();
      if (NESTED_REDIRECT_KEYS.has(lowerKey)) {
        return { valid: false, sanitized: '/', reason: 'REDIRECT_NESTED_PARAM_FORBIDDEN' };
      }
      if (CONTROL_CHAR_RE.test(key) || CONTROL_CHAR_RE.test(paramVal) || paramVal.includes('\\')) {
        return { valid: false, sanitized: '/', reason: 'REDIRECT_QUERY_CONTROL_CHAR' };
      }
      if (FORBIDDEN_ENCODED_RE.test(paramVal)) {
        return { valid: false, sanitized: '/', reason: 'REDIRECT_QUERY_FORBIDDEN_ENCODING' };
      }
    }
    const normalizedQuery = params.toString();
    const sanitized = normalizedQuery ? `${decodedPath}?${normalizedQuery}` : decodedPath;
    if (sanitized.length > MAX_INTERNAL_REDIRECT_LENGTH) {
      return { valid: false, sanitized: '/', reason: 'REDIRECT_TOO_LONG' };
    }
    return { valid: true, sanitized, reason: null };
  }

  return { valid: true, sanitized: decodedPath, reason: null };
}
